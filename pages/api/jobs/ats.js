// pages/api/jobs/ats.js
// Universal ATS proxy — fetches jobs from public hiring-platform APIs.
// For each platform it tries one or more known public endpoint variants and
// uses whichever returns usable data. No API key or auth for the public feeds.
//
// Call it like: /api/jobs/ats?platform=greenhouse&slug=riotgames
// Returns: { jobs: [...], count: N, platform, slug, used }

import { moreVariants } from '../../../lib/atsMore';

export default async function handler(req, res) {
  const { platform, debug } = req.query;
  // Optional per-studio filter after "#": "board#ireland|dublin" keeps only jobs mentioning
  // one of the terms ("!term" excludes). Lets several studios share one company-wide board
  // (Keywords' Oracle tenant, Netflix's Eightfold site) and each show only their own roles.
  const [slug, filterRaw] = String(req.query.slug || '').split('#');
  const fTerms = String(filterRaw || '').toLowerCase().split('|').map(t => t.trim()).filter(Boolean);
  if (fTerms.length) {
    const inc = fTerms.filter(t => !t.startsWith('!')), exc = fTerms.filter(t => t.startsWith('!')).map(t => t.slice(1)).filter(Boolean);
    const orig = res.json.bind(res);
    res.json = (b) => {
      if (b && Array.isArray(b.jobs)) {
        const before = b.jobs.length;
        b.jobs = b.jobs.filter(j => { const t = JSON.stringify(j).toLowerCase(); return (!inc.length || inc.some(x => t.includes(x))) && !exc.some(x => t.includes(x)); });
        b.count = b.jobs.length; b.filter = { terms: fTerms, before };
      }
      return orig(b);
    };
  }

  // Cache at Vercel's edge/CDN so we don't re-hit the ATS for every visitor.
  //   s-maxage            → how long the CDN serves the cached copy outright
  //   stale-while-revalidate → how long it may keep serving the stale copy while
  //                            refreshing in the background (so nobody waits)
  // The FIRST request after expiry triggers a real ATS fetch; every other visitor
  // is served instantly from cache. This is the main job-board speedup.
  //
  // debug=1 (used by /verify) always bypasses the cache so slug tests hit live.
  const setCache = (secs, swr) => {
    if (debug) { res.setHeader('Cache-Control', 'no-store'); return; }
    res.setHeader('Cache-Control', `s-maxage=${secs}, stale-while-revalidate=${swr}`);
  };
  // Boards WITH jobs change slowly — cache an hour.
  const CACHE_HIT = () => setCache(3600, 7200);
  // Empty boards: cache for a shorter window so a newly posted job shows up sooner,
  // but still spare every visitor the (slow) full variant-probing round trip.
  const CACHE_EMPTY = () => setCache(600, 3600);
  // The job site itself throttled us or errored (429 / 5xx / network) and we got nothing.
  // That is NOT "this studio has no jobs" — answer 502 and never cache it, so the CDN
  // doesn't serve "0 jobs" for an hour and the snapshot build keeps the last good jobs.
  // Any attempt throttled (429), erroring (5xx) or unreachable, and none found a board →
  // treat it as "the job site failed this time", not "this slug is invalid". (It used to
  // require EVERY attempt to fail that way, but Workable's first URL always answers 401, so a
  // throttled Workable board looked like a dead slug — Sperasoft/Nexus/Smoking Gun flapping
  // to 0 jobs and dropping off the board.)
  // Guessed fallback hosts (career.{slug}.com, EU data centres…) that simply don't exist
  // (DNS "not found") say nothing about the site being down — ignore those.
  const upstreamFailed = (atts) => atts.some(a => !a.optional && ((a.error && !a.dns) || a.status === 429 || (a.status >= 500 && a.status < 600)));
  const UPSTREAM_UNAVAILABLE = (extra) => {
    res.setHeader('Cache-Control', 'no-store');
    // 200 + flag, not a 5xx: Cloudflare swaps origin 502 bodies for its own error page,
    // which hid the explanation from /verify. Callers check `upstreamUnavailable`.
    return res.status(200).json({ jobs: [], count: 0, platform, slug, slugValid: false, upstreamUnavailable: true,
      note: 'The job site throttled or failed this request — try again shortly.', ...(extra || {}), ...(debug ? { attempts } : {}) });
  };

  if (!platform || !slug) {
    res.setHeader('Cache-Control', 'no-store');
    return res.status(400).json({ error: 'platform and slug required', jobs: [] });
  }

  // Ordered list of endpoint variants to try per platform.
  // Each variant: { url, method?, body?, pick } where pick(data) -> jobs array.
  const variants = buildVariants(platform, slug);
  if (!variants) {
    res.setHeader('Cache-Control', 'no-store');
    return res.status(400).json({ error: `Unknown platform: ${platform}`, jobs: [] });
  }

  // A normal browser UA: several job sites (BambooHR, Breezy, Jobvite, JazzHR) serve bot
  // UAs a block page or an empty board.
  const headers = {
    'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
    'Accept': 'application/json, text/html;q=0.9, */*;q=0.8',
    'Accept-Language': 'en-US,en;q=0.9',
  };

  const attempts = [];
  // Track whether any endpoint confirmed the slug is real (HTTP 200 with a valid
  // response shape), even if it currently has zero open postings.
  let slugValid = false;
  let validVia = null;

  // Workday paginates (20/page) and needs POST with an incrementing offset. Handle
  // it specially so we collect ALL postings, not just the first page.
  if (platform === 'workday') {
    const v = variants[0];
    // Workday's bot protection throttles (HTTP 429) requests that look automated, so
    // these look like the careers page's own XHR: browser UA, JSON accept, and the
    // board's real Origin + Referer (https://{host}/en-US/{site}).
    // Optional 4th slug part narrows a big shared board to one division by Workday's own
    // search box, e.g. "warnerbros:wd5:global:WB Games" → only the WB Games postings.
    const wdSearch = String(slug).split(':').slice(3).join(':').trim();
    const host = (v.url.match(/^https:\/\/[^/]+/) || [''])[0];
    const site = (v.url.match(/\/wday\/cxs\/[^/]+\/([^/]+)\/jobs$/) || [])[1] || '';
    const wdHeaders = {
      'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
      'Accept': 'application/json',
      'Accept-Language': 'en-US,en;q=0.9',
      'Content-Type': 'application/json',
      'Origin': host,
      'Referer': `${host}/en-US/${site}`,
    };
    const sleep = (ms) => new Promise(r => setTimeout(r, ms));
    // Workday's bot protection blocks requests from data-center IPs (our Hetzner server)
    // for most companies. When WORKDAY_PROXY_URL is set, the same request is relayed
    // through our Cloudflare Worker (cloudflare/workday-proxy.js) so it leaves from
    // Cloudflare's network instead. ?via=direct / ?via=proxy force a path for testing.
    const proxyUrl = process.env.WORKDAY_PROXY_URL || '';
    const viaProxy = req.query.via === 'proxy' ? !!proxyUrl : req.query.via === 'direct' ? false : !!proxyUrl;
    const wdFetch = (body, signal) => viaProxy
      ? fetch(proxyUrl, { method: 'POST', signal, headers: { 'Content-Type': 'application/json', 'x-mq-key': process.env.WORKDAY_PROXY_KEY || '' },
          body: JSON.stringify({ url: v.url, body }) })
      : fetch(v.url, { method: 'POST', headers: wdHeaders, body: JSON.stringify(body), signal });
    attempts.push({ via: viaProxy ? 'cloudflare-worker' : 'direct' });
    // One page, retrying throttles/server errors with back-off (honours Retry-After).
    const getPage = async (offset) => {
      for (let attempt = 0; attempt < 4; attempt++) {
        let r;
        try {
          r = await wdFetch({ appliedFacets: {}, limit: 20, offset, searchText: wdSearch }, AbortSignal.timeout(20000));
        } catch (err) {
          attempts.push({ url: v.url, offset, error: String(err.message || err).slice(0, 80) });
          if (attempt < 3) { await sleep(1500 * (attempt + 1)); continue; }
          return null;
        }
        if (r.ok) return await r.json();
        if (viaProxy && (r.status === 401 || r.status === 403)) {
          // The Worker refused us — wrong WORKDAY_PROXY_KEY / MQ_KEY, not a bad slug.
          attempts.push({ url: proxyUrl, status: r.status, offset, error: 'Cloudflare Worker rejected the request — check WORKDAY_PROXY_KEY matches the Worker secret MQ_KEY' });
          return null;
        }
        attempts.push({ url: v.url, status: r.status, offset });
        if ((r.status === 429 || r.status >= 500) && attempt < 3) {
          const ra = Number(r.headers.get('retry-after'));
          await sleep(Number.isFinite(ra) && ra > 0 ? Math.min(ra, 10) * 1000 : [1500, 4000, 8000][attempt]);
          continue;
        }
        return null; // 4xx other than 429 → not retryable
      }
      return null;
    };
    let offset = 0, all = [], total = null, pages = 0;
    while (pages < 50) { // hard cap (1000 jobs) so we never loop forever
      const raw = await getPage(offset);
      if (!raw) break;                     // keep whatever we already collected
      if (total === null) total = raw.total || 0;
      const page = v.pick(raw) || [];
      all = all.concat(page);
      slugValid = true; validVia = v.url;
      pages++; offset += 20;
      if (page.length === 0 || all.length >= (total || 0)) break;
      await sleep(250);                    // be gentle between pages
    }
    attempts.push({ url: v.url, found: all.length, total, pages });
    if (all.length > 0) {
      CACHE_HIT();
      return res.status(200).json({ jobs: all, count: all.length, platform, slug, used: v.url, slugValid: true, ...(total && all.length < total ? { partial: true, total } : {}), ...(debug ? { attempts } : {}) });
    }
    if (!slugValid && upstreamFailed(attempts.filter(a => a.found === undefined && !a.via))) return UPSTREAM_UNAVAILABLE();
    if (slugValid) CACHE_EMPTY(); else res.setHeader('Cache-Control', 'no-store');
    return res.status(200).json({ jobs: [], count: 0, platform, slug, slugValid,
      ...(slugValid ? { used: validVia, note: 'Slug is valid — board exists but has no open postings right now.' } : { note: 'Slug did not resolve to a valid job board.' }),
      ...(debug ? { attempts } : {}) });
  }

  // ── Avature (EA) and Phenom (Blizzard): careers sites with no JSON API, read page by
  // page from their HTML. Requests can be relayed through the Cloudflare Worker (same one
  // as Workday) by listing the platform in PROXY_PLATFORMS, e.g. "avature,phenom", if a
  // site starts blocking our server. Default: direct.
  if (platform === 'avature' || platform === 'phenom') {
    const proxyUrl = process.env.WORKDAY_PROXY_URL || '';
    const proxied = !!proxyUrl && (req.query.via === 'proxy' || (req.query.via !== 'direct' &&
      String(process.env.PROXY_PLATFORMS || '').split(',').map(s => s.trim()).includes(platform)));
    attempts.push({ via: proxied ? 'cloudflare-worker' : 'direct' });
    const pageHeaders = {
      'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
      'Accept': 'text/html,application/xhtml+xml,*/*;q=0.8',
      'Accept-Language': 'en-US,en;q=0.9',
    };
    const sleep = (ms) => new Promise(r => setTimeout(r, ms));
    const getHtml = async (url) => {
      for (let attempt = 0; attempt < 3; attempt++) {
        try {
          const r = proxied
            ? await fetch(proxyUrl, { method: 'POST', signal: AbortSignal.timeout(25000), headers: { 'Content-Type': 'application/json', 'x-mq-key': process.env.WORKDAY_PROXY_KEY || '' }, body: JSON.stringify({ url, method: 'GET' }) })
            : await fetch(url, { headers: pageHeaders, signal: AbortSignal.timeout(25000) });
          if (r.ok) return await r.text();
          attempts.push({ url: url.replace(/\?.*$/, ''), status: r.status });
          if (!(r.status === 429 || r.status >= 500) || attempt === 2) return null;
          await sleep([1500, 4000][attempt]);
        } catch (err) {
          attempts.push({ url: url.replace(/\?.*$/, ''), error: String(err.message || err).slice(0, 80) });
          if (attempt === 2) return null;
          await sleep(1500);
        }
      }
      return null;
    };
    const all = [];
    const seenIds = new Set();
    let total = null, pages = 0;
    const host = String(slug).replace(/^https?:\/\//, '').replace(/\/+$/, '');
    if (platform === 'avature') {
      // slug = search page without query, e.g. "jobs.ea.com/en_US/careers/Home".
      // 20 results per page; jobOffset pages through them.
      for (let off = 0; pages < 40; off += 20) {
        const html = await getHtml(`https://${host}/?listFilterMode=1&jobRecordsPerPage=20&jobOffset=${off}`);
        if (html == null) break;
        if (total === null) { const m = html.match(/([\d,]+)\s+results/i); total = m ? Number(m[1].replace(/,/g, '')) : 0; slugValid = /article--result|list-item-location|JobDetail/i.test(html) || total > 0; if (slugValid) validVia = host; }
        const jobs = extractAvature(html, host);
        pages++;
        let fresh = 0;
        for (const j of jobs) { if (seenIds.has(j.id)) continue; seenIds.add(j.id); all.push(j); fresh++; }
        if (!fresh || (total && all.length >= total)) break;
        await sleep(300);
      }
    } else {
      // slug = Phenom site base, e.g. "careers.blizzard.com/global/en". Jobs are embedded
      // as JSON (phApp.ddo) in /search-results; ?from=N&s=1 pages through them.
      for (let from = 0; pages < 40;) {
        const html = await getHtml(`https://${host}/search-results${from ? `?from=${from}&s=1` : ''}`);
        if (html == null) break;
        const res2 = extractPhenom(html);
        pages++;
        if (!res2) break;
        if (total === null) { total = res2.total || 0; slugValid = true; validVia = host; }
        let fresh = 0;
        for (const j of res2.jobs) { const id = j.jobId || j.jobSeqNo || j.title; if (seenIds.has(id)) continue; seenIds.add(id); all.push({ ...j, __phenomBase: host }); fresh++; }
        if (!fresh || (total && all.length >= total)) break;
        from += res2.jobs.length;
        await sleep(300);
      }
    }
    attempts.push({ found: all.length, total, pages });
    if (all.length > 0) {
      CACHE_HIT();
      return res.status(200).json({ jobs: all, count: all.length, platform, slug, used: host, slugValid: true, ...(total && all.length < total ? { partial: true, total } : {}), ...(debug ? { attempts } : {}) });
    }
    if (!slugValid && upstreamFailed(attempts.filter(a => a.found === undefined && !a.via))) return UPSTREAM_UNAVAILABLE();
    if (slugValid) CACHE_EMPTY(); else res.setHeader('Cache-Control', 'no-store');
    return res.status(200).json({ jobs: [], count: 0, platform, slug, slugValid,
      ...(slugValid ? { used: validVia, note: 'Slug is valid — board exists but has no open postings right now.' } : { note: 'Slug did not resolve to a valid job board.' }),
      ...(debug ? { attempts } : {}) });
  }

  if (platform === 'dayforce') {
    // Dayforce career-site search: POST /api/geo/{ns}/jobposting/search, 25 per page, full
    // descriptions included. A bare POST now gets 403 — the site first hands out a CSRF
    // token (GET /api/auth/csrf → {csrfToken} + a cookie) that must come back as the
    // x-csrf-token header with that cookie. If our server is still refused (Dayforce sits
    // behind Cloudflare), the same handshake is done from the Cloudflare Worker.
    // Slug: "namespace:BOARD" (optionally ":fr-CA" etc. for a non-English board).
    const [ns = '', board = 'CANDIDATEPORTAL', culture = 'en-US'] = String(slug).split(':');
    const url = `https://jobs.dayforcehcm.com/api/geo/${ns}/jobposting/search`;
    const proxyUrl = process.env.WORKDAY_PROXY_URL || '';
    let session = null, useWorker = false;
    const handshake = async () => {
      const r = await fetch('https://jobs.dayforcehcm.com/api/auth/csrf', { headers: { ...headers, Accept: 'application/json',
        Referer: `https://jobs.dayforcehcm.com/${culture}/${ns}/${board}` }, signal: AbortSignal.timeout(15000) });
      if (!r.ok) { attempts.push({ url: 'https://jobs.dayforcehcm.com/api/auth/csrf', status: r.status }); return null; }
      const j = await r.json().catch(() => ({}));
      const sc = typeof r.headers.getSetCookie === 'function' ? r.headers.getSetCookie() : [r.headers.get('set-cookie') || ''];
      const cookie = sc.map(c => String(c).split(';')[0]).filter(Boolean).join('; ');
      return j.csrfToken ? { token: j.csrfToken, cookie } : null;
    };
    const page = async (start) => {
      const body = { clientNamespace: ns, jobBoardCode: board, cultureCode: culture, distanceUnit: 0, paginationStart: start };
      if (!useWorker) {
        if (!session) session = await handshake();
        const r = await fetch(url, { method: 'POST', signal: AbortSignal.timeout(20000), headers: { ...headers, 'Content-Type': 'application/json', Accept: 'application/json',
          Referer: `https://jobs.dayforcehcm.com/${culture}/${ns}/${board}`, Origin: 'https://jobs.dayforcehcm.com',
          ...(session ? { 'x-csrf-token': session.token, Cookie: session.cookie } : {}) }, body: JSON.stringify(body) });
        if (r.ok) return { status: 200, data: await r.json() };
        attempts.push({ url, status: r.status, start });
        if (!proxyUrl || ![401, 403, 429, 503].includes(r.status)) return { status: r.status };
        useWorker = true;
      }
      const w = await fetch(proxyUrl, { method: 'POST', signal: AbortSignal.timeout(30000),
        headers: { 'Content-Type': 'application/json', 'x-mq-key': process.env.WORKDAY_PROXY_KEY || '' },
        body: JSON.stringify({ url, dayforce: body }) });
      if (!w.ok) { attempts.push({ url, status: w.status, via: 'cloudflare-worker', start }); return { status: w.status }; }
      return { status: 200, data: await w.json(), worker: true };
    };
    let lastStatus = 0;
    try {
      let start = 0, all = [], maxCount = null, pages = 0;
      while (pages < 40) { // hard cap (1000 jobs)
        const p = await page(start);
        lastStatus = p.status;
        if (p.status !== 200) break;
        const raw = p.data || {};
        if (maxCount === null) maxCount = raw.maxCount || raw.MaxCount || 0;
        const list = (raw.jobPostings || raw.JobPostings || []).map(j => ({ ...j, __dfNs: ns, __dfBoard: board, __dfCulture: culture }));
        all = all.concat(list);
        slugValid = true; validVia = url;
        pages++; start += 25;
        if (list.length === 0 || all.length >= (maxCount || 0)) break;
      }
      attempts.push({ url, status: lastStatus || 200, found: all.length, total: maxCount, ...(useWorker ? { via: 'cloudflare-worker' } : {}) });
      if (all.length > 0) {
        CACHE_HIT();
        return res.status(200).json({ jobs: all, count: all.length, platform, slug, used: url, slugValid: true, ...(debug ? { attempts } : {}) });
      }
    } catch (err) {
      attempts.push({ url, error: err.message.slice(0, 80) });
    }
    if (!slugValid && upstreamFailed(attempts)) return UPSTREAM_UNAVAILABLE();
    if (slugValid) CACHE_EMPTY(); else res.setHeader('Cache-Control', 'no-store');
    return res.status(200).json({ jobs: [], count: 0, platform, slug, slugValid,
      ...(slugValid ? { used: validVia, note: 'Slug is valid — board exists but has no open postings right now.' } : { note: lastStatus === 403 ? 'Dayforce refused the request (403).' : 'Slug did not resolve to a valid job board.' }),
      ...(debug ? { attempts } : {}) });
  }

  // TeamTailor: a studio on its own careers domain keeps an EMPTY feed on {slug}.teamtailor.com
  // (the board page redirects to the custom domain, the RSS doesn't). Follow the board page's
  // redirect and read the RSS on the real domain first.
  if (platform === 'teamtailor' && !String(slug).includes('.')) {
    try {
      const r0 = await fetch(`https://${slug}.teamtailor.com/jobs`, { headers, redirect: 'follow', signal: AbortSignal.timeout(12000) });
      const host = hostOf(r0.url);
      if (r0.ok && host && host !== `${String(slug).toLowerCase()}.teamtailor.com`) {
        variants.unshift({ url: `https://${host}/jobs.rss`, html: true, pick: d => extractTeamtailorRss(d), alsoFn: teamtailorBoard(host) });
        attempts.push({ url: `https://${slug}.teamtailor.com/jobs`, redirectedTo: host });
      }
    } catch (e) {}
  }

  // Rate limits: a 429 / 403 / 503 from our server's IP is retried once after a pause, then
  // (when the Cloudflare Worker is set up) once more through the Worker, which leaves from
  // Cloudflare's network instead of our data-centre IP. Platforms listed in PROXY_PLATFORMS
  // always go through the Worker.
  const proxyUrl = process.env.WORKDAY_PROXY_URL || '';
  const proxyAlways = !!proxyUrl && req.query.via !== 'direct' && (req.query.via === 'proxy' ||
    String(process.env.PROXY_PLATFORMS || '').split(',').map(x => x.trim()).includes(platform));
  const sleep = (ms) => new Promise(r => setTimeout(r, ms));
  const viaWorker = async (url, opts) => {
    const r = await fetch(proxyUrl, { method: 'POST', signal: AbortSignal.timeout(25000),
      headers: { 'Content-Type': 'application/json', 'x-mq-key': process.env.WORKDAY_PROXY_KEY || '' },
      body: JSON.stringify({ url, method: 'GET' }) });
    // The Worker reports where the request ended up, so "moved/closed" redirects still show.
    const fin = r.headers.get('x-final-url');
    return { r, finalUrl: fin || url, redirected: !!fin && fin !== url, worker: true };
  };
  const smartFetch = async (url, opts) => {
    const canRelay = !!proxyUrl && (opts.method || 'GET') === 'GET' && req.query.via !== 'direct' && !opts.noRelay;
    if (proxyAlways && canRelay) { const w = await viaWorker(url, opts); if (w.r.status !== 403 || w.r.headers.get('x-final-url')) return w; }
    let r = await fetch(url, opts);
    if (r.status === 429 || r.status === 503) {
      const ra = Number(r.headers.get('retry-after'));
      try { await r.body?.cancel(); } catch (e) {}
      await sleep(Number.isFinite(ra) && ra > 0 ? Math.min(ra, 8) * 1000 : 2500);
      r = await fetch(url, { ...opts, signal: AbortSignal.timeout(20000) });
    }
    if ((r.status === 429 || r.status === 403 || r.status === 503) && canRelay) {
      try { await r.body?.cancel(); } catch (e) {}
      attempts.push({ url, status: r.status, retriedVia: 'cloudflare-worker' });
      const w = await viaWorker(url, opts);
      if (w.r.ok || w.r.headers.get('x-final-url')) return w;
    }
    return { r, finalUrl: r.url, redirected: r.redirected, worker: false };
  };

  for (const v of variants) {
    // Multi-request platforms (lib/atsMore.js): the variant drives its own requests through
    // ctx.get, which uses the same retry / Cloudflare-Worker fallback as everything else.
    if (v.custom) {
      let throttled = false;
      try {
        const ctx = { get: async (u, o = {}) => {
          const method = o.method || 'GET';
          const opts = { method, headers: { ...headers, ...(o.accept ? { Accept: o.accept } : {}), ...(o.headers || {}) }, signal: AbortSignal.timeout(20000), ...(method !== 'GET' ? { noRelay: true } : {}) };
          if (o.body) { opts.body = typeof o.body === 'string' ? o.body : JSON.stringify(o.body); opts.headers['Content-Type'] = 'application/json'; }
          const sf = await smartFetch(u, opts);
          const t = await sf.r.text();
          if (sf.r.status === 429 || sf.r.status >= 500) throttled = true;
          if (debug) attempts.push({ url: u, status: sf.r.status, sub: true, optional: true, ...(sf.worker ? { via: 'cloudflare-worker' } : {}) });
          return { ok: sf.r.ok, status: sf.r.status, text: t, finalUrl: sf.finalUrl, json: () => { try { return JSON.parse(t); } catch (e) { return null; } } };
        } };
        const out = await v.custom(ctx);
        const jobs = Array.isArray(out) ? out : [];
        if (Array.isArray(out) && !slugValid) { slugValid = true; validVia = v.url; }
        attempts.push({ url: v.url, custom: true, found: jobs.length, validShape: Array.isArray(out), ...(!Array.isArray(out) && throttled ? { status: 503 } : {}) });
        if (jobs.length > 0) {
          CACHE_HIT();
          return res.status(200).json({ jobs, count: jobs.length, platform, slug, used: v.url, slugValid: true, ...(debug ? { attempts } : {}) });
        }
      } catch (err) {
        const code = (err && err.cause && err.cause.code) || '';
        attempts.push({ url: v.url, error: String(err.message || err).slice(0, 80) + (code ? ` (${code})` : ''), ...(/ENOTFOUND|EAI_AGAIN|CERT_/.test(code) ? { dns: true } : {}) });
      }
      continue;
    }
    try {
      const opts = { method: v.method || 'GET', headers: { ...headers, ...(v.headers || {}) }, signal: AbortSignal.timeout(20000), ...(v.noRelay ? { noRelay: true } : {}) };
      if (v.body) { opts.body = JSON.stringify(v.body); opts.headers['Content-Type'] = 'application/json'; }
      const sf = await smartFetch(v.url, opts);
      const r = sf.r;
      const status = r.status;
      // Sent somewhere else entirely (a "not found" page, the vendor's homepage): the account
      // is gone or moved. That's a dead slug, not an empty board — even though the final page is 200.
      if (sf.redirected && !v.allowRedirect && (hostOf(sf.finalUrl) !== hostOf(v.url) || /notfound|not-found|invalid|job-seekers|404/i.test(sf.finalUrl))) {
        attempts.push({ url: v.url, status, redirectedTo: sf.finalUrl, dead: true });
        try { await r.body?.cancel(); } catch (e) {}
        continue;
      }
      const ct = r.headers.get('content-type') || '';
      let raw;
      if (ct.includes('application/json')) {
        raw = await r.json();
      } else {
        const txt = await r.text();
        try { raw = JSON.parse(txt); } catch { raw = { __html: txt }; }
      }
      // An HTML page where a JSON API was expected (an error / login / block page) proves
      // nothing — it used to count as "valid slug, 0 jobs", which hid dead feeds.
      const wrongType = !!(raw && raw.__html) && !v.html;
      const picked = r.ok && !wrongType ? v.pick(raw) : null;
      const jobs = Array.isArray(picked) ? picked : [];
      // A 2xx response that produced a parseable jobs array (even empty) means
      // the board/slug exists. v.pick returning a real array (not null) on an OK
      // response is our signal the slug resolved.
      const isValidShape = r.ok && Array.isArray(picked);
      if (isValidShape && !slugValid) { slugValid = true; validVia = v.url; }
      // Paged feeds (SmartRecruiters, Rippling): keep requesting while the variant says
      // there's another page, so big boards aren't cut off at the first 100 postings.
      if (r.ok && jobs.length > 0 && typeof v.nextUrl === 'function') {
        let page = 1, nextRaw = raw;
        while (page < 15) {
          const nu = v.nextUrl(nextRaw, jobs.length, page);
          if (!nu) break;
          try {
            const r2 = (await smartFetch(nu, { ...opts, signal: AbortSignal.timeout(20000) })).r;
            if (!r2.ok) break;
            const t2 = await r2.text();
            try { nextRaw = JSON.parse(t2); } catch { nextRaw = { __html: t2 }; }
            const more = v.pick(nextRaw) || [];
            if (!more.length) break;
            jobs.push(...more);
          } catch (e) { break; }
          page++;
        }
      }
      // Extra source to merge in (Personio's XML for dates/descriptions, TeamTailor's board
      // page for jobs its RSS leaves out), deduped by id. alsoFn(get) → array | null.
      if (r.ok && !wrongType && v.alsoFn) {
        try {
          const get = async (u) => { const x = (await smartFetch(u, { method: 'GET', headers: { ...headers }, signal: AbortSignal.timeout(20000) })); if (!x.r.ok || (x.redirected && hostOf(x.finalUrl) !== hostOf(u))) { try { await x.r.body?.cancel(); } catch (e) {} return null; } return await x.r.text(); };
          const more = await v.alsoFn(get, jobs);
          if (Array.isArray(more)) {
            const have = new Map(jobs.map(j => [String(j.id), j]));
            for (const j of more) {
              const o = have.get(String(j.id));
              if (o) { for (const k of Object.keys(j)) if ((o[k] == null || o[k] === '' || (Array.isArray(o[k]) && !o[k].length)) && j[k] != null && j[k] !== '') o[k] = j[k]; }
              else { jobs.push(j); have.set(String(j.id), j); }
            }
          }
        } catch (e) {}
      }
      attempts.push({ url: v.url, status, found: jobs.length, validShape: isValidShape, ...(sf.worker ? { via: 'cloudflare-worker' } : {}), ...(v.optional ? { optional: true } : {}), ...(wrongType ? { note: 'got a web page, not job data' } : {}) });
      if (jobs.length > 0) {
        CACHE_HIT();
        return res.status(200).json({ jobs, count: jobs.length, platform, slug, used: v.url, slugValid: true, ...(debug ? { attempts } : {}) });
      }
    } catch (err) {
      const code = (err && err.cause && err.cause.code) || '';
      attempts.push({ url: v.url, error: String(err.message || err).slice(0, 80) + (code ? ` (${code})` : ''),
        ...(/ENOTFOUND|EAI_AGAIN|ERR_TLS_CERT_ALTNAME|CERT_/.test(code) ? { dns: true } : {}), ...(v.optional ? { optional: true } : {}) });
    }
  }

  // No jobs returned. Report whether the slug itself is valid (exists but empty)
  // versus not found at all, so the verifier can tell the difference.
  if (!slugValid && upstreamFailed(attempts)) return UPSTREAM_UNAVAILABLE();
  if (slugValid) CACHE_EMPTY(); else res.setHeader('Cache-Control', 'no-store');
  const deadTo = !slugValid && (attempts.find(a => a.dead) || {}).redirectedTo;
  return res.status(200).json({
    jobs: [],
    count: 0,
    platform,
    slug,
    slugValid,
    ...(deadTo ? { movedTo: deadTo } : {}),
    ...(slugValid ? { used: validVia, note: 'Slug is valid — board exists but has no open postings right now.' } : { note: 'Slug did not resolve to a valid job board.' }),
    ...(debug ? { attempts } : {}),
  });
}

function buildVariants(platform, slug) {
  const more = moreVariants(platform, slug);
  if (more) return more;
  switch (platform) {
    case 'greenhouse':
      return [
        { url: `https://boards-api.greenhouse.io/v1/boards/${slug}/jobs?content=true`, pick: d => d.jobs || [] },
        { url: `https://boards-api.greenhouse.io/v1/boards/${slug}/jobs`, pick: d => d.jobs || [] },
        // Boards hosted in Greenhouse's EU data centre (job-boards.eu.greenhouse.io) only answer here.
        { url: `https://boards-api.eu.greenhouse.io/v1/boards/${slug}/jobs?content=true`, optional: true, pick: d => d.jobs || [] },
      ];
    case 'lever':
      return [
        { url: `https://api.lever.co/v0/postings/${slug}?mode=json`, pick: d => Array.isArray(d) ? d : null },
        // EU-hosted Lever accounts (jobs.eu.lever.co) 404 on the US API.
        { url: `https://api.eu.lever.co/v0/postings/${slug}?mode=json`, optional: true, pick: d => Array.isArray(d) ? d : null },
      ];
    case 'ashby':
      return [
        // Public REST posting API — returns all jobs in one call, no pagination.
        // includeCompensation=true adds salary data. We filter out unlisted/draft jobs
        // (isListed===false) and attach any board-level compensation to each job so the
        // normalizer can read it per-job.
        { url: `https://api.ashbyhq.com/posting-api/job-board/${slug}?includeCompensation=true`,
          pick: d => {
            const jobs = (d.jobs || []).filter(j => j.isListed !== false);
            // If compensation came back at the top level (board-wide), expose it on each
            // job under _boardCompensation as a fallback for the normalizer.
            if (d.compensation) {
              for (const j of jobs) { if (!j.compensation) j._boardCompensation = d.compensation; }
            }
            return jobs;
          } },
      ];
    case 'workable':
      return [
        // Public widget API (www.workable.com/api/accounts/… now just redirects here).
        // The old {slug}.workable.com/spi/v3 endpoint needs an API key — it always answered 401.
        { url: `https://apply.workable.com/api/v1/widget/accounts/${slug}?details=true`, pick: d => (d && Array.isArray(d.jobs)) ? d.jobs : null },
        { url: `https://www.workable.com/api/accounts/${slug}?details=true`, allowRedirect: true, optional: true, pick: d => (d && Array.isArray(d.jobs)) ? d.jobs : null },
      ];
    case 'smartrecruiters':
      return [
        // 100 per page max; totalFound tells us how many exist (Ubisoft has far more than 100).
        { url: `https://api.smartrecruiters.com/v1/companies/${slug}/postings?limit=100`, pick: d => d.content || [],
          nextUrl: (d, have) => (d && d.totalFound > have) ? `https://api.smartrecruiters.com/v1/companies/${slug}/postings?limit=100&offset=${have}` : null },
      ];
    case 'recruitee':
      // A slug containing a dot is a studio's own careers domain hosted on Recruitee
      // (e.g. "careers.dovetailgames.com"); the same /api/offers/ endpoint lives there.
      if (String(slug).includes('.')) {
        return [{ url: `https://${String(slug).replace(/^https?:\/\//, '').replace(/\/+$/, '')}/api/offers/`, pick: d => d.offers || [] }];
      }
      return [
        { url: `https://${slug}.recruitee.com/api/offers/`, pick: d => d.offers || [] },
      ];
    case 'avature':
    case 'phenom':
      return [{ url: `https://${String(slug).replace(/^https?:\/\//, '')}`, html: true, pick: () => [] }]; // handled above
    case 'humi':
      // Humi (Canadian HR/payroll; JazzHR boards that moved here now show "Powered by Humi").
      // Public board: {slug}.applytojobs.ca, server-rendered, grouped by department; each job
      // links to /{department}/{id}. Parsed by extractHumi below.
      return [
        { url: `https://${String(slug).replace(/\.applytojobs\.ca.*$/i, '')}.applytojobs.ca/`, html: true, pick: d => extractHumi(d, slug) },
      ];
    case 'hibob': {
      // HiBob careers sites ({tenant}.careers.hibob.com) are script shells; the page loads
      // every published ad from its own /api/job-ad, naming the tenant in a
      // "companyidentifier" header (a name, not a secret). One unpaged answer: { jobAdDetails }.
      const t = String(slug).replace(/^https?:\/\//, '').replace(/\.careers\.hibob\.com.*$/i, '');
      return [
        { url: `https://${t}.careers.hibob.com/api/job-ad`, headers: { companyidentifier: t, Accept: 'application/json' }, noRelay: true,
          pick: d => (d && Array.isArray(d.jobAdDetails)) ? d.jobAdDetails.map(a => hibobJob(a, t)) : null },
      ];
    }
    case 'gusto':
      // Gusto Recruiting: public board at jobs.gusto.com/boards/{name-uuid}, server-rendered;
      // each opening links to /postings/{…}. Parsed by extractGusto.
      return [
        { url: `https://jobs.gusto.com/boards/${String(slug).replace(/^.*\/boards\//, '').replace(/[/?#].*$/, '')}`, html: true, pick: d => extractGusto(d) },
      ];
    case 'leapsome':
      // Leapsome Recruiting: public board at jobs.leapsome.com/{slug}, server-rendered —
      // jobs grouped by department, each linking to /{slug}/jobs/{job-slug} with
      // "Department · Location · Work arrangement · Full-time · Base salary". Parsed by extractLeapsome.
      return [
        { url: `https://jobs.leapsome.com/${encodeURIComponent(slug)}`, html: true, pick: d => extractLeapsome(d, slug) },
      ];
    case 'pinpoint':
      // Pinpoint: public JSON list of open postings at {slug}.pinpointhq.com/postings.json
      return [
        { url: `https://${slug}.pinpointhq.com/postings.json`, pick: d => (d && Array.isArray(d.data)) ? d.data : null },
      ];
    case 'hrmos':
      // HRMOS (common in Japan) has no public JSON API, but its board page lists every
      // open position as plain links in the HTML. Parsed by extractHrmos below.
      return [
        // The board shows 100 per page ("Showing 100 of 455") with ?page=2,3… links.
        { url: `https://hrmos.co/pages/${encodeURIComponent(slug)}/jobs`, html: true, pick: d => extractHrmos(d, slug),
          nextUrl: (d, have, page) => ((extractHrmos(d, slug) || []).length >= 100) ? `https://hrmos.co/pages/${encodeURIComponent(slug)}/jobs?page=${page + 1}` : null },
      ];
    case 'applytojob':
      // JazzHR has no public JSON API any more (/api/v1/jobs redirects to a not-found page).
      // The public board at {slug}.applytojob.com/apply lists every opening.
      return [
        { url: `https://${slug}.applytojob.com/apply`, html: true, pick: d => extractJazz(d, slug) },
      ];
    case 'bamboohr':
      return [
        { url: `https://${slug}.bamboohr.com/careers/list`, pick: d => (d && Array.isArray(d.result)) ? d.result : (d && Array.isArray(d.jobs)) ? d.jobs : null },
        { url: `https://${slug}.bamboohr.com/jobs/embed2.php?version=1.0.0`, html: true, pick: d => extractBamboo(d) },
      ];
    case 'jobvite':
      return [
        // The old JSON endpoints now redirect to Jobvite's support page. The public board
        // page lists every opening (title link /{slug}/job/{id} + location).
        { url: `https://jobs.jobvite.com/${slug}/jobs`, html: true, pick: d => extractJobvite(d, slug) },
      ];
    case 'paylocity':
      return [
        // Paylocity's slug is the company's GUID (from …/Recruiting/Jobs/All/{GUID}).
        // Public job feed first, then the board page's embedded data.
        { url: `https://recruiting.paylocity.com/recruiting/v2/api/feed/jobs/${slug}`, pick: d => paylocityJobs(d, slug) },
        { url: `https://recruiting.paylocity.com/Recruiting/Jobs/All/${slug}`, html: true, pick: d => paylocityJobs(extractPaylocityPage(d), slug) },
      ];
    case 'personio': {
      // Personio blocks its /xml feed for many requests now, and ?language=en hides
      // German-only jobs. The board page's own search.json lists EVERY published job (all
      // languages) and isn't blocked, so it's the main source. The XML feeds, when they
      // answer, add real posting dates and full descriptions to the same jobs.
      const host = (tld) => `${String(slug).replace(/\.jobs\.personio\.(de|com).*$/i, '')}.jobs.personio.${tld}`;
      const enrich = (tld) => async (get) => {
        const out = [];
        for (const q of ['?language=en', '']) {
          const t = await get(`https://${host(tld)}/xml${q}`);
          const arr = t ? extractPersonio({ __html: t }) : null;
          if (Array.isArray(arr)) for (const j of arr) if (!out.some(o => String(o.id) === String(j.id))) out.push(j);
        }
        return out;
      };
      const fromSearch = (tld) => (d) => Array.isArray(d) ? d.map(j => ({
        id: j.id, name: j.name || '', office: j.office || (Array.isArray(j.offices) ? j.offices.join(' / ') : ''),
        department: j.department || '', employmentType: j.employment_type || '', seniority: j.seniority || '',
        schedule: j.schedule || '', description: j.description || '', jobUrl: `https://${host(tld)}/job/${j.id}`,
      })).filter(j => j.id && j.name) : null;
      return [
        { url: `https://${host('de')}/search.json`, pick: fromSearch('de'), alsoFn: enrich('de') },
        { url: `https://${host('com')}/search.json`, pick: fromSearch('com'), alsoFn: enrich('com') },
        // Last resort: the XML feeds on their own.
        { url: `https://${host('de')}/xml`, html: true, optional: true, pick: d => extractPersonio(d) },
        { url: `https://${host('com')}/xml`, html: true, optional: true, pick: d => extractPersonio(d) },
      ];
    }
    case 'rippling': {
      // Rippling has two public board feeds: ats.rippling.com/api/v2 ({items,totalPages})
      // and api.rippling.com/platform/api/ats/v1 (a plain array, different host — useful
      // when the first is blocked). Board names often end in "-careers"; if the stored slug
      // doesn't, that form is tried too.
      const sl = String(slug).replace(/^.*ats\.rippling\.com\/(?:[a-z]{2}-[A-Z]{2}\/)?/, '').split('/')[0];
      const names = sl.endsWith('-careers') ? [sl] : [sl, `${sl}-careers`];
      const out = [];
      for (const n of names) {
        const opt = n !== sl;
        out.push({ url: `https://ats.rippling.com/api/v2/board/${n}/jobs?page=0&pageSize=100`, optional: opt, pick: d => (d && Array.isArray(d.items)) ? d.items : null,
          nextUrl: (d, have, page) => (d && d.totalPages > page) ? `https://ats.rippling.com/api/v2/board/${n}/jobs?page=${page}&pageSize=100` : null });
        out.push({ url: `https://api.rippling.com/platform/api/ats/v1/board/${n}/jobs`, optional: true, pick: d => Array.isArray(d) ? d : null });
      }
      // Last resort: the public board page. Rippling's APIs error on some boards (seen on
      // empty ones), but the page still says "There are currently no open roles" — a real,
      // empty board — or links each opening as /{board}/jobs/{uuid}.
      for (const n of names) out.push({ url: `https://ats.rippling.com/${n}/jobs`, html: true, optional: true, pick: d => extractRipplingPage(d, n) });
      return out;
    }
    case 'breezy':
      // BreezyHR public career feed. `{slug}.breezy.hr/json` returns an array of
      // published positions with full descriptions in one call. Some accounts use
      // `app.breezy.hr/api/company/{slug}/positions` as an alternate shape.
      return [
        { url: `https://${slug}.breezy.hr/json`, pick: d => Array.isArray(d) ? d : (d && (d.positions || d.jobs)) || null },
      ];
    case 'workday': {
      // Workday needs THREE pieces, encoded in the slug as "tenant:region:site"
      // e.g. "lnw:wd5:SciPlayExternalCareersSite" (from the careers URL
      // https://lnw.wd5.myworkdayjobs.com/SciPlayExternalCareersSite/...).
      // The public CXS listings endpoint is a POST with a JSON body and returns
      // { total, jobPostings:[{title, locationsText, externalPath, postedOn,...}] }.
      // Descriptions are NOT included here (they need a per-job GET on externalPath),
      // so listings show title/location/apply-link only.
      const parts = String(slug).split(':');
      const tenant = parts[0] || '';
      const region = parts[1] || 'wd1';
      const site = parts[2] || parts[0] || '';
      const base = `https://${tenant}.${region}.myworkdayjobs.com/wday/cxs/${tenant}/${site}`;
      const body = { appliedFacets: {}, limit: 20, offset: 0, searchText: '' };
      return [
        { url: `${base}/jobs`, method: 'POST', body,
          pick: d => (d.jobPostings || []).map(j => ({ ...j, __wdBase: base, __wdHost: `https://${tenant}.${region}.myworkdayjobs.com` })) },
      ];
    }
    case 'dayforce': {
      // Dayforce (Ceridian) public geo search API. Slug encodes two pieces as
      // "namespace:boardcode" e.g. "sciplay:CANDIDATEPORTAL" (from the careers URL
      // https://jobs.dayforcehcm.com/en-US/sciplay/CANDIDATEPORTAL). It's a POST
      // that returns FULL HTML descriptions in one call, paginated at 25/page.
      const parts = String(slug).split(':');
      const ns = parts[0] || '';
      const board = parts[1] || 'CANDIDATEPORTAL';
      return [
        { url: `https://jobs.dayforcehcm.com/api/geo/${ns}/jobposting/search`, method: 'POST',
          body: { clientNamespace: ns, jobBoardCode: board, cultureCode: 'en-US', distanceUnit: 0, paginationStart: 0 },
          pick: d => (d.jobPostings || d.JobPostings || []).map(j => ({ ...j, __dfNs: ns, __dfBoard: board })) },
      ];
    }
    case 'teamtailor': {
      // TeamTailor career sites publish an RSS feed (title, link, pubDate, description,
      // locations, department) — but the RSS can leave jobs out, and on a custom domain the
      // {slug}.teamtailor.com feed is empty. So every RSS read is merged with the board page
      // itself (/jobs, all pages), and the custom-domain guesses include jobs.{slug}.com.
      const tt = (h) => ({ url: `https://${h}/jobs.rss`, html: true, pick: d => extractTeamtailorRss(d), alsoFn: teamtailorBoard(h) });
      const own = String(slug).includes('.') ? String(slug).replace(/^https?:\/\//, '').replace(/\/.*$/, '') : '';
      return [
        ...(own ? [tt(own)] : []),
        tt(`${slug}.teamtailor.com`),
        ...(own ? [] : [
          { ...tt(`jobs.${slug}.com`), optional: true },
          { ...tt(`career.${slug}.com`), optional: true },
          { ...tt(`careers.${slug}.com`), optional: true },
        ]),
      ];
    }
    default:
      return null;
  }
}

// Parse Personio's XML job feed into an array of plain job objects.
// The feed wraps each posting in a <position> element with child tags like
// <name>, <office>, <department>, <employmentType>, <jobDescriptions>, etc.
function extractPersonio(d) {
  const xml = (d && d.__html) ? d.__html : (typeof d === 'string' ? d : '');
  if (!xml) return null;
  // A real feed (root <workzag-jobs>) with no <position> = valid board, no openings.
  if (!/<position[ >]/i.test(xml)) return /<workzag-jobs/i.test(xml) ? [] : null;
  const jobs = [];
  const blocks = xml.match(/<position[\s\S]*?<\/position>/gi) || [];
  const tag = (block, name) => {
    const m = block.match(new RegExp(`<${name}[^>]*>([\\s\\S]*?)<\\/${name}>`, 'i'));
    if (!m) return '';
    return m[1].replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1').trim();
  };
  for (const b of blocks) {
    // Concatenate all <jobDescription><value> blocks into one description.
    const descParts = (b.match(/<value>[\s\S]*?<\/value>/gi) || [])
      .map(v => v.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1').replace(/<\/?value>/gi, '').trim());
    jobs.push({
      id: tag(b, 'id'),
      name: tag(b, 'name'),
      office: tag(b, 'office'),
      department: tag(b, 'department'),
      employmentType: tag(b, 'employmentType'),
      schedule: tag(b, 'schedule'),
      seniority: tag(b, 'seniority'),
      yearsOfExperience: tag(b, 'yearsOfExperience'),
      occupation: tag(b, 'occupationCategory') || tag(b, 'occupation'),
      createdAt: tag(b, 'createdAt'),
      description: descParts.join('\n\n'),
      jobUrl: tag(b, 'url'),
    });
  }
  return jobs;
}

function extractBamboo(d) {
  if (d && d.__html) {
    const m = d.__html.match(/"result"\s*:\s*(\[[\s\S]*?\])\s*[,}]/);
    if (m) { try { return JSON.parse(m[1]); } catch { return null; } }
    return null;
  }
  return (d && Array.isArray(d.result)) ? d.result : null;
}

// Parse a TeamTailor career-site RSS feed into plain job objects.
function extractTeamtailorRss(d) {
  const xml = (d && d.__html) ? d.__html : (typeof d === 'string' ? d : '');
  if (!xml || !/<rss[\s>]/i.test(xml)) return null; // not a feed → let the next variant try
  const unCdata = s => String(s || '').replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1').trim();
  const decode = s => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&');
  const tag = (block, name) => {
    const m = block.match(new RegExp(`<${name}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/${name}>`, 'i'));
    return m ? unCdata(m[1]) : '';
  };
  const jobs = [];
  for (const b of (xml.match(/<item[\s>][\s\S]*?<\/item>/gi) || [])) {
    const locs = (b.match(/<tt:location[\s>][\s\S]*?<\/tt:location>/gi) || []).map(l => ({
      name: decode(tag(l, 'tt:name')), city: decode(tag(l, 'tt:city')), country: decode(tag(l, 'tt:country')),
    }));
    const link = decode(tag(b, 'link'));
    const idm = link.match(/\/jobs\/(\d+)/);
    jobs.push({
      id: idm ? idm[1] : (tag(b, 'guid') || link),
      title: decode(tag(b, 'title')),
      link,
      pubDate: tag(b, 'pubDate'),
      description: decode(tag(b, 'description')),
      department: decode(tag(b, 'tt:department')),
      role: decode(tag(b, 'tt:role')),
      remoteStatus: tag(b, 'remoteStatus'),
      locations: locs,
    });
  }
  return jobs;
}

// Parse an HRMOS board page (https://hrmos.co/pages/{slug}/jobs) into job objects.
// Each opening is a link to /pages/{slug}/jobs/{id}; the link's text holds the title
// (and often the office). Returns null when the page isn't an HRMOS board.
function extractHrmos(d, slug) {
  const html = (d && d.__html) ? d.__html : (typeof d === 'string' ? d : '');
  if (!html || !/hrmos/i.test(html)) return null;
  const esc = String(slug).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const re = new RegExp(`<a\\b[^>]*href=["'](?:https?://hrmos\\.co)?/pages/${esc}/jobs/([A-Za-z0-9_-]+)[^"']*["'][^>]*>([\\s\\S]*?)</a>`, 'gi');
  const decode = s => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&');
  const PLACE = /[都道府県]|市|区|リモート|在宅|remote|tokyo|osaka|kyoto|fukuoka|japan|日本/i;
  const seen = new Set(), jobs = [];
  let m;
  while ((m = re.exec(html))) {
    const id = m[1];
    if (seen.has(id)) continue;
    const inner = m[2];
    const parts = inner.split(/<[^>]+>/).map(s => decode(s).replace(/\s+/g, ' ').trim()).filter(Boolean);
    if (!parts.length) continue;
    // Prefer an element marked as the title; otherwise the first text that isn't a
    // status/employment-type label (正社員 = full-time, 新着 = new, etc.).
    const LABEL = /^(正社員|契約社員|業務委託|アルバイト|パート|派遣社員|インターン|新着|NEW|募集中|急募|雇用形態|職種|勤務地|full[- ]?time|part[- ]?time|contract|intern(ship)?)$/i;
    const tm = inner.match(/class=["'][^"']*(?:title|name|heading)[^"']*["'][^>]*>\s*([^<]{2,200})</i);
    const title = (tm && decode(tm[1]).replace(/\s+/g, ' ').trim()) || parts.find(s => s.length >= 2 && !LABEL.test(s)) || '';
    if (!title || title.length > 200) continue;
    seen.add(id);
    // Short text only: some boards put a description teaser in the card, and it mentions
    // places too (Game Freak's showed whole job descriptions as the "location").
    const place = parts.slice(1).find(s => s.length <= 80 && PLACE.test(s)) || '';
    jobs.push({ id, title, url: `https://hrmos.co/pages/${slug}/jobs/${id}`, location: place });
  }
  return jobs;
}

// Avature search results → job objects. Each job is an <article class="article--result">
// with the title link, location, "Role ID", worker type and department (EA puts the
// studio/team there, e.g. "EA Studios - Respawn").
function extractAvature(html, host) {
  const decode = s => String(s || '').replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&#39;|&#039;/g, "'").replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/\s+/g, ' ').trim();
  const span = (block, cls) => { const m = block.match(new RegExp(`class=["'][^"']*\\b${cls}\\b[^"']*["'][^>]*>([\\s\\S]*?)</`, 'i')); return m ? decode(m[1]) : ''; };
  const jobs = [];
  const blocks = html.split(/<article\b/i).slice(1);
  for (const b of blocks) {
    if (!/article--result/i.test(b.slice(0, 200))) continue;
    const a = b.match(/<a\b[^>]*href=["']([^"']*\/JobDetail\/[^"']*?\/(\d+))(?:[?#][^"']*)?["'][^>]*>([\s\S]*?)<\/a>/i);
    if (!a) continue;
    const title = decode(a[3]);
    if (!title) continue;
    let url = a[1];
    if (!/^https?:/i.test(url)) url = `https://${host.split('/')[0]}${url.startsWith('/') ? '' : '/'}${url}`;
    const department = span(b, 'list-item-department');
    const hint = department.includes(' - ') ? department.split(' - ').pop().trim() : department;
    jobs.push({
      id: a[2], title, url,
      location: span(b, 'list-item-location'),
      workerType: span(b, 'list-item-workerType'),
      department,
      __studioHint: hint,
    });
  }
  return jobs;
}

// Phenom career site → { total, jobs } from the embedded `phApp.ddo = {...};` JSON.
function extractPhenom(html) {
  const i = html.indexOf('phApp.ddo');
  if (i < 0) return null;
  const s = html.indexOf('{', i);
  if (s < 0) return null;
  // Walk braces (respecting strings) to find the end of the object literal.
  let depth = 0, inStr = false, esc = false, end = -1;
  for (let k = s; k < html.length; k++) {
    const c = html[k];
    if (inStr) { if (esc) esc = false; else if (c === '\\') esc = true; else if (c === '"') inStr = false; continue; }
    if (c === '"') inStr = true;
    else if (c === '{') depth++;
    else if (c === '}') { depth--; if (depth === 0) { end = k; break; } }
  }
  if (end < 0) return null;
  try {
    const ddo = JSON.parse(html.slice(s, end + 1));
    const r = ddo.eagerLoadRefineSearch || {};
    const jobs = (r.data && Array.isArray(r.data.jobs)) ? r.data.jobs : [];
    return { total: r.totalHits || jobs.length, jobs };
  } catch (e) { return null; }
}

const hostOf = (u) => { try { return new URL(u).host.toLowerCase(); } catch (e) { return ''; } };
const _dec = (s) => String(s || '').replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&#39;|&#039;|&apos;/g, "'").replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/\s+/g, ' ').trim();

// Jobvite board page (jobs.jobvite.com/{slug}/jobs): every opening is a link to
// /{slug}/job/{id}; the row's next cell (class jv-job-list-location) holds the location,
// and the nearest heading above is the department. Null when it isn't a Jobvite board.
function extractJobvite(d, slug) {
  const html = (d && d.__html) || '';
  if (!/jobvite|class=["'][^"']*\bjv-/i.test(html)) return null;
  const esc = String(slug).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const re = new RegExp(`<a\\b[^>]*href=["'](?:https?://jobs\\.jobvite\\.com)?/${esc}/job/([A-Za-z0-9]+)[^"']*["'][^>]*>([\\s\\S]*?)</a>`, 'gi');
  const jobs = [], seen = new Set();
  let m;
  while ((m = re.exec(html))) {
    const id = m[1], title = _dec(m[2]);
    if (!title || seen.has(id) || /apply|general application/i.test(title) && title.length < 20) continue;
    seen.add(id);
    const after = html.slice(m.index, m.index + 1500);
    const row = after.split(/<\/tr>|<\/li>/i)[0];
    const lm = row.match(/class=["'][^"']*location[^"']*["'][^>]*>([\s\S]*?)<\/(?:td|div|span|p)>/i) || row.match(/<\/a>[\s\S]*?<td[^>]*>([\s\S]*?)<\/td>/i);
    const before = html.slice(Math.max(0, m.index - 4000), m.index);
    const hs = [...before.matchAll(/<h[2-4][^>]*>([\s\S]*?)<\/h[2-4]>/gi)];
    jobs.push({ id, title, url: `https://jobs.jobvite.com/${slug}/job/${id}`, detailUrl: `https://jobs.jobvite.com/${slug}/job/${id}`,
      location: lm ? _dec(lm[1]) : '', department: hs.length ? _dec(hs[hs.length - 1][1]) : '' });
  }
  if (!jobs.length && !/jv-job-list|jv-page|class=["'][^"']*jv-/i.test(html)) return null;
  return jobs;
}

// JazzHR board ({slug}.applytojob.com/apply): each opening links to
// {slug}.applytojob.com/apply/{code}/{title-slug}; location and department sit in the
// small list under the title. Null when it isn't a JazzHR board.
function extractJazz(d, slug) {
  const html = (d && d.__html) || '';
  if (!/applytojob|jazzhr|resumator/i.test(html)) return null;
  const re = /<a\b[^>]*href=["']((?:https?:\/\/[a-z0-9-]+\.applytojob\.com)?\/apply\/([A-Za-z0-9]{6,})\/[^"'?#]*)[^"']*["'][^>]*>([\s\S]*?)<\/a>/gi;
  const jobs = [], seen = new Set();
  let m;
  while ((m = re.exec(html))) {
    const code = m[2], title = _dec(m[3]);
    if (!title || seen.has(code) || /^(apply|view|apply now|view job)$/i.test(title)) continue;
    seen.add(code);
    const after = html.slice(m.index, m.index + 1200).split(/<\/li>\s*<li[^>]*class=["'][^"']*list-group-item[^"']*["']/i)[0];
    const items = [...after.matchAll(/<li[^>]*>([\s\S]*?)<\/li>/gi)].map(x => _dec(x[1])).filter(Boolean);
    const mapIdx = after.search(/map-marker|location/i);
    const loc = mapIdx >= 0 ? _dec((after.slice(mapIdx).match(/>([^<]{2,120})</) || [])[1] || '') : (items[0] || '');
    const dIdx = after.search(/sitemap|department/i);
    const dept = dIdx >= 0 ? _dec((after.slice(dIdx).match(/>([^<]{2,120})</) || [])[1] || '') : '';
    let url = m[1];
    if (!/^https?:/i.test(url)) url = `https://${slug}.applytojob.com${url}`;
    jobs.push({ id: code, title, board_url: url, location: loc, department: dept });
  }
  if (!jobs.length && !/no open positions|list-group|jobs-list|resumator/i.test(html)) return null;
  return jobs;
}

// Paylocity: the job feed JSON or the board page's embedded data → plain job objects.
function paylocityJobs(d, slug) {
  if (!d || d.__html) return null;
  const list = Array.isArray(d) ? d : (d.jobs || d.Jobs || d.data || null);
  if (!Array.isArray(list)) return null;
  return list.map(j => {
    const L = j.jobLocation || j.JobLocation || j.location || {};
    const id = j.jobId || j.JobId || j.id || j.Id;
    return {
      id, title: j.title || j.jobTitle || j.JobTitle || j.Title || '',
      url: j.displayUrl || j.applyUrl || j.url || (id ? `https://recruiting.paylocity.com/Recruiting/Jobs/Details/${id}` : `https://recruiting.paylocity.com/Recruiting/Jobs/All/${slug}`),
      description: j.description || j.Description || j.jobDescription || '',
      city: L.city || L.City || '', state: L.state || L.State || '',
      location: typeof L === 'string' ? L : (L.locationDisplayName || L.LocationDisplayName || L.name || j.LocationName || j.locationName || ''),
      postedDate: j.publishedDate || j.PublishedDate || j.postedDate || j.PostedDate || j.datePosted || null,
      department: j.hiringDepartment || j.HiringDepartment || j.department || '',
    };
  }).filter(j => j.title);
}
function extractPaylocityPage(d) {
  const html = (d && d.__html) || '';
  const i = html.search(/window\.pageData\s*=/);
  if (i < 0) return null;
  const s = html.indexOf('{', i);
  let depth = 0, inStr = false, esc = false;
  for (let k = s; k < html.length; k++) {
    const c = html[k];
    if (inStr) { if (esc) esc = false; else if (c === '\\') esc = true; else if (c === '"') inStr = false; continue; }
    if (c === '"') inStr = true; else if (c === '{') depth++;
    else if (c === '}' && --depth === 0) { try { return JSON.parse(html.slice(s, k + 1)); } catch (e) { return null; } }
  }
  return null;
}

// Humi board ({slug}.applytojobs.ca): server-rendered, jobs grouped under department
// headings; each job links to /{department}/{id} and shows "[remote|hybrid] City, Region,
// Country . [full-time] . Month D, YYYY". Null when the page isn't a Humi board.
function extractHumi(d, slug) {
  const html = (d && d.__html) || '';
  if (!/applytojobs|humi|Job Board|Job Posting/i.test(html)) return null;
  const host = `${String(slug).replace(/\.applytojobs\.ca.*$/i, '')}.applytojobs.ca`;
  const re = /<a\b[^>]*href=["'](?:https?:\/\/[a-z0-9-]+\.applytojobs\.ca)?\/([^"'\/?#]+)\/(\d+)\/?["'][^>]*>([\s\S]*?)<\/a>/gi;
  const DATE = /\b(January|February|March|April|May|June|July|August|September|October|November|December)\s+\d{1,2},\s+\d{4}\b/;
  const jobs = [], seen = new Set();
  let m;
  while ((m = re.exec(html))) {
    const id = m[2];
    if (seen.has(id)) continue;
    const parts = m[3].split(/<[^>]+>/).map(_dec).filter(Boolean);
    // Inner text of the link, or (when the link holds only the title) the text right after it.
    const tail = parts.length > 1 ? parts.slice(1) : html.slice(re.lastIndex, re.lastIndex + 900).split(/<a\b/i)[0].split(/<[^>]+>/).map(_dec).filter(Boolean);
    const title = parts[0] || '';
    if (!title || title.length > 200 || /^(apply|view|learn more)$/i.test(title)) continue;
    seen.add(id);
    const meta = tail.join(' ').replace(/\s+\.\s+/g, ' . ').trim();
    const date = (meta.match(DATE) || [])[0] || '';
    let loc = meta.split(' . ')[0] || '';
    let work = '';
    const wm = loc.match(/^(remote|hybrid|on-?site|in[- ]office)\s+/i);
    if (wm) { work = wm[1].toLowerCase(); loc = loc.slice(wm[0].length); }
    if (DATE.test(loc)) loc = '';
    const dept = decodeURIComponent(m[1].replace(/\+/g, ' ')).replace(/\b\w/g, c => c.toUpperCase());
    const type = (meta.match(/\b(full[- ]time|part[- ]time|contract|internship|temporary|casual)\b/i) || [])[1] || '';
    jobs.push({ id, title, url: `https://${host}/${m[1]}/${id}`, location: loc, workplace: work, department: dept, employmentType: type, postedDate: date });
  }
  if (!jobs.length && !/Job Board|No (open|current) (positions|openings|job postings)|0 Job Postings/i.test(html)) return null;
  return jobs;
}

// Leapsome board (jobs.leapsome.com/{slug}) → job objects. Each opening links to
// /{slug}/jobs/{job-slug}; the card shows the title, then department, location, work
// arrangement (On-site/Hybrid/Remote), employment type and an optional salary band.
// Null when the page isn't a Leapsome board.
function extractLeapsome(d, slug) {
  const html = (d && d.__html) || '';
  if (!/leapsome|Open positions/i.test(html)) return null;
  const esc = String(slug).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const re = new RegExp(`<a\\b[^>]*href=["'](?:https?://jobs\\.leapsome\\.com)?/${esc}/jobs/([a-z0-9][a-z0-9-]*)/?["'][^>]*>([\\s\\S]*?)</a>`, 'gi');
  const TYPES = /\b(full[- ]time|part[- ]time|contract|internship|working student|temporary|freelance)\b/i;
  const WORK = /\b(on-?site|hybrid|remote)\b/i;
  const jobs = [], seen = new Set();
  let m;
  while ((m = re.exec(html))) {
    const id = m[1];
    if (seen.has(id)) continue;
    let parts = m[2].split(/<[^>]+>/).map(_dec).filter(Boolean);
    if (parts.length <= 1) parts = parts.concat(html.slice(re.lastIndex, re.lastIndex + 800).split(/<a\b/i)[0].split(/<[^>]+>/).map(_dec).filter(Boolean));
    const title = parts[0] || '';
    if (!title || /^(apply( now)?|view( job)?|see (all|more))$/i.test(title)) continue;
    seen.add(id);
    const before = html.slice(Math.max(0, m.index - 6000), m.index);
    const hs = [...before.matchAll(/<h[1-3][^>]*>([\s\S]*?)<\/h[1-3]>/gi)].map(x => _dec(x[1])).filter(t => t && !/open positions/i.test(t));
    const dept = hs.length ? hs[hs.length - 1] : '';
    const rest = parts.slice(1);
    const salary = rest.find(x => /salary|[€$£]\s?\d|\d\s?[€$£]/i.test(x)) || '';
    let meta = rest.filter(x => x !== salary).join(' · ').replace(/\s*·\s*/g, ' · ');
    const type = (meta.match(TYPES) || [])[1] || '';
    const work = ((meta.match(WORK) || [])[1] || '').toLowerCase();
    let loc = meta.replace(TYPES, '').replace(WORK, '');
    if (dept) loc = loc.replace(new RegExp('^\\s*' + dept.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\b'), '');
    loc = loc.split('·').map(x => x.trim()).filter(Boolean).filter(x => x !== dept)[0] || '';
    jobs.push({ id, title, url: `https://jobs.leapsome.com/${slug}/jobs/${id}`, department: dept, location: loc.slice(0, 120),
      workplace: work.replace('onsite', 'on-site'), employmentType: type, salary: salary.replace(/^.*?salary:?\s*/i, '') });
  }
  if (!jobs.length && !/Open positions|No open positions/i.test(html)) return null;
  return jobs;
}

// TeamTailor board page(s) → the same shape as the RSS items. Follows ?page=2,3… while
// new jobs keep appearing (max 10 pages).
function teamtailorBoard(host) {
  return async (get) => {
    const out = [], seen = new Set();
    for (let page = 1; page <= 10; page++) {
      const html = await get(`https://${host}/jobs${page > 1 ? `?page=${page}` : ''}`);
      if (!html) break;
      let added = 0;
      const re = /<a\b[^>]*href=["'](?:https?:\/\/[^"'\/]+)?\/jobs\/(\d+)(?:-[^"'?#]*)?["'][^>]*>([\s\S]*?)<\/a>/gi;
      let m;
      while ((m = re.exec(html))) {
        const id = m[1];
        if (seen.has(id)) continue;
        const parts = m[2].split(/<[^>]+>/).map(_dec).filter(Boolean);
        const title = parts[0] || '';
        if (!title || /^(apply|read more|see job|view)$/i.test(title)) continue;
        seen.add(id); added++;
        const tail = (parts.length > 1 ? parts.slice(1) : html.slice(re.lastIndex, re.lastIndex + 600).split(/<a\b/i)[0].split(/<[^>]+>/).map(_dec).filter(Boolean)).join(' · ');
        const bits = tail.split(/\s*[·•|]\s*/).map(x => x.trim()).filter(Boolean);
        const remote = bits.find(x => /^(remote|hybrid|fully remote|on-?site)$/i.test(x)) || '';
        const rest = bits.filter(x => x !== remote);
        out.push({ id, title, link: `https://${host}/jobs/${id}`, pubDate: '', description: '',
          department: rest.length > 1 ? rest[0] : '', locations: (rest.length > 1 ? rest.slice(1, 2) : rest.slice(0, 1)).map(n => ({ name: n })),
          remoteStatus: /remote/i.test(remote) ? 'fully' : /hybrid/i.test(remote) ? 'hybrid' : '' });
      }
      if (!added || !new RegExp(`[?&]page=${page + 1}\\b`).test(html)) break;
    }
    return out;
  };
}

// HiBob job ad → plain job object (field names vary a little between tenants).
function hibobJob(a, tenant) {
  const pick = (...v) => v.find(x => x != null && x !== '') ;
  const sec = (x) => typeof x === 'string' ? x : (x && (x.html || x.text || x.value)) || '';
  const parts = [a.description, a.companyDescription, a.responsibilities, a.requirements, a.benefits]
    .concat(Array.isArray(a.sections) ? a.sections.map(s => `${s.title ? `<h3>${s.title}</h3>` : ''}${sec(s.content || s.body || s)}`) : [])
    .map(sec).filter(Boolean);
  const locs = Array.isArray(a.locations) ? a.locations : Array.isArray(a.postingLocations) ? a.postingLocations : [];
  const locName = (l) => typeof l === 'string' ? l : [l.city || l.name, l.region || l.state, l.country].filter(Boolean).join(', ');
  return {
    id: a.id, title: pick(a.title, a.name, a.jobTitle) || '',
    url: `https://${tenant}.careers.hibob.com/jobs/${a.id}`,
    description: parts.join('\n'),
    location: locs.length ? locs.map(locName).filter(Boolean).join(' / ') : (typeof a.site === 'string' ? a.site : (a.site && a.site.name) || a.location || ''),
    workplace: String(pick(a.workspaceType, a.workplaceType, a.workspace) || '').toLowerCase(),
    department: typeof a.department === 'string' ? a.department : (a.department && a.department.name) || '',
    employmentType: pick(a.employmentType, a.employment) || '',
    postedDate: pick(a.publishedAt, a.publishDate, a.publishedDate, a.createdAt, a.creationDate) || null,
  };
}

// Gusto board (jobs.gusto.com/boards/…) → jobs. Each opening links to /postings/{…};
// the row shows "Title  City, ST  [Remote]  [$x - $y per year ·] Full time".
function extractRipplingPage(d, board) {
  const html = (d && d.__html) || '';
  if (!/rippling/i.test(html)) return null;
  const esc = board.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const re = new RegExp(`<a\\b[^>]*href=["'](?:https?://ats\\.rippling\\.com)?(?:/[a-z]{2}-[A-Z]{2})?/${esc}/jobs/([0-9a-f-]{36})["'][^>]*>([\\s\\S]*?)</a>`, 'gi');
  const jobs = [], seen = new Set(); let m;
  while ((m = re.exec(html))) {
    if (seen.has(m[1])) continue;
    const parts = m[2].split(/<[^>]+>/).map(_dec).filter(Boolean);
    if (!parts[0]) continue; seen.add(m[1]);
    jobs.push({ uuid: m[1], name: parts[0], url: `https://ats.rippling.com/${board}/jobs/${m[1]}`, workLocation: { label: parts.slice(1).join(' · ') } });
  }
  if (!jobs.length && !/no open roles|no open positions|no current openings/i.test(html)) return null;
  return jobs;
}

function extractGusto(d) {
  const html = (d && d.__html) || '';
  if (!/gusto/i.test(html)) return null;
  const re = /<a\b[^>]*href=["'](?:https?:\/\/jobs\.gusto\.com)?(\/postings\/[a-z0-9-]+)["'][^>]*>([\s\S]*?)<\/a>/gi;
  const jobs = [], seen = new Set();
  let m;
  while ((m = re.exec(html))) {
    const path = m[1];
    if (seen.has(path) || /\/applicants/.test(path)) continue;
    let parts = m[2].split(/<[^>]+>/).map(_dec).filter(Boolean);
    if (parts.length <= 1) parts = parts.concat(html.slice(re.lastIndex, re.lastIndex + 500).split(/<a\b/i)[0].split(/<[^>]+>/).map(_dec).filter(Boolean));
    const title = parts[0] || '';
    if (!title || /^(apply|view)/i.test(title)) continue;
    seen.add(path);
    const meta = parts.slice(1).join(' · ');
    const pay = (meta.match(/\$[\d,.]+(?:\s*-\s*\$[\d,.]+)?\s*per\s*(?:year|hour|month)/i) || [])[0] || '';
    const type = (meta.match(/\b(full time|part time|contractor|contract|internship|temporary|seasonal)\b/i) || [])[1] || '';
    const remote = /\bremote\b/i.test(meta);
    const loc = meta.replace(pay, '').replace(new RegExp(type, 'i'), '').replace(/\bremote\b/i, '').split('·').map(x => x.trim()).filter(Boolean)[0] || '';
    const idm = path.match(/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i);
    jobs.push({ id: idm ? idm[1] : path, title, url: `https://jobs.gusto.com${path}`, location: loc, workplace: remote ? 'remote' : '', employmentType: type, salary: pay });
  }
  if (!jobs.length && !/Open Positions|no open positions|job board is closed/i.test(html)) return null;
  return jobs;
}