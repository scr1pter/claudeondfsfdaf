// Plugins that did not start. The engine reports each as an error without a session (packages/engine/src/plugin), which
// the notifications say in a toast and the status popover lists.
import type { Notification } from "@/context/notification"

export type PluginFailure = { plugin: string; message: string; time: number }

/**
 * Whether this is the plugin the configuration names. The engine reports `name@version`: `latest` for a package
 * without one, nothing after the `@` for one from GitHub or a URL, and no `npm:` in front.
 */
export const isPlugin = (failure: PluginFailure, name: string) => {
  const plain = name.replace(/^npm:/, "")
  return [name, plain, `${plain}@latest`, `${plain}@`].includes(failure.plugin)
}

const FAILURE = /^(?:Failed to (?:install|load) plugin|Plugin) (.+?)(?: skipped)?: /

/** Whether an error's text says that a plugin did not start. */
export const isPluginFailure = (message: string) => FAILURE.test(message)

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
