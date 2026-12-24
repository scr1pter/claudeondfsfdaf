// The conversation's place while its messages are on their way, or when they could not be read. The bars are the ones
// the boards draw for a list that loads (CONCEPT 6). They stand at the bottom, where the newest messages will.
import { VxsButton } from "@vectordevai/ui/signature/recipes/button"
import { createSignal, For, Show } from "solid-js"
import { useLanguage } from "@/context/language"

export function ChatPlace(props: { failed: boolean; centered: boolean; onRetry: () => void }) {
  const language = useLanguage()
  // Once it has failed the button stays while the chat is read again: it has the focus of the person who pressed it.
  const [asked, setAsked] = createSignal(false)
  return (
    <div data-component="vxs-chat-place" data-centered={props.centered ? "" : undefined}>
      <Show
        when={props.failed || asked()}
        fallback={
          <div data-part="bars" role="status" aria-label={language.t("vxs.chatPlace.loading")}>
            <For each={[70, 55, 62, 70, 55, 62]}>{(width) => <i style={{ width: `${width}%` }} />}</For>
          </div>
        }
      >
        <div data-part="failed" role="alert">
          <span>{language.t(props.failed ? "vxs.chatPlace.failed" : "vxs.chatPlace.loading")}</span>
          <VxsButton
            kind="ghost"
            size={24}
            aria-disabled={!props.failed}
            onClick={() => {
              if (!props.failed) return
              setAsked(true)
              props.onRetry()
            }}
          >
            {language.t("vxs.chatPlace.retry")}
          </VxsButton>
        </div>
      </Show>
    </div>
  )
}
