// The New automation form (Automations board, view=create). Its rules are today's (features/scheduled); here are the
// fields, the two typed ones ("2:00 AM", "Nov 12, 2:00 AM"), and the words for what is still missing.
import { shownTitle } from "../../data/session-title"
import { VxsButton } from "@vectordevai/ui/signature/recipes/button"
import {
  VxsMenu,
  VxsMenuContent,
  VxsMenuGroup,
  VxsMenuHeading,
  VxsMenuRadioGroup,
  VxsMenuRadioItem,
  VxsMenuSeparator,
  VxsMenuTrigger,
} from "@vectordevai/ui/signature/recipes/menu"
import { VxsSegmented, VxsSegmentedItem } from "@vectordevai/ui/signature/recipes/segmented"
import { VxsTextField } from "@vectordevai/ui/signature/recipes/text-field"
import {
  createEffect,
  createMemo,
  createSignal,
  For,
  mergeProps,
  on,
  onCleanup,
  onMount,
  Show,
  type JSX,
} from "solid-js"
import { ACTIONS_COPY } from "@/features/github-agents/agents-model"
import type { AutomationRepository, AutomationSession } from "@/features/scheduled/automations-api"
import {
  automationGap,
  buildRecurrence,
  describeRecurrence,
  formatTime,
  nextRun,
  scheduleGap,
  WEEKDAY_NAMES,
  type AutomationInput,
  type Recurrence,
  type Suggestion,
} from "@/features/scheduled/schedule-model"
import { localDateTimeValue, useAutomationForm } from "@/features/scheduled/use-automation-form"
import type { FrameContext } from "../../registry/context"
import { Keyed } from "../../sidebar/tree/keyed"
import type { AutomationDraft } from "./draft"
import { ChevronGlyph, TickGlyph } from "./glyphs"
import { momentWords, readMoment, readTime, suggestionTask, taskTitle } from "./model"

const REPEATS = ["once", "daily", "weekdays", "weekly"] as const
/** Monday first. */
const DAYS = [1, 2, 3, 4, 5, 6, 0]
const FRIDAY = 5
/** The value of "Start a new session each run" in a repository's menu. */
const NEW_SESSION = "new"

export function AutomationForm(props: {
  ctx: FrameContext
  repositories: AutomationRepository[]
  sessions: AutomationSession[]
  /** The sessions are still being read. */
  loading: boolean
  /** They have been read: one that is not among them is gone. */
  loaded: boolean
  focusedRepository?: string
  /** What stood here when the screen was left. */
  draft?: AutomationDraft
  /** The engine refuses every run: zero data retention is on, or could not be read. */
  refused?: "on" | "unread"
  modelIn?: Parameters<typeof useAutomationForm>[0]["modelIn"]
  heldIn?: Parameters<typeof useAutomationForm>[0]["heldIn"]
  fill?: { suggestion: Suggestion }
  /** The person changed the task or the name: whether words of theirs stand there now. */
  onWritten: (written: boolean) => void
  onCancel: () => void
  onCreate: (input: AutomationInput) => Promise<boolean>
  /** The form goes, and something was changed in it. */
  onLeave: (draft: AutomationDraft) => void
}) {
  // The form can stay open for hours: a time that has gone by since is not sent, nor named as the first run.
  const [now, setNow] = createSignal(new Date())
  const clock = setInterval(() => setNow(new Date()), 10_000)
  onCleanup(() => clearInterval(clock))
  const form = useAutomationForm(
    mergeProps(props, {
      now,
      picked: props.draft?.picked,
      onCreate: (input: AutomationInput) =>
        props.onCreate(form.title().trim() ? input : { ...input, title: taskTitle(input.prompt) }),
    }),
  )
  const today = new Date()
  const tomorrow = (hours: number) => new Date(today.getFullYear(), today.getMonth(), today.getDate() + 1, hours)
  form.setWeekday(FRIDAY)
  form.setAt(localDateTimeValue(tomorrow(9)))
  // What stands in the two typed fields; the form itself holds what was understood, or "" when nothing was.
  const [time, setTime] = createSignal(formatTime(form.time()))
  const [moment, setMoment] = createSignal(momentWords(tomorrow(9), today))
  const typeTime = (text: string) => {
    setTime(text)
    form.setTime(readTime(text) ?? "")
  }
  const typeMoment = (text: string) => {
    setMoment(text)
    form.setAt(readMoment(text, new Date()) ?? "")
  }

  // Sessions that were picked here and went away, by repository.
  const [gone, setGone] = createSignal(props.draft?.gone ?? [])
  const unsure = props.draft?.unsure ?? false
  // Ticked when the screen was left. Whether GitHub Actions can take it has to be read again first.
  const [unticked, setUnticked] = createSignal(props.draft?.github ?? false)
  createEffect(() => {
    if (!form.githubAvailable()) return
    // After the hook's own effects: one of them takes the tick away whenever this changes.
    queueMicrotask(() => {
      if (!form.githubAvailable() || !unticked()) return
      form.setGithub({ enabled: true })
      setUnticked(false)
    })
  })

  const draft = (): AutomationDraft => ({
    title: form.title(),
    prompt: form.prompt(),
    picked: form.selection(),
    kind: form.kind(),
    weekday: form.weekday(),
    time: time(),
    moment: moment(),
    github: form.github.enabled || unticked(),
    unsure: form.github.pending || !!form.github.error || unsure,
    gone: gone(),
  })
  const untouched = JSON.stringify(draft())
  if (props.draft) {
    form.setTitle(props.draft.title)
    form.setPrompt(props.draft.prompt)
    form.setKind(props.draft.kind)
    form.setWeekday(props.draft.weekday)
    typeTime(props.draft.time)
    typeMoment(props.draft.moment)
  }
  onCleanup(() => {
    // Once the pull request for GitHub Actions is open, the form has done its work.
    if (form.github.url || (!props.draft && JSON.stringify(draft()) === untouched)) return
    props.onLeave(draft())
  })

  // The sidebar beside the form can archive or delete a session that is picked here. Left as it is, every run would go
  // into the hidden one, or fail.
  createEffect(() => {
    if (!props.loaded) return
    const lost = props.repositories
      .map((repository) => repository.directory)
      .filter((directory) => {
        const id = form.selection()[directory]?.sessionId
        return id && !props.sessions.some((session) => session.id === id)
      })
    lost.forEach((directory) => form.pickSession(directory, ""))
    if (lost.length) setGone((before) => [...before, ...lost])
  })
  /** The person has chosen again for this repository. */
  const settle = (directory: string) => {
    setGone((before) => before.filter((item) => item !== directory))
    setUnticked(false)
  }

  const wrote = () => props.onWritten(Boolean(form.prompt().trim() || form.title().trim()))

  let task: HTMLTextAreaElement | undefined
  let section: HTMLFormElement | undefined
  onMount(() => {
    task?.focus({ preventScroll: true })
    section?.scrollIntoView({ block: "nearest" })
  })
  createEffect(
    on(
      () => props.fill,
      (fill) => {
        if (!fill) return
        const recurrence = fill.suggestion.recurrence
        form.setTitle(fill.suggestion.title)
        form.setPrompt(suggestionTask(fill.suggestion, props.ctx.t))
        form.setKind(recurrence.kind)
        if (recurrence.kind !== "once") typeTime(formatTime(recurrence.time))
        if (recurrence.kind === "weekly") form.setWeekday(recurrence.weekday)
        // The suggestions are under the form: picked from there, the form has to come into view.
        task?.focus({ preventScroll: true })
        section?.scrollIntoView({ block: "nearest" })
      },
    ),
  )

  const gapWords = (gap: NonNullable<ReturnType<typeof automationGap>>) =>
    props.ctx.t(`vxs.automations.gap.${gap}`, { example: momentWords(tomorrow(2), today) })
  const schedule = createMemo(() => scheduleGap(form.draft(), now()))
  const gap = createMemo(() => automationGap(form.draft(), now()))
  // Create was pressed too early: from then on the line at the foot says what is missing, and is read out.
  const [asked, setAsked] = createSignal(false)
  const summary = () => {
    const lost = props.repositories
      .filter((repository) => gone().includes(repository.directory))
      .map((repository) => props.ctx.t("vxs.automations.form.gone", { name: repository.name }))
    return [
      ...lost,
      ...(unsure && !form.github.url ? [props.ctx.t("vxs.automations.github.unsure")] : []),
      ...(unticked() ? [props.ctx.t("vxs.automations.github.unticked")] : []),
      plan(),
    ].join(" ")
  }
  const plan = () => {
    const missing = gap()
    if (asked() && missing) return gapWords(missing)
    const recurrence = buildRecurrence(form.draft())
    const next = recurrence && nextRun(recurrence, now())
    if (!next) return gapWords(schedule() ?? "past")
    const first = momentWords(next, now())
    if (recurrence.kind === "once") return props.ctx.t("vxs.automations.summaryOnce", { first })
    return props.ctx.t("vxs.automations.summary", { schedule: describeRecurrence(recurrence), first })
  }
  /** Why Create does nothing now, or undefined when it does. */
  const blocked = () => {
    const missing = gap()
    if (missing) return gapWords(missing)
    if (form.submitting()) return props.ctx.t("vxs.automations.form.creating")
    if (form.modelNote()?.stops) return form.modelNote()?.words
    if (!form.github.enabled) return undefined
    if (form.github.url) return props.ctx.t("vxs.automations.github.opened")
    return form.cron() && form.githubAvailable() ? undefined : props.ctx.t("vxs.automations.github.noSchedule")
  }
  const createWords = () => {
    if (form.submitting()) return props.ctx.t("vxs.automations.form.creating")
    return props.ctx.t(form.github.enabled ? "vxs.automations.github.open" : "vxs.automations.form.create")
  }

  return (
    <form
      ref={section}
      data-vxs-auto="form"
      data-vxs-step=""
      aria-label={props.ctx.t("vxs.automations.new")}
      onSubmit={(event) => {
        event.preventDefault()
        setNow(new Date())
        setAsked(true)
        if (!blocked()) void form.submit(event)
      }}
    >
      <label data-slot="label" for="vxs-auto-task">
        {props.ctx.t("vxs.automations.form.task")}
      </label>
      <textarea
        ref={task}
        id="vxs-auto-task"
        rows={3}
        placeholder={props.ctx.t("vxs.automations.form.taskHint")}
        value={form.prompt()}
        onInput={(event) => {
          form.setPrompt(event.currentTarget.value)
          wrote()
        }}
      />

      <div data-slot="field">
        <label data-slot="label" for="vxs-auto-name">
          {props.ctx.t("vxs.automations.form.name")}
        </label>
        <VxsTextField
          id="vxs-auto-name"
          aria-label={props.ctx.t("vxs.automations.form.name")}
          style={{ "max-width": "360px" }}
          autocomplete="off"
          placeholder={props.ctx.t("vxs.automations.form.nameHint")}
          value={form.title()}
          onInput={(event) => {
            form.setTitle(event.currentTarget.value)
            wrote()
          }}
        />
      </div>

      <div data-slot="field" role="group" aria-labelledby="vxs-auto-where">
        <div data-slot="label" id="vxs-auto-where">
          {props.ctx.t("vxs.automations.form.where")}
        </div>
        <Show
          when={props.repositories.length}
          fallback={<p data-slot="hint">{props.ctx.t("vxs.automations.form.noRepository")}</p>}
        >
          <div data-slot="repositories">
            {/* By folder, not by value: every change of a repository or a session brings new lists, and an open menu
                must keep its place over it. */}
            <Keyed each={props.repositories} by={(repository) => repository.directory}>
              {(repository) => (
                <RepositoryRow
                  ctx={props.ctx}
                  repository={repository()}
                  sessions={props.sessions.filter((session) => session.repository === repository().directory)}
                  loading={props.loading}
                  chosen={form.selection()[repository().directory]}
                  onToggle={() => {
                    settle(repository().directory)
                    form.toggle(repository().directory)
                  }}
                  onSession={(id) => {
                    settle(repository().directory)
                    form.pickSession(repository().directory, id)
                  }}
                />
              )}
            </Keyed>
          </div>
        </Show>
      </div>

      <div data-slot="schedule">
        <div>
          <div data-slot="label">{props.ctx.t("vxs.automations.form.repeat")}</div>
          <VxsSegmented
            aria-label={props.ctx.t("vxs.automations.form.repeat")}
            value={form.kind()}
            onChange={(kind) => {
              setUnticked(false)
              form.setKind(kind as Recurrence["kind"])
            }}
          >
            <For each={REPEATS}>
              {(kind) => (
                <VxsSegmentedItem value={kind}>{props.ctx.t(`vxs.automations.form.${kind}`)}</VxsSegmentedItem>
              )}
            </For>
          </VxsSegmented>
        </div>
        <Show when={form.kind() === "weekly"}>
          <div>
            <div data-slot="label">{props.ctx.t("vxs.automations.form.day")}</div>
            <VxsMenu gutter={2} placement="bottom-start">
              <VxsMenuTrigger
                data-component="vxs-auto-day"
                aria-label={props.ctx.t("vxs.automations.form.dayNow", { day: WEEKDAY_NAMES[form.weekday()]! })}
              >
                <span data-slot="value">{WEEKDAY_NAMES[form.weekday()]}</span>
                <ChevronGlyph />
              </VxsMenuTrigger>
              <VxsMenuContent
                data-vxs-auto="menu"
                data-values=""
                width={180}
                label={props.ctx.t("vxs.automations.form.day")}
              >
                <VxsMenuRadioGroup value={String(form.weekday())} onChange={(day) => form.setWeekday(Number(day))}>
                  <For each={DAYS}>
                    {(day) => (
                      <VxsMenuRadioItem mark="fine" value={String(day)}>
                        {WEEKDAY_NAMES[day]}
                      </VxsMenuRadioItem>
                    )}
                  </For>
                </VxsMenuRadioGroup>
              </VxsMenuContent>
            </VxsMenu>
          </div>
        </Show>
        <Show
          when={form.kind() === "once"}
          fallback={
            <TypedField
              id="vxs-auto-time"
              label={props.ctx.t("vxs.automations.form.time")}
              width={120}
              hint="2:00 AM"
              value={time()}
              invalid={Boolean(schedule())}
              onInput={typeTime}
            />
          }
        >
          <TypedField
            id="vxs-auto-when"
            label={props.ctx.t("vxs.automations.form.when")}
            width={180}
            hint={momentWords(tomorrow(2), today)}
            value={moment()}
            invalid={Boolean(schedule())}
            onInput={typeMoment}
          />
        </Show>
      </div>

      <Show when={form.githubAvailable()}>
        <div data-slot="field">
          <label data-slot="github">
            <Checkbox
              checked={form.github.enabled}
              disabled={form.submitting()}
              onChange={(enabled) => form.setGithub({ enabled, error: undefined, url: undefined })}
            />
            <span>
              {props.ctx.t("vxs.automations.github")}
              <span data-slot="hint">{ACTIONS_COPY}</span>
            </span>
          </label>
          <Show when={form.github.enabled}>
            <div data-slot="github-about">
              <p>{props.ctx.t("vxs.automations.github.about")}</p>
              <Show when={form.cron()}>
                {(cron) => (
                  <p>
                    <code>{cron().cron}</code> (UTC). {cron().note}
                  </p>
                )}
              </Show>
              <p>{props.ctx.t("vxs.automations.github.limits")}</p>
              <Show when={form.publicRepository()}>
                <p>{props.ctx.t("vxs.automations.github.public")}</p>
              </Show>
            </div>
          </Show>
        </div>
      </Show>
      <Show when={form.github.error}>
        <p data-slot="result" data-failed="" role="alert">
          {form.github.error}
        </p>
      </Show>
      <Show when={form.github.url}>
        {(url) => (
          <p data-slot="result" role="status">
            <a href={url()} target="_blank" rel="noopener noreferrer">
              {props.ctx.t("vxs.automations.github.open")}
            </a>
            . {props.ctx.t("vxs.automations.github.merge")}
          </p>
        )}
      </Show>

      <div id="vxs-auto-refused" role="status">
        <Show when={!form.github.enabled && props.refused}>
          {(refused) => (
            <p data-vxs-auto="notice" data-refused="">
              {props.ctx.t(`vxs.automations.zdr.${refused()}`)}
            </p>
          )}
        </Show>
      </div>

      <div id="vxs-auto-model" role="status">
        <Show when={form.modelNote()}>{(note) => <p data-vxs-auto="notice">{note().words}</p>}</Show>
      </div>

      <div data-slot="foot">
        <span id="vxs-auto-summary" data-slot="summary" aria-live="polite">
          {summary()}
        </span>
        <VxsButton kind="ghost" onClick={() => props.onCancel()}>
          {props.ctx.t("vxs.automations.form.cancel")}
        </VxsButton>
        {/* Not `disabled`: its tooltip says what is missing, and a disabled button can be neither hovered nor reached. */}
        <VxsButton
          type="submit"
          kind="primary"
          data-vxs-auto="create"
          aria-disabled={blocked() ? true : undefined}
          aria-describedby={blocked() ? undefined : "vxs-auto-refused vxs-auto-model vxs-auto-summary"}
          title={
            blocked() ??
            props.ctx.t(form.github.enabled ? "vxs.automations.github.about" : "vxs.automations.form.createTip")
          }
        >
          {createWords()}
        </VxsButton>
      </div>
    </form>
  )
}

function TypedField(props: {
  id: string
  label: string
  width: number
  hint: string
  value: string
  invalid: boolean
  onInput: (text: string) => void
}) {
  return (
    <div>
      <label data-slot="label" for={props.id}>
        {props.label}
      </label>
      <VxsTextField
        id={props.id}
        aria-label={props.label}
        aria-describedby="vxs-auto-summary"
        style={{ width: `${props.width}px` }}
        autocomplete="off"
        placeholder={props.hint}
        value={props.value}
        invalid={props.invalid}
        onInput={(event) => props.onInput(event.currentTarget.value)}
      />
    </div>
  )
}

function Checkbox(props: { checked: boolean; disabled?: boolean; onChange: (checked: boolean) => void }): JSX.Element {
  return (
    <span data-slot="check">
      <input
        type="checkbox"
        data-component="vxs-auto-check"
        checked={props.checked}
        disabled={props.disabled}
        onChange={(event) => props.onChange(event.currentTarget.checked)}
      />
      <Show when={props.checked}>
        <TickGlyph />
      </Show>
    </span>
  )
}

/** A repository, and once it is ticked, the session each run continues. */
function RepositoryRow(props: {
  ctx: FrameContext
  repository: AutomationRepository
  sessions: AutomationSession[]
  loading: boolean
  chosen?: { directory: string; sessionId: string }
  onToggle: () => void
  onSession: (id: string) => void
}) {
  const words = (title: string) => props.ctx.t("vxs.automations.form.continue", { title })
  const choice = () => {
    const id = props.chosen?.sessionId
    const session = id ? props.sessions.find((item) => item.id === id) : undefined
    return session
      ? words(shownTitle(session.title, props.ctx.t("vxs.frame.newSession")))
      : props.ctx.t("vxs.automations.form.newSession")
  }
  const count = () =>
    props.sessions.length === 1
      ? props.ctx.t("vxs.automations.form.session")
      : props.ctx.t("vxs.automations.form.sessions", { count: props.sessions.length })

  return (
    <div data-slot="repository">
      <label>
        <Checkbox checked={Boolean(props.chosen)} onChange={() => props.onToggle()} />
        <span data-slot="name">{props.repository.name}</span>
        <Show when={props.sessions.length || !props.loading}>
          <span data-slot="count">{count()}</span>
        </Show>
      </label>
      <Show when={props.chosen}>
        <VxsMenu gutter={4} placement="bottom-end">
          <VxsMenuTrigger
            data-component="vxs-auto-session"
            aria-label={props.ctx.t("vxs.automations.form.eachRunNow", {
              name: props.repository.name,
              choice: choice(),
            })}
            title={choice()}
          >
            <span data-slot="value">{choice()}</span>
            <ChevronGlyph />
          </VxsMenuTrigger>
          <VxsMenuContent
            data-vxs-auto="menu"
            data-values=""
            width={320}
            label={props.ctx.t("vxs.automations.form.eachRun", { name: props.repository.name })}
          >
            <VxsMenuGroup>
              <VxsMenuHeading>
                {props.ctx.t("vxs.automations.form.eachRun", { name: props.repository.name })}
              </VxsMenuHeading>
              <VxsMenuRadioGroup
                value={props.chosen?.sessionId || NEW_SESSION}
                onChange={(id) => props.onSession(id === NEW_SESSION ? "" : id)}
              >
                <VxsMenuRadioItem mark="fine" value={NEW_SESSION}>
                  {props.ctx.t("vxs.automations.form.newSession")}
                </VxsMenuRadioItem>
                <Show when={props.sessions.length}>
                  <VxsMenuSeparator />
                </Show>
                <Keyed each={props.sessions} by={(session) => session.id}>
                  {(session) => (
                    <VxsMenuRadioItem mark="fine" value={session().id}>
                      {words(session().title)}
                    </VxsMenuRadioItem>
                  )}
                </Keyed>
              </VxsMenuRadioGroup>
            </VxsMenuGroup>
          </VxsMenuContent>
        </VxsMenu>
      </Show>
    </div>
  )
}
