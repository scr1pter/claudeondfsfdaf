import { VxsIcon } from "@vectordevai/ui/signature/icon"
import { VxsIconButton } from "@vectordevai/ui/signature/recipes/icon-button"
import { createSignal, onCleanup, Show } from "solid-js"
import { useLanguage } from "@/context/language"
import { showToast } from "@/utils/toast"

/** Copies `text()` and shows a check for a moment. `name` and `done` are what a screen reader hears before and after. */
export function CopyButton(props: { text: () => string; name: string; done?: string; slot?: string }) {
  const language = useLanguage()
  const [copied, setCopied] = createSignal(false)
  let timer: ReturnType<typeof setTimeout> | undefined
  onCleanup(() => clearTimeout(timer))
  const copy = async () => {
    const ok = await navigator.clipboard?.writeText(props.text()).then(
      () => true,
      () => false,
    )
    if (!ok)
      return void showToast({
        title: language.t("vxs.agentSession.copy.failed"),
        description: language.t("vxs.agentSession.copy.failed.detail"),
      })
    setCopied(true)
    clearTimeout(timer)
    timer = setTimeout(() => setCopied(false), 2_000)
  }
  return (
    <VxsIconButton
      data-slot={props.slot}
      label={copied() ? (props.done ?? language.t("vxs.agentSession.copied")) : props.name}
      title={language.t(copied() ? "vxs.agentSession.copied" : "vxs.agentSession.copy")}
      onClick={() => void copy()}
    >
      <Show when={copied()} fallback={<CopyGlyph />}>
        <VxsIcon name="check" size={14} />
      </Show>
    </VxsIconButton>
  )
}

const CopyGlyph = () => (
  <svg
    width="14"
    height="14"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    stroke-width="1.75"
    stroke-linecap="round"
    stroke-linejoin="round"
    aria-hidden="true"
  >
    <rect x="8.5" y="8.5" width="11" height="11" rx="2" />
    <path d="M15.5 8.5V6.5a2 2 0 0 0-2-2h-7a2 2 0 0 0-2 2v7a2 2 0 0 0 2 2h2" />
  </svg>
)

/** The boards' disclosure arrow: 12 px, turned a quarter while its row is open. */
export const RowArrow = () => (
  <svg
    data-slot="arrow"
    width="12"
    height="12"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    stroke-width="1.75"
    stroke-linecap="round"
    stroke-linejoin="round"
    aria-hidden="true"
  >
    <path d="M9.5 6l6 6-6 6" />
  </svg>
)

/** Why the last action on the agent failed, beside the box and buttons it was taken with. */
export function Problem(props: { text: string | undefined }) {
  return (
    <Show when={props.text}>
      {(text) => (
        <p data-vxs-agent="problem" role="alert">
          {text()}
        </p>
      )}
    </Show>
  )
}
