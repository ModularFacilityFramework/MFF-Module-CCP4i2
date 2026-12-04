// Runs CCP4i2's Next.js web server (pages and static files only) from an
// extracted copy of the desktop app, the way the app's own Electron main
// process does (dist/main.js, startNextServer), but with plain Node and bound
// to 127.0.0.1. Started by backend/lib/nextServer.js as a child process:
//
//   node nextHost.js <extracted app folder> <port>
//
// No user data passes through this server: the module sends CCP4i2's API
// calls (/api/proxy/ccp4i2/...) to each user's own Django server itself.
// It answers only requests that carry the key the module gave it
// (MFF_CCP4I2_NEXT_KEY), so other accounts on the machine cannot use it.
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const http = require('http');

const [appDir, portText] = process.argv.slice(2);
const port = Number(portText);
if (!appDir || !Number.isInteger(port) || port < 1024 || port > 65535) {
  console.error('usage: node nextHost.js <extracted app folder> <port>');
  process.exit(2);
}
const KEY_HEADER = 'x-mff-ccp4i2-key';
const key = Buffer.from(process.env.MFF_CCP4I2_NEXT_KEY || '');
delete process.env.MFF_CCP4I2_NEXT_KEY;
if (key.length < 32) {
  console.error('nextHost.js: MFF_CCP4I2_NEXT_KEY is missing');
  process.exit(2);
}
function fromModule(req) {
  const given = Buffer.from(String(req.headers[KEY_HEADER] || ''));
  return given.length === key.length && crypto.timingSafeEqual(given, key);
}
const rendererDir = path.resolve(appDir, 'renderer');
const publicDir = path.join(rendererDir, 'public');
// CCP4i2's /api/moorhen route reads <cwd>/public/MoorhenAssets.
process.chdir(rendererDir);

// The build-time Next config, as the desktop app applies it (otherwise Next
// runs on defaults, e.g. without trailingSlash).
try {
  const manifest = JSON.parse(fs.readFileSync(path.join(rendererDir, '.next', 'required-server-files.json'), 'utf8'));
  if (manifest && manifest.config && !process.env.__NEXT_PRIVATE_STANDALONE_CONFIG) {
    process.env.__NEXT_PRIVATE_STANDALONE_CONFIG = JSON.stringify(manifest.config);
  }
} catch (err) {
  console.warn(`[ccp4i2 next] no required-server-files.json: ${err.message}`);
}

// Never reachable: the module answers /api/proxy/ccp4i2/* itself. Set so that
// a request that somehow got here cannot reach a real server.
process.env.API_BASE_URL = 'http://127.0.0.1:9/';
process.env.NEXT_PUBLIC_API_BASE_URL = 'http://127.0.0.1:9/';
process.env.NEXT_TELEMETRY_DISABLED = '1';

const requireFromApp = (name) => require(require.resolve(name, { paths: [rendererDir, appDir] }));
const next = requireFromApp('next');

const MIME = {
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif',
  '.svg': 'image/svg+xml', '.ico': 'image/x-icon', '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json', '.html': 'text/html; charset=utf-8', '.txt': 'text/plain; charset=utf-8',
  '.wasm': 'application/wasm', '.woff': 'font/woff', '.woff2': 'font/woff2', '.ttf': 'font/ttf',
  '.cif': 'text/plain; charset=utf-8', '.xml': 'application/xml', '.map': 'application/json',
  '.data': 'application/octet-stream', '.gz': 'application/gzip'
};

// Public files (svgicons, qticons, MoorhenAssets, RDKit, ...), as
// express.static would serve them in the desktop app.
function servePublic(req, res) {
  if (req.method !== 'GET' && req.method !== 'HEAD') return false;
  let rel;
  try {
    rel = decodeURIComponent(req.url.split('?')[0]);
  } catch {
    return false;
  }
  if (rel.includes('\0')) return false;
  const file = path.resolve(publicDir, `.${rel}`);
  if (!file.startsWith(publicDir + path.sep)) return false;
  let stat;
  try {
    stat = fs.statSync(file);
  } catch {
    return false;
  }
  if (!stat.isFile()) return false;
  res.statusCode = 200;
  res.setHeader('Content-Type', MIME[path.extname(file).toLowerCase()] || 'application/octet-stream');
  res.setHeader('Content-Length', stat.size);
  if (req.method === 'HEAD') {
    res.end();
  } else {
    fs.createReadStream(file).pipe(res);
  }
  return true;
}

(async () => {
  const app = next({ dev: false, dir: rendererDir, hostname: '127.0.0.1', port });
  const handle = app.getRequestHandler();
  await app.prepare();
  const server = http.createServer((req, res) => {
    if (!fromModule(req)) {
      res.statusCode = 403;
      res.end();
      return;
    }
    delete req.headers[KEY_HEADER];
    delete req.headers['x-backend-url'];
    if (servePublic(req, res)) return;
    handle(req, res).catch((err) => {
      console.error('[ccp4i2 next] request failed:', err && err.message);
      if (!res.headersSent) res.statusCode = 500;
      res.end();
    });
  });
  server.listen(port, '127.0.0.1', () => {
    console.log(`[ccp4i2 next] ready on 127.0.0.1:${port}`);
  });
  const stop = () => server.close(() => process.exit(0));
  process.on('SIGTERM', stop);
  process.on('SIGINT', stop);
  // Exit with the MFF backend that started us.
  const parent = process.ppid;
  setInterval(() => {
    if (process.ppid !== parent) process.exit(0);
  }, 5000).unref();
})().catch((err) => {
  console.error('[ccp4i2 next] failed to start:', err && err.stack ? err.stack : err);
  process.exit(1);
});
