// Settings: the user's own CCP4i2 server (state, start, stop, log) and, for
// administrators (page `admin`), the facility setup and everyone's servers.
import React, { useCallback, useEffect, useState } from 'react';
import manifest from '../../module.manifest.json';
import helpComponents from './help';

const STATE_CHIP = { running: 'ok', starting: 'warn', error: 'danger' };

function ServerChip({ server }) {
  const state = server ? server.state : 'stopped';
  return <span className={`mff-chip mff-chip-${STATE_CHIP[state] || 'info'}`}>{state}</span>;
}

function MyServer({ coreApi, canWrite }) {
  const { api, usePageState, dates } = coreApi;
  const { HelpIcon, HelpTip, module } = helpComponents(coreApi);
  const { LogViewer } = coreApi.ui;
  const tip = (tipKey, text) => <HelpTip module={module} tab="ccp4i2" tipKey={tipKey} anchor="settings-tab">{text}</HelpTip>;
  const [status, setStatus] = useState(null);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const [showLog, setShowLog] = usePageState(`${manifest.id}.settings.showLog`, false, [true, false]);
  const [log, setLog] = useState('');

  const load = useCallback(() => api.get(`/${manifest.id}/status`)
    .then((r) => { setStatus(r.data); setError(null); })
    .catch((e) => setError((e.response && e.response.data && e.response.data.error) || e.message)), [api]);

  useEffect(() => {
    load();
    const t = setInterval(load, 5000);
    return () => clearInterval(t);
  }, [load]);

  useEffect(() => {
    if (!showLog) return undefined;
    let stop = false;
    const get = () => api.get(`/${manifest.id}/server/log`).then((r) => { if (!stop) setLog(r.data.log || ''); }).catch(() => {});
    get();
    const t = setInterval(get, 10000);
    return () => {
      stop = true;
      clearInterval(t);
    };
  }, [api, showLog]);

  const act = async (path, body) => {
    setBusy(true);
    try {
      await api.post(`/${manifest.id}${path}`, body || {});
    } catch (e) {
      const d = e.response && e.response.data;
      setError((d && d.error) || e.message);
    } finally {
      setBusy(false);
      load();
    }
  };

  if (!status && !error) return <div className="mff-loading">Loading...</div>;
  const s = status && status.server;
  return (
    <div className="mff-box">
      <div className="mff-box-head"><span className="mff-box-title">Your CCP4i2 <HelpIcon module={module} page="ccp4i2" anchor="settings-tab" label="Your CCP4i2" /></span></div>
      {error && <div className="mff-error">{error}</div>}
      {status && (
        <>
          {!status.ready && <div className="mff-error">{status.error}</div>}
          <p className="mff-muted">
            CCP4i2 runs as your own server account (the one named like your MFF username), so it reads and writes
            exactly what that account may. Your CCP4i2 projects and database are in your home folder (~/.ccp4i2x).
            It stops by itself after {status.idleHours ? `${status.idleHours} h` : 'never'} without use, unless a job is running.
          </p>
          <div className="mff-table-wrap"><table className="mff-table">
            <tbody>
              <tr><td>{tip('server_state', 'State')}</td><td><ServerChip server={s} />{s && s.error ? <span className="mff-danger-text" style={{ marginLeft: 8 }}>{s.error}</span> : null}</td></tr>
              <tr><td>{tip('version', 'CCP4i2 version')}</td><td>{status.appVersion || '-'} (backend {status.backendVersion || '-'})</td></tr>
              <tr><td>{tip('started', 'Started')}</td><td>{s && s.startedAt ? dates.formatDateTime(s.startedAt) : '-'}</td></tr>
              <tr><td>{tip('last_used', 'Last used')}</td><td>{s && s.lastUsed ? dates.formatDateTime(s.lastUsed) : '-'}</td></tr>
            </tbody>
          </table></div>
          <div className="mff-toolbar" style={{ marginTop: 10 }}>
            <HelpTip module={module} tab="ccp4i2" tipKey="start" anchor="settings-tab">
              <button type="button" className="mff-btn mff-btn-primary" disabled={!canWrite || busy || !status.ready || (s && s.state === 'running')} onClick={() => act('/server/start')}>Start</button>
            </HelpTip>
            <HelpTip module={module} tab="ccp4i2" tipKey="stop" anchor="settings-tab">
              <button type="button" className="mff-btn mff-btn-danger" disabled={!canWrite || busy || !s} onClick={() => act('/server/stop')}>Stop</button>
            </HelpTip>
            <HelpTip module={module} tab="ccp4i2" tipKey="log" anchor="problems">
              <button type="button" className="mff-btn" onClick={() => setShowLog(!showLog)}>{showLog ? 'Hide log' : 'Show log'}</button>
            </HelpTip>
          </div>
          {!canWrite && <p className="mff-muted">Read-only access: you can see your server but not start or stop it.</p>}
          {showLog && (
            <div style={{ marginTop: 10 }}>
              <LogViewer text={log} empty="(empty)" label="Your CCP4i2 server log" />
            </div>
          )}
        </>
      )}
    </div>
  );
}

function Check({ ok, children }) {
  return (
    <tr>
      <td><span className={`mff-chip mff-chip-${ok ? 'ok' : 'danger'}`}>{ok ? 'OK' : 'Missing'}</span></td>
      <td>{children}</td>
    </tr>
  );
}

function Facility({ coreApi, canWrite }) {
  const { api, usePageState, useSortedRows, dates } = coreApi;
  const { SortHeader } = coreApi.ui;
  const { HelpIcon, HelpTip, module } = helpComponents(coreApi);
  const tip = (tipKey, text, anchor) => <HelpTip module={module} tab="admin" tipKey={tipKey} anchor={anchor}>{text}</HelpTip>;
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [draft, setDraft, resetDraft] = usePageState(`${manifest.id}.settings.idleDraft`, null, (v) => v === null || typeof v === 'string');
  const [saving, setSaving] = useState(false);

  const load = useCallback(() => api.get(`/${manifest.id}/admin`)
    .then((r) => { setData(r.data); setError(null); })
    .catch((e) => setError((e.response && e.response.data && e.response.data.error) || e.message)), [api]);
  useEffect(() => {
    load();
    const t = setInterval(load, 10000);
    return () => clearInterval(t);
  }, [load]);

  const servers = (data && data.servers) || [];
  const serverTable = useSortedRows(servers, {
    person: (r) => r.label,
    state: (r) => r.state,
    version: { value: (r) => r.version, type: 'text' },
    started: { value: (r) => (r.startedAt ? new Date(r.startedAt) : null), type: 'date' },
    lastUsed: { value: (r) => (r.lastUsed ? new Date(r.lastUsed) : null), type: 'date' }
  }, { rememberAs: `${manifest.id}.settings.servers`, defaultSort: { column: 'person', direction: 'asc' } });
  const keys = (data && data.keys) || [];
  const keyTable = useSortedRows(keys, {
    key: (r) => r.key, meaning: (r) => r.label, set: (r) => (r.set ? 1 : 0)
  }, { rememberAs: `${manifest.id}.settings.keys`, defaultSort: null });

  if (!data && !error) return <div className="mff-loading">Loading...</div>;
  if (!data) return <div className="mff-box mff-error">{error}</div>;

  const save = async () => {
    setSaving(true);
    try {
      await api.put(`/${manifest.id}/admin/settings`, { idleHours: Number(draft) });
      resetDraft();
      load();
    } catch (e) {
      setError((e.response && e.response.data && e.response.data.error) || e.message);
    } finally {
      setSaving(false);
    }
  };
  const stopServer = async (userId) => {
    await api.post(`/${manifest.id}/admin/servers/${userId}/stop`).catch((e) => setError(e.message));
    load();
  };
  const idleValue = draft === null ? String(data.idleHours) : draft;

  return (
    <>
      <div className="mff-box">
        <div className="mff-box-head"><span className="mff-box-title">{tip('setup_checks', 'Facility setup', 'facility-setup')} <HelpIcon module={module} page="admin" anchor="facility-setup" label="Facility setup" /></span></div>
        {error && <div className="mff-error">{error}</div>}
        <div className="mff-table-wrap"><table className="mff-table">
          <tbody>
            <Check ok={!data.app.error}>CCP4i2 app: {data.app.error || `${data.app.version} (needs backend ${data.app.backendVersion})`}</Check>
            <Check ok={data.backendInstalled}>ccp4i2 backend in {data.backendPath || '(MODULE_CCP4I2_BACKEND_DIR not set)'}</Check>
            <Check ok={data.helper.present && data.helper.problems.length === 0}>
              Helper {data.helper.path}{data.helper.problems.length ? `: ${data.helper.problems.join(', ')}` : ''}
            </Check>
            <Check ok={data.etcConfig.present && data.etcConfig.rootOwned && data.etcConfig.allowsVersion}>
              {data.etcConfig.path}
              {!data.etcConfig.present ? `: ${data.etcConfig.error}` : ''}
              {data.etcConfig.present && !data.etcConfig.rootOwned ? ': must be owned by root' : ''}
              {data.etcConfig.present && !data.etcConfig.allowsVersion ? ': does not list this backend version' : ''}
            </Check>
            <Check ok={!data.web.error}>
              Web server: {data.web.running ? `running (${data.web.version})` : data.web.unpacking ? `unpacking ${data.web.unpacking}` : 'not running (starts on first use)'}
              {data.web.error ? ` - ${data.web.error}` : ''}
            </Check>
          </tbody>
        </table></div>
        <p className="mff-muted">The sudo rule is proved only by starting a server.</p>
        {!canWrite && <p className="mff-muted">Read-only access: you can see the facility settings but not change them or stop servers.</p>}
        <div className="mff-toolbar" style={{ marginTop: 12 }}>
          <label className="mff-label" htmlFor="ccp4i2-idle">{tip('idle_hours', 'Stop a server after this many hours without use (0 = never)', 'idle-stop')}: </label>
          <input id="ccp4i2-idle" className="mff-input" type="number" min="0" max="720" value={idleValue} disabled={!canWrite} onChange={(e) => setDraft(e.target.value)}
            style={{ width: 70 }} />
          <button type="button" className="mff-btn mff-btn-primary" disabled={!canWrite || saving || draft === null} onClick={save}>Save</button>
        </div>
      </div>

      <div className="mff-box">
        <div className="mff-box-head"><span className="mff-box-title">{tip('env_keys', "Settings in core's App_backend/.env", 'env-settings')} <HelpIcon module={module} page="admin" anchor="env-settings" label="Settings in core's .env" /></span></div>
        <div className="mff-table-wrap"><table className="mff-table">
          <thead>
            <tr>
              <SortHeader table={keyTable} column="key">Key</SortHeader>
              <SortHeader table={keyTable} column="meaning">Meaning</SortHeader>
              <SortHeader table={keyTable} column="set">Set</SortHeader>
            </tr>
          </thead>
          <tbody>
            {keyTable.rows.map((k) => (
              <tr key={k.key}>
                <td className="mff-mono">{k.key}</td>
                <td>{k.label}</td>
                <td><span className={`mff-chip mff-chip-${k.set ? 'ok' : 'warn'}`}>{k.set ? 'set' : 'not set'}</span></td>
              </tr>
            ))}
          </tbody>
        </table></div>
      </div>

      <div className="mff-box">
        <div className="mff-box-head"><span className="mff-box-title">Running servers <HelpIcon module={module} page="admin" anchor="running-servers" label="Running servers" /></span></div>
        {servers.length === 0 ? <div className="mff-muted">None.</div> : (
          <div className="mff-table-wrap"><table className="mff-table">
            <thead>
              <tr>
                <SortHeader table={serverTable} column="person" label="Person">{tip('servers_person', 'Person', 'running-servers')}</SortHeader>
                <SortHeader table={serverTable} column="state" label="State">{tip('servers_state', 'State', 'running-servers')}</SortHeader>
                <SortHeader table={serverTable} column="version" label="Version">{tip('servers_version', 'Version', 'running-servers')}</SortHeader>
                <SortHeader table={serverTable} column="started" label="Started">{tip('servers_started', 'Started', 'running-servers')}</SortHeader>
                <SortHeader table={serverTable} column="lastUsed" label="Last used">{tip('servers_last_used', 'Last used', 'running-servers')}</SortHeader>
                <th>Actions</th>
              </tr>
            </thead>
            <tbody>
              {serverTable.rows.map((r) => (
                <tr key={r.userId}>
                  <td>{r.label}</td>
                  <td><ServerChip server={r} /></td>
                  <td>{r.version || '-'}</td>
                  <td>{r.startedAt ? dates.formatDateTime(r.startedAt) : '-'}</td>
                  <td>{r.lastUsed ? dates.formatDateTime(r.lastUsed) : '-'}</td>
                  <td>
                    <HelpTip module={module} tab="admin" tipKey="servers_stop" anchor="running-servers">
                      <button type="button" className="mff-btn mff-btn-small mff-btn-danger" disabled={!canWrite} onClick={() => stopServer(r.userId)}>Stop</button>
                    </HelpTip>
                  </td>
                </tr>
              ))}
            </tbody>
          </table></div>
        )}
      </div>
    </>
  );
}

export default function SettingsTab({ coreApi, canRun, isAdmin, runWrite = true, adminWrite = true }) {
  return (
    <div style={{ padding: 8, overflow: 'auto' }}>
      {canRun && <MyServer coreApi={coreApi} canWrite={runWrite} />}
      {isAdmin && <Facility coreApi={coreApi} canWrite={adminWrite} />}
      {!canRun && !isAdmin && <div className="mff-muted">You have no page of this module.</div>}
    </div>
  );
}
