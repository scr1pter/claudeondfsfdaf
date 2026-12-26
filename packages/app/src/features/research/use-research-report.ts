import { createMemo, createResource, createSignal } from "solid-js"
import type { ToolProps } from "@vectordevai/session-ui/message-part"
import { useSDK } from "@/context/sdk"
import { useSync } from "@/context/sync"
import { readSignatureMirror } from "@/signature/flag"
import { showToast } from "@/utils/toast"
import { downloadResearch, type ReportFormat } from "./report-download"
import { keepFormatChanges, ownerOnly, reportPath } from "./research-model"
import { gone } from "./use-research-run"

/** The run behind a research_report row and what its card can do with it. Both looks of the card use it. */
export function useResearchReport(props: ToolProps) {
  const sdk = useSDK()
  const sync = useSync()
  const [version, setVersion] = createSignal(0)
  const [busy, setBusy] = createSignal(false)
  const runID = () => (typeof props.metadata.runID === "string" ? props.metadata.runID : undefined)
  // Only the newest version of a run's report draws the card; calling research_report again saved a new one.
  const latest = createMemo(() => {
    const id = runID()
    if (!id || !props.sessionID) return true
    const versions = (sync().data.message?.[props.sessionID] ?? []).flatMap((message) =>
      (sync().data.part?.[message.id] ?? []).flatMap((part) =>
        part.type === "tool" &&
        part.tool === "research_report" &&
        part.state.status === "completed" &&
        part.state.metadata?.runID === id &&
        typeof part.state.metadata?.version === "number"
          ? [part.state.metadata.version as number]
          : [],
      ),
    )
    return versions.length === 0 || (props.metadata.version ?? 0) >= Math.max(...versions)
  })
  const [detail] = createResource(
    () => {
      const id = runID()
      if (!id || props.status !== "completed" || props.metadata.refused || !latest()) return false
      return { runID: id, version: version(), client: sdk().client }
    },
    (input) => input.client.memory.research.get({ runID: input.runID }, { throwOnError: false }),
  )
  const data = () => detail.latest?.data
  const guest = () => ownerOnly(detail.latest?.response?.status)
  const act = async <T>(run: () => Promise<T>, done: string | ((result: T) => string)) => {
    if (busy()) return
    setBusy(true)
    const ok = await run().then(
      (result) => ({ title: typeof done === "string" ? done : done(result) }),
      (error: unknown) => {
        showToast({
          title: "That did not work",
          description: error instanceof Error ? error.message : String(error),
          variant: "error",
        })
        return undefined
      },
    )
    setBusy(false)
    if (!ok) return
    // The boards say it in one line with a check. A path is kept in the card, which stays until it is read.
    showToast({ ...ok, variant: typeof done === "string" && readSignatureMirror() ? "success" : undefined })
    setVersion((value) => value + 1)
  }

  const download = (format: ReportFormat) =>
    act(async () => {
      const id = runID()
      if (!id) return
      const run = data()?.run
      await downloadResearch(sdk().client, {
        runID: id,
        question: run?.question ?? "research",
        created: run?.created_at ?? Date.now(),
        format,
      })
    }, "Exported the research")

  const keep = () => {
    const id = runID()
    if (!id) return
    void act(() => sdk().client.memory.research.keep({ runID: id }), "Kept the research in your brain")
  }

  const save = () => {
    const run = data()?.run
    if (!run) return
    // Another repository can be opened before the export answers.
    const from = sdk()
    const wanted = reportPath(run.question, run.created_at)
    // The same question on the same day has the same name, and the person can have edited what was saved: a file that
    // holds something else is left alone. One that is not there reads as empty.
    const free = async (content: string, turn = 1): Promise<string> => {
      const path = turn === 1 ? wanted : wanted.replace(/\.md$/, `-${turn}.md`)
      const there = (await from.client.file.read({ directory: from.directory, path })).data
      if (there?.type === "text" && (!there.content || there.content === content)) return path
      if (turn === 50) throw new Error("There are too many reports with this name in .vector/research.")
      return free(content, turn + 1)
    }
    void act(
      async () => {
        const result = await from.client.memory.research.export({ runID: run.id, format: "markdown" })
        const body: unknown = result.data
        const content = typeof body === "string" ? body : JSON.stringify(body, null, 2)
        const path = await free(content)
        await from.client.file.write({ directory: from.directory, path, content })
        return `Saved to ${path}`
      },
      (path) => path,
    )
  }

  const keepFormat = () =>
    void act(async () => {
      const client = sdk().client
      const listed = await client.memory.list({ scope: "personal", filter: "active" })
      const changes = keepFormatChanges(listed.data?.entries ?? [], data()?.run.plan?.format)
      if (changes.create) await client.memory.create({ kind: "preference", scope: "personal", text: changes.create })
      if (changes.update) await client.memory.update({ memoryID: changes.update.id, text: changes.update.text })
      await Promise.all(changes.supersede.map((change) => client.memory.update(change)))
    }, "Vector will keep this format for research")

  const forget = () => {
    const id = runID()
    if (!id) return Promise.resolve()
    return act(() => sdk().client.memory.research.forget({ runID: id }), "Forgot this research")
  }

  return {
    runID,
    data,
    guest,
    busy,
    /** The report was saved once, and its run is no longer in the store. */
    forgotten: () => !detail.loading && gone(detail.latest?.error),
    download: (format: ReportFormat) => void download(format),
    keep,
    save,
    keepFormat,
    forget,
  }
}
