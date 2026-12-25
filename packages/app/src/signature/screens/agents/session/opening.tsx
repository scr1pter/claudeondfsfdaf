// The workspace route before its record loads, or after loading it failed (AgentDashboard view=opening). A poll clears
// the window's error a moment after it is set, so the card keeps the message until Retry or the record arrives.
import { VxsButton } from "@vectordevai/ui/signature/recipes/button"
import { createEffect, createSignal, onCleanup, onMount } from "solid-js"
import { giveToBox } from "../../../composer/keep-keyboard"
import { useFrameContext } from "../../../frame/frame-context"
import type { InstalledAgentHost } from "./host"

export function OpeningCard(props: { id: string; host: InstalledAgentHost; onBack: () => void }) {
  const ctx = useFrameContext()
  const [error, setError] = createSignal("")
  createEffect(() => {
    const message = props.host.error()
    if (message) setError(message.replace(/^Error invoking remote method '[^']*': (?:Error: )?/, ""))
  })
  // The window starts loading before this card is on the page, and its poll can clear a failure in between.
  onMount(() => void props.host.read(props.id))
  // Retry goes with the card once the agent is there, and the keyboard with it: the agent's message box takes it. Not
  // after a tap, which must not bring up a phone's keyboard.
  let retry: HTMLButtonElement | undefined
  onCleanup(() => {
    if (!retry?.matches(":focus-visible")) return
    requestAnimationFrame(() => {
      if (document.activeElement !== document.body) return
      giveToBox(document.querySelector<HTMLElement>('[data-vxs-agent="composer"] textarea'))
    })
  })
  return (
    <section
      data-vxs-agent="opening"
      data-vector-external-agent-workspace-loading
      data-workspace-id={props.id}
      aria-label={ctx.t("vxs.agentSession.main")}
    >
      <div data-slot="card" role="group" aria-labelledby="vxs-agent-opening">
        <span data-slot="tile" aria-hidden="true">
          <svg
            width="16"
            height="16"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            stroke-width="1.75"
            stroke-linecap="round"
            stroke-linejoin="round"
          >
            <rect x="7" y="7" width="10" height="10" rx="2.5" />
            <path d="M10 3.5V7M14 3.5V7M10 17v3.5M14 17v3.5M3.5 10H7M3.5 14H7M17 10h3.5M17 14h3.5" />
          </svg>
        </span>
        <h1 id="vxs-agent-opening">{ctx.t("vxs.agentSession.opening")}</h1>
        <p role={error() ? "alert" : "status"}>{error() || ctx.t("vxs.agentSession.opening.detail")}</p>
        <div data-slot="actions">
          <VxsButton kind="secondary" title={ctx.t("vxs.agentSession.opening.back.tip")} onClick={() => props.onBack()}>
            {ctx.t("vxs.agentSession.opening.back")}
          </VxsButton>
          <VxsButton
            ref={retry}
            kind="primary"
            title={ctx.t("vxs.agentSession.opening.retry.tip")}
            onClick={() => {
              setError("")
              void props.host.read(props.id)
            }}
          >
            {ctx.t("vxs.agentSession.opening.retry")}
          </VxsButton>
        </div>
      </div>
    </section>
  )
}
