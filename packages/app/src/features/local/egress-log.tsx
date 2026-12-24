import type { LocalSource, VectorClient } from "@vectordevai/sdk/v2/client"
import { For, Show } from "solid-js"
import { useDialog } from "@vectordevai/ui/context/dialog"
import { ButtonV2 } from "@vectordevai/ui/v2/button-v2"
import { DialogBody, DialogFooter, DialogHeader, DialogTitleGroup, DialogV2 } from "@vectordevai/ui/v2/dialog-v2"
import { GUEST, LOG_TITLE, logDescription } from "./local-model"
import { held } from "@/utils/resource"
import { shortID, useEgressLog } from "./use-egress-log"
import "./local.css"

// The network log, "What Vector sent" (section 8.5): one row per request Vector decided while Vector Local was on,
// newest first, with when, what, where (host and class), the session, the sizes, the result and the rule. It records
// origins only, never a path, a query, a header or a body. The routes are the owner's: a guest is told so and sees no
// row. Export downloads what the log keeps on this computer, and Clear erases it after asking.

export function DialogEgressLog(props: {
  client: VectorClient
  sources?: readonly LocalSource[]
  retainDays?: number
  /** Opens filtered to this session, its subagents and helpers. */
  session?: string
  sessionTitle?: (id: string) => string | undefined
}) {
  return (
    <DialogV2 size="x-large" class="vector-local-dialog vector-local-log-dialog">
      <DialogHeader>
        <DialogTitleGroup title={LOG_TITLE} description={logDescription(props.retainDays ?? 30)} />
      </DialogHeader>
      <DialogBody class="vector-local-log-dialog__body">
        <EgressLog {...props} />
      </DialogBody>
    </DialogV2>
  )
}

export function EgressLog(props: {
  client: VectorClient
  sources?: readonly LocalSource[]
  session?: string
  sessionTitle?: (id: string) => string | undefined
}) {
  const dialog = useDialog()
  const log = useEgressLog(props)
  const filter = log.filter
  const setFilter = log.setFilter
  const events = log.events
  const all = log.all
  const rows = log.rows
  const notice = log.notice
  const error = log.error

  const clear = () =>
    void dialog.push(() => <DialogClearLog onClear={log.clear} />)

  return (
    <Show when={!log.guest()} fallback={<p data-slot="local-note">{GUEST}</p>}>
      <div data-component="local-log">
        <div data-slot="local-log-toolbar">
          <div role="group" aria-label="Result" data-slot="local-segmented">
            <For
              each={
                [
                  ["all", "All"],
                  ["allowed", "Allowed"],
                  ["blocked", "Blocked or asked"],
                ] as const
              }
            >
              {([id, label]) => (
                <button
                  type="button"
                  aria-pressed={filter().result === id}
                  onClick={() => setFilter((current) => ({ ...current, result: id }))}
                >
                  {label}
                </button>
              )}
            </For>
          </div>
          <Show when={props.session}>
            {(session) => (
              <label data-slot="local-check">
                <input
                  type="checkbox"
                  checked={filter().session === session()}
                  onChange={(event) =>
                    setFilter((current) => ({
                      ...current,
                      session: event.currentTarget.checked ? session() : undefined,
                    }))
                  }
                />
                This session only
              </label>
            )}
          </Show>
          <input
            type="search"
            data-slot="local-search"
            placeholder="Filter by host or service"
            aria-label="Filter by host or service"
            value={filter().text}
            onInput={(event) => {
              const text = event.currentTarget.value
              setFilter((current) => ({ ...current, text }))
            }}
          />
          <span data-slot="local-spacer" />
          <ButtonV2 size="small" variant="ghost" onClick={log.refresh}>
            Refresh
          </ButtonV2>
          <ButtonV2
            size="small"
            variant="outline"
            data-action="local-log-export-csv"
            onClick={() => void log.download("csv")}
          >
            Export CSV
          </ButtonV2>
          <ButtonV2 size="small" variant="outline" onClick={() => void log.download("jsonl")}>
            Export JSONL
          </ButtonV2>
          <ButtonV2 size="small" variant="ghost" data-action="local-log-clear" onClick={clear}>
            Clear
          </ButtonV2>
        </div>
        <Show when={notice()}>
          <p data-slot="local-muted" role="status">
            {notice()}
          </p>
        </Show>
        <Show when={error()}>
          <p data-slot="local-error" role="alert">
            {error()}
          </p>
        </Show>
        <Show
          when={rows().length > 0}
          fallback={
            <p data-slot="local-muted">
              {events.loading && !held(events)
                ? "Reading the network log…"
                : all().length
                  ? "No request matches these filters."
                  : "Nothing yet. The log records requests while Vector Local is on."}
            </p>
          }
        >
          <div data-slot="local-log-scroll">
            <table data-slot="local-log-table">
              <thead>
                <tr>
                  <th scope="col">Time</th>
                  <th scope="col">What</th>
                  <th scope="col">Where</th>
                  <th scope="col">Session</th>
                  <th scope="col">Sent</th>
                  <th scope="col">Received</th>
                  <th scope="col">Result</th>
                  <th scope="col">Rule</th>
                </tr>
              </thead>
              <tbody>
                <For each={rows()}>
                  {(row) => (
                    <tr data-decision={row.decision}>
                      <td data-slot="local-nowrap">{row.time}</td>
                      <td>
                        {row.what}
                        <Show when={row.carried}>{(carried) => <span data-slot="local-sub">{carried()}</span>}</Show>
                        <Show when={row.code}>{(code) => <code data-slot="local-sub">{code()}</code>}</Show>
                      </td>
                      <td>
                        {row.host}
                        <span data-slot="local-sub">{row.where}</span>
                      </td>
                      <td title={row.session}>
                        {row.session ? (props.sessionTitle?.(row.session) ?? shortID(row.session)) : "–"}
                      </td>
                      <td data-slot="local-nowrap">{row.sent}</td>
                      <td data-slot="local-nowrap">{row.received}</td>
                      <td data-slot="local-result">{row.result}</td>
                      <td title={row.rule}>{row.reason}</td>
                    </tr>
                  )}
                </For>
              </tbody>
            </table>
          </div>
        </Show>
      </div>
    </Show>
  )
}

function DialogClearLog(props: { onClear: () => Promise<void> }) {
  const dialog = useDialog()
  return (
    <DialogV2 fit class="vector-local-dialog">
      <DialogHeader hideClose>
        <DialogTitleGroup
          title="Erase the network log?"
          description="This erases the requests in memory, the counters and the log files on this computer. It cannot be undone."
        />
      </DialogHeader>
      <DialogBody class="vector-local-dialog__body">
        <span />
      </DialogBody>
      <DialogFooter>
        <ButtonV2 variant="ghost" onClick={() => dialog.close()}>
          Cancel
        </ButtonV2>
        <ButtonV2
          variant="danger"
          data-action="local-log-clear-confirm"
          onClick={() => {
            dialog.close()
            void props.onClear()
          }}
        >
          Erase
        </ButtonV2>
      </DialogFooter>
    </DialogV2>
  )
}
