// Shared inline styles, from core's UI guide (colours only through core's CSS
// variables, so dark mode works).
export const subBar = {
  display: 'flex', alignItems: 'stretch', height: 30, minHeight: 30, background: 'var(--surface-alt)',
  borderBottom: '1px solid var(--line)', fontSize: 13
};
export function subTab(active) {
  return {
    padding: '0 14px', display: 'flex', alignItems: 'center', cursor: 'pointer', border: 'none',
    background: active ? 'var(--surface)' : 'transparent', color: active ? 'var(--brand)' : 'var(--ink)',
    fontWeight: active ? 600 : 'normal', borderBottom: active ? '2px solid var(--brand)' : '2px solid transparent',
    fontSize: 13
  };
}
export const button = {
  padding: '4px 10px', fontSize: 12, borderRadius: 4, border: '1px solid var(--line)',
  background: 'transparent', color: 'var(--ink)', cursor: 'pointer', marginLeft: 6
};
export const primaryButton = { ...button, background: 'var(--brand)', color: 'var(--on-chrome)', border: '1px solid var(--brand)' };
export const dangerButton = { ...button, color: 'var(--danger)', borderColor: 'var(--danger)' };
export const panel = { padding: 20, border: '1px solid var(--line)', borderRadius: 4, background: 'var(--surface)', marginBottom: 12 };
export const muted = { color: 'var(--ink-muted)', fontSize: 14 };
export const errorText = { color: 'var(--danger)', fontSize: 13 };
export const empty = {
  padding: 20, color: 'var(--ink-muted)', fontStyle: 'italic', border: '1px solid var(--line)', borderRadius: 4, margin: 8
};
export const loading = { textAlign: 'center', padding: 20, color: 'var(--ink-muted)' };
export const table = { width: '100%', borderCollapse: 'collapse', fontSize: 13, color: 'var(--ink)' };
export const th = { textAlign: 'left', padding: 12, background: 'var(--surface-alt)', borderBottom: '1px solid var(--line)' };
export const td = { padding: 12, borderBottom: '1px solid var(--line)', verticalAlign: 'top' };
export function chip(kind) {
  const bg = { ok: 'var(--status-ok)', warn: 'var(--status-warn)', danger: 'var(--status-danger)', info: 'var(--info)' }[kind] || 'var(--info)';
  return { display: 'inline-block', padding: '1px 6px', borderRadius: 3, fontSize: 11, background: bg, color: 'var(--on-chrome)' };
}
export const notice = {
  padding: '4px 10px', fontSize: 12, background: 'var(--surface-alt)', borderBottom: '1px solid var(--line)', color: 'var(--ink)'
};
