// CCP4i2 itself for the chosen MFF project, in a frame on MFF's own address.
// The module starts the user's own CCP4i2 server when needed, opens (or
// makes) the user's CCP4i2 project for this MFF project, and signs the frame
// in with a one-use ticket. Where the user was inside CCP4i2 is page state,
// per MFF project.
import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import manifest from '../../module.manifest.json';
import { button, empty, errorText, loading, notice } from './styles';
import helpComponents from './help';

const MAX_PATHS = 50;
const validPaths = (v) => v && typeof v === 'object' && !Array.isArray(v);

export default function AppView({ coreApi, selection, setActions, canWrite = true }) {
  const { api, usePageState } = coreApi;
  const { HelpTip, module } = helpComponents(coreApi);
  const [paths, setPaths] = usePageState(`${manifest.id}.main.paths`, {}, validPaths);
  const [state, setState] = useState({ phase: 'idle' });
  const [isolated, setIsolated] = useState(true);
  const frameRef = useRef(null);
  const boxRef = useRef(null);
  const [height, setHeight] = useState(400);
  const projectId = selection && selection.ready ? selection.projectId : null;
  const pathsRef = useRef(paths);
  pathsRef.current = paths;
  const currentPathRef = useRef(null);

  // Fill the rest of the window, whatever bars core shows above.
  useLayoutEffect(() => {
    const fit = () => {
      if (!boxRef.current) return;
      const top = boxRef.current.getBoundingClientRect().top;
      setHeight(Math.max(200, window.innerHeight - top));
    };
    fit();
    window.addEventListener('resize', fit);
    const t = setInterval(fit, 1000);
    return () => {
      window.removeEventListener('resize', fit);
      clearInterval(t);
    };
  });

  const open = useCallback(async (pid, cancelled) => {
    setState({ phase: 'starting' });
    const started = Date.now();
    for (;;) {
      if (cancelled()) return;
      let res;
      try {
        res = await api.post(`/${manifest.id}/open`, { projectId: pid });
      } catch (err) {
        const data = err.response && err.response.data;
        if (!cancelled()) setState({ phase: 'error', error: (data && data.error) || err.message });
        return;
      }
      if (cancelled()) return;
      if (res.status === 202) {
        const elapsed = Math.round((Date.now() - started) / 1000);
        setState({ phase: 'starting', elapsed, web: res.data && res.data.web });
        if (elapsed > 300) {
          setState({ phase: 'error', error: 'CCP4i2 did not start within 5 minutes. See Settings for its log.' });
          return;
        }
        await new Promise((r) => setTimeout(r, 2000));
        continue;
      }
      const d = res.data;
      const remembered = pathsRef.current[String(pid)];
      const path = typeof remembered === 'string' && remembered.startsWith('/ccp4i2/') ? remembered : d.path;
      setState({
        phase: 'ready',
        prefix: d.prefix,
        src: `${d.prefix}${path}${path.includes('?') ? '&' : '?'}mff_ticket=${encodeURIComponent(d.ticket)}`,
        project: d.project,
        notice: d.notice
      });
      return;
    }
  }, [api]);

  useEffect(() => {
    if (!projectId || !canWrite) {
      setState({ phase: 'idle' });
      return undefined;
    }
    let stop = false;
    currentPathRef.current = null;
    setIsolated(true);
    open(projectId, () => stop);
    return () => {
      stop = true;
    };
  }, [projectId, open, canWrite]);

  // Where the user is inside CCP4i2, and whether the frame is cross-origin
  // isolated, as the frame's bridge script reports them (the module adds it
  // to every page of the app). With Document-Isolation-Policy the frame is in
  // its own agent cluster, so this page cannot read the frame itself.
  useEffect(() => {
    if (state.phase !== 'ready' || !projectId) return undefined;
    const onMessage = (event) => {
      const frame = frameRef.current;
      if (!frame || event.source !== frame.contentWindow || event.origin !== window.location.origin) return;
      const d = event.data;
      if (!d || d.type !== 'mff-ccp4i2-location' || typeof d.path !== 'string') return;
      setIsolated(!!d.isolated);
      if (!d.path.startsWith(`${state.prefix}/ccp4i2/`)) return;
      const rel = d.path.slice(state.prefix.length);
      currentPathRef.current = rel;
      if (pathsRef.current[String(projectId)] !== rel) {
        setPaths((prev) => {
          const next = { ...(prev || {}) };
          delete next[String(projectId)];
          next[String(projectId)] = rel;
          const keys = Object.keys(next);
          while (keys.length > MAX_PATHS) delete next[keys.shift()];
          return next;
        });
      }
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, [state.phase, state.prefix, projectId, setPaths]);

  const openOwnTab = useCallback(async () => {
    const win = window.open('about:blank', '_blank');
    try {
      const res = await api.post(`/${manifest.id}/ticket`);
      const rel = currentPathRef.current || pathsRef.current[String(projectId)] || '/ccp4i2/';
      const url = `${res.data.prefix}${rel}${rel.includes('?') ? '&' : '?'}mff_ticket=${encodeURIComponent(res.data.ticket)}`;
      if (win) win.location.href = url;
      else window.location.href = url;
    } catch (err) {
      if (win) win.close();
    }
  }, [api, projectId]);

  useEffect(() => {
    if (state.phase === 'ready') {
      setActions(
        <span style={{ display: 'inline-flex', alignItems: 'center' }}>
          <button type="button" style={{ ...button, margin: '3px 6px', padding: '2px 10px' }} onClick={openOwnTab}
            title="Open CCP4i2 in its own browser tab">
            Open in its own tab
          </button>
          <HelpTip module={module} tab="ccp4i2" tipKey="open_own_tab" anchor="open-in-own-tab" />
        </span>
      );
    } else {
      setActions(null);
    }
    return () => setActions(null);
  }, [state.phase, openOwnTab, setActions, HelpTip, module]);

  if (!selection || !selection.ready) return null;
  if (!canWrite) {
    return (
      <div style={empty}>
        You have read-only access to CCP4i2, so you cannot open it: opening CCP4i2 starts your own server and can change your
        CCP4i2 projects. You can still see your server in Settings. Ask facility staff if you need to use CCP4i2.{' '}
        <HelpTip module={module} tab="ccp4i2" tipKey="read_only_access" anchor="read-only-access" />
      </div>
    );
  }
  if (!projectId) return <div style={empty}>Choose a project in the project picker above.</div>;

  return (
    <div ref={boxRef} style={{ display: 'flex', flexDirection: 'column', height }}>
      {state.phase === 'starting' && (
        <div style={loading}>
          Starting your CCP4i2{state.elapsed ? ` (${state.elapsed} s)` : ''}... The first start sets up your CCP4i2 database and can take a minute.{' '}
          <HelpTip module={module} tab="ccp4i2" tipKey="starting" anchor="ccp4i2-tab" />
        </div>
      )}
      {state.phase === 'error' && (
        <div style={{ padding: 20 }}>
          <div style={errorText}>{state.error}</div>
          <button type="button" style={{ ...button, marginLeft: 0, marginTop: 10 }} onClick={() => open(projectId, () => false)}>Try again</button>
        </div>
      )}
      {state.phase === 'ready' && (
        <>
          {state.notice && (
            <div style={notice}>
              {state.notice}{' '}
              <HelpTip module={module} tab="ccp4i2" tipKey="read_only_notice" anchor="read-only-projects" />
            </div>
          )}
          {!isolated && (
            <div style={notice}>
              The 3D viewer (Moorhen) inside CCP4i2 needs CCP4i2 in its own tab in this browser.{' '}
              <button type="button" style={button} onClick={openOwnTab}>Open in its own tab</button>{' '}
              <HelpTip module={module} tab="ccp4i2" tipKey="moorhen_notice" anchor="moorhen" />
            </div>
          )}
          <iframe
            key={state.src}
            ref={frameRef}
            src={state.src}
            title="CCP4i2"
            allow="cross-origin-isolated; clipboard-read; clipboard-write; fullscreen"
            style={{ flex: 1, width: '100%', border: 0, display: 'block', background: 'var(--surface)' }}
          />
        </>
      )}
    </div>
  );
}
