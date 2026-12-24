// What the Signature code editor is given. The side panel's CodespaceWorkbench keeps all the state (files, drafts,
// saves, following, workspaces); this is the part of it the new look draws.
import type { FileNode } from "@vectordevai/sdk/v2"
import type {
  InlineCompleteFn,
  InlineEditSelection,
  MonacoLanguageService,
  MonacoReveal,
} from "@/components/monaco-code-editor"
import type { Kind } from "@/components/file-tree"
import type { AgentFollow, FollowCursorState } from "@/pages/session/agent-follow"

export type EditorProblem = { severity: "error" | "warning" | "info"; line: number; message: string }

/** Another agent at work on this project, in a copy of its own. */
export type EditorWorkspace = {
  id: string
  name: string
  color: string
  /** The file it wrote last, from the project's root. */
  file?: string
  files: string[]
  running: boolean
  /** Where it stands, in the engine's own words ("Needs Approval"). */
  status: string
  tip: string
  watched: boolean
  watch: () => void
}

/** The other agent's copy of a file, while the user watches it. */
export type EditorCopy = {
  key: string
  name: string
  relative: string
  color: string
  text?: string
  error?: string
  reveal?: MonacoReveal
}

export type SearchHit = { path: string; line: number; text: string }

export type CodeEditorView = {
  directory: string
  sessionID?: string
  /** The selected file, from the project's root. */
  path?: string
  openFiles: readonly string[]
  loaded: boolean
  error?: string
  draft: string
  /** Not a text file. */
  readOnly: boolean
  /** The selected file's diff in this session. */
  patch?: string
  unsaved: (path: string) => boolean
  open: (path: string) => void
  close: (path: string) => void
  update: (path: string, next: string) => void
  absolute: (path: string) => string
  kinds: ReadonlyMap<string, Kind>
  tree: {
    state: (path: string) => { expanded?: boolean; loaded?: boolean; loading?: boolean; error?: string } | undefined
    children: (path: string) => FileNode[]
    expand: (path: string) => void
    collapse: (path: string) => void
    refresh: () => void
  }
  /** At most `limit` places; the server alone gives ten. */
  search: (text: string, limit: number) => Promise<SearchHit[]>
  problems: EditorProblem[]
  ignoreProblem: (problem: EditorProblem) => void
  follow: AgentFollow
  reveal?: MonacoReveal
  followAgent: boolean
  setFollowAgent: (on: boolean) => void
  /** The followed agent; its id is the session it works in. */
  following?: { agentId?: string; name: string; path?: string; state?: FollowCursorState }
  /** The followed agent is in another file, and the editor goes there once the user has stopped writing in this one. */
  waiting?: { path: string; go: () => void }
  running: boolean
  vectorTab: boolean
  setVectorTab: (on: boolean) => void
  workspaces: EditorWorkspace[]
  workspaceError: string
  copy?: EditorCopy
  stopWatching: () => void
  complete: InlineCompleteFn
  languageService: MonacoLanguageService
  inline: {
    open: boolean
    text: string
    running: boolean
    selection?: InlineEditSelection
    show: (selection: InlineEditSelection) => void
    type: (text: string) => void
    run: () => void
    /** Stops a running edit and keeps the words; closes the box while none runs. */
    escape: () => void
  }
  back: () => void
}

export const baseName = (path: string) => path.split("/").at(-1) ?? path
