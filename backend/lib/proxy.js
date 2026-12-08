// Forwards the browser's requests under <prefix> (the identified route
// <apiBasePath><mountPath>/app) either to the user's own CCP4i2 Django server
// (/api/proxy/ccp4i2/*, with that server's token added here) or to the shared
// Next.js server (everything else: pages, scripts, public files), and rewrites
// root paths in the app's text responses (see rewrite.js).
const http = require('http');
const zlib = require('zlib');
const { rewriteText, isRewritable, rewriteLocation } = require('./rewrite');

const HOP = new Set(['connection', 'keep-alive', 'proxy-authenticate', 'proxy-authorization', 'te',
  'trailer', 'transfer-encoding', 'upgrade', 'host']);
// Never passed to either server: MFF's own credentials and cookies, and
// headers the app does not need.
const NEXT_KEY_HEADER = 'x-mff-ccp4i2-key';
const DROP_REQUEST = new Set(['cookie', 'authorization', 'x-backend-url', NEXT_KEY_HEADER, 'x-forwarded-for',
  'x-forwarded-host', 'x-forwarded-proto', 'x-real-ip', 'forwarded', 'accept-encoding',
  'content-length', 'x-ms-client-principal', 'x-ms-client-principal-id', 'x-ms-client-principal-name',
  'x-ms-token-aad-access-token', 'x-ms-token-aad-id-token']);
const DROP_RESPONSE = new Set(['set-cookie', 'content-length', 'content-encoding', 'x-frame-options',
  'content-security-policy', 'cross-origin-opener-policy', 'cross-origin-embedder-policy',
  'cross-origin-resource-policy', 'referrer-policy', 'server', 'x-powered-by', 'strict-transport-security',
  'access-control-allow-origin', 'access-control-allow-credentials', 'access-control-allow-headers',
  'access-control-allow-methods', 'access-control-expose-headers']);

// The app's own policy, as the desktop app sets it (dist/main.js), with
// frame-ancestors limited to MFF itself.
const APP_CSP = [
  "default-src 'self'",
  "img-src 'self' data: blob: https://pdb-redo.eu",
  "connect-src 'self' https://www.ebi.ac.uk https://www.uniprot.org https://pubmed.ncbi.nlm.nih.gov https://raw.githubusercontent.com/MonomerLibrary/monomers/master/ https://files.rcsb.org https://www.rcsb.org https://alphafold.ebi.ac.uk https://pdb-redo.eu https://cdn.jsdelivr.net",
  "style-src 'self' https://cdn.jsdelivr.net 'unsafe-inline' https://fonts.googleapis.com",
  "font-src 'self' https://cdn.jsdelivr.net https://fonts.gstatic.com data:",
  "script-src 'self' https://cdn.jsdelivr.net 'unsafe-inline' 'unsafe-eval' blob:",
  "worker-src 'self' blob:",
  "frame-src 'self' blob:",
  "frame-ancestors 'self'",
  "base-uri 'self'",
  "form-action 'self'"
].join('; ');
// Anything served out of a user's job and project folders (reports, HTML,
// SVG, uploads) runs in an opaque origin: it cannot read MFF's storage or
// call MFF with the user's cookies.
// No popups: nothing opens a new tab or window.
const FILE_CSP = "sandbox allow-scripts allow-downloads allow-modals; frame-ancestors 'self'";

const MAX_REWRITE_BYTES = 40 * 1024 * 1024;

// A small script added to every page of the app.
// - CCP4i2 runs inside the MFF page only, never in a new tab or window. What
//   the app would open in one (window.open, target="_blank" links) opens in
//   the same frame when it is part of the app; a page on another site is
//   handed to the MFF page, which shows it beside CCP4i2 (or its address,
//   when the site refuses to be framed).
// - It tells the MFF page that frames it where the app is and whether it is
//   cross-origin isolated: with Document-Isolation-Policy the frame is in its
//   own agent cluster, so the MFF page cannot read the frame's location
//   itself, but postMessage still works.
const BRIDGE_PATH = '/__mff/bridge.js';
const BRIDGE_JS = `(function () {
  function go(url) {
    var u;
    try {
      u = new URL(String(url || ''), location.href);
    } catch (e) { return false; }
    if (u.origin === location.origin) {
      location.assign(u.href);
      return true;
    }
    if ((u.protocol === 'https:' || u.protocol === 'http:') && window.parent !== window) {
      try {
        window.parent.postMessage({ type: 'mff-ccp4i2-external', url: u.href }, location.origin);
      } catch (e) { /* parent gone */ }
    }
    return false;
  }
  window.open = function (url) {
    return go(url) ? window : null;
  };
  document.addEventListener('click', function (event) {
    var a = event.target && event.target.closest ? event.target.closest('a[href]') : null;
    if (!a || a.hasAttribute('download')) return;
    var u;
    try { u = new URL(a.href, location.href); } catch (e) { return; }
    if (u.protocol !== 'https:' && u.protocol !== 'http:') return;
    if (u.origin === location.origin && (!a.target || a.target === '_self')) return;
    event.preventDefault();
    go(a.href);
  }, true);
  if (window.parent === window) return;
  var last = '';
  function report() {
    var here = location.pathname + location.search;
    if (here === last) return;
    last = here;
    try {
      window.parent.postMessage({ type: 'mff-ccp4i2-location', path: here, isolated: !!window.crossOriginIsolated }, location.origin);
    } catch (e) { /* parent gone */ }
  }
  ['pushState', 'replaceState'].forEach(function (name) {
    var orig = history[name];
    history[name] = function () { var r = orig.apply(this, arguments); setTimeout(report, 0); return r; };
  });
  window.addEventListener('popstate', report);
  window.addEventListener('load', report);
  setInterval(report, 2000);
  report();
})();
`;

function requestBody(req) {
  // Core's global body parsers have already read JSON (and form) bodies on
  // MFF's own port; send what they parsed. Anything else is still a stream.
  // (body-parser 1 sets req._body; body-parser 2 does not, but the stream has
  // then been read to its end.)
  const consumed = req._body === true || req.readableEnded || req.complete;
  if (!consumed) return null;
  if (req.body === undefined || (req.body && typeof req.body === 'object' && !Buffer.isBuffer(req.body)
      && Object.keys(req.body).length === 0 && !Number(req.headers['content-length']))) {
    return Buffer.alloc(0);
  }
  const ct = String(req.headers['content-type'] || '').toLowerCase();
  if (ct.includes('application/x-www-form-urlencoded')) {
    return Buffer.from(new URLSearchParams(req.body || {}).toString());
  }
  if (Buffer.isBuffer(req.body)) return req.body;
  if (typeof req.body === 'string') return Buffer.from(req.body);
  return Buffer.from(JSON.stringify(req.body === undefined ? null : req.body));
}

function copyRequestHeaders(req) {
  const out = {};
  for (const [k, v] of Object.entries(req.headers)) {
    const key = k.toLowerCase();
    if (HOP.has(key) || DROP_REQUEST.has(key) || key.startsWith('x-ms-')) continue;
    out[key] = v;
  }
  return out;
}

// Map /api/proxy/ccp4i2/<p>?q to Django's /api/ccp4i2/<p>/?q, as CCP4i2's
// own Next route does (trailing slash added except for files_by_path/).
function djangoPath(upstreamPath) {
  const q = upstreamPath.indexOf('?');
  const pathPart = q === -1 ? upstreamPath : upstreamPath.slice(0, q);
  const query = q === -1 ? '' : upstreamPath.slice(q);
  let rest = pathPart.slice('/api/proxy/ccp4i2/'.length);
  let target = `/api/ccp4i2/${rest}`;
  if (!rest.includes('files_by_path/') && !target.endsWith('/')) target += '/';
  return target + query;
}

function createProxy({ prefix, nextTarget, userServer, log = console }) {
  const injectBridge = (html) => {
    const tag = `<script src="${prefix}${BRIDGE_PATH}"></script>`;
    const i = html.indexOf('<head>');
    return i === -1 ? tag + html : html.slice(0, i + 6) + tag + html.slice(i + 6);
  };
  const cache = new Map(); // rewritten immutable static files: path -> { headers, body, gz }

  function sendBuffer(req, res, status, headers, body) {
    const accept = String(req.headers['accept-encoding'] || '');
    let out = body;
    if (body.length > 1024 && /\bgzip\b/.test(accept) && isRewritable(headers['content-type'])) {
      out = zlib.gzipSync(body, { level: 6 });
      headers['content-encoding'] = 'gzip';
      headers.vary = 'Accept-Encoding';
    }
    headers['content-length'] = String(out.length);
    res.writeHead(status, headers);
    res.end(req.method === 'HEAD' ? undefined : out);
  }

  function forward(req, res, { port, path, headers, isDjango, cacheKey }) {
    const body = requestBody(req);
    if (body) {
      headers['content-length'] = String(body.length);
      delete headers['transfer-encoding'];
    } else if (req.headers['content-length']) {
      headers['content-length'] = req.headers['content-length'];
    }
    headers.host = `127.0.0.1:${port}`;
    const upstream = http.request({ host: '127.0.0.1', port, method: req.method, path, headers }, (up) => {
      const out = {};
      for (const [k, v] of Object.entries(up.headers)) {
        const key = k.toLowerCase();
        if (HOP.has(key) || DROP_RESPONSE.has(key)) continue;
        out[key] = v;
      }
      if (out.location) {
        let loc = String(out.location).replace(/^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?/, '');
        out.location = rewriteLocation(loc, prefix);
      }
      out['x-content-type-options'] = 'nosniff';
      out['cross-origin-resource-policy'] = 'same-origin';
      const ct = String(up.headers['content-type'] || '');
      const isJson = ct.toLowerCase().startsWith('application/json');
      if (isDjango && !isJson) {
        // A file from the user's folders.
        out['content-security-policy'] = FILE_CSP;
      } else if (!isDjango) {
        out['content-security-policy'] = APP_CSP;
        // Moorhen inside CCP4i2 needs cross-origin isolation (SharedArrayBuffer):
        // a top-level tab gets it from COOP + COEP, a frame inside MFF from
        // Document-Isolation-Policy (Chrome, Edge).
        out['cross-origin-opener-policy'] = 'same-origin';
        out['cross-origin-embedder-policy'] = 'require-corp';
        out['document-isolation-policy'] = 'isolate-and-require-corp';
      }
      const encoding = String(up.headers['content-encoding'] || '').toLowerCase();
      const rewrite = !isDjango && isRewritable(ct) && (!encoding || encoding === 'identity');
      if (!rewrite) {
        if (up.headers['content-encoding']) out['content-encoding'] = up.headers['content-encoding'];
        if (up.headers['content-length']) out['content-length'] = up.headers['content-length'];
        res.writeHead(up.statusCode, out);
        up.pipe(res);
        return;
      }
      const chunks = [];
      let size = 0;
      up.on('data', (c) => {
        size += c.length;
        if (size > MAX_REWRITE_BYTES) {
          up.destroy(new Error('response too large to rewrite'));
          return;
        }
        chunks.push(c);
      });
      up.on('error', (err) => {
        log.error(`[ccp4i2] upstream read failed: ${err.message}`);
        if (!res.headersSent) res.writeHead(502, { 'content-type': 'text/plain' });
        res.end();
      });
      up.on('end', () => {
        let text = rewriteText(Buffer.concat(chunks).toString('utf8'), prefix);
        if (ct.toLowerCase().startsWith('text/html')) text = injectBridge(text);
        const bodyOut = Buffer.from(text, 'utf8');
        if (cacheKey && up.statusCode === 200) {
          cache.set(cacheKey, { headers: { ...out }, body: bodyOut });
          if (cache.size > 2000) cache.delete(cache.keys().next().value);
        }
        sendBuffer(req, res, up.statusCode, out, bodyOut);
      });
    });
    upstream.setTimeout(isDjango ? 600000 : 120000, () => upstream.destroy(new Error('upstream timeout')));
    upstream.on('error', (err) => {
      log.error(`[ccp4i2] proxy to 127.0.0.1:${port} failed: ${err.message}`);
      if (!res.headersSent) {
        res.writeHead(502, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ error: isDjango ? 'Your CCP4i2 server did not answer.' : 'The CCP4i2 web server did not answer.' }));
      } else {
        res.destroy();
      }
    });
    if (body) upstream.end(body);
    else if (req.readableEnded) upstream.end();
    else req.pipe(upstream);
  }

  // handler(req, res, upstreamPath): upstreamPath is the request path below
  // the prefix, starting with "/", with its query string.
  return async function handle(req, res, upstreamPath) {
    if (upstreamPath === BRIDGE_PATH || upstreamPath.startsWith(`${BRIDGE_PATH}?`)) {
      res.writeHead(200, {
        'content-type': 'text/javascript; charset=utf-8', 'cache-control': 'no-cache',
        'cross-origin-resource-policy': 'same-origin', 'x-content-type-options': 'nosniff'
      });
      res.end(BRIDGE_JS);
      return;
    }
    const headers = copyRequestHeaders(req);
    if (upstreamPath.startsWith('/api/proxy/ccp4i2/') || upstreamPath === '/api/proxy/ccp4i2') {
      let server;
      try {
        server = await userServer(req);
      } catch (err) {
        res.writeHead(503, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ error: err.message || 'Your CCP4i2 server is not running.' }));
        return;
      }
      headers.authorization = `Bearer ${server.token}`;
      forward(req, res, { port: server.port, path: djangoPath(upstreamPath), headers, isDjango: true });
      return;
    }
    // Routes of CCP4i2's Next server that would reach a backend the module
    // does not run (Azure sign-in, the compounds app): refused here.
    if (/^\/api\/proxy\/(compounds|[^/]*azure)/i.test(upstreamPath)) {
      res.writeHead(404, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ error: 'Not available in MFF.' }));
      return;
    }
    const next = nextTarget();
    if (!next) {
      res.writeHead(503, { 'content-type': 'text/plain; charset=utf-8' });
      res.end('The CCP4i2 web server is starting. Reload in a moment.');
      return;
    }
    const isStatic = upstreamPath.startsWith('/_next/static/') && (req.method === 'GET' || req.method === 'HEAD');
    const cacheKey = isStatic ? `${next.version}:${upstreamPath}` : null;
    if (cacheKey && cache.has(cacheKey)) {
      const hit = cache.get(cacheKey);
      sendBuffer(req, res, 200, { ...hit.headers }, hit.body);
      return;
    }
    headers[NEXT_KEY_HEADER] = next.key;
    forward(req, res, { port: next.port, path: upstreamPath, headers, isDjango: false, cacheKey });
  };
}

module.exports = { createProxy, djangoPath, APP_CSP, FILE_CSP, BRIDGE_PATH };
