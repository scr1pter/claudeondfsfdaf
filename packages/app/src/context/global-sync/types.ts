import type {
  Agent,
  EventSessionSpend,
  Command,
  Config,
  LspStatus,
  McpResource,
  McpStatus,
  Message,
  Part,
  Path,
  PermissionRequest,
  QuestionRequest,
  ReferenceInfo,
  Session,
  SessionStatus,
  SnapshotFileDiff,
  Todo,
  VcsInfo,
} from "@vectordevai/sdk/v2/client"
import { NormalizedProviderListResponse } from "@vectordevai/session-ui/context"
import type { Accessor } from "solid-js"
import type { SetStoreFunction, Store } from "solid-js/store"

export type ProjectMeta = {
  name?: string
  icon?: {
    override?: string
    color?: string
  }
  commands?: {
    start?: string
  }
}

/** What a queued message can need of its folder before it goes out. */
export type FolderNeed = "agent" | "command" | "config" | "permission" | "question" | "status"

export type State = {
  status: "loading" | "partial" | "complete"
  /** What the engine has answered so far, where the `_read` below are also set once a request failed. */
  known?: { [need in FolderNeed]?: boolean }
  /** The folder's own config was read, or could not be. */
  config_read?: boolean
  /** Whether `session_status` was read, so that a session without one is known to be idle. */
  status_read?: boolean
  /** The folder's agents were read, or could not be. */
  agent_read?: boolean
  agent: Agent[]
  command: Command[]
  reference: ReferenceInfo[]
  project: string
  projectMeta: ProjectMeta | undefined
  icon: string | undefined
  provider_ready: boolean
  // True only once the provider list has loaded without error; provider_ready is also true after a failed load.
  provider_loaded: boolean
  provider: NormalizedProviderListResponse
  config: Config
  path: Path
  session: Session[]
  sessionTotal: number
  /**
   * The root sessions that are not archived. `sessionTotal` misses some archived in another window and counts others
   * out again at each update; today's sidebar keeps that number, the new one reads this.
   */
  sessionCount: number
  session_status: {
    [sessionID: string]: SessionStatus
  }
  session_working(id: string): boolean
  // The run guard's latest reading per root session: spent, cap and warn state.
  session_spend: {
    [sessionID: string]: EventSessionSpend["properties"]
  }
  session_diff: {
    [sessionID: string]: SnapshotFileDiff[]
  }
  todo: {
    [sessionID: string]: Todo[]
  }
  permission: {
    [sessionID: string]: PermissionRequest[]
  }
  question: {
    [sessionID: string]: QuestionRequest[]
  }
  mcp_ready: boolean
  mcp: {
    [name: string]: McpStatus
  }
  mcp_resource: {
    [key: string]: McpResource
  }
  lsp_ready: boolean
  lsp: LspStatus[]
  vcs: VcsInfo | undefined
  limit: number
  message: {
    [sessionID: string]: Message[]
  }
  part: {
    [messageID: string]: Part[]
  }
  part_text_accum_delta: {
    [partID: string]: string
  }
}

export type VcsCache = {
  store: Store<{ value: VcsInfo | undefined }>
  setStore: SetStoreFunction<{ value: VcsInfo | undefined }>
  ready: Accessor<boolean>
}

export type MetaCache = {
  store: Store<{ value: ProjectMeta | undefined }>
  setStore: SetStoreFunction<{ value: ProjectMeta | undefined }>
  ready: Accessor<boolean>
}

export type IconCache = {
  store: Store<{ value: string | undefined }>
  setStore: SetStoreFunction<{ value: string | undefined }>
  ready: Accessor<boolean>
}

export type ChildOptions = {
  bootstrap?: boolean
  mcp?: boolean
}

export type DirState = {
  lastAccessAt: number
}

export type EvictPlan = {
  stores: string[]
  state: Map<string, DirState>
  pins: Set<string>
  max: number
  ttl: number
  now: number
}

export type DisposeCheck = {
  directory: string
  hasStore: boolean
  pinned: boolean
  booting: boolean
  loadingSessions: boolean
}

export type RootLoadArgs = {
  directory: string
  limit: number
  /** Asks the engine to leave archived sessions out. One that does not know the option sends them all the same. */
  active?: boolean
  list: (query: { directory: string; roots: true; archived?: false; limit?: number }) => Promise<{ data?: Session[] }>
}

export type RootLoadResult = {
  data?: Session[]
  limit: number
  limited: boolean
}

export const MAX_DIR_STORES = 30
export const DIR_IDLE_TTL_MS = 20 * 60 * 1000
export const SESSION_RECENT_WINDOW = 4 * 60 * 60 * 1000
export const SESSION_RECENT_LIMIT = 50
