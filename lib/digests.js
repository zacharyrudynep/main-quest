// lib/digests.js — on/off switch for the weekly digest emails, toggled from the admin page.
//
// When disabled, the weekly-digest cron skips its run entirely — no emails sent, no Supabase
// reads, no egress. Independent of safe mode (your match/instant alerts keep running).
//
// Persistence: like safe mode, this is a flag file. Point DIGEST_FLAG_FILE at a PERSISTENT
// volume (e.g. /data/mq_digests_off) so the setting survives restarts/redeploys; the /tmp
// default is reset on every redeploy.
import fs from "fs";

const FILE = process.env.DIGEST_FLAG_FILE || "/tmp/mq_digests_off";
let _cache = { off: false, at: 0 };
const TTL = 5000;

function fileExists() { try { return fs.existsSync(FILE); } catch (e) { return null; } }

export function digestsDisabled() {
  const now = Date.now();
  if (now - _cache.at < TTL) return _cache.off;
  const ex = fileExists();
  const off = (ex === null) ? _cache.off : ex; // read error → keep last known
  _cache = { off, at: now };
  return off;
}

export function setDigestsDisabled(off) {
  try {
    if (off) fs.writeFileSync(FILE, String(Date.now()));
    else { try { fs.unlinkSync(FILE); } catch (e) {} }
  } catch (e) {}
  _cache = { off: !!off, at: Date.now() };
  return digestsDisabled();
}