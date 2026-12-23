# tizen-toolbox

Self-made apps for Samsung Tizen TVs that use the **Developer Mode host = 127.0.0.1** trick: with the Host PC IP set to the TV itself, an app on the TV can talk to the TV's own `sdbd` and do what Tizen Studio does from a computer — install packages, launch apps in debug mode, and so on.

One app, and the packages it shares with others:

| Path | What it is | Status |
| --- | --- | --- |
| `apps/installer` | **TV Installer** — install `.wgt`/`.tpk` over your LAN from a phone/computer browser or `npm run push`, list/open/uninstall apps. | v1.2.0, tested on a Tizen 6.5 TV |
| `packages/sdb-core` | Minimal SDB client (handshake, shell, `vd_appinstall`, `vd_appuninstall`, `debug`), with a fake sdbd for tests. | tested against the fake sdbd |
| `packages/fetch-lite` | Small HTTP(S) downloader (redirects, size cap, GitHub release lookup). | |
| `packages/tizen-sign` | ES5 port of tizen.js's signer, so the Installer can sign packages on the TV. | |
| `packages/dev-tools` | The build, sign, certificate, push and version tools behind the `npm run` commands below. | |

**YT Mod** (YouTube TV with TizenTube and Screen Time) lives in its own repo now: [alfrededison/tizen-ytmod](https://github.com/alfrededison/tizen-ytmod). It is built with `sdb-core`, `fetch-lite` and `dev-tools` from here (see [Shared packages](#shared-packages)).

Why: TizenBrew and TizenTube keep breaking, and keeping the host on 127.0.0.1 used to block installing other apps. With the Installer on the TV, the host can stay on 127.0.0.1 permanently and every other app (including [YT Mod](https://github.com/alfrededison/tizen-ytmod)) is installed from the TV itself.

## Screenshots

Taken with sample data; the address, PIN, DUID, apps and versions are examples.

**On the TV**

![TV Installer on the TV: address and PIN, installed apps, and apps installed from GitHub](docs/screenshots/tv-main.png)

| Open or uninstall an app | Update an app from GitHub | Host PC IP is not 127.0.0.1 yet |
| --- | --- | --- |
| ![Open, Uninstall and Cancel buttons under the app list](docs/screenshots/tv-app-actions.png) | ![Update and Cancel buttons under the GitHub list](docs/screenshots/tv-update.png) | ![Warning explaining how to set the Host PC IP](docs/screenshots/tv-setup.png) |

**In a phone or computer browser**

| Install and check for updates | Choose a package from a release | Signing certificate and apps |
| --- | --- | --- |
| ![Browser page on a phone: PIN, install and GitHub list](docs/screenshots/web-phone.png) | ![List of the packages in a GitHub release](docs/screenshots/web-phone-choose.png) | ![Signing certificate and app list on a phone](docs/screenshots/web-phone-cert-apps.png) |

<details>
<summary>The whole page on a computer</summary>

![The whole browser page on a computer](docs/screenshots/web-desktop.png)

</details>

## One-time setup

Samsung TVs only install packages whose **distributor certificate is issued by Samsung and lists the TV's DUID**; anything else fails with `Check certificate error : :Invalid signature …`. They also only accept an update signed with the **same author certificate** as the installed copy. So the Installer is installed once with your Samsung certificate, and then signs everything it installs with that same certificate.

Download `installer-unsigned.wgt` from the [latest release](https://github.com/alfrededison/tizen-toolbox/releases/latest) (or build it: `npm install && npm run build -- installer`), then install it one of two ways.

### With Apps2Samsung (easiest)

1. Install `installer-unsigned.wgt` with [Apps2Samsung](https://github.com/Apps2Samsung/Apps2Samsung) (Developer Mode ON, Host PC IP = your computer). It signs the package with the Samsung certificate it creates for your TV.
2. **Switch the TV to 127.0.0.1 for good:** Apps → press `1 2 3 4 5` → Developer Mode ON, Host PC IP `127.0.0.1` → OK → restart the TV (hold power until the logo).
3. Open **TV Installer** on the TV. It shows its DUID, the LAN address (e.g. `http://192.168.1.20:8093`) and a 6-digit PIN.
4. **Give the Installer that same Apps2Samsung certificate.** Otherwise updates of the Installer, and of apps Apps2Samsung installed, are refused (`Author certificate not match`). Either open the LAN address in a browser and upload `author.p12`, `distributor.p12` and the password from `password.txt` in the *Signing certificate* card, or from a checkout of this repo (see below).
   Use the certificate Apps2Samsung signed with, the one chosen in its *Certificate* setting; its folders are under `Certificate/` in `~/Library/Application Support/Apps2Samsung` on macOS or `%APPDATA%\Apps2Samsung` on Windows. Each certificate there has its own author certificate, and the Installer warns when the uploaded one isn't the one it was installed with.
   ```sh
   npm install
   npm run cert -- import                                    # copies the one Apps2Samsung signs with into certs/
   npm run push -- --cert --tv 192.168.1.20 --pin 123456
   ```
   The TV then shows four green checks, the last one `Signing: <name>`.

### With your own certificate and sdb

On your computer (Node 18+), from a checkout of this repo. The certificate lives in `certs/` (git-ignored); **back it up**: if you lose it, every app signed with it has to be uninstalled before it can be updated.

1. **Get the certificate:**
   ```sh
   npm install
   npm run cert -- add-tv <DUID> --email <your Samsung account email> --name "Your Name"
   npm run cert                                              # shows what is in certs/
   ```
   - `add-tv` signs in to your Samsung account (paste back the JSON the sign-in page shows) and asks Samsung for a distributor certificate for that DUID. Run it again with another DUID to add a TV; it keeps the TVs already listed, their privilege level (override with `--partner` / `--public`) and your author certificate. It refuses an author certificate that Samsung didn't issue; `--new-author` replaces it (apps signed with the old one then need uninstalling before they can be updated).
   - `npm run cert -- import` copies an existing Apps2Samsung certificate instead: the one its *Certificate* setting chooses, found automatically on macOS/Windows, or pass the folder.
   - Get the DUID with `sdb shell 0 getduid` (step 3).
2. **Sign the package:**
   ```sh
   npm run sign -- installer-unsigned.wgt installer.wgt   # or: npm run build -- installer -> dist/installer.wgt
   ```
   It should say `Signed with certs/author.p12 + Samsung distributor …`.
3. **Point the TV at your computer:** Apps → press `1 2 3 4 5` → Developer Mode ON, Host PC IP = your computer's IP → OK → restart the TV (hold power until the logo).
4. **Install it once** with `sdb` (from Tizen Studio or the Tizen VS Code extension):
   ```sh
   sdb connect 192.168.1.20                  # your TV's IP
   sdb shell 0 getduid                       # the DUID for step 1, if you need it
   sdb push installer.wgt /home/owner/share/tmp/sdk_tools/installer.wgt
   sdb shell 0 vd_appinstall TboxInst01 /home/owner/share/tmp/sdk_tools/installer.wgt
   ```
   It prints `install completed` when done. If it was installed before with a different author certificate, remove it first with `sdb shell 0 vd_appuninstall TboxInst01.Installer`.
5. **Switch the TV to 127.0.0.1 for good:** Apps → `1 2 3 4 5` → Host PC IP `127.0.0.1` → OK → restart the TV.
6. Open **TV Installer** on the TV, then **give it your certificate** so it can sign every package it installs:
   ```sh
   npm run push -- --cert --tv 192.168.1.20 --pin 123456
   ```
   (or upload the files and password in the browser page's *Signing certificate* card). The TV then shows four green checks, the last one `Signing: <your name>`.

## Installing apps after that

Any `.wgt` / `.tpk` works, whoever built it: the Installer drops the package's own signatures and signs it with your certificate before installing.

- **Browser:** open the address shown on the TV, enter the PIN, drop a `.wgt`, or paste a URL / `owner/repo` (installs that repo's latest GitHub release; `owner/repo:name` looks for packages whose file name contains `name`). When the release has several packages, the page lists them and installs the one you choose.
- **Command line:**
  ```sh
  npm run push -- some-app.wgt --tv 192.168.1.20 --pin 123456    # remembered in .tvrc.json
  npm run push -- --url jellyfin/jellyfin-tizen                   # asks which package when the release has several
  ```
- **On the TV:** the app list supports Open and Uninstall with the remote (▲▼, OK, BACK). Beside it (◀▶ to switch) are the apps installed from GitHub, with their source, release and whether the last check found a newer one. **Check for updates** above them asks GitHub again, and OK on an app with a newer release offers **Update** (or **Install** for an app no longer on the TV).

The Installer's service starts at boot, so uploads work without opening the app — but the PIN changes on every TV restart, so open the app to read it.

### Checking for updates

The Installer remembers where each app installed from a GitHub release came from (`owner/repo`, the file and the release tag), in its private storage on the TV. The browser page lists them under *Installed from GitHub*: **Check for updates** asks GitHub for the newest release of each, and **Update** installs it. From a checkout, `npm run push -- --updates` runs the same check and prints the command for each update. When the new release has several packages and none has the file name installed before, the page lists them under the app for you to choose. The list on the TV screen checks and updates the same way, except that such a choice has to be made on the browser page. A source is forgotten when you uninstall the app through the Installer, when you install a file or a plain URL over it, or with **Forget** (the app stays installed). An app removed in the TV's own settings stays in the list as *no longer on the TV*, with **Install** to put it back.

Re-signing means an app is installed under your author certificate. An app that is already on the TV with someone else's signature can't be updated that way: uninstall it once, then install it through the Installer.

## Installing YT Mod

Paste `alfrededison/tizen-ytmod` in the Installer's browser page, or `npm run push -- --url alfrededison/tizen-ytmod`. Details: [tizen-ytmod](https://github.com/alfrededison/tizen-ytmod).

If YT Mod was installed from this repo (`alfrededison/tizen-toolbox:ytmod`, up to 0.1.2), install it once from the new address: it is the same app with the same data, and the Installer then checks the new repo for updates.

## Updating the Installer

The Installer can install a new version of itself; it re-signs it with your certificate like any other package. On the browser page, paste `alfrededison/tizen-toolbox:installer` to install the latest release, or from a checkout:

```sh
npm run push -- --url alfrededison/tizen-toolbox:installer   # latest release
npm run push -- dist/installer.wgt                   # or your own build
```

Releases are unsigned, so anyone can install them with their own certificate. Once it has been installed from a release this way, the Installer is in its own *Installed from GitHub* list, so later updates are a **Check for updates** and an **Update** away.

## Releasing

Releases are made from `main` by pushing a tag that matches a version:

| What | Bump | Tag | Release assets |
| --- | --- | --- | --- |
| TV Installer | `npm run bump:installer -- patch` | `v1.2.1` | `installer-unsigned.wgt` (marked *Latest*) |
| Shared packages | `npm run bump:packages -- patch` | `packages-v1.0.1` | `sdb-core.tgz`, `fetch-lite.tgz`, `dev-tools.tgz` |

```sh
npm run bump:installer -- patch      # updates config.xml, package.json, the service VERSION and package-lock
git commit -am "Installer 1.2.1" && git push
git tag v1.2.1 && git push origin v1.2.1
```

The workflow (`.github/workflows/release.yml`) works out what the tag releases, fails if the tag doesn't match the version (`apps/installer/config.xml`, or `package.json` for the packages), runs the tests, builds and publishes a GitHub release. Only Installer releases are the repo's *Latest*, so `alfrededison/tizen-toolbox` always means the Installer. Running the workflow by hand on a branch builds, tests and packs everything without releasing.

### Shared packages

`sdb-core`, `fetch-lite` and `dev-tools` are used by other repos without npm's registry: a `packages-v<version>` release carries one `.tgz` per package, and the other repo names those files in its `package.json`:

```json
"dependencies": {
  "@tizen-toolbox/sdb-core": "https://github.com/alfrededison/tizen-toolbox/releases/download/packages-v1.0.0/sdb-core.tgz",
  "@tizen-toolbox/fetch-lite": "https://github.com/alfrededison/tizen-toolbox/releases/download/packages-v1.0.0/fetch-lite.tgz"
},
"devDependencies": {
  "@tizen-toolbox/dev-tools": "https://github.com/alfrededison/tizen-toolbox/releases/download/packages-v1.0.0/dev-tools.tgz"
}
```

- The three packages share one version, the one in this repo's `package.json`; `npm run bump:packages` moves them together and `npm run pack` writes the files to `dist/packages/`.
- A release is never changed afterwards: the other repo's lock file records each file's hash. To pick up a fix, release a new version here and change the tag in the other repo's addresses.
- `dev-tools` gives a project `tbox-build`, `tbox-sign`, `tbox-cert`, `tbox-push` and `tbox-bump`. They work on the project they are run in (found from any folder inside it, or named by `TBOX_ROOT`): one app (a `config.xml` next to `package.json`) or several under `apps/`, with `certs/`, `build/` and `dist/` beside them. `tizen.js`, which does the signing, is pinned to a commit.
- `sdb-core/fake-sdbd` is the fake sdbd the tests here use; other repos' tests can use it too.

## Signing

On the TV, the Installer keeps your certificate (uploaded with `npm run push -- --cert` or the browser page) in its private storage (`/home/owner/apps_rw/TboxInst01/data/signing`) and signs every package with it (`packages/tizen-sign`, an ES5 port of tizen.js's signer). The API only ever returns a description of it, never the files or the password; uploading it sends the files and password over your home network unencrypted, like the PIN. Remove it from the browser page to install packages exactly as they are. Re-signing on the TV is limited to packages of 100 MB.

On your computer, `npm run build` and `npm run sign` use `certs/author.p12`, `certs/distributor.p12` and `certs/password.txt` (see [With your own certificate and sdb](#with-your-own-certificate-and-sdb)); `npm run sign -- some-app.wgt` signs a package without the Installer. Without `certs/distributor.p12` the build falls back to the Tizen public distributor, which Samsung TVs reject. Env overrides: `TIZEN_AUTHOR_KEY`, `TIZEN_AUTHOR_KEY_PW`, `TIZEN_DISTRIBUTOR_KEY`, `TIZEN_DISTRIBUTOR_KEY_PW`.

When an install fails with the certificate error, the Installer says which DUID the certificate must list. Without a certificate on the TV, it refuses unsigned uploads unless you tick "install anyway".

## How it works

```
phone / laptop ──HTTP + PIN──▶ Installer service (Node, on the TV, :8093)
                                   │ writes package to /home/owner/share/tmp/sdk_tools
                                   ▼
                               sdbd 127.0.0.1:26101 ── "0 vd_appinstall <pkgId> <path>"
```

- sdbd only trusts the configured Host PC IP, so it is never exposed to the LAN; the service's PIN-protected API is the only door. Five different wrong PINs lock it for a minute.
- The TV UI (packaged page, no web origin) can call the API without a PIN; web pages — including ones opened in the TV's own browser — cannot.
- Services are bundled with ncc, fully transpiled to ES5 with Babel (`forceAllTransforms`), and the build fails if a bundle is not valid ES5, so they run on old Tizen Node runtimes.

## Development

```sh
npm test                      # sdb-core, fetch-lite, tizen-sign, dev-tools, installer API (fake sdbd), built bundle smoke tests (after a build)
npm run build -- installer    # build the app
npm run pack                  # the shared packages -> dist/packages/*.tgz
```

`TBOX_SDB_PORT`, `TBOX_DEVAPI_URL` and `TBOX_TMP_DIR` let you run the built service on a computer against fakes (see `test/`).

## Things still to verify on a real TV

- Whether the service's `on-boot` auto-start works with public-level signing.
- How long re-signing a large package takes on the TV's CPU.
- Uninstall from the Installer is unreliable: on one TV it started failing with `uninstall failed[132]` for every app (while installs still worked), even on a commit where it had worked, and Apps2Samsung could still uninstall. The cause is unknown. If it fails, delete the app from the TV's Apps screen.

## Credits & license

GPL-3.0-only. Builds on ideas and protocol knowledge from [TizenBrew / TizenBrewInstaller](https://github.com/reisxd/TizenBrewInstaller), [TizenTube](https://github.com/reisxd/TizenTube) and [tizen.js](https://github.com/reisxd/tizen.js) by Reis Can (all GPL-3.0). Thanks to [Apps2Samsung](https://github.com/Apps2Samsung/Apps2Samsung), which showed that Samsung TVs need a Samsung certificate for their DUID; `npm run cert -- import` reuses the certificates it creates. See `NOTICE`.
