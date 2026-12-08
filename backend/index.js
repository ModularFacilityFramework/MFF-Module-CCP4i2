// Module entry point. mff-core's auto-loader calls register(coreApi) once at
// startup (docs/MFF-Core_module-core-api.md). This file is the ONLY place this
// module talks to core.
//
// CCP4i2 React in MFF:
//   - each user's own CCP4i2 Django server runs as that user's Unix account
//     (lib/userServers.js, through the root-installed helper);
//   - one shared Next.js server serves the app's pages (lib/nextServer.js);
//   - the browser reaches both through <apiBasePath>/ccp4i2/app/..., an
//     identified route on MFF's own address (lib/sessions.js, lib/proxy.js).
const express = require('express');
const manifest = require('../module.manifest.json');
const { createPool } = require('./config/database');
const settings = require('./lib/settings');
const { createNextServer } = require('./lib/nextServer');
const { createUserServers, accountProblem } = require('./lib/userServers');
const { createSessions } = require('./lib/sessions');
const { createProxy } = require('./lib/proxy');
const { createProjects } = require('./lib/projects');
const frameCheck = require('./lib/frameCheck');

const DEFAULT_IDLE_HOURS = 12;

module.exports = function register(coreApi) {
  const pool = createPool(coreApi.getModuleConfig());
  const log = console;
  const prefix = `${coreApi.apiBasePath || '/mff-api'}${manifest.mountPath}/app`;
  const config = () => settings.readConfig(coreApi);

  function versionInfo() {
    const cfg = config();
    const app = settings.appInfo(cfg.appDir);
    if (app.error) return { ok: false, error: `CCP4i2 is not set up: ${app.error}.` };
    if (!cfg.backendDir) return { ok: false, error: 'CCP4i2 is not set up: MODULE_CCP4I2_BACKEND_DIR is not set.' };
    if (!settings.backendInstalled(cfg, app.backendVersion)) {
      return { ok: false, error: `CCP4i2 is not set up: the ccp4i2 ${app.backendVersion} backend is not installed in ${settings.backendPath(cfg, app.backendVersion)}.` };
    }
    return { ok: true, app, backendVersion: app.backendVersion };
  }

  const nextServer = createNextServer({ log });
  const servers = createUserServers({
    getHelperPath: () => config().helperPath,
    getVersion: versionInfo,
    pool,
    log
  });
  const sessions = createSessions();
  const projects = createProjects({ pool, servers, coreApi, moduleId: manifest.id, log });

  async function getSetting(name, fallback) {
    let conn;
    try {
      conn = await pool.getConnection();
      const rows = await conn.query('SELECT value FROM ccp4i2_settings WHERE name = ?', [name]);
      return rows[0] ? rows[0].value : fallback;
    } catch {
      return fallback;
    } finally {
      if (conn) conn.release();
    }
  }
  async function idleHours() {
    const v = Number(await getSetting('idle_hours', DEFAULT_IDLE_HOURS));
    return Number.isFinite(v) && v >= 0 ? v : DEFAULT_IDLE_HOURS;
  }

  async function ensureNext() {
    const v = versionInfo();
    if (!v.ok) throw new Error(v.error);
    return nextServer.ensure(v.app, config().cacheDir);
  }

  const proxy = createProxy({
    prefix,
    nextTarget: () => nextServer.target(),
    userServer: async (req) => {
      if (!req.user || !req.user.username) throw new Error('Not signed in.');
      // The frame's cookie lasts up to 12 h: before starting a server for it,
      // check that the account may still use CCP4i2.
      const cur = servers.raw(req.user.id);
      if (!cur || cur.state !== 'running') {
        if (!(await userAllowed(req.user.id, req.user.username))) {
          sessions.endUser(Number(req.user.id));
          throw new Error('You can no longer use CCP4i2.');
        }
      }
      return servers.ensure(req.user);
    },
    log
  });

  // --- sign-in for the proxied app ------------------------------------------
  if (typeof coreApi.registerIdentifiedRoute === 'function') {
    coreApi.registerIdentifiedRoute('/app', {
      identify: async (req) => sessions.identify(req),
      page: 'run'
    });
  } else {
    log.error('[ccp4i2] this core has no registerIdentifiedRoute: the CCP4i2 app cannot be shown');
  }
  if (typeof coreApi.onUserSignOut === 'function') {
    coreApi.onUserSignOut(async ({ userId }) => sessions.endUser(Number(userId)));
  }
  // CCP4i2 runs as the server account named like the MFF username. After a
  // rename, stop the server that runs as the old account and end the frame's
  // sessions; the next start uses the account with the new name.
  if (typeof coreApi.onUsernameChange === 'function') {
    coreApi.onUsernameChange(async ({ userId, from, dryRun }) => {
      if (dryRun) return undefined;
      const id = Number(userId);
      sessions.endUser(id);
      const s = servers.raw(id);
      // Core gives a handler 15 s: stop in the background (the server leaves
      // the list at once, so the next start uses the new name).
      if (s) {
        servers.stop(id, s.username || from, 'MFF username changed')
          .catch((err) => log.error(`[ccp4i2] stop after a username change: ${err.message}`));
      }
      return undefined;
    });
  }

  const router = express.Router();

  // The proxied app. Core has identified the user (cookie or ticket) and
  // checked module and page access before this runs.
  router.all(/^\/app(\/.*)?$/, async (req, res) => {
    if (!req.user || !req.user.identifiedBy) return res.status(401).end();
    const original = req.originalUrl || req.url;
    if (!original.startsWith(`${prefix}/`) && original !== prefix && !original.startsWith(`${prefix}?`)) {
      return res.status(404).end();
    }
    const url = new URL(original, 'http://x');
    if (req.ccp4i2NewSession || url.searchParams.has('mff_ticket')) {
      url.searchParams.delete('mff_ticket');
      if (req.ccp4i2NewSession) {
        const secure = req.secure || String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim() === 'https';
        res.setHeader('Set-Cookie', sessions.cookieHeader(req.ccp4i2NewSession, prefix, secure));
      }
      res.setHeader('Cache-Control', 'no-store');
      return res.redirect(302, `${url.pathname}${url.search}`);
    }
    let upstream = original.slice(prefix.length);
    if (upstream === '' || upstream.startsWith('?')) return res.redirect(302, `${prefix}/ccp4i2/`);
    try {
      if (!upstream.startsWith('/api/proxy/ccp4i2')) await ensureNext();
    } catch (err) {
      res.status(503).type('text/plain').send(err.message);
      return;
    }
    await proxy(req, res, upstream);
  });

  // --- the MFF page's own API (core's token) ---------------------------------
  const auth = coreApi.authenticateToken;
  // Look: the page at any level. Change: write on that page (core v0.1.329;
  // an older core ignores the level).
  const run = coreApi.requirePage('run');
  const runWrite = coreApi.requirePage('run', { level: 'write' });
  const admin = coreApi.requirePage('admin');
  const adminWrite = coreApi.requirePage('admin', { level: 'write' });
  const refuseViewAs = (req, res, next) => (req.user && req.user.viewAs
    ? res.status(403).json({ error: 'Not available while viewing as another user.' })
    : next());

  router.get('/status', auth, run, async (req, res) => {
    const v = versionInfo();
    const problem = v.ok ? await accountProblem(req.user.username) : null;
    res.json({
      ready: v.ok && !problem,
      error: v.ok ? problem : v.error,
      appVersion: v.ok ? v.app.version : null,
      backendVersion: v.ok ? v.backendVersion : null,
      server: servers.get(req.user.id),
      web: nextServer.status(),
      prefix,
      idleHours: await idleHours()
    });
  });

  // Start (or reuse) the user's server and the web server; answers at once
  // while they start, so the page polls /status.
  router.post('/server/start', auth, runWrite, refuseViewAs, async (req, res) => {
    const v = versionInfo();
    if (!v.ok) return res.status(503).json({ error: v.error });
    servers.ensure(req.user).catch((err) => log.error(`[ccp4i2] start for ${req.user.username}: ${err.message}`));
    ensureNext().catch((err) => log.error(`[ccp4i2] web server: ${err.message}`));
    res.status(202).json({ server: servers.get(req.user.id), web: nextServer.status() });
  });

  router.post('/server/stop', auth, runWrite, refuseViewAs, async (req, res) => {
    // Jobs run in their own sessions, so stopping the server does not stop them.
    const r = await servers.stop(req.user.id, req.user.username, 'stopped by its user');
    if (!r.ok) return res.status(500).json({ error: r.error || 'The helper failed.' });
    res.json({ server: servers.get(req.user.id) });
  });

  router.get('/server/log', auth, run, refuseViewAs, async (req, res) => {
    res.json({ log: await servers.logTail(req.user.username) });
  });

  // A page on another site that CCP4i2 links to: may the MFF page show it in
  // a frame (the site's own X-Frame-Options / frame-ancestors)? One check at
  // a time per person.
  const checking = new Set();
  router.get('/frame-check', auth, run, async (req, res) => {
    const url = String(req.query.url || '').slice(0, 2048);
    let origin;
    try {
      origin = new URL(String(req.query.origin || '')).origin;
    } catch {
      return res.status(400).json({ error: 'origin is required' });
    }
    if (checking.has(req.user.id)) return res.status(429).json({ error: 'A check is already running.' });
    checking.add(req.user.id);
    try {
      res.json(await frameCheck.check(url, origin));
    } finally {
      checking.delete(req.user.id);
    }
  });

  // Open the CCP4i2 project of an MFF project: needs the user's server
  // running (else 202 and the page polls), then answers a one-use ticket.
  router.post('/open', auth, runWrite, refuseViewAs, async (req, res) => {
    const projectId = Number(req.body && req.body.projectId);
    if (!Number.isInteger(projectId) || projectId <= 0) return res.status(400).json({ error: 'projectId is required' });
    const access = await coreApi.projects.access(req.user, projectId);
    if (!access.ok || !access.can_read) return res.status(404).json({ error: 'Project not found.' });
    const v = versionInfo();
    if (!v.ok) return res.status(503).json({ error: v.error });
    const s = servers.raw(req.user.id);
    const web = nextServer.target();
    if (!s || s.state !== 'running' || !web || web.version !== v.app.version) {
      servers.ensure(req.user).catch((err) => log.error(`[ccp4i2] start for ${req.user.username}: ${err.message}`));
      ensureNext().catch((err) => log.error(`[ccp4i2] web server: ${err.message}`));
      const cur = servers.get(req.user.id);
      if (cur && cur.state === 'error') return res.status(500).json({ error: cur.error, server: cur });
      return res.status(202).json({ starting: true, server: cur, web: nextServer.status() });
    }
    try {
      s.lastUsed = Date.now();
      const p = await projects.open(req, s, access);
      res.json({
        ticket: sessions.newTicket(req.user.id),
        prefix,
        path: p.none ? '/ccp4i2/' : `/ccp4i2/project/${p.ccp4i2ProjectId}/`,
        projectPathPrefix: p.none ? null : `/ccp4i2/project/${p.ccp4i2ProjectId}/`,
        project: p.none ? null : { id: p.ccp4i2ProjectId, name: p.name, created: p.created },
        notice: p.none ? p.reason : null
      });
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  // --- administrators (page `admin`) -----------------------------------------
  router.get('/admin', auth, admin, async (req, res) => {
    const cfg = config();
    const app = settings.appInfo(cfg.appDir);
    const keys = Object.entries(settings.KEYS).map(([key, label]) => ({ key: `MODULE_CCP4I2_${key}`, label, set: !!cfg.raw[key] }));
    let users = [];
    try {
      users = await coreApi.listUsers();
    } catch {
      users = [];
    }
    const byId = new Map(users.map((u) => [Number(u.id), u]));
    const label = (id, username) => {
      const u = byId.get(Number(id));
      const name = u ? `${u.first_name || ''} ${u.last_name || ''}`.trim() : '';
      return name ? `${name} (${username})` : username;
    };
    const etc = settings.etcConfig();
    res.json({
      keys,
      app: app.error ? { error: app.error } : { version: app.version, backendVersion: app.backendVersion },
      backendInstalled: !app.error && settings.backendInstalled(cfg, app.backendVersion),
      backendPath: app.error ? null : settings.backendPath(cfg, app.backendVersion),
      helper: { path: cfg.helperPath, ...settings.helperState(cfg.helperPath) },
      etcConfig: {
        path: settings.ETC_CONFIG,
        present: etc.present,
        rootOwned: !!etc.rootOwned,
        allowsVersion: !!(etc.data && etc.data.backends && !app.error && etc.data.backends[app.backendVersion]),
        error: etc.error || null
      },
      web: nextServer.status(),
      servers: servers.list().map((s) => ({ ...s, label: label(s.userId, s.username) })),
      idleHours: await idleHours()
    });
  });

  router.put('/admin/settings', auth, adminWrite, refuseViewAs, async (req, res) => {
    const hours = Number(req.body && req.body.idleHours);
    if (!Number.isFinite(hours) || hours < 0 || hours > 24 * 30) return res.status(400).json({ error: 'Idle stop must be 0 (never) to 720 hours.' });
    let conn;
    try {
      conn = await pool.getConnection();
      await conn.query('INSERT INTO ccp4i2_settings (name, value) VALUES (?, ?) ON DUPLICATE KEY UPDATE value = VALUES(value)', ['idle_hours', String(hours)]);
      res.json({ idleHours: hours });
    } catch (err) {
      res.status(500).json({ error: err.message });
    } finally {
      if (conn) conn.release();
    }
  });

  router.post('/admin/servers/:userId/stop', auth, adminWrite, refuseViewAs, async (req, res) => {
    const userId = Number(req.params.userId);
    const s = servers.get(userId);
    if (!s) return res.status(404).json({ error: 'No server for this user.' });
    const r = await servers.stop(userId, s.username, `stopped by ${req.user.username}`);
    if (!r.ok) return res.status(500).json({ error: r.error || 'The helper failed.' });
    res.json({ ok: true });
  });

  // --- housekeeping ----------------------------------------------------------
  async function userAllowed(userId, username) {
    try {
      const users = await coreApi.listUsers();
      const u = users.find((x) => Number(x.id) === Number(userId));
      if (!u || u.username !== username || u.status === 'inactive' || u.account_type === 'no_login') return false;
      const mods = await coreApi.getModulesForUser({ id: u.id, username: u.username, email: u.email, group_id: u.group_id, roles: u.roles || [] });
      if (!Array.isArray(mods) || !mods.some((m) => m.id === manifest.id)) return false;
      // Using CCP4i2 changes things, so it needs write on page run.
      if (typeof coreApi.hasPage === 'function') return !!(await coreApi.hasPage(u.id, 'run', { level: 'write' }));
      return true;
    } catch {
      return true; // cannot tell: keep it running
    }
  }

  let sweeping = false;
  setInterval(async () => {
    if (sweeping) return;
    sweeping = true;
    try {
      await servers.sweep({
        idleHours: await idleHours(),
        userAllowed: async (userId, username) => {
          const ok = await userAllowed(userId, username);
          if (!ok) sessions.endUser(Number(userId));
          return ok;
        }
      });
    } catch (err) {
      log.error(`[ccp4i2] sweep: ${err.message}`);
    } finally {
      sweeping = false;
    }
  }, 60000).unref();
  setTimeout(() => {
    servers.stopLeftovers().catch((err) => log.error(`[ccp4i2] leftovers: ${err.message}`));
  }, 5000).unref();

  return {
    router,
    moduleId: manifest.id,
    label: manifest.label,
    version: manifest.version
  };
};
