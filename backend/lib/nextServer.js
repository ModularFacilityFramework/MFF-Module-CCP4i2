// The one shared CCP4i2 Next.js server (pages and static files), run as a
// child of the MFF backend from an unpacked copy of the app. Unpacks the app
// the first time a version is needed.
const crypto = require('crypto');
const fs = require('fs');
const net = require('net');
const path = require('path');
const { spawn } = require('child_process');

function freePort() {
  return new Promise((resolve, reject) => {
    const s = net.createServer();
    s.unref();
    s.on('error', reject);
    s.listen(0, '127.0.0.1', () => {
      const { port } = s.address();
      s.close(() => resolve(port));
    });
  });
}

function createNextServer({ log = console } = {}) {
  let current = null; // { version, port, child, ready, dir }
  let starting = null; // promise
  let extracting = null; // { version, promise }
  let lastError = null;

  function extractTo(asarPath, dest) {
    return new Promise((resolve, reject) => {
      const child = spawn(process.execPath, [path.join(__dirname, '..', 'extractApp.js'), asarPath, dest], {
        stdio: ['ignore', 'pipe', 'pipe']
      });
      let err = '';
      child.stderr.on('data', (d) => { err += d; });
      child.on('error', reject);
      child.on('exit', (code) => (code === 0 ? resolve() : reject(new Error(`unpacking the app failed: ${err.trim() || `exit ${code}`}`))));
    });
  }

  async function ensureExtracted(app, cacheDir) {
    const dest = path.join(cacheDir, app.version);
    if (fs.existsSync(path.join(dest, '.mff-ccp4i2-extracted.json'))) return dest;
    if (!extracting || extracting.version !== app.version) {
      log.log(`[ccp4i2] unpacking CCP4i2 ${app.version} into ${dest}`);
      extracting = { version: app.version, promise: extractTo(app.asarPath, dest).finally(() => { extracting = null; }) };
    }
    await extracting.promise;
    return dest;
  }

  async function startChild(dir, version) {
    const port = await freePort();
    // The web server answers only requests that carry this key, so only this
    // process can use it, not other accounts on the same machine.
    const key = crypto.randomBytes(32).toString('hex');
    const child = spawn(process.execPath, [path.join(__dirname, '..', 'nextHost.js'), dir, String(port)], {
      stdio: ['ignore', 'pipe', 'pipe'],
      env: {
        PATH: process.env.PATH || '/usr/bin:/bin', HOME: process.env.HOME || '/', NODE_ENV: 'production', LANG: 'C.UTF-8',
        MFF_CCP4I2_NEXT_KEY: key
      }
    });
    const entry = { version, port, key, child, ready: false, dir };
    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('the CCP4i2 web server did not start within 120 s')), 120000);
      let out = '';
      child.stdout.on('data', (d) => {
        out += d;
        if (!entry.ready && out.includes('[ccp4i2 next] ready')) {
          entry.ready = true;
          clearTimeout(timer);
          resolve();
        }
      });
      child.stderr.on('data', (d) => {
        const text = String(d).trim();
        if (text) log.error(`[ccp4i2 next] ${text.slice(0, 2000)}`);
      });
      child.on('exit', (code, signal) => {
        clearTimeout(timer);
        if (current === entry) current = null;
        if (!entry.ready) reject(new Error(`the CCP4i2 web server stopped (${signal || code})`));
        else log.error(`[ccp4i2] web server stopped (${signal || code}); it is started again on the next request`);
      });
    });
    return entry;
  }

  // ensure(app, cacheDir) -> { port, version }. app from settings.appInfo().
  async function ensure(app, cacheDir) {
    if (current && current.ready && current.version === app.version) return { port: current.port, key: current.key, version: current.version };
    if (starting) return starting;
    starting = (async () => {
      try {
        const dir = await ensureExtracted(app, cacheDir);
        if (current && current.version !== app.version) stop();
        current = await startChild(dir, app.version);
        lastError = null;
        return { port: current.port, key: current.key, version: current.version };
      } catch (err) {
        lastError = err.message;
        throw err;
      } finally {
        starting = null;
      }
    })();
    return starting;
  }

  function target() {
    return current && current.ready ? { port: current.port, key: current.key, version: current.version } : null;
  }

  function stop() {
    if (current && current.child) {
      try {
        current.child.kill('SIGTERM');
      } catch {
        // already gone
      }
    }
    current = null;
  }

  function status() {
    return {
      running: !!(current && current.ready),
      version: current ? current.version : null,
      unpacking: extracting ? extracting.version : null,
      starting: !!starting,
      error: lastError
    };
  }

  process.once('exit', stop);
  return { ensure, target, stop, status, ensureExtracted };
}

module.exports = { createNextServer, freePort };
