import { LayerNode } from "@vectordevai/core/effect/layer-node"
import { FSUtil } from "@vectordevai/core/fs-util"
import { EventV2Bridge } from "@/event-v2-bridge"
import * as LSPClient from "./client"
import path from "path"
import { pathToFileURL, fileURLToPath } from "url"
import * as LSPServer from "./server"
import { Config } from "@/config/config"
import { ConfigV1 } from "@vectordevai/core/v1/config/config"
import { Process } from "@/util/process"
import { spawn as lspspawn } from "./launch"
import { Effect, Layer, Context, Schema } from "effect"
import { InstanceState } from "@/effect/instance-state"
import { containsPath } from "@/project/instance-context"
import { NonNegativeInt } from "@vectordevai/core/schema"
import { RuntimeFlags } from "@/effect/runtime-flags"
import { LspEvent } from "@vectordevai/schema/lsp-event"
import { TaskPlace } from "@/task/place"
import { Egress } from "@vectordevai/core/local-mode/egress"

export const Event = LspEvent

export const Position = Schema.Struct({
  line: NonNegativeInt,
  character: NonNegativeInt,
})
export type Position = typeof Position.Type

export const Range = Schema.Struct({
  start: Position,
  end: Position,
}).annotate({ identifier: "Range" })
export type Range = typeof Range.Type

export const Request = Schema.Struct({
  file: Schema.String,
  line: NonNegativeInt,
  character: NonNegativeInt,
}).annotate({ identifier: "LSPRequest" })
export type Request = typeof Request.Type

export const RenameRequest = Schema.Struct({
  ...Request.fields,
  newName: Schema.String,
}).annotate({ identifier: "LSPRenameRequest" })
export type RenameRequest = typeof RenameRequest.Type

// A code action is the ⌘. menu: extract function, inline variable, add the
// missing import, fix this diagnostic. Only actions that carry a workspace edit
// are returned. LSP also allows an action to be a `command`, which the server
// runs via workspace/executeCommand — those cannot be applied from edits alone,
// and offering one the editor then fails to apply is worse than not listing it.
export const CodeActionRequest = Schema.Struct({
  file: Schema.String,
  range: Range,
}).annotate({ identifier: "LSPCodeActionRequest" })
export type CodeActionRequest = typeof CodeActionRequest.Type

export const Location = Schema.Struct({
  uri: Schema.String,
  range: Range,
}).annotate({ identifier: "LSPLocation" })
export type Location = typeof Location.Type

export const EditorDiagnostic = Schema.Struct({
  range: Range,
  severity: Schema.optional(NonNegativeInt),
  code: Schema.optional(Schema.String),
  source: Schema.optional(Schema.String),
  message: Schema.String,
}).annotate({ identifier: "LSPDiagnostic" })
export type EditorDiagnostic = typeof EditorDiagnostic.Type

export const Hover = Schema.Struct({
  contents: Schema.Array(Schema.String),
  range: Schema.optional(Range),
}).annotate({ identifier: "LSPHover" })
export type Hover = typeof Hover.Type

export const TextEdit = Schema.Struct({
  range: Range,
  newText: Schema.String,
}).annotate({ identifier: "LSPTextEdit" })
export type TextEdit = typeof TextEdit.Type

export const FileEdit = Schema.Struct({
  uri: Schema.String,
  edits: Schema.Array(TextEdit),
}).annotate({ identifier: "LSPFileEdit" })
export type FileEdit = typeof FileEdit.Type

export const RenameResult = Schema.Struct({
  files: Schema.Array(FileEdit),
}).annotate({ identifier: "LSPRenameResult" })
export type RenameResult = typeof RenameResult.Type

export const CodeAction = Schema.Struct({
  title: Schema.String,
  kind: Schema.optional(Schema.String),
  isPreferred: Schema.optional(Schema.Boolean),
  files: Schema.Array(FileEdit),
}).annotate({ identifier: "LSPCodeAction" })
export type CodeAction = typeof CodeAction.Type

export const CodeActionResult = Schema.Struct({
  actions: Schema.Array(CodeAction),
}).annotate({ identifier: "LSPCodeActionResult" })
export type CodeActionResult = typeof CodeActionResult.Type

export const Symbol = Schema.Struct({
  name: Schema.String,
  kind: NonNegativeInt,
  location: Schema.Struct({
    uri: Schema.String,
    range: Range,
  }),
}).annotate({ identifier: "Symbol" })
export type Symbol = typeof Symbol.Type

export const DocumentSymbol = Schema.Struct({
  name: Schema.String,
  detail: Schema.optional(Schema.String),
  kind: NonNegativeInt,
  range: Range,
  selectionRange: Range,
}).annotate({ identifier: "DocumentSymbol" })
export type DocumentSymbol = typeof DocumentSymbol.Type

export const Status = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
  root: Schema.String,
  status: Schema.Literals(["connected", "error"]),
}).annotate({ identifier: "LSPStatus" })
export type Status = typeof Status.Type

enum SymbolKind {
  File = 1,
  Module = 2,
  Namespace = 3,
  Package = 4,
  Class = 5,
  Method = 6,
  Property = 7,
  Field = 8,
  Constructor = 9,
  Enum = 10,
  Interface = 11,
  Function = 12,
  Variable = 13,
  Constant = 14,
  String = 15,
  Number = 16,
  Boolean = 17,
  Array = 18,
  Object = 19,
  Key = 20,
  Null = 21,
  EnumMember = 22,
  Struct = 23,
  Event = 24,
  Operator = 25,
  TypeParameter = 26,
}

const kinds = [
  SymbolKind.Class,
  SymbolKind.Function,
  SymbolKind.Method,
  SymbolKind.Interface,
  SymbolKind.Variable,
  SymbolKind.Constant,
  SymbolKind.Struct,
  SymbolKind.Enum,
]

const filterExperimentalServers = (servers: Record<string, LSPServer.Info>, flags: RuntimeFlags.Info) => {
  if (flags.experimentalLspTy) {
    if (servers["pyright"]) {
      delete servers["pyright"]
    }
  } else {
    if (servers["ty"]) {
      delete servers["ty"]
    }
  }
}

type LocInput = Request

interface State {
  clients: LSPClient.Info[]
  servers: Record<string, LSPServer.Info>
  broken: Set<string>
  /**
   * Servers that did not start while Vector Local was on, by the policy then: Vector Local may have kept their install
   * from running, so each is tried again once that policy changes or the user allows a language server install once.
   */
  held: Map<string, string>
  spawning: Map<string, Promise<LSPClient.Info | undefined>>
}

export interface Interface {
  readonly init: () => Effect.Effect<void>
  readonly status: () => Effect.Effect<Status[]>
  readonly hasClients: (file: string) => Effect.Effect<boolean>
  readonly touchFile: (input: string, diagnostics?: "document" | "full") => Effect.Effect<void>
  readonly diagnostics: () => Effect.Effect<Record<string, LSPClient.Diagnostic[]>>
  readonly hover: (input: LocInput) => Effect.Effect<unknown[]>
  readonly definition: (input: LocInput) => Effect.Effect<unknown[]>
  readonly references: (input: LocInput) => Effect.Effect<unknown[]>
  readonly implementation: (input: LocInput) => Effect.Effect<unknown[]>
  readonly rename?: (input: RenameRequest) => Effect.Effect<unknown[]>
  readonly codeAction?: (input: CodeActionRequest) => Effect.Effect<unknown[]>
  readonly documentSymbol: (uri: string) => Effect.Effect<(DocumentSymbol | Symbol)[]>
  readonly workspaceSymbol: (query: string) => Effect.Effect<Symbol[]>
  readonly prepareCallHierarchy: (input: LocInput) => Effect.Effect<any[]>
  readonly incomingCalls: (input: LocInput) => Effect.Effect<any[]>
  readonly outgoingCalls: (input: LocInput) => Effect.Effect<any[]>
}

export class Service extends Context.Service<Service, Interface>()("@vector/LSP") {}

/**
 * Language servers stay off in an isolated task workspace unless `sizing.subagents.isolation.lsp` turns them on. The
 * tool registry reads the same rule, so the lsp tool is not offered where no server can start.
 */
export function offInTaskWorkspace(cfg: Pick<ConfigV1.Info, "sizing">, ctx: { directory: string; worktree: string }) {
  return (
    (TaskPlace.isTaskDirectory(ctx.directory) || TaskPlace.isTaskDirectory(ctx.worktree)) &&
    cfg.sizing?.subagents?.isolation?.lsp !== true
  )
}

const layer = Layer.effect(
  Service,
  Effect.gen(function* () {
    const config = yield* Config.Service
    const flags = yield* RuntimeFlags.Service
    const events = yield* EventV2Bridge.Service

    const state = yield* InstanceState.make<State>(
      Effect.fn("LSP.state")(function* (ctx) {
        const cfg = yield* config.get()

        const servers: Record<string, LSPServer.Info> = {}

        if (!cfg.lsp) {
          yield* Effect.logInfo("all LSPs are disabled")
        } else if (offInTaskWorkspace(cfg, ctx)) {
          yield* Effect.logInfo("LSP servers stay off in isolated task workspaces")
        } else if (!(yield* config.running()).trusted) {
          // Language servers run the project's own code: binaries under its node_modules/.bin, its tsserver and
          // ESLint config, its virtualenv's Python, build scripts. So even a user-level `lsp` setting starts them
          // only once the project is trusted.
          yield* Effect.logWarning("LSP servers stay off until the workspace is trusted")
        } else {
          for (const server of Object.values(LSPServer)) {
            servers[server.id] = server
          }

          filterExperimentalServers(servers, flags)

          if (cfg.lsp !== true) {
            for (const [name, item] of Object.entries(cfg.lsp)) {
              const existing = servers[name]
              if (item.disabled) {
                yield* Effect.logInfo(`LSP server ${name} is disabled`)
                delete servers[name]
                continue
              }
              servers[name] = {
                ...existing,
                id: name,
                root: existing?.root ?? (async (_file, ctx) => ctx.directory),
                extensions: item.extensions ?? existing?.extensions ?? [],
                spawn: async (root) => ({
                  process: lspspawn(item.command[0], item.command.slice(1), {
                    cwd: item.cwd ? path.resolve(root, item.cwd) : root,
                    env: item.env,
                  }),
                  initialization: item.initialization,
                }),
              }
            }
          }

          yield* Effect.logInfo("enabled LSP servers", {
            serverIds: Object.values(servers)
              .map((server) => server.id)
              .join(", "),
          })
        }

        const s: State = {
          clients: [],
          servers,
          broken: new Set(),
          held: new Map(),
          spawning: new Map(),
        }

        yield* Effect.addFinalizer(() =>
          Effect.promise(async () => {
            await Promise.all(s.clients.map((client) => client.shutdown()))
          }),
        )

        return s
      }),
    )

    const getClients = Effect.fnUntraced(function* (file: string) {
      const ctx = yield* InstanceState.context
      if (!containsPath(file, ctx)) return [] as LSPClient.Info[]
      const s = yield* InstanceState.get(state)
      const clients = yield* Effect.promise(async () => {
        const extension = path.parse(file).ext || file
        const result: LSPClient.Info[] = []
        let updated = 0

        async function schedule(server: LSPServer.Info, root: string, key: string) {
          // An install and its downloads are one download, so one Allow once lets all of it through.
          const handle = await Egress.downloading("lsp-install", () => server.spawn(root, ctx, flags))
            .then((value) => {
              if (!value) failed(s, key)
              return value
            })
            .catch(() => {
              failed(s, key)
              return undefined
            })

          if (!handle) return undefined
          const client = await LSPClient.create({
            serverID: server.id,
            server: handle,
            root,
            directory: ctx.directory,
            instance: ctx,
          }).catch(async () => {
            s.broken.add(key)
            await Process.stop(handle.process)
            return undefined
          })

          if (!client) return undefined

          const existing = s.clients.find((x) => x.root === root && x.serverID === server.id)
          if (existing) {
            await Process.stop(handle.process)
            return existing
          }

          s.clients.push(client)
          return client
        }

        for (const server of Object.values(s.servers)) {
          if (server.extensions.length && !server.extensions.includes(extension)) continue

          const root = await server.root(file, ctx)
          if (!root) continue
          if (s.broken.has(root + server.id) || held(s, root + server.id)) continue

          const match = s.clients.find((x) => x.root === root && x.serverID === server.id)
          if (match) {
            result.push(match)
            continue
          }

          const inflight = s.spawning.get(root + server.id)
          if (inflight) {
            const client = await inflight
            if (!client) continue
            result.push(client)
            continue
          }

          const task = schedule(server, root, root + server.id)
          s.spawning.set(root + server.id, task)

          task.finally(() => {
            if (s.spawning.get(root + server.id) === task) {
              s.spawning.delete(root + server.id)
            }
          })

          const client = await task
          if (!client) continue

          result.push(client)
          updated++
        }

        return { result, updated }
      })
      yield* Effect.forEach(Array.from({ length: clients.updated }), () => events.publish(Event.Updated, {}), {
        discard: true,
      })
      return clients.result
    })

    const run = Effect.fnUntraced(function* <T>(file: string, fn: (client: LSPClient.Info) => Promise<T>) {
      const clients = yield* getClients(file)
      return yield* Effect.promise(() => Promise.all(clients.map((x) => fn(x))))
    })

    const runAll = Effect.fnUntraced(function* <T>(fn: (client: LSPClient.Info) => Promise<T>) {
      const s = yield* InstanceState.get(state)
      return yield* Effect.promise(() => Promise.all(s.clients.map((x) => fn(x))))
    })

    const init = Effect.fn("LSP.init")(function* () {
      yield* InstanceState.get(state)
    })

    const status = Effect.fn("LSP.status")(function* () {
      const ctx = yield* InstanceState.context
      const s = yield* InstanceState.get(state)
      const result: Status[] = []
      for (const client of s.clients) {
        result.push({
          id: client.serverID,
          name: s.servers[client.serverID].id,
          root: path.relative(ctx.directory, client.root),
          status: "connected",
        })
      }
      return result
    })

    const hasClients = Effect.fn("LSP.hasClients")(function* (file: string) {
      const ctx = yield* InstanceState.context
      const s = yield* InstanceState.get(state)
      return yield* Effect.promise(async () => {
        const extension = path.parse(file).ext || file
        for (const server of Object.values(s.servers)) {
          if (server.extensions.length && !server.extensions.includes(extension)) continue
          const root = await server.root(file, ctx)
          if (!root) continue
          if (s.broken.has(root + server.id) || held(s, root + server.id)) continue
          return true
        }
        return false
      })
    })

    const touchFile = Effect.fn("LSP.touchFile")(function* (input: string, diagnostics?: "document" | "full") {
      yield* Effect.logInfo("touching file", { file: input })
      const clients = yield* getClients(input)
      yield* Effect.promise(() =>
        Promise.all(
          clients.map(async (client) => {
            const after = Date.now()
            const version = await client.notify.open({ path: input })
            if (!diagnostics) return
            return client.waitForDiagnostics({
              path: input,
              version,
              mode: diagnostics,
              after,
            })
          }),
        ).catch(() => {}),
      )
    })

    const diagnostics = Effect.fn("LSP.diagnostics")(function* () {
      const results: Record<string, LSPClient.Diagnostic[]> = {}
      const all = yield* runAll(async (client) => client.diagnostics)
      for (const result of all) {
        for (const [p, diags] of result.entries()) {
          const arr = results[p] || []
          arr.push(...diags)
          results[p] = arr
        }
      }
      return results
    })

    const hover = Effect.fn("LSP.hover")(function* (input: LocInput) {
      return yield* run(input.file, (client) =>
        client.connection
          .sendRequest("textDocument/hover", {
            textDocument: { uri: pathToFileURL(input.file).href },
            position: { line: input.line, character: input.character },
          })
          .catch(() => null),
      )
    })

    const definition = Effect.fn("LSP.definition")(function* (input: LocInput) {
      const results = yield* run(input.file, (client) =>
        client.connection
          .sendRequest("textDocument/definition", {
            textDocument: { uri: pathToFileURL(input.file).href },
            position: { line: input.line, character: input.character },
          })
          .catch(() => null),
      )
      return results.flat().filter(Boolean)
    })

    const references = Effect.fn("LSP.references")(function* (input: LocInput) {
      const results = yield* run(input.file, (client) =>
        client.connection
          .sendRequest("textDocument/references", {
            textDocument: { uri: pathToFileURL(input.file).href },
            position: { line: input.line, character: input.character },
            context: { includeDeclaration: true },
          })
          .catch(() => []),
      )
      return results.flat().filter(Boolean)
    })

    const implementation = Effect.fn("LSP.implementation")(function* (input: LocInput) {
      const results = yield* run(input.file, (client) =>
        client.connection
          .sendRequest("textDocument/implementation", {
            textDocument: { uri: pathToFileURL(input.file).href },
            position: { line: input.line, character: input.character },
          })
          .catch(() => null),
      )
      return results.flat().filter(Boolean)
    })

    const rename = Effect.fn("LSP.rename")(function* (input: RenameRequest) {
      const results = yield* run(input.file, (client) =>
        client.connection
          .sendRequest("textDocument/rename", {
            textDocument: { uri: pathToFileURL(input.file).href },
            position: { line: input.line, character: input.character },
            newName: input.newName,
          })
          .catch(() => null),
      )
      return results.filter(Boolean)
    })

    const codeAction = Effect.fn("LSP.codeAction")(function* (input: CodeActionRequest) {
      const results = yield* run(input.file, (client) =>
        client.connection
          .sendRequest("textDocument/codeAction", {
            textDocument: { uri: pathToFileURL(input.file).href },
            range: input.range,
            // An empty diagnostics list asks for refactors as well as fixes.
            // Servers narrow to quick-fixes only when told which diagnostics
            // are in play, which would hide extract/inline entirely.
            context: { diagnostics: [] },
          })
          .catch(() => null),
      )
      return results.flat().filter(Boolean)
    })

    const documentSymbol = Effect.fn("LSP.documentSymbol")(function* (uri: string) {
      const file = fileURLToPath(uri)
      const results = yield* run(file, (client) =>
        client.connection.sendRequest("textDocument/documentSymbol", { textDocument: { uri } }).catch(() => []),
      )
      return (results.flat() as (DocumentSymbol | Symbol)[]).filter(Boolean)
    })

    const workspaceSymbol = Effect.fn("LSP.workspaceSymbol")(function* (query: string) {
      const results = yield* runAll((client) =>
        client.connection
          .sendRequest<Symbol[]>("workspace/symbol", { query })
          .then((result) => result.filter((x) => kinds.includes(x.kind)).slice(0, 10))
          .catch(() => [] as Symbol[]),
      )
      return results.flat()
    })

    const prepareCallHierarchy = Effect.fn("LSP.prepareCallHierarchy")(function* (input: LocInput) {
      const results = yield* run(input.file, (client) =>
        client.connection
          .sendRequest("textDocument/prepareCallHierarchy", {
            textDocument: { uri: pathToFileURL(input.file).href },
            position: { line: input.line, character: input.character },
          })
          .catch(() => []),
      )
      return results.flat().filter(Boolean)
    })

    const callHierarchyRequest = Effect.fnUntraced(function* (
      input: LocInput,
      direction: "callHierarchy/incomingCalls" | "callHierarchy/outgoingCalls",
    ) {
      const results = yield* run(input.file, async (client) => {
        const items = await client.connection
          .sendRequest<unknown[] | null>("textDocument/prepareCallHierarchy", {
            textDocument: { uri: pathToFileURL(input.file).href },
            position: { line: input.line, character: input.character },
          })
          .catch(() => [] as unknown[])
        if (!items?.length) return []
        return client.connection.sendRequest(direction, { item: items[0] }).catch(() => [])
      })
      return results.flat().filter(Boolean)
    })

    const incomingCalls = Effect.fn("LSP.incomingCalls")(function* (input: LocInput) {
      return yield* callHierarchyRequest(input, "callHierarchy/incomingCalls")
    })

    const outgoingCalls = Effect.fn("LSP.outgoingCalls")(function* (input: LocInput) {
      return yield* callHierarchyRequest(input, "callHierarchy/outgoingCalls")
    })

    return Service.of({
      init,
      status,
      hasClients,
      touchFile,
      diagnostics,
      hover,
      definition,
      references,
      implementation,
      rename,
      codeAction,
      documentSymbol,
      workspaceSymbol,
      prepareCallHierarchy,
      incomingCalls,
      outgoingCalls,
    })
  }),
)

// A server that did not start is not tried again in this instance, unless Vector Local was on: Vector Local may have
// kept its install from running, so it is held until the policy changes or the user allows an install once.
function failed(s: State, key: string) {
  const policy = Egress.policy()
  if (!policy.enabled) {
    s.broken.add(key)
    return
  }
  s.held.set(key, JSON.stringify(policy))
}

function held(s: State, key: string) {
  const policy = s.held.get(key)
  if (policy === undefined) return false
  if (policy === JSON.stringify(Egress.policy()) && !Egress.granted("lsp-install")) return true
  s.held.delete(key)
  return false
}

export * as Diagnostic from "./diagnostic"

export const node = LayerNode.make({
  service: Service,
  layer: layer,
  deps: [Config.node, RuntimeFlags.node, FSUtil.node, EventV2Bridge.node],
})

export * as LSP from "./lsp"
