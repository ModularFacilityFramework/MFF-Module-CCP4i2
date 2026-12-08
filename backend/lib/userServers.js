// Each user's own CCP4i2 Django server, run as that user's Unix account
// (the account whose name is exactly the MFF username) through the
// root-installed helper:
//
//   /usr/bin/sudo -n -u <username> -- <helper>     (one JSON line on stdin)
//
// The server listens on 127.0.0.1:<port> and accepts only requests carrying
// its token, which only this process knows.
const crypto = require('crypto');
const http = require('http');
const { execFile, spawn } = require('child_process');
const { freePort } = require('./nextServer');

const USERNAME_RE = /^[A-Za-z_][A-Za-z0-9_.-]{0,63}$/;
const START_TIMEOUT_MS = 240000; // the first start migrates a new database
const ACTIVE_JOB_STATUSES = [2, 3, 7]; // queued, running, running remotely

function getent(username) {
  return new Promise((resolve) => {
    execFile('/usr/bin/getent', ['passwd', username], { timeout: 10000 }, (err, stdout) => {
      if (err) return resolve(null);
      const parts = String(stdout).trim().split('\n')[0].split(':');
      if (parts.length < 7 || parts[0] !== username) return resolve(null);
      resolve({ name: parts[0], uid: Number(parts[2]), gid: Number(parts[3]), home: parts[5] });
    });
  });
}

// Why this MFF user cannot have a server, or null.
async function accountProblem(username) {
  if (!USERNAME_RE.test(String(username || ''))) return 'Your MFF username cannot be a server account name.';
  const pw = await getent(username);
  if (!pw) return `There is no server account named "${username}". CCP4i2 runs as the server account with your MFF username.`;
  if (pw.uid === 0 || pw.uid < 1000 || pw.uid === 65534 || pw.name === 'nobody') {
    return `The server account "${username}" is a system account and cannot run CCP4i2.`;
  }
  return null;
}

function runHelper(helperPath, username, request, timeoutMs = 60000) {
  return new Promise((resolve) => {
    const child = spawn('/usr/bin/sudo', ['-n', '-u', username, '--', helperPath], {
      stdio: ['pipe', 'pipe', 'pipe'],
      env: { PATH: '/usr/bin:/bin', LANG: 'C.UTF-8' }
    });
    let out = '';
    let err = '';
    const timer = setTimeout(() => child.kill('SIGKILL'), timeoutMs);
    child.stdout.on('data', (d) => { out += d; });
    child.stderr.on('data', (d) => { err += d; });
    child.on('error', (e) => {
      clearTimeout(timer);
      resolve({ ok: false, error: `cannot run sudo: ${e.message}` });
    });
    child.on('exit', (code) => {
      clearTimeout(timer);
      const line = out.trim().split('\n').pop() || '';
      try {
        const parsed = JSON.parse(line);
        if (parsed && typeof parsed === 'object') return resolve(parsed);
      } catch {
        // not JSON: sudo itself refused
      }
      const text = err.trim();
      if (/password is required|not allowed to execute|may not run sudo|a terminal is required/i.test(text)) {
        return resolve({ ok: false, error: 'The sudo rule for the CCP4i2 helper is not installed (ask an administrator).', detail: text.slice(0, 500) });
      }
      resolve({ ok: false, error: `the helper failed (exit ${code})`, detail: text.slice(0, 500) });
    });
    child.stdin.end(`${JSON.stringify(request)}\n`);
  });
}

function djangoGet(port, token, path, timeoutMs = 5000) {
  return new Promise((resolve) => {
    const req = http.request({
      host: '127.0.0.1', port, path, method: 'GET',
      headers: { authorization: `Bearer ${token}`, accept: 'application/json', host: `127.0.0.1:${port}` }
    }, (res) => {
      let body = '';
      res.setEncoding('utf8');
      res.on('data', (d) => { if (body.length < 4e6) body += d; });
      res.on('end', () => {
        let data = null;
        try {
          data = JSON.parse(body);
        } catch {
          data = body;
        }
        resolve({ status: res.statusCode, data });
      });
    });
    req.setTimeout(timeoutMs, () => req.destroy(new Error('timeout')));
    req.on('error', (e) => resolve({ status: 0, error: e.message }));
    req.end();
  });
}

function djangoSend(port, token, method, path, body, timeoutMs = 30000) {
  return new Promise((resolve) => {
    const payload = Buffer.from(JSON.stringify(body || {}));
    const req = http.request({
      host: '127.0.0.1', port, path, method,
      headers: {
        authorization: `Bearer ${token}`, accept: 'application/json', 'content-type': 'application/json',
        'content-length': String(payload.length), host: `127.0.0.1:${port}`
      }
    }, (res) => {
      let text = '';
      res.setEncoding('utf8');
      res.on('data', (d) => { text += d; });
      res.on('end', () => {
        let data = null;
        try {
          data = JSON.parse(text);
        } catch {
          data = text;
        }
        resolve({ status: res.statusCode, data });
      });
    });
    req.setTimeout(timeoutMs, () => req.destroy(new Error('timeout')));
    req.on('error', (e) => resolve({ status: 0, error: e.message }));
    req.end(payload);
  });
}

function createUserServers({ getHelperPath, getVersion, pool, log = console }) {
  const servers = new Map(); // userId -> state

  const publicState = (s) => s && ({
    userId: s.userId, username: s.username, state: s.state, version: s.version,
    startedAt: s.startedAt, lastUsed: s.lastUsed, error: s.error || null
  });

  async function remember(s) {
    let conn;
    try {
      conn = await pool.getConnection();
      await conn.query(
        `INSERT INTO ccp4i2_servers (user_id, username, version, started_at, last_used_at) VALUES (?, ?, ?, ?, ?)
         ON DUPLICATE KEY UPDATE username = VALUES(username), version = VALUES(version), started_at = VALUES(started_at), last_used_at = VALUES(last_used_at)`,
        [s.userId, s.username, s.version, new Date(s.startedAt), new Date(s.lastUsed)]
      );
    } catch (err) {
      log.error(`[ccp4i2] cannot record a server: ${err.message}`);
    } finally {
      if (conn) conn.release();
    }
  }

  async function forget(userId) {
    let conn;
    try {
      conn = await pool.getConnection();
      await conn.query('DELETE FROM ccp4i2_servers WHERE user_id = ?', [userId]);
    } catch (err) {
      log.error(`[ccp4i2] cannot remove a server record: ${err.message}`);
    } finally {
      if (conn) conn.release();
    }
  }

  async function waitHealthy(s) {
    const until = Date.now() + START_TIMEOUT_MS;
    while (Date.now() < until) {
      const r = await djangoGet(s.port, s.token, '/api/ccp4i2/health/', 3000);
      if (r.status === 200) return true;
      if (s.state !== 'starting') return false;
      const st = await runHelper(getHelperPath(), s.username, { action: 'status' });
      if (st.ok && st.running === false) return false;
      await new Promise((r2) => setTimeout(r2, 1500));
    }
    return false;
  }

  // Fills in s (already in the map, state 'starting').
  async function start(user, s) {
    const problem = await accountProblem(user.username);
    if (problem) {
      s.state = 'error';
      s.error = problem;
      throw new Error(problem);
    }
    const version = getVersion();
    if (!version.ok) {
      s.state = 'error';
      s.error = version.error;
      throw new Error(version.error);
    }
    const helperPath = getHelperPath();
    // Whatever runs now was started with a token this process does not hold
    // (a backend restart): stop it first. Its jobs run in their own sessions
    // and keep running.
    await runHelper(helperPath, user.username, { action: 'stop' });
    Object.assign(s, {
      userId: user.id, username: user.username, version: version.backendVersion,
      port: await freePort(), token: crypto.randomBytes(32).toString('hex'),
      state: 'starting', startedAt: Date.now(), lastUsed: Date.now(), error: null, failures: 0
    });
    const r = await runHelper(helperPath, user.username, { action: 'start', version: s.version, port: s.port, token: s.token }, 90000);
    if (!r.ok) {
      s.state = 'error';
      s.error = r.error || 'the helper refused';
      const err = new Error(s.error);
      err.detail = r.log || r.detail;
      throw err;
    }
    await remember(s);
    if (!(await waitHealthy(s))) {
      const logTail = await runHelper(helperPath, user.username, { action: 'log' });
      s.state = 'error';
      s.error = 'Your CCP4i2 server did not start.';
      const err = new Error(s.error);
      err.detail = logTail && logTail.log ? logTail.log.slice(-3000) : undefined;
      throw err;
    }
    s.state = 'running';
    log.log(`[ccp4i2] server for ${user.username} running (CCP4i2 ${s.version})`);
    return s;
  }

  // ensure(user) -> { port, token }: the user's running server, started if needed.
  async function ensure(user) {
    let s = servers.get(user.id);
    if (s && s.state === 'running' && s.username === user.username && s.version === getVersion().backendVersion) {
      s.lastUsed = Date.now();
      return s;
    }
    if (s && s.promise) return s.promise;
    if (s && s.username && s.username !== user.username) {
      // The MFF username changed: the old server runs as the old account.
      await stop(user.id, s.username, 'MFF username changed');
    }
    s = { userId: user.id, username: user.username, state: 'starting', startedAt: Date.now(), lastUsed: Date.now() };
    servers.set(user.id, s);
    const entry = s;
    entry.promise = start(user, entry).finally(() => { entry.promise = null; });
    return entry.promise;
  }

  async function stop(userId, username, why) {
    const s = servers.get(userId);
    const name = username || (s && s.username);
    servers.delete(userId);
    await forget(userId);
    if (!name) return { ok: true };
    const r = await runHelper(getHelperPath(), name, { action: 'stop' });
    if (r.ok && r.stopped) log.log(`[ccp4i2] stopped the server of ${name}${why ? ` (${why})` : ''}`);
    return r;
  }

  async function activeJobs(s) {
    let n = 0;
    for (const status of ACTIVE_JOB_STATUSES) {
      const r = await djangoGet(s.port, s.token, `/api/ccp4i2/jobs/?status=${status}`, 10000);
      if (r.status !== 200 || !Array.isArray(r.data)) return null; // unknown: treat as busy
      n += r.data.length;
    }
    return n;
  }

  // Every minute: stop servers that are gone, idle, or whose user may no
  // longer use the module.
  async function sweep({ idleHours, userAllowed }) {
    for (const s of [...servers.values()]) {
      if (s.state !== 'running') continue;
      const health = await djangoGet(s.port, s.token, '/api/ccp4i2/health/', 5000);
      if (health.status !== 200) {
        s.failures = (s.failures || 0) + 1;
        if (s.failures >= 3) {
          log.error(`[ccp4i2] server of ${s.username} stopped answering`);
          servers.delete(s.userId);
          await forget(s.userId);
        }
        continue;
      }
      s.failures = 0;
      const allowed = await userAllowed(s.userId, s.username);
      if (!allowed) {
        await stop(s.userId, s.username, 'no longer allowed');
        continue;
      }
      if (idleHours > 0 && Date.now() - s.lastUsed > idleHours * 3600000) {
        const jobs = await activeJobs(s);
        if (jobs === 0) await stop(s.userId, s.username, `idle for ${idleHours} h`);
      }
    }
  }

  // After a backend restart: stop the servers recorded by the last run.
  async function stopLeftovers() {
    let conn;
    let rows = [];
    try {
      conn = await pool.getConnection();
      rows = await conn.query('SELECT user_id, username FROM ccp4i2_servers');
    } catch (err) {
      log.error(`[ccp4i2] cannot read server records: ${err.message}`);
      return;
    } finally {
      if (conn) conn.release();
    }
    for (const row of rows) {
      if (servers.has(Number(row.user_id))) continue;
      await stop(Number(row.user_id), row.username, 'left from before a backend restart');
    }
  }

  async function logTail(username) {
    const r = await runHelper(getHelperPath(), username, { action: 'log' });
    return r.ok ? r.log || '' : '';
  }

  return {
    ensure, stop, sweep, stopLeftovers, logTail,
    get: (userId) => publicState(servers.get(userId)),
    list: () => [...servers.values()].map(publicState),
    raw: (userId) => servers.get(userId),
    activeJobs,
    djangoGet, djangoSend
  };
}

module.exports = { createUserServers, accountProblem, runHelper, djangoGet, djangoSend };
