// Site configuration (core's App_backend/.env, MODULE_CCP4I2_* keys, read
// through coreApi.getModuleConfig()) and facts about the installed CCP4i2.
// Site paths live only there, never in this repo.
const fs = require('fs');
const path = require('path');
const { readHeader } = require('./asarExtract');

const MODULE_DIR = path.resolve(__dirname, '..', '..');
const DEFAULT_HELPER = '/usr/local/libexec/mff-ccp4i2/ccp4i2-launch';
const ETC_CONFIG = '/etc/mff-ccp4i2/config.json';

// Keys an administrator sets; see .env.example.
const KEYS = {
  APP_DIR: 'Folder of the unpacked CCP4i2 React app (holds resources/app.asar)',
  CCP4_DIR: 'CCP4 10 folder (holds bin/ccp4.setup-sh)',
  BACKEND_DIR: 'Folder with one sub-folder per ccp4i2 backend version (pip --target)',
  HELPER_PATH: 'Root-installed helper (default /usr/local/libexec/mff-ccp4i2/ccp4i2-launch)',
  CACHE_DIR: 'Where the module unpacks app.asar (default: .app-cache in the module folder)'
};

function readConfig(coreApi) {
  const cfg = (coreApi.getModuleConfig && coreApi.getModuleConfig()) || {};
  const abs = (v) => (typeof v === 'string' && path.isAbsolute(v.trim()) ? path.resolve(v.trim()) : null);
  return {
    appDir: abs(cfg.APP_DIR),
    ccp4Dir: abs(cfg.CCP4_DIR),
    backendDir: abs(cfg.BACKEND_DIR),
    helperPath: abs(cfg.HELPER_PATH) || DEFAULT_HELPER,
    cacheDir: abs(cfg.CACHE_DIR) || path.join(MODULE_DIR, '.app-cache'),
    raw: cfg
  };
}

// "3.1.0-alpha.112" -> "3.1.0a112" (PEP 440, as on PyPI).
function npmToPep440(v) {
  const m = /^(\d+\.\d+\.\d+)(?:-(alpha|beta|rc)\.?(\d+))?$/.exec(String(v || ''));
  if (!m) return null;
  if (!m[2]) return m[1];
  return `${m[1]}${{ alpha: 'a', beta: 'b', rc: 'rc' }[m[2]]}${m[3]}`;
}

function readAsarFile(asarPath, header, base, rel) {
  let node = header;
  for (const part of rel.split('/')) {
    node = node && node.files && node.files[part];
  }
  if (!node || node.files || node.unpacked || node.link) return null;
  const fd = fs.openSync(asarPath, 'r');
  try {
    const buf = Buffer.alloc(Number(node.size));
    fs.readSync(fd, buf, 0, buf.length, base + Number(node.offset));
    return buf.toString('utf8');
  } finally {
    fs.closeSync(fd);
  }
}

let appInfoCache = null;
// { asarPath, version, backendVersion, mtimeMs } or { error }.
function appInfo(appDir) {
  if (!appDir) return { error: 'MODULE_CCP4I2_APP_DIR is not set' };
  const asarPath = path.join(appDir, 'resources', 'app.asar');
  let stat;
  try {
    stat = fs.statSync(asarPath);
  } catch {
    return { error: `${asarPath} not found` };
  }
  const real = fs.realpathSync(asarPath);
  if (appInfoCache && appInfoCache.real === real && appInfoCache.mtimeMs === stat.mtimeMs) return appInfoCache;
  try {
    const fd = fs.openSync(real, 'r');
    let parsed;
    try {
      parsed = readHeader(fd);
    } finally {
      fs.closeSync(fd);
    }
    const pkg = JSON.parse(readAsarFile(real, parsed.header, parsed.base, 'package.json'));
    // The exact backend the app installs (dist/main.js), else derived.
    let backendVersion = null;
    const main = readAsarFile(real, parsed.header, parsed.base, 'dist/main.js') || '';
    const m = /CCP4I2_REQUIRED_SERVER_VERSION\s*=\s*process\.env\.CCP4I2_SERVER_VERSION_FLOOR\s*\|\|\s*"([^"]+)"/.exec(main);
    if (m) backendVersion = m[1];
    if (!backendVersion) backendVersion = npmToPep440(pkg.version);
    appInfoCache = { asarPath: real, real, version: pkg.version, backendVersion, mtimeMs: stat.mtimeMs, size: stat.size };
    return appInfoCache;
  } catch (err) {
    return { error: `cannot read ${asarPath}: ${err.message}` };
  }
}

function backendPath(config, backendVersion) {
  if (!config.backendDir || !backendVersion) return null;
  return path.join(config.backendDir, backendVersion);
}

function backendInstalled(config, backendVersion) {
  const dir = backendPath(config, backendVersion);
  return !!dir && fs.existsSync(path.join(dir, 'ccp4i2', '__init__.py'));
}

// The helper as installed: present, root-owned, not writable by others.
function helperState(helperPath) {
  try {
    const st = fs.statSync(helperPath);
    const problems = [];
    if (st.uid !== 0) problems.push('not owned by root');
    if (st.mode & 0o022) problems.push('writable by group or others');
    if (!(st.mode & 0o111)) problems.push('not executable');
    return { present: true, problems };
  } catch {
    return { present: false, problems: ['not installed'] };
  }
}

// What /etc/mff-ccp4i2/config.json allows (readable by everyone, 0644).
function etcConfig() {
  try {
    const st = fs.statSync(ETC_CONFIG);
    const data = JSON.parse(fs.readFileSync(ETC_CONFIG, 'utf8'));
    return { present: true, rootOwned: st.uid === 0 && !(st.mode & 0o022), data };
  } catch (err) {
    return { present: false, error: err.code === 'ENOENT' ? 'missing' : err.message };
  }
}

module.exports = { KEYS, MODULE_DIR, ETC_CONFIG, DEFAULT_HELPER, readConfig, appInfo, npmToPep440, backendPath, backendInstalled, helperState, etcConfig };
