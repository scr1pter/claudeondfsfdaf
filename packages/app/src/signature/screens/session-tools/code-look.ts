// How the shared code editor (components/monaco-code-editor.tsx) looks in the Signature shell: the SessionTools
// board's colours, 12/20 type, and gutter. The side panel passes it only when the flag is on, so today's editor
// never sees it.
import { createMemo } from "solid-js"
import * as monaco from "monaco-editor"
import { language } from "monaco-editor/esm/vs/basic-languages/typescript/typescript.js"
import type { MonacoLook } from "@/components/monaco-code-editor"
import type { DiffMarks } from "./diff-marks"

const CONSTANTS = ["true", "false", "null", "undefined"]
const PRIMITIVES = ["string", "number", "boolean", "void", "any", "unknown", "never", "object", "symbol", "bigint"]

let ready = false

function prepare() {
  if (ready) return
  ready = true
  monaco.editor.defineTheme("vector-signature", {
    base: "vs-dark",
    inherit: true,
    rules: [
      { token: "", foreground: "d6d3db" },
      { token: "identifier", foreground: "d6d3db" },
      { token: "comment", foreground: "878590", fontStyle: "" },
      { token: "keyword", foreground: "b69ff7" },
      { token: "keyword.primitive", foreground: "cdbefc" },
      { token: "constant", foreground: "6ba6dd" },
      { token: "number", foreground: "6ba6dd" },
      { token: "string", foreground: "d6a95c" },
      { token: "regexp", foreground: "d6a95c" },
      { token: "type", foreground: "a9b7f2" },
      { token: "class", foreground: "a9b7f2" },
      { token: "operator", foreground: "a8a6ad" },
      { token: "delimiter", foreground: "8f8c97" },
      { token: "tag", foreground: "b69ff7" },
      { token: "attribute.name", foreground: "a9b7f2" },
      { token: "attribute.value", foreground: "d6a95c" },
      { token: "string.key.json", foreground: "a9b7f2" },
      { token: "string.value.json", foreground: "d6a95c" },
      { token: "keyword.json", foreground: "6ba6dd" },
    ],
    colors: {
      "editor.background": "#121117",
      "editor.foreground": "#d6d3db",
      "editorGutter.background": "#121117",
      "editorLineNumber.foreground": "#95929c",
      "editorLineNumber.activeForeground": "#a9a7b0",
      "editor.lineHighlightBackground": "#ffffff0b",
      "editor.lineHighlightBorder": "#00000000",
      "editor.selectionBackground": "#7c5ce666",
      "editor.inactiveSelectionBackground": "#7c5ce633",
      "editor.selectionHighlightBackground": "#7c5ce633",
      "editorCursor.foreground": "#ecebef",
      "editorWhitespace.foreground": "#ffffff1f",
      "editorWidget.background": "#2b2935",
      "editorWidget.border": "#ffffff14",
      "editorHoverWidget.background": "#2b2935",
      "editorHoverWidget.border": "#ffffff14",
      "editorSuggestWidget.background": "#2b2935",
      "editorSuggestWidget.border": "#ffffff14",
      "editorSuggestWidget.selectedBackground": "#ffffff16",
      "editorGhostText.foreground": "#95929c",
      "editorBracketMatch.background": "#ffffff12",
      "editorBracketMatch.border": "#00000000",
      // Pairs keep the punctuation's own colour: Monaco colours them per model, whatever the editor's options say.
      ...Object.fromEntries(
        [1, 2, 3, 4, 5, 6].map((depth) => [`editorBracketHighlight.foreground${depth}`, "#8f8c97"]),
      ),
      "editorOverviewRuler.border": "#00000000",
      "scrollbarSlider.background": "#ffffff20",
      "scrollbarSlider.hoverBackground": "#ffffff32",
      "scrollbarSlider.activeBackground": "#ffffff46",
    },
  })
  // The stock grammar paints true, null, string and every operator alike. The board tells them apart, so this copy
  // names them; today's theme draws the new names in the colours it already gave these words.
  const [words, ...common] = language.tokenizer.common
  if (!Array.isArray(words)) return
  monaco.languages.setMonarchTokensProvider("typescript", {
    ...language,
    constants: CONSTANTS,
    primitives: PRIMITIVES,
    tokenizer: {
      ...language.tokenizer,
      common: [
        [
          words[0],
          {
            cases: {
              "@constants": "constant",
              "@primitives": "keyword.primitive",
              "@keywords": "keyword",
              "@default": "identifier",
            },
          },
        ],
        // A colon is punctuation; a word after a dot is a property, whatever it is called.
        [/(\.)(#?[a-z_$][\w$]*)/, ["delimiter", "identifier"]],
        [/:/, "delimiter"],
        [/=>/, "operator"],
        [/[<>](?=[=\s])/, "operator"],
        [/!(?=([^=]|$))/, "operator"],
        ...common.map((rule) =>
          Array.isArray(rule) && rule[0] instanceof RegExp && rule[0].source === "@symbols"
            ? [rule[0], { cases: { "@operators": "operator", "@default": "" } }]
            : rule,
        ),
      ],
    },
  } as monaco.languages.IMonarchLanguage)
}

const MARK = { stickiness: monaco.editor.TrackedRangeStickiness.NeverGrowsWhenTypingAtEdges }

function decorations(marks: DiffMarks, labels: { removed: string }): monaco.editor.IModelDeltaDecoration[] {
  return [
    ...marks.added.map((line) => ({
      range: new monaco.Range(line, 1, line, 1),
      options: { ...MARK, isWholeLine: true, marginClassName: "vxs-code-added" },
    })),
    ...marks.removedAbove.map((line) => ({
      range: new monaco.Range(line, 1, line, 1),
      options: {
        ...MARK,
        isWholeLine: true,
        marginClassName: "vxs-code-removed",
        lineNumberHoverMessage: { value: labels.removed },
      },
    })),
    ...marks.words.map((word) => ({
      range: new monaco.Range(word.line, word.start, word.line, word.end),
      options: { ...MARK, inlineClassName: "vxs-code-word" },
    })),
  ]
}

/** Call it inside a component: the marks are worked out once per diff. */
export function codeLook(input: {
  marks: () => DiffMarks | undefined
  removedLabel: string
  waitingLabel: (name: string) => string
}): MonacoLook {
  const painted = createMemo(() => {
    const marks = input.marks()
    return marks ? decorations(marks, { removed: input.removedLabel }) : []
  })
  return {
    prepare,
    memory: { files: new Map() },
    theme: "vector-signature",
    contentLeft: 60,
    linesAbove: 5,
    options: {
      fontSize: 12,
      lineHeight: 20,
      fontFamily: '"SF Mono", ui-monospace, "Cascadia Code", Menlo, Consolas, monospace',
      fontWeight: "normal",
      fontLigatures: false,
      lineNumbersMinChars: 4,
      minimap: { enabled: false },
      scrollBeyondLastLine: true,
      padding: { top: 0, bottom: 24 },
      bracketPairColorization: { enabled: false },
      stickyScroll: { enabled: false },
      renderLineHighlightOnlyWhenFocus: true,
      guides: { indentation: false, bracketPairs: false },
      overviewRulerLanes: 0,
      wordWrap: "off",
    },
    label: (cursor, waiting) => (waiting ? input.waitingLabel(cursor.agentName) : cursor.agentName),
    cursorLine: { marginClassName: "vxs-code-agent-margin", lineNumberClassName: "vxs-code-agent-number" },
    get decorations() {
      return painted()
    },
  }
}
