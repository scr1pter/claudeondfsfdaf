# Artifacts pane (U45, board `Artifacts.dc.html`)

Read with [shared.md](shared.md) (panes, permissions, file order) and `specs/4-places.md` 1.3 (sizes, colours, spacing). Paths are repo-relative; `app/`, `engine/`, `core/`, `schema/`, `desktop/` mean `packages/<name>/src/`. Tests under `test/` sit beside `src/`. NEW files do not exist yet.

- **Claim** U45. It waits for nothing.
- **Also in U45 (owner, Dec 23):** the sidebar row the boards call "On-call" becomes "Artifacts" and opens `/place/artifacts`, a full screen built from this pane's own parts: everything Vector made in every open project, grouped by project and session, with a chip to pick one project. A wide stage shows the list beside the preview. No scope "This session" there.
- **All of U45 ships.** The order below is only the order.
- **By Dec 28:** U45.1, U45.2, U45.3, U45.7, then U45.4. **After, if late:** U45.4 first, U45.5, U45.6.
- **Board lines:** in `canvas/Artifacts.dc.html`: pane from 490, type menu 555, actions menu 632, rows 1080 to 1086. The report's own toolbar: `canvas/Research.dc.html` 810 to 833.
- **Check:** `bun e2e/tools/signature-run.ts Artifacts --state view=list --region 865,87,655,813 --url ... --out ...`.

## 1. What the person sees and does

One pane lists what Vector made that you can look at: pages, documents, diagrams, reports and screenshots, for this session or the whole project. Click one to see it large, step through the rest, open it, download it, copy a link or add it to the chat.

## 2. What exists today

There is no list. The pieces are spread over the chat.

| Piece | Where |
| --- | --- |
| Browser screenshots | `engine/tool/browser.ts`: a completed part with `state.input.action === "screenshot"`, PNG data URL in `state.attachments[0]`, `metadata.url`, title "screenshot — {page title}" |
| Written files | `write` (`metadata.filepath`, `metadata.exists`), `edit` (`metadata.filediff`), `apply_patch` (`metadata.files[]` with `filePath`, `type: add, update, move, delete`), in `engine/tool/` |
| Reports | `engine/tool/research-report.ts` (`research_report`): `metadata.runID`, `metadata.version` |
| Report card, exports | `registerResearchReportCard` in `app/features/research/report-card.tsx`; `downloadResearch` in `report-download.ts` |
| Reading a file | `/file/content` (`client.file.read`), kept inside the project, guest rules applied |
| One message | `session.message` in `engine/server/routes/instance/httpapi/groups/session.ts` |
| Parts table | `PartTable` in `core/session/sql.ts`, index on `session_id` only |
| Markdown, images | `Markdown` (`packages/session-ui/src/components/markdown.tsx`, sanitised); `ImagePreview` (`packages/ui/src/components/image-preview.tsx`) |
| File tab | `createOpenSessionFileTab` in `app/pages/session/helpers.ts` |
| Browser pane | `openInBrowser(url)` in `app/pages/session/session-side-panel.tsx`; http and https only, never `file:` |
| Share | `DialogShareSession`, `share(sessionID)` in `app/components/session/session-actions.ts`; the public page numbers messages `#message-1`, `#message-2` (`packages/web/src/components/Share.tsx`) |
| Pane frame | `definePanel`, `SignaturePanelStrip` (see `plan-pane.md` section 2) |

Four limits shape the design:

- `packages/app/index.html` sets `frame-src 'none'`, and `security-policy.test.ts` checks it. **No iframe previews.**
- No route lists parts across sessions.
- No route deletes a file.
- Public copies leave out browser screenshots and file contents (`schema/public-session.ts`).

## 3. States

| Board state | Appears when | Shows | Source |
| --- | --- | --- | --- |
| `view=list`, `scope=project` (default) | the project has artifacts | groups by session, newest first; "This session" tag; heads collapse | engine list, live parts on top |
| `view=list`, `scope=session` | "This session" chosen | one flat list, no head | live parts |
| Type menu | chip pressed | "All types", "Pages", "Documents", "Diagrams", "Reports", "Screenshots", with counts | current scope |
| Filter open | search icon | field "Filter artifacts"; matches title, file name, session title | app |
| No match | a filter hides all | "No artifacts match", "Clear filter" | app |
| `view=preview` | a row is opened | header, pager "2/7" (wraps, follows the filtered list), body by type | section 4 |
| Research `view=report` | a report opened from its card in the chat | the report toolbar below: no Back, no pager, no Open | U33.4's article |
| `view=empty` | nothing in either scope | "Nothing to look at yet" / "Pages, documents, diagrams, reports and screenshots Vector makes show up here." | app |

**The report toolbar** (Research board): title and "Report · {session} · {time}"; Copy share link; **Download**, a menu named "Download the report" with the four exports of `research.md`; "…" with Add to chat, Show in session, Sources (opens that pane), a separator and "Forget this research…" with the card's own confirm. A report opened from the list keeps Back and the pager in front of the same buttons.

**The second line of a row.** Page: host and path, never a query. Screenshot: its size. Report: "12 sources", plus "· Kept in brain" when true. Document and diagram: the file name (the board's "4 findings" and "3 widths" have no source: mask them).

The strip chip and Panels menu show the project's count in both scopes, or this session's while the list route is missing. Toasts: "Link copied", "Saved {file} to Downloads".

States the board does not draw:

| Case | Behaviour |
| --- | --- |
| Loading | three skeleton rows; live items show at once |
| Project list fails | session items stay; line "Couldn’t load the other sessions." with "Try again" |
| This session has none, the project has some | scope "This session" shows the empty text |
| Preview loading | an empty frame at the final size |
| File moved or deleted | row dimmed; body "This file isn’t in the project any more."; Open and Download off |
| File over 5 MB | "This file is too big to preview." with Download; its body is not requested when the size is known |
| Page cannot be drawn | "Vector couldn’t draw this page." with the source below |
| Page in a browser window, not the desktop app | "Page previews need the Vector desktop app." with the source below |
| Offline, local engine | unchanged. Offline, remote engine: loaded rows stay; bodies say "Vector is offline." |
| Signed out | unchanged; Copy link opens the share dialog, which asks to sign in |
| Signature flag off | no pane, no hover button, no request |
| Wrong operating system | does not apply; page previews use Vector's own Chromium on every desktop |
| Vector Local on | unchanged; previews never reach the network. Copy link shows today's "off in Vector Local" row |
| Guest in a shared session | "This session" only, no scope control; no Rename, Delete or Copy link; reports follow today's owner-only rule |
| Remote or older engine without the list route | "This session" only, no scope control |
| Narrow window | list and preview keep one column; the preview title shortens first, then Open becomes its icon |

## 4. Architecture

### What counts

Only what the agent made in the session. One pure function decides, in both app and engine.

| Type | Counts | Stable id |
| --- | --- | --- |
| Page | `.html`, `.htm` file the session **created** | `file:<sessionID>:<path>` |
| Page | a local address (`isLocalBrowserUrl`) the agent took a screenshot of, without query or hash | `page:<sessionID>:<origin and path>` |
| Document | created `.md`, `.txt`, `.pdf` | `file:…` |
| Diagram | created `.svg`, `.mmd`, `.mermaid`, `.dot` | `file:…` |
| Report | completed `research_report` | `report:<runID>` |
| Screenshot | browser `screenshot` part with an image | `shot:<partID>` |
| Screenshot | created `.png`, `.jpg`, `.webp`, `.gif` | `file:…` |

"Created" means `write` with `exists: false`, or an `apply_patch` entry `type: "add"`. A `move` carries the artifact to its new path; a `delete` removes it.

Never counted: code; files Vector only edited or read; files made by shell commands (nothing records them); the person's attachments; plan files and anything under `.vector/` or `node_modules/`; paths outside the project; helper sessions' screenshots. Files a helper created count under its parent session. **Computer use pictures never count**: they show the person's own screen and have their own retention rules.

**Versions.** Later writes to the same path, or a report's higher `version`, update the same row: newest time, newest content. The board draws no version list, so there is none. Files are read from disk, so a file always shows its present content.

NEW `schema/artifact.ts` and `core/session/artifacts.ts`:

```ts
export type Kind = "page" | "document" | "diagram" | "report" | "screenshot"
export type Artifact = {
  id: string; kind: Kind; title: string; detail?: string
  sessionID: string; messageID: string; partID: string
  created: number; updated: number
  source: { type: "file"; path: string; exists?: boolean; size?: number } | { type: "url"; url: string; shotPartID: string }
    | { type: "part" } | { type: "report"; runID: string; version: number }
}
export type PartRow = { id: string; messageID: string; sessionID: string; tool: string
  input: Record<string, unknown>; metadata: Record<string, unknown>; title: string; at: number }
/** Rows in time order. Unknown or malformed rows are skipped. */
export function collect(rows: readonly PartRow[], options: { root: string; parent?: Record<string, string> }): Artifact[]
```

`isLocalBrowserUrl` lives in the app today, which core cannot import: U45.1 moves it to `packages/schema` and re-exports it from `app/features/browser-agent/types.ts`.

Titles: the first heading of a document or `<title>` of a page once its body has loaded, else the file name; the page title for screenshots; the report's title. A screenshot's detail "390 × 844" is the loaded image's size; until then the line says only "Screenshot".

### Finding them

- **This session:** `collect` over the messages in the sync store; it updates as parts arrive. Older messages not yet loaded come from the engine list.
- **This project:** NEW engine route. NEW `groups/artifact.ts`, `handlers/artifact.ts`:

```ts
// GET /artifact?sessionID=<id>
type ListResult = { items: Artifact[]; sessions: { id: string; title: string; updated: number }[]; more: boolean }
```

It takes the project's 50 most recently updated sessions that are not archived, reads only `write`, `edit`, `apply_patch`, `browser` and `research_report` parts, and returns at most 200 items. The SQL selects named JSON fields, never attachments or file contents, so no image bytes travel. For each file it adds `exists` and `size`, checked with the containment and guest rules of `/file/content`, which answers a missing file with empty text and always sends the whole body. With `sessionID` it reads that session and its helpers. Guests must pass `sessionID` and go through the session check other routes use (`handlers/session-access.ts`). Then regenerate the SDK (`packages/sdk/js/script/build.ts`).

The app asks when the pane first opens in "This project", and again after a session in the project finishes. The chip counts live items until then.

**Until U45.4 is there:** no scope control. Before reading a file, list its folder (`client.file.list`) to tell a missing file from an empty one, and do not draw a body over 5 MB once it has arrived.

### App

NEW `app/signature/screens/artifacts/`:

```ts
// use-artifacts.ts
export function useArtifacts(ctx: PanelContext): {
  items(scope: "session" | "project"): Artifact[]
  groups: Accessor<{ session: { id: string; title: string; updated: number }; items: Artifact[] }[]>
  state: Accessor<"loading" | "ready" | "partial">; retry(): void
  rename(id: string, title: string): void; hide(id: string): void }
// artifact-body.ts
export type Body = { type: "image"; url: string } | { type: "markdown" | "source"; text: string }
  | { type: "report"; runID: string } | { type: "none"; reason: "missing" | "large" | "failed" | "desktop" | "pdf" }
export function loadBody(artifact: Artifact, signal: AbortSignal): Promise<Body>
// open.ts, built in U45.2: remembers the id, then ctx.openPanel("artifacts"); false when the pane cannot open
export function openArtifact(ctx: FrameContext, id: string, from?: "card"): boolean
```

Bodies load when a row is visible (thumbs) or opened, four at a time, and are cancelled when it goes away. Keep 30 in memory. Screenshots come from the single-message route.

Renamed titles, hidden ids, scope and type persist with `Persist.serverWorkspace(scope, directory, "artifacts")`: on this device, per engine and project. After a restart the list is rebuilt from the conversation, so nothing can go stale.

### Showing each type

- **Page at a local address:** its newest screenshot.
- **Page file:** a picture, drawn by the desktop app (below).
- **Document:** `Markdown`. `.txt` as text. PDF: "Open this PDF to read it." with Download; there is no PDF viewer.
- **Diagram:** SVG through `<img>` with a blob URL, where scripts and outside files cannot run. Mermaid and Graphviz show as source, because Vector has no renderer.
- **Report:** `ResearchReportArticle` from U33.4 inside the board's frame; until that merges, `reportMarkdown` as a document.

**Drawing an HTML file.** NEW `desktop/main/artifact-capture.ts`, exposed through the preload:

```ts
captureArtifact(input: { html: string; width: number
  assets: Record<string, { mime: string; base64: string }> }): Promise<{ ok: true; png: string; height: number } | { ok: false }>
```

The app reads the page and the relative scripts, styles and images it names (one more level inside styles) through `/file/content`: at most 40 files, 10 MB. This works for remote engines too, and the main process never opens a project file. It loads the page in a hidden window and returns a PNG data URL. One capture at a time, 5 second limit, height capped at 8,000 px, window destroyed afterwards. Width 390 if the page's name or title says phone, else 1,024. Cache by content hash, in memory.

### Actions

| Action | Does |
| --- | --- |
| Open | A report has no file: no Open button (mask it). Local address, or a screenshot of a web page: "Open in Browser". Files: "Open in editor", the side panel's file tab. An HTML **file** says "Open in editor" too, since the Browser pane refuses files. "Open in Browser" needs one line from U34B: today's `OPEN_PREVIEW` event may carry `detail.url`, which then goes to `openInBrowser` |
| Download | the file's bytes, the screenshot's PNG, or for a report the menu above. A page at an address downloads its picture |
| Copy share link | session shared, and the public copy holds the message: copies `<share url>#message-<n>`, where n is the message's place in `session.sharePreview`. Otherwise opens `DialogShareSession`. Never publishes by itself |
| Add to chat | a file becomes a file chip; a screenshot an image attachment; a report its Markdown file |
| Show in session | goes to the message's hash (`use-session-hash-scroll.ts`), opening its session first if needed |
| Rename… | the title in this list only, never the file |
| Delete… | dialog "Delete from Artifacts?" / "{title} leaves this list. The file and the chat stay as they are." / "Cancel", "Delete" |

**From the chat.** Screenshot strips, report cards and `write` rows of a listed type get a hover button "Open in Artifacts", which calls `openArtifact`. A click on a screenshot itself does the same, as the board draws; under 768 px it opens today's image preview. Without the flag nothing changes.

## 5. Safety

An HTML file may have been written under the influence of a hostile web page. Treat it as hostile.

- The capture window has its own in-memory partition, `sandbox: true`, context isolation, no preload, no Node, dialogs off. Copy the hardening in `desktop/main/research-browser.ts` and `browser-agent.ts`.
- One custom protocol on that partition serves only the assets passed in. **Every other request is cancelled**, http, https, ws, file, data-URL navigation included. Also deny permissions, downloads, pop-ups, navigation and peer connections.
- **Cancelling requests is not enough.** Chromium looks up names and connects early below that layer, so a page could leak data in a host name. Point the partition at a dead proxy (`setProxy` to a closed loopback port, bypass `<-loopback>`), so nothing resolves or connects. Serve the page with the header `default-src 'none'`, plus inline code and its own scheme for images, styles and scripts, and nothing for connections or workers, and `x-dns-prefetch-control: off`. Set `setWebRTCIPHandlingPolicy("disable_non_proxied_udp")`.
- Register the partition with the existing session dispatcher (`egress-filter.ts`), so Vector Local's own rule still runs first.
- Only a PNG comes back. No page text or script reaches the app. The IPC handler uses the shared `handle` in `desktop/main/ipc.ts`, which checks the sender.
- Do not change the app's content policy, and do not add an iframe or a webview.
- Paths go to the engine only; it keeps reads inside the project and applies its private-file rules.
- "Open in Browser" allows http and https; show no query strings, which can hold tokens.
- The share dialog's own words already list what is public. Do not promise the picture is in the public copy, because it is not.

## 6. Work split

| Unit | Builds | Depends on | Can fake | Model, size | Start |
| --- | --- | --- | --- | --- | --- |
| U45.1 Rules | `schema/artifact.ts`, `core/session/artifacts.ts`, the moved `isLocalBrowserUrl`, tests | none | part rows | strong, 300 | now; types in the first hour |
| U45.2 List | `panels/artifacts.panel.tsx`, `screens/artifacts/{artifacts-pane,artifact-row}.tsx`, `use-artifacts.ts`, `open.ts`, `artifacts.css`, `i18n/artifacts.ts`, the scenario and `signature-states/Artifacts.ts` | U45.1 types; U07B.2 for the badge and `openPanel` | all data | strong, 400 | now |
| U45.3 Preview | `artifact-preview.tsx`, `artifact-body.ts`, pager, actions menu, dialogs, the report toolbar | U45.2; U33.4 for the article | captures, share | strong, 400 | after U45.2 |
| U45.4 Engine list | route, handler, SDK | U45.1 | database rows | strong, 300 | after U45.1 |
| U45.5 Page capture | `artifact-capture.ts`, preload, types | none | HTML samples | strong, security review, 350 | now |
| U45.6 From the chat | hover buttons, clicks on screenshots, ⌘K "Artifacts" results | U45.2; U23 for the results | parts | fast, 200 | after U45.2 |
| U45.7 Specs and full gate | `e2e/signature/artifacts.spec.ts`, every state, and Research `view=report` with U33.6 | U45.2, U45.3 | everything | fast, 250 | last |

Panel entry: id, order and key from [shared.md](shared.md) 3, glyph `artifact`, `canOpen` = there is a session.

## 7. Shared files

| File | Change | Order |
| --- | --- | --- |
| `signature/registry/panels.ts`, `panel-host.tsx` | none here; use `badge` | U07B.2 only |
| `pages/session/session-side-panel.tsx` | none here; the `detail.url` line above | U34B only |
| `session-ui` message rows | hover button | U45.6 |
| `features/research/report-card.tsx` | none here; its Open button calls `openArtifact` | U33.4 only |
| `desktop/preload/index.ts`, `types.ts`, `main/ipc.ts` | one call each | append only ([shared.md](shared.md) 6) |
| engine `api` route list, `sdk/openapi.json`, `sdk/js` | one group; generated files | rebase, regenerate, commit alone; never merge generated files by hand |
| `signature/i18n/index.ts` | one import, one spread | append only |

U33.4 opens its report with `openArtifact(ctx, "report:<runID>", "card")`.

## 8. Tests

- `core/test/session/artifacts.test.ts`: every row of the "counts" table and every exclusion; move, delete, rewrite; helper files; ids equal after a reload; malformed parts.
- `engine/test/server/artifact.test.ts`: limits; `exists` and `size` for a deleted, an empty and a 6 MB file; no image bytes in the reply; archived sessions out; guest without `sessionID` refused; other projects never listed.
- `desktop/main/artifact-capture.test.ts`: a page that tries http, WebSocket, `file:`, a pop-up, a download and an endless loop. All refused; the window closes at 5 seconds. A second page tries dns-prefetch, preconnect, WebRTC, WebTransport and a service worker against a local listener, which must see nothing.
- `security-policy.test.ts` passes unchanged.
- Browser spec (`mockVectorServer`, CI only; fake `window.api.captureArtifact`): scope, type and text filters; no content request for a file known to be over 5 MB; clear filter; pager wraps; Esc goes back; copy link shared and unshared; Delete keeps the file; route missing hides the scope control; flag off.
- Gate: `list` × `project` and `session`, `preview`, `empty`. Regions: toolbar, list, preview header, body. Serve the board's own pictures as fixtures rather than masking the thumbs.
- Owner only: one real page file and one real screenshot in the desktop app; a shared session's link opening at the right message.

## 9. Decisions

| Decision | Default | Why |
| --- | --- | --- |
| Engine route | yes, although units.md says none | a list kept only on the device misses sessions never opened there |
| Edited files | do not count | otherwise every README touched is an "artifact" |
| Page preview | a picture | the content policy forbids frames, and a picture cannot act |
| Mermaid | shown as source | a renderer is a large new dependency |
| Computer use pictures | never listed | private screen content |
| Versions | newest only | the board draws no version control |
| **Owner:** does Delete remove the file? | no, only the list entry | deleting a project file needs a new route and could lose work |
| **Owner:** pictures in public links | not included | needs a change to the public copy and the hosted page; until then the link lands on the message without its picture |

## 10. If time runs short

Smallest honest version: U45.1, U45.2, U45.3 and U45.7 for "This session" only. Then:

- Without U45.4, do not draw the scope control; the gate still checks both scopes on faked data.
- Without U45.5, page files show their source with "Vector couldn’t draw this page."; pages at a local address still show their screenshot.
- Hide Rename, Delete and Copy share link until each works.
- Without U45.6, the chat keeps today's rows; the pane opens from the Panels menu and ⌥⌘4.
