import { For, Show, createEffect, createMemo, createResource, onCleanup } from "solid-js"
import { createStore } from "solid-js/store"
import { useServerSDK } from "@/context/server-sdk"
import { useServerSync } from "@/context/server-sync"
import { directoryReviewTarget } from "@/features/agents/agent-dashboard-model"
import { ZDR_UNKNOWN } from "@/features/zdr/ask"
import { readPolicy } from "@/features/zdr/zdr-hold"
import { createConnectClient } from "./client"
import { createDirectoryReviewReservation } from "./directory-review-reservation"
import { connectConsentDetails } from "./consent"
import { costLabel, destinationLabel, verdictLabel } from "./connect-model"
import {
  createDirectoryReviewController,
  type DirectoryReviewState,
  type DirectoryReviewTarget,
} from "./directory-review-controller"

/** The review of one isolated checkout: its state and what a person can do with it. Both shells draw it. */
export function useDirectoryReview(props: DirectoryReviewTarget) {
  const sdk = useServerSDK()
  const sync = useServerSync()
  const [authority, setAuthority] = createStore({ epoch: Symbol() })
  // The records are read again every few seconds. The same checkout must not start the review's view afresh, which
  // would take the focus from its buttons.
  const target = createMemo(
    () => ({ workspaceID: props.workspaceID, directory: props.directory, base: props.base }),
    undefined,
    { equals: (a, b) => a.workspaceID === b.workspaceID && a.directory === b.directory && a.base === b.base },
  )
  const scope = createMemo(() =>
    sync().capabilities().connections ? sdk().ensureDirSdkContext(target().directory) : undefined,
  )
  const binding = createMemo(() => ({
    scope: scope(),
    target: target(),
    epoch: Symbol(),
    authority: authority.epoch,
  }))
  const admission = createMemo(() => {
    return scope() ? { server: sdk(), ...target() } : undefined
  })
  const [reservation] = createResource(admission, async (identity) => {
    const hash = await crypto.subtle.digest(
      "SHA-256",
      new TextEncoder().encode(
        JSON.stringify([
          identity.server.scope,
          identity.server.url,
          identity.workspaceID,
          identity.directory,
          identity.base,
        ]),
      ),
    )
    const key = `connect.directory-admission.${Array.from(new Uint8Array(hash), (value) => value.toString(16).padStart(2, "0")).join("")}`
    const body = { target: { kind: "branch" as const, base: identity.base }, background: true }
    return {
      identity,
      ...createDirectoryReviewReservation({
        storage: window.sessionStorage,
        key,
        body,
        requestKey: () => crypto.randomUUID(),
      }),
    }
  })
  const [state, setState] = createStore<DirectoryReviewState & { epoch?: symbol }>({
    phase: "loading",
    busy: false,
    error: "",
  })
  let controller: ReturnType<typeof createDirectoryReviewController> | undefined
  createEffect(() => {
    const server = sdk()
    const directory = target().directory
    const stop = server.event.listen((event) => {
      if (server !== sdk()) return
      if (
        (event.name === "global" &&
          (event.details.type === "server.connected" || event.details.type === "global.disposed")) ||
        (event.name === directory && event.details.type === "server.instance.disposed")
      ) {
        controller?.retire()
        setAuthority("epoch", Symbol())
      }
    })
    onCleanup(stop)
  })
  createEffect(() => {
    const identity = binding()
    const active = identity.scope
    const target = identity.target
    const saved = reservation()
    if (!active || !saved || saved.identity !== admission()) {
      controller = undefined
      setState({
        phase: "unavailable",
        busy: false,
        run: undefined,
        permission: undefined,
        error: "",
        admissionAnswer: undefined,
        epoch: identity.epoch,
      })
      return
    }
    const client = createConnectClient(active.client)
    const current = () => identity === binding()
    const selected = createDirectoryReviewController({
      target,
      enabled: true,
      current,
      changed: (value) =>
        setState({
          ...value,
          run: value.run,
          permission: value.permission,
          admissionAnswer: value.admissionAnswer,
          epoch: identity.epoch,
        }),
      admission: saved,
      transport: {
        runs: (signal) => client.runs(undefined, signal),
        get: (id, signal) => client.get(id, undefined, signal),
        refusal: async () => ((await readPolicy(active.client)) === "unknown" ? ZDR_UNKNOWN : undefined),
        start: () => client.directoryReview(saved.request()),
        pending: async (signal) => {
          const result = await active.client.permission.list(undefined, { throwOnError: true, signal })
          if (!Array.isArray(result.data)) throw new Error("The engine returned invalid review approvals.")
          return result.data
        },
        reply: (id, reply) => active.client.permission.reply({ requestID: id, reply }, { throwOnError: true }),
        cancel: (id) => client.cancel(id),
      },
      subscribe: (invalidate) => {
        const stops = [
          active.event.on("connect.run.updated", invalidate),
          active.event.on("permission.asked", invalidate),
          active.event.on("permission.replied", invalidate),
        ]
        return () => stops.forEach((stop) => stop())
      },
    })
    controller = selected
    // Events are advisory; periodic owner reads also recover a missed notification.
    const timer = setInterval(() => {
      if (selected.state.phase === "ready" && selected.state.run && selected.state.run.status !== "done")
        void selected.refresh()
    }, 5_000)
    onCleanup(() => {
      clearInterval(timer)
      selected.dispose()
      if (controller === selected) controller = undefined
    })
  })

  return {
    state,
    available: () => Boolean(state.epoch === binding().epoch && scope() && state.phase !== "unavailable"),
    start: (retry?: boolean) => void controller?.start(retry),
    reply: (id: string, answer: "once" | "reject") => void controller?.reply(id, answer),
    cancel: () => void controller?.cancel(),
    refresh: () => void controller?.refresh(),
    retryWarning: () => reservation()?.retryWarning(),
  }
}

export function DirectoryReview(props: DirectoryReviewTarget) {
  const review = useDirectoryReview(props)
  const state = review.state
  return (
    <Show when={review.available()}>
      <section
        data-component="directory-review"
        data-workspace-id={props.workspaceID}
        aria-label="VectorScope workspace review"
        class="mt-2 rounded-[10px] border border-[color:var(--vx-line)] p-3 text-[11.5px] text-[color:var(--vx-text-subtle)]"
      >
        <Show when={state.run}>
          {(run) => (
            <>
              <p class="font-medium" role="status">
                {run().result
                  ? verdictLabel(run().result!)
                  : state.permission
                    ? "Approval required"
                    : "Review in progress"}
              </p>
              <p>{run().result?.summary ?? run().progress?.message ?? "Queued for VectorScope"}</p>
              <Show when={run().result}>
                {(result) => (
                  <>
                    <p>
                      Sends code: {destinationLabel(result().sendsTo)}. {costLabel(result())}.
                    </p>
                    <For each={result().notes}>{(note) => <p>{note}</p>}</For>
                    <For each={result().findings}>
                      {(finding) => (
                        <div class="mt-2 border-t border-[color:var(--vx-line)] pt-2">
                          <p>
                            {finding.severity}: {finding.title}
                          </p>
                          <p class="font-mono">
                            {finding.path}
                            {finding.line ? `:${finding.line}` : ""}
                          </p>
                          <p class="whitespace-pre-wrap">{finding.body}</p>
                        </div>
                      )}
                    </For>
                    <Show when={result().findings.length}>
                      <p class="mt-2">
                        Review these findings in this workspace. Automatic fixes require a supported launching
                        conversation.
                      </p>
                    </Show>
                  </>
                )}
              </Show>
            </>
          )}
        </Show>
        <Show when={state.permission}>
          {(request) => (
            <div class="mt-2" role="group" aria-label="Workspace review approval">
              <p>{connectConsentDetails(request()) ?? "Allow VectorScope to review this workspace?"}</p>
              <div class="mt-2 flex gap-3">
                <button
                  type="button"
                  disabled={state.busy || state.phase !== "ready"}
                  onClick={() => review.reply(request().id, "once")}
                >
                  Allow once
                </button>
                <button
                  type="button"
                  disabled={state.busy || state.phase !== "ready"}
                  onClick={() => review.reply(request().id, "reject")}
                >
                  Reject
                </button>
              </div>
            </div>
          )}
        </Show>
        <Show when={state.error}>
          <p role="alert">{state.error}</p>
        </Show>
        <Show when={state.admissionAnswer?.code === "consumed" && (!state.run || state.run.status === "done")}>
          <p role="status">{state.admissionAnswer?.message}</p>
        </Show>
        <Show when={state.admissionUncertain}>
          <p role="status">
            {state.admissionAnswer?.code === "pending"
              ? state.admissionAnswer.message
              : state.admissionAnswer?.code === "consumed"
                ? "This view can no longer track its saved review request. Reopen the workspace to continue."
                : "The review start is unconfirmed. Refresh to inspect existing reviews, or retry the same saved request. Starting a different review remains blocked."}
          </p>
          <Show when={state.admissionAnswer?.code !== "consumed" && review.retryWarning()}>
            {(warning) => (
              <p role="status" data-component="directory-review-retry-warning">
                {warning()}
              </p>
            )}
          </Show>
          {/* A consumed key whose marker another view replaced can only fail a retry here. */}
          <Show when={state.admissionAnswer?.code !== "consumed"}>
            <button type="button" disabled={state.busy || state.phase !== "ready"} onClick={() => review.start(true)}>
              Retry review start
            </button>
          </Show>
        </Show>
        <div class="mt-2 flex gap-3">
          <Show
            when={!state.run || state.run.status === "done"}
            fallback={
              <button type="button" disabled={state.busy || state.phase !== "ready"} onClick={() => review.cancel()}>
                Cancel review
              </button>
            }
          >
            <button
              type="button"
              disabled={state.busy || state.phase !== "ready" || state.admissionUncertain}
              onClick={() => review.start()}
            >
              {state.busy
                ? "Starting review…"
                : state.admissionAnswer?.code === "consumed"
                  ? "Start a new review"
                  : "Review with VectorScope"}
            </button>
          </Show>
          <button type="button" disabled={state.busy} onClick={() => review.refresh()}>
            Refresh review
          </button>
        </div>
      </section>
    </Show>
  )
}

/** External details already know their ID and directory; resolve only that exact native record. */
export function NativeDirectoryReview(props: { workspaceID: string; directory: string; running: boolean }) {
  const sdk = useServerSDK()
  const sync = useServerSync()
  const selected = createMemo(() =>
    sync().capabilities().connections && !props.running
      ? { sdk: sdk(), id: props.workspaceID, directory: props.directory }
      : undefined,
  )
  const [record] = createResource(selected, async (scope) => {
    const records = await globalThis.window?.api?.parallelWorkspaces?.list()
    if (scope !== selected()) return
    const record = records?.find((record) => record.id === scope.id && record.isolatedPath === scope.directory)
    return { scope, target: record ? directoryReviewTarget(record) : undefined }
  })
  const target = () => {
    const value = record()
    return value && value.scope === selected() ? value.target : undefined
  }
  return <Show when={!record.error && target()}>{(target) => <DirectoryReview {...target()} />}</Show>
}
