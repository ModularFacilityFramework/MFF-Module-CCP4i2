// Can a page on another site be shown in a frame inside MFF? Reads the
// site's own answer (X-Frame-Options, Content-Security-Policy
// frame-ancestors). Only public https addresses on port 443 are fetched, so
// this cannot be used to reach this server or the local network.
const dns = require('dns');
const https = require('https');
const net = require('net');

const TIMEOUT_MS = 6000;
const MAX_REDIRECTS = 5;

function privateV4(ip) {
  const p = ip.split('.').map(Number);
  return p[0] === 0 || p[0] === 10 || p[0] === 127 || p[0] >= 224
    || (p[0] === 100 && p[1] >= 64 && p[1] <= 127)
    || (p[0] === 169 && p[1] === 254)
    || (p[0] === 172 && p[1] >= 16 && p[1] <= 31)
    || (p[0] === 192 && p[1] === 168)
    || (p[0] === 192 && p[1] === 0 && p[2] === 0)
    || (p[0] === 198 && (p[1] === 18 || p[1] === 19));
}

function isPublic(ip) {
  if (net.isIPv4(ip)) return !privateV4(ip);
  if (!net.isIPv6(ip)) return false;
  const v = ip.toLowerCase();
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(v);
  if (mapped) return !privateV4(mapped[1]);
  if (v === '::' || v === '::1') return false;
  const first = parseInt(v.split(':')[0] || '0', 16);
  if ((first & 0xfe00) === 0xfc00) return false; // fc00::/7 unique local
  if ((first & 0xffc0) === 0xfe80) return false; // fe80::/10 link local
  if ((first & 0xff00) === 0xff00) return false; // multicast
  return (first & 0xe000) === 0x2000; // global unicast only
}

// A dns lookup for https.request that refuses anything but public addresses,
// so the address checked is the address connected to.
function publicLookup(hostname, options, callback) {
  dns.lookup(hostname, { all: true }, (err, addresses) => {
    if (err) return callback(err);
    const ok = addresses.filter((a) => isPublic(a.address));
    if (!ok.length || ok.length !== addresses.length) return callback(new Error('not a public address'));
    if (options && options.all) return callback(null, ok);
    return callback(null, ok[0].address, ok[0].family);
  });
}

function parseUrl(raw) {
  let u;
  try {
    u = new URL(String(raw || ''));
  } catch {
    return null;
  }
  if (u.protocol !== 'https:' || (u.port && u.port !== '443') || u.username || u.password) return null;
  if (net.isIP(u.hostname.replace(/^\[|\]$/g, '')) && !isPublic(u.hostname.replace(/^\[|\]$/g, ''))) return null;
  return u;
}

function headersOf(u) {
  return new Promise((resolve, reject) => {
    const req = https.request({
      host: u.hostname, port: 443, path: `${u.pathname}${u.search}`, method: 'GET',
      lookup: publicLookup, servername: u.hostname,
      headers: { 'user-agent': 'MFF-ccp4i2-frame-check', accept: 'text/html,*/*' }
    }, (res) => {
      resolve({ status: res.statusCode, headers: res.headers });
      res.destroy();
    });
    req.setTimeout(TIMEOUT_MS, () => req.destroy(new Error('timeout')));
    req.on('error', reject);
    req.end();
  });
}

// frame-ancestors allows a frame on mffOrigin?
function ancestorsAllow(csp, mffOrigin) {
  const directive = String(csp || '').split(';').map((d) => d.trim()).find((d) => /^frame-ancestors\b/i.test(d));
  if (!directive) return true;
  const sources = directive.split(/\s+/).slice(1).map((s) => s.toLowerCase());
  if (sources.includes('*') || sources.includes('https:')) return true;
  const mff = new URL(mffOrigin);
  return sources.some((src) => {
    if (src === mff.origin.toLowerCase()) return true;
    const wild = /^(https:\/\/)?\*\.(.+)$/.exec(src);
    return !!(wild && mff.hostname.toLowerCase().endsWith(`.${wild[2]}`));
  });
}

// check(url, mffOrigin) -> { frameable, url } (url: the address after redirects).
async function check(raw, mffOrigin) {
  let u = parseUrl(raw);
  if (!u) return { frameable: false, url: String(raw || '') };
  for (let i = 0; i <= MAX_REDIRECTS; i += 1) {
    let r;
    try {
      r = await headersOf(u);
    } catch {
      return { frameable: false, url: u.href };
    }
    if (r.status >= 300 && r.status < 400 && r.headers.location) {
      const next = parseUrl(new URL(r.headers.location, u).href);
      if (!next) return { frameable: false, url: u.href };
      u = next;
      continue;
    }
    const xfo = r.headers['x-frame-options'];
    const csp = [].concat(r.headers['content-security-policy'] || []).join(';');
    const frameable = r.status < 400 && !xfo && ancestorsAllow(csp, mffOrigin);
    return { frameable, url: u.href };
  }
  return { frameable: false, url: u.href };
}

module.exports = { check, isPublic, ancestorsAllow, parseUrl };
