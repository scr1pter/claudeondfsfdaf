import { Computer } from "@vectordevai/schema/computer"
import { Hands } from "@vectordevai/schema/hands"
import { ComputerMainCopy } from "./main-copy"
import { ComputerOverlayLayout } from "./overlay-layout"

export * as ComputerOverlayPage from "./overlay-page"

// The glow, banner and agent cursor as self-contained pages for desktop main's overlay windows (section 1.5 D).
// Pages load no resources, carry one inline script and take plain view messages, never ComputerState: main builds
// the views with glowView and bannerView, so holder and queue titles, ask details and directories never reach an
// overlay. Every string a message carries is set with textContent or dataset. No `@/` imports: desktop main loads
// this file.

export const CSP = "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'"

/** `end` marks the Done or Stopped flash, after which a fade applies. */
export type GlowMessage = {
  type: "glow"
  variant: "working" | "background" | "dim"
  end: boolean
  reduceMotion: boolean
}

export type BannerButton = {
  action: Computer.OverlayAction
  label: string
  /** The ask this button answers. Stop never carries one. */
  requestID?: string
  /** Inert for LIMITS.askArmMs from when the page first shows this request; Resume for LIMITS.resumeArmMs. */
  arm?: boolean
  /** Ignores clicks the keyboard generates. */
  clickOnly?: boolean
  primary?: boolean
}

export type BannerMessage = {
  type: "banner"
  /** "end" is the Done or Stopped flash: the fixed sentence and the dot hide, so the banner never contradicts it. */
  tone: "working" | "ask" | "paused" | "end"
  line: string
  key: string
  waiting: string
  /** Signature only: what to do next, beside a pause the person made. */
  hint?: string
  /** Signature only: a banner taller than one row stands at the bottom, so its buttons keep to its last row. */
  up?: boolean
  buttons: BannerButton[]
  reduceMotion: boolean
}

/** A click ring or the ghost cursor, at a point in the cursor window's own logical points. */
export type CursorMessage = {
  type: "cursor"
  kind: "ring" | "ghost" | "hide"
  x: number
  y: number
  reduceMotion: boolean
}

/**
 * Fades the page out over LIMITS.overlayFadeMs, but only when the last view the page applied was an end view: a
 * banner with tone "end", a glow with `end`, or a cursor "hide". Any other view shows the page again and makes a later
 * fade a no-op, so a late fade from a run that ended cannot hide the next run's overlay (INV-T1).
 */
export type FadeMessage = { type: "fade" }

export type OverlayMessage = GlowMessage | BannerMessage | CursorMessage | FadeMessage

/**
 * `window.computerOverlay`, the banner preload's API (section 2.9). `onState` delivers BannerMessage views. `act`
 * resolves false when main refuses the action; the page then lets the same request be answered again.
 */
export type OverlayApi = {
  onState(cb: (message: OverlayMessage) => void): void | (() => void)
  act(action: Computer.OverlayAction, requestID?: string): Promise<boolean>
  hover(on: boolean): void
}

/** Every page builder takes an optional skin; without one, or with "classic", its output is byte for byte today's. */
export function glowStripPage(edge: ComputerOverlayLayout.Edge, skin?: Computer.Appearance) {
  return page({
    skin,
    root: `data-page="glow" data-edge="${edge}" data-variant="working"`,
    style: GLOW_STYLE + (skin === "signature" ? SIGNATURE_GLOW_STYLE : "") + `.layer { inset: ${INSET[edge]}; }`,
    body: `<div class="glow" aria-hidden="true"><div class="breathe"><div class="layer"></div></div></div>`,
  })
}

export function bannerPage(skin?: Computer.Appearance) {
  return page({
    skin,
    root: `data-page="banner" data-tone="working"`,
    style: skin === "signature" ? SIGNATURE_BANNER_STYLE : BANNER_STYLE,
    body: [
      `<div class="banner">`,
      `<span class="dot" aria-hidden="true"></span>`,
      `<div class="text">`,
      `<span class="title">${escape(Hands.BANNER)}</span>`,
      `<span class="line" role="status" aria-live="polite"></span>`,
      `</div>`,
      ...(skin === "signature" ? [`<span class="hint" hidden></span>`] : []),
      `<span class="waiting" hidden></span>`,
      `<kbd class="key" hidden></kbd>`,
      `<div class="buttons"></div>`,
      `</div>`,
    ].join(""),
  })
}

export function cursorPage(skin?: Computer.Appearance) {
  return page({
    skin,
    root: `data-page="cursor"`,
    style: skin === "signature" ? SIGNATURE_CURSOR_STYLE : CURSOR_STYLE,
    body: [
      `<div class="ring" aria-hidden="true"><i></i><i></i><i></i></div>`,
      `<div class="ghost" aria-hidden="true">`,
      skin === "signature"
        ? SIGNATURE_ARROW
        : `<svg class="arrow" viewBox="0 0 16 22" width="16" height="22"><path d="M1.5 1.5v16l4.2-4 2.9 6.6 2.6-1.1-2.8-6.4h6z" fill="#8b5cf6" stroke="#fff" stroke-width="1.4" stroke-linejoin="round"/></svg>`,
      `<span class="tag">Vector</span>`,
      `</div>`,
    ].join(""),
  })
}

/** The glow: dimmed and still while paused or in a handoff, lighter and slower in background mode. */
export function glowView(state: Computer.ComputerState): GlowMessage | undefined {
  if (state.backend === "remote" || !TONE[state.phase]) return undefined
  return {
    type: "glow",
    variant:
      state.phase === "paused" || state.phase === "handoff"
        ? "dim"
        : state.mode === "background"
          ? "background"
          : "working",
    end: state.phase === "done" || state.phase === "stopped",
    reduceMotion: state.reduceMotion,
  }
}

/**
 * The banner, built only from Vector's own fields: phase, mode, backend, step, the pause, the secure-input app, the
 * app in use, the open ask's id, kind and title, the queue's length, the stop keys and reduced motion.
 */
export function bannerView(state: Computer.ComputerState, skin?: Computer.Appearance): BannerMessage | undefined {
  const tone = TONE[state.phase]
  if (state.backend === "remote" || !tone) return undefined
  if (state.phase === "done" || state.phase === "stopped")
    return {
      type: "banner",
      tone: "end",
      line: ComputerMainCopy.bannerEnd({ reason: state.phase, problem: state.problem }),
      key: "",
      waiting: "",
      buttons: [],
      reduceMotion: state.reduceMotion,
    }
  const ask = state.phase === "asking" || state.phase === "handoff" || state.phase === "paused" ? state.ask : undefined
  const buttons = ask ? ASK_BUTTONS[ask.kind](ask.requestID) : controls(state)
  return {
    type: "banner",
    // Signature draws a wait on two lines, as a question, because its reason is what the person looks for.
    tone: ask || (skin === "signature" && state.phase === "waiting") ? "ask" : tone,
    line: statusLine(state, ask),
    key: keyHint(state),
    waiting: state.queue.length ? ComputerMainCopy.queued({ count: state.queue.length }) : "",
    // Only beside Resume itself: another button may stand in its place, such as the mouse and keyboard check.
    ...(skin === "signature" &&
    (state.pause === "input" || state.pause === "button") &&
    buttons.some((button) => button.action === "resume")
      ? { hint: ComputerMainCopy.resumeWhenDone() }
      : {}),
    // Stop is in every active phase and is never bound to a request, armed or click-only (INV-R1).
    buttons: [...buttons, STOP],
    reduceMotion: state.reduceMotion,
  }
}

/**
 * How wide the banner asks to be. Signature draws 560 px, which fits its own words; an ask, a wait, a queue, work
 * behind other windows and a pause with a longer reason keep the full width, so no reason or question loses room.
 */
export function bannerWidth(state: Computer.ComputerState, skin?: Computer.Appearance) {
  const short =
    skin === "signature" &&
    !state.ask &&
    !state.queue.length &&
    state.phase !== "waiting" &&
    state.mode === "foreground" &&
    (state.phase !== "paused" || state.pause === "input" || state.pause === "button")
  return short ? ComputerOverlayLayout.BANNER.signature : ComputerOverlayLayout.BANNER.max
}

/**
 * How tall the banner has to be for its question to be read whole: one row as drawn, and 15 px for each further line.
 * Desktop main cannot measure text, so the widths err on the large side for every system font; a line too many only
 * leaves some room. Only Signature grows; today's banner keeps its one line.
 */
export function bannerHeight(state: Computer.ComputerState, width: number, skin?: Computer.Appearance) {
  const view = skin === "signature" ? bannerView(state, skin) : undefined
  if (view?.type !== "banner" || view.tone !== "ask") return ComputerOverlayLayout.BANNER.height
  // The parts of SIGNATURE_BANNER_STYLE beside the text: borders and padding, the dot, the buttons and the key.
  const wide = width >= ComputerOverlayLayout.BANNER.max
  const buttons = view.buttons.reduce((total, button) => total + textWidth(button.label) * 1.1 + 30, 4)
  const room = width - 38 - buttons - (wide && view.key ? textWidth(view.key) + 22 : 0)
  const queue = wide && view.waiting ? textWidth(view.waiting) + 10 : 0
  if (lineCount(view.line, room - queue) === 1) return ComputerOverlayLayout.BANNER.height
  // A taller banner leaves the queue's count out, which may bring the question back to one line.
  return ComputerOverlayLayout.BANNER.height + Math.max(1, lineCount(view.line, Math.max(48, room)) - 1) * 15
}

/** Lines of 12 px text in `room` px, broken between words, and inside a word only when it is longer than a line. */
function lineCount(text: string, room: number) {
  return text.split(/\s+/).reduce(
    (at, word) => {
      const size = textWidth(word)
      const joined = at.used ? at.used + 5 + size : size
      if (joined <= room) return { lines: at.lines, used: joined }
      const start = at.used ? at.lines + 1 : at.lines
      if (size <= room) return { lines: start, used: size }
      return [...word].reduce(
        (line, char) => {
          const next = line.used + charWidth(char)
          return next <= room ? { lines: line.lines, used: next } : { lines: line.lines + 1, used: charWidth(char) }
        },
        { lines: start, used: 0 },
      )
    },
    { lines: 1, used: 0 },
  ).lines
}

function textWidth(text: string) {
  return [...text].reduce((total, char) => total + charWidth(char), 0)
}

// Everyday signs, a Mac's keys, Greek, Cyrillic, Hebrew, Devanagari, Thai, Vietnamese, Chinese, Japanese and Korean.
const EVERYDAY =
  /[\u00a1-\u00bf\u0370-\u03ff\u0400-\u045f\u05d0-\u05ea\u0900-\u097f\u0e00-\u0e59\u1e00-\u1eff\u2010-\u2027‹›€←-↓⇧⌃⌘⌥\u3001-\u301f\u3041-\u31ff\u3400-\u9fff\uac00-\ud7a3\uff00-\uffef]/

/** At least as wide as the character is at 12 px in the system fonts of macOS and Windows. */
function charWidth(char: string) {
  if (/[ .,:;'!|()\-fijlrt]/.test(char)) return 5
  if (/[aceksvxyz“”‘’]/.test(char)) return 6.8
  if (/[bdghnopqu0-9]/.test(char)) return 7.6
  if (/[mwMW@%&ÆæŒœŴŵ]/.test(char)) return 12
  if (/[BCEFJKLPRSTVXYZ]/.test(char)) return 8.6
  if (/[\u0021-\u007eÀ-ıĴ-ſ]/.test(char)) return 10
  if (EVERYDAY.test(char)) return 14
  if (/[\u0620-\u06ff]|\p{Extended_Pictographic}/u.test(char)) return 18
  // One Arabic sign is a whole sentence, and one cuneiform sign can be a whole word.
  if (/[\ufdfd\u{12000}-\u{1254f}]/u.test(char)) return 150
  // Any other character may be as wide as the widest there are, such as the three-em dash.
  return 36
}

/** A script for `webContents.executeJavaScript` that hands `message` to the page as a same-window message. */
export function messageScript(message: OverlayMessage) {
  return `window.postMessage(${json(message)}, "*")`
}

/** Keep the glow's layout at its visible strip size when a native container is larger. */
export function glowSizeScript(size: Pick<ComputerOverlayLayout.Rect, "width" | "height">) {
  if (![size.width, size.height].every((value) => Number.isSafeInteger(value) && value > 0 && value <= 1_000_000))
    throw new Error("The computer glow size is invalid.")
  return `(() => { const glow = document.querySelector(".glow"); if (!glow) return; glow.style.width = "${size.width}px"; glow.style.height = "${size.height}px"; glow.style.right = "auto"; glow.style.bottom = "auto"; })()`
}

/** A page as a data URL. Base64, because a `#` in a CSS colour would end a plain data URL. */
export function pageUrl(html: string) {
  const binary = Array.from(new TextEncoder().encode(html), (byte) => String.fromCharCode(byte)).join("")
  return `data:text/html;charset=utf-8;base64,${btoa(binary)}`
}

type Ask = NonNullable<Computer.ComputerState["ask"]>

const labels = ComputerMainCopy.labels

const TONE = {
  off: undefined,
  setup: undefined,
  ready: undefined,
  working: "working",
  waiting: "working",
  asking: "ask",
  handoff: "ask",
  paused: "paused",
  done: "end",
  stopped: "end",
} as const satisfies Record<Computer.ComputerPhase, BannerMessage["tone"] | undefined>

const STOP: BannerButton = { action: "stop", label: labels.stop }

// The banner never offers Always allow (INV-C4). Sensitive asks answer only to pointer clicks, as in the dock (D4).
// Each button that lets Vector go on is inert at first: it can take the place of Take over under a hand on its way there.
const ASK_BUTTONS = {
  app: (requestID) => [
    { action: "deny", label: labels.deny, requestID },
    { action: "allow", label: labels.allow, requestID, arm: true, primary: true },
  ],
  sensitive: (requestID) => [
    { action: "deny", label: labels.deny, requestID, clickOnly: true },
    { action: "allow", label: labels.allowOnce, requestID, arm: true, clickOnly: true, primary: true },
  ],
  handoff: (requestID) => [{ action: "continue", label: labels.continue, requestID, arm: true, primary: true }],
  check_in: (requestID) => [{ action: "keep-going", label: labels.keepGoing, requestID, arm: true, primary: true }],
  pointer: (requestID) => [
    { action: "hand-over", label: labels.handOver, requestID, arm: true, primary: true },
    { action: "not-now", label: labels.notNow, requestID },
  ],
} satisfies Record<Computer.AskKind, (requestID: string) => BannerButton[]>

function statusLine(state: Computer.ComputerState, ask: Ask | undefined) {
  if (ask) return ask.title || (ask.kind === "handoff" ? labels.yourTurn : labels.needsYou)
  if (state.phase === "handoff") return labels.yourTurn
  if (state.phase === "asking") return labels.needsYou
  if (state.phase === "paused")
    return state.pause ? ComputerMainCopy.pause({ reason: state.pause, app: state.secureInputHolder }) : labels.paused
  const app = state.apps.at(-1)?.name
  return state.step || (app ? ComputerMainCopy.working({ app }) : labels.working)
}

// Esc only while it stops Hands: the foreground working phase (INV-T7). Otherwise the chord, which works in every phase.
function keyHint(state: Computer.ComputerState) {
  const platform = state.backend === "local-windows" ? "windows" : "macos"
  if (state.escStops && state.phase === "working" && state.mode === "foreground")
    return ComputerMainCopy.chord(Hands.STOP_KEY, platform)
  const chord = state.stopChord || (platform === "windows" ? Hands.STOP_CHORD.win32 : Hands.STOP_CHORD.darwin)
  return ComputerMainCopy.chord(chord, platform)
}

// A pointer wait without its ask has no request to answer, so only Stop; the away pause's Resume reads Keep going.
function controls(state: Computer.ComputerState): BannerButton[] {
  if (state.phase === "paused") {
    if (state.pause === "pointer") return []
    // Resume comes back by itself once the check has passed; the person still presses it.
    if (state.problem === "input_check") return [{ action: "check-input", label: labels.checkInput, primary: true }]
    return [
      { action: "resume", label: state.pause === "away" ? labels.keepGoing : labels.resume, arm: true, primary: true },
    ]
  }
  if ((state.phase === "working" || state.phase === "waiting") && state.mode === "foreground")
    return [{ action: "takeover", label: labels.takeOver }]
  return []
}

function page(input: { root: string; style: string; body: string; skin?: Computer.Appearance }) {
  return [
    `<!doctype html>`,
    `<html lang="en" ${input.root}>`,
    `<head>`,
    `<meta charset="utf-8">`,
    `<meta http-equiv="Content-Security-Policy" content="${CSP}">`,
    `<style>${BASE_STYLE}\n${input.style}</style>`,
    `</head>`,
    `<body>${input.body}<script>${script(input.skin)}</script></body>`,
    `</html>`,
  ].join("\n")
}

function escape(text: string) {
  return text.replace(/[&<>"']/g, (char) => `&#${char.charCodeAt(0)};`)
}

// JSON that is also safe inside an inline script and a JavaScript string: no `<`, line or paragraph separators.
function json(value: unknown) {
  return JSON.stringify(value)
    .replace(/</g, "\\u003c")
    .replace(/\u2028/g, "\\u2028")
    .replace(/\u2029/g, "\\u2029")
}

const FONT = `-apple-system, BlinkMacSystemFont, "Segoe UI", system-ui, sans-serif`

const BASE_STYLE = [
  `html, body { margin: 0; padding: 0; width: 100%; height: 100%; overflow: hidden; background: transparent; }`,
  `body { font: 500 13px/1.2 ${FONT}; -webkit-font-smoothing: antialiased; transition: opacity ${Computer.LIMITS.overlayFadeMs}ms ease-out; }`,
  `[data-out] body { opacity: 0; }`,
].join("\n")

// Each strip draws the screen's whole edge glow: the layer runs 400 px past the strip on the three sides that are not
// the screen's edge, so the inset shadows show only along that edge, and the corners match the neighbouring strips.
const INSET = {
  top: "0 0 -400px 0",
  right: "-400px 0 -400px -400px",
  bottom: "-400px 0 0 0",
  left: "-400px -400px -400px 0",
} satisfies Record<ComputerOverlayLayout.Edge, string>

// Only opacity animates. Dim wins over reduced motion: a paused run reads 38% whatever the motion setting.
const GLOW_STYLE = [
  `* { pointer-events: none; user-select: none; -webkit-user-select: none; }`,
  `.glow { position: fixed; inset: 0; overflow: hidden; opacity: 1; }`,
  `.breathe { position: absolute; inset: 0; animation: vector-breathe 2.8s ease-in-out infinite; }`,
  `.layer { position: absolute; box-shadow: inset 0 0 0 2px rgb(184 146 255 / 90%), inset 0 0 18px rgb(139 92 246 / 55%), inset 0 0 60px rgb(102 51 204 / 28%); }`,
  `@keyframes vector-breathe { 0%, 100% { opacity: 1; } 50% { opacity: 0.72; } }`,
  `[data-variant="background"] .glow { opacity: 0.6; }`,
  `[data-variant="background"] .breathe { animation-duration: 4.2s; }`,
  `@media (prefers-reduced-motion: reduce) { .breathe { animation: none; opacity: 0.9; } }`,
  `[data-reduce-motion] .breathe { animation: none; opacity: 0.9; }`,
  `[data-variant="dim"] .glow { opacity: 0.38; }`,
  `[data-variant="dim"] .breathe { animation: none; opacity: 1; }`,
  // A Windows contrast theme drops every shadow, and the glow is one: nothing would show that Hands is at work.
  `@media (forced-colors: active) { .layer { forced-color-adjust: none; } }`,
  ``,
].join("\n")

// The fixed sentence sits above the step in one column that takes the width the controls leave, so neither row can
// squeeze the other to nothing. A banner narrower than the full width drops the key hint and the waiting chip, so both
// rows keep room beside Deny, Allow once and Stop at the 420 px minimum; Stop is always there.
const BANNER_STYLE = [
  `.banner { box-sizing: border-box; display: flex; align-items: center; gap: 8px; width: 100vw; height: 40px; padding: 0 5px 0 14px; border: 1px solid rgb(139 92 246 / 70%); border-radius: 20px; background: rgb(18 13 29 / 92%); color: #f4f0ff; user-select: none; -webkit-user-select: none; }`,
  `.dot { flex: none; width: 8px; height: 8px; border-radius: 50%; background: #b892ff; }`,
  `[data-tone="paused"] .dot { background: #9a93a8; }`,
  `.text { flex: 1 1 0; min-width: 0; display: flex; flex-direction: column; justify-content: center; }`,
  `.title, .line { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }`,
  `.title { font-weight: 600; line-height: 16px; }`,
  `.line { font-size: 12px; line-height: 15px; color: rgb(244 240 255 / 62%); }`,
  `[data-tone="end"] .dot, [data-tone="end"] .title { display: none; }`,
  `[data-tone="end"] .line { color: #f4f0ff; font-size: 13px; font-weight: 600; }`,
  `.waiting { flex: 0 1 auto; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; padding: 3px 8px; border-radius: 10px; background: rgb(139 92 246 / 28%); font-size: 12px; }`,
  `.key { flex: none; padding: 2px 6px; border: 1px solid rgb(255 255 255 / 22%); border-radius: 5px; font: inherit; font-size: 12px; color: rgb(244 240 255 / 78%); white-space: nowrap; }`,
  `@media (max-width: ${ComputerOverlayLayout.BANNER.max - 1}px) { .waiting, .key { display: none; } }`,
  `[hidden] { display: none !important; }`,
  `.buttons { flex: none; display: flex; gap: 6px; }`,
  `button { position: relative; overflow: hidden; height: 28px; padding: 0 12px; border: 1px solid rgb(255 255 255 / 18%); border-radius: 14px; background: rgb(255 255 255 / 8%); color: inherit; font: inherit; white-space: nowrap; cursor: default; }`,
  `button[data-tone="primary"] { background: rgb(255 255 255 / 16%); }`,
  `button[data-tone="stop"] { border-color: #a78bfa; background: #7c3aed; color: #fff; }`,
  `button:disabled { color: rgb(244 240 255 / 45%); }`,
  `button:focus-visible { outline: 2px solid #b892ff; outline-offset: 1px; }`,
  `button[data-arming]::after { content: ""; position: absolute; left: 0; right: 0; bottom: 0; height: 2px; background: #b892ff; animation: vector-arm var(--arm, ${Computer.LIMITS.askArmMs}ms) linear both; }`,
  `@keyframes vector-arm { from { opacity: 1; } to { opacity: 0; } }`,
  `@media (prefers-reduced-motion: reduce) { button[data-arming]::after { display: none; } }`,
  `[data-reduce-motion] button[data-arming]::after { display: none; }`,
].join("\n")

// The ripple is three still circles whose opacity runs in turn; with reduced motion one circle shows, still.
const CURSOR_STYLE = [
  `* { pointer-events: none; user-select: none; -webkit-user-select: none; }`,
  `.ring, .ghost { position: fixed; left: 0; top: 0; display: none; transform: translate(var(--x, 0px), var(--y, 0px)); }`,
  `[data-ring] .ring, [data-ghost] .ghost { display: block; }`,
  `.ring i { position: absolute; border: 2px solid #8b5cf6; border-radius: 50%; opacity: 0; animation: vector-ripple 500ms ease-out both; }`,
  `.ring i:nth-child(1) { left: -8px; top: -8px; width: 12px; height: 12px; }`,
  `.ring i:nth-child(2) { left: -16px; top: -16px; width: 28px; height: 28px; animation-delay: 100ms; }`,
  `.ring i:nth-child(3) { left: -24px; top: -24px; width: 44px; height: 44px; animation-delay: 200ms; }`,
  `@keyframes vector-ripple { 0% { opacity: 0; } 25% { opacity: 1; } 100% { opacity: 0; } }`,
  `.ghost { transition: transform 240ms ease-out; }`,
  `.arrow { display: block; }`,
  `.tag { position: absolute; left: 14px; top: 18px; padding: 2px 6px; border-radius: 6px; background: #7c3aed; color: #fff; font-size: 11px; white-space: nowrap; }`,
  `@media (prefers-reduced-motion: reduce) { .ghost { transition: none; } .ring i { animation: none; opacity: 0; } .ring i:first-child { opacity: 1; } }`,
  `[data-reduce-motion] .ghost { transition: none; }`,
  `[data-reduce-motion] .ring i { animation: none; opacity: 0; }`,
  `[data-reduce-motion] .ring i:first-child { opacity: 1; }`,
].join("\n")

// The signature skin (Commands board, state=running and mode=alongside). The glow keeps today's shadows and motion; the
// board only asks for a brighter still glow in background mode when motion is reduced.
const SIGNATURE_GLOW_STYLE = [
  `@media (prefers-reduced-motion: reduce) { [data-variant="background"] .glow { opacity: 1; } }`,
  `[data-reduce-motion][data-variant="background"] .glow { opacity: 1; }`,
  ``,
].join("\n")

// One row: the fixed sentence, then the step. An open ask keeps today's two rows, because its sentence has to stay
// readable beside Deny, Allow once and Stop. In a pause the reason takes the sentence's place and the hint the step's.
// Every width but the drawn 560 and the full 640 comes from a screen that has no room for them.
const NARROW = `@media (max-width: ${ComputerOverlayLayout.BANNER.signature - 1}px), (min-width: ${ComputerOverlayLayout.BANNER.signature + 1}px) and (max-width: ${ComputerOverlayLayout.BANNER.max - 1}px)`

const SIGNATURE_BANNER_STYLE = [
  `.banner { box-sizing: border-box; display: flex; align-items: center; gap: 10px; width: 100vw; height: 40px; padding: 0 6px 0 14px; border: 1px solid rgb(184 146 255 / 55%); border-radius: 20px; background: rgb(18 13 29 / 92%); color: #ecebef; user-select: none; -webkit-user-select: none; }`,
  `.dot { flex: none; width: 6px; height: 6px; border-radius: 50%; background: #b892ff; animation: vector-breath 1.6s ease-in-out infinite; }`,
  `@keyframes vector-breath { 0%, 100% { opacity: 1; } 50% { opacity: 0.55; } }`,
  `[data-tone="paused"] .dot { animation: none; }`,
  `.text { flex: 1 1 0; min-width: 0; display: flex; align-items: center; gap: 10px; }`,
  `.title, .line, .hint { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }`,
  `.title { flex: none; font: 500 13px/18px ${FONT}; }`,
  `.line, .hint { min-width: 0; font: 400 12px/16px ${FONT}; color: #a9a7b0; }`,
  `.line { flex: 1 1 0; }`,
  `[data-tone="paused"] .title, [data-tone="end"] .title, [data-tone="end"] .dot { display: none; }`,
  `[data-tone="paused"] .text { flex: 0 1 auto; }`,
  `[data-tone="paused"] .line, [data-tone="end"] .line { flex: 0 1 auto; font: 500 13px/18px ${FONT}; color: #ecebef; }`,
  `[data-tone="paused"] .buttons { margin-left: auto; }`,
  // Where a question is still taller than its window, `safe` keeps its start and cuts its end.
  `[data-tone="ask"] .text { align-self: stretch; flex-direction: column; align-items: stretch; justify-content: safe center; gap: 0; }`,
  `[data-tone="ask"] .title { line-height: 16px; }`,
  `[data-tone="ask"] .line { flex: none; line-height: 15px; }`,
  // A question is never cut: it wraps, main makes the window as tall as it needs (bannerHeight), and everything beside
  // it stays in the row it is in when the question fits on one line.
  `[data-tone="ask"] .banner { height: 100vh; }`,
  `[data-tone="ask"] .line { white-space: normal; overflow-wrap: anywhere; }`,
  `[data-tone="ask"] :is(.dot, .waiting, .key, .buttons) { align-self: flex-start; }`,
  `[data-tone="ask"] .dot { margin-block: 16px; }`,
  `[data-tone="ask"] .waiting { margin-block: 12px; }`,
  `@media (min-height: ${ComputerOverlayLayout.BANNER.height + 1}px) { [data-tone="ask"] .waiting { display: none; } }`,
  `[data-tone="ask"] .key { margin-block: 10px; }`,
  `[data-tone="ask"] .buttons { margin-block: 7px; }`,
  `[data-tone="ask"][data-up] :is(.dot, .waiting, .key, .buttons) { align-self: flex-end; }`,
  `.waiting { flex: none; font: 400 11px/14px ${FONT}; color: #a9a7b0; white-space: nowrap; }`,
  // With a queue the reason goes under the title, as a question does, so both can be read.
  `[data-tone="working"] .banner:has(.waiting:not([hidden])) .text { flex-direction: column; align-items: stretch; justify-content: center; gap: 0; }`,
  `[data-tone="working"] .banner:has(.waiting:not([hidden])) .title { line-height: 16px; }`,
  `[data-tone="working"] .banner:has(.waiting:not([hidden])) .line { flex: none; line-height: 15px; }`,
  `.key { box-sizing: border-box; flex: none; display: inline-flex; align-items: center; height: 18px; padding: 0 5px; border: 1px solid rgb(255 255 255 / 16%); border-radius: 4px; font: 400 11px/14px ${FONT}; color: #a9a7b0; white-space: nowrap; }`,
  `[data-tone="paused"] .key { display: none; }`,
  `@media (max-width: ${ComputerOverlayLayout.BANNER.signature - 1}px) { .waiting, .key { display: none; } }`,
  // On a screen too narrow for the drawn width or for the full one, both lines get the room.
  `${NARROW} { [data-tone="working"] .text { flex-direction: column; align-items: stretch; justify-content: center; gap: 0; } [data-tone="working"] .title { line-height: 16px; } [data-tone="working"] .line { flex: none; line-height: 15px; } [data-tone="paused"] .line { font-size: 12px; } .hint { display: none; } }`,
  // Where the screen is too narrow for the full width, a question keeps the room of the count and the key, as today.
  `@media (max-width: ${ComputerOverlayLayout.BANNER.max - 1}px) { [data-tone="ask"] .waiting, [data-tone="ask"] .key { display: none; } }`,
  `[hidden] { display: none !important; }`,
  `.buttons { flex: none; display: flex; gap: 10px; }`,
  `[data-tone="ask"] .buttons { gap: 6px; }`,
  `button { box-sizing: border-box; position: relative; overflow: hidden; height: 24px; padding: 0 10px; border: 1px solid rgb(255 255 255 / 18%); border-radius: 7px; background: transparent; color: #ecebef; font: 500 12px/16px ${FONT}; white-space: nowrap; cursor: default; }`,
  `button:hover { background: rgb(255 255 255 / 4.5%); }`,
  `button[data-tone="primary"] { padding: 0 12px; border: 0; background: #ecebef; color: #161519; font-weight: 600; }`,
  `button[data-tone="primary"]:hover { background: #fff; }`,
  `button[data-tone="stop"] { padding: 0 12px; border: 0; background: #7c5ce6; color: #fff; font-weight: 600; }`,
  `button[data-tone="stop"]:hover { background: #8868ec; }`,
  `button:disabled { border: 1px solid rgb(255 255 255 / 18%); background: transparent; color: rgb(236 235 239 / 45%); }`,
  `button:focus-visible { outline: 2px solid #b892ff; outline-offset: 1px; }`,
  `button[data-arming]::after { content: ""; position: absolute; left: 0; right: 0; bottom: 0; height: 2px; background: #b892ff; animation: vector-arm var(--arm, ${Computer.LIMITS.askArmMs}ms) linear both; }`,
  `@keyframes vector-arm { from { opacity: 1; } to { opacity: 0; } }`,
  `@media (prefers-reduced-motion: reduce) { .dot { animation: none; } button[data-arming]::after { display: none; } }`,
  `[data-reduce-motion] .dot { animation: none; }`,
  `[data-reduce-motion] button[data-arming]::after { display: none; }`,
  // A contrast theme paints every background alike. An outline takes no room, so the widths stay as measured.
  `@media (forced-colors: active) { .dot { forced-color-adjust: none; } button:is([data-tone="primary"], [data-tone="stop"]) { outline: 1px solid ButtonBorder; outline-offset: -1px; } }`,
].join("\n")

// The board's ring grows from 8 to 32 px as it fades. Only opacity may animate in an overlay, so three still rings run
// in turn, as today's do.
const SIGNATURE_CURSOR_STYLE = [
  CURSOR_STYLE,
  `.ring i { border: 1.5px solid #a58cf2; box-sizing: border-box; }`,
  `.ring i:nth-child(1) { left: -4px; top: -4px; width: 8px; height: 8px; }`,
  `.ring i:nth-child(2) { left: -10px; top: -10px; width: 20px; height: 20px; }`,
  `.ring i:nth-child(3) { left: -16px; top: -16px; width: 32px; height: 32px; }`,
  `.tag { left: 14px; top: 16px; padding: 1px 4px; border-radius: 4px; background: #7c5ce6; font: 600 10px/12px ${FONT}; }`,
].join("\n")

const SIGNATURE_ARROW = `<svg class="arrow" viewBox="0 0 14 14" width="14" height="14"><path d="M2 1.5l9.5 5.2-4.1 1.1-1.9 4z" fill="#a58cf2" stroke="#fff" stroke-width="1.2" stroke-linejoin="round"/></svg>`

const SIGNATURE_HINT = `
  put(parts.hint, text(message.hint));
  parts.hint.hidden = !parts.hint.textContent;
  root.toggleAttribute("data-up", message.up === true);`

// One script for every page of a skin. It accepts a message only from its own window or the banner preload, ignores anything
// malformed, writes strings only with textContent and dataset, booleans with disabled and hidden, and finite numbers
// as CSS custom properties. The arm window runs on the monotonic clock, so a wall-clock step in either direction
// cannot shorten or extend it. A fade applies only right after an end view, so a late fade from a run that ended
// cannot hide the next run's views. The script holds no comments: the pages' "no URL" check forbids `//`.
const script = (skin?: Computer.Appearance) => `(() => {
"use strict";
const LIMITS = ${json({ askArmMs: Computer.LIMITS.askArmMs, resumeArmMs: Computer.LIMITS.resumeArmMs, overlayFadeMs: Computer.LIMITS.overlayFadeMs })};
const ACTIONS = ${json(Computer.OverlayAction.literals)};
const STOP = ${json(labels.stop)};
const RING_MS = 700;
const root = document.documentElement;
const page = root.dataset.page;
const find = (name) => document.querySelector("." + name);
const parts = { line: find("line"), waiting: find("waiting"), key: find("key"), buttons: find("buttons")${skin === "signature" ? `, hint: find("hint")` : ""} };
const seen = new Map();
const latched = new Set();
let shown = [];
let signature = "";
let armTimer = 0;
let ringTimer = 0;
const flag = (name, value) => {
  if (value) root.dataset[name] = "";
  else delete root.dataset[name];
};
const text = (value) => (typeof value === "string" ? value : "");
const finite = (value) => typeof value === "number" && Number.isFinite(value);
const put = (node, value) => {
  if (node.textContent !== value) node.textContent = value;
};
const glow = (message) => {
  if (!["working", "background", "dim"].includes(message.variant)) return false;
  root.dataset.variant = message.variant;
  return true;
};
const valid = (button) =>
  !!button &&
  typeof button === "object" &&
  ACTIONS.includes(button.action) &&
  typeof button.label === "string" &&
  button.label !== "" &&
  (button.requestID === undefined || (typeof button.requestID === "string" && button.requestID !== ""));
const banner = (message) => {
  if (!["working", "ask", "paused", "end"].includes(message.tone) || !Array.isArray(message.buttons)) return false;
  root.dataset.tone = message.tone;
  put(parts.line, text(message.line));${skin === "signature" ? SIGNATURE_HINT : ""}
  for (const name of ["waiting", "key"]) {
    put(parts[name], text(message[name]));
    parts[name].hidden = !parts[name].textContent;
  }
  buttons(message.buttons.filter(valid));
  return true;
};
const buttons = (list) => {
  const next = JSON.stringify(
    list.map((button) => [button.action, button.label, button.requestID, button.arm === true, button.clickOnly === true, button.primary === true]),
  );
  if (next !== signature) {
    signature = next;
    shown = list.map(make);
    const ids = new Set(shown.map((entry) => entry.id));
    for (const id of seen.keys()) if (!ids.has(id)) seen.delete(id);
    for (const id of latched) if (!ids.has(id)) latched.delete(id);
    parts.buttons.replaceChildren(...shown.map((entry) => entry.node));
  }
  arm();
};
const make = (button) => {
  const stop = button.action === "stop";
  const id = stop ? undefined : button.requestID;
  if (id !== undefined && !seen.has(id)) seen.set(id, performance.now());
  const entry = {
    node: document.createElement("button"),
    action: button.action,
    id,
    arm: !stop && button.arm === true,
    clickOnly: !stop && button.clickOnly === true,
    since: id === undefined ? performance.now() : seen.get(id),
  };
  entry.node.type = "button";
  entry.node.textContent = button.label;
  entry.node.dataset.action = button.action;
  if (stop) entry.node.dataset.tone = "stop";
  else if (button.primary === true) entry.node.dataset.tone = "primary";
  entry.node.addEventListener("click", (event) => press(entry, event));
  return entry;
};
const arm = () => {
  clearTimeout(armTimer);
  const now = performance.now();
  let next = 0;
  for (const entry of shown) {
    const hold = entry.action === "resume" ? LIMITS.resumeArmMs : LIMITS.askArmMs;
    const wait = entry.arm ? Math.max(0, entry.since + hold - now) : 0;
    entry.node.disabled = wait > 0 || (entry.id !== undefined && latched.has(entry.id));
    if (wait > 0 && entry.node.dataset.arming === undefined) {
      entry.node.style.setProperty("--arm", wait + "ms");
      entry.node.dataset.arming = "";
    }
    if (wait === 0) delete entry.node.dataset.arming;
    if (wait > 0 && (next === 0 || wait < next)) next = wait;
  }
  if (next > 0) armTimer = setTimeout(arm, next);
};
const release = (id) => {
  if (id !== undefined && latched.delete(id)) arm();
};
const press = (entry, event) => {
  if (entry.node.disabled) return;
  if (entry.clickOnly && event.detail === 0) return;
  if (entry.id !== undefined) {
    latched.add(entry.id);
    arm();
  }
  Promise.resolve()
    .then(() => window.computerOverlay.act(entry.action, entry.id))
    .then(
      (accepted) => {
        if (accepted === false) release(entry.id);
      },
      () => release(entry.id),
    );
};
const cursor = (message) => {
  if (message.kind === "hide") {
    flag("ring", false);
    flag("ghost", false);
    return true;
  }
  if ((message.kind !== "ring" && message.kind !== "ghost") || !finite(message.x) || !finite(message.y)) return false;
  root.style.setProperty("--x", message.x + "px");
  root.style.setProperty("--y", message.y + "px");
  if (message.kind === "ghost") {
    flag("ghost", true);
    return true;
  }
  flag("ring", false);
  void root.offsetWidth;
  flag("ring", true);
  clearTimeout(ringTimer);
  ringTimer = setTimeout(() => flag("ring", false), RING_MS);
  return true;
};
const render = { glow, banner, cursor };
const ends = {
  glow: (message) => message.end === true,
  banner: (message) => message.tone === "end",
  cursor: (message) => message.kind === "hide",
};
let ended = false;
const apply = (message) => {
  if (!message || typeof message !== "object") return;
  if (message.type === "fade") {
    if (ended) flag("out", true);
    return;
  }
  if (message.type !== page || !render[page](message)) return;
  ended = ends[page](message);
  flag("out", false);
  flag("reduceMotion", message.reduceMotion === true);
};
window.addEventListener("message", (event) => {
  if (event.source === window) apply(event.data);
});
if (page === "banner") {
  buttons([{ action: "stop", label: STOP }]);
  root.addEventListener("pointerenter", () => window.computerOverlay?.hover(true));
  root.addEventListener("pointerleave", () => window.computerOverlay?.hover(false));
}
window.computerOverlay?.onState(apply);
})();`
