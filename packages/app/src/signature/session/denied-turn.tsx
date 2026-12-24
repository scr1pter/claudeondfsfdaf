import type { AssistantMessage, Part } from "@vectordevai/sdk/v2"
import { refusal } from "@vectordevai/session-ui/signature/refused"
import { Show } from "solid-js"
import { useLanguage } from "@/context/language"

/**
 * A denied step ends the turn: Vector does not look for a way around the answer. The turn says so where it stopped.
 * `message` is the turn's last one: a reply after the denial means that the turn went on.
 */
export function DeniedTurn(props: { message: AssistantMessage | undefined; parts: Part[] }) {
  const language = useLanguage()
  const denied = () =>
    props.message && !props.message.error
      ? props.parts.flatMap((part) => (part.type === "tool" && refusal(part.state) === "person" ? part.tool : []))[0]
      : undefined
  return (
    <Show when={denied()}>
      {(tool) => (
        <div role="note" data-vxs-denied="">
          {language.t(tool() === "bash" ? "vxs.composer.denied.command" : "vxs.composer.denied.step")}
        </div>
      )}
    </Show>
  )
}
