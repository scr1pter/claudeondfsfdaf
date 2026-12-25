// The Playbooks list and its installer, shared by today's Workflows card and the Signature Playbooks page.
import { createResource, createSignal } from "solid-js"
import { useServerSDK } from "@/context/server-sdk"
import { useLanguage } from "@/context/language"
import { formatServerError } from "@/utils/server-errors"

export function usePlaybooks() {
  const sdk = useServerSDK()
  const language = useLanguage()
  const [problem, setProblem] = createSignal<string>()
  const [busy, setBusy] = createSignal<string>()
  // The installed file the next press replaces. It may hold the person's own changes, and no copy is kept of it.
  const [asked, setAsked] = createSignal<string>()
  const [entries, { refetch }] = createResource(() => sdk().client, async (client) => {
    setProblem(undefined)
    return client.experimental.playbooks.list(undefined, { throwOnError: true }).then((answer) => answer.data)
      .catch((error) => { setProblem(formatServerError(error, language.t)); return undefined })
  })
  type Entry = NonNullable<ReturnType<typeof entries>>[number]
  const install = async (entry: Entry) => {
    if (busy()) return
    const answered = asked() === entry.name
    setAsked(entry.installed && !answered ? entry.name : undefined)
    if (asked()) return
    setBusy(entry.name)
    setProblem(undefined)
    try {
      await sdk().client.experimental.playbooks.install({ name: entry.name, version: entry.version,
        sha256: entry.sha256, replace: entry.installed }, { throwOnError: true })
      await refetch()
    } catch (error) { setProblem(formatServerError(error, language.t)) }
    finally { setBusy(undefined) }
  }
  return { entries, refetch, problem, busy, asked, install }
}
