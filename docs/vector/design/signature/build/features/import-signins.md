# Import sign-ins from Chrome (U59)

No board draws this. It adds one row to Settings › Browser › Profile (`canvas/Settings-General.dc.html`, `page=browser`) and one link to the empty browser pane. File order: [shared.md](shared.md). Paths starting `main/` are `packages/desktop/src/main/`.

- **Claim** U59: builder A builds it. U37B and U20 leave the row and the link out.
- **By Dec 28:** steps 1 to 4, on a Mac. If it is late it stays hidden; it never holds up the release.

## 1. What the person sees and does

Settings › Browser › Profile has a row, "Import sign-ins from Chrome". It opens a dialog:

1. **Pick a Chrome profile,** when there is more than one.
2. **Pick sites.** A list with a search field and "Select all". Nothing is ticked at first. Google's own sites carry the note "May ask you to sign in again".
3. **Import.** Vector says that macOS will ask to open "Chrome Safe Storage", then macOS asks. Vector never asks for that password itself.
4. **Done:** "Imported 12 sites". Sites that did not work are listed, each with "Open and sign in".

"Remove imported sign-ins" sits under the row. "Clear browsing data…" removes them too.

## 2. What exists today

- Vector's browser keeps its own profile, `persist:vector-browser` (`main/browser-agent.ts`). Signing in once is enough, but only site by site.
- **Those cookies are not encrypted on disk:** `electron-builder.config.ts` does not set `enableCookieEncryption`, and Electron's default is off. Chrome encrypts its own. Read from the settings, not checked in a built app.
- The agent asks before it opens a new site, acts on a page, or does something sensitive (`browser_external`, `browser_interact`, `browser_sensitive`).
- Research browsers have no cookies, and stay that way.

## 3. Rules

1. **Encrypt first.** Turn on `enableCookieEncryption` before any import exists. It cannot be turned off again without losing the saved cookies, so test an update from the published version first.
2. **Cookies only.** Never passwords, cards, history, bookmarks or extensions.
3. **Only the sites the person ticked,** once, when they press Import. Nothing runs in the background or by itself.
4. **Values never leave the main process.** The window gets site names, counts and results. Nothing goes to the engine, a model, a log, a bug report, the cloud computer or a shared session. The agent has no tool that starts an import or reads a cookie.
5. **Being signed in is not permission.** An imported site starts as "Ask" under Sites, also when new sites are set to "Allow": the agent asks before it first uses that site.
6. **No workarounds.** If the system or Chrome says no, say so and offer to sign in instead. Never weaken, patch or start Chrome with a debugging port.
7. Read a private temporary copy of Chrome's cookie file, and delete it when the import ends, also after a failure or a crash.

## 4. Which computers

| Computer | Import | Instead |
|---|---|---|
| Mac | Chrome first. Edge, Brave and Arc store cookies the same way: later | |
| Windows | **No.** Since Chrome 127 the cookies are locked to Chrome itself ([Google](https://security.googleblog.com/2024/07/improving-security-of-chrome-cookies-on.html)) | The row says "Sign in once in Vector's browser. It stays signed in." |
| Linux | After the release | the same text |

Some sites tie a sign-in to one browser ([device bound sessions](https://security.googleblog.com/2026/04/protecting-cookies-with-device-bound.html)). Their cookies stop working soon after an import. That is what "May ask you to sign in again" is for.

## 5. Steps

| Step | What | Files | Size |
|---|---|---|---|
| U59.1 | Cookie encryption, and a test that an update keeps old sign-ins | `electron-builder.config.ts` and its test | S |
| U59.2 | Read profiles, list sites, decrypt the ticked ones, write them to Vector's profile | NEW `main/cookie-import/*` | M |
| U59.3 | The bridge: `listProfiles`, `listSites`, `importSites`, `removeImported` | own lines in `main/ipc.ts`, `preload/{index,types}.ts` | S |
| U59.4 | The row, the dialog, "Ask" for each imported site | NEW `screens/browser/import-signins.tsx`, one line in U37B's page | S |
| U59.5 | The link in the empty browser pane | one line in U20's pane | S |

## 6. Tests

Fakes only: a made-up cookie file with a made-up key, and a fake keychain. **Never open a real browser profile or the real keychain, on any computer.** Cover: a refused keychain, a locked or missing file, an unknown format, an expired cookie, one site failing while others work, the temporary copy gone after an error, no value in any reply or log line, and an imported site asking first with "Allow" set for new sites.

The first real import is done by the owner, on their own Mac.
