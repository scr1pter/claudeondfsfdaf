import { createEffect, onCleanup, onMount, untrack } from "solid-js"
import * as monaco from "monaco-editor"
import { TYPING_ARM_MS, typingPlan, typingSteps } from "./agent-edit-intent"
import { changeEnds, lineEnds, lineFeeds, offsetOf, withLineEnds, type LineChange, type LineEnds } from "./line-ends"
import { textMoves, type LineEdit } from "./text-moves"
import { activeAttributions, ATTRIBUTION_TTL_MS, type AgentAttribution, type LineRange } from "./editor-attribution"
import { useSettings } from "@/context/settings"
import editorWorker from "monaco-editor/esm/vs/editor/editor.worker?worker"
import cssWorker from "monaco-editor/esm/vs/language/css/css.worker?worker"
import htmlWorker from "monaco-editor/esm/vs/language/html/html.worker?worker"
import jsonWorker from "monaco-editor/esm/vs/language/json/json.worker?worker"
import tsWorker from "monaco-editor/esm/vs/language/typescript/ts.worker?worker"

// VS Code's actual editor component (Monaco), themed to Vector's charcoal
// ramp. This is the same engine VS Code ships — intellisense, multi-cursor,
// minimap, find/replace, command palette — without forking the application.

export type InlineCompleteInput = {
  path: string
  prefix: string
  suffix: string
  language: string
  cursorLine: number
}
export type InlineCompleteFn = (input: InlineCompleteInput, signal?: AbortSignal) => Promise<string | undefined>
export type InlineEditSelection = {
  startOffset: number
  endOffset: number
  startLine: number
  endLine: number
  text: string
}

type LanguagePosition = {
  line: number
  character: number
}

type LanguageRange = {
  start: LanguagePosition
  end: LanguagePosition
}

export type MonacoLanguageDiagnostic = {
  range: LanguageRange
  severity?: number
  code?: string
  source?: string
  message: string
}

export type MonacoLanguageLocation = {
  uri: string
  range: LanguageRange
}

export type MonacoLanguageHover = {
  contents: string[]
  range?: LanguageRange
}

export type MonacoLanguageSymbol = {
  name: string
  detail?: string
  kind: number
  range?: LanguageRange
  selectionRange?: LanguageRange
  location?: MonacoLanguageLocation
}

export type MonacoLanguageFileEdit = {
  uri: string
  edits: {
    range: LanguageRange
    newText: string
  }[]
}

export type MonacoLanguageCodeAction = {
  title: string
  kind?: string
  isPreferred?: boolean
  files: MonacoLanguageFileEdit[]
}

export type MonacoLanguageService = {
  diagnostics: (file: string) => Promise<MonacoLanguageDiagnostic[]>
  hover: (file: string, position: LanguagePosition) => Promise<MonacoLanguageHover | undefined>
  definition: (file: string, position: LanguagePosition) => Promise<MonacoLanguageLocation[]>
  references: (file: string, position: LanguagePosition) => Promise<MonacoLanguageLocation[]>
  symbols: (file: string) => Promise<MonacoLanguageSymbol[]>
  rename: (file: string, position: LanguagePosition, newName: string) => Promise<MonacoLanguageFileEdit[]>
  codeActions?: (file: string, range: LanguageRange) => Promise<MonacoLanguageCodeAction[]>
  readFile: (file: string) => Promise<string>
  writeFile: (file: string, content: string) => Promise<void>
  /** Puts a file's unsaved text on disk before the server is asked about it; without a name, every file's. Without it the editor's text is written as it is. */
  syncFile?: (file?: string) => Promise<void>
  /** With `syncFile`: the user has text in the file that could not be put on disk. */
  unsaved?: (file: string) => boolean
  /** Tells the user why a quick fix was not applied. */
  stopped?: (message: string) => void
  filesChanged?: (files: string[]) => Promise<void>
}

let environmentReady = false

// Cursor-style inline (ghost-text) AI completions. Monaco resolves providers by
// model, so we register ONE global provider and route each model's request to the
// editor instance that owns it via this registry (keyed by model URI).
const completionRegistry = new Map<string, InlineCompleteFn>()
const completionRequests = new Map<string, AbortController>()
const languageServiceRegistry = new Map<string, MonacoLanguageService>()
let inlineProviderReady = false
let languageProvidersReady = false

const APPLY_CODE_ACTION = "vector.applyCodeAction"
const FIX_STOPPED = "A file this fix changes has edits that are not saved yet. Try again once they are."
const RENAME_STOPPED = "A file has changes that are not saved yet. Nothing was renamed; try again."

function languagePosition(position: monaco.Position): LanguagePosition {
  return {
    line: position.lineNumber - 1,
    character: position.column - 1,
  }
}

// Monaco ranges are 1-based; the language protocol is 0-based. The inverse of
// monacoRange below.
function languageRange(range: monaco.IRange): LanguageRange {
  return {
    start: { line: range.startLineNumber - 1, character: range.startColumn - 1 },
    end: { line: range.endLineNumber - 1, character: range.endColumn - 1 },
  }
}

function monacoRange(range: LanguageRange) {
  return new monaco.Range(range.start.line + 1, range.start.character + 1, range.end.line + 1, range.end.character + 1)
}

function locationUri(uri: string) {
  if (uri.startsWith("file:")) return monaco.Uri.parse(uri)
  return monaco.Uri.file(uri)
}

async function loadLocation(service: MonacoLanguageService, location: MonacoLanguageLocation) {
  const uri = locationUri(location.uri)
  if (!monaco.editor.getModel(uri)) {
    const content = await service.readFile(uri.fsPath)
    openModel(uri, content)
  }
  return {
    uri,
    range: monacoRange(location.range),
  }
}

type Written = {
  ends: LineEnds
  /** The ends at each version of the text, so undo gives the lines it brings back the ends they had. */
  past: Map<number, LineEnds>
  /** The last version the ends were brought up to. */
  version: number
}
/** `past` of a file with mixed line ends forgets its oldest versions beyond this many. */
const PAST_ENDS = 4_000_000

/** The line ends each model's file has: Monaco knows one kind for the whole of it. */
const written = new WeakMap<monaco.editor.ITextModel, Written>()
const plain = (model: monaco.editor.ITextModel) => model.getValue(monaco.editor.EndOfLinePreference.LF)

function keepEnds(model: monaco.editor.ITextModel, state: Written, ends: LineEnds) {
  state.ends = ends
  // Put in again, a version is the newest.
  state.past.delete(model.getAlternativeVersionId())
  state.past.set(model.getAlternativeVersionId(), ends)
  if (!ends.each) return
  // Versions that differ within their lines only share one list.
  const lists = [...new Set([...state.past.values()].map((old) => old.each))].filter((each) => each !== undefined)
  const all = lists.reduce((sum, each) => sum + each.length, 0)
  if (all <= PAST_ENDS) return
  const oldest = lists.find((each) => each !== ends.each)
  state.past.forEach((old, version) => {
    if (oldest && old.each === oldest) state.past.delete(version)
  })
}

/** The model stands for this text from outside, and has it already. */
function given(model: monaco.editor.ITextModel, text: string) {
  const state = written.get(model)
  if (!state) return track(model, text)
  if (fileText(model) === text) return
  keepEnds(model, state, lineEnds(text, state.ends.most))
}

function track(model: monaco.editor.ITextModel, text: string) {
  const state: Written = { ends: lineEnds(text), past: new Map(), version: model.getVersionId() }
  written.set(model, state)
  keepEnds(model, state, state.ends)
  model.onDidChangeContent((event) => follow(model, event))
}

/** Brings the ends up to a change. The editor can hear of one before the model's own listener, so both come here. */
function follow(model: monaco.editor.ITextModel, event: monaco.editor.IModelContentChangedEvent) {
  const state = written.get(model)
  if (!state || state.version >= event.versionId) return
  state.version = event.versionId
  if (event.isFlush) {
    state.past.clear()
    return keepEnds(model, state, state.ends)
  }
  const before = event.isUndoing || event.isRedoing ? state.past.get(model.getAlternativeVersionId()) : undefined
  keepEnds(model, state, before ?? changeEnds(state.ends, lineChanges(model, event.changes)))
}

/** The lines a change of the model took out and put in. */
function lineChanges(model: monaco.editor.ITextModel, changes: monaco.editor.IModelContentChange[]) {
  return changes
    .toSorted((a, b) => a.rangeOffset - b.rangeOffset)
    .reduce<{ list: LineChange[]; moved: number }>(
      (all, change) => {
        const lines = change.text.split(/\r\n|\r|\n/)
        const line = change.range.startLineNumber
        const removed = change.range.endLineNumber - line
        const added = lines.length - 1
        // Lines written over are the same lines changed: Monaco makes one change of very many small ones.
        const kept = Math.min(removed, added)
        // Put in at the end of a line, the new lines come after that line's end, not before it. Whole lines put in at
        // the start of an empty one come before it.
        const after =
          added > 0 &&
          removed === 0 &&
          (change.range.startColumn > 1 || lines[0] === "") &&
          model.getLineLength(line + all.moved + added) === lines.at(-1)!.length
        return {
          list: [...all.list, { at: after ? line : line - 1 + kept, removed: removed - kept, added: added - kept }],
          moved: all.moved + added - removed,
        }
      },
      { list: [], moved: 0 },
    ).list
}

function openModel(uri: monaco.Uri, text: string) {
  const model = monaco.editor.createModel(text, undefined, uri)
  given(model, text)
  return model
}

/** What to save: the model's text, with the file's own line end on every line. */
function fileText(model: monaco.editor.ITextModel) {
  return withLineEnds(plain(model), written.get(model)?.ends ?? { each: undefined, most: "\n" })
}

/** Whole lines replaced, put in or taken out, as the edit Monaco takes. */
function lineEdit(model: monaco.editor.ITextModel, edit: LineEdit) {
  const eol = model.getEOL()
  const text = edit.lines.join(eol)
  const last = model.getLineCount()
  const range = (fromLine: number, fromColumn: number, toLine: number, toColumn: number) =>
    new monaco.Range(fromLine, fromColumn, toLine, toColumn)
  if (edit.from === edit.to) {
    if (edit.from < last) return { range: range(edit.from + 1, 1, edit.from + 1, 1), text: text + eol }
    const end = model.getLineMaxColumn(last)
    return { range: range(last, end, last, end), text: eol + text }
  }
  if (edit.lines.length > 0) return { range: range(edit.from + 1, 1, edit.to, model.getLineMaxColumn(edit.to)), text }
  if (edit.to < last) return { range: range(edit.from + 1, 1, edit.to + 1, 1), text: "" }
  return { range: range(edit.from, model.getLineMaxColumn(edit.from), last, model.getLineMaxColumn(last)), text: "" }
}

function syncToDisk(service: MonacoLanguageService, model: monaco.editor.ITextModel) {
  if (service.syncFile) return service.syncFile(model.uri.fsPath)
  return service.writeFile(model.uri.fsPath, fileText(model))
}

/**
 * With `syncFile`: false when a file has text that is not on disk, before anything is changed. The edits are places in
 * the files on disk, and a model from an earlier visit may be behind its file, so each model is brought up to it.
 */
async function matchDisk(service: MonacoLanguageService, edits: MonacoLanguageFileEdit[]) {
  if (!service.syncFile) return true
  const files = await Promise.all(
    edits.map(async (file) => {
      const uri = locationUri(file.uri)
      const version = monaco.editor.getModel(uri)?.getVersionId()
      return { uri, version, text: await service.readFile(uri.fsPath) }
    }),
  )
  // Typed in while the files were read: also when that is saved by now, the text read is older.
  if (
    files.some(
      (file) => service.unsaved?.(file.uri.fsPath) || monaco.editor.getModel(file.uri)?.getVersionId() !== file.version,
    )
  )
    return false
  for (const file of files) {
    const model = monaco.editor.getModel(file.uri)
    if (!model) {
      openModel(file.uri, file.text)
      continue
    }
    if (plain(model) !== lineFeeds(file.text)) model.setValue(file.text)
    given(model, file.text)
  }
  return true
}

async function applyRenameEdits(service: MonacoLanguageService, edits: MonacoLanguageFileEdit[]) {
  if (!(await matchDisk(service, edits))) return false
  const changed = await Promise.all(
    edits.map(async (file) => {
      const uri = locationUri(file.uri)
      const model = monaco.editor.getModel(uri) ?? openModel(uri, await service.readFile(uri.fsPath))
      model.pushEditOperations(
        [],
        file.edits.map((edit) => ({
          range: monacoRange(edit.range),
          text: edit.newText,
          forceMoveMarkers: true,
        })),
        () => null,
      )
      await service.writeFile(uri.fsPath, fileText(model))
      return uri.fsPath
    }),
  )
  await service.filesChanged?.(changed)
  return true
}

function ensureLanguageProviders() {
  if (languageProvidersReady) return
  languageProvidersReady = true

  monaco.languages.registerHoverProvider(
    { pattern: "**" },
    {
      provideHover: async (model, position) => {
        const service = languageServiceRegistry.get(model.uri.toString())
        if (!service) return
        const result = await service.hover(model.uri.fsPath, languagePosition(position)).catch(() => undefined)
        if (!result?.contents.length) return
        return {
          contents: result.contents.map((value) => ({ value })),
          range: result.range ? monacoRange(result.range) : undefined,
        }
      },
    },
  )

  monaco.languages.registerDefinitionProvider(
    { pattern: "**" },
    {
      provideDefinition: async (model, position) => {
        const service = languageServiceRegistry.get(model.uri.toString())
        if (!service) return []
        const locations = await service.definition(model.uri.fsPath, languagePosition(position)).catch(() => [])
        return Promise.all(locations.map((location) => loadLocation(service, location)))
      },
    },
  )

  monaco.languages.registerReferenceProvider(
    { pattern: "**" },
    {
      provideReferences: async (model, position) => {
        const service = languageServiceRegistry.get(model.uri.toString())
        if (!service) return []
        const locations = await service.references(model.uri.fsPath, languagePosition(position)).catch(() => [])
        return Promise.all(locations.map((location) => loadLocation(service, location)))
      },
    },
  )

  monaco.languages.registerDocumentSymbolProvider(
    { pattern: "**" },
    {
      provideDocumentSymbols: async (model) => {
        const service = languageServiceRegistry.get(model.uri.toString())
        if (!service) return []
        const symbols = await service.symbols(model.uri.fsPath).catch(() => [])
        return symbols.flatMap((symbol) => {
          const range = symbol.range ?? symbol.location?.range
          const selectionRange = symbol.selectionRange ?? range
          if (!range || !selectionRange) return []
          return [
            {
              name: symbol.name,
              detail: symbol.detail ?? "",
              kind: symbol.kind as monaco.languages.SymbolKind,
              range: monacoRange(range),
              selectionRange: monacoRange(selectionRange),
              tags: [],
            },
          ]
        })
      },
    },
  )

  // The lightbulb: extract function, inline variable, add the missing import,
  // fix this diagnostic. Edits are applied through the same path as rename
  // rather than handed back to Monaco, because an action can touch files that
  // have no open model and Monaco will not create one for us.
  monaco.editor.registerCommand(APPLY_CODE_ACTION, async (_accessor, key: string, files: MonacoLanguageFileEdit[]) => {
    const service = languageServiceRegistry.get(key)
    if (!service || !files?.length) return
    if (!(await applyRenameEdits(service, files))) service.stopped?.(FIX_STOPPED)
  })

  monaco.languages.registerCodeActionProvider(
    { pattern: "**" },
    {
      provideCodeActions: async (model, range) => {
        const key = model.uri.toString()
        const service = languageServiceRegistry.get(key)
        if (!service?.codeActions) return { actions: [], dispose: () => {} }
        // The server reads the file from disk, so unsaved edits must land first
        // or it computes actions against stale text.
        await syncToDisk(service, model)
        const found = await service.codeActions(model.uri.fsPath, languageRange(range)).catch(() => [])
        return {
          actions: found.map((action) => ({
            title: action.title,
            kind: action.kind ?? "refactor",
            isPreferred: action.isPreferred,
            command: { id: APPLY_CODE_ACTION, title: action.title, arguments: [key, action.files] },
          })),
          dispose: () => {},
        }
      },
    },
  )

  monaco.languages.registerRenameProvider(
    { pattern: "**" },
    {
      provideRenameEdits: async (model, position, newName) => {
        const service = languageServiceRegistry.get(model.uri.toString())
        if (!service) return { edits: [] }
        // A rename may reach any file.
        await (service.syncFile ? service.syncFile() : syncToDisk(service, model))
        const version = model.getVersionId()
        const edits = await service.rename(model.uri.fsPath, languagePosition(position), newName)
        // With `syncFile`, text typed meanwhile has moved the places the server named.
        if (service.syncFile && model.getVersionId() !== version) return { edits: [], rejectReason: RENAME_STOPPED }
        if (!(await applyRenameEdits(service, edits))) return { edits: [], rejectReason: RENAME_STOPPED }
        return { edits: [] }
      },
    },
  )
}

function ensureInlineProvider() {
  if (inlineProviderReady) return
  inlineProviderReady = true
  monaco.languages.registerInlineCompletionsProvider(
    { pattern: "**" },
    {
      provideInlineCompletions: async (model, position, _context, token) => {
        const uri = model.uri.toString()
        const complete = completionRegistry.get(uri)
        if (!complete) return { items: [] }
        completionRequests.get(uri)?.abort()
        const controller = new AbortController()
        completionRequests.set(uri, controller)
        const cancellation = token.onCancellationRequested(() => controller.abort())
        if (token.isCancellationRequested) controller.abort()
        try {
          // Debounce: only ask the model once the user pauses; keep cancellation connected during generation too.
          await new Promise((resolve) => setTimeout(resolve, 400))
          if (controller.signal.aborted) return { items: [] }
          const prefix = model.getValueInRange(new monaco.Range(1, 1, position.lineNumber, position.column))
          const lastLine = model.getLineCount()
          const suffix = model.getValueInRange(
            new monaco.Range(position.lineNumber, position.column, lastLine, model.getLineMaxColumn(lastLine)),
          )
          const suggestion = await complete(
            {
              path: model.uri.fsPath,
              prefix,
              suffix,
              language: model.getLanguageId(),
              cursorLine: position.lineNumber,
            },
            controller.signal,
          ).catch(() => undefined)
          if (!suggestion || controller.signal.aborted) return { items: [] }
          return {
            items: [
              {
                insertText: suggestion,
                range: new monaco.Range(position.lineNumber, position.column, position.lineNumber, position.column),
              },
            ],
          }
        } finally {
          cancellation.dispose()
          if (completionRequests.get(uri) === controller) completionRequests.delete(uri)
        }
      },
      disposeInlineCompletions: () => {},
    },
  )
}

function ensureMonacoEnvironment() {
  if (environmentReady) return
  environmentReady = true
  self.MonacoEnvironment = {
    getWorker(_workerId: string, label: string) {
      if (label === "json") return new jsonWorker()
      if (label === "css" || label === "scss" || label === "less") return new cssWorker()
      if (label === "html" || label === "handlebars" || label === "razor") return new htmlWorker()
      if (label === "typescript" || label === "javascript") return new tsWorker()
      return new editorWorker()
    },
  }
  // Vector's editor is backed by the repository LSP below, which resolves the
  // workspace tsconfig, package graph, and aliases. Monaco's standalone worker
  // sees only one open model and otherwise paints valid imports and JSX red.
  // Keep its completions and syntax services, but let the workspace LSP own
  // diagnostics so users see the same result as the repository toolchain.
  const diagnostics = { noSemanticValidation: true, noSyntaxValidation: true, noSuggestionDiagnostics: true }
  const typescript = monaco.languages.typescript as unknown as {
    typescriptDefaults: { setDiagnosticsOptions: (options: typeof diagnostics) => void }
    javascriptDefaults: { setDiagnosticsOptions: (options: typeof diagnostics) => void }
  }
  typescript.typescriptDefaults.setDiagnosticsOptions(diagnostics)
  typescript.javascriptDefaults.setDiagnosticsOptions(diagnostics)
  monaco.editor.defineTheme("vector-dark", {
    base: "vs-dark",
    inherit: true,
    // Keep syntax expressive while the editor chrome stays neutral and mature.
    rules: [
      { token: "comment", foreground: "6f5f96", fontStyle: "italic" },
      { token: "keyword", foreground: "b18aff" },
      { token: "string", foreground: "f5a3e0" },
      { token: "number", foreground: "9ff0c8" },
      { token: "regexp", foreground: "ff9ab8" },
      { token: "type", foreground: "82e8e0" },
      { token: "class", foreground: "82e8e0" },
      { token: "function", foreground: "d0b8ff" },
      { token: "variable", foreground: "c7d6ff" },
      { token: "constant", foreground: "b18aff" },
      { token: "operator", foreground: "9d8fc0" },
      { token: "delimiter", foreground: "9d8fc0" },
      { token: "tag", foreground: "b18aff" },
      { token: "attribute.name", foreground: "c7d6ff" },
      { token: "attribute.value", foreground: "f5a3e0" },
      { token: "string.key.json", foreground: "c7d6ff" },
      { token: "string.value.json", foreground: "f5a3e0" },
      { token: "keyword.json", foreground: "b18aff" },
      { token: "number.json", foreground: "9ff0c8" },
    ],
    colors: {
      "editor.background": "#111111",
      "editor.foreground": "#dedede",
      "editorGutter.background": "#111111",
      "editorLineNumber.foreground": "#626262",
      "editorLineNumber.activeForeground": "#bdbdbd",
      "editor.lineHighlightBackground": "#1b1b1b",
      "editor.lineHighlightBorder": "#00000000",
      "editor.selectionBackground": "#4b2f8f80",
      "editor.inactiveSelectionBackground": "#40335f59",
      "editor.selectionHighlightBackground": "#40335f4d",
      "editorCursor.foreground": "#c9b0ff",
      "editorIndentGuide.background1": "#282828",
      "editorIndentGuide.activeBackground1": "#555555",
      "editorWhitespace.foreground": "#303030",
      "editorWidget.background": "#191919",
      "editorWidget.border": "#383838",
      "editorHoverWidget.background": "#191919",
      "editorHoverWidget.border": "#383838",
      "editorSuggestWidget.background": "#191919",
      "editorSuggestWidget.border": "#383838",
      "editorSuggestWidget.selectedBackground": "#292929",
      "editorGhostText.foreground": "#6f6f6f",
      "editorBracketMatch.background": "#00000000",
      "editorBracketMatch.border": "#7c5ce6",
      "minimap.background": "#111111",
      "editorStickyScroll.background": "#111111",
      "editorStickyScrollHover.background": "#1b1b1b",
      "editorOverviewRuler.border": "#00000000",
      "scrollbarSlider.background": "#ffffff20",
      "scrollbarSlider.hoverBackground": "#ffffff32",
      "scrollbarSlider.activeBackground": "#ffffff46",
    },
  })
}

function modelFor(path: string, value: string) {
  const uri = monaco.Uri.file(path || "untitled.txt")
  const existing = monaco.editor.getModel(uri)
  if (!existing) return openModel(uri, value)
  if (plain(existing) !== lineFeeds(value)) existing.setValue(value)
  given(existing, value)
  return existing
}

const cssId = (value: string) => value.replace(/[^a-z0-9_-]/gi, "")

// Monaco decorations take class names, not inline colours, so each colour is
// injected as a rule once and reused. The rules carry nothing but the colour,
// so they are keyed by it rather than by agent: the colours are bounded by the
// palette and the configured agent colours, while agent ids (one per session)
// are not, and the stylesheet would otherwise grow and be rewritten for each.
// Rules accumulate, so two editors never drop each other's colours.
const colorClass = (color: string) => `c-${cssId(color.toLowerCase())}`

const attributionRules = new Map<string, string>()
let attributionStyleEl: HTMLStyleElement | undefined
function attributionStyles(entries: readonly Pick<AgentAttribution, "color">[]) {
  let changed = false
  for (const entry of entries) {
    const id = colorClass(entry.color)
    if (attributionRules.has(id)) continue
    attributionRules.set(
      id,
      [
        `.vector-agent-gutter.vector-agent-${id}{border-left:2px solid ${entry.color};margin-left:2px}`,
        `.vector-agent-line.vector-agent-${id}{background:${entry.color}14}`,
      ].join(""),
    )
    changed = true
  }
  if (!changed) return
  attributionStyleEl ??= (() => {
    const el = document.createElement("style")
    el.dataset.vectorAgentAttribution = "true"
    document.head.appendChild(el)
    return el
  })()
  attributionStyleEl.textContent = [...attributionRules.values()].join("")
}

export type MonacoReveal = {
  line: number
  endLine?: number
  /** Date.now() at the reveal: a change key so the same lines can be revealed
      twice in a row, and the clock the agent cursor fades on. */
  token: number
}

export type MonacoAgentCursor = {
  agentId: string
  agentName: string
  color: string
  line: number
  /** editing: the call is running. waiting: it needs approval. landed (the default): the edit is on disk. */
  state?: "editing" | "waiting" | "landed"
  /** Where an editing or waiting agent's change will land. */
  pending?: LineRange
  /** When the cursor last moved. A landed cursor clears ATTRIBUTION_TTL_MS after it. */
  token?: number
}

/** Replay the next change to the value as typing, in this agent's colour. */
export type MonacoTyping = {
  /** Date.now() when armed. Each token plays at most once, and only while fresh. */
  token: number
  agentId?: string
  agentName?: string
  color?: string
}

// The agent cursor is a collaborator-style marker: a tinted line with a
// blinking caret and the agent's name after the text, in the agent's colour.
// A call still running or waiting for approval also tints, dashed, the lines
// its change will land on.
const CURSOR_BASE_RULES = [
  "@keyframes vector-agent-caret{0%,49%{opacity:1}50%,100%{opacity:.15}}",
  ".vector-agent-cursor-label{display:inline-block;margin-left:14px;padding:0 6px;border-radius:4px;font-size:10px;font-weight:600;line-height:1.5;letter-spacing:.02em;font-family:ui-sans-serif,system-ui,sans-serif;font-style:normal;vertical-align:middle;white-space:nowrap;pointer-events:none;user-select:none}",
  '.vector-agent-cursor-label::before{content:"";display:inline-block;width:2px;height:1.1em;margin-right:6px;vertical-align:text-bottom;border-radius:1px;background:currentColor;animation:vector-agent-caret 1s steps(1) infinite}',
  ".vector-agent-cursor-waiting{font-style:italic}",
  ".vector-agent-cursor-waiting::before{animation:none;opacity:.55}",
].join("")

const cursorRules = new Map<string, string>()
let cursorStyleEl: HTMLStyleElement | undefined
function cursorStyles(cursors: readonly Pick<MonacoAgentCursor, "color">[]) {
  if (!cursors.length) return
  let changed = !cursorStyleEl
  for (const cursor of cursors) {
    const id = colorClass(cursor.color)
    if (cursorRules.has(id)) continue
    cursorRules.set(
      id,
      [
        `.vector-agent-cursor-line.vector-agent-cursor-${id}{box-shadow:inset 2px 0 0 ${cursor.color}}`,
        `.vector-agent-cursor-label.vector-agent-cursor-${id}{color:${cursor.color};background:${cursor.color}22}`,
        `.vector-agent-pending.vector-agent-pending-${id}{background:${cursor.color}0d}`,
        `.vector-agent-pending-gutter.vector-agent-pending-${id}{border-left:2px dashed ${cursor.color};margin-left:2px}`,
      ].join(""),
    )
    changed = true
  }
  if (!changed) return
  cursorStyleEl ??= (() => {
    const el = document.createElement("style")
    el.dataset.vectorAgentCursor = "true"
    document.head.appendChild(el)
    return el
  })()
  cursorStyleEl.textContent = CURSOR_BASE_RULES + [...cursorRules.values()].join("")
}

/** Another look for this editor (signature/screens/session-tools/code-look.ts). Without one it draws as it always has. */
export type MonacoLook = {
  /** Runs once before the first editor with this look is created: defines the theme. */
  prepare: () => void
  theme: string
  options: monaco.editor.IEditorOptions
  /** Where the code starts, in px from the editor's left edge. */
  contentLeft: number
  /** A reveal puts the agent's line this many lines below the top. */
  linesAbove: number
  /** The words beside an agent's caret. */
  label: (cursor: MonacoAgentCursor, waiting: boolean) => string
  /** Extra classes for the line an agent's caret is on. */
  cursorLine: monaco.editor.IModelDecorationOptions
  /** Marks for the file on screen, painted again whenever its text is replaced. */
  readonly decorations: monaco.editor.IModelDeltaDecoration[]
  /** What outlives one editor: where each file was left, where typing moved its marks, and the last reveal followed. */
  memory: {
    files: Map<
      string,
      {
        view: monaco.editor.ICodeEditorViewState | null
        text: string
        marks?: { key: string; ranges: monaco.Range[] }
      }
    >
    revealed?: number
  }
}

const marksKey = (decorations: monaco.editor.IModelDeltaDecoration[]) =>
  decorations.map((item) => Object.values(item.range).join(":")).join(" ")

// Time between typed chunks: at most TYPING_MAX_STEPS of these, so a replay
// stays well under a second.
const TYPING_FRAME_MS = 24

/** Monaco adds this to `lineDecorationsWidth` for its folding arrows. */
const FOLDING_WIDTH = 16

function prefersReducedMotion() {
  try {
    return globalThis.matchMedia?.("(prefers-reduced-motion: reduce)").matches === true
  } catch {
    return false
  }
}

export function MonacoCodeEditor(props: {
  path: string
  value: string
  /** Agents whose recent edits should be attributed in the gutter and margin. */
  attributions?: AgentAttribution[]
  /** Scroll the given lines into view (only when this editor shows the matching model). */
  reveal?: MonacoReveal
  /** Where an agent last typed; drawn as a named caret that clears after ATTRIBUTION_TTL_MS. */
  cursor?: MonacoAgentCursor
  /** Every agent's cursor on this file. Takes precedence over `cursor`. */
  cursors?: MonacoAgentCursor[]
  /** Replay the next external change to `value` as the agent typing it. */
  typing?: MonacoTyping
  readOnly?: boolean
  onChange: (next: string) => void
  onSave?: (value: string) => void
  /** Cursor-style ghost-text completion source. When provided (and enabled by the
      caller), Monaco shows the returned code as an inline suggestion; Tab accepts. */
  inlineComplete?: InlineCompleteFn
  /** Invoked when the user presses Cmd/Ctrl+K to request an inline AI edit. */
  onInlineEdit?: (selection: InlineEditSelection) => void
  /** Real compiler/language-server features supplied by the active workspace. */
  languageService?: MonacoLanguageService
  /** Read once, when the editor is created; only its decorations are followed. */
  look?: MonacoLook
}) {
  const editorSettings = useSettings().editor
  let host: HTMLDivElement | undefined
  let attributionCollection: ReturnType<monaco.editor.IStandaloneCodeEditor["createDecorationsCollection"]> | undefined
  let cursorCollection: ReturnType<monaco.editor.IStandaloneCodeEditor["createDecorationsCollection"]> | undefined
  let cursorTimer: ReturnType<typeof setTimeout> | undefined
  let lookCollection: ReturnType<monaco.editor.IStandaloneCodeEditor["createDecorationsCollection"]> | undefined
  let lookPainted: { model: monaco.editor.ITextModel; key: string } | undefined
  let revealedToken = untrack(() => props.look?.memory.revealed)
  let editor: monaco.editor.IStandaloneCodeEditor | undefined
  let applyingExternal = false
  // The text last given from outside: while the model still has it, the user has typed nothing on top.
  let shownText: string | undefined
  // The value it came from: the same, but for a file with mixed line endings.
  let shownFrom: string | undefined
  // Text from outside comes in under the caret where the page saves only what was typed.
  const follows = () => props.look !== undefined || props.languageService?.syncFile !== undefined
  let registeredUri: string | undefined
  let diagnosticsTimer: ReturnType<typeof setTimeout> | undefined
  // An agent edit being replayed as typing (see playTyping).
  let animation: { model: monaco.editor.ITextModel; target: string; token: number; finish: () => void } | undefined
  let consumedTyping: number | undefined
  let typingCaret: { agentId: string; agentName: string; color: string; line: number } | undefined

  // Route this editor's model to props.inlineComplete (read lazily so it stays current).
  const syncCompletion = () => {
    const uri = editor?.getModel()?.uri.toString()
    if (registeredUri && registeredUri !== uri) {
      completionRequests.get(registeredUri)?.abort()
      completionRegistry.delete(registeredUri)
    }
    registeredUri = uri
    if (!uri) return
    if (props.inlineComplete) completionRegistry.set(uri, (input, signal) => props.inlineComplete!(input, signal))
    else {
      completionRequests.get(uri)?.abort()
      completionRegistry.delete(uri)
    }
    if (props.languageService) languageServiceRegistry.set(uri, props.languageService)
    else languageServiceRegistry.delete(uri)
  }

  const refreshDiagnostics = async () => {
    const model = editor?.getModel()
    if (!model) return
    const service = languageServiceRegistry.get(model.uri.toString())
    if (!service) {
      monaco.editor.setModelMarkers(model, "vector-lsp", [])
      return
    }
    const diagnostics = await service.diagnostics(model.uri.fsPath).catch(() => [])
    if (editor?.getModel() !== model) return
    monaco.editor.setModelMarkers(
      model,
      "vector-lsp",
      diagnostics.map((diagnostic) => ({
        ...monacoRange(diagnostic.range),
        severity:
          diagnostic.severity === 1
            ? monaco.MarkerSeverity.Error
            : diagnostic.severity === 2
              ? monaco.MarkerSeverity.Warning
              : diagnostic.severity === 3
                ? monaco.MarkerSeverity.Info
                : monaco.MarkerSeverity.Hint,
        code: diagnostic.code,
        source: diagnostic.source ?? "language server",
        message: diagnostic.message,
      })),
    )
  }

  const scheduleDiagnostics = (delay = 1_100) => {
    if (diagnosticsTimer) clearTimeout(diagnosticsTimer)
    diagnosticsTimer = setTimeout(() => void refreshDiagnostics(), delay)
  }

  onMount(() => {
    if (!host) return
    ensureMonacoEnvironment()
    ensureInlineProvider()
    ensureLanguageProviders()
    const look = props.look
    look?.prepare()
    editor = monaco.editor.create(host, {
      model: modelFor(props.path, props.value),
      theme: "vector-dark",
      automaticLayout: true,
      fontSize: 13,
      fontFamily: '"SFMono-Regular", "Cascadia Code", "Roboto Mono", ui-monospace, monospace',
      fontLigatures: true,
      fontWeight: "450",
      minimap: { enabled: true, renderCharacters: false, maxColumn: 80, side: "right" },
      smoothScrolling: true,
      cursorBlinking: "smooth",
      cursorSmoothCaretAnimation: "on",
      scrollBeyondLastLine: false,
      padding: { top: 14, bottom: 14 },
      bracketPairColorization: { enabled: true },
      stickyScroll: { enabled: true },
      renderLineHighlight: "all",
      renderLineHighlightOnlyWhenFocus: false,
      roundedSelection: true,
      guides: { indentation: true, bracketPairs: false },
      overviewRulerBorder: false,
      hideCursorInOverviewRuler: true,
      scrollbar: { verticalScrollbarSize: 10, horizontalScrollbarSize: 10, useShadows: false },
      tabSize: 2,
      inlineSuggest: { enabled: true },
      quickSuggestions: { other: true, comments: false, strings: true },
      suggestOnTriggerCharacters: true,
      acceptSuggestionOnEnter: "on",
      tabCompletion: "on",
      snippetSuggestions: "top",
      wordBasedSuggestions: "matchingDocuments",
      formatOnPaste: true,
      formatOnType: true,
      autoClosingBrackets: "always",
      autoClosingQuotes: "always",
      autoIndent: "full",
      readOnly: Boolean(props.readOnly),
      ...(look ? { theme: look.theme, ...look.options } : {}),
    })
    if (look) {
      // The width of the line numbers follows the font, so the gutter's last part takes what is left.
      const layout = editor.getLayoutInfo()
      editor.updateOptions({ lineDecorationsWidth: look.contentLeft - layout.lineNumbersWidth - FOLDING_WIDTH })
      editor.onDidChangeModel(paintLook)
      const left = look.memory.files.get(editor.getModel()?.uri.toString() ?? "")
      if (left?.view) editor.restoreViewState(left.view)
    }
    // Text composed with an input method. The browser tells only the editor of it, not the page.
    editor.onDidCompositionStart(() => editor?.getDomNode()?.toggleAttribute("data-composing", true))
    editor.onDidCompositionEnd(() => editor?.getDomNode()?.toggleAttribute("data-composing", false))
    // The user took the editor: land the rest of a replay at once.
    editor.onDidFocusEditorText(() => animation?.finish())
    editor.onDidChangeModelContent((event) => {
      const changed = editor?.getModel()
      if (changed) follow(changed, event)
      const uri = changed?.uri.toString()
      if (uri) completionRequests.get(uri)?.abort()
      if (applyingExternal) return
      props.onChange(fileText(editor!.getModel()!))
      scheduleDiagnostics()
    })
    editor.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.KeyS, () => {
      props.onSave?.(fileText(editor!.getModel()!))
    })
    editor.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.KeyK, () => {
      const selection = editor?.getSelection()
      const model = editor?.getModel()
      if (!selection || !model) return
      const text = fileText(model)
      const startOffset = offsetOf(text, selection.getStartPosition())
      const endOffset = offsetOf(text, selection.getEndPosition())
      props.onInlineEdit?.({
        startOffset,
        endOffset,
        startLine: selection.startLineNumber,
        endLine: selection.endLineNumber,
        text: text.slice(startOffset, endOffset),
      })
    })
    syncCompletion()
    scheduleDiagnostics(0)
    onCleanup(() => {
      if (registeredUri) completionRequests.get(registeredUri)?.abort()
      if (registeredUri) completionRegistry.delete(registeredUri)
      if (registeredUri) languageServiceRegistry.delete(registeredUri)
      if (diagnosticsTimer) clearTimeout(diagnosticsTimer)
      if (cursorTimer) clearTimeout(cursorTimer)
      // Models outlive the editor, so never leave one half-typed.
      animation?.finish()
      remember()
      editor?.dispose()
    })
  })

  // Sync an external value in without setValue: setValue discards decorations
  // and the undo stack, so per-agent attribution would vanish on the very
  // update that produced it. Only the lines that differ are replaced, so the
  // marks on the others stay, and every caret stays with its line.
  const applyExternal = (model: monaco.editor.ITextModel, value: string) => {
    if (!editor) return
    if (follows() && value === shownFrom && plain(model) === shownText) return
    shownFrom = value
    shownText = lineFeeds(value)
    // Only the line ends can differ, and the next save must have the new ones.
    if (plain(model) === shownText) {
      // The words were there, as when git writes other ends: undo must not bring the old ones back.
      if (fileText(model) !== value) written.get(model)?.past.clear()
      return given(model, value)
    }
    const moves = textMoves(plain(model), shownText)
    const selections = editor.getSelections()
    const moved = selections?.map((selection) => {
      const start = moves.place({ line: selection.startLineNumber, column: selection.startColumn })
      const caret = { line: selection.endLineNumber, column: selection.endColumn }
      const end = selection.isEmpty() ? start : moves.end(caret)
      return monaco.Selection.createWithDirection(
        start.line,
        start.column,
        end.line,
        end.column,
        selection.getDirection(),
      )
    })
    applyingExternal = true
    // A step of its own for undo, or taking back a letter would take the other side's change with it.
    model.pushStackElement()
    model.pushEditOperations(
      selections,
      moves.edits.map((edit) => lineEdit(model, edit)),
      () => moved ?? null,
    )
    model.pushStackElement()
    applyingExternal = false
    given(model, value)
    // Monaco keeps a caret's offset in a rewritten block, which can be another line.
    if (moved) editor.setSelections(moved)
    lookPainted = undefined
  }

  // With a look, a tab the user comes back to is where they left it.
  const remember = () => {
    const model = editor?.getModel()
    if (!editor || !props.look || !model) return
    props.look.memory.files.set(model.uri.toString(), {
      view: editor.saveViewState(),
      text: model.getValue(),
      marks:
        lookPainted?.model === model && lookCollection
          ? { key: lookPainted.key, ranges: lookCollection.getRanges() }
          : undefined,
    })
  }

  // Replays an agent's landed edit as typing. The replaced span goes at once,
  // then the new text arrives over at most TYPING_MAX_STEPS frames with the
  // agent's caret at its end. The model's own text is the "before", so nothing
  // else needs plumbing. Every step is an external edit (no drafts, no
  // language-server churn), and the whole replay is one undo step.
  const playTyping = (model: monaco.editor.ITextModel, after: string, typing: MonacoTyping) => {
    if (!editor) return false
    const plan = typingPlan(model.getValue(), lineFeeds(after).replaceAll("\n", model.getEOL()))
    const steps = plan ? typingSteps(plan.insert) : []
    if (!plan || !steps.length) return false
    const selections = editor.getSelections()
    const at = (offset: number) => model.getPositionAt(offset)
    const edit = (range: monaco.IRange, text: string) => {
      applyingExternal = true
      model.pushEditOperations(selections, [{ range, text, forceMoveMarkers: true }], () => null)
      applyingExternal = false
    }
    const agent = {
      agentId: typing.agentId ?? "agent",
      agentName: typing.agentName ?? "Agent",
      color: typing.color ?? "#9374ec",
    }
    let typed = 0
    let index = 0
    let frame = 0
    let last = 0
    const insert = (text: string) => {
      const position = at(plan.offset + typed)
      edit(monaco.Range.fromPositions(position, position), text)
      typed += text.length
    }
    const finish = () => {
      if (animation?.finish !== finish) return
      if (frame) cancelAnimationFrame(frame)
      frame = 0
      // Land whatever is left in one edit, so the model always ends on the agent's text.
      if (typed < plan.insert.length) insert(plan.insert.slice(typed))
      model.pushStackElement()
      given(model, after)
      shownText = plain(model)
      shownFrom = after
      animation = undefined
      typingCaret = undefined
      if (editor?.getModel() === model) paintAttributions(model)
      paintCursors()
      lookPainted = undefined
      paintLook()
    }
    const tick = (time: number) => {
      frame = 0
      if (animation?.finish !== finish) return
      if (editor?.getModel() !== model) return finish()
      if (last && time - last < TYPING_FRAME_MS) {
        frame = requestAnimationFrame(tick)
        return
      }
      last = time
      insert(steps[index]!)
      index += 1
      const end = at(plan.offset + typed)
      typingCaret = { ...agent, line: end.lineNumber }
      paintCursors()
      editor.revealLineInCenterIfOutsideViewport(end.lineNumber, monaco.editor.ScrollType.Smooth)
      if (index >= steps.length) return finish()
      frame = requestAnimationFrame(tick)
    }
    model.pushStackElement()
    if (plan.deleteLength) edit(monaco.Range.fromPositions(at(plan.offset), at(plan.offset + plan.deleteLength)), "")
    animation = { model, target: after, token: typing.token, finish }
    typingCaret = { ...agent, line: at(plan.offset).lineNumber }
    paintCursors()
    editor.revealLineInCenterIfOutsideViewport(typingCaret.line, monaco.editor.ScrollType.Smooth)
    frame = requestAnimationFrame(tick)
    return true
  }

  // Keep the completion route pointed at the current model / callback.
  createEffect(() => {
    props.inlineComplete
    props.languageService
    syncCompletion()
    scheduleDiagnostics(0)
  })

  // Honor the app's editor settings live.
  createEffect(() => {
    editor?.updateOptions({
      wordWrap: props.look?.options.wordWrap ?? (editorSettings.wordWrap() ? "on" : "off"),
      lineNumbers: editorSettings.showLineNumbers() ? "on" : "off",
      renderLineHighlight: editorSettings.highlightActiveLine() ? "all" : "none",
      renderWhitespace: editorSettings.renderWhitespace() ? "all" : "selection",
      readOnly: Boolean(props.readOnly),
    })
  })

  createEffect(() => {
    const path = props.path
    const value = props.value
    const typing = props.typing
    if (!editor) return
    const current = editor.getModel()
    const nextUri = monaco.Uri.file(path || "untitled.txt")
    if (current?.uri.toString() !== nextUri.toString()) {
      animation?.finish()
      applyingExternal = true
      remember()
      const next = modelFor(path, value)
      editor.setModel(next)
      shownText = plain(next)
      shownFrom = value
      const left = props.look?.memory.files.get(nextUri.toString())
      if (left?.view) editor.restoreViewState(left.view)
      applyingExternal = false
      syncCompletion()
      scheduleDiagnostics(0)
      return
    }
    if (!current) return
    if (animation) {
      // Still typing towards this text: the replay paints when it ends. A newer
      // value or a newer agent edit lands the rest at once instead.
      if (animation.model === current && animation.target === value && (!typing || typing.token === animation.token))
        return
      animation.finish()
    }
    // Sync the agent's text in BEFORE painting: applyExternal replaces the lines
    // that differ, which drags every decoration inside them to the end of the
    // edit. Painting first would collapse the stripes onto one line.
    const untouched = follows() && plain(current) === shownText
    if (!editor.hasTextFocus() || untouched) {
      const replay =
        !editor.hasTextFocus() &&
        typing !== undefined &&
        typing.token !== consumedTyping &&
        Date.now() - typing.token < TYPING_ARM_MS &&
        plain(current) !== lineFeeds(value) &&
        !prefersReducedMotion()
      if (replay) {
        consumedTyping = typing.token
        if (playTyping(current, value, typing)) return
      }
      applyExternal(current, value)
    }
    // What was typed has come back as the value: from here it counts as given.
    if (plain(current) === lineFeeds(value)) {
      shownText = plain(current)
      shownFrom = value
    }
    paintAttributions(current)
  })

  // Paint one gutter stripe and line highlight per agent that recently edited
  // this file, so several agents working at once are visually distinguishable.
  const paintAttributions = (current: monaco.editor.ITextModel) => {
    if (!editor) return
    const attributions = activeAttributions(props.attributions ?? [], Date.now())
    {
      attributionStyles(attributions)
      attributionCollection ??= editor.createDecorationsCollection()
      attributionCollection.set(
        attributions.flatMap((entry) =>
          entry.ranges
            .filter((range) => range.start >= 1 && range.end >= range.start)
            .map((range) => ({
              range: new monaco.Range(range.start, 1, Math.min(range.end, current.getLineCount()), 1),
              options: {
                isWholeLine: true,
                className: `vector-agent-line vector-agent-${colorClass(entry.color)}`,
                linesDecorationsClassName: `vector-agent-gutter vector-agent-${colorClass(entry.color)}`,
                hoverMessage: { value: `Edited by ${entry.agentName}` },
                overviewRuler: { color: entry.color, position: monaco.editor.OverviewRulerLane.Left },
              },
            })),
        ),
      )
    }
  }

  // Follow-the-agent reveal. Keyed on the token so a repeat edit to the same
  // lines still scrolls. The user opted into following, so this reveals even
  // while the editor has focus, and first syncs the agent's text in (the
  // focus guard above would otherwise leave the buffer stale).
  createEffect(() => {
    const reveal = props.reveal
    if (!reveal || !editor || reveal.token === revealedToken) return
    // The token is the edit's timestamp. On a remount revealedToken starts
    // empty again, so without this an edit from minutes ago would scroll the
    // editor the moment the user reopens that tab.
    if (Date.now() - reveal.token >= ATTRIBUTION_TTL_MS) return
    const model = editor.getModel()
    if (!model || model.uri.toString() !== monaco.Uri.file(props.path || "untitled.txt").toString()) return
    revealedToken = reveal.token
    const memory = untrack(() => props.look?.memory)
    if (memory) memory.revealed = reveal.token
    // A replay in progress scrolls with its own caret and paints when it ends.
    if (animation?.model === model) return
    // Untracked: a reveal is a one-shot on its token, not a reaction to typing.
    applyExternal(
      model,
      untrack(() => props.value),
    )
    // That replace moved the decorations painted above, so put them back.
    paintAttributions(model)
    const total = model.getLineCount()
    const line = Math.min(Math.max(1, reveal.line), total)
    const endLine = Math.min(Math.max(line, reveal.endLine ?? line), total)
    const look = untrack(() => props.look)
    if (look) {
      // `visible` counts from the top of the viewport; a line under its edge is not one the user can see.
      const top = editor.getTopForLineNumber(line) - editor.getScrollTop()
      if (top >= 0 && top < editor.getLayoutInfo().height - editor.getOption(monaco.editor.EditorOption.lineHeight))
        return
      const above = editor.getTopForLineNumber(Math.max(1, line - look.linesAbove)) - editor.getTopForLineNumber(1)
      editor.setScrollTop(
        above,
        prefersReducedMotion() ? monaco.editor.ScrollType.Immediate : monaco.editor.ScrollType.Smooth,
      )
      return
    }
    editor.revealRangeInCenterIfOutsideViewport(new monaco.Range(line, 1, endLine, 1), monaco.editor.ScrollType.Smooth)
  })

  const cursorList = (): MonacoAgentCursor[] => {
    if (props.cursors) return props.cursors
    return props.cursor ? [{ ...props.cursor, token: props.cursor.token ?? props.reveal?.token }] : []
  }

  // The agents' cursors: a tinted line plus a caret-and-name label injected
  // after the text, one per agent, so subagents, parallel agents and external
  // agents stay distinguishable on one file. A landed cursor fades on the same
  // clock as the line attributions; a running or waiting one stays until its
  // call resolves. During a replay the typing agent's caret follows the text.
  const paintCursors = () => {
    if (!editor) return
    if (cursorTimer) clearTimeout(cursorTimer)
    cursorTimer = undefined
    cursorCollection ??= editor.createDecorationsCollection()
    const model = editor.getModel()
    if (!model || model.uri.toString() !== monaco.Uri.file(untrack(() => props.path) || "untitled.txt").toString()) {
      cursorCollection.clear()
      return
    }
    const now = Date.now()
    let expires = Infinity
    const list = untrack(cursorList).filter((cursor) => {
      if (cursor.state === "editing" || cursor.state === "waiting" || cursor.token === undefined) return true
      const remaining = ATTRIBUTION_TTL_MS - (now - cursor.token)
      if (remaining <= 0) return false
      expires = Math.min(expires, remaining)
      return true
    })
    const caret = typingCaret
    const shown: MonacoAgentCursor[] =
      caret && !list.some((cursor) => cursor.agentId === caret.agentId)
        ? [...list, { agentId: caret.agentId, agentName: caret.agentName, color: caret.color, line: caret.line }]
        : list
    cursorStyles(shown)
    const total = model.getLineCount()
    const clamp = (line: number) => Math.min(Math.max(1, line), total)
    cursorCollection.set(
      shown.flatMap((cursor) => {
        const id = colorClass(cursor.color)
        const typingHere = caret !== undefined && caret.agentId === cursor.agentId
        const line = clamp(typingHere && caret ? caret.line : cursor.line)
        const column = model.getLineMaxColumn(line)
        const waiting = cursor.state === "waiting" && !typingHere
        const look = untrack(() => props.look)
        const label = look
          ? look.label(cursor, waiting)
          : waiting
            ? `${cursor.agentName} · waiting for approval`
            : typingHere || cursor.state === "editing"
              ? `${cursor.agentName} · editing`
              : cursor.agentName
        const decorations: monaco.editor.IModelDeltaDecoration[] = [
          {
            range: new monaco.Range(line, column, line, column),
            options: {
              isWholeLine: true,
              className: `vector-agent-cursor-line vector-agent-cursor-${id}`,
              // The caret stands on an empty range; without this Monaco leaves its label out.
              ...(look ? { ...look.cursorLine, showIfCollapsed: true } : {}),
              after: {
                content: label,
                inlineClassName: `vector-agent-cursor-label vector-agent-cursor-${id}${waiting ? " vector-agent-cursor-waiting" : ""}`,
              },
              stickiness: monaco.editor.TrackedRangeStickiness.NeverGrowsWhenTypingAtEdges,
            },
          },
        ]
        const pending = cursor.pending
        if (pending && !typingHere && (cursor.state === "editing" || cursor.state === "waiting")) {
          const start = clamp(pending.start)
          // The look already tints the caret's own line.
          if (look && start === line && pending.end <= start) return decorations
          decorations.push({
            range: new monaco.Range(start, 1, clamp(Math.max(start, pending.end)), 1),
            options: {
              isWholeLine: true,
              className: `vector-agent-pending vector-agent-pending-${id}`,
              linesDecorationsClassName: `vector-agent-pending-gutter vector-agent-pending-${id}`,
              hoverMessage: {
                value: waiting
                  ? `${cursor.agentName} is waiting for approval to change these lines`
                  : `${cursor.agentName} is about to change these lines`,
              },
              overviewRuler: { color: cursor.color, position: monaco.editor.OverviewRulerLane.Left },
            },
          })
        }
        return decorations
      }),
    )
    if (expires < Infinity) cursorTimer = setTimeout(paintCursors, expires)
  }

  // The look's marks. Replacing the text drags every decoration to its end, so they are set again after that; while
  // the user types they move with the text instead, and a file the user comes back to has them where they had moved.
  const paintLook = () => {
    const look = untrack(() => props.look)
    const model = editor?.getModel()
    if (!editor || !look || !model) return
    const path = untrack(() => props.path)
    // The path can change before its text does: the marks wait for the model they belong to.
    if (model.uri.toString() !== monaco.Uri.file(path || "untitled.txt").toString()) return
    const decorations = untrack(() => look.decorations)
    const key = marksKey(decorations)
    if (lookPainted?.model === model && lookPainted.key === key) return
    const left = look.memory.files.get(model.uri.toString())
    const moved = left?.marks?.key === key && left.text === model.getValue() ? left.marks.ranges : undefined
    lookPainted = { model, key }
    lookCollection ??= editor.createDecorationsCollection()
    lookCollection.set(
      moved?.length === decorations.length
        ? decorations.map((item, index) => ({ ...item, range: moved[index]! }))
        : decorations,
    )
  }

  createEffect(() => {
    props.look?.decorations
    props.path
    props.value
    paintLook()
  })

  createEffect(() => {
    cursorList()
    props.path
    paintCursors()
  })

  return (
    <div
      ref={host}
      class="vector-neon-editor relative h-full min-h-0 w-full overflow-hidden"
      data-read-only={props.readOnly ? "" : undefined}
      data-inline-edit={props.onInlineEdit ? "" : undefined}
    />
  )
}
