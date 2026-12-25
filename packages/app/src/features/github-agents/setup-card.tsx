import { For, Show } from "solid-js"
import { GithubDeviceSignIn } from "@/components/github-connect"
import {
  ACTIONS_COPY,
  agentHandle,
  agentsApi,
  type AgentsStatus,
} from "./agents-model"
import { GithubRunDialog } from "./run-dialog"
import { useAgentsSetup } from "./use-setup"
import "./github-agents.css"

export function GithubAgentsSetup(props: {
  cwd?: string
  model?: string
  keys?: string[]
  onStatus?: (status: AgentsStatus | undefined) => void
  onGithubConnected?: () => void
}) {
  const { state, setState, status, view, key, allowed, preview, setup, bind } = useAgentsSetup(props)
  return (
    <div class="github-agents" data-github-agents-setup>
      <header>
        <h2>Set up {status.state.status ? agentHandle(status.state.status) : "/vector"}</h2>
        <p>Give Vector a task in GitHub, {ACTIONS_COPY}.</p>
      </header>
      <Show when={props.cwd} fallback={<p>Open a repository to set up its GitHub workflow.</p>}>
        <Show
          when={agentsApi()}
          fallback={
            <p>
              Set up this workflow from the Vector desktop app, or run <code>vector github install</code>.
            </p>
          }
        >
          <Show when={status.state.loading}>
            <p role="status">Checking GitHub…</p>
          </Show>
          <Show when={status.state.error}>
            <p role={status.state.offGithub ? "status" : "alert"}>{status.state.error}</p>
          </Show>
          <Show when={view().kind === "sign-in"}>
            <p>Sign in to GitHub to check your repository access.</p>
            <button type="button" onClick={() => setState("signingIn", true)}>
              Sign in to GitHub
            </button>
          </Show>
          <Show when={state.signingIn}>
            <GithubDeviceSignIn
              intro="Approve GitHub access to set up this repository's workflow."
              workflow
              onConnected={() => {
                setState("signingIn", false)
                status.reload()
                props.onGithubConnected?.()
              }}
              onClose={() => setState("signingIn", false)}
            />
          </Show>
          <Show when={status.state.status?.signedIn && !state.signingIn}>
            <button type="button" disabled={state.busy} onClick={() => setState("signingIn", true)}>
              Update GitHub permissions
            </button>
          </Show>
          <Show when={view().kind === "update-cli"}>
            <p>Update Vector and its CLI before changing or running this workflow.</p>
          </Show>
          <Show when={status.state.status && !view().setup}>
            <p>Workflow setup is not available in this version of Vector yet.</p>
          </Show>
          <Show when={status.state.status?.signedIn && !status.state.status.canDispatch}>
            <p>Setting up and starting runs requires write access to this repository.</p>
          </Show>
          <Show when={view().kind === "ready"}>
            <section>
              <h3>Ready in {status.state.status?.repo}</h3>
              <p>
                Comment <code>{status.state.status ? agentHandle(status.state.status) : "/vector"} your task</code> on
                an issue or pull request, or start a run here.
              </p>
              <button
                type="button"
                disabled={!status.state.status?.canDispatch || state.busy}
                onClick={() => setState("run", true)}
              >
                Run in GitHub
              </button>
            </section>
          </Show>
          <Show when={view().kind === "bind"}>
            <section>
              <h3>Bind this repository to your Vector account</h3>
              <p>Anyone with write access to a bound repository can start runs that use your plan.</p>
              <button
                type="button"
                disabled={!status.state.status?.canDispatch || state.busy}
                onClick={() => void bind()}
              >
                {state.busy ? "Waiting for GitHub…" : "Bind repository"}
              </button>
            </section>
          </Show>
          <Show when={view().kind === "unavailable" && view().codium}>
            <section>
              <h3>Codium is unavailable for this binding</h3>
              <p id="github-binding-unavailable">
                Check your account and repository access, then check again before starting a Codium run.
              </p>
              <button type="button" disabled aria-describedby="github-binding-unavailable">
                Run in GitHub
              </button>
            </section>
          </Show>
          <Show when={status.state.status?.workflow === "current" ? status.state.status : undefined}>
            {(current) => (
              <p>
                <Show
                  when={current().options?.autoReview}
                  fallback={
                    <>
                      Reviews when someone comments <code>{agentHandle(current())} review</code>.
                    </>
                  }
                >
                  Reviews pull requests automatically.
                </Show>
                <Show when={current().url}>
                  {(url) => (
                    <>
                      {" "}
                      <a href={url()} target="_blank" rel="noopener noreferrer">
                        View the workflow
                      </a>
                    </>
                  )}
                </Show>
              </p>
            )}
          </Show>
          <Show when={status.state.status}>
            <fieldset
              class="github-agents-grid"
              disabled={state.busy || !status.state.status?.signedIn || view().kind === "update-cli" || !view().setup}
            >
              <legend>Workflow setup</legend>
              <Show when={view().codium}>
                <label>
                  Run with
                  <select
                    value={state.mode}
                    onChange={(event) =>
                      setState("mode", event.currentTarget.value === "codium" ? "codium" : "own-key")
                    }
                  >
                    <option value="own-key">Your own key</option>
                    <option value="codium">
                      {view().noSecret ? "Codium (your plan, no key)" : "Codium (your plan)"}
                    </option>
                  </select>
                </label>
              </Show>
              <Show when={state.mode === "own-key"}>
                <p>
                  Your own key works with a free Vector account. Add provider keys and <code>VECTOR_CLI_TOKEN</code> as
                  repository secrets.
                </p>
                <label>
                  Provider/model
                  <input
                    value={state.model}
                    placeholder="provider/model"
                    onInput={(event) => setState("model", event.currentTarget.value)}
                  />
                </label>
                <label>
                  Provider secret names, separated by commas
                  <input
                    value={state.keys}
                    placeholder="OPENROUTER_API_KEY"
                    onInput={(event) => setState("keys", event.currentTarget.value)}
                  />
                </label>
              </Show>
              <Show when={state.mode === "own-key"}>
                <label class="github-agents-check">
                  <input
                    type="checkbox"
                    checked={state.autoReview}
                    onChange={(event) => setState("autoReview", event.currentTarget.checked)}
                  />
                  Review pull requests automatically
                </label>
                <label class="github-agents-check">
                  <input
                    type="checkbox"
                    checked={state.share}
                    onChange={(event) => setState("share", event.currentTarget.checked)}
                  />
                  Include a share link in results
                </label>
              </Show>
              <p>
                Preview the exact workflow before opening a pull request. Merge it on the default branch to apply these
                settings.
              </p>
              <button type="button" disabled={!allowed() || state.busy} onClick={() => void preview()}>
                {state.busy ? "Preparing…" : "Preview workflow"}
              </button>
            </fieldset>
          </Show>
          <Show when={state.preview}>
            {(workflow) => (
              <section class="github-agents-grid">
                <h3>{workflow().path}</h3>
                <pre aria-label="Workflow preview">{workflow().content}</pre>
                <Show when={workflow().secrets.length}>
                  <h3>Repository secrets to add</h3>
                  <For each={workflow().secrets}>
                    {(secret) => (
                      <p>
                        <code>{secret.name}</code>: {secret.detail}{" "}
                        <Show when={secret.url}>
                          <a href={secret.url} target="_blank" rel="noopener noreferrer">
                            Open secrets
                          </a>
                        </Show>
                      </p>
                    )}
                  </For>
                </Show>
                <button
                  type="button"
                  disabled={!allowed() || state.busy || state.previewKey !== key()}
                  onClick={() => void setup()}
                >
                  Open setup pull request
                </button>
              </section>
            )}
          </Show>
          <Show when={state.opened}>
            <p role="status">
              <a href={state.opened} target="_blank" rel="noopener noreferrer">
                Open on GitHub
              </a>
              {state.merge ? ". Check and merge workflow changes before checking again." : "."}
            </p>
          </Show>
          <Show when={state.error}>
            <p role="alert">{state.error}</p>
          </Show>
          <button type="button" disabled={state.busy || status.state.loading} onClick={status.reload}>
            Check again
          </button>
          <Show when={state.run && status.state.status}>
            {(current) => (
              <GithubRunDialog cwd={props.cwd!} status={current()} onClose={() => setState("run", false)} />
            )}
          </Show>
        </Show>
      </Show>
    </div>
  )
}
