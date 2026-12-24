// What Inspect asks of the desktop app: the page's console and requests, and the picker that runs in the page.
import type { PreviewReport } from "@vectordevai/core/preview-report"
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

export type Refusal = PreviewReport.Refusal
export type Picked = PreviewReport.Picked
type PickerApi = {
  previewInspect(input: PreviewReport.Input): Promise<PreviewReport.Result>
  onPreviewInspect(listener: (event: PreviewReport.Event) => void): () => void
}

/** The desktop's element picker. Without it an area of the page can still be picked. */
export function pickerApi(): PickerApi | undefined {
  const api = globalThis.window?.api as (Partial<PickerApi> & Record<string, unknown>) | undefined
  const [ask, listen] = [api?.previewInspect, api?.onPreviewInspect]
  return ask && listen ? { previewInspect: ask, onPreviewInspect: listen } : undefined
}
