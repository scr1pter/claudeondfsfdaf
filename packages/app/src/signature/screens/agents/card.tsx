// One agent on the board (a card) and in the list (a row).
import { Show } from "solid-js"
import type { DashboardAgent } from "./model"
import { activityOf, changesOf, costOf, isLookFinished, lookOf, roleOf, shortElapsed, titleOf } from "./model"
import { Dot, KindGlyph, Lines, LookGlyph, RoleTag } from "./parts"
import type { useAgentWords } from "./words"

type Props = {
  agent: DashboardAgent
  now: number
  words: ReturnType<typeof useAgentWords>
  /** The group it works in, by name. */
  group?: string
  onOpen(): void
}

/** The activity in plain text; a finished agent's says how many files it changed when there are no lines to show. */
function activityText(props: Props) {
  const changes = changesOf(props.agent)
  if (!isLookFinished(lookOf(props.agent)) || !changes || changes.stat) return activityOf(props.agent)
  return `${activityOf(props.agent)} · ${props.words.changed(changes.files)}`
}

export function AgentCard(props: Props) {
  const look = () => lookOf(props.agent)
  const changes = () => changesOf(props.agent)
  const finished = () => isLookFinished(look())
  const footer = () => (finished() ? undefined : changes())
  // An agent named after its part in a group says which group; any other, its model.
  const aside = () =>
    props.group && !props.agent.taskPrompt.trim()
      ? props.words.t("vxs.agents.group", { name: props.group })
      : props.agent.model
  const activity = () => activityText(props)
  const footText = () => {
    const files = footer()?.stat ? undefined : footer()?.files
    return [files && props.words.changed(files), costOf(props.agent)].filter(Boolean).join(" · ")
  }

  return (
    <button
      type="button"
      data-vxs-agents="card"
      data-agent={props.agent.id}
      aria-label={props.words.open(props.agent)}
      title={props.words.tip(props.agent, props.group)}
      onClick={props.onOpen}
    >
      <span data-slot="top">
        <KindGlyph agent={props.agent} role={roleOf(props.agent)} />
        <span data-slot="where">{props.words.where(props.agent)}</span>
        <RoleTag role={roleOf(props.agent)} />
        <span data-slot="time">{shortElapsed(props.agent, props.now)}</span>
      </span>
      <span data-slot="title">{titleOf(props.agent)}</span>
      <span data-slot="activity">
        <LookGlyph look={look()} />
        <span data-slot="text">
          <span>{activity()}</span>
          <Show when={finished() && changes()?.stat}>
            {(stat) => (
              <>
                <Dot />
                <Lines stat={stat()} />
              </>
            )}
          </Show>
        </span>
      </span>
      {/* The cloud computer does not say how far along a session is. */}
      <Show when={look() === "running" && (props.agent.progress > 0 || props.agent.runtime !== "cloud")}>
        <span
          data-slot="bar"
          role="progressbar"
          aria-label={props.words.t("vxs.agents.progress", { name: props.agent.name })}
          aria-valuemin="0"
          aria-valuemax="100"
          aria-valuenow={props.agent.progress}
        >
          <span style={{ width: `${Math.max(2, Math.min(100, props.agent.progress))}%` }} />
        </span>
      </Show>
      <Show when={props.agent.pullRequestUrl}>
        <span data-slot="pull-request">{props.words.t("vxs.agents.pullRequest")}</span>
      </Show>
      <Show when={props.agent.previewUrl}>
        {(url) => (
          <span data-slot="preview">
            <span>
              {props.words.t("vxs.agents.preview", {
                url: url()
                  .replace(/^https?:\/\//, "")
                  .replace(/\/$/, ""),
              })}
            </span>
          </span>
        )}
      </Show>
      <Show when={footer() || costOf(props.agent) || aside()}>
        <span data-slot="foot">
          <span data-slot="cost">
            <Show when={footer()?.stat}>
              {(stat) => (
                <>
                  <Lines stat={stat()} />
                  <Show when={costOf(props.agent)}>
                    <Dot />
                  </Show>
                </>
              )}
            </Show>
            <span>{footText()}</span>
          </span>
          <span data-slot="aside">{aside()}</span>
        </span>
      </Show>
    </button>
  )
}

export function AgentRow(props: Props) {
  const changes = () => changesOf(props.agent)
  return (
    <button
      type="button"
      data-vxs-agents="row"
      data-agent={props.agent.id}
      aria-label={props.words.open(props.agent)}
      title={props.words.tip(props.agent, props.group)}
      onClick={props.onOpen}
    >
      <LookGlyph look={lookOf(props.agent)} />
      <span data-slot="title">{titleOf(props.agent)}</span>
      <span data-slot="where">{props.words.where(props.agent)}</span>
      <span data-slot="part">
        <Show when={roleOf(props.agent)} fallback={<span data-slot="none">—</span>}>
          <RoleTag role={roleOf(props.agent)} />
        </Show>
      </span>
      <span data-slot="text">{activityText(props)}</span>
      <span data-slot="changed">
        <Show when={changes()} fallback={<span data-slot="none">—</span>}>
          {(value) => (
            <Show when={value().stat} fallback={props.words.files(value().files)}>
              {(stat) => <Lines stat={stat()} />}
            </Show>
          )}
        </Show>
      </span>
      <span data-slot="time">{shortElapsed(props.agent, props.now)}</span>
    </button>
  )
}
