// Settings: the user's own CCP4i2 server (state, start, stop, log) and, for
// administrators (page `admin`), the facility setup and everyone's servers.
import React, { useCallback, useEffect, useState } from 'react';
import manifest from '../../module.manifest.json';
import { button, chip, dangerButton, errorText, loading, muted, panel, primaryButton, table, td, th } from './styles';
import helpComponents from './help';

const title = { fontWeight: 600, fontSize: 14, marginBottom: 8, display: 'flex', alignItems: 'center', gap: 6 };

const STATE_CHIP = { running: 'ok', starting: 'warn', error: 'danger' };

function ServerChip({ server }) {
  const state = server ? server.state : 'stopped';
  return <span style={chip(STATE_CHIP[state] || 'info')}>{state}</span>;
}

function MyServer({ coreApi, canWrite }) {
  const { api, usePageState, dates } = coreApi;
  const { HelpIcon, HelpTip, module } = helpComponents(coreApi);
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
      if (e.response && e.response.status === 409 && d && d.activeJobs) {
        // eslint-disable-next-line no-alert
        if (window.confirm(`${d.activeJobs} CCP4i2 job(s) are still running or queued. Stopping your server does not stop them, but you will not see their progress until it runs again. Stop it?`)) {
          await api.post(`/${manifest.id}${path}`, { force: true }).catch((e2) => setError(e2.message));
        }
      } else {
        setError((d && d.error) || e.message);
      }
    } finally {
      setBusy(false);
      load();
    }
  };

  if (!status && !error) return <div style={loading}>Loading...</div>;
  const s = status && status.server;
  return (
    <div style={panel}>
      <div style={title}>Your CCP4i2 <HelpIcon module={module} page="ccp4i2" anchor="settings-tab" label="Your CCP4i2" /></div>
      {error && <div style={errorText}>{error}</div>}
      {status && (
        <>
          {!status.ready && <div style={errorText}>{status.error}</div>}
          <p style={muted}>
            CCP4i2 runs as your own server account (the one named like your MFF username), so it reads and writes
            exactly what that account may. Your CCP4i2 projects and database are in your home folder (~/.ccp4i2x).
            It stops by itself after {status.idleHours ? `${status.idleHours} h` : 'never'} without use, unless a job is running.
          </p>
          <table style={table}>
            <tbody>
              <tr><td style={td}>{tip('server_state', 'State')}</td><td style={td}><ServerChip server={s} />{s && s.error ? <span style={{ ...errorText, marginLeft: 8 }}>{s.error}</span> : null}</td></tr>
              <tr><td style={td}>{tip('version', 'CCP4i2 version')}</td><td style={td}>{status.appVersion || '-'} (backend {status.backendVersion || '-'})</td></tr>
              <tr><td style={td}>{tip('started', 'Started')}</td><td style={td}>{s && s.startedAt ? dates.formatDateTime(s.startedAt) : '-'}</td></tr>
              <tr><td style={td}>{tip('last_used', 'Last used')}</td><td style={td}>{s && s.lastUsed ? dates.formatDateTime(s.lastUsed) : '-'}</td></tr>
            </tbody>
          </table>
          <div style={{ marginTop: 10 }}>
            <HelpTip module={module} tab="ccp4i2" tipKey="start" anchor="settings-tab">
              <button type="button" style={{ ...primaryButton, marginLeft: 0 }} disabled={!canWrite || busy || !status.ready || (s && s.state === 'running')} onClick={() => act('/server/start')}>Start</button>
            </HelpTip>
            <HelpTip module={module} tab="ccp4i2" tipKey="stop" anchor="settings-tab">
              <button type="button" style={dangerButton} disabled={!canWrite || busy || !s} onClick={() => act('/server/stop')}>Stop</button>
            </HelpTip>
            <HelpTip module={module} tab="ccp4i2" tipKey="log" anchor="problems">
              <button type="button" style={button} onClick={() => setShowLog(!showLog)}>{showLog ? 'Hide log' : 'Show log'}</button>
            </HelpTip>
          </div>
          {!canWrite && <p style={muted}>Read-only access: you can see your server but not start or stop it.</p>}
          {showLog && (
            <pre style={{ marginTop: 10, maxHeight: 300, overflow: 'auto', fontSize: 11, background: 'var(--surface-alt)', padding: 8, borderRadius: 4, whiteSpace: 'pre-wrap' }}>
              {log || '(empty)'}
            </pre>
          )}
        </>
      )}
    </div>
  );
}

function Check({ ok, children }) {
  return (
    <tr>
      <td style={td}><span style={chip(ok ? 'ok' : 'danger')}>{ok ? 'OK' : 'Missing'}</span></td>
      <td style={td}>{children}</td>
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

  if (!data && !error) return <div style={loading}>Loading...</div>;
  if (!data) return <div style={{ ...panel, ...errorText }}>{error}</div>;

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
      <div style={panel}>
        <div style={title}>{tip('setup_checks', 'Facility setup', 'facility-setup')} <HelpIcon module={module} page="admin" anchor="facility-setup" label="Facility setup" /></div>
        {error && <div style={errorText}>{error}</div>}
        <table style={table}>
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
        </table>
        <p style={muted}>The sudo rule is proved only by starting a server.</p>
        {!canWrite && <p style={muted}>Read-only access: you can see the facility settings but not change them or stop servers.</p>}
        <div style={{ marginTop: 12 }}>
          <label htmlFor="ccp4i2-idle" style={{ fontSize: 13 }}>{tip('idle_hours', 'Stop a server after this many hours without use (0 = never)', 'idle-stop')}: </label>
          <input id="ccp4i2-idle" type="number" min="0" max="720" value={idleValue} disabled={!canWrite} onChange={(e) => setDraft(e.target.value)}
            style={{ width: 70, padding: '3px 6px', fontSize: 13, border: '1px solid var(--line)', borderRadius: 4, background: 'var(--surface)', color: 'var(--ink)' }} />
          <button type="button" style={primaryButton} disabled={!canWrite || saving || draft === null} onClick={save}>Save</button>
        </div>
      </div>

      <div style={panel}>
        <div style={title}>{tip('env_keys', "Settings in core's App_backend/.env", 'env-settings')} <HelpIcon module={module} page="admin" anchor="env-settings" label="Settings in core's .env" /></div>
        <table style={table}>
          <thead>
            <tr>
              <SortHeader table={keyTable} column="key" style={th}>Key</SortHeader>
              <SortHeader table={keyTable} column="meaning" style={th}>Meaning</SortHeader>
              <SortHeader table={keyTable} column="set" style={th}>Set</SortHeader>
            </tr>
          </thead>
          <tbody>
            {keyTable.rows.map((k) => (
              <tr key={k.key}>
                <td style={{ ...td, fontFamily: 'monospace' }}>{k.key}</td>
                <td style={td}>{k.label}</td>
                <td style={td}><span style={chip(k.set ? 'ok' : 'warn')}>{k.set ? 'set' : 'not set'}</span></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <div style={panel}>
        <div style={title}>Running servers <HelpIcon module={module} page="admin" anchor="running-servers" label="Running servers" /></div>
        {servers.length === 0 ? <div style={muted}>None.</div> : (
          <table style={table}>
            <thead>
              <tr>
                <SortHeader table={serverTable} column="person" label="Person" style={th}>{tip('servers_person', 'Person', 'running-servers')}</SortHeader>
                <SortHeader table={serverTable} column="state" label="State" style={th}>{tip('servers_state', 'State', 'running-servers')}</SortHeader>
                <SortHeader table={serverTable} column="version" label="Version" style={th}>{tip('servers_version', 'Version', 'running-servers')}</SortHeader>
                <SortHeader table={serverTable} column="started" label="Started" style={th}>{tip('servers_started', 'Started', 'running-servers')}</SortHeader>
                <SortHeader table={serverTable} column="lastUsed" label="Last used" style={th}>{tip('servers_last_used', 'Last used', 'running-servers')}</SortHeader>
                <th style={th}>Actions</th>
              </tr>
            </thead>
            <tbody>
              {serverTable.rows.map((r) => (
                <tr key={r.userId}>
                  <td style={td}>{r.label}</td>
                  <td style={td}><ServerChip server={r} /></td>
                  <td style={td}>{r.version || '-'}</td>
                  <td style={td}>{r.startedAt ? dates.formatDateTime(r.startedAt) : '-'}</td>
                  <td style={td}>{r.lastUsed ? dates.formatDateTime(r.lastUsed) : '-'}</td>
                  <td style={td}>
                    <HelpTip module={module} tab="admin" tipKey="servers_stop" anchor="running-servers">
                      <button type="button" style={{ ...dangerButton, marginLeft: 0 }} disabled={!canWrite} onClick={() => stopServer(r.userId)}>Stop</button>
                    </HelpTip>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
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
      {!canRun && !isAdmin && <div style={muted}>You have no page of this module.</div>}
    </div>
  );
}
