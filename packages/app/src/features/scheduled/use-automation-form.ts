// What the automation form knows and does, whichever design draws it: its fields, the repositories and sessions picked,
// why it cannot be created yet, and the schedule in GitHub Actions for when this computer is off.
import { createEffect, createMemo, createSignal, type Accessor } from "solid-js"
import { createStore } from "solid-js/store"
import { cronFor } from "@vectordevai/core/review/schedule"
import { useLanguage } from "@/context/language"
import { agentsApi, agentsView } from "@/features/github-agents/agents-model"
import { useAgentsStatus } from "@/features/github-agents/use-status"
import { heldWords, type automationModel } from "./automation-model"
import type { AutomationRepository, AutomationSession } from "./automations-api"
import {
  buildAutomationInput,
  describeRecurrence,
  supportsGithubSchedule,
  type AutomationInput,
  type Recurrence,
  type Suggestion,
} from "./schedule-model"

// datetime-local wants "YYYY-MM-DDTHH:mm" in LOCAL time. toISOString() would
// shift by the timezone offset and schedule the run at the wrong hour.
export function localDateTimeValue(date: Date) {
  const pad = (value: number) => String(value).padStart(2, "0")
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`
}

export function useAutomationForm(props: {
  seed?: Suggestion
  repositories: AutomationRepository[]
  sessions: AutomationSession[]
  focusedRepository?: string
  /** What was picked before, for a form that opens again. */
  picked?: Record<string, { directory: string; sessionId: string }>
  /** A clock that moves on while the form stays open. Without one, "now" is when a field last changed. */
  now?: Accessor<Date>
  /** The model an automation in a folder runs on, once it is known. */
  modelIn?: (directory: string) => ReturnType<typeof automationModel> | undefined
  /** Why no run can continue this session, once that is known. */
  heldIn?: (session: AutomationSession) => string | undefined
  onCreate: (input: AutomationInput) => Promise<boolean>
}) {
  const [title, setTitle] = createSignal(props.seed?.title ?? "")
  const [prompt, setPrompt] = createSignal(props.seed?.prompt ?? "")
  const seeded = props.seed?.recurrence
  const [kind, setKind] = createSignal<Recurrence["kind"]>(seeded?.kind ?? "daily")
  const [at, setAt] = createSignal(
    seeded?.kind === "once"
      ? localDateTimeValue(new Date(seeded.at))
      : localDateTimeValue(new Date(Date.now() + 3_600_000)),
  )
  const [time, setTime] = createSignal(seeded && seeded.kind !== "once" ? seeded.time : "09:00")
  const [weekday, setWeekday] = createSignal(seeded?.kind === "weekly" ? seeded.weekday : 1)
  // Keyed by repository worktree. The value carries the directory the run
  // happens in, which differs from the worktree when the picked session lives
  // in a sandbox. A missing key means the repository is not selected.
  const [selection, setSelection] = createSignal<Record<string, { directory: string; sessionId: string }>>(
    props.picked ??
      (props.focusedRepository
        ? { [props.focusedRepository]: { directory: props.focusedRepository, sessionId: "" } }
        : {}),
  )
  const [submitting, setSubmitting] = createSignal(false)
  const [github, setGithub] = createStore<{
    enabled: boolean
    error?: string
    url?: string
    pending: boolean
    operationId: string
  }>({ enabled: false, pending: false, operationId: crypto.randomUUID() })
  let scheduleOperation = 0

  const drafts = createMemo(() =>
    props.repositories.map((repository) => ({
      directory: selection()[repository.directory]?.directory ?? repository.directory,
      enabled: repository.directory in selection(),
      sessionId: selection()[repository.directory]?.sessionId ?? "",
    })),
  )
  const draft = createMemo(() => ({
    title: title(),
    prompt: prompt(),
    targets: drafts(),
    kind: kind(),
    at: at(),
    time: time(),
    weekday: weekday(),
  }))
  const built = createMemo(() => buildAutomationInput(draft(), props.now?.() ?? new Date()))
  const directory = createMemo(() => {
    const selected = drafts().filter((target) => target.enabled)
    return supportsGithubSchedule(kind(), selected) ? selected[0].directory : undefined
  })
  const remote = useAgentsStatus(directory, () => {
    scheduleOperation += 1
    if (github.pending) setSubmitting(false)
    setGithub({ enabled: false, error: undefined, url: undefined, pending: false })
  })
  const githubAvailable = createMemo(() => {
    const status = remote.state.status
    return (
      !!directory() &&
      !!status &&
      agentsView(status).kind === "ready" &&
      status.canDispatch &&
      !!status.repositoryId &&
      !!status.authorityId &&
      agentsView(status).scheduled
    )
  })
  const cron = createMemo(() => {
    const result = built()
    return result.ok ? cronFor(result.input.recurrence, Intl.DateTimeFormat().resolvedOptions().timeZone) : undefined
  })
  const scheduleInputKey = createMemo(() => {
    const result = built()
    return JSON.stringify({
      // Without the first run: GitHub is sent only the repeating schedule, and with a clock that time moves on by
      // itself. It must not drop the link to the open pull request, or Create would open a second one.
      draft: result.ok ? { ...result.input, runAt: undefined } : result.error,
      cwd: directory(),
      cron: cron(),
      epoch: remote.state.authorityEpoch,
      repositoryId: remote.state.status?.repositoryId,
      repository: remote.state.status?.repo,
      authorityId: remote.state.status?.authorityId,
      defaultBranch: remote.state.status?.defaultBranch,
      publicRepository: remote.state.status?.publicRepository,
      workflow: remote.state.status?.workflow,
      options: remote.state.status?.options,
    })
  })
  createEffect(() => {
    scheduleInputKey()
    setGithub({ error: undefined, url: undefined, operationId: crypto.randomUUID() })
  })
  createEffect(() => {
    directory()
    kind()
    githubAvailable()
    setGithub({ enabled: false, error: undefined, url: undefined })
  })

  const language = useLanguage()
  // One model for every run that opens a session, chosen in the first repository of those. A run that continues a session
  // uses the session's, and GitHub Actions takes the workflow's own.
  const model = createMemo(() => {
    const fresh = drafts().find((target) => target.enabled && !target.sessionId)
    return fresh && !github.enabled ? props.modelIn?.(fresh.directory) : undefined
  })
  const held = createMemo(() => {
    if (github.enabled) return undefined
    return drafts()
      .flatMap((target) => (target.enabled && props.sessions.find((item) => item.id === target.sessionId)) || [])
      .map((session) => props.heldIn?.(session))
      .find((words) => words)
  })
  /** Its model cannot run it: what it takes instead of the one used last, or why it cannot be made (`stops`). */
  const modelNote = createMemo(() => {
    const stopped = held()
    if (stopped) return { words: stopped, stops: true }
    const choice = model()
    const words = choice && heldWords(choice, language.t)
    return words ? { words, stops: !choice.model } : undefined
  })

  const toggle = (repository: string) => {
    const next = { ...selection() }
    if (repository in next) delete next[repository]
    else next[repository] = { directory: repository, sessionId: "" }
    setSelection(next)
  }

  const pickSession = (repository: string, sessionId: string) => {
    const session = props.sessions.find((item) => item.id === sessionId)
    setSelection({
      ...selection(),
      [repository]: { directory: session?.directory ?? repository, sessionId: session ? session.id : "" },
    })
  }

  // Either the reason the form cannot be submitted, or what it will actually do
  // — the same sentence answers "why is this disabled" and "what am I creating".
  const summary = createMemo(() => {
    const result = built()
    if (!result.ok) return result.error
    return `${describeRecurrence(result.input.recurrence)} · first run ${new Date(result.input.runAt).toLocaleString()}`
  })

  const submit = async (event: Event) => {
    event.preventDefault()
    const result = built()
    if (!result.ok || submitting() || modelNote()?.stops) return
    if (github.enabled) {
      const api = agentsApi()
      const cwd = directory()
      const schedule = cron()
      const status = remote.state.status
      const expectedRepositoryId = status?.repositoryId
      const authorityId = status?.authorityId
      if (!api || !cwd || !schedule || !status || !expectedRepositoryId || !authorityId || !githubAvailable()) return
      const operation = ++scheduleOperation
      const requestedKey = scheduleInputKey()
      const existing = status.options?.schedules ?? []
      if (existing.length >= 20 || existing.some((entry) => entry.cron === schedule.cron)) {
        setGithub(
          "error",
          "This workflow already has this UTC schedule or has reached its schedule limit. Review its existing schedules in Settings > GitHub.",
        )
        return
      }
      setSubmitting(true)
      setGithub({ error: undefined, url: undefined, pending: true })
      await api
        .schedules({
          cwd,
          expectedRepositoryId,
          authorityId,
          operationId: github.operationId,
          schedules: [
            ...existing,
            { id: `automation-${crypto.randomUUID()}`, cron: schedule.cron, prompt: result.input.prompt },
          ],
        })
        .then((value) => {
          if (operation === scheduleOperation && requestedKey === scheduleInputKey()) setGithub("url", value.url)
        })
        .catch(() => {
          if (operation === scheduleOperation && requestedKey === scheduleInputKey())
            setGithub(
              "error",
              "The schedule result may be uncertain. Check open pull requests before continuing. Vector does not resend automatically.",
            )
        })
      if (operation === scheduleOperation) {
        setGithub("pending", false)
        setSubmitting(false)
      }
      return
    }
    setSubmitting(true)
    await props.onCreate(result.input)
    setSubmitting(false)
  }

  return {
    title,
    setTitle,
    prompt,
    setPrompt,
    kind,
    setKind,
    at,
    setAt,
    time,
    setTime,
    weekday,
    setWeekday,
    selection,
    toggle,
    pickSession,
    draft,
    built,
    modelNote,
    summary,
    submitting,
    submit,
    github,
    setGithub,
    githubAvailable,
    cron,
    publicRepository: () => remote.state.status?.publicRepository,
  }
}
