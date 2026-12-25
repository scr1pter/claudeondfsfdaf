import type { VectorClient } from "@vectordevai/sdk/v2/client"
import { makeEventListener } from "@solid-primitives/event-listener"
import { ButtonV2 } from "@vectordevai/ui/v2/button-v2"
import { createEffect, createSignal, For, on, onCleanup, onMount, Show } from "solid-js"
import { useLanguage } from "@/context/language"
import { showToast } from "@/utils/toast"
import { approval, outcome, refreshes, type HeldFile } from "./prompt-trust-model"

/** The server the files are held on, about the folder its client was made for. */
type Target = {
  client: VectorClient
  listen: (fn: (event: { details?: { type?: string } }) => void) => () => void
}
type Status = { target?: Target; held: readonly string[]; files: readonly HeldFile[] }
const NONE: Status = { held: [], files: [] }

/**
 * Prompt files outside the repository (global agents, commands, skills, plugins, AGENTS.md and the prompt settings of
 * global config) that changed since the owner last approved them are held: the engine does not load them until the owner
 * approves. This says so above the workspace, lists the files, and Approve loads exactly those, as they were listed,
 * from the instance's next start: a file held or changed after the list was read is not approved unseen. Nothing shows
 * when nothing is held, or when the server does not answer (an older engine, or an invited guest).
 *
 * The hold is worked out at every instance start, and a file changed in another editor is held at the next prompt, so
 * the list is read again when the window comes back, when an instance reloads, and when the server reconnects.
 *
 * A new `target` is another server or folder. What the last one answered is not shown for it, nor approved on it.
 */
export function PromptTrustBanner(props: {
  target: () => Target | undefined
  /** What lies over the bar's start, as a CSS length: the sidebar, or the buttons that stand in for a hidden one. */
  left: string
}) {
  const language = useLanguage()
  const [open, setOpen] = createSignal(false)
  const [pending, setPending] = createSignal<Target>()
  const [answer, setAnswer] = createSignal(NONE)
  const status = () => (answer().target === props.target() ? answer() : NONE)
  // Only the newest read counts. While a move to another page is loading, the window can still ask the old target. Not a
  // resource: that would take such an answer for the new target's, and a server that takes its time would suspend the app.
  const reads = { last: 0 }
  const read = async () => {
    const target = props.target()
    const turn = ++reads.last
    if (!target) return
    const next = await target.client.config.promptTrust
      .get()
      .then((result): Status => ({ held: result.data?.held ?? [], files: result.data?.files ?? [], target }))
      .catch(() => NONE)
    if (turn === reads.last) setAnswer(next)
  }

  const approving = () => pending() !== undefined && pending() === props.target()

  // One read for a burst of focus changes and events.
  const timer: { id?: ReturnType<typeof setTimeout> } = {}
  const refresh = () => {
    if (timer.id !== undefined) return
    timer.id = setTimeout(() => {
      timer.id = undefined
      void read()
    }, 300)
  }
  onMount(() => {
    makeEventListener(window, "focus", refresh)
    makeEventListener(document, "visibilitychange", () => {
      if (document.visibilityState === "visible") refresh()
    })
  })
  createEffect(
    on(props.target, (target) => {
      void read()
      if (!target) return
      onCleanup(
        target.listen((event) => {
          if (refreshes(event.details?.type)) refresh()
        }),
      )
    }),
  )
  onCleanup(() => clearTimeout(timer.id))

  const approve = async () => {
    const shown = status()
    if (!shown.target || pending() === shown.target) return
    setPending(shown.target)
    const result = await shown.target.client.config.promptTrust
      .approve({ promptTrustApproval: approval(shown.files) })
      .then((response) => outcome(response.response.status))
      .catch(() => "failed" as const)
    setPending((target) => (target === shown.target ? undefined : target))
    if (result === "changed") showToast({ title: language.t("promptTrust.banner.changed") })
    if (result === "failed") showToast({ title: language.t("promptTrust.banner.failed") })
    await read()
  }

  return (
    <Show when={status().held.length > 0 ? status().held : undefined}>
      {(files) => (
        <div
          class="flex w-full flex-col gap-1.5 border-b border-amber-400/20 bg-amber-400/[0.08] px-4 py-2 text-12-regular text-[#f4f4f5]"
          style={{ "padding-left": `calc(${props.left} + 16px)` }}
          role="status"
          aria-live="polite"
          data-component="prompt-trust-banner"
        >
          <div class="flex items-center gap-3">
            <span class="font-medium">{language.t("promptTrust.banner.title")}</span>
            <span class="min-w-0 flex-1 text-white/70">
              {files().length === 1
                ? language.t("promptTrust.banner.description.one")
                : language.t("promptTrust.banner.description.other", { count: files().length })}
            </span>
            <ButtonV2 variant="ghost" size="small" onClick={() => setOpen(!open())} aria-expanded={open()}>
              {language.t("promptTrust.banner.files")}
            </ButtonV2>
            <ButtonV2 variant="contrast" size="small" disabled={approving()} onClick={approve}>
              {approving() ? language.t("promptTrust.banner.approving") : language.t("promptTrust.banner.approve")}
            </ButtonV2>
          </div>
          <Show when={open()}>
            <ul class="flex flex-col gap-0.5 font-mono text-white/70">
              <For each={files()}>{(file) => <li class="truncate select-text">{file}</li>}</For>
            </ul>
          </Show>
        </div>
      )}
    </Show>
  )
}
