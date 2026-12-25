import { For, Show, mergeProps } from "solid-js"
import { useParams } from "@solidjs/router"
import type { Config } from "@vectordevai/sdk/v2/client"
import { Button } from "@vectordevai/ui/button"
import { actionableFindings, taskReviewFixGuidance, verdictLabel } from "./connect-model"
import { useConnectedTools } from "./use-connected-tools"

export function ConnectedTools(props: {
  directory?: string
  config?: Config
  confirm: (title: string, apply: () => void) => void
  save: (patch: Config) => Promise<void>
}) {
  const params = useParams()
  const tools = useConnectedTools(
    mergeProps(props, {
      get sessionID() {
        return params.id
      },
    }),
  )
  return (
    <div class="settings-v2-card settings-v2-card--wide" data-component="connected-tools">
      <div class="settings-v2-card-head" style={{ "grid-template-columns": "1fr" }}>
        <div class="settings-v2-card-copy">
          <h3 class="settings-v2-card-title">Connected tools</h3>
          <p class="settings-v2-card-description">See where your workspace tools run and where they send your code.</p>
        </div>
      </div>
      <div class="settings-v2-card-body">
        <Show when={!props.directory}>
          <p>Open a workspace to view its connected tools.</p>
        </Show>
        <Show when={props.directory && tools.data.error}>
          <p role="alert">Could not load connected tools. Only the engine's owner can view them.</p>
        </Show>
        <Show when={tools.data.loading && !tools.loaded()}>
          <p>Loading connected tools…</p>
        </Show>
        <Show when={tools.loaded()}>
          {(loaded) => (
            <>
              <Show when={loaded().externalFailed}>
                <p role="status">Could not check external agents on this computer. Refresh to try again.</p>
              </Show>
              <For each={loaded().members}>
                {(member) => (
                  <div class="settings-v2-row-modern">
                    <div class="settings-v2-row-copy">
                      <div class="settings-v2-row-title">{member.title}</div>
                      <p class="settings-v2-row-description">{member.summary}</p>
                      <p class="settings-v2-row-description">
                        Runs: {member.placeLabel}. Sends code:{" "}
                        {member.id.startsWith("external:") ? "Uses this agent's own settings" : member.destinationLabel}
                        .
                      </p>
                      <p class="settings-v2-row-description">
                        {member.stateLabel}
                        {member.reason ? `: ${member.reason}` : ""}.{" "}
                        {member.reach === "connect"
                          ? "Ask Vector to use it."
                          : member.reach === "ui"
                            ? "Open it in the workspace."
                            : member.reach === "none"
                              ? "No action is available."
                              : `Reached through ${member.reach}.`}
                      </p>
                    </div>
                  </div>
                )}
              </For>
              <Show when={props.config}>
                <label class="settings-v2-field">
                  <span class="settings-v2-field-label">After the agent changes files</span>
                  <select
                    aria-label="After-run review"
                    value={tools.state.after_run}
                    disabled={tools.state.saving}
                    onChange={(event) => tools.setState("after_run", event.currentTarget.value)}
                  >
                    <option value="off">Off</option>
                    <option value="report">Review and report</option>
                    <option value="repair" disabled>
                      Automatic repair (unavailable)
                    </option>
                  </select>
                  <span class="settings-v2-row-description">Applying a fix still asks for your approval.</span>
                </label>
                <label class="settings-v2-field">
                  <span class="settings-v2-field-label">Before a commit</span>
                  <select
                    aria-label="Before-commit review"
                    value={tools.state.before_commit}
                    disabled={tools.state.saving}
                    onChange={(event) => tools.setState("before_commit", event.currentTarget.value)}
                  >
                    <option value="off">Off</option>
                    <option value="offer">Offer a review</option>
                    <option value="run">Run a review</option>
                  </select>
                </label>
                <label class="settings-v2-field">
                  <span class="settings-v2-field-label">Maximum review rounds per request</span>
                  <input
                    aria-label="Review rounds"
                    type="number"
                    min="1"
                    max="3"
                    step="1"
                    value={tools.state.max_rounds}
                    disabled={tools.state.saving}
                    onInput={(event) => tools.setState("max_rounds", event.currentTarget.value)}
                  />
                </label>
                <label class="settings-v2-field">
                  <span class="settings-v2-field-label">Review cap for priced models (USD)</span>
                  <input
                    aria-label="Review cap"
                    inputmode="decimal"
                    value={tools.state.max_cost_usd}
                    disabled={tools.state.saving}
                    onInput={(event) => tools.setState("max_cost_usd", event.currentTarget.value)}
                  />
                  <span class="settings-v2-row-description">
                    Local models use step and time limits. Codium uses your plan allowance.
                  </span>
                </label>
                <Button variant="primary" size="normal" disabled={tools.state.saving} onClick={tools.save}>
                  Save review settings
                </Button>
              </Show>
              <For each={loaded().runs}>
                {(run) => (
                  <div class="settings-v2-row-modern">
                    <div class="settings-v2-row-copy">
                      <div class="settings-v2-row-title">
                        {run.result ? verdictLabel(run.result) : "Review in progress"}
                      </div>
                      <p class="settings-v2-row-description">
                        {run.result?.summary ?? run.progress?.message ?? "Queued"}
                      </p>
                      <Show when={actionableFindings(run, params.id, true).length > 0}>
                        <Show when={taskReviewFixGuidance(run)}>
                          {(guidance) => (
                            <p class="settings-v2-row-description" role="status">
                              {guidance()}
                            </p>
                          )}
                        </Show>
                        <div class="flex flex-wrap gap-2">
                          <Button
                            variant="secondary"
                            size="small"
                            disabled={!!tools.state.acting || !!taskReviewFixGuidance(run)}
                            title={taskReviewFixGuidance(run)}
                            onClick={() => void tools.fix(run, "fix")}
                          >
                            Fix
                          </Button>
                          <Button
                            variant="secondary"
                            size="small"
                            disabled={!!tools.state.acting || !!taskReviewFixGuidance(run)}
                            title={taskReviewFixGuidance(run)}
                            onClick={() => void tools.fix(run, "worktree")}
                          >
                            Fix in a worktree
                          </Button>
                        </div>
                      </Show>
                    </div>
                    <Show when={run.status !== "done"}>
                      <Button
                        variant="ghost"
                        size="normal"
                        onClick={() => tools.cancel(run)}
                      >
                        Cancel review
                      </Button>
                    </Show>
                  </div>
                )}
              </For>
            </>
          )}
        </Show>
        <Show when={tools.state.error}>
          <p role="alert" class="settings-v2-error">
            {tools.state.error}
          </p>
        </Show>
        <Button
          variant="ghost"
          size="normal"
          disabled={!props.directory || tools.data.loading}
          onClick={tools.refresh}
        >
          Refresh connected tools
        </Button>
      </div>
    </div>
  )
}
