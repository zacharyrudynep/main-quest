// pages/api/jobs/ats.js
// Universal ATS proxy — fetches jobs from public hiring-platform APIs.
// For each platform it tries one or more known public endpoint variants and
// uses whichever returns usable data. No API key or auth for the public feeds.
//
// Call it like: /api/jobs/ats?platform=greenhouse&slug=riotgames
// Returns: { jobs: [...], count: N, platform, slug, used }

export default async function handler(req, res) {
  const { platform, slug, debug } = req.query;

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
  const upstreamFailed = (atts) => atts.some(a => a.error || a.status === 429 || (a.status >= 500 && a.status < 600));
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

  const headers = {
    'User-Agent': 'Mozilla/5.0 (compatible; MainQuest/1.0; +https://main-quest-beta.vercel.app)',
    'Accept': 'application/json, text/plain, */*',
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
    // Dayforce geo search: POST, paginated by paginationStart (25/page), returns
    // maxCount (total) and jobPostings with full descriptions.
    const v = variants[0];
    const ns = String(slug).split(':')[0] || '';
    const board = String(slug).split(':')[1] || 'CANDIDATEPORTAL';
    const dfHeaders = { ...headers, 'Content-Type': 'application/json',
      'Referer': `https://jobs.dayforcehcm.com/en-US/${ns}/${board}` };
    try {
      let start = 0, all = [], maxCount = null, pages = 0;
      while (pages < 40) { // hard cap (1000 jobs)
        const body = { clientNamespace: ns, jobBoardCode: board, cultureCode: 'en-US', distanceUnit: 0, paginationStart: start };
        const r = await fetch(v.url, { method: 'POST', headers: dfHeaders, body: JSON.stringify(body), signal: AbortSignal.timeout(20000) });
        if (!r.ok) { attempts.push({ url: v.url, status: r.status, start }); break; }
        const raw = await r.json();
        if (maxCount === null) maxCount = raw.maxCount || raw.MaxCount || 0;
        const page = (raw.jobPostings || raw.JobPostings || []).map(j => ({ ...j, __dfNs: ns, __dfBoard: board }));
        all = all.concat(page);
        slugValid = true; validVia = v.url;
        pages++; start += 25;
        if (page.length === 0 || all.length >= (maxCount || 0)) break;
      }
      attempts.push({ url: v.url, status: 200, found: all.length, total: maxCount });
      if (all.length > 0) {
        CACHE_HIT();
        return res.status(200).json({ jobs: all, count: all.length, platform, slug, used: v.url, slugValid: true, ...(debug ? { attempts } : {}) });
      }
    } catch (err) {
      attempts.push({ url: v.url, error: err.message.slice(0, 80) });
    }
    if (slugValid) CACHE_EMPTY(); else res.setHeader('Cache-Control', 'no-store');
    return res.status(200).json({ jobs: [], count: 0, platform, slug, slugValid,
      ...(slugValid ? { used: validVia, note: 'Slug is valid — board exists but has no open postings right now.' } : { note: 'Slug did not resolve to a valid job board.' }),
      ...(debug ? { attempts } : {}) });
  }

  for (const v of variants) {
    try {
      const opts = { method: v.method || 'GET', headers: { ...headers }, signal: AbortSignal.timeout(20000) };
      if (v.body) { opts.body = JSON.stringify(v.body); opts.headers['Content-Type'] = 'application/json'; }
      const r = await fetch(v.url, opts);
      const status = r.status;
      const ct = r.headers.get('content-type') || '';
      let raw;
      if (ct.includes('application/json')) {
        raw = await r.json();
      } else {
        const txt = await r.text();
        try { raw = JSON.parse(txt); } catch { raw = { __html: txt }; }
      }
      const jobs = r.ok ? (v.pick(raw) || []) : [];
      // A 2xx response that produced a parseable jobs array (even empty) means
      // the board/slug exists. v.pick returning a real array (not null) on an OK
      // response is our signal the slug resolved.
      const picked = r.ok ? v.pick(raw) : null;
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
            const r2 = await fetch(nu, { ...opts, signal: AbortSignal.timeout(20000) });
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
      attempts.push({ url: v.url, status, found: jobs.length, validShape: isValidShape });
      if (jobs.length > 0) {
        CACHE_HIT();
        return res.status(200).json({ jobs, count: jobs.length, platform, slug, used: v.url, slugValid: true, ...(debug ? { attempts } : {}) });
      }
    } catch (err) {
      attempts.push({ url: v.url, error: err.message.slice(0, 80) });
    }
  }

  // No jobs returned. Report whether the slug itself is valid (exists but empty)
  // versus not found at all, so the verifier can tell the difference.
  if (!slugValid && upstreamFailed(attempts)) return UPSTREAM_UNAVAILABLE();
  if (slugValid) CACHE_EMPTY(); else res.setHeader('Cache-Control', 'no-store');
  return res.status(200).json({
    jobs: [],
    count: 0,
    platform,
    slug,
    slugValid,
    ...(slugValid ? { used: validVia, note: 'Slug is valid — board exists but has no open postings right now.' } : { note: 'Slug did not resolve to a valid job board.' }),
    ...(debug ? { attempts } : {}),
  });
}

function buildVariants(platform, slug) {
  switch (platform) {
    case 'greenhouse':
      return [
        { url: `https://boards-api.greenhouse.io/v1/boards/${slug}/jobs?content=true`, pick: d => d.jobs || [] },
        { url: `https://boards-api.greenhouse.io/v1/boards/${slug}/jobs`, pick: d => d.jobs || [] },
      ];
    case 'lever':
      return [
        { url: `https://api.lever.co/v0/postings/${slug}?mode=json`, pick: d => Array.isArray(d) ? d : [] },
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
        // Public account widget API
        { url: `https://${slug}.workable.com/spi/v3/jobs`, pick: d => d.jobs || d.results || [] },
        { url: `https://www.workable.com/api/accounts/${slug}?details=true`, pick: d => d.jobs || d.results || [] },
        { url: `https://apply.workable.com/api/v1/widget/accounts/${slug}?details=true`, pick: d => d.jobs || [] },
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
      return [{ url: `https://${String(slug).replace(/^https?:\/\//, '')}`, pick: () => [] }]; // handled above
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
        { url: `https://hrmos.co/pages/${encodeURIComponent(slug)}/jobs`, pick: d => extractHrmos(d, slug),
          nextUrl: (d, have, page) => ((extractHrmos(d, slug) || []).length >= 100) ? `https://hrmos.co/pages/${encodeURIComponent(slug)}/jobs?page=${page + 1}` : null },
      ];
    case 'applytojob':
      return [
        { url: `https://${slug}.applytojob.com/api/v1/jobs`, pick: d => d.jobs || (Array.isArray(d) ? d : []) },
      ];
    case 'bamboohr':
      return [
        { url: `https://${slug}.bamboohr.com/careers/list`, pick: d => d.result || d.jobs || [] },
        { url: `https://${slug}.bamboohr.com/jobs/embed2.php?version=1.0.0`, pick: d => extractBamboo(d) },
      ];
    case 'jobvite':
      return [
        { url: `https://jobs.jobvite.com/api/v2/company/${slug}/jobs`, pick: d => (d && (d.requisitions || d.jobs)) || null },
        { url: `https://app.jobvite.com/CompanyJobs/Careers.aspx?c=${slug}&mode=json`, pick: d => (d && d.jobs) || null },
      ];
    case 'paylocity':
      return [
        { url: `https://recruiting.paylocity.com/recruiting/v2/api/jobs/${slug}`, pick: d => (d && (d.jobs || d.Jobs)) || (Array.isArray(d) ? d : null) },
      ];
    case 'personio':
      // Personio exposes a public XML feed per company. Some accounts are .de, some .com.
      return [
        { url: `https://${slug}.jobs.personio.de/xml?language=en`, pick: d => extractPersonio(d) },
        { url: `https://${slug}.jobs.personio.com/xml?language=en`, pick: d => extractPersonio(d) },
      ];
    case 'rippling':
      // Unauthenticated Rippling career-board feed. Returns { items, totalItems,
      // totalPages }. Listings include title/department/location + apply URL, but
      // NOT full descriptions (those need a per-job details call we skip for now).
      return [
        { url: `https://ats.rippling.com/api/v2/board/${slug}/jobs?page=0&pageSize=100`, pick: d => d.items || d.jobs || (Array.isArray(d) ? d : []),
          nextUrl: (d, have, page) => (d && d.totalPages > page) ? `https://ats.rippling.com/api/v2/board/${slug}/jobs?page=${page}&pageSize=100` : null },
      ];
    case 'breezy':
      // BreezyHR public career feed. `{slug}.breezy.hr/json` returns an array of
      // published positions with full descriptions in one call. Some accounts use
      // `app.breezy.hr/api/company/{slug}/positions` as an alternate shape.
      return [
        { url: `https://${slug}.breezy.hr/json`, pick: d => Array.isArray(d) ? d : (d.positions || d.jobs || []) },
        { url: `https://${slug}.breezy.hr/json/`, pick: d => Array.isArray(d) ? d : (d.positions || d.jobs || []) },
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
    case 'teamtailor':
      // TeamTailor's JSON API (/api/v1/jobs) requires a private API key and fails for
      // us, so those studios returned nothing. Every TeamTailor career site publishes a
      // public RSS feed instead, with title, link, real pubDate, full description,
      // locations and department. Custom domains are common, so try both hosts.
      return [
        { url: `https://${slug}.teamtailor.com/jobs.rss`, pick: d => extractTeamtailorRss(d) },
        { url: `https://career.${slug}.com/jobs.rss`, pick: d => extractTeamtailorRss(d) },
      ];
    default:
      return null;
  }
}

// Parse Personio's XML job feed into an array of plain job objects.
// The feed wraps each posting in a <position> element with child tags like
// <name>, <office>, <department>, <employmentType>, <jobDescriptions>, etc.
function extractPersonio(d) {
  const xml = (d && d.__html) ? d.__html : (typeof d === 'string' ? d : '');
  if (!xml || !/<position[ >]/i.test(xml)) return [];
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
    if (m) { try { return JSON.parse(m[1]); } catch { return []; } }
  }
  return d.result || [];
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