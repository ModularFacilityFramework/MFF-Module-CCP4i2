// Module entry point. mff-core's auto-loader calls register(coreApi) once at
// app startup (docs/MFF-Core_module-core-api.md). This file is the ONLY place
// this module's frontend talks to core.
//
// One Dashboard tab (with a left-menu shortcut), shown like Moorhen: a viewer
// page (no padding) that can go into Focus mode, the project picker in core's
// tab row, and CCP4i2 itself below it.
import Dashboard from './components/Dashboard';
import manifest from '../module.manifest.json';

export function register(coreApi) {
  coreApi.registerDashboardTab(manifest.id, {
    key: manifest.id,
    label: manifest.label,
    component: () => <Dashboard coreApi={coreApi} />,
    sidebarEntry: true,
    icon: 'i2',
    viewer: true,
    focus: true
  });
}
