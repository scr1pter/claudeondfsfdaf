// Prompt files outside the repository that changed since the owner last approved them: the engine holds them until the
// owner approves. The question spans Settings, over its list of pages and this page, so it is drawn there.
import { makeEventListener } from "@solid-primitives/event-listener"
import { createEffect, createSignal, For, onCleanup, onMount, Show } from "solid-js"
import { Portal } from "solid-js/web"
import { approval, outcome, refreshes } from "@/components/prompt-trust-model"
import { useServerSDK } from "@/context/server-sdk"
import { useBrain } from "./brain"
import { Action, Diamond } from "./parts"

export function Guard() {
  const brain = useBrain()
  const t = brain.t
  const sdk = useServerSDK()
  const [tick, setTick] = createSignal(0)
  const [open, setOpen] = createSignal(false)
  const [pending, setPending] = createSignal(false)
  // "Keep them off" hides the question for the files it was about; another file or another change asks again.
  const [kept, setKept] = createSignal<string>()
  const [host, setHost] = createSignal<HTMLElement>()
  let marker: HTMLSpanElement | undefined
  let review: HTMLButtonElement | undefined
  const status = brain.read((client) => client.config.promptTrust.get({}, { throwOnError: false }), { tick })
  const files = () => status.value?.files ?? []
  const shown = () => files().length > 0 && kept() !== JSON.stringify(approval(files()))
  const timer: { id?: ReturnType<typeof setTimeout> } = {}
  // One read for a burst of focus changes and events.
  const refresh = () => {
    if (timer.id !== undefined) return
    timer.id = setTimeout(() => {
      timer.id = undefined
      setTick((value) => value + 1)
    }, 300)
  }
  onCleanup(() => clearTimeout(timer.id))
  onCleanup(
    sdk().event.listen((event) => {
      if (refreshes(event.details.type)) refresh()
    }),
  )
  onMount(() => {
    makeEventListener(window, "focus", refresh)
    makeEventListener(document, "visibilitychange", () => {
      if (document.visibilityState === "visible") refresh()
    })
    // The Settings frame has no place for a banner over the page, so this page brings one.
    const body = marker?.closest('[data-vxs-settings="body"]')
    if (!body) return
    const element = document.createElement("div")
    element.dataset.brain = "guard"
    body.prepend(element)
    setHost(element)
    onCleanup(() => element.remove())
  })
  // For the older line over the window, which stays away while this one shows (brain.css).
  createEffect(() => {
    if (!shown() || !host()) return
    document.documentElement.dataset.brainGuard = ""
    onCleanup(() => delete document.documentElement.dataset.brainGuard)
  })
  const approve = async () => {
    const client = brain.client()
    if (!client || pending()) return
    setPending(true)
    const result = await client.config.promptTrust
      .approve({ promptTrustApproval: approval(files()) }, { throwOnError: false })
      .then((answer) => outcome(answer.response?.status ?? 0))
      .catch(() => "failed" as const)
    setPending(false)
    if (result === "approved") brain.say(t("vxs.brain.guard.approved"), true)
    if (result === "changed") brain.fail(t("vxs.brain.guard.changed"))
    if (result === "failed") brain.fail(t("vxs.brain.guard.failed"))
    setTick((value) => value + 1)
    // The question goes away only when it was answered; otherwise the button keeps the focus for another try.
    if (result === "approved") leave()
  }
  const leave = () => document.querySelector<HTMLElement>('[data-brain="tabs"] [aria-selected="true"]')?.focus()
  return (
    <>
      <span ref={(element) => (marker = element)} hidden />
      <Show when={shown() ? host() : undefined}>
        {(mount) => (
          <Portal mount={mount()}>
            <section
              aria-label={t("vxs.brain.guard.title")}
              onKeyDown={(event) => {
                if (event.key !== "Escape" || !open()) return
                event.preventDefault()
                event.stopPropagation()
                setOpen(false)
                review?.focus()
              }}
            >
              <div data-part="line">
                <Diamond />
                <p role="status">
                  {t(files().length === 1 ? "vxs.brain.guard.text.one" : "vxs.brain.guard.text", {
                    count: files().length,
                  })}
                </p>
                <Action
                  ref={(element: HTMLButtonElement) => (review = element)}
                  aria-expanded={open()}
                  onClick={() => setOpen(!open())}
                >
                  {t(open() ? "vxs.brain.guard.hide" : "vxs.brain.guard.review")}
                </Action>
              </div>
              <Show when={open()}>
                <div data-part="files">
                  <ul aria-label={t("vxs.brain.guard.files")}>
                    <For each={files()}>
                      {(file) => (
                        <li>
                          <span data-part="path">{file.path}</span>
                          <span data-part="note">
                            {t(file.fingerprint ? "vxs.brain.guard.new" : "vxs.brain.guard.gone")}
                          </span>
                        </li>
                      )}
                    </For>
                  </ul>
                  <div data-brain="buttons">
                    <Action kind="primary" aria-disabled={pending()} onClick={() => void approve()}>
                      {t(pending() ? "vxs.brain.guard.approving" : "vxs.brain.approve")}
                    </Action>
                    <Action
                      kind="ghost"
                      onClick={() => {
                        setKept(JSON.stringify(approval(files())))
                        leave()
                      }}
                    >
                      {t("vxs.brain.guard.keep")}
                    </Action>
                  </div>
                </div>
              </Show>
            </section>
          </Portal>
        )}
      </Show>
    </>
  )
}
