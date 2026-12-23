import type { EgressEvent, LocalSource, VectorClient } from "@vectordevai/sdk/v2/client"
import { For, Show, createEffect, createMemo, createResource, createSignal, onCleanup } from "solid-js"
import { useDialog } from "@vectordevai/ui/context/dialog"
import { ButtonV2 } from "@vectordevai/ui/v2/button-v2"
import { DialogBody, DialogFooter, DialogHeader, DialogTitleGroup, DialogV2 } from "@vectordevai/ui/v2/dialog-v2"
import {
  GUEST,
  LOG_TITLE,
  NOT_LOGGED,
  SETTINGS,
  ZDR_GUEST,
  exportName,
  logDescription,
  logEmpty,
  logRows,
  logSettings,
  refusal,
  type LogFilter,
} from "./local-model"
import { message } from "./allow-dialog"
import "./local.css"
import "./egress-log.css"

// The network log, "What Vector sent" (section 8.5): one row per request Vector decided while Vector Local was on,
// newest first, with when, what, where (host and class), the session, the sizes, the result and the rule. It records
// origins only, never a path, a query, a header or a body. The routes are the owner's: a guest is told so and sees no
// row. Export downloads what the log keeps on this computer, and Clear erases it after asking.
//
// Zero data retention keeps the same log (features/zdr/zdr-log.tsx opens it with `view="zdr"`). Once the log holds
// requests of both settings, a column and a filter say which one decided each. With Vector Local's alone, neither shows.

type Setting = NonNullable<LogFilter["setting"]>

export function DialogEgressLog(props: {
  client: VectorClient
  sources?: readonly LocalSource[]
  retainDays?: number
  /** Opens filtered to this session, its subagents and helpers. */
  session?: string
  sessionTitle?: (id: string) => string | undefined
  /** The setting it is opened from; Vector Local when left out. */
  view?: Setting
}) {
  const [settings, setSettings] = createSignal<readonly Setting[]>([props.view ?? "local"])
  return (
    <DialogV2 size="x-large" class="vector-local-dialog vector-local-log-dialog">
      <DialogHeader>
        <DialogTitleGroup title={LOG_TITLE} description={logDescription(props.retainDays ?? 30, settings())} />
      </DialogHeader>
      <DialogBody class="vector-local-log-dialog__body">
        <EgressLog {...props} onSettings={setSettings} />
      </DialogBody>
    </DialogV2>
  )
}

export function EgressLog(props: {
  client: VectorClient
  sources?: readonly LocalSource[]
  session?: string
  sessionTitle?: (id: string) => string | undefined
  view?: Setting
  /** The settings whose requests the log shows, each time it is read. */
  onSettings?: (settings: readonly Setting[]) => void
}) {
  const dialog = useDialog()
  const [filter, setFilter] = createSignal<LogFilter>({ result: "all", session: props.session, text: "" })
  const [version, setVersion] = createSignal(0)
  const [notice, setNotice] = createSignal("")
  const [error, setError] = createSignal("")
  // Zero data retention's view also lists what the log kept from before this Vector started, and asks for a session's
  // requests by themselves, since they may be older than the latest of every session. Vector Local's lists this run's.
  const session = createMemo(() => (props.view === "zdr" ? filter().session : undefined))
  const [events] = createResource(
    () => ({ version: version(), session: session() }),
    (asked) =>
      props.client.local.egress
        .list(props.view === "zdr" ? { kept: true, ...(asked.session ? { session: asked.session } : {}) } : {}, {
          throwOnError: false,
        })
        .then((result) => ({ data: result.data, status: result.response?.status, error: result.error }))
        .catch((cause: unknown) => ({ data: undefined, status: undefined, error: cause })),
  )
  const guest = () => events.latest?.status === 401 || events.latest?.status === 403
  const all = (): readonly EgressEvent[] => events.latest?.data ?? []
  const rows = createMemo(() => logRows(all(), { filter: filter(), sources: props.sources }))
  const settings = createMemo(() => {
    const found = logSettings(all())
    return (["local", "zdr"] as const).filter((item) => item === (props.view ?? "local") || found.includes(item))
  })
  const zdr = () => settings().includes("zdr")
  const both = () => settings().length > 1
  // A line is written before its request is sent, so it can't say what came back. Vector Local's own view keeps the column.
  const received = () => !zdr() || all().some((event) => event.bytes_in !== undefined)
  createEffect(() => props.onSettings?.(settings()))
  // The choice between the settings goes with the last request of one of them, and what was chosen with it.
  createEffect(() => {
    if (!both()) setFilter((current) => (current.setting ? { ...current, setting: undefined } : current))
  })
  const refresh = () => setVersion((value) => value + 1)
  // Read again every five seconds while the log is open, so a running session's requests appear.
  const timer = setInterval(refresh, 5_000)
  onCleanup(() => clearInterval(timer))

  const download = async (format: "csv" | "jsonl") => {
    setError("")
    const result = await props.client.local.egress
      .export(
        { format, ...(filter().session ? { session: filter().session } : {}) },
        { throwOnError: false, parseAs: "text" },
      )
      .catch((cause: unknown) => ({ error: cause, data: undefined }))
    if (result.error || typeof result.data !== "string") return setError(message(refusal(result.error)))
    const url = URL.createObjectURL(
      new Blob([result.data], { type: format === "csv" ? "text/csv" : "application/x-ndjson" }),
    )
    const link = document.createElement("a")
    link.href = url
    link.download = exportName(format)
    link.click()
    URL.revokeObjectURL(url)
    setNotice(`Exported as ${link.download}.`)
  }

  const clear = () =>
    void dialog.push(() => (
      <DialogClearLog
        shared={zdr()}
        onClear={async () => {
          const result = await props.client.local.egress
            .clear({}, { throwOnError: false })
            .catch((cause: unknown) => ({ error: cause, data: undefined }))
          if (result.data !== true) {
            setError(message(refusal(result.error)))
            return
          }
          setNotice("The network log is erased.")
          refresh()
        }}
      />
    ))

  return (
    <Show when={!guest()} fallback={<p data-slot="local-note">{props.view === "zdr" ? ZDR_GUEST : GUEST}</p>}>
      <div data-component="local-log" data-zdr={both() ? "both" : zdr() ? "" : undefined}>
        <Show when={zdr()}>
          <p data-slot="local-log-not-logged">{NOT_LOGGED}</p>
        </Show>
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
          <Show when={both()}>
            <div role="group" aria-label="Decided by" data-slot="local-segmented">
              <For each={[undefined, ...settings()]}>
                {(setting) => (
                  <button
                    type="button"
                    aria-pressed={filter().setting === setting}
                    onClick={() => setFilter((current) => ({ ...current, setting }))}
                  >
                    {setting ? SETTINGS[setting] : "Any setting"}
                  </button>
                )}
              </For>
            </div>
          </Show>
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
          <ButtonV2 size="small" variant="ghost" onClick={refresh}>
            Refresh
          </ButtonV2>
          <ButtonV2
            size="small"
            variant="outline"
            data-action="local-log-export-csv"
            onClick={() => void download("csv")}
          >
            Export CSV
          </ButtonV2>
          <ButtonV2 size="small" variant="outline" onClick={() => void download("jsonl")}>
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
              {events.loading && !events.latest
                ? "Reading the network log…"
                : all().length
                  ? "No request matches these filters."
                  : events.latest?.data
                    ? logEmpty(settings())
                    : `Vector could not read the network log. ${message(refusal(events.latest?.error))}`}
            </p>
          }
        >
          <div data-slot="local-log-scroll" role="region" aria-label={LOG_TITLE} tabindex="0">
            <table data-slot="local-log-table">
              <thead>
                <tr>
                  <th scope="col">Time</th>
                  <th scope="col">What</th>
                  <th scope="col">Where</th>
                  <th scope="col">Session</th>
                  <th scope="col">Sent</th>
                  <Show when={received()}>
                    <th scope="col">Received</th>
                  </Show>
                  <th scope="col">Result</th>
                  <Show when={both()}>
                    <th scope="col">Decided by</th>
                  </Show>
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
                        <Show when={row.task}>{(task) => <span data-slot="local-sub">{task()}</span>}</Show>
                        <Show when={row.carried}>{(carried) => <span data-slot="local-sub">{carried()}</span>}</Show>
                        <Show when={row.code}>{(code) => <code data-slot="local-sub">{code()}</code>}</Show>
                      </td>
                      <td>
                        {row.host}
                        <span data-slot="local-sub">{row.where}</span>
                      </td>
                      <td data-label="Session" title={row.session}>
                        {row.session ? (props.sessionTitle?.(row.session) ?? shortID(row.session)) : "–"}
                      </td>
                      <td data-label="Sent" data-slot="local-nowrap">
                        {row.sent}
                      </td>
                      <Show when={received()}>
                        <td data-label="Received" data-slot="local-nowrap">
                          {row.received}
                        </td>
                      </Show>
                      <td data-slot="local-result">{row.result}</td>
                      <Show when={both()}>
                        <td data-label="Decided by">{row.decidedBy}</td>
                      </Show>
                      <td title={row.rule}>
                        {row.reason}
                        <Show when={row.also}>{(also) => <span data-slot="local-sub">{also()}</span>}</Show>
                      </td>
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

function DialogClearLog(props: { shared: boolean; onClear: () => Promise<void> }) {
  const dialog = useDialog()
  return (
    <DialogV2 fit class="vector-local-dialog">
      <DialogHeader hideClose>
        <DialogTitleGroup
          title="Erase the network log?"
          description={`This erases the requests in memory, the counters and the log files on this computer. ${props.shared ? "Vector Local and zero data retention keep one log, so it erases both. " : ""}It cannot be undone.`}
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

function shortID(id: string) {
  return id.length > 10 ? `…${id.slice(-6)}` : id
}
