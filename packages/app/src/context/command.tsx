import { createSimpleContext } from "@vectordevai/ui/context"
import { useDialog } from "@vectordevai/ui/context/dialog"
import { type Accessor, createEffect, createMemo, onCleanup, onMount, untrack } from "solid-js"
import { createStore } from "solid-js/store"
import { makeEventListener } from "@solid-primitives/event-listener"
import { useLanguage } from "@/context/language"
import { useSettings } from "@/context/settings"
import { dict as en } from "@/i18n/en"
import { readSignatureMirror } from "@/signature/flag"
import { openDoor } from "@/signature/frame/doors"
import { Persist, persisted } from "@/utils/persist"

const IS_MAC = typeof navigator === "object" && /(Mac|iPod|iPhone|iPad)/.test(navigator.platform)

const PALETTE_ID = "command.palette"
const DEFAULT_PALETTE_KEYBIND = "mod+shift+p"
const SUGGESTED_PREFIX = "suggested."
const EDITABLE_KEYBIND_IDS = new Set(["terminal.toggle", "terminal.new", "file.attach"])

type KeyLabel =
  | "common.key.ctrl"
  | "common.key.alt"
  | "common.key.shift"
  | "common.key.meta"
  | "common.key.space"
  | "common.key.backspace"
  | "common.key.enter"
  | "common.key.tab"
  | "common.key.delete"
  | "common.key.home"
  | "common.key.end"
  | "common.key.pageUp"
  | "common.key.pageDown"
  | "common.key.insert"
  | "common.key.esc"

function keyText(key: KeyLabel, t?: (key: KeyLabel) => string) {
  return t ? t(key) : en[key]
}

function actionId(id: string) {
  if (!id.startsWith(SUGGESTED_PREFIX)) return id
  return id.slice(SUGGESTED_PREFIX.length)
}

function normalizeKey(key: string) {
  if (key === ",") return "comma"
  if (key === "+") return "plus"
  if (key === " ") return "space"
  return key.toLowerCase()
}

function signature(key: string, ctrl: boolean, meta: boolean, shift: boolean, alt: boolean) {
  const mask = (ctrl ? 1 : 0) | (meta ? 2 : 0) | (shift ? 4 : 0) | (alt ? 8 : 0)
  return `${key}:${mask}`
}

// What the two bracket keys type with Shift or a Mac's Option, on the layouts that have brackets there.
const BRACKETS: Record<string, string> = { "{": "[", "“": "[", "”": "[", "}": "]", "‘": "]", "’": "]" }

// An input method took the key and says so instead of naming it.
const taken = (event: KeyboardEvent) => event.key === "Process" || event.key === "Unidentified"

/**
 * What a keydown may be bound as: the character it types, then the key itself. Option changes the character on a Mac
 * (⌥⌘2 arrives as "™") and Shift does everywhere ("@"). A digit is then known by its place, a letter by the layout's
 * own code (`keyCode`, so ⌥⌘A is the A on a French keyboard too) and a bracket by what its key types. A letter or digit
 * that did arrive stands. A digit that types a bracket goes first: that is ⌥5 on a German Mac, and ⌥⌘5 is still the 5.
 * Only the Signature shell looks further than the character, so today's shortcuts do not change.
 */
function eventKeys(event: KeyboardEvent) {
  const typed = normalizeKey(event.key)
  if (!readSignatureMirror()) return [typed]
  if (taken(event)) return []
  if (!(event.altKey || event.shiftKey) || /^[a-z0-9]$/.test(typed) || event.isComposing) return [typed]
  const digit = event.code?.match(/^Digit(\d)$/)?.[1]
  if (digit) return typed === "[" || typed === "]" ? [digit, typed] : [typed, digit]
  // 219 and 221 are the layout's own codes for the brackets, wherever they stand.
  const bracket = event.code?.startsWith("Bracket") || [219, 221].includes(event.keyCode) ? BRACKETS[typed] : undefined
  if (bracket) return [typed, bracket]
  if (!event.altKey) return [typed]
  if (event.keyCode >= 65 && event.keyCode <= 90) return [typed, String.fromCharCode(event.keyCode).toLowerCase()]
  // A dead key (⌥E) may come without its letter's code.
  const letter = typed === "dead" ? event.code?.match(/^Key([A-Z])$/)?.[1] : undefined
  return letter ? [typed, letter.toLowerCase()] : [typed]
}

/**
 * The keys to save when a user records a shortcut: the digit, letter or bracket pressed, then the character it typed,
 * which is all today's shell looks at. A digit that types a bracket is saved as the digit alone, and a dead key as its
 * letter alone. Nothing is saved for AltGr or an input method: such a shortcut could never run.
 */
export function recordedKeys(event: KeyboardEvent) {
  if (readSignatureMirror() && (event.isComposing || taken(event) || altGraphHeld(event))) return []
  const keys = eventKeys(event)
  const pressed = keys.find((key) => /^[a-z0-9[\]]$/.test(key))
  if (keys.length === 1 || !pressed) return keys.slice(0, 1)
  return [pressed, ...keys.filter((key) => key !== pressed && !["[", "]", "dead"].includes(key))]
}

function signaturesFromEvent(event: KeyboardEvent) {
  return eventKeys(event).map((key) => signature(key, event.ctrlKey, event.metaKey, event.shiftKey, event.altKey))
}

function isAllowedEditableKeybind(id: string | undefined) {
  if (!id) return false
  return EDITABLE_KEYBIND_IDS.has(actionId(id))
}

export type KeybindConfig = string

export interface Keybind {
  key: string
  ctrl: boolean
  meta: boolean
  shift: boolean
  alt: boolean
}

export interface CommandOption {
  id: string
  title: string
  description?: string
  category?: string
  keybind?: KeybindConfig
  slash?: string
  suggested?: boolean
  disabled?: boolean
  hidden?: boolean
  /** Only the Signature shell has it: with the shell off, the saved catalog leaves it out. */
  shell?: boolean
  onSelect?: (source?: "palette" | "keybind" | "slash") => void
  onHighlight?: () => (() => void) | void
}

type CommandSource = "palette" | "keybind" | "slash"

export type CommandCatalogItem = {
  title: string
  description?: string
  category?: string
  keybind?: KeybindConfig
  slash?: string
  hidden?: boolean
  shell?: boolean
}

export type CommandRegistration = {
  key?: string
  options: Accessor<CommandOption[]>
}

export function upsertCommandRegistration(registrations: CommandRegistration[], entry: CommandRegistration) {
  if (entry.key === undefined) return [entry, ...registrations]
  return [entry, ...registrations.filter((x) => x.key !== entry.key)]
}

/**
 * The registrations that count: the newest of each key, newest first. One that was replaced stays in the store under
 * the newer one, so a page that only passes through gives the lasting one its commands back when it goes.
 */
export function activeCommandRegistrations(registrations: readonly CommandRegistration[]) {
  return registrations.reduceRight<CommandRegistration[]>(upsertCommandRegistration, [])
}

type CommandCatalog = Record<string, CommandCatalogItem>

/**
 * What the catalog keeps of the registered commands, for Settings to list those of a page that is not open. A shell
 * command under the id of one of today's leaves today's entry as it is, so it is still there with the shell off.
 */
export function catalogEntries(options: readonly CommandOption[], saved: Readonly<CommandCatalog>): CommandCatalog {
  return Object.fromEntries(
    options.flatMap((option) => {
      const id = actionId(option.id)
      if (!option.title) return []
      if (option.shell && saved[id] && !saved[id].shell) return []
      return [
        [
          id,
          {
            title: option.title,
            description: option.description,
            category: option.category,
            keybind: option.keybind,
            slash: option.slash,
            hidden: option.hidden,
            shell: option.shell,
          },
        ],
      ]
    }),
  )
}

export function parseKeybind(config: string): Keybind[] {
  if (!config || config === "none") return []

  return config.split(",").map((combo) => {
    const parts = combo.trim().toLowerCase().split("+")
    const keybind: Keybind = {
      key: "",
      ctrl: false,
      meta: false,
      shift: false,
      alt: false,
    }

    for (const part of parts) {
      switch (part) {
        case "ctrl":
        case "control":
          keybind.ctrl = true
          break
        case "meta":
        case "cmd":
        case "command":
          keybind.meta = true
          break
        case "mod":
          if (IS_MAC) keybind.meta = true
          else keybind.ctrl = true
          break
        case "alt":
        case "option":
          keybind.alt = true
          break
        case "shift":
          keybind.shift = true
          break
        default:
          keybind.key = part
          break
      }
    }

    return keybind
  })
}

/**
 * Whether AltGr is held. Many keyboards type characters with AltGr, which Windows reports as Ctrl+Alt, so no shortcut
 * fires with it held: AltGr+B must never run a ctrl+alt+b binding such as backgroundTasks.promote. A Mac has no AltGr
 * (Option is Alt, and Firefox on macOS reports Option as AltGraph too), so there the check never applies.
 */
export function altGraphHeld(event: KeyboardEvent, mac = IS_MAC) {
  if (mac) return false
  return typeof event.getModifierState === "function" && event.getModifierState("AltGraph")
}

export function matchKeybind(keybinds: Keybind[], event: KeyboardEvent): boolean {
  if (altGraphHeld(event)) return false
  const keys = eventKeys(event)

  for (const kb of keybinds) {
    const keyMatch = keys.includes(kb.key)
    const ctrlMatch = kb.ctrl === (event.ctrlKey || false)
    const metaMatch = kb.meta === (event.metaKey || false)
    const shiftMatch = kb.shift === (event.shiftKey || false)
    const altMatch = kb.alt === (event.altKey || false)

    if (keyMatch && ctrlMatch && metaMatch && shiftMatch && altMatch) {
      return true
    }
  }

  return false
}

function displayKeybindParts(kb: Keybind, t?: (key: KeyLabel) => string) {
  const parts: string[] = []

  if (kb.ctrl) parts.push(IS_MAC ? "⌃" : keyText("common.key.ctrl", t))
  if (kb.alt) parts.push(IS_MAC ? "⌥" : keyText("common.key.alt", t))
  if (kb.shift) parts.push(IS_MAC ? "⇧" : keyText("common.key.shift", t))
  if (kb.meta) parts.push(IS_MAC ? "⌘" : keyText("common.key.meta", t))

  if (!kb.key) return parts

  const keys: Record<string, string> = {
    arrowup: "↑",
    arrowdown: "↓",
    arrowleft: "←",
    arrowright: "→",
    comma: ",",
    plus: "+",
  }
  const named: Record<string, KeyLabel> = {
    backspace: "common.key.backspace",
    delete: "common.key.delete",
    end: "common.key.end",
    enter: "common.key.enter",
    esc: "common.key.esc",
    escape: "common.key.esc",
    home: "common.key.home",
    insert: "common.key.insert",
    pagedown: "common.key.pageDown",
    pageup: "common.key.pageUp",
    space: "common.key.space",
    tab: "common.key.tab",
  }
  const key = kb.key.toLowerCase()
  const displayKey =
    keys[key] ??
    (named[key]
      ? keyText(named[key], t)
      : key.length === 1
        ? key.toUpperCase()
        : key.charAt(0).toUpperCase() + key.slice(1))
  parts.push(displayKey)

  return parts
}

export function formatKeybindParts(config: string, t?: (key: KeyLabel) => string): string[] {
  if (!config || config === "none") return []
  const keybind = parseKeybind(config)[0]
  return keybind ? displayKeybindParts(keybind, t) : []
}

export function formatKeybind(config: string, t?: (key: KeyLabel) => string): string {
  const parts = formatKeybindParts(config, t)
  if (parts.length === 0) return ""
  return IS_MAC ? parts.join("") : parts.join("+")
}

// KeybindV2 takes an array instead of a string
export function formatKeybindKeys(config: string, t?: (key: KeyLabel) => string): string[] {
  return formatKeybindParts(config, t)
}

function isEditableTarget(target: EventTarget | null) {
  if (!(target instanceof HTMLElement)) return false
  if (target.isContentEditable) return true
  if (target.closest("[contenteditable='true']")) return true
  // The code editor types through an edit context: its field is a plain element with the role alone.
  if (target.closest('input, textarea, select, [role="textbox"]')) return true
  return false
}

/**
 * Each key signature to the first enabled command bound to it, those `first` names before the rest; suggested copies
 * are left out.
 */
export function commandKeymap(options: readonly CommandOption[], first?: (option: CommandOption) => boolean) {
  const map = new Map<string, CommandOption>()
  const ordered = first ? [...options.filter(first), ...options.filter((option) => !first(option))] : options
  for (const option of ordered) {
    if (option.id.startsWith(SUGGESTED_PREFIX)) continue
    if (option.disabled) continue
    if (!option.keybind) continue

    const keybinds = parseKeybind(option.keybind)
    for (const kb of keybinds) {
      if (!kb.key) continue
      const sig = signature(kb.key, kb.ctrl, kb.meta, kb.shift, kb.alt)
      if (map.has(sig)) continue
      map.set(sig, option)
    }
  }
  return map
}

/**
 * What a keydown runs: the command palette, a command, or nothing. Unmodified keys typed into an editable field stay
 * there unless the command allows it, and AltGr never runs anything: it types a character (altGraphHeld).
 */
export function keydownCommand(
  event: KeyboardEvent,
  input: { palette: ReadonlySet<string>; keymap: ReadonlyMap<string, CommandOption> },
): "palette" | CommandOption | undefined {
  if (altGraphHeld(event)) return
  const typed = signaturesFromEvent(event)
  const sig = typed.find((item) => input.palette.has(item) || input.keymap.has(item)) ?? typed[0]
  const isPalette = input.palette.has(sig)
  const option = input.keymap.get(sig)
  const modified = event.ctrlKey || event.metaKey || event.altKey
  const isTab = event.key === "Tab"

  if (isEditableTarget(event.target) && !isPalette && !isAllowedEditableKeybind(option?.id) && !modified && !isTab)
    return

  if (isPalette) return "palette"
  return option
}

export const { use: useCommand, provider: CommandProvider } = createSimpleContext({
  name: "Command",
  init: () => {
    const dialog = useDialog()
    const settings = useSettings()
    const language = useLanguage()
    const [store, setStore] = createStore({
      registrations: [] as CommandRegistration[],
      suspendCount: 0,
    })
    const warnedDuplicates = new Set<string>()

    const [catalog, setCatalog, _, catalogReady] = persisted(
      Persist.global("command.catalog.v1"),
      createStore<CommandCatalog>({}),
    )

    const bind = (id: string, def: KeybindConfig | undefined) => {
      const custom = settings.keybinds.get(actionId(id))
      const config = custom ?? def
      if (!config || config === "none") return
      return config
    }

    const registered = createMemo(() => {
      const seen = new Set<string>()
      const all: CommandOption[] = []

      for (const reg of activeCommandRegistrations(store.registrations)) {
        for (const opt of reg.options()) {
          if (seen.has(opt.id)) {
            if (import.meta.env.DEV && !warnedDuplicates.has(opt.id)) {
              warnedDuplicates.add(opt.id)
              console.warn(`[command] duplicate command id "${opt.id}" registered; keeping first entry`)
            }
            continue
          }
          seen.add(opt.id)
          all.push(opt)
        }
      }

      return all
    })

    createEffect(() => {
      if (!catalogReady()) return

      const all = registered()
      setCatalog(untrack(() => catalogEntries(all, catalog)))
    })

    const catalogOptions = createMemo(() =>
      Object.entries(catalog)
        .filter(([, meta]) => settings.shell.signature() || !meta.shell)
        .map(([id, meta]) => ({ id, ...meta })),
    )

    const options = createMemo(() => {
      const resolved = registered().map((opt) => ({
        ...opt,
        keybind: bind(opt.id, opt.keybind),
      }))

      const suggested = resolved.filter((x) => x.suggested && !x.disabled)

      return [
        ...suggested.map((x) => ({
          ...x,
          id: SUGGESTED_PREFIX + x.id,
          category: language.t("command.category.suggested"),
        })),
        ...resolved,
      ]
    })

    const suspended = () => store.suspendCount > 0

    const palette = createMemo(() => {
      const config = settings.keybinds.get(PALETTE_ID) ?? DEFAULT_PALETTE_KEYBIND
      const keybinds = parseKeybind(config)
      return new Set(keybinds.map((kb) => signature(kb.key, kb.ctrl, kb.meta, kb.shift, kb.alt)))
    })

    // In the Signature shell a shortcut the user saved goes before another command's default on the same key.
    const saved = (option: CommandOption) => typeof settings.keybinds.get(actionId(option.id)) === "string"
    const keymap = createMemo(() => commandKeymap(options(), settings.shell.signature() ? saved : undefined))

    const optionMap = createMemo(() => {
      const map = new Map<string, CommandOption>()
      for (const option of options()) {
        map.set(option.id, option)
        map.set(actionId(option.id), option)
      }
      return map
    })

    const run = (id: string, source?: CommandSource) => {
      const option = optionMap().get(id)
      option?.onSelect?.(source)
    }

    const showPalette = () => {
      openDoor("palette", {}, () => run("file.open", "palette"))
    }

    const handleKeyDown = (event: KeyboardEvent) => {
      if (suspended() || dialog.active) return
      const target = keydownCommand(event, { palette: palette(), keymap: keymap() })
      if (!target) return
      event.preventDefault()
      if (target === "palette") {
        showPalette()
        return
      }
      target.onSelect?.("keybind")
    }

    onMount(() => {
      makeEventListener(document, "keydown", handleKeyDown)
    })

    function register(cb: () => CommandOption[]): void
    function register(key: string, cb: () => CommandOption[]): void
    function register(key: string | (() => CommandOption[]), cb?: () => CommandOption[]) {
      const id = typeof key === "string" ? key : undefined
      const next = typeof key === "function" ? key : cb
      if (!next) return
      const options = createMemo(next)
      const entry: CommandRegistration = {
        key: id,
        options,
      }
      setStore("registrations", (arr) => [entry, ...arr])
      onCleanup(() => {
        setStore("registrations", (arr) => arr.filter((x) => x !== entry))
      })
    }

    const keybindConfig = (id: string) => {
      if (id === PALETTE_ID) return settings.keybinds.get(PALETTE_ID) ?? DEFAULT_PALETTE_KEYBIND
      const base = actionId(id)
      return options().find((x) => actionId(x.id) === base)?.keybind ?? bind(base, catalog[base]?.keybind)
    }

    return {
      register,
      trigger(id: string, source?: CommandSource) {
        run(id, source)
      },
      /**
       * From the desktop's own menu, whose keys never reach the page. In the new design they wait behind an open dialog
       * as the page's shortcuts do; saving the logs changes nothing there.
       */
      menu(id: string) {
        const waits = settings.shell.signature() && (suspended() || !!dialog.active)
        if (waits && id !== "logs.export") return
        run(id)
      },
      keybind(id: string) {
        const config = keybindConfig(id)
        if (!config) return ""
        return formatKeybind(config, language.t)
      },
      keybindParts(id: string) {
        const config = keybindConfig(id)
        return config ? formatKeybindParts(config, language.t) : []
      },
      show: showPalette,
      keybinds(enabled: boolean) {
        setStore("suspendCount", (count) => Math.max(0, count + (enabled ? -1 : 1)))
      },
      suspended,
      get catalog() {
        return catalogOptions()
      },
      get options() {
        return options()
      },
    }
  },
})
