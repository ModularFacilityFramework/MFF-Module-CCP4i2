# MFF-Module-CCP4i2 (`ccp4i2`)

[CCP4i2](https://github.com/ccp4/ccp4i2) React (the new CCP4i2 web interface: Next.js front end, Django/uvicorn back end) inside MFF, **per user**, in a project tab.

CCP4i2 React is not a multi-user server yet, so each person gets their own CCP4i2: their own Django server, running as their own Unix account (the account named exactly like their MFF username), with their own database and project folders (`~/.ccp4i2x/`).

## How it works

```
browser ── MFF's own address ── <apiBasePath>/ccp4i2/app/...  (identified route, cookie)
                                   │
              /api/proxy/ccp4i2/*  │  everything else (pages, scripts, icons, Moorhen assets)
                     ▼             ▼
   the user's own Django      one shared Next.js server
   127.0.0.1:<port>, token    127.0.0.1:<port>, run by the module
   (runs as the user, via     from an unpacked copy of app.asar
    sudo + the helper)
```

- **Per-user server.** `helper/ccp4i2-launch` is installed by root and run only as `sudo -n -u <username> -- /usr/local/libexec/mff-ccp4i2/ccp4i2-launch`, with no arguments and one JSON line on stdin (`start`, `stop`, `status`, `log`). It runs `ccp4-python` from the CCP4 folder and the ccp4i2 backend folder named in the root-owned `/etc/mff-ccp4i2/config.json`, on 127.0.0.1 only, with a random token (CCP4i2's own `LocalSessionAuthMiddleware`). It refuses root, system accounts, `nobody` and administrator groups. Jobs run in their own sessions, so stopping a server does not stop them.
- **Shared web server.** `backend/nextHost.js` runs CCP4i2's Next.js build under plain Node, from the app's `app.asar` unpacked by the module (`backend/lib/asarExtract.js`). No user data passes through it.
- **Proxy** (`backend/lib/proxy.js`). API calls go to the user's own Django with its token; everything else to the Next.js server. Only the headers the app needs are passed on; MFF's cookies and token never are. The shared web server answers only requests from the module (a per-start key). Files from the user's folders are sent with `Content-Security-Policy: sandbox`.
- **Base path** (`backend/lib/rewrite.js`). The app is built for the root of a site; the module rewrites its root paths (`"/_next/`, `"/api/`, `"/ccp4i2`, ...) in HTML, JS, CSS and RSC responses so it works under `/ccp4i2/app`. **Check it again for every new CCP4i2 version.** An upstream `basePath` option would remove this.
- **Sign-in.** The MFF page asks for a one-use ticket (60 s); the frame opens with it, the module sets an HttpOnly, SameSite=Strict cookie limited to `/ccp4i2/app/` and redirects to the address without the ticket. Sign-out ends it.
- **Moorhen inside CCP4i2** needs cross-origin isolation: the app's pages are sent with `Document-Isolation-Policy`, which Chrome and Edge apply inside the MFF page. Other browsers run CCP4i2 without the 3D viewer.
- **Inside the MFF page only.** Nothing opens a new tab or window: what CCP4i2 would open in one (its project, job and import pages, `target="_blank"` links) opens in the same frame. A page on another site (CCP4 documentation, task help, papers) is shown in the MFF page in place of CCP4i2 when the site allows framing (checked on the server from its `X-Frame-Options` and `frame-ancestors`; only public https addresses are fetched), else its address is shown with a Copy button. Files from job folders may not open popups.
- **Projects.** The page is a project page (core's project picker). For each MFF project the module makes one CCP4i2 project per user (`P-0107_Title`), remembers it in `ccp4i2_projects` and lists it in the MFF project as a Science item. Read-only, archived or template projects get no new CCP4i2 project.

## Setup (administrators)

1. **Backend**, once per CCP4i2 version (as the account that owns the backend folder):

   ```bash
   scripts/install-backend.sh <CCP4 10 folder> <backend folder> 3.1.0a112
   ```

   It installs `ccp4i2==3.1.0a112` and its pinned runtime lock with `pip --target` into `<backend folder>/3.1.0a112`; CCP4's own Python is not changed.
2. **Helper**, as root, once per helper version:

   ```bash
   sudo install -d -o root -g root -m 0755 /usr/local/libexec/mff-ccp4i2 /etc/mff-ccp4i2
   sudo install -o root -g root -m 0755 helper/ccp4i2-launch /usr/local/libexec/mff-ccp4i2/ccp4i2-launch
   sudo install -o root -g root -m 0644 helper/config.example.json /etc/mff-ccp4i2/config.json   # then edit the paths
   sudo visudo -cf helper/sudoers.example
   sudo install -o root -g root -m 0440 helper/sudoers.example /etc/sudoers.d/mff-ccp4i2       # edit the account and group first
   sudo visudo -c
   ```
3. **Core's `.env`**: the `MODULE_CCP4I2_*` keys in `.env.example`, then restart the backend.
4. Give people the module (Setup, Preferences, Modules, Access). Page `run` is open to everyone with the module; page `admin` is the facility part of the Settings tab.

The Settings tab shows each part as OK or missing. The sudo rule is proved only by starting a server.

## A new CCP4i2 version

1. Unpack the new app; point `MODULE_CCP4I2_APP_DIR` at it.
2. Install its backend (step 1 above) and add the version to `/etc/mff-ccp4i2/config.json`.
3. Check the rewriting (`backend/lib/rewrite.js`) against the new build.

## Development

```bash
nvm exec 20 npm ci
nvm exec 20 npm run lint
```

There is no local dev harness: test in a real mff-core checkout (`docs/MFF-Core_module-database-provisioning.md`). Dates on screen go through `coreApi.dates`, page state through `coreApi.usePageState`, tables through `coreApi.useSortedRows`. CCP4i2's own screens show dates its own way.
