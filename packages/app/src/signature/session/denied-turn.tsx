import type { AssistantMessage, Part } from "@vectordevai/sdk/v2"
import { refusal } from "@vectordevai/session-ui/signature/refused"
import { Show } from "solid-js"
import { useLanguage } from "@/context/language"

/** Whether a turn's error is only the answer Deny, as it is when Vector asks whether to go on repeating itself. */
export const deniedError = (text: string) => refusal({ status: "error", error: text }) === "person"

/**
 * A denied step ends the turn: Vector does not look for a way around the answer. The turn says so where it stopped.
 * `message` is the turn's last one: a reply after the denial means that the turn went on. So does `next`, the message
 * after the turn, when it is the engine's own: a denied step that also filled the context is followed by a compaction.
 */
export function DeniedTurn(props: { message: AssistantMessage | undefined; parts: Part[]; next: Part[] }) {
  const language = useLanguage()
  const denied = () =>
    props.message && !props.message.error && !props.next.some((part) => part.type === "compaction" && part.auto)
      ? props.parts.flatMap((part) => (part.type === "tool" && refusal(part.state) === "person" ? part.tool : []))[0]
      : undefined
  return (
    <Show when={denied()}>
      {(tool) => (
        <DeniedLine text={language.t(tool() === "bash" ? "vxs.composer.denied.command" : "vxs.composer.denied.step")} />
      )}
    </Show>
  )
}

export function DeniedLine(props: { text: string }) {
  return (
    <div role="note" data-vxs-denied="">
      {props.text}
    </div>
  )
}
