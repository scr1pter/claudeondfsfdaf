import { createResource, For, Show } from "solid-js"
import { phoneApi } from "../api"
import { cloudRunLine, decodeCloudRuns } from "../remote/model"
import { Empty, Notice, Panel, type RouteProps } from "./parts"
import { Row } from "./remote-parts"

// Runs of Vector's GitHub agent (WP A38 shell), from the run records Remote's API reads (A40's
// `GET /api/remote/cloud-runs`). They run in the user's own repo, on the user's own Actions minutes (H4). A run record
// carries no pull request, so each row links the run's own GitHub Actions page.
export function CloudRunsRoute(props: RouteProps) {
  const [runs, { refetch }] = createResource(async () =>
    decodeCloudRuns(await phoneApi("/api/remote/cloud-runs?limit=20", props.session)),
  )
  // Reading `runs.latest` after a failed read throws its error, so only a read that answered is shown.
  const answered = () => (runs.state === "ready" || runs.state === "refreshing" ? runs.latest : undefined)
  const problem = () =>
    runs.error instanceof Error && runs.error.message
      ? runs.error.message
      : "Vector could not list your GitHub runs. Check your connection and try again."

  return (
    <Panel title="GitHub runs">
      <Show when={runs.error}>
        <Notice text={problem()} />
      </Show>
      <Show
        when={answered()}
        fallback={
          <Show when={!runs.error}>
            <p class="phone-loading">Loading runs…</p>
          </Show>
        }
      >
        {(list) => (
          <Show
            when={list().available && list().runs.length}
            fallback={
              <Empty>
                Runs of Vector's GitHub agent show here with their pull requests. They run in your own repo, on your own
                Actions minutes.
              </Empty>
            }
          >
            <section class="phone-stack" aria-label="Your newest GitHub runs">
              <For each={list().runs}>
                {(run) => (
                  <Row title={run.repository ?? "GitHub run"} meta={cloudRunLine(run)}>
                    <Show when={run.url}>
                      {(url) => (
                        <a class="phone-button" href={url()} target="_blank" rel="noopener noreferrer">
                          Open on GitHub
                        </a>
                      )}
                    </Show>
                  </Row>
                )}
              </For>
            </section>
          </Show>
        )}
      </Show>
      <button type="button" class="phone-button" disabled={runs.loading} onClick={() => void refetch()}>
        Refresh
      </button>
    </Panel>
  )
}
