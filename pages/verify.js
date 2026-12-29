// pages/verify.js — moved to /admin/verify. Kept so old links (Feed Health, bookmarks) still work.
import { useEffect } from "react";
export default function VerifyRedirect() {
  useEffect(() => { window.location.replace("/admin/verify" + window.location.search); }, []);
  return null;
}