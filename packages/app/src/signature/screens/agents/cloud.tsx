// A cloud session that waits for a person, opened from its card or row. Control links exist only during a take-over, so
// a live view alone would leave them watching. Taking over pauses the agent: it starts from its own button, never from
// the card. The rules are the Tasks screen's (screens/tasks/cloud-cards.tsx).
import { VxsButton } from "@vectordevai/ui/signature/recipes/button"
import { VxsDialog, VxsDialogBody, VxsDialogFooter, VxsDialogHeader } from "@vectordevai/ui/signature/recipes/dialog"
import { createSignal, Show } from "solid-js"
import { useLanguage } from "@/context/language"
import { usePlatform, type HostedPlatform } from "@/context/platform"
import { useServer } from "@/context/server"
import { useHostedControls } from "@/features/cloud/hosted/hosted-composer"
import { chatOf, loadHostedLinks } from "@/features/cloud/hosted/hosted-link"
import {
  handoffLine,
  hostedErrorText,
  sessionControls,
  sessionLine,
  takeoverLine,
  type HostedSession,
} from "@/features/cloud/hosted/hosted-model"

type Answer = { ok: true } | { ok: false; status?: number; code?: string; message: string }

/** Watching is not enough for these: the person has to act, or already has control. */
export const needsControl = (session: HostedSession) => Boolean(session.handoff) || session.state === "takeover"

export function CloudDialog(props: {
  session: HostedSession
  name: string
  hosted: HostedPlatform
  /** Reads the sessions again after something changed. */
  onChanged: () => Promise<unknown>
  onClose: () => void
}) {
  const language = useLanguage()
  const t = language.t
  const [busy, setBusy] = createSignal(false)
  const [notice, setNotice] = createSignal<{ text: string; error?: boolean }>()
  const controls = () => sessionControls(props.session)
  const platform = usePlatform()
  const server = useServer()
  loadHostedLinks()
  // What is typed into the computer goes to it, so zero data retention of the run's own conversation is asked first, as
  // on the Tasks screen. Without a conversation this computer knows, the server on screen says it.
  const driving = useHostedControls({
    platform,
    live: () => [props.session],
    chat: (run, here = { server: server.key, session: undefined }) =>
      (run === undefined ? undefined : chatOf(run)) ?? here,
  })
  const held = () => (controls().control ? driving.held(props.session.id) : undefined)
  const act = async (done: string, run: () => Promise<Answer>) => {
    if (busy()) return
    setBusy(true)
    setNotice(undefined)
    const answer = await run().catch((): Answer => ({ ok: false, message: t("vxs.tasks.cloud.unreachable") }))
    if (!answer.ok) setNotice({ text: hostedErrorText(answer), error: true })
    if (answer.ok && done) setNotice({ text: done })
    await props.onChanged()
    setBusy(false)
  }
  const view = (mode: "view" | "control") => driving.open(props.session, mode)
  return (
    <VxsDialog open width={480} onOpenChange={(open) => !open && props.onClose()}>
      <VxsDialogHeader
        title={t(props.session.state === "takeover" ? "vxs.agents.cloud.control" : "vxs.agents.cloud", {
          name: props.name,
        })}
        description={takeoverLine(props.session) ?? handoffLine(props.session.handoff) ?? sessionLine(props.session)}
        closeLabel={t("vxs.agents.cloud.close")}
      />
      <VxsDialogBody>
        <Show when={held()}>{(line) => <p data-vxs-agents="finding">{line()}</p>}</Show>
        <Show when={notice()}>
          {(shown) => (
            <p data-vxs-agents="finding" role={shown().error ? "alert" : "status"}>
              {shown().text}
            </p>
          )}
        </Show>
      </VxsDialogBody>
      <VxsDialogFooter>
        <Show when={controls().watch}>
          <VxsButton kind="secondary" disabled={busy()} onClick={() => void act("", () => view("view"))}>
            {t("vxs.tasks.cloud.watch")}
          </VxsButton>
        </Show>
        <Show when={controls().takeover}>
          <VxsButton
            kind="primary"
            disabled={busy()}
            onClick={() =>
              void act(t("vxs.tasks.cloud.tookOver"), async () => {
                const refused = await driving.ask(props.session.id)
                if (refused) return { ok: false, message: refused }
                const answer = await props.hosted.request({ kind: "takeover", id: props.session.id })
                return answer.ok ? view("control") : answer
              })
            }
          >
            {t("vxs.tasks.cloud.takeOver")}
          </VxsButton>
        </Show>
        <Show when={controls().control}>
          <VxsButton kind="secondary" disabled={busy()} onClick={() => void act("", () => view("control"))}>
            {t(held() ? "vxs.tasks.cloud.watch" : "vxs.tasks.cloud.openControl")}
          </VxsButton>
        </Show>
        <Show when={controls().release}>
          <VxsButton
            kind="primary"
            disabled={busy()}
            onClick={() =>
              void act(t("vxs.tasks.cloud.gaveBack"), () =>
                props.hosted.request({ kind: "release", id: props.session.id }),
              )
            }
          >
            {t("vxs.tasks.cloud.giveBack")}
          </VxsButton>
        </Show>
      </VxsDialogFooter>
    </VxsDialog>
  )
}
