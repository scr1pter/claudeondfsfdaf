import { For, Show } from "solid-js"
import type { AgentsStatus } from "./agents-model"
import { useAgentsBindings } from "./use-bindings"

export function GithubBindingsList(props: { cwd?: string; status: AgentsStatus }) {
  const { state, setState, unbind, artifacts, preview, importProposals } = useAgentsBindings(props)
  return (
    <Show when={!state.retired && props.status.listed.agents && props.status.options?.mode === "codium"}>
      <div class="github-agents">
        <section class="github-agents-grid">
          <h3>Repository bindings</h3>
          <p>Anyone with write access to a bound repository can start runs that use your plan.</p>
          <Show when={state.loading}>
            <p role="status">Loading bindings and runs…</p>
          </Show>
          <For each={state.bindings}>
            {(binding) => (
              <article>
                <strong>
                  {binding.suspended === "binder-left"
                    ? "Repository access changed"
                    : (binding.repository ?? "Bound repository")}
                </strong>
                <p>
                  <Show when={binding.suspended !== "binder-left" && binding.binder}>
                    Bound by {binding.binder?.login} ·{" "}
                  </Show>
                  Last use: {binding.lastUsedAt ? new Date(binding.lastUsedAt).toLocaleString() : "Not used yet"} ·
                  Codium {binding.codium === "ready" && !binding.suspended ? "ready" : "unavailable"}
                </p>
                <Show
                  when={
                    state.confirm?.repositoryId === binding.repositoryId &&
                    state.confirm?.authorityId === binding.authorityId
                  }
                  fallback={
                    <button
                      type="button"
                      disabled={state.busy || !binding.authorityId}
                      onClick={() => {
                        if (binding.authorityId)
                          setState("confirm", {
                            repositoryId: binding.repositoryId,
                            authorityId: binding.authorityId,
                            operationId: crypto.randomUUID(),
                          })
                      }}
                    >
                      Unbind
                    </button>
                  }
                >
                  <p>Stop new runs from using this binding?</p>
                  <button
                    type="button"
                    disabled={state.busy || !binding.authorityId}
                    onClick={() => void unbind(binding)}
                  >
                    Confirm unbind
                  </button>{" "}
                  <button type="button" disabled={state.busy} onClick={() => setState("confirm", undefined)}>
                    Keep binding
                  </button>
                </Show>
                <Show when={!binding.authorityId}>
                  <p>Refresh GitHub access to manage this binding.</p>
                </Show>
              </article>
            )}
          </For>
          <Show when={!state.loading && !state.bindings.length}>
            <p>No repository bindings.</p>
          </Show>
        </section>
        <section class="github-agents-grid">
          <h3>Recent runs</h3>
          <For each={state.runs}>
            {(run) => (
              <article>
                <strong>{run.repository ?? "Repository"}</strong>
                <p>
                  {new Date(run.startedAt).toLocaleString()} ·{" "}
                  {run.endedAt
                    ? `${Math.max(0, Math.round((run.endedAt - run.startedAt) / 60000))} minutes`
                    : "In progress"}{" "}
                  · {run.outcome ?? "Pending"}
                </p>
                <Show when={run.runUrl}>
                  <a href={run.runUrl} target="_blank" rel="noopener noreferrer">
                    Open run
                  </a>
                </Show>
                <Show
                  when={
                    props.cwd &&
                    props.status.listed.brain &&
                    props.status.options?.mode === "codium" &&
                    run.repositoryId === props.status.repositoryId &&
                    run.endedAt
                  }
                >
                  <button type="button" disabled={state.busy} onClick={() => void artifacts(run.rid)}>
                    Find returned Brain proposals
                  </button>
                </Show>
              </article>
            )}
          </For>
          <Show when={!state.loading && !state.runs.length}>
            <p>No runs yet.</p>
          </Show>
        </section>
        <Show when={state.artifacts}>
          <section class="github-agents-grid">
            <h3>Returned results</h3>
            <For each={state.artifacts}>
              {(artifact) => (
                <button type="button" disabled={state.busy} onClick={() => void preview(artifact.artifactId)}>
                  Preview {artifact.name}
                </button>
              )}
            </For>
            <Show when={!state.artifacts?.length}>
              <p>No available result artifacts.</p>
            </Show>
          </section>
        </Show>
        <Show when={state.preview}>
          {(value) => (
            <section class="github-agents-grid">
              <h3>Review returned Brain proposals</h3>
              <pre aria-label="Returned Brain preview">{value().text}</pre>
              <p>
                Digest: <code>{value().sha256}</code> · {value().bytes} bytes
              </p>
              <Show when={value().publicRepository && !value().currentPublicRepository}>
                <p>These proposals retain public repository screening, even though this repository is now private.</p>
              </Show>
              <label class="github-agents-check">
                <input
                  type="checkbox"
                  checked={state.approved === value().sha256}
                  disabled={state.busy}
                  onChange={(event) => setState("approved", event.currentTarget.checked ? value().sha256 : undefined)}
                />
                Queue this exact content as proposals for this repository. Review is required before applying it.
              </label>
              <button
                type="button"
                disabled={state.busy || state.approved !== value().sha256}
                onClick={() => void importProposals()}
              >
                Import as proposals
              </button>
            </section>
          )}
        </Show>
        <Show when={state.result}>
          <p role="status">{state.result}</p>
        </Show>
        <Show when={state.error}>
          <p role="alert">{state.error}</p>
        </Show>
        <button
          type="button"
          disabled={state.busy || state.loading}
          onClick={() => setState("revision", (value) => value + 1)}
        >
          Refresh bindings and runs
        </button>
      </div>
    </Show>
  )
}
