import { createEffect, onCleanup, onMount, Show } from "solid-js"
import { Portal } from "solid-js/web"
import { ACTIONS_COPY, runMinutes, type AgentsStatus } from "./agents-model"
import "./github-agents.css"
import { useAgentsRun } from "./use-run"

export function GithubRunDialog(props: { cwd: string; status: AgentsStatus; onClose: () => void }) {
  const { state, setState, ready, brainAvailable, approved, close, includeBrain, preview, run } = useAgentsRun(props)
  let dialog: HTMLDivElement | undefined
  const previous = document.activeElement
  onMount(() => dialog?.querySelector<HTMLTextAreaElement>("textarea")?.focus())
  // Start run is gone once the run is on its way. The window keeps the keyboard, or Escape would close Settings.
  createEffect(() => {
    if (state.dispatched) dialog?.focus()
  })
  onCleanup(() => {
    if (previous instanceof HTMLElement && previous.isConnected) previous.focus()
  })
  return (
    // Opened from Settings it goes into that dialog: on the body it lies under it, and the dialog keeps the keyboard.
    <Portal mount={previous?.closest<HTMLElement>('[data-slot="dialog-content"]') ?? undefined}>
      <div class="github-agents-dialog-backdrop">
        <div
          class="github-agents github-agents-dialog"
          ref={dialog}
          role="dialog"
          aria-modal="true"
          aria-label="Run in GitHub"
          tabIndex={-1}
          // Escape closes this window and not Settings under it.
          data-dialog-keys="capture"
          onKeyDown={(event) => {
            if (event.key === "Escape") {
              event.stopPropagation()
              event.preventDefault()
              close()
              return
            }
            if (event.key !== "Tab") return
            const items = [
              ...(dialog?.querySelectorAll<HTMLElement>(
                "button:not(:disabled), input:not(:disabled), textarea:not(:disabled), a[href]",
              ) ?? []),
            ]
            const first = items[0]
            const last = items.at(-1)
            if (event.shiftKey && document.activeElement === first) {
              event.preventDefault()
              last?.focus()
            }
            if (!event.shiftKey && document.activeElement === last) {
              event.preventDefault()
              first?.focus()
            }
          }}
        >
          <header class="github-agents-actions">
            <h2 class="flex-1">Run in GitHub</h2>
            <button type="button" disabled={state.starting} onClick={close}>
              Close
            </button>
          </header>
          <p>
            <strong>{props.status.repo}</strong> · {props.status.options?.mode === "codium" ? "Codium" : "Your own key"}
          </p>
          <p>
            Runs {ACTIONS_COPY}. {runMinutes(props.status)}
          </p>
          <a
            href="https://docs.github.com/en/billing/managing-billing-for-your-products/managing-billing-for-github-actions/about-billing-for-github-actions"
            target="_blank"
            rel="noopener noreferrer"
          >
            GitHub Actions usage information
          </a>
          <Show when={props.status.publicRepository}>
            <p class="github-agents-warning">This repository is public: its Actions logs are public.</p>
          </Show>
          <Show when={!ready()}>
            <p role="alert">Check the current workflow, binding and write access before starting a run.</p>
          </Show>
          <form
            class="github-agents-grid"
            onSubmit={(event) => {
              // Enter in a field starts the run too, and the fields are off while it starts.
              event.submitter?.focus()
              void run(event)
            }}
          >
            <label>
              What should Vector do?
              <textarea
                rows={5}
                autofocus
                required
                maxlength={12000}
                value={state.prompt}
                disabled={state.busy || state.dispatched}
                onInput={(event) => setState("prompt", event.currentTarget.value)}
              />
            </label>
            <Show when={brainAvailable() && !state.dispatched}>
              <section class="github-agents-grid">
                <label class="github-agents-check">
                  <input
                    type="checkbox"
                    checked={state.includeBrain}
                    disabled={state.busy}
                    onChange={(event) => includeBrain(event.currentTarget.checked)}
                  />
                  Include repository Brain for this run
                </label>
                <Show when={state.includeBrain}>
                  <p>
                    Preview the exact repository memory and skills before approving them. Upload starts only when you
                    start this run.
                  </p>
                  <p>
                    Vector stores the encrypted attachment and a wrapped key for up to two hours; the authorized GitHub
                    run decrypts the content.
                  </p>
                  <button type="button" disabled={!ready()} aria-disabled={state.busy} onClick={() => void preview()}>
                    Preview Brain
                  </button>
                </Show>
                <Show when={state.includeBrain && state.preview}>
                  {(value) => (
                    <div class="github-agents-grid">
                      <p>
                        {value().entries} entries · {value().skills} skills · {value().bytes} bytes
                      </p>
                      <pre aria-label="Brain preview">{value().text}</pre>
                      <p>
                        Digest: <code>{value().sha256}</code>
                      </p>
                      <Show when={value().publicRepository}>
                        <p class="github-agents-warning">
                          Review this content for public repository use before approving it.
                        </p>
                      </Show>
                      <label class="github-agents-check">
                        <input
                          type="checkbox"
                          checked={approved()}
                          disabled={state.busy}
                          onChange={(event) =>
                            setState("approved", event.currentTarget.checked ? value().sha256 : undefined)
                          }
                        />
                        I approve this exact Brain content for this repository and this run.
                      </label>
                    </div>
                  )}
                </Show>
              </section>
            </Show>
            <Show when={state.error}>
              <p role="alert">{state.error}</p>
            </Show>
            <Show
              when={state.dispatched}
              fallback={
                <button
                  type="submit"
                  disabled={!ready() || !state.prompt.trim()}
                  // Not `disabled`: the pressed button would lose the keyboard. `run` ignores a press meanwhile.
                  aria-disabled={state.busy || (state.includeBrain && !approved())}
                >
                  {state.busy ? "Starting…" : "Start run"}
                </button>
              }
            >
              <p role="status">
                Run dispatched.{" "}
                <Show when={state.runUrl}>
                  <a href={state.runUrl} target="_blank" rel="noopener noreferrer">
                    Open Actions run
                  </a>
                </Show>
              </p>
            </Show>
          </form>
        </div>
      </div>
    </Portal>
  )
}
