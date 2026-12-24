import type { LocalCheckResult, LocalModelCheck, LocalServer, LocalStatus } from "@vectordevai/sdk/v2/client"
import { LocalIdentity } from "@vectordevai/core/local-mode/identity"
import { LocalPolicy } from "@vectordevai/core/local-mode/policy"
import { createMemo, createResource, createSignal, onCleanup } from "solid-js"
import { useServer } from "@/context/server"
import { useServerSync } from "@/context/server-sync"
import { useLocalChange, type Loosening } from "@/features/local/allow-dialog"
import {
  ROLES,
  configRoles,
  enginePlace,
  refusal,
  roleModels,
  rolesPatch,
  type Role,
} from "@/features/local/local-model"
import { createReadRetry, readFailure, type ReadFailure, type RetryState } from "@/features/local/read-retry"
import { useLocalStatus, type LocalStatusReader } from "@/features/local/use-local"
import { installLocalTranscription, localTranscriptionInstalled } from "@/services/local-transcription"
import { desktopLocalAfter } from "@/utils/desktop-local"
import { surfaceNote } from "./local-model"

// What Settings > Vector Local reads and does, one hook per part of the page, for both looks of it. Every change goes
// through the Local API, which asks the owner before anything loosens; `confirm` draws that question another way.

type Confirm = (input: Loosening) => Promise<boolean>

/** The page: its status, what a change answered, and which Vector the switch is for. */
export function useLocalSettings(options: { confirm?: Confirm } = {}) {
  const reader = useLocalStatus({ retry: true })
  const server = useServer()
  const local = useLocalChange({ confirm: options.confirm })
  const [notice, setNotice] = createSignal("")
  const [error, setError] = createSignal("")
  const [pending, setPending] = createSignal(false)
  // What desktop main holds, read again whenever the engine's Vector Local changes, so the restart and mismatch notes
  // follow the switch on this page.
  const [desktop] = createResource(
    () => reader.status()?.policy,
    (policy) => desktopLocalAfter(policy.enabled),
  )

  const run = async (update: Parameters<typeof local.change>[1], done: string) => {
    const client = reader.client()
    if (!client) return
    setPending(true)
    setError("")
    setNotice("")
    const result = await local.change(client, update)
    setPending(false)
    // A choice the owner took back, or the engine refused, shows what is in effect again.
    if (result.type !== "applied") reader.refresh()
    if (result.type === "cancelled") return setNotice("Nothing changed.")
    if (result.type === "failed") return setError(result.message)
    reader.set(result.status)
    setNotice(done)
  }
  const surface = () => surfaceNote({ desktop: desktop.latest !== undefined, connection: server.current })

  return { reader, notice, setNotice, error, setError, pending, desktop, run, surface }
}

/** The model servers on the list: finding them on this computer, adding one by its address, and removing one. */
export function useLocalServers(props: {
  status: LocalStatus
  reader: LocalStatusReader
  confirm?: Confirm
  onError: (message: string) => void
  onNotice: (message: string) => void
}) {
  const local = useLocalChange({ confirm: props.confirm })
  const [found, setFound] = createSignal<readonly LocalServer[]>()
  const [finding, setFinding] = createSignal(false)
  const [findFailure, setFindFailure] = createSignal<ReadFailure>()
  const [findRetry, setFindRetry] = createSignal<RetryState>({ attempt: 0, wait: undefined })
  // Find servers, and Try again after it failed, start the waits over; a failure that may pass is looked for again.
  const finder = createReadRetry({ run: () => void find(), onChange: setFindRetry })
  onCleanup(finder.dispose)
  const [typed, setTyped] = createSignal("")
  const [busy, setBusy] = createSignal(false)
  const listed = createMemo(() => new Set(props.status.policy.endpoints.map((endpoint) => endpoint.origin)))
  const locked = () => props.status.locked.includes("endpoints")

  const find = async () => {
    const client = props.reader.client()
    if (!client) return
    setFinding(true)
    const result = await client.local
      .detect({}, { throwOnError: false })
      .then((answer) => ({ data: answer.data, status: answer.response?.status, error: answer.error as unknown }))
      .catch((cause: unknown) => ({ data: undefined, status: undefined, error: cause }))
    setFinding(false)
    const failure = result.data ? undefined : readFailure("servers", result)
    setFindFailure(failure)
    finder.settled(failure)
    if (!result.data) return
    setFound(result.data)
    if (result.data.length === 0)
      props.onNotice(
        `No model server answered ${enginePlace(props.reader.remote())}. Start one, or add it by its address.`,
      )
  }

  /** Answers whether the server is on the list now. */
  const add = async (url: string) => {
    const client = props.reader.client()
    if (!client || !url.trim()) return false
    setBusy(true)
    const outcome = await local.addServer(client, url.trim())
    setBusy(false)
    if (outcome.type === "cancelled") {
      props.onNotice("Nothing changed.")
      return false
    }
    if (outcome.type === "failed") {
      props.onError(outcome.message)
      return false
    }
    props.reader.set(outcome.added.status)
    setTyped("")
    props.onNotice(
      `${outcome.added.server.name} at ${outcome.added.server.origin} is on your list, added as ${outcome.added.provider} with ${outcome.added.models.length} ${outcome.added.models.length === 1 ? "model" : "models"}.`,
    )
    return true
  }

  const remove = async (origin: string) => {
    const client = props.reader.client()
    if (!client) return
    setBusy(true)
    // Removing a server only tightens Vector Local. Its identity pin stays, so the same address answering as another
    // server later is still noticed when it is added again.
    const result = await local.change(client, { endpoints: { remove: [origin] } })
    setBusy(false)
    if (result.type === "failed") return props.onError(result.message)
    if (result.type === "applied") {
      props.reader.set(result.status)
      props.onNotice(`${origin} is off your list. Its models stop working while Vector Local is on.`)
    }
  }

  return {
    found,
    finding,
    findFailure,
    findRetry,
    finder,
    typed,
    setTyped,
    busy,
    listed,
    locked,
    add,
    remove,
  }
}

/**
 * What one server on the list answers now: which server it is and its models, never a model call. It is asked only while
 * Vector Local is on, or once `ask` is called. An entry that stands for many servers is never asked, and neither is a
 * server on the internet while Web access is None.
 */
export function useLocalReach(props: { status: LocalStatus; reader: LocalStatusReader; origin: string }) {
  const [pressed, setPressed] = createSignal(false)
  const policy = () => props.status.policy
  const pin = () => policy().pins?.[LocalPolicy.origin(props.origin) ?? props.origin]
  const many = () => LocalPolicy.matchesMany(props.origin)
  const kept = () =>
    policy().enabled &&
    policy().web === "none" &&
    LocalPolicy.hostClass(URL.canParse(props.origin) ? new URL(props.origin).hostname : props.origin) === "internet"
  // Compared by value: a change elsewhere on the page does not ask every server again, another engine or pin does.
  const question = createMemo(
    () => {
      const client = props.reader.client()
      if (!client || many() || kept() || !(policy().enabled || pressed())) return undefined
      return { client, pin: JSON.stringify(pin()) }
    },
    undefined,
    { equals: (a, b) => a?.client === b?.client && a?.pin === b?.pin },
  )
  const [answer] = createResource(question, (input) =>
    input.client.local
      .probe({ url: props.origin }, { throwOnError: false })
      .then((result) => ({ server: result.data?.server ?? undefined, message: result.data?.message }))
      .catch(() => ({ server: undefined, message: undefined })),
  )
  const reach = () => {
    if (many()) return { type: "many" as const }
    if (kept()) return { type: "kept" as const }
    if (!question()) return { type: "unasked" as const }
    const latest = answer.loading ? undefined : answer.latest
    if (!latest) return { type: "asking" as const }
    if (!latest.server) return { type: "none" as const, message: latest.message }
    const before = pin()
    const changes = before ? LocalIdentity.changes(before, latest.server.pin) : []
    // Its https key could not be read, which is no proof that it changed, or that it did not.
    if (before?.spki && !latest.server.pin.spki && changes.every((change) => change === "spki"))
      return { type: "unchecked" as const, server: latest.server }
    if (changes.length > 0) return { type: "changed" as const, server: latest.server, changes }
    return { type: "same" as const, server: latest.server, pinned: before !== undefined }
  }
  return { reach, ask: () => setPressed(true) }
}

/** Each role's model, the check of it, and dictation's model on this computer. */
export function useLocalRoles(props: { status: LocalStatus; reader: LocalStatusReader }) {
  const serverSync = useServerSync()
  const [version, setVersion] = createSignal(0)
  const [checks, setChecks] = createSignal<
    Partial<Record<Role, { running?: boolean; result?: LocalModelCheck; error?: string }>>
  >({})
  const [error, setError] = createSignal("")
  const [config] = createResource(
    () => {
      const client = props.reader.client()
      return client ? { client, version: version() } : false
    },
    (input) =>
      input.client.global.config
        .get({ throwOnError: false })
        .then((result) => result.data)
        .catch(() => undefined),
  )
  const roles = createMemo(() => configRoles(config.latest))
  // The models on servers someone hosts, which a role may use under Vector Local.
  const models = createMemo(() => {
    const catalog = serverSync().data.provider
    return roleModels({ providers: catalog.all.values(), connected: catalog.connected, hosted: catalog.hosted })
  })
  const [dictation, { refetch: recheckDictation }] = createResource(() =>
    localTranscriptionInstalled().catch(() => false),
  )
  const [desktop] = createResource(
    () => props.status.policy,
    (policy) => desktopLocalAfter(policy.enabled),
  )
  const dictationAsks = () =>
    props.status.policy.enabled && desktop.latest !== undefined && desktop.latest.sources["dictation-model"] !== "allow"

  // The first choice clears the role, so it follows the session's model (or Vector's pick for titles) again.
  const save = async (role: Role, model: string) => {
    const client = props.reader.client()
    if (!client) return
    setError("")
    const saved = await client.global.config
      .update({ config: rolesPatch({ [role]: model || null }) }, { throwOnError: false })
      .catch((cause: unknown) => ({ error: cause, data: undefined }))
    if (saved.error) return setError(`Vector could not save the role: ${refusalMessage(saved.error)}`)
    setVersion((value) => value + 1)
  }

  // `confirmed` answers the engine's question when the model may not fit in free memory, as the wizard's Load it anyway.
  const check = async (role: (typeof ROLES)[number], confirmed = false) => {
    const client = props.reader.client()
    const model = roles()[role.id]
    if (!client || !model || !role.check) return
    setChecks((current) => ({ ...current, [role.id]: { running: true } }))
    const result = await client.local
      .check({ model, role: role.check, ...(confirmed ? { confirmed: true } : {}) }, { throwOnError: false })
      .catch((cause: unknown) => ({ error: cause, data: undefined }))
    setChecks((current) => ({
      ...current,
      [role.id]: result.data?.model
        ? { result: result.data.model }
        : { error: result.data ? "Vector did not check the model." : refusalMessage(result.error) },
    }))
  }

  const install = async (files: FileList | null) => {
    if (!files?.length) return
    const picked = [...files].map((file) => ({ path: file.webkitRelativePath || file.name, file }))
    const done = await installLocalTranscription(picked).then(
      () => undefined,
      (cause: unknown) => (cause instanceof Error ? cause.message : "Vector could not install the dictation model."),
    )
    if (done) return setError(done)
    void recheckDictation()
  }

  return { checks, error, roles, models, dictation, dictationAsks, save, check, install }
}

/** The user's own config, for what the page only shows of it. */
export function useLocalConfig(reader: LocalStatusReader) {
  const [config] = createResource(
    () => reader.client() ?? false,
    (client) =>
      client.global.config
        .get({ throwOnError: false })
        .then((result) => result.data)
        .catch(() => undefined),
  )
  return () => config.latest
}

/** The network log's counters for this Vector. */
export function useLocalSummary(reader: LocalStatusReader) {
  const [summary] = createResource(
    () => reader.client() ?? false,
    (client) =>
      client.local.egress
        .summary({}, { throwOnError: false })
        .then((result) => result.data)
        .catch(() => undefined),
  )
  return () => summary.latest
}

/** Run a check: every layer of Vector Local, only when the person asks. */
export function useLocalCheck(reader: LocalStatusReader) {
  const [report, setReport] = createSignal<LocalCheckResult>()
  const [running, setRunning] = createSignal(false)
  const [error, setError] = createSignal("")
  const run = async () => {
    const client = reader.client()
    if (!client) return
    setRunning(true)
    setError("")
    const result = await client.local
      .check({}, { throwOnError: false })
      .catch((cause: unknown) => ({ error: cause, data: undefined }))
    setRunning(false)
    if (!result.data) return setError(refusalMessage(result.error))
    setReport(result.data)
  }

  return { report, running, error, run }
}

function refusalMessage(error: unknown) {
  const refused = refusal(error)
  return refused.type === "confirm" ? "This change would loosen Vector Local." : refused.message
}
