// components/GlobeHeatmap.js — the job board's background globe.
//
// A slowly turning Earth lit by the real board: every live job and every studio is a small
// point of light at its own city. Drawn on the graphics card (WebGL), so it costs the page
// almost nothing per frame.
//
// To adjust the look: BLOOM (soft glow), DOT_PX (dot size), DOT_LIGHT (dot brightness),
// HALO (glow around the outside edge).
//
//   map    — public/globe/earth-lines.webp (Natural Earth, public domain).
//            red = coastlines, green = country + state borders, blue = land
//   lights — one tiny dot per job and per studio, scattered around its city (on land only),
//            over a faint warm bloom. When the board's jobs change, old fades into new.
//   places — lib/globePlaces.js
import { useEffect, useRef } from "react";
import { PLACES, HOME } from "../lib/globePlaces";

const MAP_URL = "/globe/earth-lines.webp";
const TURN_MS = 75000;   // one full turn
const START_LON = -88;   // opens on North America
const FADE_MS = 1400;    // old heat → new heat
const HW = 1024, HH = 512;
const BLOOM = 0.34, DOT_PX = 2.1, DOT_LIGHT = 0.9, HALO = 0.55;
const MAX_DOTS = 420;    // per city

// ── jobs + studios → glow points ──────────────────────────────────────────────
const norm = (s) => String(s || "").normalize("NFKD").replace(/[\u0300-\u036f]/g, "").replace(/ł/g, "l").replace(/ø/g, "o")
  .toLowerCase().replace(/[.'’]/g, "").replace(/[-\s]+/g, " ").trim();
const _cities = {};
function citiesOf(region) {
  if (_cities[region] !== undefined) return _cities[region];
  const raw = PLACES[region];
  if (!raw) return (_cities[region] = null);
  const o = new Map();
  for (const e of raw.split("|")) { const i = e.lastIndexOf(":"); const [a, b] = e.slice(i + 1).split(","); o.set(e.slice(0, i), [Number(a), Number(b)]); }
  return (_cities[region] = o);
}

// places:  [{ region, location, company }]  one per live job (region = state or country)
// studios: [{ country, region, name }]      one per directory listing
// → [{ lat, lon, w, n }], w from 0 to 1, n = how many lights
export function heatPoints(places, studios) {
  const cells = new Map(), byRegion = new Map(), loose = new Map();
  const add = (pt, region, jobs, company) => {
    const key = `${Math.round(pt[0] * 2)},${Math.round(pt[1] * 2)}`; // ~50 km: one metro area = one glow
    let c = cells.get(key);
    if (!c) { c = { lat: pt[0], lon: pt[1], jobs: 0, cos: new Set() }; cells.set(key, c); }
    c.jobs += jobs; if (company) c.cos.add(company);
    if (region) { let r = byRegion.get(region); if (!r) byRegion.set(region, (r = new Set())); r.add(c); }
  };
  const memo = new Map();
  for (const p of places || []) {
    const cities = citiesOf(p.region); if (!cities) continue;
    const k = p.region + "|" + p.location; let pt = memo.get(k);
    if (pt === undefined) {
      pt = null;
      for (const part of String(p.location || "").split(/[,;/|•()–—]+/)) { const hit = cities.get(norm(part)); if (hit) { pt = hit; break; } }
      memo.set(k, pt);
    }
    if (pt) add(pt, p.region, 1, p.company);
    else loose.set(p.region, (loose.get(p.region) || 0) + 1); // only the state/country is known
  }
  for (const s of studios || []) {
    const abroad = HOME[`${s.country}|${s.region}`];
    if (abroad) { add(abroad, null, 0, s.name); continue; }
    const cities = citiesOf(s.region); if (cities) add(cities.get("_"), s.region, 0, s.name);
  }
  // "California" with no city: share it between the places already lit in that region.
  for (const [region, n] of loose) {
    const lit = [...(byRegion.get(region) || [])]; const sum = lit.reduce((a, c) => a + c.jobs, 0);
    if (!sum) { add(citiesOf(region).get("_"), region, n, null); continue; }
    for (const c of lit) c.jobs += (n * c.jobs) / sum;
  }
  const list = [...cells.values()].map((c) => ({ lat: c.lat, lon: c.lon, m: c.jobs + c.cos.size * 1.5, n: c.jobs + c.cos.size }));
  const max = Math.max(1, ...list.map((c) => c.m));
  // The square-root-like curve keeps small scenes visible next to Los Angeles or Montreal.
  return list.map((c) => ({ lat: c.lat, lon: c.lon, w: Math.max(0.1, Math.pow(c.m / max, 0.45)), n: Math.min(MAX_DOTS, Math.max(1, Math.round(c.n))) }));
}

// A faint warm haze under the lights.
function bloomTexture(points) {
  const buf = new Float32Array(HW * HH), px = HW / 360;
  for (const p of points) {
    const s = (0.9 + p.w * 1.7) * px, cy = (90 - p.lat) * px, cx = (p.lon + 180) * px;
    const stretch = 1 / Math.max(0.2, Math.cos((p.lat * Math.PI) / 180)); // keeps it round away from the equator
    const ry = Math.ceil(s * 3), rx = Math.ceil(s * 3 * stretch);
    for (let y = Math.max(0, Math.floor(cy) - ry); y <= Math.min(HH - 1, Math.floor(cy) + ry); y++) {
      const dy = (y + 0.5 - cy) / s;
      for (let x = Math.floor(cx) - rx; x <= Math.floor(cx) + rx; x++) {
        const dx = (x + 0.5 - cx) / (s * stretch), d = dx * dx + dy * dy;
        if (d < 9) buf[y * HW + ((x % HW) + HW) % HW] += p.w * Math.exp(-d / 2);
      }
    }
  }
  const out = new Uint8Array(HW * HH);
  for (let i = 0; i < out.length; i++) out[i] = 255 * (1 - Math.exp(-buf[i] * 0.9));
  return out;
}

// One light per job/studio: [lat, lon, brightness, size] × n. Busier cities spread wider.
function lightPoints(points, onLand) {
  const out = []; let seed = 20270101;
  const rnd = () => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed / 4294967296; };
  for (const p of points) {
    const spread = 0.2 + 0.115 * Math.sqrt(p.n), squash = Math.max(0.25, Math.cos((p.lat * Math.PI) / 180));
    for (let i = 0; i < p.n; i++) {
      let lat = p.lat, lon = p.lon, ok = !i;
      if (i) for (let t = 0; t < 6; t++) {
        const ang = rnd() * Math.PI * 2, r = spread * Math.pow(-2 * Math.log(1 - rnd() * 0.995), 0.72); // tight middle, long thin tail
        const la = p.lat + Math.sin(ang) * r, lo = p.lon + (Math.cos(ang) * r) / squash;
        if (onLand(la, lo)) { lat = la; lon = lo; ok = true; break; }
      }
      if (!ok) continue; // small island: no room, and stacking them would burn a white spot
      const big = rnd();
      out.push((lat * Math.PI) / 180, (lon * Math.PI) / 180, i ? 0.35 + 0.65 * big * big : 1, i ? 0.75 + 0.5 * big : 1.35);
    }
  }
  return new Float32Array(out);
}

// ── shader ────────────────────────────────────────────────────────────────────
const VERT = `#version 300 es
in vec2 p; out vec2 v; void main(){ v=p; gl_Position=vec4(p,0.,1.); }`;
const FRAG = `#version 300 es
precision highp float;
in vec2 v; out vec4 o;
uniform sampler2D uMap,uOld,uNew; uniform float uRot,uMix,uPx,uIn,uBloom,uHalo;
const float R=.84, PI=3.14159265;
const float sT=.3256, cT=.9455;                       // tilt toward the viewer: 19 degrees
vec3 ramp(float h){                                   // ember → orange → gold → cream
  vec3 c=mix(vec3(.42,.08,.05),vec3(.91,.33,.16),smoothstep(.04,.38,h));
  c=mix(c,vec3(1.,.70,.30),smoothstep(.32,.68,h));
  return mix(c,vec3(1.,.93,.76),smoothstep(.68,1.,h));
}
float dither(vec2 p){ return fract(52.9829189*fract(dot(p,vec2(.06711056,.00583715))))-.5; }
void main(){
  float d=length(v)/R;
  float edge=1.-smoothstep(1.-1.5*uPx/R,1.+.5*uPx/R,d);
  // halo outside the sphere, stronger at the upper left
  float lit=.62+.38*dot(normalize(v+1e-5),normalize(vec2(-.5,.85)));
  float out1=max(d-1.,0.);
  vec3 halo=(vec3(.90,.56,.25)*exp(-out1*26.)*.42+vec3(.80,.30,.15)*exp(-out1*9.)*.16)*lit*smoothstep(1.19,1.02,d)*uHalo;
  vec3 col=vec3(0.); float a=0.;
  if(d<1.02){
    vec2 q=v/R; float z=sqrt(max(0.,1.-dot(q,q)));
    vec3 n=vec3(q.x,q.y*cT+z*sT,-q.y*sT+z*cT);
    float lon=atan(n.x,n.z)-uRot, lat=asin(clamp(n.y,-1.,1.));
    vec2 uv=vec2(fract(lon/(2.*PI)+.5),.5-lat/PI);
    // texture detail level worked out by hand: automatic would leave a seam at 180 degrees
    float s=uPx/R/max(z,.12); float cl=max(cos(lat),.5);
    vec2 gx=vec2(s/(2.*PI)/cl,0.), gy=vec2(0.,uPx/R/max(z,.35)/PI);
    vec3 m=textureGrad(uMap,uv,gx,gy).rgb;
    float heat=mix(texture(uOld,uv).r,texture(uNew,uv).r,uMix);
    float soft=textureLod(uMap,uv,4.).r;                // blurred coastline: a soft edge light
    float face=smoothstep(0.,.42,z), rim=pow(1.-z,3.2);
    float land=m.b;
    col=mix(vec3(.026,.018,.020),vec3(.072,.046,.034),land)*(.55+.45*z);
    // fine dot screen over the whole surface, a little clearer on land
    vec2 g=vec2(lon*max(.25,floor(cos(lat)*8.+.5)/8.),lat)*(180./PI)/1.15; vec2 c=fract(g)-.5;
    float dotw=smoothstep(.34,.18,length(c))*smoothstep(.25,.75,z)*smoothstep(.3,.6,cos(lat));
    col+=vec3(.50,.34,.20)*dotw*mix(.045,.10,land);
    col+=vec3(.66,.52,.34)*m.g*.20*face;
    col+=vec3(.92,.84,.70)*m.r*.62*face+vec3(.62,.50,.36)*soft*.34*face;
    col+=ramp(heat*.62)*pow(heat,1.25)*uBloom*mix(.5,1.,land)*face;
    col+=vec3(.86,.56,.26)*rim*.40*lit*mix(.5,1.,uHalo);
    col=1.-exp(-col*1.35);
    a=edge;
  }
  vec3 rgb=col*a+halo*(1.-a);
  rgb+=dither(gl_FragCoord.xy)/255.;
  float al=max(a*.94,max(rgb.r,max(rgb.g,rgb.b))*(1.-a)); // glass over the page; halo only adds light
  o=vec4(max(rgb,0.),al)*uIn;
}`;

// the lights
const DVERT = `#version 300 es
in vec4 a; uniform float uRot,uTime,uSize,uFade; out float k; out float w;
const float R=.84, sT=.3256, cT=.9455;
void main(){
  float l=a.y+uRot; vec3 n=vec3(cos(a.x)*sin(l),sin(a.x),cos(a.x)*cos(l));
  float z=n.y*sT+n.z*cT; vec2 q=vec2(n.x,n.y*cT-n.z*sT);
  float id=fract(sin(float(gl_VertexID)*12.9898)*43758.5453);
  k=a.z*smoothstep(.02,.4,z)*uFade*(.86+.14*sin(uTime*(.6+id*1.4)+id*40.)); w=a.z;
  gl_Position=z>0.?vec4(q*R,0.,1.):vec4(2.,2.,0.,1.); gl_PointSize=uSize*a.w*mix(.75,1.,z)+1.;
}`;
const DFRAG = `#version 300 es
precision highp float; in float k; in float w; out vec4 o;
void main(){ float d=length(gl_PointCoord-.5)*2.; float e=smoothstep(1.,.25,d);
  vec3 c=mix(vec3(.91,.38,.23),vec3(.79,.66,.30),smoothstep(.45,1.,w)); // site ember #e8613a to gold #c9a84c
  float al=e*min(k,1.); o=vec4(c*al,al); }`;

function setup(canvas, software) {
  const gl = canvas.getContext("webgl2", { alpha: true, premultipliedAlpha: true, antialias: false, depth: false, powerPreference: "low-power", failIfMajorPerformanceCaveat: !software });
  if (!gl) return null;
  const sh = (type, src) => { const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s); if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s) || "shader"); return s; };
  const program = (v, f, names) => {
    const pr = gl.createProgram(); gl.attachShader(pr, sh(gl.VERTEX_SHADER, v)); gl.attachShader(pr, sh(gl.FRAGMENT_SHADER, f));
    gl.bindAttribLocation(pr, 0, v === VERT ? "p" : "a"); gl.linkProgram(pr);
    if (!gl.getProgramParameter(pr, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(pr) || "link");
    const u = {}; for (const n of names) u[n] = gl.getUniformLocation(pr, n);
    return { pr, u };
  };
  const earth = program(VERT, FRAG, ["uMap", "uOld", "uNew", "uRot", "uMix", "uPx", "uIn", "uBloom", "uHalo"]);
  const dots = program(DVERT, DFRAG, ["uRot", "uTime", "uSize", "uFade"]);
  const u = earth.u; gl.useProgram(earth.pr);
  const buffer = (data, n) => { const vao = gl.createVertexArray(), buf = gl.createBuffer(); gl.bindVertexArray(vao); gl.bindBuffer(gl.ARRAY_BUFFER, buf); gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW); gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, n, gl.FLOAT, false, 0, 0); return { vao, buf, count: data.length / n }; };
  const quad = buffer(new Float32Array([-1, -1, 3, -1, -1, 3]), 2);
  gl.uniform1i(u.uMap, 0); gl.uniform1i(u.uOld, 1); gl.uniform1i(u.uNew, 2); gl.uniform1f(u.uBloom, BLOOM); gl.uniform1f(u.uHalo, HALO);
  gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA); // layered, not added: overlapping dots keep the site's colors
  gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1); gl.pixelStorei(gl.UNPACK_COLORSPACE_CONVERSION_WEBGL, gl.NONE);
  const tex = () => { const t = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, t); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.REPEAT); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR); return t; };
  const heat = (data) => { const t = tex(); gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, HW, HH, 0, gl.RED, gl.UNSIGNED_BYTE, data); return t; };
  return { gl, u, earth, dots, quad, buffer, tex, heat };
}

// On a computer with no graphics card ("still") it's one picture, redrawn only when the jobs change.
export default function GlobeHeatmap({ size = 720, places = null, studios = null }) {
  const hostRef = useRef(null);
  const apiRef = useRef(null);
  const dataRef = useRef({ places, studios }); dataRef.current = { places, studios };

  useEffect(() => {
    const host = hostRef.current; if (!host) return;
    const canvas = document.createElement("canvas");
    canvas.style.cssText = "width:100%;height:100%;display:block"; canvas.setAttribute("aria-hidden", "true");
    let g = null, still = false;
    try { g = setup(canvas, false); if (!g) { still = true; g = setup(canvas, true); } } catch (e) { g = null; }
    if (!g) return; // no WebGL2 at all: the board simply has no globe
    host.appendChild(canvas);
    const { gl, u } = g;
    // Chrome can run WebGL on the processor without saying so; the renderer's name gives it away.
    const info = gl.getExtension("WEBGL_debug_renderer_info");
    if (/swiftshader|llvmpipe|software|basic render/i.test(String(gl.getParameter(info ? info.UNMASKED_RENDERER_WEBGL : gl.RENDERER)))) still = true;
    const calm = typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)");
    const frozen = () => still || (calm && calm.matches);
    const dpr = still ? 1 : Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = canvas.height = Math.round(size * dpr); gl.viewport(0, 0, canvas.width, canvas.height); gl.uniform1f(u.uPx, 2 / canvas.width);

    let raf = 0, last = 0, rot = (-START_LON * Math.PI) / 180, t = 0, inAt = 0, mixAt = 0, ready = false, dead = false;
    let oldT = g.heat(new Uint8Array(HW * HH)), newT = g.heat(new Uint8Array(HW * HH)), oldD = null, newD = null, onLand = () => true;
    const ease = (x) => { const c = Math.min(1, Math.max(0, x)); return c * c * (3 - 2 * c); };
    const frame = (now) => {
      raf = 0; if (dead || !ready) return;
      const dt = Math.min(50, now - (last || now)); last = now;
      if (!frozen()) { rot += (dt / TURN_MS) * Math.PI * 2; t += dt / 1000; }
      gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, oldT); gl.activeTexture(gl.TEXTURE2); gl.bindTexture(gl.TEXTURE_2D, newT);
      const turn = rot % (Math.PI * 2), mix = still ? 1 : ease((now - mixAt) / FADE_MS), show = still ? 1 : ease((now - inAt) / 900);
      gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT);
      gl.useProgram(g.earth.pr); gl.uniform1f(u.uRot, turn); gl.uniform1f(u.uMix, mix); gl.uniform1f(u.uIn, show);
      gl.disable(gl.BLEND); gl.bindVertexArray(g.quad.vao); gl.drawArrays(gl.TRIANGLES, 0, 3);
      const du = g.dots.u; gl.enable(gl.BLEND); gl.useProgram(g.dots.pr); gl.uniform1f(du.uRot, turn); gl.uniform1f(du.uTime, t); gl.uniform1f(du.uSize, DOT_PX * dpr);
      for (const [d, k] of [[oldD, 1 - mix], [newD, mix]]) if (d && k > 0) { gl.uniform1f(du.uFade, k * show * DOT_LIGHT); gl.bindVertexArray(d.vao); gl.drawArrays(gl.POINTS, 0, d.count); }
      if (!frozen() || (!still && now - Math.max(mixAt, inAt) < FADE_MS + 50)) kick();
    };
    const kick = () => { if (!raf && !dead && !document.hidden) raf = requestAnimationFrame(frame); };

    const setHeat = () => {
      if (dead || !ready) return;
      const d = dataRef.current, pts = heatPoints(d.places, d.studios), data = bloomTexture(pts), lights = lightPoints(pts, onLand);
      if (oldD) { gl.deleteBuffer(oldD.buf); gl.deleteVertexArray(oldD.vao); }
      oldD = newD; newD = g.buffer(lights, 4);
      gl.activeTexture(gl.TEXTURE3); // upload on a spare unit so the ones in use aren't disturbed
      gl.deleteTexture(oldT); oldT = newT; newT = g.heat(data); mixAt = performance.now(); kick();
    };
    // The heat map takes a few ms to build: wait for a quiet moment.
    let idle = 0;
    const later = window.requestIdleCallback ? (f) => window.requestIdleCallback(f, { timeout: 1500 }) : (f) => setTimeout(f, 120);
    const cancel = window.cancelIdleCallback ? (id) => window.cancelIdleCallback(id) : clearTimeout;
    apiRef.current = { refresh: () => { cancel(idle); idle = later(setHeat); } };

    const img = new Image(); img.decoding = "async"; img.src = MAP_URL;
    (img.decode ? img.decode() : new Promise((ok, no) => { img.onload = ok; img.onerror = no; })).then(() => {
      if (dead) return;
      gl.activeTexture(gl.TEXTURE0); g.tex();
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB8, gl.RGB, gl.UNSIGNED_BYTE, img); gl.generateMipmap(gl.TEXTURE_2D);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
      const an = gl.getExtension("EXT_texture_filter_anisotropic"); if (an) gl.texParameterf(gl.TEXTURE_2D, an.TEXTURE_MAX_ANISOTROPY_EXT, Math.min(8, gl.getParameter(an.MAX_TEXTURE_MAX_ANISOTROPY_EXT)));
      try { // small copy of the land shape, so lights never land in the sea
        const c = document.createElement("canvas"); c.width = HW * 2; c.height = HH * 2; const x = c.getContext("2d", { willReadFrequently: true });
        x.drawImage(img, 0, 0, c.width, c.height); const px = x.getImageData(0, 0, c.width, c.height).data, land = new Uint8Array(c.width * c.height);
        for (let i = 0; i < land.length; i++) land[i] = px[i * 4 + 2] > 127 ? 1 : 0;
        const W = c.width, H = c.height; onLand = (la, lo) => !!land[Math.min(H - 1, Math.max(0, Math.floor(((90 - la) / 180) * H))) * W + ((Math.floor(((lo + 180) / 360) * W) % W) + W) % W];
      } catch (e) {}
      ready = true; inAt = performance.now(); setHeat();
    }).catch(() => {});

    const onVis = () => { last = 0; kick(); };
    const onLost = (e) => { e.preventDefault(); dead = true; canvas.style.display = "none"; }; // driver reset: hide rather than freeze
    document.addEventListener("visibilitychange", onVis); canvas.addEventListener("webglcontextlost", onLost);
    if (calm && calm.addEventListener) calm.addEventListener("change", onVis);
    return () => {
      dead = true; cancelAnimationFrame(raf); cancel(idle); apiRef.current = null;
      document.removeEventListener("visibilitychange", onVis); canvas.removeEventListener("webglcontextlost", onLost);
      if (calm && calm.removeEventListener) calm.removeEventListener("change", onVis);
      const lose = gl.getExtension("WEBGL_lose_context"); if (lose) lose.loseContext();
      canvas.remove();
    };
  }, [size]);

  useEffect(() => { if (apiRef.current) apiRef.current.refresh(); }, [places, studios]);

  return <div ref={hostRef} style={{ width: size, height: size }} />;
}