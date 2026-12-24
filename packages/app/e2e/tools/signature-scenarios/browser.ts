// The Browser A board's session (Browser-A.dc.html 1590-1604): Vector checks the site's Codium page at tablet width,
// then looks something up in the docs. The state's `scenarioOptions` say where that run is.
//
// The page beside the chat is a native view of the desktop app, which a web build has none of. `fakeDesktop` stands in
// for it: it keeps tabs the way the desktop does and draws the front one where the panel reports its bounds, over
// everything else, as the native view does. The pages and the pictures are the board's own drawings. No real site is
// ever opened: the dev server on :4321 is answered here too.

import { PreviewReport } from "@vectordevai/core/preview-report"
import type { Page, Route } from "@playwright/test"
import { base64Encode } from "@vectordevai/core/util/encode"
import { stagePage } from "./browser-page"
import baseScenario, { NOW, projects, type Scenario, type ScenarioOptions } from "./base"

export const TABLET_ID = "ses_tablet"
export const DEV_SERVER = "http://localhost:4321"
const CODIUM = `${DEV_SERVER}/codium`
const DOCS = "https://vectordev.ai/docs/browser"
/** A site that sends its visitors on to another origin. Never opened: the stand-in only knows its address. */
export const REDIRECTS = "https://redirects.test/"
const LANDED = "https://landed.test/"
const SITE = projects.find((item) => item.id === "proj_site")!

export type BrowserState = "empty" | "idle" | "driving" | "control" | "waiting"
export type BrowserOptions = ScenarioOptions & {
  browser?: BrowserState
  /** Both pages are open. `false` leaves the one in front alone. Default true. */
  tabs?: boolean
  /** The docs page is drawn as wide as the stage, as the full view's board draws it. */
  stage?: boolean
  /** The desktop has a window for the browser and keeps site data. Default true. */
  desktopParts?: boolean
  /** The full view's chat floats in a view of the desktop's own, as in the desktop app. Default false. */
  chatCard?: boolean
  /** The turn edited a file, so its reply ends with the edited-files card. */
  edited?: boolean
}
/** Errors of the page in front, as the desktop tells them. */
export const PAGE_ERRORS: PreviewReport.Issue[] = [
  { id: "issue_1", kind: "console", message: "TypeError: total is undefined", at: 1_766_500_000_000, count: 1 },
  { id: "issue_2", kind: "request", method: "GET", url: `${CODIUM}/plans`, status: 500, at: 1_766_500_001_000, count: 2 },
]
/** What a page said, fenced as the desktop fences it. */
export const pageReport = (kind: PreviewReport.Kind, said: string) =>
  PreviewReport.text(kind, `<untrusted_web_page nonce="0a1b">\n${said}\n</untrusted_web_page nonce="0a1b">`)
export type FakeTab = { id: string; url: string; title: string; private?: boolean }

/** What the panel sends the desktop, as far as the stand-in reads it. */
export type FakeCommand = {
  contextId?: string
  command?: string
  url?: string
  tabId?: string
  shared?: boolean
  visible?: boolean
  allowExternal?: boolean
  site?: string
  on?: boolean
  focus?: boolean
  route?: string
  bounds?: { x: number; y: number; width: number; height: number }
}

// ---- The board's drawings ----

const bar = (width: string, top: number, alpha = 0.08) =>
  `<div style="margin-top:${top}px;width:${width};height:8px;border-radius:4px;background:rgba(255,255,255,${alpha})"></div>`
const NAV = ["Getting started", "Agents", "Browser", "Vectorscope", "Codium"]
const PLANS = ["Plus", "Pro", "Max", "Ultra"]

const codiumPage = `<div style="position:absolute;inset:0;overflow:hidden;background:#0F0E13;color:#ECEBEF">
<div style="height:48px;display:flex;align-items:center;gap:18px;padding:0 24px;box-shadow:inset 0 -1px 0 rgba(255,255,255,0.06)"><span style="font-size:14px;line-height:18px;font-weight:600">Vector</span><span style="flex:1"></span>${["Docs", "Models", "Codium", "Download"].map((name) => `<span style="font-size:12px;line-height:16px;color:${name === "Codium" ? "#ECEBEF" : "#A9A7B0"}">${name}</span>`).join("")}</div>
<div style="padding:28px 24px 0"><div style="font-size:28px;line-height:34px;font-weight:600;letter-spacing:-0.015em">Vector Codium</div><div style="margin-top:6px;font-size:14px;line-height:22px;color:#A9A7B0">Coding models included in one plan.</div></div>
<div style="display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:14px;padding:22px 24px">${PLANS.map((name) => {
  const wraps = name === "Max" || name === "Ultra"
  return `<div style="position:relative;padding:16px;border-radius:12px;border:1px solid rgba(255,255,255,0.08);background:rgba(255,255,255,0.03)"><div style="font-size:16px;line-height:22px;font-weight:600">${name}</div>${bar("80%", 12)}${bar("64%", 8)}${bar("72%", 8)}<div style="margin-top:14px;display:inline-flex;align-items:center;justify-content:center;width:${wraps ? "72px" : "auto"};min-height:28px;padding:${wraps ? "5px 8px" : "0 12px"};box-sizing:border-box;border-radius:7px;background:#ECEBEF;color:#161519;font-size:12px;line-height:${wraps ? 14 : 16}px;font-weight:600;text-align:center">Choose ${name}</div></div>`
}).join("")}</div></div>`

const docsPage = (typed: string, driving: boolean, caret: boolean) =>
  `<div style="position:absolute;inset:0;display:flex;flex-direction:column;background:#121115;color:#ECEBEF;font-size:13px;line-height:20px">
<div style="flex:none;position:relative;z-index:1;height:48px;display:flex;align-items:center;gap:8px;padding:0 20px;box-shadow:inset 0 -1px 0 rgba(255,255,255,0.06)"><span style="font-size:14px;line-height:18px;font-weight:600">Vector</span><span style="font-size:14px;line-height:18px;color:#A9A7B0">Docs</span><span style="flex:1"></span>
<span style="position:relative;width:220px;max-width:46%;height:28px;display:flex;align-items:center;gap:6px;padding:0 10px;box-sizing:border-box;border-radius:7px;border:1px solid rgba(255,255,255,0.10);background:rgba(255,255,255,0.04);outline:${driving ? "1.5px solid #A58CF2" : "none"};outline-offset:2px"><span style="display:grid;place-items:center;flex:none;color:#95929C"><svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="10.5" cy="10.5" r="6"></circle><path d="M15 15l5 5"></path></svg></span><span style="white-space:nowrap;font-size:12px;line-height:16px;color:#ECEBEF">${typed}</span>${
    caret
      ? `<span style="position:relative;flex:none;width:0;height:14px;margin-left:-5px"><span style="position:absolute;left:0;top:0;width:1px;height:14px;background:#ECEBEF"></span>${
          driving
            ? `<span style="position:absolute;z-index:4;left:3px;top:9px;width:14px;height:14px"><svg width="14" height="14" viewBox="0 0 14 14" style="display:inline"><path d="M1.5 1.2v10.6l2.9-2.7 1.9 4 1.8-.85-1.9-3.95h4.1z" fill="#A58CF2" stroke="#FFFFFF" stroke-width="1.2" stroke-linejoin="round"></path></svg></span><span aria-hidden="true" style="position:absolute;z-index:4;left:16px;top:24px;padding:1px 4px;border-radius:4px;background:#7C5CE6;color:#FFFFFF;font-size:10px;line-height:12px;font-weight:600;white-space:nowrap">Vector</span>`
            : ""
        }</span>`
      : ""
  }</span></div>
<div style="flex:1;min-height:0;display:flex"><div style="flex:none;width:200px;padding:16px 0;box-sizing:border-box;box-shadow:inset -1px 0 0 rgba(255,255,255,0.06)">${NAV.map((name) => `<div style="padding:4px 20px;font-size:13px;line-height:20px;color:${name === "Browser" ? "#ECEBEF" : "#A9A7B0"};box-shadow:${name === "Browser" ? "inset 2px 0 0 #9274EC" : "none"}">${name}</div>`).join("")}</div>
<div style="flex:1;min-width:0;padding:24px 28px;overflow:hidden"><div style="font-size:24px;line-height:30px;font-weight:600;letter-spacing:-0.01em">Browser</div>${bar("96%", 14)}${bar("92%", 10)}${bar("64%", 10)}<div style="margin-top:28px;font-size:16px;line-height:24px;font-weight:600">Site permissions</div>${bar("94%", 12)}${bar("86%", 10)}${bar("90%", 10)}${bar("58%", 10)}<div style="margin-top:20px;padding:14px;border-radius:10px;border:1px solid rgba(255,255,255,0.08);background:rgba(255,255,255,0.025)">${bar("38%", 0, 0.12)}${bar("88%", 10, 0.07)}${bar("72%", 10, 0.07)}</div></div></div></div>`

type Shot = "codium" | "tablet" | "tabletMax" | "docs" | "docsType" | "docsText"

const line = (width: string, top: number) =>
  `<span style="display:block;margin-top:${top}cqw;width:${width};height:1.25cqw;border-radius:0.6cqw;background:rgba(255,255,255,0.08)"></span>`

/** A step's picture: the board's small drawing of the page (1212-1235 and the drawer's markup) as an SVG image. */
function picture(kind: Shot, typed: string) {
  const docs = kind.startsWith("docs")
  const tablet = kind.startsWith("tablet")
  const text = kind === "docsType" || kind === "docsText"
  const codium = `<span style="display:flex;align-items:center;justify-content:space-between;height:7.5cqw;padding:0 3.75cqw;box-shadow:inset 0 -0.16cqw 0 rgba(255,255,255,0.06)"><span style="font-size:2.2cqw;font-weight:600;color:#ECEBEF">Vector</span><span style="font-size:1.9cqw;color:#A9A7B0">Docs · Models · Codium · Download</span></span><span style="display:block;padding:4.4cqw 3.75cqw 0"><span style="display:block;font-size:4.4cqw;line-height:5.3cqw;font-weight:600;color:#ECEBEF">Vector Codium</span><span style="display:block;margin-top:0.9cqw;font-size:2.2cqw;line-height:3.4cqw;color:#A9A7B0">Coding models included in one plan.</span></span><span style="display:grid;grid-template-columns:1fr 1fr;gap:2.2cqw;padding:3.4cqw 3.75cqw">${PLANS.map((name) => {
    const hit = kind === "tabletMax" && name === "Max"
    return `<span style="display:block;padding:2.5cqw;border-radius:1.9cqw;border:${hit ? "0.45cqw solid #A58CF2" : "0.16cqw solid rgba(255,255,255,0.08)"};background:rgba(255,255,255,0.03)"><span style="display:block;font-size:2.5cqw;line-height:3.4cqw;font-weight:600;color:#ECEBEF">${name}</span>${line("80%", 1.6)}${line("64%", 1.25)}${line("72%", 1.25)}<span style="display:block;margin-top:2.2cqw;width:62%;height:4.4cqw;border-radius:1.1cqw;background:#ECEBEF"></span></span>`
  }).join("")}</span>`
  const page = `<span style="display:flex;align-items:center;gap:1.25cqw;height:7.5cqw;padding:0 3.1cqw;box-shadow:inset 0 -0.16cqw 0 rgba(255,255,255,0.06)"><span style="font-size:2.2cqw;font-weight:600;color:#ECEBEF">Vector</span><span style="font-size:2.2cqw;color:#A9A7B0">Docs</span><span style="flex:1"></span><span style="display:flex;align-items:center;width:34cqw;height:4.4cqw;padding:0 1.6cqw;box-sizing:border-box;border-radius:1.1cqw;border:${kind === "docsType" ? "0.4cqw solid #A58CF2" : "0.16cqw solid rgba(255,255,255,0.10)"};background:rgba(255,255,255,0.04);font-size:1.9cqw;color:${text ? "#ECEBEF" : "#95929C"}">${text ? typed : "Search docs"}</span></span><span style="display:flex"><span style="flex:none;width:31cqw;padding:2.5cqw 0;box-sizing:border-box;box-shadow:inset -0.16cqw 0 0 rgba(255,255,255,0.06)">${NAV.map((name) => `<span style="display:block;padding:0.6cqw 3.1cqw;font-size:2cqw;line-height:3.1cqw;color:${name === "Browser" ? "#ECEBEF" : "#A9A7B0"};box-shadow:${name === "Browser" ? "inset 0.5cqw 0 0 #9274EC" : "none"}">${name}</span>`).join("")}</span><span style="flex:1;min-width:0;padding:3.75cqw 4.4cqw"><span style="display:block;font-size:3.75cqw;line-height:4.7cqw;font-weight:600;color:#ECEBEF">Browser</span>${line("96%", 2.2)}${line("90%", 1.6)}${line("70%", 1.6)}<span style="display:block;margin-top:3.75cqw;font-size:2.5cqw;line-height:3.75cqw;font-weight:600;color:#ECEBEF">Site permissions</span>${line("92%", 1.6)}${line("84%", 1.6)}${line("60%", 1.6)}</span></span>`
  const html = `<div xmlns="http://www.w3.org/1999/xhtml" style="position:relative;width:46px;height:28px;overflow:hidden;background:#242428;font-family:-apple-system,BlinkMacSystemFont,'SF Pro Text','Segoe UI Variable Text','Segoe UI',system-ui,sans-serif"><span style="position:absolute;top:0;bottom:0;left:${tablet ? "26.5%" : "0"};width:${tablet ? "47%" : "100%"};overflow:hidden;background:${docs ? "#121115" : "#0F0E13"};container-type:inline-size;text-align:left;white-space:nowrap;line-height:1.2">${docs ? page : codium}</span></div>`
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="46" height="28" viewBox="0 0 46 28"><foreignObject width="46" height="28">${html}</foreignObject></svg>`
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`
}

// ---- The run ----

const EDITED = [
  {
    file: "src/plans.ts",
    additions: 1,
    deletions: 1,
    status: "modified",
    patch: "--- a/src/plans.ts\n+++ b/src/plans.ts\n@@ -1 +1 @@\n-export const wide = 720\n+export const wide = 768\n",
  },
  {
    file: "src/plans.css",
    additions: 1,
    deletions: 1,
    status: "modified",
    patch: "--- a/src/plans.css\n+++ b/src/plans.css\n@@ -1 +1 @@\n-.plans { gap: 8px }\n+.plans { gap: 12px }\n",
  },
]

/** The board's seven steps, with the time each one ended after the prompt. */
const calls = (state: BrowserState) => {
  const type = {
    input: { action: "type", ref: "ref_7", text: state === "idle" ? "site permissions" : "site permis" },
    at: state === "idle" ? 15 : 14,
    url: DOCS,
    shot: state === "driving" ? "docsType" : "docsText",
  } as const
  const all: { input: Record<string, unknown>; at: number; url: string; shot: Shot; output?: string }[] = [
    { input: { action: "open_url", url: CODIUM }, at: 2, url: CODIUM, shot: "codium" },
    { input: { action: "resize", width: 768, height: 1024 }, at: 4, url: CODIUM, shot: "tablet" },
    { input: { action: "screenshot" }, at: 5, url: CODIUM, shot: "tablet" },
    { input: { action: "observe" }, at: 6, url: CODIUM, shot: "tablet", output: 'Controls:\nref_4 button "Max"\nref_7 searchbox (search) "Search docs"' },
    { input: { action: "click", ref: "ref_4" }, at: 9, url: CODIUM, shot: "tabletMax" },
    { input: { action: "open_tab", url: DOCS }, at: 12, url: DOCS, shot: "docs" },
    type,
  ]
  if (state === "empty") return []
  return state === "waiting" ? all.slice(0, 5) : all
}

const START = NOW - 4 * 60_000

function transcript(state: BrowserState, interacting = false, edited = false) {
  const user = "msg_3000_user"
  const assistant = "msg_3001_assistant"
  const model = { providerID: "vector-plan", modelID: "vector/codium-auto", variant: "medium" }
  // "control" is a run the user takes over: it is still on when the panel opens.
  const working = ["driving", "control", "waiting"].includes(state)
  const text = (id: string, messageID: string, value: string) => ({
    id,
    sessionID: TABLET_ID,
    messageID,
    type: "text",
    text: value,
  })
  // Waiting to click on the docs page, Vector has opened it already.
  const list = interacting ? calls("driving").slice(0, 6) : calls(state)
  const typed = state === "idle" ? "site permissions" : "site permis"
  const tools = list.map((call, index) => {
    const running = state === "driving" && index === list.length - 1
    return {
      id: `prt_b${index}`,
      sessionID: TABLET_ID,
      messageID: assistant,
      type: "tool",
      callID: `call_b${index}`,
      tool: "browser",
      state: running
        ? { status: "running", input: { ...call.input, text: "site permissions" }, time: { start: START + 13_000 } }
        : {
            status: "completed",
            input: call.input,
            output: call.output ?? "",
            title: String(call.input.action),
            metadata: { url: call.url, action: call.input.action },
            time: { start: START + call.at * 1000 - 500, end: START + call.at * 1000 },
            attachments: [
              {
                id: `prt_shot${index}`,
                sessionID: TABLET_ID,
                messageID: assistant,
                type: "file",
                mime: "image/svg+xml",
                filename: "vector-browser.png",
                url: picture(call.shot, typed),
              },
            ],
          },
    }
  })
  // The call the open question belongs to: asked for, not done.
  const pending = {
    id: "prt_b9",
    sessionID: TABLET_ID,
    messageID: assistant,
    type: "tool",
    callID: "call_b9",
    tool: "browser",
    state: { status: "running", input: interacting ? { action: "click", ref: "ref_7" } : { action: "open_tab", url: DOCS }, time: { start: START + (interacting ? 13_000 : 11_000) } },
  }
  return [
    {
      info: { id: user, sessionID: TABLET_ID, role: "user", time: { created: START }, summary: { diffs: edited ? EDITED : [] }, agent: "build", model },
      parts: [
        text(
          "prt_b_user",
          user,
          "Check that the Codium page reads well at tablet width, then find what our docs say about site permissions.",
        ),
      ],
    },
    {
      info: {
        id: assistant,
        sessionID: TABLET_ID,
        role: "assistant",
        time: { created: START + 500, ...(working ? {} : { completed: START + 16_000 }) },
        parentID: user,
        modelID: model.modelID,
        providerID: model.providerID,
        mode: "build",
        agent: "build",
        path: { cwd: SITE.directory, root: SITE.directory },
        cost: 0,
        tokens: { input: 100, output: 200, reasoning: 0, cache: { read: 0, write: 0 } },
      },
      parts: [
        text(
          "prt_a0",
          assistant,
          "I’ll open the Codium page at 768 px, check the plan cards, then look up site permissions in the docs.",
        ),
        ...tools.slice(0, 5),
        ...(tools.length > 0
          ? [text("prt_b4_said", assistant, "The Max and Ultra cards wrap their buttons at 768 px. Checking the docs next.")]
          : []),
        ...tools.slice(5),
        ...(state === "waiting" ? [pending] : []),
      ],
    },
  ]
}

const openTabs = (state: BrowserState, both: boolean): FakeTab[] => {
  const codium = { id: "tab_1", url: CODIUM, title: "Codium" }
  const docs = { id: "tab_2", url: DOCS, title: "Browser" }
  if (state === "empty") return []
  if (state === "waiting") return [codium]
  if (both) return [codium, docs]
  return state === "idle" ? [codium] : [docs]
}

// ---- The desktop ----

/** Runs in the page before the app: `window.api`'s browser half, over an element that stands in for the native view. */
function fakeDesktop(seed: { report: string; parts: boolean; card: boolean; back: boolean; redirects: string; landed: string; context: string; tabs: FakeTab[]; active: string; pages: Record<string, string> }) {
  type Listener<T> = (event: T) => void
  const pageListeners = new Set<Listener<unknown>>()
  const activityListeners = new Set<Listener<unknown>>()
  const sent: FakeCommand[] = []
  const now = { tabs: seed.tabs, active: seed.active, attached: false, visible: true, next: 10 }
  const front = () => now.tabs.find((tab) => tab.id === now.active)
  const view = () => {
    const found = document.getElementById("fake-native-view")
    if (found) return found
    const made = document.createElement("div")
    made.id = "fake-native-view"
    made.style.cssText =
      "position:fixed;z-index:2147483000;overflow:hidden;font-family:-apple-system,BlinkMacSystemFont,'SF Pro Text','Segoe UI Variable Text','Segoe UI',system-ui,sans-serif;font-size:13px;line-height:18px"
    // The app's sheets set text-rendering on every element; a native page has its own.
    const sheet = document.createElement("style")
    sheet.textContent = "#fake-native-view, #fake-native-view * { text-rendering: auto }"
    document.head.append(sheet)
    document.body.append(made)
    return made
  }
  const draw = () => {
    const tab = front()
    const el = view()
    el.style.display = now.attached && now.visible && tab?.url ? "block" : "none"
    const html = seed.pages[tab?.url ?? ""] ?? `<div style="position:absolute;inset:0;background:#fff"></div>`
    if (el.dataset.url !== tab?.url) {
      el.dataset.url = tab?.url ?? ""
      el.innerHTML = html
    }
  }
  const tell = () => {
    const tab = front()
    const activity = {
      contextId: seed.context,
      url: tab?.url ?? "",
      title: tab?.title ?? "",
      tabs: now.tabs.length,
      busy: false,
      shown: now.attached,
      closed: now.tabs.length === 0,
    }
    activityListeners.forEach((listener) => listener(activity))
    if (!now.attached || !tab) return
    const event = {
      contextId: seed.context,
      tabId: tab.id,
      url: tab.url,
      title: tab.title,
      canGoBack: seed.back,
      canGoForward: false,
      loading: false,
    }
    pageListeners.forEach((listener) => listener(event))
  }
  const act = (input: FakeCommand, vectors = false) => {
    if (input.command === "attach") {
      now.attached = true
      if (now.tabs.length === 0) {
        now.tabs = [{ id: "tab_0", url: "", title: "" }]
        now.active = "tab_0"
      }
    }
    if (input.command === "detach") now.attached = false
    if (input.command === "setVisible") now.visible = input.visible !== false
    if (input.command === "setBounds" && input.bounds && now.attached) {
      const { width, height } = input.bounds
      // The full view floats the chat over the page. The desktop stacks the two; here the page has to be drawn in the
      // panel to lie under it. It still stands exactly where the panel asked.
      const run = document.querySelector("[data-vxs-run]")
      const host = run?.querySelector<HTMLElement>('[data-vxs-browser] [data-slot="viewport"]') ?? document.body
      if (view().parentElement !== host) host.append(view())
      const from = run ? host.getBoundingClientRect() : { x: 0, y: 0 }
      const x = input.bounds.x - from.x
      const y = input.bounds.y - from.y
      view().style.position = run ? "absolute" : "fixed"
      view().style.zIndex = run ? "0" : "2147483000"
      Object.assign(view().style, { left: `${x}px`, top: `${y}px`, width: `${width}px`, height: `${height}px` })
    }
    // As the desktop: another site only when it is allowed, and the user's own page goes where the site sends it.
    const refused =
      !!input.url &&
      !["localhost", "127.0.0.1"].includes(new URL(input.url).hostname) &&
      !input.allowExternal
    const redirects = input.command === "openTab" && input.url === seed.redirects
    if (input.command === "openUrl" && now.tabs.length === 0) {
      now.active = `tab_${now.next++}`
      now.tabs = [{ id: now.active, url: "", title: "" }]
    }
    if (input.command === "openUrl" && input.url && !refused && !input.url.endsWith("/hangs"))
      now.tabs = now.tabs.map((tab) => (tab.id === now.active ? { ...tab, url: input.url!, title: "" } : tab))
    if (input.command === "openTab" && input.url && !refused) {
      now.active = `tab_${now.next++}`
      // A site that does not answer yet: its tab is in front, with no address.
      const url = input.url.endsWith("/hangs") ? "" : redirects ? seed.landed : input.url
      now.tabs = [...now.tabs, { id: now.active, url, title: "" }]
    }
    if (input.command === "switchTab" && input.tabId) now.active = input.tabId
    if (input.command === "setShared")
      now.tabs = now.tabs.map((tab) =>
        tab.id === (input.tabId ?? now.active) ? { ...tab, private: input.shared === false } : tab,
      )
    if (input.command === "closeTab") {
      now.tabs = now.tabs.filter((tab) => tab.id !== input.tabId)
      // As the desktop: a private page comes in front only when the user closed the one before it.
      if (!front()) now.active = now.tabs.filter((tab) => !vectors || !tab.private).at(-1)?.id ?? ""
      // With its last tab the browser is gone, and with it the panel it was drawn in.
      if (now.tabs.length === 0) now.attached = false
    }
    draw()
    if (["attach", "openUrl", "openTab", "switchTab", "closeTab", "reload"].includes(input.command ?? "") && !refused)
      // Told a moment later, as over IPC.
      setTimeout(tell, 0)
    return !refused
  }
  // The browser's own window: here only told of, as another window would be.
  const windowListeners = new Set<Listener<{ contextId: string; open: boolean }>>()
  const away = new Set<string>()
  const moved = (contextId: string, open: boolean) => {
    if (open === away.has(contextId)) return
    if (open) away.add(contextId)
    else away.delete(contextId)
    now.attached = false
    draw()
    windowListeners.forEach((listener) => listener({ contextId, open }))
  }
  const kept = { sites: ["vectordev.ai", "example.test"], remember: true }
  const parts = {
    browserWindow: {
      open: async (input: { contextId: string; route: string }) => {
        sent.push({ command: "window.open", ...input })
        moved(input.contextId, true)
      },
      close: async (contextId: string) => moved(contextId, false),
      list: async () => [...away],
      onChange: (listener: Listener<{ contextId: string; open: boolean }>) => {
        windowListeners.add(listener)
        return () => windowListeners.delete(listener)
      },
      showChat: async () => undefined,
      ...(seed.card ? { chatCard: async (input: FakeCommand) => void sent.push({ command: "card", ...input }) } : {}),
      onShow: () => () => undefined,
    },
    browserData: {
      sites: async () => ({ ...kept }),
      clear: async (site?: string) => {
        sent.push({ command: "data.clear", site })
        kept.sites = site ? kept.sites.filter((item) => item !== site) : []
        return { ...kept }
      },
      remember: async (on: boolean) => {
        sent.push({ command: "data.remember", on })
        kept.remember = on
        return { ...kept }
      },
    },
  }
  const inspectListeners = new Set<Listener<unknown>>()
  const inspectState = { issues: [] as unknown[] }
  const tellInspect = (event: object) =>
    inspectListeners.forEach((listener) => listener({ contextId: seed.context, ...event }))
  Object.assign(window, {
    __browser: {
      sent,
      /** What the desktop says of the element being picked, or of the page's errors. */
      inspect: (event: { type: string; issues?: unknown[] }) => {
        if (event.issues) inspectState.issues = event.issues
        tellInspect(event)
      },
      /** Vector's own command: it reaches the desktop without going through the panel. */
      agent: (input: FakeCommand) => act(input, true),
      /** Another session's Vector at work in a browser of its own: every window hears of it. */
      elsewhere: (url: string, busy: boolean) => {
        const contextId = "ses_elsewhere"
        activityListeners.forEach((listener) =>
          listener({ contextId, url, title: "Elsewhere", tabs: 3, busy, shown: false, closed: false }),
        )
        pageListeners.forEach((listener) =>
          listener({ contextId, tabId: "tab_1", url, title: "Elsewhere", canGoBack: true, canGoForward: true, loading: busy }),
        )
      },
      crash: () =>
        pageListeners.forEach((listener) =>
          listener({ contextId: seed.context, tabId: now.active, url: front()?.url ?? "", title: "", canGoBack: false, canGoForward: false, loading: false, crashed: true }),
        ),
      /** What the desktop says of the browser, with a tab count of the test's own. */
      activity: (tabs: number) =>
        activityListeners.forEach((listener) =>
          listener({ contextId: seed.context, url: front()?.url ?? "", title: "", tabs, busy: true, shown: true, closed: false }),
        ),
      view: () => {
        const rect = view().getBoundingClientRect()
        return { shown: view().style.display !== "none", x: rect.x, y: rect.y, width: rect.width, height: rect.height }
      },
    },
    api: {
      ...(window as { api?: object }).api,
      ...(seed.parts ? parts : {}),
      runBrowserAgent: async (input: FakeCommand) => {
        sent.push(input)
        const ok = act(input)
        const tab = front()
        if (input.url?.endsWith("/hangs")) return new Promise(() => {})
        return {
          ok,
          finalUrl: tab?.url ?? "",
          url: tab?.url ?? "",
          title: tab?.title ?? "",
          screenshotDataUrl:
            input.command === "takeScreenshot"
              ? "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg=="
              : "",
          tabs: input.command === "setVisible" ? undefined : now.tabs.map((item) => ({ ...item, active: item.id === now.active, loading: false })),
        }
      },
      previewInspect: async (input: { command: string; ids?: string[] }) => {
        sent.push({ ...input, command: `inspect.${input.command}` })
        if (input.command === "issues") tellInspect({ type: "issues", issues: inspectState.issues })
        if (input.command === "stopPick") tellInspect({ type: "stopped", reason: "user" })
        if (input.command === "clearIssues") {
          inspectState.issues = []
          tellInspect({ type: "issues", issues: [] })
        }
        if (input.command === "report") return { ok: true, text: seed.report }
        return { ok: true }
      },
      onPreviewInspect: (listener: Listener<unknown>) => {
        inspectListeners.add(listener)
        return () => inspectListeners.delete(listener)
      },
      onBrowserAgentPageEvent: (listener: Listener<unknown>) => {
        pageListeners.add(listener)
        return () => pageListeners.delete(listener)
      },
      onBrowserAgentActivity: (listener: Listener<unknown>) => {
        activityListeners.add(listener)
        return () => activityListeners.delete(listener)
      },
    },
  })
}

// ---- The scenario ----

const json = (route: Route, body: unknown) =>
  route.fulfill({
    status: 200,
    contentType: "application/json",
    headers: { "access-control-allow-origin": "*" },
    body: JSON.stringify(body),
  })
const data = (route: Route) =>
  route.request().method() === "GET" && ["fetch", "xhr"].includes(route.request().resourceType())
const directoryOf = (route: Route) => new URL(route.request().url()).searchParams.get("directory")

export default function scenario(options: BrowserOptions = {}): Scenario {
  const state = options.browser ?? "driving"
  const inner = baseScenario({ ...options, status: "idle" })
  const messages = inner.mock.pageMessages
  const session = {
    id: TABLET_ID,
    slug: "tablet",
    projectID: SITE.id,
    directory: SITE.directory,
    title: "Check the Codium page at tablet width",
    version: "dev",
    time: { created: START, updated: START },
  }
  const sessions = [...inner.mock.sessions, session]
  // The full view's board waits on the docs page, to click and type there; Browser A's waits to open it.
  const interacting = state === "waiting" && !!options.stage
  const docs = !!options.stage && (state === "idle" || state === "waiting")
  const tabs = docs ? openTabs("driving", false) : openTabs(state, options.tabs !== false)
  const typed = state === "idle" ? "site permissions" : "site permis"
  // The dev server answers once something is open on it, or once a test starts it.
  const server = { up: state !== "empty" }
  const encoded = base64Encode(SITE.directory)
  return {
    ...inner,
    directory: SITE.directory,
    sessionID: TABLET_ID,
    mock: {
      ...inner.mock,
      sessions,
      sessionStatus: {
        ...(inner.mock.sessionStatus as Record<string, unknown>),
        ...(["driving", "control", "waiting"].includes(state) ? { [TABLET_ID]: { type: "busy" } } : {}),
      },
      permissions: [
        ...(Array.isArray(inner.mock.permissions) ? inner.mock.permissions : []),
        ...(state === "waiting"
          ? [
              {
                id: "per_tablet",
                sessionID: TABLET_ID,
                permission: interacting ? "browser_interact" : "browser_external",
                patterns: ["https://vectordev.ai"],
                always: ["https://vectordev.ai"],
                metadata: { action: interacting ? "click" : "open_tab", url: DOCS },
                tool: { messageID: "msg_3001_assistant", callID: "call_b9" },
              },
            ]
          : []),
      ],
      pageMessages: (id, limit, before) =>
        id === TABLET_ID ? { items: transcript(state, interacting, options.edited) } : messages(id, limit, before),
      ...(options.edited ? { vcsDiff: EDITED } : {}),
      fileList: () => [{ name: "pnpm-lock.yaml", path: "pnpm-lock.yaml", absolute: `${SITE.directory}/pnpm-lock.yaml`, type: "file", ignored: false }],
      fileContent: (path) => ({
        type: "text",
        content: path === "package.json" ? JSON.stringify({ name: "vector-web", scripts: { dev: "astro dev", build: "astro build" } }) : "",
      }),
    },
    setup: async (page: Page, baseURL: string) => {
      await inner.setup?.(page, baseURL)
      await page.route(/\/session(?:\?|$)/, (route) => {
        if (!data(route)) return route.fallback()
        const directory = directoryOf(route)
        return json(route, directory ? sessions.filter((row) => row.directory === directory) : sessions)
      })
      await page.route(/\/path(?:\?|$)/, (route) => {
        const directory = directoryOf(route)
        if (!data(route) || !directory) return route.fallback()
        return json(route, { state: directory, config: directory, worktree: directory, directory, home: "/Users/you" })
      })
      // Starting the project's server, as the terminal does it.
      await page.route(/\/pty(?:\?|$)/, (route) => {
        if (route.request().method() !== "POST") return route.fallback()
        server.up = true
        return json(route, { id: "pty_site", title: "vector-web", command: "pnpm", args: ["run", "dev"], cwd: SITE.directory, status: "running", pid: 1 })
      })
      await page.route(/^http:\/\/localhost:\d+\//, (route) => {
        const url = new URL(route.request().url())
        if (url.origin === new URL(baseURL).origin) return route.fallback()
        return url.origin === DEV_SERVER && server.up ? route.fulfill({ status: 200, body: "" }) : route.abort()
      })
      await page.addInitScript(fakeDesktop, {
        card: options.chatCard === true,
        parts: options.desktopParts !== false,
        report: pageReport("errors", PreviewReport.errors(CODIUM, PAGE_ERRORS)),
        back: !options.stage,
        redirects: REDIRECTS,
        landed: LANDED,
        context: TABLET_ID,
        tabs,
        active: (state === "idle" ? tabs[0] : tabs.at(-1))?.id ?? "",
        pages: {
          [CODIUM]: codiumPage,
          [DOCS]: options.stage
            ? stagePage({
                typed: state !== "waiting",
                caret: state === "driving" || state === "control",
                driving: state === "driving",
              })
            : docsPage(typed, state === "driving", state === "driving" || state === "control"),
        },
      })
    },
    paths: { ...inner.paths, session: `/${encoded}/session/${TABLET_ID}`, "new-session": `/${encoded}/session` },
  }
}
