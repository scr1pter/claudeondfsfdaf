// Zero data retention in the composer (U56.3): the line the model chip's tooltip carries, the chip with what this
// session sent (no board draws it; its menu is today's), and the card under the box while the picked model is refused.
import type { VectorClient } from "@vectordevai/sdk/v2/client"
import { For, Show, Suspense, createResource, createSignal, createUniqueId, lazy } from "solid-js"
import { VxsIcon } from "@vectordevai/ui/signature/icon"
import { VxsButton } from "@vectordevai/ui/signature/recipes/button"
import { VxsMenu, VxsMenuContent, VxsMenuItem, VxsMenuTrigger } from "@vectordevai/ui/signature/recipes/menu"
import { VxsTooltip } from "@vectordevai/ui/signature/recipes/tooltip"
import type { ZdrChoice } from "@/components/prompt-input/submit"
import { CHIP, STICKY, TITLE, logCounts } from "@/components/settings-v2/zdr-model"
import { useLanguage } from "@/context/language"
import { LOG_TITLE } from "@/features/local/local-model"
import type { ZdrReader } from "@/features/zdr/use-zdr"
import { held } from "@/utils/resource"
import { curly } from "../settings/curly"

const NetworkLogDialog = lazy(() =>
  import("../settings/pages/local-dialogs").then((module) => ({ default: module.NetworkLogDialog })),
)

/** The model chip's extra line: zero data retention is on, or this conversation stays under it after it is turned off. */
export function zdrNote(on: boolean, sticky: boolean) {
  if (on) return CHIP.title
  return sticky ? STICKY.title : undefined
}

export type Retention = {
  /** On now; otherwise this conversation started under it and stays under it. */
  on: boolean
  reader: ZdrReader
  sessionID?: string
  onSettings: () => void
}

/** What this session sent and what was refused, the network log with it, and Settings. */
export function RetentionChip(props: Retention) {
  const language = useLanguage()
  const about = createUniqueId()
  const [open, setOpen] = createSignal(false)
  // The engine and the session whose log was opened, for as long as both are this chat's.
  const [opened, setOpened] = createSignal<{ client: VectorClient; session?: string }>()
  const log = () => {
    const current = opened()
    return current?.client === props.reader.client() && current?.session === props.sessionID ? current : undefined
  }
  const title = () => (props.on ? CHIP : STICKY).title
  // An engine from before it kept a network log for zero data retention says nothing about one.
  const kept = () => props.reader.status()?.log
  // Read each time the menu opens, with what was kept from before this Vector started.
  const [events] = createResource(
    () => {
      const client = open() && kept() ? props.reader.client() : undefined
      return client && { client, session: props.sessionID }
    },
    (asked) =>
      asked.client.local.egress
        .list(
          { kept: true, setting: "zdr", ...(asked.session ? { session: asked.session } : {}) },
          { throwOnError: false },
        )
        .then((result) => result.data)
        .catch(() => undefined),
  )
  return (
    <>
      <VxsMenu placement="top-end" modal={false} open={open()} onOpenChange={setOpen}>
        <VxsTooltip label={title()} placement="top">
          <VxsMenuTrigger
            type="button"
            data-component="vxs-chip"
            data-kind="blend"
            data-chip="retention"
            data-action="prompt-zdr-chip"
            aria-label={title()}
          >
            <span data-slot="glyph" aria-hidden="true">
              <VxsIcon name="shield" size={14} />
            </span>
          </VxsMenuTrigger>
        </VxsTooltip>
        <VxsMenuContent data-vxs-chips="retention" width={280} label={TITLE} aria-describedby={about}>
          <div id={about} data-slot="about">
            <strong>{TITLE}</strong>
            <span>{title()}</span>
            <Show when={kept()}>
              <span data-slot="counts" role="status">
                {events.loading
                  ? language.t("vxs.composer.zdr.reading")
                  : curly(logCounts(held(events), props.sessionID !== undefined))}
              </span>
            </Show>
          </div>
          <Show when={kept()}>
            <VxsMenuItem
              data-action="zdr-open-log"
              onSelect={() => {
                const client = props.reader.client()
                if (client) setOpened({ client, session: props.sessionID })
              }}
            >
              {LOG_TITLE}
            </VxsMenuItem>
          </Show>
          <VxsMenuItem data-action="zdr-open-settings" onSelect={() => props.onSettings()}>
            {language.t("sidebar.settings")}
          </VxsMenuItem>
        </VxsMenuContent>
      </VxsMenu>
      <Show when={log()}>
        {(log) => (
          <Suspense>
            <NetworkLogDialog
              view="zdr"
              client={log().client}
              session={log().session}
              retainDays={kept()?.retain_days ?? 30}
              onClose={() => setOpened(undefined)}
            />
          </Suspense>
        )}
      </Show>
    </>
  )
}

/** Why nothing was sent, up to three Ready models to use instead, and Settings. */
export function SignatureZdrCard(props: {
  message: string
  ready: readonly ZdrChoice[]
  onUse: (model: ZdrChoice) => void
  onSettings: () => void
}) {
  const language = useLanguage()
  return (
    <div role="alert" data-component="zdr-banner" data-vxs-composer="zdr">
      <span data-slot="glyph" aria-hidden="true">
        <VxsIcon name="diamond" size={12} />
      </span>
      <div data-slot="body">
        <span data-slot="text">{props.message}</span>
        <div data-slot="actions">
          <For each={props.ready}>
            {(model) => (
              <VxsButton size={24} data-action="zdr-use-model" onClick={() => props.onUse(model)}>
                <span data-slot="label" title={model.name}>
                  {language.t("vxs.composer.zdr.use", { name: model.name })}
                </span>
              </VxsButton>
            )}
          </For>
          <VxsButton kind="ghost" size={24} data-action="zdr-settings" onClick={() => props.onSettings()}>
            {language.t("sidebar.settings")}
          </VxsButton>
        </div>
      </div>
    </div>
  )
}
