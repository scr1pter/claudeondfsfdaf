// An installed agent's conversation in the look of a chat (AgentDashboard view=agent). It shows what today's
// transcript shows (features/agents/external-agent-transcript.tsx), then the agent's edits as an edited-files card and
// the checks Vector ran on them as Shell rows.
import { Markdown } from "@vectordevai/session-ui/markdown"
import { VxsIcon } from "@vectordevai/ui/signature/icon"
import { VxsButton } from "@vectordevai/ui/signature/recipes/button"
import { createEffect, createMemo, createSignal, For, onCleanup, Show, type JSX } from "solid-js"
import { useLanguage } from "@/context/language"
import { useSDK } from "@/context/sdk"
import {
  elapsedLabel,
  externalAgentMessages,
  externalAgentProgress,
  restartedConversation,
  type ExternalAgentTurn,
} from "@/features/agents/external-agent-transcript-model"
import { showToast } from "@/utils/toast"
import { LiveOrbit } from "../../../header/live-popover"
import type { AgentRecord, InstalledAgentHost } from "./host"
import { checkTime, editedFiles, rewindPatch } from "./model"
import { CopyButton, RowArrow } from "./parts"

type Check = NonNullable<AgentRecord["validationReport"]>["checks"][number]

export function AgentTranscript(props: {
  record: AgentRecord
  host: InstalledAgentHost
  name: string
  ownership: string | undefined
  /** Opens Changes, at a file when one is given. */
  onReview: (path?: string) => void
}) {
  const language = useLanguage()
  const running = () => props.host.running(props.record)
  // A record from before conversations were kept has a prompt and a summary only.
  const turns = createMemo((): ExternalAgentTurn[] => {
    if (props.record.turns?.length) return props.record.turns
    if (!props.record.finalSummary) return []
    const turn = { state: "done" as const }
    return [
      {
        ...turn,
        id: `${props.record.id}:prompt`,
        role: "user",
        text: props.record.taskPrompt,
        at: props.record.createdAt,
      },
      {
        ...turn,
        id: `${props.record.id}:reply`,
        role: "agent",
        text: props.record.finalSummary,
        at: props.record.lastActivityAt,
      },
    ]
  })
  const checks = () => props.record.validationReport?.checks ?? []
  // What Try a fix would send: the check that failed after the last change, while nothing runs.
  const failed = createMemo(() => {
    const report = props.record.validationReport
    if (props.record.mergeState !== "none" || running() || !report?.hadChecks || report.passed) return undefined
    return report.checks.find((check) => check.status === "failed")
  })

  return (
    <div data-vxs-agent="column">
      <Show when={!failed() && props.record.error}>{(text) => <Alert>{text()}</Alert>}</Show>
      <Show
        when={turns().length}
        fallback={
          <div data-slot="empty">
            <strong>
              {language.t(running() ? "vxs.agentSession.starting" : "vxs.agentSession.empty", { name: props.name })}
            </strong>
            <p>{language.t("vxs.agentSession.empty.detail")}</p>
          </div>
        }
      >
        <div
          data-slot="log"
          data-vector-agent-conversation
          role="log"
          aria-label={language.t("vxs.agentSession.conversation.log", { name: props.name })}
          aria-description={props.ownership}
        >
          <Turns turns={turns()} name={props.name} />
        </div>
      </Show>
      <Show when={props.record.changedFilesCount > 0 && !running()}>
        <EditedCard record={props.record} host={props.host} name={props.name} onReview={props.onReview} />
      </Show>
      <Show when={!running()}>
        <For each={checks()}>{(check) => <CheckRow check={check} />}</For>
      </Show>
      <Show when={failed()}>
        {(check) => (
          <section
            data-vxs-agent="failed-check"
            data-agent-check-failed
            aria-label={language.t("vxs.agentSession.check.region")}
          >
            <div data-slot="head">
              <strong>{language.t("vxs.agentSession.check.title", { label: check().label })}</strong>
              <code>{commandLine(check())}</code>
            </div>
            <pre>{check().output.slice(-1_600)}</pre>
            <div data-slot="foot">
              <p>{language.t("vxs.agentSession.check.detail", { name: props.name })}</p>
              <VxsButton
                kind="secondary"
                size={24}
                data-action="external-agent-try-fix"
                disabled={props.host.sending()}
                onClick={() => props.host.tryFix(props.record.id)}
              >
                {language.t("vxs.agentSession.check.fix")}
              </VxsButton>
            </div>
          </section>
        )}
      </Show>
    </div>
  )
}

function Alert(props: { children: JSX.Element }) {
  return (
    <p data-slot="alert" role="alert">
      {props.children}
    </p>
  )
}

function Turns(props: { turns: ExternalAgentTurn[]; name: string }) {
  const language = useLanguage()
  // One clock for the whole conversation, which ticks only while a turn runs.
  const [now, setNow] = createSignal(Date.now())
  const running = createMemo(() => props.turns.some((turn) => turn.state === "running"))
  createEffect(() => {
    if (!running()) return
    setNow(Date.now())
    const timer = setInterval(() => setNow(Date.now()), 1_000)
    onCleanup(() => clearInterval(timer))
  })
  return (
    // Polling replaces records, not conversations: rows are keyed by turn id, so a selection and an open row survive.
    <For each={props.turns.map((turn) => turn.id)}>
      {(id, index) => {
        const turn = createMemo<ExternalAgentTurn>((last) => props.turns.find((item) => item.id === id) ?? last!)
        const messages = createMemo(() => externalAgentMessages(turn()))
        const tools = createMemo(() => turn().activity?.filter((item) => item.kind === "tool") ?? [])
        const working = () => turn().state === "running"
        return (
          <article data-agent-turn={turn().role} data-turn-id={id}>
            <Show
              when={turn().role === "agent"}
              fallback={
                <>
                  <div data-slot="bubble">{turn().text}</div>
                  <div data-slot="meta">
                    <time datetime={turn().at} title={new Date(turn().at).toLocaleString()}>
                      {clock(turn().at)}
                    </time>
                    <CopyButton text={() => turn().text} name={language.t("vxs.agentSession.copy.message")} />
                  </div>
                </>
              }
            >
              <Show when={tools().length}>
                <details data-vxs-agent="row" data-agent-tool-activity>
                  <summary>
                    <VxsIcon name="task" size={16} />
                    <span data-slot="title">
                      {tools().length === 1
                        ? language.t("vxs.agentSession.tools.one")
                        : language.t("vxs.agentSession.tools.many", { count: tools().length })}
                    </span>
                    <span data-slot="space" />
                    <RowArrow />
                  </summary>
                  <ul data-slot="steps">
                    <For each={tools()}>
                      {(tool) => (
                        <li>
                          <span data-state={tool.state} aria-hidden="true" />
                          {tool.label}
                        </li>
                      )}
                    </For>
                  </ul>
                </details>
              </Show>
              {/* An agent may print nothing until a whole block is done, so a running turn always shows a sign of
                  life. The ticking time is hidden from screen readers, which would read it out every second. */}
              <Show when={working()}>
                <div data-slot="working" role="status">
                  <LiveOrbit size={12} spin />
                  {language.t(
                    externalAgentProgress(turn()).thinking ? "vxs.agentSession.thinking" : "vxs.agentSession.working",
                    {
                      name: props.name,
                    },
                  )}
                  <span aria-hidden="true">{elapsedLabel(turn().at, now())}</span>
                </div>
              </Show>
              <Show when={restartedConversation(props.turns, index())}>
                <p data-slot="notice">{language.t("vxs.agentSession.restarted", { name: props.name })}</p>
              </Show>
              <Show when={messages().length}>
                <div data-component="text-part">
                  <For each={messages().map((message) => message.id)}>
                    {(messageID) => (
                      <Markdown
                        cacheKey={`${id}:${messageID}`}
                        text={messages().find((message) => message.id === messageID)?.text ?? ""}
                        streaming={working()}
                      />
                    )}
                  </For>
                  <Show when={!working()}>
                    <div data-slot="meta">
                      <CopyButton
                        text={() =>
                          messages()
                            .map((message) => message.text)
                            .join("\n\n")
                        }
                        name={language.t("vxs.agentSession.copy.reply")}
                        done={language.t("vxs.agentSession.copy.replied")}
                      />
                      <span>{props.name}</span>
                      <Show when={turn().cost}>
                        <span>{turn().cost}</span>
                      </Show>
                    </div>
                  </Show>
                </div>
              </Show>
              <Show when={turn().notices?.length}>
                <ul
                  data-slot="notices"
                  data-agent-notices
                  aria-label={language.t("vxs.agentSession.notices", { name: props.name })}
                >
                  <For each={turn().notices}>{(notice) => <li>{notice}</li>}</For>
                </ul>
              </Show>
              <Show when={turn().state === "failed" || turn().state === "stopped"}>
                <p data-slot="notice" role="status">
                  {language.t(
                    turn().state === "stopped" ? "vxs.agentSession.turn.stopped" : "vxs.agentSession.turn.failed",
                  )}
                </p>
              </Show>
            </Show>
          </article>
        )
      }}
    </For>
  )
}

function clock(at: string) {
  const time = new Date(at)
  if (Number.isNaN(time.getTime())) return ""
  return time.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" }).replace(/\s?[AP]M$/i, "")
}

function EditedCard(props: {
  record: AgentRecord
  host: InstalledAgentHost
  name: string
  onReview: (path?: string) => void
}) {
  const language = useLanguage()
  const sdk = useSDK()
  const [rewinding, setRewinding] = createSignal(false)
  const files = createMemo(() => editedFiles(props.record))
  const total = (key: "added" | "removed") => files().reduce((sum, file) => sum + (file[key] ?? 0), 0)
  const title = () =>
    props.record.changedFilesCount === 1
      ? language.t("vxs.agentSession.edited.one")
      : language.t("vxs.agentSession.edited.many", { count: props.record.changedFilesCount })
  const key = () => `rewind-${props.record.id}`
  // Several agents can work in one folder, or in the repository itself. Its diff is everyone's.
  const shared = () => Boolean(props.record.teamId) || props.record.isolatedPath === props.record.sourcePath
  const blocked = () => {
    if (shared()) return language.t("vxs.agentSession.rewind.shared")
    if (props.record.isolation !== "git-worktree") return language.t("vxs.agentSession.rewind.copy")
  }

  const rewind = async () => {
    const client = sdk().client
    const shown = props.record.diff
    setRewinding(true)
    // The files as they are now. Anything that is not on the card yet has not been agreed to.
    const read = await props.host.refresh(props.record.id)
    const record = props.host.record(props.record.id)
    if (read && record && record.diff !== shown) {
      setRewinding(false)
      return void showToast({
        title: language.t("vxs.agentSession.rewind.changed"),
        description: language.t("vxs.agentSession.rewind.changed.detail"),
      })
    }
    const patch =
      read && record && !props.host.running(record)
        ? await rewindPatch(record, (path) =>
            client.file.read({ path }).then(
              (file) => (file.data?.type === "text" ? file.data.content : undefined),
              () => undefined,
            ),
          )
        : undefined
    const applied =
      !!patch &&
      (await client.vcs.apply({ patch }).then(
        (result) => result.data?.applied === true,
        () => false,
      ))
    setRewinding(false)
    if (!applied)
      return void showToast({
        variant: "error",
        title: language.t("vxs.agentSession.rewind.failed"),
        description: language.t("vxs.agentSession.rewind.failed.detail"),
      })
    showToast({
      variant: "success",
      title: language.t("vxs.agentSession.rewind.done"),
      description: language.t("vxs.agentSession.rewind.done.detail", { name: props.name }),
    })
    await props.host.refresh(props.record.id)
  }

  return (
    <section data-vxs-agent="edited" aria-label={title()}>
      <header>
        <span data-slot="title">{title()}</span>
        <Counts added={total("added")} removed={total("removed")} />
        <span data-slot="space" />
        <Show when={props.record.mergeState === "none"}>
          <VxsButton
            kind="ghost"
            size={24}
            disabled={!!blocked() || rewinding() || props.host.finish.stepping(props.record.id)}
            title={blocked() ?? language.t("vxs.agentSession.rewind.tip")}
            onClick={() => props.host.confirm(key(), () => void rewind())}
          >
            <svg
              width="12"
              height="12"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              stroke-width="2"
              stroke-linecap="round"
              stroke-linejoin="round"
              aria-hidden="true"
            >
              <path d="M4.5 9.5h9a5 5 0 0 1 0 10H9" />
              <path d="M8 6L4.5 9.5 8 13" />
            </svg>
            {language.t(props.host.armed(key()) ? "vxs.agentSession.rewind.confirm" : "vxs.agentSession.rewind")}
          </VxsButton>
        </Show>
        <VxsButton
          kind="tint"
          size={24}
          title={language.t("vxs.agentSession.review.tip")}
          onClick={() => props.onReview()}
        >
          {language.t("vxs.agentSession.review")}
        </VxsButton>
      </header>
      <For each={files()}>
        {(file) => (
          <div data-slot="file">
            <svg
              width="14"
              height="14"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              stroke-width="1.75"
              stroke-linecap="round"
              stroke-linejoin="round"
              aria-hidden="true"
            >
              <path d="M13.5 3.5H7.5a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2h9a2 2 0 0 0 2-2V8.5z" />
              <path d="M13.5 3.5v5h5" />
            </svg>
            <span data-slot="path" title={file.path}>
              <span>{file.dir}</span>
              <span>{file.name}</span>
            </span>
            <Show when={file.added !== undefined}>
              <Counts added={file.added!} removed={file.removed!} />
            </Show>
            <VxsButton
              kind="ghost"
              size={24}
              aria-label={language.t("vxs.agentSession.openDiff.aria", { file: file.name })}
              onClick={() => props.onReview(file.path)}
            >
              {language.t("vxs.agentSession.openDiff")}
            </VxsButton>
          </div>
        )}
      </For>
    </section>
  )
}

function Counts(props: { added: number; removed: number }) {
  return (
    <span data-slot="counts">
      <span data-added>+{props.added}</span>
      <span data-removed>−{props.removed}</span>
    </span>
  )
}

const commandLine = (check: Check) => [check.command, ...check.args].join(" ")

function CheckRow(props: { check: Check }) {
  const language = useLanguage()
  const command = () => commandLine(props.check)
  const result = () => {
    if (props.check.status === "skipped") return language.t("vxs.agentSession.check.skipped")
    return language.t(
      props.check.status === "passed" ? "vxs.agentSession.check.passed" : "vxs.agentSession.check.failed",
      {
        time: checkTime(props.check.durationMs),
      },
    )
  }
  const output = () => props.check.output.trim() || props.check.reason
  return (
    <details data-vxs-agent="row" data-check={props.check.status}>
      <summary title={props.check.label}>
        <VxsIcon name="terminal" size={16} />
        <span data-slot="title">{language.t("vxs.agentSession.shell")}</span>
        <span data-slot="command">{command()}</span>
        <span data-slot="space" />
        <span data-slot="result">{result()}</span>
        <RowArrow />
      </summary>
      <div data-slot="output">
        <span>$ {command()}</span>
        {"\n"}
        {output()}
        <CopyButton
          slot="copy"
          text={() => `$ ${command()}\n${output()}`}
          name={language.t("vxs.agentSession.copy.output")}
        />
      </div>
    </details>
  )
}
