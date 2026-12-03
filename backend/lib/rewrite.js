// CCP4i2's web app is built for the root of a site (Next.js basePath ''),
// but in MFF it lives under <apiBasePath><mountPath>/app. Its pages, scripts,
// styles and RSC payloads name root paths as string literals ("/_next/...",
// "/api/proxy/ccp4i2/", "/ccp4i2/project/", "/svgicons/..."). This rewrites
// exactly those literals to sit under the prefix. Checked against CCP4i2
// React 3.1.0-alpha.112; a new CCP4i2 version must be checked again.

// The first path segment of everything the app serves (Next routes, public
// files and the routes the module answers itself).
const ROOTS = [
  '_next', 'api', 'ccp4i2', 'auth', 'svgicons', 'qticons', 'MoorhenAssets',
  'report_files', 'JSME_2020-06-11', 'RDKit_minimal.js', 'RDKit_minimal.wasm',
  'CootWorker.js', 'coot_env_web.js', 'favicon.ico', 'manifest.json', 'robots.txt',
  'logo44.png', 'logo50.png', 'logo71.png', 'logo150.png', 'logo192.png', 'logo310.png',
  'logo310x150.png', 'logo512.png', 'splash620x300.png', 'demo.html', 'GettingStartedInJS.html'
];

const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const ROOT_ALT = ROOTS.map(escapeRe).join('|');
// A quote (", ', `) or CSS url( followed by /<root> and then the end of the
// segment. Already-prefixed paths do not match ("/mff-api/..." is not a root).
const LITERAL = new RegExp(`(["'\`]|url\\()/(?=(?:${ROOT_ALT})(?:[/?#"'\`)\\\\]|$))`, 'g');

function rewriteText(text, prefix) {
  return text.replace(LITERAL, (m, lead) => `${lead}${prefix}/`);
}

// Response types whose bodies hold such literals.
function isRewritable(contentType) {
  const ct = String(contentType || '').toLowerCase();
  return ct.startsWith('text/html') || ct.includes('javascript') || ct.startsWith('text/css')
    || ct.startsWith('text/x-component') || ct.startsWith('application/json')
    || ct.startsWith('application/manifest+json');
}

// A Location header from the Next server ("/ccp4i2/" after trailingSlash).
function rewriteLocation(location, prefix) {
  if (typeof location !== 'string' || !location.startsWith('/') || location.startsWith('//')) return location;
  if (location.startsWith(`${prefix}/`)) return location;
  return `${prefix}${location}`;
}

module.exports = { ROOTS, rewriteText, isRewritable, rewriteLocation };
