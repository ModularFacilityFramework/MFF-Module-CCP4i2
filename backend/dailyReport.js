// This module's part of core's daily report (core v0.1.379,
// coreApi.registerDailyReport): one sentence from what the module knows about
// the day that ended. No table or timer of its own.
const settings = require('./lib/settings');

const LINK = { label: 'CCP4i2 settings', path: '/dashboard?tab=ccp4i2' };

// No server paths in the report: it is read outside the Settings tab.
const noPaths = (text) => String(text || '').replace(/(^|[\s(:])\/[^\s"'),]+/g, '$1…').slice(0, 200);
const people = (n) => (n === 1 ? '1 person' : `${n} people`);

// Why nobody can start CCP4i2 now, or null.
function setupFault(config) {
  const cfg = config();
  const app = settings.appInfo(cfg.appDir);
  if (app.error) return 'the CCP4i2 app is not set up or cannot be read';
  if (!settings.backendInstalled(cfg, app.backendVersion)) return `the ccp4i2 ${app.backendVersion} backend is not installed`;
  const helper = settings.helperState(cfg.helperPath);
  if (!helper.present) return 'the helper is not installed';
  if (helper.problems.length) return `the helper is ${helper.problems.join(' and ')}`;
  const etc = settings.etcConfig();
  if (!etc.present || !etc.rootOwned) return "the helper's settings file is missing or not owned by root";
  if (!(etc.data && etc.data.backends && etc.data.backends[app.backendVersion])) {
    return `the helper's settings file does not list CCP4i2 ${app.backendVersion}`;
  }
  return null;
}

function createDailyReport({ config, servers, pool }) {
  async function newProjects(from, to) {
    let conn;
    try {
      conn = await pool.getConnection();
      const rows = await conn.query('SELECT COUNT(*) AS n FROM ccp4i2_projects WHERE created_at >= ? AND created_at < ?', [from, to]);
      return Number(rows[0] && rows[0].n) || 0;
    } finally {
      if (conn) conn.release();
    }
  }

  return async function build({ from, to }) {
    const fault = setupFault(config);
    if (fault) {
      return {
        light: 'problem',
        sentence: `Nobody can start CCP4i2: ${fault}.`,
        needs: [{ text: `Set up CCP4i2: ${fault}.`, link: LINK }]
      };
    }
    // Starts that failed that day and have not been retried since (held in
    // memory, so a backend restart forgets them).
    const failed = servers.list().filter((s) => s.state === 'error' && s.startedAt >= from.getTime() && s.startedAt < to.getTime());
    if (failed.length) {
      return {
        light: 'watch',
        sentence: `CCP4i2 did not start for ${people(failed.length)}.`,
        needs: failed.slice(0, 10).map((s) => ({ text: `${s.username}: ${noPaths(s.error)}`, link: LINK }))
      };
    }
    const made = await newProjects(from, to);
    if (!made) return null;
    return { light: 'ok', sentence: `${made} new CCP4i2 ${made === 1 ? 'project was' : 'projects were'} made for MFF projects.` };
  };
}

module.exports = { createDailyReport };
