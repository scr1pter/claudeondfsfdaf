// What the startup screens work out before they draw. These screens show when other parts have failed, so nothing here
// may throw, and nothing here needs a provider.
import { readSignatureMirror } from "@/signature/flag"
import type { UpdaterState } from "@/updater"
import { shortWithoutSecrets } from "@/utils/without-secrets"

/**
 * Whether the Signature shell is on, for a page drawn after the settings provider has gone. That provider takes
 * html[data-shell] away with it, so the saved mirror answers too.
 */
export function startupSignature(
  shell = typeof document === "undefined" ? undefined : document.documentElement.dataset.shell,
  saved = readSignatureMirror(),
) {
  return shell === "signature" || saved
}

/** `read()`, or the fallback when it throws. A thrown value can be anything, also one that throws when it is read. */
export function safely<T>(read: () => T, fallback: T): T {
  try {
    return read()
  } catch {
    return fallback
  }
}

/** The error as text for the details box. */
export function crashDetails(format: () => string, unreadable: string) {
  return safely(() => shortWithoutSecrets(format()), unreadable)
}

/** The update button: today's page installs what is ready, and otherwise checks. None where updates are turned off. */
export function updateButton(state: UpdaterState | undefined) {
  if (!state || state.status === "disabled") return undefined
  if (state.status === "ready") return { run: "install" as const, version: state.version }
  if (state.status === "checking" || state.status === "downloading" || state.status === "installing")
    return { run: "wait" as const, label: `settings.updates.action.${state.status}` as const }
  return { run: "check" as const, latest: state.status === "up-to-date" }
}
