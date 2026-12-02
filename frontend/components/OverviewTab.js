// Example component - delete/replace once this module has its own real UI.
// This is now the "Overview" tab inside Dashboard.js - the module's actual
// content, as opposed to Dashboard.js itself (the tab shell) or
// PageAccessTab.js (access-control admin UI). Only ever touches core through
// the coreApi prop passed down from frontend/index.js's register() call -
// never a direct import of anything under mff-core's own src/core/ tree. See
// docs/MFF-Core_module-core-api.md for the contract.
import React, { useEffect, useState } from 'react';
import styles from '../styles/OverviewTab.module.css';

function OverviewTab({ coreApi }) {
  const { api, dates } = coreApi;
  const [things, setThings] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    api.get('/example/things')
      .then(res => setThings(res.data))
      .catch(err => setError(err.message))
      .finally(() => setLoading(false));
  }, [api]);

  if (loading) return <div className={styles.loading}>Loading...</div>;
  if (error) return <div className={styles.error}>{error}</div>;

  return (
    <div className={styles.container}>
      <h3>Example Module</h3>
      {things.length === 0 ? (
        <p className={styles.empty}>No things yet.</p>
      ) : (
        <ul>
          {things.map(t => {
            // Every date on screen goes through core's formatter (day month
            // year) - never the raw API value. coreApi.dates needs core
            // v0.1.247 or later; an older core shows no date at all.
            const added = dates ? dates.formatDate(t.created_at) : '';
            return <li key={t.id}>{t.name}{added && ` (added ${added})`}</li>;
          })}
        </ul>
      )}
    </div>
  );
}

export default OverviewTab;
