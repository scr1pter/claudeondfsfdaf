// A row that opens another place (Connected tools on the Settings-General and Settings-More boards), and Connected tools
// itself, which the Agents and Playbooks pages both end with.
import { VxsIcon } from "@vectordevai/ui/signature/icon"
import { VxsButton } from "@vectordevai/ui/signature/recipes/button"
import { createResource, createSignal, createUniqueId, lazy, Show, Suspense, type JSX } from "solid-js"
import { useServerSDK } from "@/context/server-sdk"
import { createConnectClient } from "@/features/connect/client"
import { hasDoor, openDoor } from "../../frame/doors"
import { useFrameContext } from "../../frame/frame-context"
import { useSettingsRepository } from "../page-data"
import { SettingsNote, SettingsSection } from "../parts"
import "./link-row.css"

const ConnectedToolsToday = lazy(() => import("./connected-tools-today"))

export function SettingsLinkRow(props: {
  glyph: JSX.Element
  title: string
  description?: string
  /** For a row that opens under itself: whether it is open. */
  open?: boolean
  onOpen: () => void
}) {
  const ctx = useFrameContext()
  const id = createUniqueId()
  return (
    <div data-vxs-link-row="">
      <span data-part="glyph" aria-hidden="true">
        {props.glyph}
      </span>
      <div data-part="words">
        <div id={id} data-part="name">
          {props.title}
        </div>
        <Show when={props.description}>
          <div data-part="meta">{props.description}</div>
        </Show>
      </div>
      <VxsButton kind="ghost" aria-describedby={id} aria-expanded={props.open} onClick={props.onOpen}>
        {ctx.t(props.open ? "vxs.settings.playbooks.tools.close" : "vxs.settings.playbooks.tools.open")}
        <VxsIcon name={props.open ? "chevron-down" : "chevron-right"} size={12} />
      </VxsButton>
    </div>
  )
}

/**
 * Connected tools has its own place; the page keeps one row that says how many there are and opens it. Until that place
 * is built the row opens today's list, with its review settings, under itself.
 */
export function ConnectedToolsLink() {
  const [today, setToday] = createSignal(false)
  const ctx = useFrameContext()
  const sdk = useServerSDK()
  const repository = useSettingsRepository()
  const [members] = createResource(repository, (directory) =>
    createConnectClient(sdk().ensureDirSdkContext(directory).client)
      .list(undefined, AbortSignal.timeout(30_000))
      .catch(() => undefined),
  )
  const counts = () => {
    const list = members.state === "ready" ? members() : undefined
    if (!list) return undefined
    return ctx.t("vxs.settings.playbooks.tools.counts", {
      project: repository()?.split(/[\\/]/).filter(Boolean).at(-1) ?? "",
      count: list.length,
      local: list.filter((member) => member.place === "local").length,
    })
  }
  return (
    <SettingsSection title="vxs.settings.playbooks.tools" description={ctx.t("vxs.settings.playbooks.tools.text")}>
      <SettingsLinkRow
        glyph={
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
            <circle cx="6" cy="12" r="2.5" />
            <circle cx="18" cy="6" r="2.5" />
            <circle cx="18" cy="18" r="2.5" />
            <path d="M8.3 11l7.4-3.8M8.3 13l7.4 3.8" />
          </svg>
        }
        title={ctx.t("vxs.settings.playbooks.tools")}
        description={counts()}
        open={hasDoor("connections") ? undefined : today()}
        onOpen={() => openDoor("connections", {}, () => setToday((open) => !open))}
      />
      <Show when={today()}>
        <Suspense fallback={<SettingsNote live>{ctx.t("vxs.settings.playbooks.tools.loading")}</SettingsNote>}>
          <ConnectedToolsToday directory={repository()} />
        </Suspense>
      </Show>
    </SettingsSection>
  )
}
