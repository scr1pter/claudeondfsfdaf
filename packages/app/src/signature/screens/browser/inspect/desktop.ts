// What Inspect asks of the desktop app: the page's console and requests, and the picker that runs in the page.
import type { BrowserAgentInput } from "@/features/browser-agent/types"
import type { Zoom } from "./devices"

export type PageLogs = {
  contextId: string
  tabId?: string
  url: string
  zoom?: Zoom
  console: { id: string; level: "debug" | "info" | "warn" | "error"; message: string; location?: string }[]
  requests: {
    id: string
    method: string
    url: string
    status?: number
    type: string
    error?: string
    at: string
    durationMs?: number
    bytes?: number
  }[]
}
type LogsApi = { readBrowserAgentLogs(contextId: string, tabId?: string): Promise<PageLogs> }

export function pageLogsApi() {
  const api = globalThis.window?.api as (Partial<LogsApi> & Record<string, unknown>) | undefined
  return api?.readBrowserAgentLogs ? { read: api.readBrowserAgentLogs } : undefined
}

// The picker's own contract, as the desktop declares it (core's preview-report.ts, which this branch does not have
// yet): once it is here, these types are its `PreviewReport.Input`, `Result` and `Event`.
export type Refusal = "closed" | "agent" | "private" | "failed"
export type Picked = { label: string; text: string; shot?: { mime: string; dataUrl: string } }
export type PickEvent = { contextId: string } & (
  | { type: "target" | "refused" | "issues" | "shortcut" }
  | { type: "picked"; picked: Picked; more: boolean }
  | { type: "stopped"; reason: "picked" | "user" | Refusal }
)
type PickerApi = {
  previewInspect(
    input: Pick<BrowserAgentInput, "contextId"> & ({ command: "pick"; root?: string } | { command: "stopPick" }),
  ): Promise<{ ok: true } | { ok: false; reason: Refusal }>
  onPreviewInspect(listener: (event: PickEvent) => void): () => void
}

/** The desktop's element picker. Without it an area of the page can still be picked. */
export function pickerApi(): PickerApi | undefined {
  const api = globalThis.window?.api as (Partial<PickerApi> & Record<string, unknown>) | undefined
  const [ask, listen] = [api?.previewInspect, api?.onPreviewInspect]
  return ask && listen ? { previewInspect: ask, onPreviewInspect: listen } : undefined
}
