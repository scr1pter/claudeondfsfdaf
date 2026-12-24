import type {
  LocalAddedServer,
  LocalModelCheck,
  LocalRecommendation,
  LocalServer,
  LocalStatus,
  VectorClient,
} from "@vectordevai/sdk/v2/client"
import { createMemo, createSignal, onMount } from "solid-js"
import { createStore } from "solid-js/store"
import { webChoices } from "@/components/settings-v2/local-model"
import { useLocalChange, type Loosening } from "./allow-dialog"
import {
  ROLES,
  WEB_ACCESS,
  checksFor,
  refusal,
  roleLocked,
  rolesPatch,
  suggestAddedRoles,
  type Role,
} from "./local-model"
import { useLocalStatus, type LocalStatusReader } from "./use-local"

export const STEPS = ["Find servers", "Models", "Roles", "Check", "Web access", "Turn on"] as const
type Web = LocalStatus["policy"]["web"]
type Check = {
  model: string
  role: NonNullable<(typeof ROLES)[number]["check"]>
  result?: LocalModelCheck
  running?: boolean
  error?: string
}

/** The setup wizard's steps and what each does, for both looks of it. It looks for servers when it opens. */
export function useLocalSetup(props: {
  reader?: LocalStatusReader
  confirm?: (input: Loosening) => Promise<boolean>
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
    web: "ask" as Web,
    finishing: false,
    done: undefined as LocalStatus | undefined,
    error: "",
    notice: "",
    recommendation: undefined as LocalRecommendation | undefined,
  })
  const say = (error: string, notice = "") => setState({ error, notice })
  // A role whose config key a company lock keeps (`locked_keys`) stays as the company set it: never pre-filled or saved.
  const roleKept = (role: Role) => {
    const policy = status()?.policy
    return policy ? roleLocked(role, policy) : false
  }
  const unlocked = (roles: Partial<Record<Role, string>>): Partial<Record<Role, string>> =>
    Object.fromEntries(ROLES.filter((role) => !roleKept(role.id)).map((role) => [role.id, roles[role.id]]))

  const find = async () => {
    const current = client()
    if (!current) return
    setState({ finding: true, error: "", notice: "" })
    const result = await current.local
      .detect({}, { throwOnError: false })
      .catch((cause: unknown) => ({ error: cause, data: undefined }))
    const found = result.data ?? []
    setState({ finding: false, found, chosen: found.map((server) => server.origin) })
    if (!result.data) return say(refusalText(result.error))
    if (found.length === 0) await recommend()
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
      await suggestAddedRoles(added, async () => {
        await recommend()
        return state.recommendation?.hardware.usable
      }),
    )
    setState({ adding: false, added, roles, checks: checksFor(roles), web: status()?.policy.web ?? "ask" })
    setStep(1)
  }

  const setRole = (role: Role, model: string) => {
    const roles = { ...state.roles, [role]: model || undefined }
    setState({ roles, checks: checksFor(roles) })
  }

  const check = async (index: number, confirmed = false) => {
    const current = client()
    const item = state.checks[index]
    if (!current || !item) return
    setState("checks", index, { running: true, error: undefined })
    const result = await current.local
      .check({ model: item.model, role: item.role, ...(confirmed ? { confirmed: true } : {}) }, { throwOnError: false })
      .catch((cause: unknown) => ({ error: cause, data: undefined }))
    setState("checks", index, {
      running: false,
      result: result.data?.model,
      error: result.data ? undefined : refusalText(result.error),
    })
  }
  const checkAll = async () => {
    for (const index of state.checks.map((_, at) => at)) await check(index)
  }

  const finish = async (enable: boolean) => {
    const current = client()
    if (!current) return
    setState({ finishing: true, error: "", notice: "" })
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
    const patch = rolesPatch(unlocked(state.roles))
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
  const next = () => setStep((value) => Math.min(value + 1, STEPS.length - 1))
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
    models,
    locked,
    webOptions,
    next,
    back,
  }
}

function refusalText(error: unknown) {
  const refused = refusal(error)
  return refused.type === "confirm" ? "This change would loosen Vector Local." : refused.message
}
