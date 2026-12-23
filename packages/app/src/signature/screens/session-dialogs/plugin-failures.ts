// Plugins that did not start. The engine reports each as an error without a session (packages/engine/src/plugin), which
// today's notifications keep but show nowhere; the status popover lists them and says it once in a toast.
import type { Notification } from "@/context/notification"

export type PluginFailure = { plugin: string; message: string; time: number }

/** Whether this is the plugin the configuration names. The engine adds `@latest` to one without a version. */
export const isPlugin = (failure: PluginFailure, name: string) =>
  failure.plugin === name || failure.plugin === `${name}@latest`

const FAILURE = /^(?:Failed to (?:install|load) plugin|Plugin) (\S+?)(?: skipped)?: /

/** The failures in this folder since `since`, the last one of each plugin, oldest first. */
export function pluginFailures(list: readonly Notification[], directory: string, since: number): PluginFailure[] {
  const found = list.flatMap((item) => {
    if (item.type !== "error" || item.directory !== directory || item.time < since) return []
    const data = item.error && "data" in item.error ? item.error.data : undefined
    const message = data && "message" in data && typeof data.message === "string" ? data.message : ""
    const plugin = FAILURE.exec(message)?.[1]
    return plugin ? [{ plugin, message, time: item.time }] : []
  })
  return found.filter((item, index) => found.findLastIndex((other) => other.plugin === item.plugin) === index)
}
