// The module's page: core's project picker (in the Dashboard's tab row), a
// thin row with the two sub-tabs, and below it either CCP4i2 itself (for the
// chosen MFF project) or the Settings tab. The sub-tab is page state.
import React, { useState } from 'react';
import manifest from '../../module.manifest.json';
import AppView from './AppView';
import SettingsTab from './SettingsTab';
import helpComponents from './help';
import { subBar, subTab, loading } from './styles';

const TABS = ['app', 'settings'];

export default function Dashboard({ coreApi }) {
  const { usePageState } = coreApi;
  const { ProjectTabs } = coreApi.ui;
  const { HelpIcon, module } = helpComponents(coreApi);
  const access = coreApi.useModuleAccess ? coreApi.useModuleAccess(manifest.id) : { loading: false, pages: null };
  const [tab, setTab] = usePageState(`${manifest.id}.main.tab`, 'app', TABS);
  // Buttons the CCP4i2 view puts at the right of the sub-tab row.
  const [actions, setActions] = useState(null);

  if (access.loading) return <div style={loading}>Loading...</div>;
  const pages = access.pages;
  const canRun = pages === null || pages.includes('run');
  const isAdmin = pages === null || pages.includes('admin');
  const current = !canRun ? 'settings' : tab;

  return (
    <ProjectTabs rememberAs={`${manifest.id}.main`} moduleId={manifest.id}>
      {(selection) => (
        <div style={{ display: 'flex', flexDirection: 'column', minHeight: 0 }}>
          <div style={subBar} role="tablist">
            {canRun && (
              <button type="button" role="tab" aria-selected={current === 'app'} style={subTab(current === 'app')} onClick={() => setTab('app')}>
                CCP4i2
              </button>
            )}
            <button type="button" role="tab" aria-selected={current === 'settings'} style={subTab(current === 'settings')} onClick={() => setTab('settings')}>
              Settings
            </button>
            <span style={{ display: 'inline-flex', alignItems: 'center', marginLeft: 6 }}>
              <HelpIcon module={module} page="ccp4i2" anchor={current === 'app' ? 'ccp4i2-tab' : 'settings-tab'}
                label={current === 'app' ? 'CCP4i2' : 'Settings'} />
            </span>
            <div style={{ flex: 1 }} />
            {current === 'app' && actions}
          </div>
          {current === 'app'
            ? <AppView coreApi={coreApi} selection={selection} setActions={setActions} />
            : <SettingsTab coreApi={coreApi} canRun={canRun} isAdmin={isAdmin} />}
        </div>
      )}
    </ProjectTabs>
  );
}
