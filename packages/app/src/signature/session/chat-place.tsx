// The conversation's place while its messages are on their way, or when they could not be read. The bars are the ones
// the boards draw for a list that loads (CONCEPT 6). They stand at the bottom, where the newest messages will.
import { VxsButton } from "@vectordevai/ui/signature/recipes/button"
import { For, Show } from "solid-js"
import { useLanguage } from "@/context/language"

export function ChatPlace(props: { failed: boolean; centered: boolean; onRetry: () => void }) {
  const language = useLanguage()
  return (
    <div data-component="vxs-chat-place" data-centered={props.centered ? "" : undefined}>
      <Show
        when={props.failed}
        fallback={
          <div data-part="bars" role="status" aria-label={language.t("vxs.chatPlace.loading")}>
            <For each={[70, 55, 62, 70, 55, 62]}>{(width) => <i style={{ width: `${width}%` }} />}</For>
          </div>
        }
      >
        <div data-part="failed" role="alert">
          <span>{language.t("vxs.chatPlace.failed")}</span>
          <VxsButton kind="ghost" size={24} onClick={() => props.onRetry()}>
            {language.t("vxs.chatPlace.retry")}
          </VxsButton>
        </div>
      </Show>
    </div>
  )
}
