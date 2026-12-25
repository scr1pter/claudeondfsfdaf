import { createEffect, createMemo, createSignal, For, onCleanup, Show } from "solid-js"
import { Portal } from "solid-js/web"
import { ACTIONS_COPY } from "@/features/github-agents/agents-model"
import type { AutomationRepository, AutomationSession } from "./automations-api"
import {
  automationTargetResults,
  describeAutomationNextRun,
  describeAutomationTargets,
  describeMissedRuns,
  describeRecurrence,
  sortAutomations,
  SUGGESTIONS,
  WEEKDAY_NAMES,
  type AutomationInput,
  type AutomationRecord,
  type Recurrence,
  type Suggestion,
} from "./schedule-model"
import { useAutomationForm } from "./use-automation-form"

const REPEATS = [
  { kind: "once", label: "Once" },
  { kind: "daily", label: "Every day" },
  { kind: "weekdays", label: "Weekdays" },
  { kind: "weekly", label: "Weekly" },
] as const

const FIELD =
  "w-full rounded-[10px] border border-[color:var(--vx-line)] bg-white/[0.045] px-3 py-2 text-[13.5px] text-white outline-none placeholder:text-white/35 focus:border-[color:var(--vx-purple)]"
const LABEL = "block text-[11px] font-semibold uppercase tracking-[0.09em] text-white/40"

export function Automations(props: {
  open: boolean
  supported: boolean
  repositories: AutomationRepository[]
  sessions: AutomationSession[]
  records: AutomationRecord[]
  loadError?: string
  // Preselected in the form, so opening this from a focused repository does not
  // make the user find it again.
  focusedRepository?: string
  modelIn?: Parameters<typeof useAutomationForm>[0]["modelIn"]
  heldIn?: Parameters<typeof useAutomationForm>[0]["heldIn"]
  onClose: () => void
  onCreate: (input: AutomationInput) => Promise<boolean>
  onTogglePause: (id: string, paused: boolean) => void
  onDelete: (id: string) => void
}) {
  const [composing, setComposing] = createSignal(false)
  const [seed, setSeed] = createSignal<Suggestion | undefined>(undefined)
  // Bumped on every compose(). The form reads the seed once, to fill its
  // fields, so without a fresh key a suggestion picked while the form is
  // already open would leave the previous one sitting in the fields — a live
  // button that does nothing.
  const [composeKey, setComposeKey] = createSignal(0)
  // Ticked while the panel is open: a countdown frozen at the moment the panel
  // first mounted would quietly lie about when the next run lands.
  const [now, setNow] = createSignal(new Date())
  createEffect(() => {
    if (!props.open) return
    setNow(new Date())
    const timer = setInterval(() => setNow(new Date()), 30_000)
    onCleanup(() => clearInterval(timer))
  })

  const visible = createMemo(() => sortAutomations(props.records))
  const repositoryName = (directory: string) =>
    props.repositories.find((repository) => repository.directory === directory)?.name ??
    props.sessions.find((session) => session.directory === directory)?.repository ??
    directory.replaceAll("\\", "/").split("/").filter(Boolean).at(-1) ??
    directory

  const compose = (suggestion?: Suggestion) => {
    setSeed(suggestion)
    setComposeKey((key) => key + 1)
    setComposing(true)
  }

  return (
    <Show when={props.open}>
      {/* Portalled: home renders inside the rounded, clipped workspace card, and
          a fixed overlay left in that subtree would be trapped by it. */}
      <Portal>
        <div
          data-vector-automations
          role="dialog"
          aria-modal="true"
          aria-label="Automations"
          class="fixed inset-0 z-[90] overflow-y-auto bg-[color:var(--vx-canvas)]"
        >
          <header class="sticky top-0 z-10 flex h-14 items-center gap-3 border-b border-[color:var(--vx-line)] bg-[color:var(--vx-canvas)]/95 px-6 backdrop-blur">
            <span class="text-[13.5px] font-semibold text-white">Automations</span>
            <span class="text-[12.5px] text-white/40">
              {props.records.length === 1 ? "1 scheduled" : `${props.records.length} scheduled`}
            </span>
            <div class="flex-1" />
            <button
              type="button"
              aria-label="Close automations"
              class="grid size-8 place-items-center rounded-[8px] text-white/45 transition hover:bg-white/[0.06] hover:text-white"
              onClick={props.onClose}
            >
              <svg viewBox="0 0 16 16" class="size-4" aria-hidden="true">
                <path
                  d="m4 4 8 8m0-8-8 8"
                  fill="none"
                  stroke="currentColor"
                  stroke-width="1.3"
                  stroke-linecap="round"
                />
              </svg>
            </button>
          </header>

          <div class="mx-auto w-full max-w-[840px] px-6 pb-24 pt-10">
            <h1 class="text-[32px] font-semibold leading-[1.15] tracking-[-0.02em] text-white">
              Work Vector repeats without you
            </h1>
            <p class="mt-3 max-w-[640px] text-[15px] leading-[1.6] text-white/60">
              An automation is one task Vector runs again and again on a schedule. Write the task, pick the repositories
              it runs in — and in each one whether it starts a new session or continues one you already have — then
              choose how often it repeats.
            </p>

            <Show when={props.loadError}>
              <p
                class="mt-4 rounded-[8px] border border-rose-400/35 bg-rose-400/[0.07] px-3 py-2 text-[12.5px] text-rose-100"
                role="alert"
              >
                {props.loadError}
              </p>
            </Show>

            <ul class="mt-8 grid gap-2.5 sm:grid-cols-3">
              <For
                each={[
                  {
                    title: "Across repositories",
                    body: "One task, one schedule, every repository you select. Each run reports back separately.",
                  },
                  {
                    title: "New or existing sessions",
                    body: "Keep adding to a thread you already started, or open a fresh session for every run.",
                  },
                  {
                    title: "While you are away",
                    body: "Vector stays in the tray after you close the window, so runs fire without you here.",
                  },
                ]}
              >
                {(point) => (
                  <li class="rounded-[10px] border border-[color:var(--vx-line)] bg-white/[0.022] px-3.5 py-3">
                    <span class="block text-[12.5px] font-medium text-white">{point.title}</span>
                    <span class="mt-1.5 block text-[12.5px] leading-[1.55] text-white/50">{point.body}</span>
                  </li>
                )}
              </For>
            </ul>

            <p class="mt-3 text-[12.5px] leading-[1.55] text-white/40">
              Runs that fall due while Vector is fully closed are not replayed one by one — the next start catches up
              with a single run and says how many it skipped.
            </p>

            <Show
              when={props.supported}
              fallback={
                <p class="mt-10 rounded-[10px] border border-[color:var(--vx-line)] bg-white/[0.022] px-4 py-3.5 text-[13px] leading-[1.6] text-white/60">
                  Automations run from the Vector desktop app, which keeps a scheduler alive in the tray. This surface
                  activates once Vector connects to this workspace.
                </p>
              }
            >
              <Show when={!composing()}>
                <div class="mt-10">
                  <button
                    type="button"
                    class="rounded-[9px] bg-[color:var(--vx-purple)] px-4 py-2 text-[13px] font-medium text-white transition hover:brightness-110"
                    onClick={() => compose(undefined)}
                  >
                    New automation
                  </button>
                </div>
              </Show>

              <Show when={composing()}>
                {/* Keyed on the compose nonce so picking a second suggestion
                    rebuilds the form against the new seed instead of leaving
                    the first one's text in the fields. */}
                <Show when={composeKey()} keyed>
                  <AutomationForm
                    seed={seed()}
                    repositories={props.repositories}
                    sessions={props.sessions}
                    focusedRepository={props.focusedRepository}
                    modelIn={props.modelIn}
                    heldIn={props.heldIn}
                    onCancel={() => setComposing(false)}
                    onCreate={async (input) => {
                      const created = await props.onCreate(input)
                      if (created) setComposing(false)
                      return created
                    }}
                  />
                </Show>
              </Show>

              <div class="mt-10">
                <h2 class="text-[11px] font-semibold uppercase tracking-[0.09em] text-white/40">Your automations</h2>
                <Show
                  when={visible().length}
                  fallback={
                    <p class="mt-3 rounded-[10px] border border-dashed border-[color:var(--vx-line)] px-4 py-6 text-center text-[13px] text-white/40">
                      Nothing scheduled yet. Create one above, or start from a suggestion below.
                    </p>
                  }
                >
                  <div class="mt-3 flex flex-col gap-2">
                    <For each={visible()}>
                      {(record) => (
                        <AutomationRow
                          record={record}
                          now={now()}
                          repositoryName={repositoryName}
                          onTogglePause={props.onTogglePause}
                          onDelete={props.onDelete}
                        />
                      )}
                    </For>
                  </div>
                </Show>
              </div>

              <div class="mt-10 border-t border-[color:var(--vx-line)] pt-8">
                <h2 class="mb-3 text-[11px] font-semibold uppercase tracking-[0.09em] text-white/40">
                  Start from a suggestion
                </h2>
                <For each={SUGGESTIONS}>
                  {(suggestion) => (
                    <button
                      type="button"
                      class="flex w-full items-start gap-3 rounded-[9px] border border-transparent px-3 py-3 text-left transition hover:border-[color:var(--vx-line)] hover:bg-white/[0.03]"
                      onClick={() => compose(suggestion)}
                    >
                      <span class="mt-0.5 grid size-4 shrink-0 place-items-center text-[color:var(--vx-purple-bright)]">
                        <svg viewBox="0 0 16 16" class="size-4" aria-hidden="true">
                          <path
                            d="M8 3.4v4.7l3 1.8"
                            fill="none"
                            stroke="currentColor"
                            stroke-width="1.15"
                            stroke-linecap="round"
                            stroke-linejoin="round"
                          />
                          <circle cx="8" cy="8" r="5.7" fill="none" stroke="currentColor" stroke-width="1.15" />
                        </svg>
                      </span>
                      <span class="min-w-0 flex-1">
                        <span class="flex flex-wrap items-baseline gap-2">
                          <span class="text-[13px] font-medium text-white">{suggestion.title}</span>
                          <span class="text-[12.5px] text-white/40">{suggestion.schedule}</span>
                        </span>
                        <span class="mt-1 block text-[12.5px] leading-[1.55] text-white/50">
                          {suggestion.description}
                        </span>
                      </span>
                    </button>
                  )}
                </For>
              </div>
            </Show>
          </div>
        </div>
      </Portal>
    </Show>
  )
}

function AutomationRow(props: {
  record: AutomationRecord
  now: Date
  repositoryName: (directory: string) => string
  onTogglePause: (id: string, paused: boolean) => void
  onDelete: (id: string) => void
}) {
  const targets = createMemo(() => automationTargetResults(props.record))
  const caughtUp = createMemo(() => describeMissedRuns(props.record.missedRuns))

  return (
    <div class="group rounded-[10px] border border-[color:var(--vx-line)] bg-white/[0.018] px-3 py-3 transition hover:bg-white/[0.03]">
      <div class="flex items-start gap-3">
        <div class="min-w-0 flex-1">
          <div class="flex flex-wrap items-baseline gap-2">
            <span class="text-[14.5px] font-medium text-white">{props.record.title ?? "Automation"}</span>
            <Show when={props.record.paused}>
              <span class="rounded-full bg-white/[0.07] px-1.5 py-px text-[9.5px] uppercase tracking-wide text-white/45">
                paused
              </span>
            </Show>
          </div>
          <div class="mt-1 flex flex-wrap items-center gap-x-2 text-[13px] text-white/40">
            <span>{props.record.recurrence ? describeRecurrence(props.record.recurrence) : "Runs once"}</span>
            <span aria-hidden="true">·</span>
            <span>{describeAutomationNextRun(props.record, props.now)}</span>
            <span aria-hidden="true">·</span>
            <span>
              {describeAutomationTargets(
                targets().map((entry) => entry.target),
                props.repositoryName,
              )}
            </span>
          </div>
        </div>
        <div class="flex shrink-0 gap-1 opacity-0 transition group-hover:opacity-100 focus-within:opacity-100">
          <button
            type="button"
            class="rounded-[6px] px-2 py-1 text-[12px] text-white/55 transition hover:text-white"
            onClick={() => props.onTogglePause(props.record.id, !props.record.paused)}
          >
            {props.record.paused ? "Resume" : "Pause"}
          </button>
          <button
            type="button"
            class="rounded-[6px] px-2 py-1 text-[12px] text-white/45 transition hover:text-rose-300"
            onClick={() => props.onDelete(props.record.id)}
          >
            Delete
          </button>
        </div>
      </div>

      <p class="mt-2 line-clamp-2 text-[12.5px] leading-relaxed text-white/40">{props.record.prompt}</p>

      <Show when={caughtUp()}>
        {(explanation) => (
          <p class="mt-2 rounded-[8px] border border-amber-300/25 bg-amber-300/[0.06] px-2.5 py-1.5 text-[12px] leading-relaxed text-amber-100/80">
            {explanation()}
          </p>
        )}
      </Show>

      <ul class="mt-2 flex flex-col gap-1">
        <For each={targets()}>
          {(entry) => (
            <li class="flex flex-wrap items-baseline gap-x-2 text-[12px] text-white/40">
              <span class="text-white/60">{props.repositoryName(entry.target.directory)}</span>
              <span>{entry.target.sessionId ? "existing session" : "new session each run"}</span>
              <span aria-hidden="true">·</span>
              <span
                classList={{
                  "text-emerald-200/80": entry.result?.status === "completed",
                  "text-rose-200/80": entry.result?.status === "failed",
                  "text-[color:var(--vx-purple-bright)]": entry.result?.status === "running",
                }}
              >
                {entry.result?.status === "failed"
                  ? (entry.result.error ?? "Failed")
                  : (entry.result?.status ?? "not run yet")}
              </span>
              <Show when={entry.result?.completedAt}>
                {(completedAt) => <span>{new Date(completedAt()).toLocaleString()}</span>}
              </Show>
            </li>
          )}
        </For>
      </ul>
    </div>
  )
}

function AutomationForm(props: {
  seed?: Suggestion
  repositories: AutomationRepository[]
  sessions: AutomationSession[]
  focusedRepository?: string
  modelIn?: Parameters<typeof useAutomationForm>[0]["modelIn"]
  heldIn?: Parameters<typeof useAutomationForm>[0]["heldIn"]
  onCancel: () => void
  onCreate: (input: AutomationInput) => Promise<boolean>
}) {
  const form = useAutomationForm(props)

  return (
    <form class="mt-10 rounded-[12px] border border-[color:var(--vx-line)] bg-white/[0.025] p-5" onSubmit={form.submit}>
      <label class={LABEL} for="automation-prompt">
        What should Vector do, every time?
      </label>
      <textarea
        id="automation-prompt"
        rows={3}
        value={form.prompt()}
        placeholder="Summarise what changed since yesterday and open issues for anything broken"
        class={`mt-2 resize-y ${FIELD}`}
        onInput={(event) => form.setPrompt(event.currentTarget.value)}
      />

      <label class={`mt-5 ${LABEL}`} for="automation-title">
        Name <span class="normal-case text-white/30">(optional)</span>
      </label>
      <input
        id="automation-title"
        value={form.title()}
        placeholder="Morning repo brief"
        class={`mt-2 ${FIELD}`}
        onInput={(event) => form.setTitle(event.currentTarget.value)}
      />

      <div class="mt-5">
        <span class={LABEL}>Where it runs</span>
        <Show
          when={props.repositories.length}
          fallback={
            <p class="mt-1.5 text-[12.5px] text-white/40">
              Open a repository on this device first — an automation needs somewhere to run.
            </p>
          }
        >
          <div class="mt-1.5 flex flex-col gap-1">
            <For each={props.repositories}>
              {(repository) => {
                const sessions = createMemo(() =>
                  props.sessions.filter((session) => session.repository === repository.directory),
                )
                const chosen = () => form.selection()[repository.directory]
                return (
                  <div class="rounded-[10px] border border-[color:var(--vx-line)] bg-white/[0.02] px-3 py-2">
                    <label class="flex items-center gap-2.5 text-[13.5px] text-white">
                      <input
                        type="checkbox"
                        checked={Boolean(chosen())}
                        class="size-3.5 accent-[color:var(--vx-purple)]"
                        onChange={() => form.toggle(repository.directory)}
                      />
                      <span class="min-w-0 flex-1 truncate">{repository.name}</span>
                      <span class="shrink-0 text-[11.5px] text-white/30">
                        {sessions().length === 1 ? "1 session" : `${sessions().length} sessions`}
                      </span>
                    </label>
                    <Show when={chosen()}>
                      <select
                        aria-label={`Session for ${repository.name}`}
                        value={chosen()?.sessionId ?? ""}
                        class={`mt-2 ${FIELD}`}
                        onChange={(event) => form.pickSession(repository.directory, event.currentTarget.value)}
                      >
                        <option value="">Start a new session each run</option>
                        <For each={sessions()}>
                          {(session) => <option value={session.id}>Continue: {session.title}</option>}
                        </For>
                      </select>
                    </Show>
                  </div>
                )
              }}
            </For>
          </div>
        </Show>
      </div>

      <div class="mt-5 flex flex-wrap gap-3">
        <div class="min-w-[150px] flex-1">
          <label class={LABEL} for="automation-repeat">
            Repeat
          </label>
          <select
            id="automation-repeat"
            value={form.kind()}
            class={`mt-2 ${FIELD}`}
            onChange={(event) => form.setKind(event.currentTarget.value as Recurrence["kind"])}
          >
            <For each={REPEATS}>{(item) => <option value={item.kind}>{item.label}</option>}</For>
          </select>
        </div>

        <Show when={form.kind() === "weekly"}>
          <div class="min-w-[150px] flex-1">
            <label class={LABEL} for="automation-weekday">
              Day
            </label>
            <select
              id="automation-weekday"
              value={String(form.weekday())}
              class={`mt-2 ${FIELD}`}
              onChange={(event) => form.setWeekday(Number(event.currentTarget.value))}
            >
              <For each={WEEKDAY_NAMES}>{(name, index) => <option value={String(index())}>{name}</option>}</For>
            </select>
          </div>
        </Show>

        <div class="min-w-[170px] flex-1">
          <label class={LABEL} for="automation-when">
            {form.kind() === "once" ? "When" : "Time"}
          </label>
          <Show
            when={form.kind() === "once"}
            fallback={
              <input
                id="automation-when"
                type="time"
                value={form.time()}
                class={`mt-2 ${FIELD}`}
                onInput={(event) => form.setTime(event.currentTarget.value)}
              />
            }
          >
            <input
              id="automation-when"
              type="datetime-local"
              value={form.at()}
              class={`mt-2 ${FIELD}`}
              onInput={(event) => form.setAt(event.currentTarget.value)}
            />
          </Show>
        </div>
      </div>

      <Show when={form.githubAvailable()}>
        <div class="mt-5 space-y-2 text-[12.5px] text-white/65">
          <label class="flex items-start gap-2">
            <input
              type="checkbox"
              checked={form.github.enabled}
              disabled={form.submitting()}
              onChange={(event) =>
                form.setGithub({ enabled: event.currentTarget.checked, error: undefined, url: undefined })
              }
            />
            <span>
              Run in GitHub Actions when this computer is off<span class="block text-white/40">{ACTIONS_COPY}</span>
            </span>
          </label>
          <Show when={form.github.enabled}>
            <p>
              This opens a workflow update pull request. Merge it to enable the schedule; no local automation is
              created.
            </p>
            <Show when={form.cron()}>
              {(schedule) => (
                <p>
                  <code>{schedule().cron}</code> (UTC). {schedule().note}
                </p>
              )}
            </Show>
            <p>
              GitHub schedules are best effort. In public repositories, GitHub disables schedules after 60 days without
              activity.
            </p>
            <Show when={form.publicRepository()}>
              <p>This repository is public: its Actions logs are public.</p>
            </Show>
          </Show>
        </div>
      </Show>
      <Show when={form.github.error}>
        <p class="mt-3 text-rose-200" role="alert">
          {form.github.error}
        </p>
      </Show>
      <Show when={form.github.url}>
        <p class="mt-3 text-emerald-200" role="status">
          <a class="underline" href={form.github.url} target="_blank" rel="noopener noreferrer">
            Open schedule update pull request
          </a>
          . Merge it on the default branch to apply the schedule.
        </p>
      </Show>
      <Show when={form.modelNote()}>
        {(note) => (
          <p class="mt-4 text-[12.5px] text-white/65" role="status">
            {note().words}
          </p>
        )}
      </Show>
      <div class="mt-4 flex items-center justify-between gap-3">
        <span class="text-[12.5px] text-white/40">{form.summary()}</span>
        <div class="flex shrink-0 gap-2">
          <button
            type="button"
            class="rounded-full px-3.5 py-1.5 text-[13px] text-white/55 transition hover:text-white"
            onClick={props.onCancel}
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={
              !form.built().ok ||
              form.submitting() ||
              form.modelNote()?.stops ||
              (form.github.enabled && (!form.cron() || !form.githubAvailable() || !!form.github.url))
            }
            class="rounded-full bg-white/[0.12] px-4 py-1.5 text-[13px] font-medium text-white transition enabled:hover:bg-white/[0.18] disabled:cursor-not-allowed disabled:opacity-40"
          >
            {form.submitting()
              ? "Creating…"
              : form.github.enabled
                ? "Open schedule update pull request"
                : "Create automation"}
          </button>
        </div>
      </div>
    </form>
  )
}
