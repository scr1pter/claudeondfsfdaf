import type { EgressEvent, LocalSource, VectorClient } from "@vectordevai/sdk/v2/client"
import { createEffect, createMemo, createResource, createSignal, onCleanup } from "solid-js"
import { held } from "@/utils/resource"
import { message } from "./allow-dialog"
import { exportName, logRows, logSettings, refusal, type LogFilter } from "./local-model"

/** A setting whose requests are in the log: Vector Local or zero data retention, which keep the same one. */
export type LogSetting = NonNullable<LogFilter["setting"]>

/**
 * Reads, filters, exports and erases the network log, for both looks of it. The caller asks before `clear`. `keep`
 * leaves the last rows that were read in place when a later read fails, which `failure` says. `view` is the setting it
 * is opened from; Vector Local when left out.
 */
export function useEgressLog(props: {
  client: VectorClient
  sources?: readonly LocalSource[]
  session?: string
  keep?: boolean
  view?: LogSetting
}) {
  // The engine whose log was opened: Clear must never erase another one's because the app changed engines meanwhile.
  const client = props.client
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
      client.local.egress
        .list(props.view === "zdr" ? { kept: true, ...(asked.session ? { session: asked.session } : {}) } : {}, {
          throwOnError: false,
        })
        .then((result) => ({ data: result.data, status: result.response?.status, error: result.error }))
        .catch((cause: unknown) => ({ data: undefined, status: undefined, error: cause })),
  )
  const latest = () => held(events)
  const guest = () => latest()?.status === 401 || latest()?.status === 403
  const kept = createMemo<readonly EgressEvent[]>((last) => latest()?.data ?? last, [])
  const all = (): readonly EgressEvent[] => (props.keep ? kept() : (latest()?.data ?? []))
  const failure = () => {
    const answer = latest()
    return answer && !answer.data && !guest() ? message(refusal(answer.error)) : undefined
  }
  const rows = createMemo(() => logRows(all(), { filter: filter(), sources: props.sources }))
  // The settings whose requests the log shows, each time it is read, with the one it was opened from.
  const settings = createMemo(() => {
    const found = logSettings(all())
    return (["local", "zdr"] as const).filter((item) => item === (props.view ?? "local") || found.includes(item))
  })
  const zdr = () => settings().includes("zdr")
  const both = () => settings().length > 1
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
    const result = await client.local.egress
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

  const clear = async () => {
    const result = await client.local.egress
      .clear({}, { throwOnError: false })
      .catch((cause: unknown) => ({ error: cause, data: undefined }))
    if (result.data !== true) {
      setError(message(refusal(result.error)))
      return
    }
    setNotice("The network log is erased.")
    refresh()
  }

  return {
    filter,
    setFilter,
    events,
    guest,
    all,
    failure,
    rows,
    settings,
    zdr,
    both,
    notice,
    error,
    refresh,
    download,
    clear,
  }
}

export function shortID(id: string) {
  return id.length > 10 ? `…${id.slice(-6)}` : id
}
