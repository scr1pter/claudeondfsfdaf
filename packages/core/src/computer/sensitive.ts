import path from "node:path"
import { createHash } from "node:crypto"
import { Hands } from "@vectordevai/schema/hands"
import { Computer } from "@vectordevai/schema/computer"
import { ComputerApps } from "@vectordevai/schema/computer-apps"
import { PermissionPolicy } from "@vectordevai/schema/permission-policy"
import { WebFence } from "../research/fence"
import { ComputerCredential } from "./credential"
import { ComputerKeys } from "./keys"
import { ComputerWords } from "./sensitive-words"

/** App launches use the same classifier even though they are separate bridge commands, not input steps. */
export type Step = Computer.Step | { readonly kind: "open"; readonly path: string }

/** Binds a once-only ask to the exact proposed input, independently of object-property insertion order. */
export function digest(step: Step) {
  return createHash("sha256")
    .update(JSON.stringify(canonical(step)))
    .digest("hex")
}

function canonical(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonical)
  if (value === null || typeof value !== "object") return value
  return Object.fromEntries(
    Object.entries(value)
      .filter(([, item]) => item !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
      .map(([key, item]) => [key, canonical(item)]),
  )
}

export type Result =
  | { readonly kind: "refuse"; readonly code: Computer.ComputerErrorCode; readonly description: string }
  | { readonly kind: "ask"; readonly why: Computer.SensitiveWhy; readonly description: string }

export interface Context {
  readonly layout?: ComputerKeys.Layout
  readonly focusedMenuShortcuts?: readonly ComputerKeys.MenuShortcut[]
  /** Canonical paths and directories supplied by the engine or desktop; never model assertions. */
  readonly protectedPaths?: readonly string[]
  readonly protectedDirectories?: readonly string[]
  readonly resolvedDocument?: string
  /** Includes the caller's SessionMemory.source and configured instruction-path checks. */
  readonly documentProtected?: boolean
  readonly unvouched?: readonly { readonly kind?: string; readonly value: string }[]
  readonly providerCheck?: Computer.SensitiveAskMetadata["providerCheck"]
  readonly screenText?: string
  readonly clipboardText?: string
  /** Resolved executable or script path observed at the actual target, never a model's proposed label. */
  readonly programPath?: string
  readonly repository?: string
  readonly launcher?: boolean
  readonly settings?: boolean
}

const REASONS: Record<
  Exclude<Computer.SensitiveWhy, "run_program" | "paste" | "new_destination" | "ide_run" | "provider_check">,
  string
> = {
  send: "This sends a message.",
  delete: "This deletes something.",
  buy: "This may spend money.",
  submit: "This submits a form.",
  account: "This changes an account or accepts terms.",
  settings: "This changes a setting.",
  disruptive: "This quits an app or logs you out.",
  unclear: "Vector can't tell what this does. It may send or submit something.",
  flagged: PermissionPolicy.FLAGGED_SCREEN_REASON,
}

/** Pure preflight shared by the engine and desktop; native live gates remain authoritative at the point of input. */
export function classify(step: Step, inspect: Computer.InspectResult, ctx: Context = {}): Result | undefined {
  if (step.kind === "wait")
    return inspect.scope === "app-menu" && inspect.menuPath.length === 0 ? undefined : caution(ctx, inspect)
  if (ComputerApps.isNever(inspect.category)) return refuse("blocked", `${Hands.NAME} cannot use this app.`)
  if (inspect.elevated) return refuse("elevated", "Use handoff for this administrator window.")
  if (ComputerCredential.field(inspect.element) || (step.kind === "type" && ComputerCredential.secret(step.text)))
    return refuse("secure_field", "Use handoff so the user can enter credentials or payment details.")
  const menuPath = inspect.scope === "app-menu" ? inspect.menuPath : inspect.menu?.path
  const menuShortcut = inspect.scope === "app-menu" ? inspect.menuShortcut : inspect.menu?.shortcut
  const menuLayout: ComputerKeys.Layout = { platform: inspect.app.platform === "windows" ? "windows" : "macos" }
  if (
    inspect.scope !== "app-menu" &&
    inspect.app.platform === "windows" &&
    inspect.element?.role === "MenuItem" &&
    !inspect.menu
  )
    return refuse("blocked", "The menu action needs complete observed menu facts.")
  if (menuPath && ComputerKeys.forbiddenMenu(menuPath, menuShortcut, menuLayout))
    return refuse("blocked", `${Hands.NAME} may not use this menu.`)
  if (menuPath && step.kind === "type") return refuse("blocked", "Menu items cannot receive typed text.")
  if (
    ctx.documentProtected ||
    [inspect.document, ctx.resolvedDocument].some((file) => file && protectedDocument(file, ctx))
  )
    return refuse("blocked", `${Hands.NAME} cannot edit Vector's instructions, memory, permissions or configuration.`)
  const key = step.kind === "key" ? ComputerKeys.resolve(step.combo, ctx.layout) : undefined
  const menuKey = menuShortcut ? ComputerKeys.resolve(menuShortcut, menuLayout) : undefined
  const menuEdits = menuShortcut !== undefined && ComputerKeys.menuTypesText(menuShortcut, menuLayout)
  const { menu, label, room, activating } = pressed(step, inspect, ctx)
  const says = (kind: ComputerWords.Kind) => ComputerWords.says(kind, label, room)
  // For the rules that let a developer app go on: a translated word may add a question there, never lift a refusal.
  const english = (kind: ComputerWords.Kind) => ComputerWords.says(kind, label, -1)
  const paste = pastes(step, inspect, ctx)
  if (paste && ctx.clipboardText && ComputerCredential.secret(ctx.clipboardText))
    return refuse("secure_field", "Use handoff so the user can enter credentials or payment details.")
  const edits =
    key &&
    (["enter", "tab", "backspace", "delete"].includes(key.key) ||
      ((key.key === "space" || [...key.key].length === 1) &&
        key.modifiers.every((m) => m === "shift" || m === "altgraph")) ||
      (["x", "z", "y"].includes(key.key) && (key.modifiers.includes("control") || key.modifiers.includes("meta"))))
  if (menuPath && step.kind === "key" && (paste || (edits && key?.key !== "enter" && key?.key !== "space")))
    return refuse("blocked", "Menu items cannot receive text editing keys.")
  const ideControl =
    inspect.category === "developer" &&
    activating &&
    !menuEdits &&
    (menu ||
      (inspect.element &&
        !inspect.element.editable &&
        !/textfield|textarea|edit|input|combo/i.test(inspect.element.role)))
  const ideRun =
    ideControl &&
    (english("run") ||
      (menuPath &&
        !inspect.element?.editable &&
        menuKey &&
        ((menuKey.modifiers.includes("meta") && ["r", "b", "u"].includes(menuKey.key)) ||
          (menuKey.key === "f5" && menuKey.modifiers.every((modifier) => modifier === "control")))))
  const knownNontextMenu =
    menuKey &&
    ((menuKey.modifiers.includes("control") &&
      menuKey.modifiers.every((modifier) => modifier === "control" || modifier === "shift") &&
      ["a", "c", "s"].includes(menuKey.key)) ||
      (menuKey.modifiers.length === 0 &&
        ["arrowleft", "arrowright", "arrowup", "arrowdown", "home", "end", "pageup", "pagedown"].includes(menuKey.key)))
  const disruptiveMenu =
    menuPath &&
    !menuEdits &&
    ((menuKey &&
      ((menuKey.key === "q" && menuKey.modifiers.includes("meta")) ||
        (menuKey.key === "f4" && menuKey.modifiers.includes("alt")))) ||
      english("disruptive"))
  const title = inspect.scope === "app-menu" ? undefined : inspect.window.title
  if (
    inspect.category === "developer" &&
    (step.kind === "type" ||
      paste ||
      (activating && menuEdits) ||
      (activating && inspect.menu && !knownNontextMenu && !ideRun && !disruptiveMenu) ||
      (edits && !ideRun) ||
      (activating && says("edit")))
  )
    return refuse("blocked", "Developer apps are click-only for text changes. Use Vector's edit tools to change code.")
  const entered = step.kind === "type" ? step.text : paste ? ctx.clipboardText : undefined
  if (entered && launcher(inspect, ctx) && shellText(entered))
    return refuse(
      "blocked",
      "Use an approved app directly; command text cannot be typed into an address or launcher field.",
    )
  if (step.kind === "key" && !ComputerKeys.allowedCombo(step.combo, ctx.focusedMenuShortcuts, ctx.layout))
    return refuse("blocked", `${Hands.NAME} may not press this key combination.`)
  const launch =
    step.kind === "open" ||
    ((inspect.category === "files" || launcher(inspect, ctx)) &&
      ((step.kind === "click" && step.count >= 2) ||
        key?.key === "enter" ||
        (activating && (says("open") || says("launch")))))
  const program = launch ? (step.kind === "open" ? step.path : ctx.programPath) : undefined
  if (
    (program && !path.posix.isAbsolute(program) && !path.win32.isAbsolute(program)) ||
    (launch &&
      !program &&
      (/\.(?:app|exe|com|bat|cmd|ps1|vbs|js|wsf|scr|msi|msp|sh|bash|zsh|command|py|rb|pl|scpt|applescript|workflow|jar|pkg|dmg|lnk)$/i.test(
        label,
      ) ||
        english("launch") ||
        // "Uruchom ponownie" opens with the word for running a program, and restarts the computer.
        (says("launch") && !says("disruptive") && !says("account"))))
  )
    return refuse("blocked", "The full program path must be resolved before asking to run it.")
  const flagged = caution(ctx, inspect)
  if (flagged) return flagged
  if (step.kind === "move" || step.kind === "scroll") return undefined
  if (paste && !inspect.clipboard.agentOwned)
    return {
      kind: "ask",
      why: "paste",
      description:
        ctx.clipboardText === undefined
          ? "This pastes what you copied."
          : `This pastes what you copied: “${Computer.clean(ctx.clipboardText, Computer.LIMITS.previewChars)}”.`,
    }
  if (program)
    return { kind: "ask", why: "run_program", description: `This runs a program: ${Computer.clean(program, 4096)}.` }
  if (step.kind === "type" && ctx.unvouched?.length)
    return {
      kind: "ask",
      why: "new_destination",
      description: `It's typing an address you didn't give it: ${ctx.unvouched.map((entity) => Computer.clean(entity.value, 2048)).join(", ")}.`,
    }
  if (inspect.category === "messaging" && step.kind === "type" && /[\r\n]/.test(step.text)) return ask("send")
  if (
    key?.key === "enter" &&
    (inspect.category === "messaging" ||
      (inspect.category === "mail" &&
        (/compose|new message|draft|reply|forward|message body/i.test(`${title ?? ""} ${label}`) ||
          takesText(inspect.element))))
  )
    return ask("send")
  if (
    inspect.category === "files" &&
    (key?.key === "delete" ||
      (key?.key === "backspace" && key.modifiers.includes("meta")) ||
      // On a button or a menu item: a file may well be called "Format".
      (activating && room > 0 && says("wipe")))
  )
    return ask("delete")
  if (
    (inspect.category === "files" || inspect.category === "mail") &&
    (step.kind === "drag" || step.kind === "up") &&
    ComputerWords.says("trash", label, Infinity)
  )
    return ask("delete")
  if (
    inspect.category === "mail" &&
    (key?.key === "delete" || key?.key === "backspace") &&
    !(inspect.element && textField(inspect.element))
  )
    return ask("delete")
  // An event, a note or a mail on a page, chosen in its list. In a table the key only empties a cell.
  if (
    (key?.key === "delete" || key?.key === "backspace") &&
    inspect.element &&
    /^(?:AX)?(?:row|list|listitem|treeitem|outline|tree)$/i.test(inspect.element.role)
  )
    return ask("delete")
  if (
    (key &&
      ((key.key === "q" && key.modifiers.includes("meta")) || (key.key === "f4" && key.modifiers.includes("alt")))) ||
    (activating && disruptiveMenu)
  )
    return ask("disruptive")
  if (ideRun || (ideControl && says("run")))
    return {
      kind: "ask",
      why: "ide_run",
      description: ctx.repository
        ? `This runs code in ${Computer.clean(ctx.repository, 4096)}.`
        : "This runs code in this project.",
    }
  const places = [title ?? "", ...(menuPath ?? [])]
  const settings = ctx.settings || places.some((name) => /settings|preferences|configuration|options/i.test(name))
  if (
    (settings || places.some((name) => ComputerWords.says("settings", name, TITLE_WORDS))) &&
    !(settings ? english("cancel") : says("cancel")) &&
    (step.kind === "type" || paste || edits || activating)
  )
    return ask("settings")
  if (activating) {
    // A click or a space in a text field goes to the text, whatever the field is for.
    const writes =
      (step.kind === "click" || key?.key === "space") &&
      !menuPath &&
      !!inspect.element?.editable &&
      TEXT_ROLE.test(inspect.element.role)
    const kinds = ["disruptive", "delete", "buy", "send", "submit", "account"] as const
    const why = writes ? undefined : (kinds.find(english) ?? kinds.find(says))
    if (why) return ask(why)
    // The price on a button says what a press may cost, however many words stand around it.
    if (
      room === BUTTON_WORDS &&
      !SENDS_NOTHING.test((inspect.element?.role ?? "").replace(/^AX/, "")) &&
      MONEY.test(label)
    )
      return ask("buy")
    if (
      inspect.category === "finance" &&
      !/^(?:cancel|close|back|home|help|search|view|history|statements?)\b/i.test(label)
    )
      return ask("buy")
    if (inspect.menu && !knownNontextMenu) return ask("flagged")
    // A right click opens a menu, and nothing has been chosen from it yet.
    if (
      (inspect.category === "mail" || inspect.category === "messaging") &&
      !(step.kind === "click" && step.button === "right") &&
      (menu ? !named(label) : nameless(inspect, label, menuPath))
    )
      return ask("unclear")
  }
  // A Tab leaves the field, and then a space or a line break presses what has the focus next, such as Send.
  if (
    (inspect.category === "browser" || inspect.category === "mail" || inspect.category === "messaging") &&
    step.kind === "type" &&
    /\t[^]*[^\S\t]/.test(step.text)
  )
    return ask("unclear")
  // A page's field can send on Enter whatever the page is: a web chat, a comment, a form. An app that Vector does not
  // know can be a chat too, and then only the name of the field says so.
  if (
    (key?.key === "enter" || (step.kind === "type" && /[\r\n]/.test(step.text))) &&
    takesText(inspect.element) &&
    (inspect.category === "browser" ||
      (inspect.category === "general" && ComputerWords.says("message", inspect.element?.label ?? "", Infinity)))
  )
    return ask("unclear")
  return undefined
}

/**
 * Whether a step pastes, by its keys, by the shortcut the menu item shows, or by the name of what it presses. The
 * desktop asks this too, to read the clipboard before it asks about the step.
 */
export function pastes(
  step: Step,
  inspect: Computer.InspectResult,
  ctx: Pick<Context, "layout" | "focusedMenuShortcuts">,
) {
  if (step.kind === "key" && ComputerKeys.pasteCombo(step.combo, ctx.layout)) return true
  const { activating, label, room } = pressed(step, inspect, ctx)
  const shortcut = inspect.scope === "app-menu" ? inspect.menuShortcut : inspect.menu?.shortcut
  return (
    activating &&
    // Only where the name opens with it: "Tabelle einfügen" inserts a table.
    (ComputerWords.says("paste", label, Math.min(room, 0)) ||
      (shortcut !== undefined &&
        ComputerKeys.pasteCombo(shortcut, { platform: inspect.app.platform === "windows" ? "windows" : "macos" })))
  )
}

// "$12", "12 €", "USD 12", "kr 120", "99元".
const CURRENCY =
  "USD|EUR|GBP|CHF|CAD|AUD|NZD|JPY|CNY|HKD|SGD|INR|BRL|MXN|SEK|NOK|DKK|PLN|CZK|HUF|RON|RSD|BAM|TRY|TL|RUB|UAH|AED|SAR|EGP|KRW|TWD|THB|IDR|ZAR|RM|Rs|Rp|kr|zł|Kč|Ft|lei|руб|грн|ريال|درهم"
const MONEY = new RegExp(
  `\\p{Sc} ?\\d|\\d ?\\p{Sc}|(?<!\\p{L})(?:${CURRENCY})\\.? ?\\d|\\d ?(?:${CURRENCY})(?!\\p{L})|\\d ?[万만]? ?(?:[元円원]|บาท)`,
  "u",
)

// How long a name may be and still count as what the control does; see ComputerWords.says.
const BUTTON_WORDS = 8
const OTHER_WORDS = 4
const TITLE_WORDS = 6

function pressed(step: Step, inspect: Computer.InspectResult, ctx: Pick<Context, "layout" | "focusedMenuShortcuts">) {
  const key = step.kind === "key" ? ComputerKeys.resolve(step.combo, ctx.layout) : undefined
  const menu =
    key &&
    ctx.focusedMenuShortcuts?.find((item) => {
      const candidate = ComputerKeys.resolve(item.combo, ctx.layout)
      return (
        candidate &&
        candidate.key === key.key &&
        candidate.modifiers.length === key.modifiers.length &&
        candidate.modifiers.every((m) => key.modifiers.includes(m))
      )
    })
  const menuPath = inspect.scope === "app-menu" ? inspect.menuPath : inspect.menu?.path
  return {
    menu,
    label: WebFence.clean(menu?.label ?? menuPath?.at(-1) ?? inspect.element?.label ?? "")
      .normalize("NFKC")
      .trim(),
    room: menu ? BUTTON_WORDS : nameRoom(inspect, menuPath),
    activating:
      step.kind === "click" ||
      step.kind === "down" ||
      step.kind === "up" ||
      !!menu ||
      key?.key === "enter" ||
      key?.key === "space" ||
      // Typed where a button has the focus, a space or a line break presses it.
      (step.kind === "type" &&
        /[^\S\t]/.test(step.text) &&
        !!inspect.element &&
        !textField(inspect.element) &&
        /button|menuitem|link/i.test(inspect.element.role)),
  }
}

function nameRoom(inspect: Computer.InspectResult, menuPath?: readonly string[]) {
  const role = (inspect.element?.role ?? "").replace(/^AX/, "")
  // A tab and the title of a menu only open something, and a field is named after what goes into it.
  if (menuPath?.length === 1 || /^(?:tab|tabitem|menubaritem)$/i.test(role)) return -1
  if (inspect.element && textField(inspect.element)) return -1
  if (/button|menuitem/i.test(role)) return BUTTON_WORDS
  // These are the names of files and pieces of code.
  if (inspect.category === "files" || inspect.category === "developer") return -1
  if (/^(?:statictext|text)$/i.test(role)) return inspect.category === "browser" ? OTHER_WORDS : 0
  return CONTENT.test(role) ? 0 : OTHER_WORDS
}

// Named after what they hold, not after what a click does.
const CONTENT =
  /^(?:row|cell|list|listitem|dataitem|treeitem|table|outline|tree|datagrid|browser|column|header|headeritem|heading|document|webarea|window|pane|scrollarea)$/i

// Pressing these moves the focus, chooses, reads or opens, and sends nothing.
const SENDS_NOTHING =
  /^(?:statictext|text|heading|row|cell|column|list|listitem|dataitem|treeitem|table|outline|tree|datagrid|header|headeritem|tab|tabitem|tabgroup|menu|menubar|menubaritem|menubutton|popupbutton|checkbox|switch|radiobutton|radiogroup|disclosuretriangle|scrollbar|slider|spinner|incrementor|splitter|toolbar|titlebar|statusbar|progressbar|progressindicator|calendar|tooltip)$/i

/** Whether what is pressed has no name that says what it does. */
function nameless(inspect: Computer.InspectResult, label: string, menuPath?: readonly string[]) {
  // The title of a menu only opens it.
  if (menuPath) return menuPath.length > 1 && !named(label)
  if (!inspect.element) return true
  const role = inspect.element.role.replace(/^AX/, "")
  if (textField(inspect.element) || SENDS_NOTHING.test(role)) return false
  // An app that does not say what stands where is pressed only as a window, and that has the window's name.
  return /^(?:window|webarea|document|pane|scrollarea|application)$/i.test(role) || !named(label)
}

function named(label: string) {
  // Dates, and the signs for close, add and more, say enough.
  return ComputerWords.readable(label) || /^[\d\s×✕✖+.⋯]+$/.test(label)
}

/** A field where Enter may send what was typed. A search or an address goes nowhere but there. */
function takesText(element: Computer.InspectResult["element"]) {
  if (!element) return true
  if (!textField(element) || /search/i.test(element.role)) return false
  const label = element.label ?? ""
  return (
    ComputerWords.says("send", label, Infinity) ||
    !(ComputerWords.says("search", label, BUTTON_WORDS) || ComputerWords.says("address", label, BUTTON_WORDS))
  )
}

function textField(element: NonNullable<Computer.InspectResult["element"]>) {
  return element.editable || TEXT_ROLE.test(element.role)
}

const TEXT_ROLE = /textfield|textarea|edit|input|combo|search/i

function caution(ctx: Context, inspect: Computer.InspectResult): Result | undefined {
  if (ctx.providerCheck)
    return {
      kind: "ask",
      why: "provider_check",
      description: `${Computer.clean(ctx.providerCheck.provider, 64)} flagged this step: ${Computer.clean(ctx.providerCheck.message, 1000)}${ctx.providerCheck.domain ? " Watch this step closely." : ""}`,
    }
  const screen = [
    ctx.screenText,
    inspect.scope === "app-menu" ? inspect.menuPath.join(" > ") : inspect.window.title,
    inspect.menu?.path.join(" > "),
    inspect.element?.label,
  ]
    .filter(Boolean)
    .join("\n")
  if (WebFence.flagged(WebFence.clean(screen)).length) return ask("flagged")
  return undefined
}

/** The caller additionally supplies canonical paths for configured files and path aliases. No filesystem is read here. */
export function protectedDocument(file: string, ctx: Pick<Context, "protectedPaths" | "protectedDirectories"> = {}) {
  const normalized = normalize(file)
  if (/(?:^|\/)(?:\.vector|\.claude)(?:\/|$)/.test(normalized)) return true
  if (/(?:^|\/)(?:agents|claude|context|rules|brain|memory)\.md$/.test(normalized)) return true
  if (/(?:^|\/)vector\.jsonc?$/.test(normalized)) return true
  if (
    /(?:^|\/)(?:\.config\/vector|\.local\/(?:share|state)\/vector|application support\/vector|appdata\/(?:local|roaming)\/vector)(?:\/|$)/.test(
      normalized,
    )
  )
    return true
  return (
    (ctx.protectedPaths ?? []).some((item) => normalize(item) === normalized) ||
    (ctx.protectedDirectories ?? []).some(
      (item) => normalized === normalize(item) || normalized.startsWith(`${normalize(item).replace(/\/$/, "")}/`),
    )
  )
}

function normalize(file: string) {
  return path.posix.normalize(file.replaceAll("\\", "/")).toLowerCase()
}

function launcher(inspect: Computer.InspectResult, ctx: Context) {
  return (
    ctx.launcher ||
    (inspect.element &&
      textField(inspect.element) &&
      (/\b(?:address|location|url|run|launcher|command)\b/i.test(inspect.element.label ?? "") ||
        ComputerWords.says("address", inspect.element.label ?? "", Infinity)))
  )
}

function shellText(text: string) {
  // Launcher fields must refuse a protected command whether it is named directly or by a quoted executable path.
  const first = /^\s*(?:"([^"]+)"|'([^']+)'|(\S+))/.exec(text)
  const token = first?.[1] ?? first?.[2] ?? first?.[3] ?? ""
  const executable = /^[a-z][a-z\d+.-]*:\/\//i.test(token)
    ? ""
    : (token
        .replaceAll("\\", "/")
        .split("/")
        .at(-1)
        ?.replace(/\.(?:exe|com|cmd|bat)$/i, "") ?? "")
  return (
    /^(?:sudo|doas|bash|zsh|sh|fish|cmd|powershell|pwsh|osascript|python\d*(?:\.\d+)*|node|ruby|perl|curl|wget|echo|printf|rm|chmod|open|start|exec)$/i.test(
      executable,
    ) ||
    (/^(?:git|npm|npx|pnpm|yarn|bun|deno|cargo|go|make|cmake|gradle|mvn|dotnet|ls|cat|cd|mkdir|rmdir|mv|cp|del|dir|env|export|source|eval|kill)$/i.test(
      executable,
    ) &&
      /^\s+\S/.test(text.slice(first?.[0].length ?? 0))) ||
    /^\s*(?:javascript|vbscript|shell|ms-settings):/i.test(text) ||
    (/(?:&&|\|\||;\s*\S|\$\(|`|\|\s*\S)/.test(text) && !/^https?:\/\/\S+$/i.test(text.trim()))
  )
}

function ask(why: keyof typeof REASONS): Result {
  return { kind: "ask", why, description: REASONS[why] }
}

function refuse(code: Computer.ComputerErrorCode, description: string): Result {
  return { kind: "refuse", code, description }
}

export * as ComputerSensitive from "./sensitive"
