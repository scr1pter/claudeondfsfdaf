// Reads what connections-model.ts needs from the app: the open repository's MCP servers, plugins, workflows and
// skills, the engine's connected members, the models, Vector Local, and the desktop's Hands, cloud computer and GitHub
// readers. Nothing here changes anything; the screen's buttons do.
//
// Some of these hooks read a resource, which would hide the whole screen behind the place's Suspense until it answers.
// Each of them runs in a feed component under a Suspense of its own, and the table is drawn from what has arrived.
import type { Computer } from "@vectordevai/schema/computer"
import { ModelPlanStatus } from "@vectordevai/core/model-plan-status"
import { GithubAgents } from "@vectordevai/core/github-agents"
import { SUBAGENT_IDENTITIES } from "@vectordevai/session-ui/subagent-identity"
import {
  createEffect,
  createMemo,
  createSignal,
  on,
  onCleanup,
  Suspense,
  untrack,
  type Accessor,
  type ParentProps,
} from "solid-js"
import { createStore } from "solid-js/store"
import { makeEventListener } from "@solid-primitives/event-listener"
import { ComputerSettings } from "@/components/settings-v2/computer-model"
import { createComputerSettings } from "@/components/settings-v2/computer-controller"
import { sections, type SkillEntryView } from "@/components/settings-v2/memory-skills-model"
import { agentEnabled, SPECIALIST_IDS } from "@/components/settings-v2/subagent-switches"
import { useLanguage } from "@/context/language"
import { useModels, type ModelKey } from "@/context/models"
import { usePlatform } from "@/context/platform"
import { useSDK } from "@/context/sdk"
import { useServer } from "@/context/server"
import { useServerSDK } from "@/context/server-sdk"
import { useServerSync } from "@/context/server-sync"
import { useSync } from "@/context/sync"
import { useMcpToggle } from "@/context/mcp"
import { savedEntries, savedRequest } from "@/features/background-tasks/workflow-model"
import { cloudApi } from "@/features/cloud/cloud-api"
import { useHostedComputer, type HostedComputer } from "@/features/cloud/hosted/hosted-composer"
import { decodeJobs, isLive, type HostedJob } from "@/features/cloud/hosted/hosted-model"
import { agentsApi } from "@/features/github-agents/agents-model"
import { hostedServer, offInLocal } from "@/features/local/local-model"
import { useLocalStatus, type LocalStatusReader } from "@/features/local/use-local"
import { useConnectedTools } from "@/features/connect/use-connected-tools"
import { hasResearch } from "@/features/research/research-model"
import { useProviders } from "@/hooks/use-providers"
import { useMcpServers } from "@/components/use-mcp-servers"
import { pluginServerName, usePlugins } from "@/components/plugins/use-plugins"
import { desktopOwns } from "@/pages/layout-computer-notify"
import { showToast } from "@/utils/toast"
import {
  underPolicy,
  type AccountSource,
  type AutoReviewSource,
  type CloudSource,
  type HandsSource,
  type McpSource,
  type ModelChoice,
  type ReviewModel,
  type Sources,
  type WorkflowSource,
} from "./connections-model"
import { connectionsSample } from "./sample"

/**
 * What `read` answered last about `subject` (what is asked, and whom), and a way to ask again. It is asked again when
 * `when` changes too. The last answer stays until the next one is there, also when asking again fails, unless the
 * subject is a different one. Never suspends.
 */
export function createReading<K extends object, T>(
  subject: Accessor<K | undefined>,
  read: (subject: K) => Promise<T | undefined>,
  when: Accessor<unknown> = () => undefined,
) {
  const [value, setValue] = createSignal<T>()
  const [version, setVersion] = createSignal(0)
  const key = createMemo(subject, undefined, { equals: sameSubject })
  createEffect(on(key, () => setValue(undefined), { defer: true }))
  createEffect(
    on([key, version, when], ([current]) => {
      if (current === undefined) return
      let live = true
      onCleanup(() => (live = false))
      void read(current).then(
        (next) => live && setValue(() => next),
        () => undefined,
      )
    }),
  )
  return { value, again: () => setVersion((count) => count + 1) }
}

/** The same things are named, also when the object around them is a new one. */
function sameSubject<K extends object>(a: K | undefined, b: K | undefined) {
  if (a === b) return true
  if (!a || !b) return false
  const names = Object.keys(a) as (keyof K)[]
  return names.length === Object.keys(b).length && names.every((name) => a[name] === b[name])
}

export function Feed<T>(props: { use: () => T; ready: (value: T) => void }) {
  return (
    <Suspense>
      <Run use={props.use} ready={props.ready} />
    </Suspense>
  )
}

function Run<T>(props: { use: () => T; ready: (value: T) => void }) {
  props.ready(props.use())
  return null
}

export type RepositoryTools = ReturnType<typeof useRepositoryTools>

/** The parts that belong to a repository. Call under an SDKProvider for it. */
export function useRepositoryTools() {
  const sdk = useSDK()
  const sync = useSync()
  const serverSync = useServerSync()
  const language = useLanguage()
  const servers = useMcpServers()
  const plugins = usePlugins()
  const [hosted, setHosted] = createSignal<HostedComputer>()
  const sample = connectionsSample()
  const directory = () => sdk().directory

  const catalog = () => sample.plugins ?? plugins.list()
  const pluginCounts = () => ({
    installed: new Set(catalog().flatMap((item) => (!item.soon && plugins.entry(item) ? [pluginServerName(item)] : [])))
      .size,
    available: sample.available ?? plugins.availableCount(),
  })
  // When each server that is being turned on or off, or signed in to, was asked to. Each waits for itself alone.
  const [asked, setAsked] = createStore<Record<string, number | undefined>>({})
  const waitsForSignIn = (name: string) => servers.status(name)?.status === "needs_auth"
  const toggle = useMcpToggle(() => undefined)
  const turn = (name: string, on: boolean) => {
    const now = performance.now()
    const since = asked[name]
    // A sign-in waits up to five minutes, also when its page was closed long ago: a later press starts it again, and
    // the switch in the dialog turns the server off.
    if (since !== undefined && !(waitsForSignIn(name) && (!on || now - since > 2_000))) return
    setAsked(name, now)
    // Turning a server that waits for a sign-in off has no toggle of its own: today's would open the sign-in instead.
    const done =
      on || !waitsForSignIn(name)
        ? toggle.mutateAsync(name)
        : sdk()
            .client.mcp.disconnect({ name }, { throwOnError: true })
            .then(() => sync().mcp.refresh())
    void done
      .catch((error: unknown) => {
        // An attempt that was given up ends minutes later, when the person may long be signed in.
        if (asked[name] !== now) return
        showToast({
          variant: "error",
          title: language.t("common.requestFailed"),
          description: error instanceof Error ? error.message : String(error),
        })
      })
      .finally(() => asked[name] === now && setAsked(name, undefined))
  }
  // The engine ends a sign-in whose server is removed: that is no failure to tell the person about.
  createEffect(() => {
    for (const remove of [servers.remove, plugins.remove])
      if (remove.isPending && remove.variables) setAsked(remove.variables, undefined)
  })
  // The engine's config is not read again after an add, so what was added here says itself what kind it is. An add that
  // failed may have changed nothing: a server the config knows stays what it was.
  const [added, setAdded] = createStore<Record<string, Pick<McpSource, "type" | "url">>>({})
  createEffect(() => {
    for (const add of [servers.add, plugins.add]) {
      const input = add.isSuccess ? add.variables : undefined
      if (!input || (add.data?.status === "failed" && untrack(() => sync().data.config.mcp?.[input.name]))) continue
      setAdded(input.name, { type: input.config.type, url: "url" in input.config ? input.config.url : undefined })
    }
  })
  // In the order the repository's config lists them, which is the order they were added in.
  const mcp = createMemo(() =>
    Object.keys(sync().data.mcp ?? {}).flatMap((name): McpSource[] => {
      const item = servers.items().find((entry) => entry.name === name)
      if (!item) return []
      // A card that is still to come has no controls: a server with its name is the person's own, and stays one.
      const cards = catalog().filter((entry) => !entry.soon && pluginServerName(entry) === item.name)
      const plugin = cards[0]
      const config = sync().data.config.mcp?.[item.name]
      return [
        {
          name: item.name,
          status: item.status,
          error: servers.error(item.name),
          type: added[item.name]?.type ?? (config && "type" in config ? config.type : undefined),
          url: added[item.name] ? added[item.name]?.url : config && "url" in config ? config.url : undefined,
          signingIn: item.status === "needs_auth" && asked[item.name] !== undefined,
          // Cards that share one server (Microsoft 365) are one tool here, by the name of their group.
          plugin: plugin && {
            name: cards.length > 1 ? plugin.category : plugin.name,
            token: plugin.auth.kind === "token",
          },
        },
      ]
    }),
  )

  const workflows = createReading(
    () => (serverSync().capabilities().workflows ? { client: sdk().client } : undefined),
    (input) => savedRequest(input.client).then(savedEntries),
  )
  // Which saved workflow runs now, and where. A run belongs to a session that is working, so only those are asked.
  const working = createMemo(() =>
    Object.keys(serverSync().session.data.session_status)
      .filter((id) => serverSync().session.data.session_working(id))
      .flatMap((id) => serverSync().session.get(id) ?? [])
      .filter((session) => session.directory === directory() && !session.parentID)
      .map((session) => session.id)
      .toSorted()
      .join(" "),
  )
  const runs = createReading(
    () => (workflows.value()?.length ? { client: sdk().client } : undefined),
    (input) =>
      Promise.all(
        working()
          .split(" ")
          .filter(Boolean)
          .map((sessionID) =>
            input.client.experimental.task
              .list({ sessionID, active: "true" }, { throwOnError: true, signal: AbortSignal.timeout(10_000) })
              .then((answer) =>
                answer.data.tasks.flatMap((task) =>
                  task.workflow?.role === "run" ? [{ title: task.workflow.title ?? task.title, sessionID }] : [],
                ),
              )
              .catch(() => []),
          ),
      ).then((lists) => lists.flat()),
    working,
  )
  const workflowSources = createMemo(() =>
    (workflows.value() ?? []).map((item): WorkflowSource => {
      const run = runs.value()?.find((entry) => entry.title === item.title || entry.title === item.name)
      return {
        name: item.name,
        title: item.title,
        description: item.description,
        source: item.source,
        issue: item.issues?.[0]?.message,
        running: run && serverSync().session.get(run.sessionID)?.title,
      }
    }),
  )

  const skills = createReading(
    () => ({ client: sdk().client }),
    (input) =>
      input.client.memory.skills
        .list({ filter: "all" }, { throwOnError: true })
        .then((answer) => sections((answer.data.skills ?? []) as readonly SkillEntryView[]).inUse.length),
  )

  const jobs = createReading(
    () => {
      const computer = hosted()
      return computer?.shown() ? { computer } : undefined
    },
    (input) =>
      input.computer
        .request({ kind: "jobs" })
        .then((answer) => (answer.ok ? decodeJobs(answer.body)?.jobs : Promise.reject(new Error("No answer")))),
    // Asked again whenever the shared status changes: a job starts and ends with a session.
    () => hosted()?.status(),
  )
  const now = useNow()
  const cloud = createMemo((): CloudSource | undefined => {
    const computer = hosted()
    if (sample.cloud) return sample.cloud
    if (!computer?.shown()) return
    return cloudSource(computer, jobs.value() ?? [], now())
  })

  return {
    directory,
    servers,
    plugins,
    catalog,
    pluginCounts,
    turn,
    /** The server is being turned on or off. One that waits for a sign-in can still be turned off, or asked again. */
    switching: (name: string) => asked[name] !== undefined && !waitsForSignIn(name),
    hosted,
    mcp,
    /** The engine has answered, so an empty list means that there is no server. */
    mcpReady: () => sync().data.mcp_ready,
    workflows: workflowSources,
    skills: skills.value,
    cloud,
    research: createMemo(() => hasResearch(sync().data.agent)),
    again: () => {
      workflows.again()
      runs.again()
      skills.again()
      jobs.again()
    },
    feeds: () => <Feed use={() => useHostedComputer(() => undefined)} ready={setHosted} />,
  }
}

/** The time, read again every half minute, so "4m ago" stays true. */
function useNow() {
  const [now, setNow] = createSignal(Date.now())
  const timer = setInterval(() => setNow(Date.now()), 30_000)
  onCleanup(() => clearInterval(timer))
  return now
}

function cloudSource(computer: HostedComputer, jobs: readonly HostedJob[], now: number): CloudSource {
  const title = (item: { title?: string; prompt?: string }) => item.title ?? item.prompt?.split("\n")[0]
  return {
    running: computer
      .live()
      .filter(isLive)
      .map((session) => ({
        id: session.id,
        title: session.title ?? title(jobs.find((job) => job.session === session.id) ?? {}),
        minutes: Math.max(0, (now - (session.runningAt ?? session.createdAt)) / 60_000),
      })),
    queued: jobs
      .filter((job) => job.state === "queued")
      .map((job) => ({
        title: title(job),
        at: new Date(job.deliverBy).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" }),
      })),
    used: computer.status()?.hoursUsed,
    overnight: computer.overnight(),
  }
}

export type ConnectedReader = ReturnType<typeof useConnectedReader>

/**
 * Today's connected tools card's state (use-connected-tools.ts). Runs in a Feed: it reads a resource, so what the
 * screen reads of it is kept in memos made here. No session is passed: the findings go to the run's own (see
 * session-steps.ts), because this screen covers the session it was opened from.
 */
export function useConnectedReader(input: {
  directory: Accessor<string | undefined>
  /** Saving reloads the engine: asks first while something is working. */
  confirm: (title: string, apply: () => void, cancel: () => void) => void
}) {
  const serverSync = useServerSync()
  const server = useServer()
  const reset = () => {
    const saved = tools.saved()
    tools.setState({
      ...saved,
      max_rounds: String(saved.max_rounds),
      max_cost_usd: String(saved.max_cost_usd),
    })
  }
  const tools = useConnectedTools({
    get directory() {
      return serverSync().capabilities().connections ? input.directory() : undefined
    },
    get config() {
      return serverSync().globalConfig()
    },
    confirm: (title, apply) =>
      input.confirm(
        title,
        () => {
          apply()
          // The engine came back while the question was open: nothing is saved then.
          if (!tools.state.saving) reset()
        },
        reset,
      ),
    // A pick is saved at once, so one that could not be saved goes back to what is. The hook saves only while the
    // engine still reports `connections`: up to 1.99.112 an engine refuses the whole settings file for this key.
    save: (patch) =>
      serverSync()
        .updateConfig(patch)
        .then(
          () => undefined,
          (error: unknown) => {
            reset()
            throw error
          },
        ),
  })
  // The engine starts again after every saved setting and after a lost connection, and the hook then drops what it read
  // until the owner's list has answered again. It stays on the screen that long, with its buttons waiting (`loaded`);
  // when the answer is no, it goes.
  const [seen, setSeen] = createSignal<ReturnType<typeof tools.loaded>>()
  createEffect(
    on(
      () => server.key,
      () => setSeen(undefined),
      { defer: true },
    ),
  )
  createEffect(() => {
    const value = tools.loaded()
    if (value) return void setSeen(value)
    if (tools.data.loading) return
    // Dropped a moment before it is asked again.
    const timer = setTimeout(() => setSeen(undefined))
    onCleanup(() => clearTimeout(timer))
  })
  return {
    state: tools.state,
    setState: tools.setState,
    saved: tools.saved,
    /** A value that cannot be saved, such as a cap of "abc", goes back at once; the hook's `error` says why. */
    save: () => {
      tools.save()
      if (tools.state.error) reset()
    },
    cancel: tools.cancel,
    refresh: tools.refresh,
    loaded: createMemo(() => tools.loaded()),
    seen,
    loading: createMemo(() => tools.data.loading),
    /** The settings are the owner's saved ones; without them there is nothing to change. */
    editable: createMemo(() => serverSync().globalConfig() !== undefined),
  }
}

const UNREAD: readonly AccountSource[] = [
  { provider: "vercel", unread: true },
  { provider: "supabase", unread: true },
]

// The accounts the deploy console of earlier versions connected. The desktop keeps them for the whole computer, so they
// are kept here outside the page: one that is being disconnected still says so when the page is opened again.
const [accounts, setAccounts] = createSignal<readonly AccountSource[]>([])
const [leaving, setLeaving] = createSignal<readonly AccountSource["provider"][]>([])
const accountReads = { last: 0 }

function useAccounts() {
  const api = cloudApi()?.connections
  // Only what is saved on this computer: the full list asks Vector's service first, which can take its time.
  const saved = () =>
    api
      ?.saved()
      .then((items) =>
        items.filter((item) => item.connected).map((item) => ({ provider: item.provider, account: item.account })),
      )
  const read = () => {
    const mine = ++accountReads.last
    void saved()
      // Never nothing: an account that cannot be seen could still be used.
      ?.catch(() => UNREAD)
      .then((next) => mine === accountReads.last && setAccounts(next))
  }
  read()
  // Another window can have disconnected one.
  makeEventListener(window, "focus", read)
  onCleanup(cloudApi()?.onChange(read) ?? (() => {}))
  return {
    accounts: () => accounts().map((item) => ({ ...item, leaving: leaving().includes(item.provider) })),
    again: read,
    /** Disconnects one. Its row stays until `drop`, so that the page can see to the focus. */
    disconnect: async (provider: AccountSource["provider"]) => {
      if (!api) return
      const done = () => setLeaving((before) => before.filter((item) => item !== provider))
      setLeaving((before) => [...before, provider])
      const answer = await api.disconnect(provider).catch((error) => {
        done()
        throw error
      })
      const rest = (await saved()?.catch(() => undefined)) ?? accounts().filter((item) => item.provider !== provider)
      const drop = () => {
        // What was asked before the account left could still name it.
        accountReads.last++
        setAccounts(rest)
        done()
      }
      return { ...answer, drop }
    },
  }
}

/** The whole input of the table. `repository` is undefined until one is open. */
export function useToolSources(input: {
  repository?: RepositoryTools
  directory: Accessor<string | undefined>
  connected: Accessor<Pick<Sources, "members" | "runs" | "unread">>
}) {
  const platform = usePlatform()
  const language = useLanguage()
  const serverSync = useServerSync()
  const serverSDK = useServerSDK()
  const server = useServer()
  const now = useNow()
  const models = useModels()
  const providers = useProviders()
  const sample = connectionsSample()
  const [local, setLocal] = createSignal<{ reader: LocalStatusReader; status: Accessor<LocalStatusValue> }>()

  const config = () => serverSync().data.config
  const choice = (ref: string | ModelKey | undefined): ModelChoice | undefined => {
    const key = typeof ref === "string" ? modelKey(ref) : ref
    if (!key) return
    const model = models.list().find((item) => item.provider.id === key.providerID && item.id === key.modelID)
    if (!model) return
    const server = hostedServer(providers.hosted(), key)
    return {
      name: model.name,
      to:
        key.providerID === ModelPlanStatus.PROVIDER_ID
          ? "vector-codium"
          : server
            ? `model-server:${hostOf(server.origin)}`
            : `provider:${key.providerID}`,
    }
  }
  const recent = () =>
    models.recent
      .list()
      .map(choice)
      .find((item) => item !== undefined)
  // The provider's own default, never Codium's: it spends the account's credits, so only a person puts work on it.
  const automatic = () =>
    ModelPlanStatus.automaticProviders(providers.connected())
      .map((provider) => {
        const model = providers.default()[provider.id]
        return model ? choice({ providerID: provider.id, modelID: model }) : undefined
      })
      .find((item) => item !== undefined)
  // The orders the composer (context/local.tsx) and Vectorscope (pages/layout-new.tsx) choose in.
  const agentModel = createMemo(() => choice(config().model) ?? recent() ?? automatic())
  const reviewModel = createMemo((): ReviewModel | undefined => {
    const role = choice(config().agent?.review?.model)
    if (role) return { ...role, why: "role" }
    const last = recent()
    if (last) return { ...last, why: "recent" }
    const configured = choice(config().model)
    if (configured) return { ...configured, why: "configured" }
    const provider = automatic()
    return provider && { ...provider, why: "provider" }
  })

  const hands = useHands((key) => language.t(key))
  // Kept when asking again fails: the list would say that everything may run.
  const kept = createMemo((before: { server: string; status: LocalStatusValue } | undefined) => {
    const status = local()?.status()
    if (status) return { server: server.key, status }
    return before?.server === server.key ? before : undefined
  })
  const status = () => kept()?.status
  const restricted = createMemo(() => {
    const value = status()
    if (!value?.policy.enabled) return
    return Object.fromEntries(
      offInLocal(value).map((item) => [item.source.id, { off: item.state !== "allowed", allowable: item.allowable }]),
    )
  })

  const accounts = useAccounts()
  const github = createReading(
    () => {
      const api = agentsApi()
      const directory = input.directory()
      // While Vector Local keeps GitHub off nothing is asked of it: the row says it cannot check.
      if (!api || !directory || restricted()?.github?.off) return
      return { api, directory }
    },
    (request) => request.api.status(request.directory),
  )
  const autoReview = createMemo((): AutoReviewSource | undefined => {
    if (sample.autoReview) return sample.autoReview
    const path = GithubAgents.WORKFLOW_FILE
    if (agentsApi() && input.directory() && restricted()?.github?.off) return { state: "on", path }
    const value = github.value()
    if (!value?.repo) return
    return {
      path,
      url: value.url,
      state:
        value.workflow === "missing"
          ? "missing"
          : value.workflow === "old"
            ? "old"
            : value.options?.autoReview === false
              ? "asked"
              : "on",
    }
  })

  const sources = createMemo(
    (): Sources => ({
      now: now(),
      // A WSL engine runs on this computer too.
      engine: server.isLocal() || server.current?.type === "sidecar" ? undefined : server.name,
      desktop: platform.platform === "desktop" || import.meta.env.DEV,
      local: restricted(),
      agentModel: agentModel(),
      reviewModel: reviewModel(),
      modelsRead: serverSync().data.ready,
      connected: serverSync().capabilities().connections,
      ...input.connected(),
      lastReview: sample.lastReview,
      specialists: specialists(config()),
      research: input.repository?.research() ? { model: choice(config().agent?.research?.model) } : undefined,
      hands: sample.hands ?? (desktopOwns(platform.computer, serverSDK().scope) ? hands() : undefined),
      cloud: input.repository?.cloud(),
      autoReview: autoReview(),
      accounts: accounts.accounts(),
      mcp: (input.repository?.mcp() ?? []).map((item) => underPolicy(status()?.policy, item)),
      workflows: input.repository?.workflows() ?? [],
      skills: input.repository?.skills(),
    }),
  )

  return {
    sources,
    local: () => local()?.reader,
    status,
    accounts,
    again: () => {
      github.again()
      accounts.again()
      input.repository?.again()
      local()?.reader.refresh()
    },
    feeds: () => (
      <>
        <Feed
          use={() => {
            const reader = useLocalStatus()
            return { reader, status: createMemo(() => reader.status()) }
          }}
          ready={setLocal}
        />
        {input.repository?.feeds()}
      </>
    ),
  }
}

type LocalStatusValue = ReturnType<LocalStatusReader["status"]>

// The board's order; a specialist it does not name comes after these.
const ORDER = ["explore", "review", "test", "debug", "security", "performance"]

function specialists(config: Parameters<typeof agentEnabled>[0]) {
  const rank = (id: string) => ORDER.indexOf(id) + 1 || ORDER.length + 1
  return SPECIALIST_IDS.toSorted((a, b) => rank(a) - rank(b)).map((id) => ({
    id,
    name: SUBAGENT_IDENTITIES[id]?.name ?? id,
    on: agentEnabled(config, id),
  }))
}

function modelKey(ref: string): ModelKey | undefined {
  const at = ref.indexOf("/")
  return at > 0 ? { providerID: ref.slice(0, at), modelID: ref.slice(at + 1) } : undefined
}

const hostOf = (origin: string) => (URL.canParse(origin) ? new URL(origin).host : origin)

const PERMISSION = {
  granted: "computer.status.granted",
  denied: "computer.status.denied",
  unknown: "computer.status.unknown",
  "reset-after-update": "computer.status.resetAfterUpdate",
} as const satisfies Record<Computer.PermissionsView["rows"][number]["status"], string>
const WORKING = new Set<Computer.ComputerPhase>(["working", "waiting"])
const ASKING = new Set<Computer.ComputerPhase>(["asking", "handoff", "paused"])

/** Hands as Settings reads it (one check on open, again on focus), with the app it works in now. */
function useHands(t: (key: Parameters<ReturnType<typeof useLanguage>["t"]>[0]) => string) {
  const computer = usePlatform().computer
  if (!computer) return () => undefined
  const controller = createComputerSettings(computer)
  const [view, setView] = createSignal(controller.state, { equals: false })
  const [live, setLive] = createSignal<Computer.ComputerState>()
  onCleanup(controller.subscribe(setView))
  onCleanup(controller.dispose)
  onCleanup(computer.onState(setLive))
  void computer
    .state()
    .then((state) => setLive((current) => current ?? state))
    .catch(() => undefined)
  void controller.start()

  return createMemo((): HandsSource | undefined => {
    const current = view()
    const pill = ComputerSettings.status(current, computer.supported)
    if (!pill || !current.settings) return
    const permission = (id: "screen" | "accessibility") =>
      t(PERMISSION[current.permissions?.rows.find((row) => row.id === id)?.status ?? "unknown"])
    const applied = ComputerSettings.effective(current.settings)
    const state = live()
    const usable = pill.kind === "ready" || pill.kind === "preview"
    const busy = usable && !!state && WORKING.has(state.phase)
    const asks = usable && !!state && ASKING.has(state.phase)
    return {
      state: busy
        ? "busy"
        : asks || pill.kind === "setup"
          ? "needs"
          : ({ ready: "ready", preview: "ready", off: "off", failed: "cantcheck" } as const)[pill.kind],
      reason: asks
        ? t("computer.status.needsYou")
        : pill.kind === "ready"
          ? undefined
          : pill.kind === "off" && pill.key === "computer.status.off"
            ? t("vxs.connections.state.turnedOff")
            : t(pill.key),
      app: busy ? state.apps[0]?.name : undefined,
      session: busy || asks ? state.holder?.sessionID : undefined,
      permissions: { screen: permission("screen"), accessibility: permission("accessibility") },
      mode: t(`computer.mode.${applied.mode}`),
      screenshots: t(ComputerSettings.RETENTION_LABEL[applied.retention]),
      always: current.settings.always.map((app) => app.name),
    }
  })
}

export function Feeds(props: ParentProps) {
  return <div hidden>{props.children}</div>
}
