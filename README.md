# MFF-Module-template

Reusable starting point for an [MFF-core](../mff-core) feature module (chemicals inventory, SLURM monitoring, imaging, booking systems, etc.). Clone or copy this repo per new module, then rename it — see `docs/MFF-Module-template_module-manifest.md`.

## Why this exists

MFF-core's own architecture reserves `src/core/<moduleName>/` for modules, but gives no reusable starting point. This template provides one:

- A documented, versioned contract (`coreApi`, see `docs/MFF-Core_module-core-api.md`) — the *only* way a module talks to core, so this repo never imports from an mff-core checkout.
- Installing means `git clone`-ing this repo directly to `App_frontend/src/core/<id>/` inside a real mff-core checkout (see `docs/MFF-Core_module-database-provisioning.md`) — a real checkout, `git pull`ed in place to update, never a copy or symlink of one. That's mff-core's own decision (its Modules admin page, or a plain `git clone`), not something this repo needs any tooling for.

## Quick start

```bash
nvm use
npm install
npm run lint
```

There is no local dev harness and no `npm run dev`: to run and test the module, `git clone` it into a real mff-core checkout's `App_frontend/src/core/<id>/` (see `docs/MFF-Core_module-database-provisioning.md`).

## Structure

```
module.manifest.json    # id, label, version, tablePrefix, mountPath - single source of truth
backend/                 # this module's real Express router + own DB tables
frontend/                 # this module's real React components
docs/                       # symlink to mff-core's own docs/ (a shared space core and every
                            # module link to) - this repo's own docs live there too, prefixed
                            # MFF-Module-template_*.md: module-manifest.md, install.md,
                            # dev-setup.md. coreApi/manifest-schema/UI-guide are core's own
                            # MFF-Core_*.md files in that same shared folder, not duplicated here.
```

## Database and configuration

A module has no `.env` of its own and never reads one. Core holds its settings and database credentials; the module gets them from `coreApi.getModuleConfig()` (`DB_HOST`, `DB_USER`, `DB_PASSWORD`, `DB_NAME`, prefix already stripped). `backend/index.js` builds the pool inside `register(coreApi)` with `createPool()` from `backend/config/database.js`. If a key is missing, one log line names it and database routes answer with that reason. A changed value needs a backend restart.

## Page state persistence

Every page, tab and sub-tab must keep its state when the user leaves and comes back, or reloads: selected tab, selected year/project/item, filters, search, sort, open/collapsed sections, and unsaved drafts. Use `coreApi.usePageState(key, defaultValue, validate?)` (returns `[value, setValue, reset]`; per user, survives reload and logout) with keys named `<moduleId>.<page>.<what>`; see "`usePageState`" in `docs/MFF-Core_module-core-api.md`. The template shows both patterns: `frontend/components/Dashboard.js` remembers the selected tab, and `frontend/components/PageAccessTab.js` keeps its unsaved edits as a draft and calls `reset()` after saving. Test leave, return and reload before calling a page finished.

## Sortable tables

Every table, in every module, gets two sort buttons per data column (ascending and descending), natural order, and a sort choice saved per user. Use core's shared helpers, never your own: `coreApi.useSortedRows(rows, columns, { rememberAs: '<moduleId>.<page>.<table>', defaultSort })` and `<coreApi.ui.SortHeader table={table} column="name">`, then render `table.rows`. Give columns raw values (not formatted cell text), and call the hook before any early return. See "Sortable tables" in `docs/MFF-Core_module-core-api.md`; `frontend/components/PageAccessTab.js` is the template's example. Needs core v0.1.223 or later.

## Dates

Every date shown anywhere is **day month year**: `dd/MM/yyyy`, with time `dd/MM/yyyy HH:mm`, or `dd MMM yyyy`. This covers tables, forms, date pickers, tooltips, exports, e-mails and messages. Never year-first, never month-first, and never the browser or locale default. ISO is for storage and APIs only: never put a raw database or API date on screen.

Use core's shared date formatter and date boxes (core v0.1.247 or later), never your own. On an older core, check that `coreApi.dates` and `coreApi.ui.DateInput` exist. `frontend/components/OverviewTab.js` is the template's example.

- **Showing a date** (web app and backend have the same `coreApi.dates`): `formatDate(value, empty = '')` gives `30/11/2026`; `formatDateTime` gives `30/11/2026 14:05` (a date-only value stays a date); `formatDateShort` gives `30 Nov 2026`; there is also `formatDateTimeShort`, and `MONTHS_SHORT`. This includes exports, e-mails, tooltips and messages.
- **What they read:** a `Date`, milliseconds, ISO text or day-first text; anything else comes out empty. ISO text with `Z` or an offset is shown in local time (on the server, the server's time zone). ISO text without a zone is shown as written, so add the `Z` to a UTC time stored without one.
- **Storage and APIs:** use `toIsoDate` / `toIsoDateTime` (local time) instead of `toISOString()`. `parseDisplayDate` / `parseDisplayDateTime(text)` turn typed text into ISO, or `null`.
- **Picking a date:** `coreApi.ui.DateInput` and `coreApi.ui.DateTimeInput` replace the native `date` and `datetime-local` inputs. `value` has the same form as theirs (`2026-11-30`, `2026-11-30T14:05`) but is shown and typed day first. `onChange(value, { text, problem })` gets the value, not an event. `value` is `''` while the box is empty, half typed, wrong or outside `min`/`max`. `onChange` runs when the value changes, and on every text change while the value is `''`. If a date may be empty, don't save `''` while `text.trim()` is not `''`; this needs core v0.1.248 or later (in v0.1.247, `onChange` did not run again while the value stayed `''`, so a page could not tell an emptied box from a wrong date). From core v0.1.250, `coreApi.ui.dateInputReportsText === true` marks boxes that report every text change while empty. There is no `label` prop: use `<label htmlFor={id}>` or `aria-label`.
- **Tables:** keep giving `useSortedRows` raw values, not formatted text.

`npm run lint` rejects `toLocaleDateString()`, `toLocaleTimeString()`, `toDateString()`, `toTimeString()`, `toUTCString()`, `new Date(...).toLocaleString()`, `Intl.DateTimeFormat` and the native `date`, `datetime-local`, `month` and `week` inputs (they follow the browser's locale). Lint cannot see everything: a raw value such as `{row.created_at}`, an ISO string on screen, `toLocaleString()` on a date held in a variable, and backend text such as e-mails and exports still need checking by hand.

## Automatic reload after an update

From core v0.1.266, open MFF pages reload themselves after a core or module update. A reload keeps only page state, so your module must hold it off while it would lose anything else:

- chosen files not yet sent;
- uploads or saves sent with the module's own `fetch` or `XMLHttpRequest`;
- a live session, terminal or remote desktop;
- an embedded application with unsaved work;
- forms that are not in page state.

Core already waits for changes and blob downloads sent through its API client, and for 30 seconds after typing. The template needs no hold: it saves through `coreApi.api` and keeps its unsaved draft in `usePageState`.

Older cores lack the helpers, so test first (`typeof coreApi.holdReload === 'function'`). `coreApi.useHoldReload(active, reason)` is the hook and `coreApi.holdReload(reason)` returns `release()`; `reason` is shown to the person. `coreApi.onBeforeReload(async () => {})` runs before a reload and returns `unsubscribe`. See "Automatic reload after an update" in `docs/MFF-Core_module-core-api.md`.

## Renaming this into a real module

See `docs/MFF-Module-template_module-manifest.md`.

## Installing into a real mff-core checkout

How installing/updating actually works is core's own mechanism — see `docs/MFF-Core_module-database-provisioning.md`. `docs/MFF-Module-template_install.md` only covers why this repo has no install script of its own.
