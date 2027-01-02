// components/GlobeHeatmap.js — the job board's background globe.
//
// A slowly turning Earth whose glow is the real board: every live job lights up its own
// city, and every studio in the directory adds a base glow where it's based. Drawn on the
// graphics card (one small WebGL shader), so it costs the page almost nothing per frame.
//
//   map    — public/globe/earth-lines.webp (Natural Earth, public domain).
//            red = coastlines, green = country + state borders, blue = land
//   heat   — a 1024×512 map of the world built here from jobs + studios: red = wide bloom,
//            green = city core. When the board's jobs change, it fades to the new one.
//   places — lib/globePlaces.js
import { useEffect, useRef } from "react";
import { PLACES, HOME } from "../lib/globePlaces";

const MAP_URL = "/globe/earth-lines.webp";
const TURN_MS = 75000;   // one full turn
const START_LON = -88;   // opens on North America
const FADE_MS = 1400;    // old heat → new heat
const HW = 1024, HH = 512;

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
// → [{ lat, lon, w }], w from 0 to 1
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
  const list = [...cells.values()].map((c) => ({ lat: c.lat, lon: c.lon, m: c.jobs + c.cos.size * 1.5 }));
  const max = Math.max(1, ...list.map((c) => c.m));
  // The square-root-like curve keeps small scenes visible next to Los Angeles or Montreal.
  return list.map((c) => ({ lat: c.lat, lon: c.lon, w: Math.max(0.1, Math.pow(c.m / max, 0.45)) }));
}

function heatTexture(points) {
  const wide = new Float32Array(HW * HH), core = new Float32Array(HW * HH);
  const splat = (buf, lat, lon, sigma, amp) => {
    const px = HW / 360, cy = (90 - lat) * px, cx = (lon + 180) * px, s = sigma * px;
    const stretch = 1 / Math.max(0.2, Math.cos((lat * Math.PI) / 180)); // keeps glows round away from the equator
    const ry = Math.ceil(s * 3), rx = Math.ceil(s * 3 * stretch);
    for (let y = Math.max(0, Math.floor(cy) - ry); y <= Math.min(HH - 1, Math.floor(cy) + ry); y++) {
      const dy = (y + 0.5 - cy) / s;
      for (let x = Math.floor(cx) - rx; x <= Math.floor(cx) + rx; x++) {
        const dx = (x + 0.5 - cx) / (s * stretch), d = dx * dx + dy * dy;
        if (d < 9) buf[y * HW + ((x % HW) + HW) % HW] += amp * Math.exp(-d / 2);
      }
    }
  };
  for (const p of points) {
    splat(wide, p.lat, p.lon, 1.1 + p.w * 2.1, 0.1 + p.w * 0.95);
    splat(core, p.lat, p.lon, 0.34 + p.w * 0.42, 0.3 + p.w * 1.1);
  }
  const out = new Uint8Array(HW * HH * 2);
  for (let i = 0; i < HW * HH; i++) { // soft ceiling, so busy areas pool brighter without clipping flat
    out[i * 2] = 255 * (1 - Math.exp(-wide[i] * 0.95)); out[i * 2 + 1] = 255 * (1 - Math.exp(-core[i] * 1.1));
  }
  return out;
}

// ── shader ────────────────────────────────────────────────────────────────────
const VERT = `#version 300 es
in vec2 p; out vec2 v; void main(){ v=p; gl_Position=vec4(p,0.,1.); }`;
const FRAG = `#version 300 es
precision highp float;
in vec2 v; out vec4 o;
uniform sampler2D uMap,uOld,uNew; uniform float uRot,uMix,uTime,uPx,uIn;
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
  vec3 halo=(vec3(.90,.56,.25)*exp(-out1*26.)*.42+vec3(.80,.30,.15)*exp(-out1*9.)*.16)*lit*smoothstep(1.19,1.02,d);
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
    vec2 h=mix(texture(uOld,uv).rg,texture(uNew,uv).rg,uMix);
    float face=smoothstep(0.,.42,z), rim=pow(1.-z,3.2);
    float land=m.b;
    col=mix(vec3(.030,.020,.022),vec3(.085,.055,.040),land)*(.55+.45*z);
    col+=vec3(.72,.54,.26)*m.g*.26*face;
    col+=vec3(.86,.68,.36)*m.r*.50*face;
    // glow: full strength on land, softer where it spills over water
    float heat=h.r*mix(.62,1.,land);
    float tw=.92+.08*sin(uTime*1.3+lon*23.+lat*31.);
    col+=ramp(heat)*pow(heat,1.15)*1.25*face;
    col+=mix(vec3(1.,.72,.36),vec3(1.,.95,.82),h.g)*pow(h.g,1.5)*1.05*tw*face;
    col+=vec3(.86,.56,.26)*rim*.40*lit;
    col=1.-exp(-col*1.35);
    a=edge;
  }
  vec3 rgb=col*a+halo*(1.-a);
  rgb+=dither(gl_FragCoord.xy)/255.;
  float al=max(a*.94,max(rgb.r,max(rgb.g,rgb.b))*(1.-a)); // glass over the page; halo only adds light
  o=vec4(max(rgb,0.),al)*uIn;
}`;

function setup(canvas, software) {
  const gl = canvas.getContext("webgl2", { alpha: true, premultipliedAlpha: true, antialias: false, depth: false, powerPreference: "low-power", failIfMajorPerformanceCaveat: !software });
  if (!gl) return null;
  const sh = (type, src) => { const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s); if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s) || "shader"); return s; };
  const pr = gl.createProgram(); gl.attachShader(pr, sh(gl.VERTEX_SHADER, VERT)); gl.attachShader(pr, sh(gl.FRAGMENT_SHADER, FRAG)); gl.linkProgram(pr);
  if (!gl.getProgramParameter(pr, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(pr) || "link");
  gl.useProgram(pr);
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer()); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
  const loc = gl.getAttribLocation(pr, "p"); gl.enableVertexAttribArray(loc); gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
  const u = {}; for (const n of ["uMap", "uOld", "uNew", "uRot", "uMix", "uTime", "uPx", "uIn"]) u[n] = gl.getUniformLocation(pr, n);
  gl.uniform1i(u.uMap, 0); gl.uniform1i(u.uOld, 1); gl.uniform1i(u.uNew, 2);
  gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1); gl.pixelStorei(gl.UNPACK_COLORSPACE_CONVERSION_WEBGL, gl.NONE);
  const tex = () => { const t = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, t); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.REPEAT); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR); return t; };
  const heat = (data) => { const t = tex(); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RG8, HW, HH, 0, gl.RG, gl.UNSIGNED_BYTE, data); return t; };
  return { gl, u, tex, heat };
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
    let oldT = g.heat(new Uint8Array(HW * HH * 2)), newT = g.heat(new Uint8Array(HW * HH * 2));
    const ease = (x) => { const c = Math.min(1, Math.max(0, x)); return c * c * (3 - 2 * c); };
    const frame = (now) => {
      raf = 0; if (dead || !ready) return;
      const dt = Math.min(50, now - (last || now)); last = now;
      if (!frozen()) { rot += (dt / TURN_MS) * Math.PI * 2; t += dt / 1000; }
      gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, oldT); gl.activeTexture(gl.TEXTURE2); gl.bindTexture(gl.TEXTURE_2D, newT);
      gl.uniform1f(u.uRot, rot % (Math.PI * 2)); gl.uniform1f(u.uTime, t);
      gl.uniform1f(u.uMix, still ? 1 : ease((now - mixAt) / FADE_MS)); gl.uniform1f(u.uIn, still ? 1 : ease((now - inAt) / 900));
      gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT); gl.drawArrays(gl.TRIANGLES, 0, 3);
      if (!frozen() || (!still && now - Math.max(mixAt, inAt) < FADE_MS + 50)) kick();
    };
    const kick = () => { if (!raf && !dead && !document.hidden) raf = requestAnimationFrame(frame); };

    const setHeat = () => {
      const d = dataRef.current; const data = heatTexture(heatPoints(d.places, d.studios));
      if (dead) return;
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