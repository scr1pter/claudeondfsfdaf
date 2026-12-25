import type {
  LocalAddedServer,
  LocalModelCheck,
  LocalRecommendation,
  LocalRequirement,
  LocalServer,
  LocalStatus,
  VectorClient,
} from "@vectordevai/sdk/v2/client"
import { createMemo, createSignal, onMount } from "solid-js"
import { createStore, produce } from "solid-js/store"
import { webChoices } from "@/components/settings-v2/local-model"
import { useLocalChange, type Loosening } from "./allow-dialog"
import {
  CHECK_RESULT,
  ROLES,
  SIZE_INVALID,
  WEB_ACCESS,
  checksFor,
  configRoles,
  finite,
  noTools,
  noToolsMain,
  notHosted,
  parseSize,
  refusal,
  roleLocked,
  rolesPatch,
  sizeMissing,
  sizePatch,
  sizeTooSmall,
  suggestAddedRoles,
  type Role,
} from "./local-model"
import { useLocalStatus, type LocalStatusReader } from "./use-local"

export const STEPS = ["Find servers", "Models", "Roles", "Check", "Web access", "Turn on"] as const
type Web = LocalStatus["policy"]["web"]
type CheckRole = NonNullable<(typeof ROLES)[number]["check"]>
// A role whose check ended in one of these is not ready.
const FAILED = ["no-tools", "schema-rejected", "context-too-small", "failed"]
type Check = {
  model: string
  role: CheckRole
  result?: LocalModelCheck
  running?: boolean
  error?: string
}

/** The setup wizard's steps and what each does, for both looks of it. It looks for servers when it opens. */
export function useLocalSetup(props: {
  reader?: LocalStatusReader
  confirm?: (input: Loosening) => Promise<boolean>
  /** Set up again: starts from the roles in the config when the main agent's model is on a server just added. */
  keepRoles?: boolean
  onDone?: (status?: LocalStatus) => void
  onClose: () => void
}) {
  const reader = props.reader ?? useLocalStatus()
  const local = useLocalChange({ confirm: props.confirm })
  const client = (): VectorClient | undefined => reader.client()
  const status = () => reader.status()
  const [step, setStep] = createSignal(0)
  const [state, setState] = createStore({
    finding: false,
    found: [] as LocalServer[],
    chosen: [] as string[],
    typed: "",
    reading: false,
    adding: false,
    added: [] as LocalAddedServer[],
    roles: {} as Partial<Record<Role, string>>,
    checks: [] as Check[],
    // Context sizes typed for models whose server gives none, by provider/model.
    sizes: {} as Record<string, string>,
    measuring: false,
    measureError: "",
    // The engine is from before it could say what a first message needs.
    unmeasured: false,
    saving: false,
    web: "ask" as Web,
    finishing: false,
    done: undefined as LocalStatus | undefined,
    error: "",
    notice: "",
    recommendation: undefined as LocalRecommendation | undefined,
  })
  // What each role's first message would meet, as the engine says it: its model, what it needs and what the model has.
  const [measured, setMeasured] = createSignal<Partial<Record<CheckRole, LocalRequirement>>>({})
  const say = (error: string, notice = "") => setState({ error, notice })
  // A role whose config key a company lock keeps (`locked_keys`) stays as the company set it: never pre-filled or saved.
  const roleKept = (role: Role) => {
    const policy = status()?.policy
    return policy ? roleLocked(role, policy) : false
  }
  const unlocked = (roles: Partial<Record<Role, string>>): Partial<Record<Role, string>> =>
    Object.fromEntries(ROLES.filter((role) => !roleKept(role.id)).map((role) => [role.id, roles[role.id]]))

  // The servers the person read by their address. A search looks at the usual ports of one computer alone, so one that
  // does not find them says nothing about them.
  const byAddress = new Set<string>()
  const find = async () => {
    const current = client()
    if (!current) return
    setState({ finding: true, error: "", notice: "" })
    const result = await current.local
      .detect({}, { throwOnError: false })
      .catch((cause: unknown) => ({ error: cause, data: undefined }))
    const found = result.data ?? []
    const kept = state.found.filter(
      (server) => byAddress.has(server.origin) && !found.some((item) => item.origin === server.origin),
    )
    setState({
      finding: false,
      found: [...found, ...kept],
      chosen: [...found, ...kept.filter((server) => state.chosen.includes(server.origin))].map((item) => item.origin),
    })
    if (!result.data) return say(refusalText(result.error))
    if (state.found.length === 0) await recommend()
  }

  const recommend = async () => {
    const current = client()
    if (!current || state.recommendation) return
    const result = await current.local.recommend({}, { throwOnError: false }).catch(() => undefined)
    if (result?.data) setState("recommendation", result.data)
  }

  const read = async () => {
    const current = client()
    const url = state.typed.trim()
    if (!current || !url) return
    setState({ reading: true, error: "", notice: "" })
    const result = await current.local
      .probe({ url }, { throwOnError: false })
      .catch((cause: unknown) => ({ error: cause, data: undefined }))
    setState("reading", false)
    const server = result.data?.server
    if (!server) return say(result.data?.message ?? refusalText(result.error))
    byAddress.add(server.origin)
    setState({
      found: [...state.found.filter((item) => item.origin !== server.origin), server],
      chosen: [...new Set([...state.chosen, server.origin])],
      typed: "",
    })
  }

  const add = async () => {
    const current = client()
    if (!current || state.adding) return
    const servers = state.found.filter((server) => state.chosen.includes(server.origin))
    if (servers.length === 0) return say("Choose a server to add, or add one by its address.")
    setState({ adding: true, error: "", notice: "" })
    const added: LocalAddedServer[] = []
    for (const server of servers) {
      const outcome = await local.addServer(current, server.baseURL)
      if (outcome.type === "cancelled") continue
      if (outcome.type === "failed") {
        setState("adding", false)
        return say(`${server.name} at ${server.origin}: ${outcome.message}`)
      }
      added.push(outcome.added)
      reader.set(outcome.added.status)
    }
    if (added.length === 0) {
      setState("adding", false)
      return say("No server was added.")
    }
    // This computer's memory is read here too when Find servers found servers, which reads none. Adding lasts until it
    // is read, so Add cannot add the servers again meanwhile.
    const roles = unlocked(
      (await keptRoles(current, added)) ??
        (await suggestAddedRoles(added, async () => {
          await recommend()
          return state.recommendation?.hardware.usable
        })),
    )
    setState({ adding: false, added, roles, checks: checksFor(roles), web: status()?.policy.web ?? "ask" })
    setStep(1)
  }

  const keptRoles = async (current: VectorClient, added: readonly LocalAddedServer[]) => {
    if (!props.keepRoles) return
    const saved = await current.global.config.get({ throwOnError: false }).catch(() => undefined)
    const roles = configRoles(saved?.data)
    const offered = added.flatMap((item) => item.models.map((model) => `${item.provider}/${model}`))
    if (!roles.agent || !offered.includes(roles.agent)) return
    return Object.fromEntries(
      Object.entries(roles).filter(([, model]) => model && offered.includes(model)),
    ) as typeof roles
  }

  const setRole = (role: Role, model: string) => {
    const roles = { ...state.roles, [role]: model || undefined }
    setState({ roles, checks: checksFor(roles) })
    if (role === "agent") void measure()
  }

  const entries = () =>
    ROLES.flatMap((role) => {
      const item = role.check && measured()[role.check]
      return item ? [{ role, ...item }] : []
    })
  // The models that need tools and a context size: each role's, except titles and summaries, which need neither.
  const working = () => [
    ...new Set([
      ...ROLES.flatMap((role) => (role.id === "small" ? [] : (state.roles[role.id] ?? []))),
      ...entries().map((item) => item.model),
    ]),
  ]
  const served = (key: string) =>
    state.added
      .flatMap((item) => item.server.models.map((model) => ({ key: `${item.provider}/${model.id}`, model })))
      .find((item) => item.key === key)?.model
  const modelName = (key: string) => key.slice(key.indexOf("/") + 1)
  // The context the server gives, or the one a check found once the model was loaded.
  const found = (key: string) =>
    finite(state.checks.find((item) => item.model === key && item.result?.context)?.result?.context) ??
    finite(served(key)?.context)
  const listed = (key: string) => entries().find((item) => item.model === key)
  /** The models setup asks a context size for: the ones a role uses that have none of their own. */
  const unsized = () =>
    working().filter(
      (key) =>
        state.sizes[key] !== undefined ||
        (!found(key) && (served(key) !== undefined || (listed(key) && !Number(listed(key)!.context)))),
    )
  const setSize = (key: string, value: string) => {
    setState("sizes", key, value)
    // What a check found was for the size it had.
    setState("checks", (item) => item.model === key, { result: undefined, error: undefined })
  }
  const size = (key: string) => parseSize(state.sizes[key]) ?? found(key) ?? (Number(listed(key)?.context) || undefined)

  /** Why a model's context would have the first message refused, or undefined. */
  const sizeProblem = (key: string) => {
    const typed = state.sizes[key]?.trim()
    if (typed && !parseSize(typed)) return SIZE_INVALID
    const has = size(key)
    // The most any role on this model needs.
    const short = entries()
      .filter((item) => item.model === key && has && has < Number(item.tokens))
      .toSorted((a, b) => Number(b.tokens) - Number(a.tokens))[0]
    if (!has || !short) return undefined
    return sizeTooSmall(modelName(key), has, Number(short.tokens), { role: short.role.id, typed: !!typed })
  }
  const callsNoTools = (key: string, role?: CheckRole) =>
    served(key)?.tools === false ||
    state.checks.some(
      (item) => item.model === key && (!role || item.role === role) && item.result?.result === "no-tools",
    )
  const unchecked = () => {
    if (state.checks.some((item) => item.running)) return "Vector is still checking your models."
    const bad = state.checks.find((item) => item.error || (item.result && FAILED.includes(item.result.result)))
    if (!bad) return undefined
    const role = ROLES.find((item) => item.check === bad.role)!.label
    const why = bad.result ? CHECK_RESULT[bad.result.result] : bad.error
    return `${modelName(bad.model)} did not pass the check for ${role}: ${why}. Check it again or pick another model.`
  }
  /** Why Vector Local cannot be said to be ready yet: a first message would be refused, or that cannot be known. */
  const blocked = () => {
    if (state.measureError) return `Vector could not work out what a first message needs. ${state.measureError}`
    const missing = unsized().find((key) => !size(key) && !state.sizes[key]?.trim())
    if (missing) return sizeMissing(modelName(missing))
    const main = measured().agent
    if (!main && !state.unmeasured) return "Vector is working out what your first message needs."
    const away = entries().find((item) => !item.hosted)
    if (away) return notHosted(modelName(away.model), away.role.label)
    if (main && (!main.tools || callsNoTools(main.model, "agent"))) return noToolsMain(modelName(main.model))
    return (
      working()
        .map(sizeProblem)
        .find((problem) => problem !== undefined) ?? unchecked()
    )
  }
  /** What will not work, when a model in use calls no tools. */
  const toolless = () => {
    const used = working().length
      ? working()
      : state.added.flatMap((item) => item.models.map((model) => `${item.provider}/${model}`))
    const without = used.filter((key) => callsNoTools(key) || listed(key)?.tools === false)
    return without.length ? noTools(without.map(modelName)) : undefined
  }

  let asked = 0
  let measurement = Promise.resolve()
  const measure = () => (measurement = readNeeds())
  const readNeeds = async () => {
    const current = client()
    const turn = ++asked
    // What was measured for another choice says nothing about this one.
    setMeasured({})
    setState({ measuring: !!current, measureError: "", unmeasured: false })
    if (!current) return
    const chosen = unlocked(state.roles)
    const read = async (directory: string | undefined) => {
      // The engine's measure starts no MCP server and pulls no skills, so both are read here, as opening the repository
      // reads them.
      await Promise.all([current.mcp.status({ directory }), current.app.skills({ directory })]).catch(() => undefined)
      return Promise.all(
        ROLES.flatMap((role) => (role.check && (role.id === "agent" || chosen[role.id]) ? [role.check] : [])).map(
          async (role) => ({
            role,
            result: await current.local
              .requirement({ directory, role, model: chosen[role] }, { throwOnError: false })
              .catch((cause: unknown) => ({ error: cause, data: undefined })),
          }),
        ),
      )
    }
    const directory = reader.repository()
    const first = await read(directory)
    // A repository that is moved or on a drive that is gone fails with no refusal of the engine's own.
    const results =
      directory && first.some((item) => !item.result.data && !hasCode(item.result.error))
        ? await read(undefined)
        : first
    if (turn !== asked) return
    const unmeasured = results.some((item) => tooOld(item.result))
    const failed = results.find((item) => !item.result.data && !tooOld(item.result))
    setMeasured(
      Object.fromEntries(results.flatMap((item) => (item.result.data ? [[item.role, item.result.data]] : []))),
    )
    setState({ measuring: false, unmeasured, measureError: failed ? refusalText(failed.result.error) : "" })
  }

  const typedSizes = () =>
    Object.fromEntries(
      unsized().flatMap((key) => {
        const size = parseSize(state.sizes[key])
        return size ? [[key, size] as const] : []
      }),
    )
  // A reply limit already chosen for a model stays.
  const outputs = () => Object.fromEntries(entries().map((item) => [item.model, Number(item.output)]))
  // Sizes are saved on leaving Roles, so Check models measures the models as a session will find them.
  const saveSizes = async () => {
    // The reply limits come with the measure.
    await measurement
    const current = client()
    const patch = sizePatch(typedSizes(), outputs())
    if (!current || Object.keys(patch).length === 0) return true
    const saved = await current.global.config
      .update({ config: patch }, { throwOnError: false })
      .catch((cause: unknown) => ({ error: cause, data: undefined }))
    if (!saved.error) return true
    say(`Vector could not save the context size: ${refusalText(saved.error)}`)
    return false
  }

  const check = async (index: number, confirmed = false) => {
    const current = client()
    const item = state.checks[index]
    if (!current || !item) return
    // The person may go back and choose other models meanwhile: the answer is for this model in this role alone.
    const same = (other: Check) => other.model === item.model && other.role === item.role
    setState("checks", same, { running: true, error: undefined })
    const result = await current.local
      .check({ model: item.model, role: item.role, ...(confirmed ? { confirmed: true } : {}) }, { throwOnError: false })
      .catch((cause: unknown) => ({ error: cause, data: undefined }))
    setState("checks", same, {
      running: false,
      result: result.data?.model,
      error: result.data ? undefined : refusalText(result.error),
    })
    // What the server says now replaces a size typed before the model was loaded.
    if (result.data?.model?.context)
      setState(
        "sizes",
        produce((sizes) => delete sizes[item.model]),
      )
  }
  const checkAll = async () => {
    const list = state.checks
    for (const index of list.map((_, at) => at)) {
      if (state.checks !== list) return
      await check(index)
    }
  }

  const finish = async (enable: boolean) => {
    const current = client()
    if (!current) return
    setState({ finishing: true, error: "", notice: "" })
    if (enable) await measure()
    const problem = enable ? blocked() : undefined
    if (problem) {
      setState("finishing", false)
      return say(problem)
    }
    // Vector Local first, so a change the owner declines or the engine refuses leaves the roles as they were too.
    const changed = enable ? await local.change(current, { enabled: true, web: state.web }) : undefined
    if (changed?.type === "cancelled") {
      setState("finishing", false)
      return say("", "Nothing changed. Finish without turning it on to save the roles alone.")
    }
    if (changed?.type === "failed") {
      setState("finishing", false)
      return say(changed.message)
    }
    if (changed) reader.set(changed.status)
    const patch = { ...rolesPatch(unlocked(state.roles)), ...sizePatch(typedSizes(), outputs()) }
    if (Object.keys(patch).length > 0) {
      const saved = await current.global.config
        .update({ config: patch }, { throwOnError: false })
        .catch((cause: unknown) => ({ error: cause, data: undefined }))
      if (saved.error) {
        setState("finishing", false)
        return say(
          `${changed ? "Vector Local is on, but " : ""}Vector could not save the roles: ${refusalText(saved.error)}`,
        )
      }
    }
    setState("finishing", false)
    if (!changed) {
      props.onDone?.()
      return props.onClose()
    }
    setState("done", changed.status)
    props.onDone?.(changed.status)
  }

  onMount(() => void find())

  const models = createMemo(() =>
    state.added.flatMap((item) =>
      item.models.map((model) => ({ key: `${item.provider}/${model}`, label: `${model} (${item.server.name})` })),
    ),
  )
  const locked = () => status()?.locked.includes("enabled") ?? false
  // Web access as Settings offers it: under a company lock only what the lock leaves to the user, and only stricter.
  const webOptions = () => {
    const current = status()
    return current ? webChoices(current) : WEB_ACCESS.map((option) => ({ ...option, disabled: false }))
  }
  const advance = () => {
    setStep((value) => Math.min(value + 1, STEPS.length - 1))
    // Roles says when a size is too small and Turn on waits for the answer, so the need is read on arriving at both.
    if (step() === 2 || step() === STEPS.length - 1) void measure()
  }
  const next = (event?: MouseEvent) => {
    // A double click is one press: the second would pass the step that it opened.
    if (state.saving || (event && event.detail > 1)) return
    say("")
    if (step() !== 2 || Object.keys(typedSizes()).length === 0) return advance()
    setState("saving", true)
    void saveSizes().then((saved) => {
      setState("saving", false)
      if (saved && step() === 2) advance()
    })
  }
  const back = () => setStep((value) => Math.max(value - 1, 0))

  return {
    reader,
    status,
    step,
    state,
    setState,
    roleKept,
    find,
    read,
    add,
    setRole,
    check,
    checkAll,
    finish,
    unsized,
    setSize,
    measure,
    sizeProblem,
    blocked,
    toolless,
    models,
    locked,
    webOptions,
    next,
    back,
  }
}

// Whether the engine answered with a refusal of its own, which names its reason.
function hasCode(error: unknown) {
  return typeof (error as { data?: { code?: unknown } } | undefined)?.data?.code === "string"
}

// Whether the engine has no such route: it answers 404 without a reason of its own, or with its web app, which the
// client refuses.
function tooOld(result: { error?: unknown; response?: { status: number } }) {
  return (
    (result.response?.status === 404 && !hasCode(result.error)) ||
    (result.error instanceof Error && result.error.message.includes("text/html"))
  )
}

function refusalText(error: unknown) {
  const refused = refusal(error)
  return refused.type === "confirm" ? "This change would loosen Vector Local." : refused.message
}
