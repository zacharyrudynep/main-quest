// Empty stand-in for Node-only modules (fs) in BROWSER bundles. Some pages use small
// helpers (slugs) from server libs that also touch the disk; that disk code only ever
// runs on the server, but the bundler still has to resolve `fs` for the browser build.
// next.config.js aliases `fs` → this file for the browser only (Next's documented fix).
module.exports = {};