import { createSignal, For, Show } from "solid-js"
import { createStore } from "solid-js/store"
import type { Task } from "@vectordevai/schema/task"
import { VxsButton } from "@vectordevai/ui/signature/recipes/button"
import { useLanguage } from "@/context/language"
import { signatureSample } from "@/signature/data/sample"
import type { BackgroundTasks } from "@/features/background-tasks/background-tasks"
import type { TaskAgent, TaskStatus } from "@/features/background-tasks/subagent-model"
import { Dot, Marks, StatusGlyph } from "./glyphs"
import { duration, kindOf, size } from "./model"

const SHELL: Record<string, { status: TaskStatus; word: "running" | "completed" | "failed" | "stopped" | "interrupted" }> = {
  running: { status: "running", word: "running" },
  completed: { status: "done", word: "completed" },
  failed: { status: "failed", word: "failed" },
  stopped: { status: "stopped", word: "stopped" },
  interrupted: { status: "stopped", word: "interrupted" },
}

/** The conversation's background commands: Stop while one runs, and its output for the owner. */
export function Commands(props: { tasks: BackgroundTasks }) {
  const language = useLanguage()
  const t = language.t
  const [stopping, setStopping] = createStore<Record<string, boolean>>({})
  const stop = async (shell: Task.Shell) => {
    if (stopping[shell.id]) return
    setStopping(shell.id, true)
    await props.tasks.stopShell(shell).finally(() => setStopping(shell.id, false))
  }
  const meta = (shell: Task.Shell) => {
    const known = SHELL[shell.status]
    return [
      known ? t(`backgroundTasks.shells.status.${known.word}`) : shell.status,
      ...(shell.exitCode === undefined ? [] : [t("backgroundTasks.shells.exit", { code: shell.exitCode })]),
      t("backgroundTasks.shells.output", { size: size(shell.outputBytes) }),
    ].join(" · ")
  }
  return (
    <section aria-labelledby="vector-bg-tasks-shells-label">
      <div class="vxs-tasks-section-head">
        <h3 id="vector-bg-tasks-shells-label">{t("backgroundTasks.shells")}</h3>
      </div>
      <ul class="vxs-tasks-cards">
        <For each={props.tasks.shells()}>
          {(shell) => (
            <li class="vxs-tasks-command" data-status={shell.status}>
              <div>
                <StatusGlyph status={SHELL[shell.status]?.status ?? "stopped"} />
                <code title={shell.command}>{shell.title || shell.command}</code>
              </div>
              <div>
                <span title={duration(Math.max(0, (shell.completedAt ?? props.tasks.now()) - shell.startedAt))}>
                  {meta(shell)}
                </span>
                <Show when={shell.status === "running"}>
                  <VxsButton
                    kind="ghost"
                    size={22}
                    aria-label={t("vxs.tasks.stopTask", { title: shell.title || shell.command })}
                    disabled={stopping[shell.id]}
                    onClick={() => stop(shell)}
                  >
                    {stopping[shell.id] ? t("backgroundTasks.shells.stopping") : t("backgroundTasks.shells.stop")}
                  </VxsButton>
                </Show>
                {/* Only the desktop app can open a folder; the board's sample shows the button in a dev browser too. */}
                <Show when={props.tasks.canOpenOutput(shell) || (!!shell.outputPath && !!signatureSample().tasks)}>
                  <VxsButton
                    kind="ghost"
                    size={22}
                    title={shell.outputPath}
                    onClick={() => props.tasks.openOutput(shell)}
                  >
                    {t("backgroundTasks.shells.open")}
                  </VxsButton>
                </Show>
              </div>
            </li>
          )}
        </For>
      </ul>
    </section>
  )
}

/** Helpers a restart interrupted. Nothing resumes on its own: Resume continues one, Resume all every one offered. */
export function Interrupted(props: { tasks: BackgroundTasks }) {
  const language = useLanguage()
  const t = language.t
  const [busy, setBusy] = createSignal<string>()
  const resumable = () =>
    props.tasks.capabilities().taskResume
      ? props.tasks.interrupted().filter((agent) => agent.task?.controls.resume === true)
      : []
  const run = async (key: string, agents: readonly TaskAgent[]) => {
    if (busy() || !agents.length) return
    setBusy(key)
    await props.tasks.resume(agents).finally(() => setBusy(undefined))
  }
  // The board's label is the count alone; how many run at once is in its tooltip.
  const atOnce = () => {
    const max = props.tasks.limits()?.maxRunning
    return max === undefined
      ? undefined
      : t("backgroundTasks.interrupted.resumeAllAtOnce", { count: resumable().length, max })
  }
  return (
    <section aria-labelledby="vector-bg-tasks-interrupted-label">
      <div class="vxs-tasks-section-head">
        <h3 id="vector-bg-tasks-interrupted-label">{t("backgroundTasks.interrupted.title")}</h3>
        <Show when={resumable().length > 0}>
          <VxsButton
            kind="ghost"
            size={24}
            data-action="resume-all"
            title={atOnce()}
            disabled={busy() !== undefined}
            aria-busy={busy() === "all"}
            onClick={() => run("all", resumable())}
          >
            {busy() === "all"
              ? t("backgroundTasks.interrupted.resuming")
              : t("backgroundTasks.interrupted.resumeAll", { count: resumable().length })}
          </VxsButton>
        </Show>
      </div>
      <Show when={!props.tasks.capabilities().taskResume}>
        <p class="vxs-tasks-idle">{t("backgroundTasks.interrupted.update")}</p>
      </Show>
      <ul class="vxs-tasks-cards">
        <For each={props.tasks.interrupted()}>
          {(agent) => {
            const key = () => agent.task?.id ?? agent.sessionID ?? agent.key
            return (
              <li class="vxs-tasks-card" data-interrupted="">
                <h4 title={agent.title}>
                  <button
                    type="button"
                    data-component="vxs-tasks-button"
                    class="vxs-tasks-card-toggle"
                    disabled={!props.tasks.canOpenAgent(agent)}
                    onClick={() => props.tasks.openAgent(agent)}
                  >
                    {agent.title}
                  </button>
                </h4>
                <p class="vxs-tasks-meta">
                  <span data-part="kind">{kindOf({ kindLabel: "", agents: [agent] })}</span>
                  <Dot />
                  <span data-part="small">{t("vxs.tasks.interruptedLine")}</span>
                </p>
                <div class="vxs-tasks-interrupted-row">
                  <Marks agents={[agent]} />
                  <Show when={resumable().includes(agent)}>
                    <VxsButton
                      kind="secondary"
                      size={24}
                      disabled={busy() !== undefined}
                      aria-busy={busy() === key()}
                      onClick={() => run(key(), [agent])}
                    >
                      {busy() === key()
                        ? t("backgroundTasks.interrupted.resuming")
                        : t("backgroundTasks.interrupted.resume")}
                    </VxsButton>
                  </Show>
                </div>
              </li>
            )
          }}
        </For>
      </ul>
    </section>
  )
}
