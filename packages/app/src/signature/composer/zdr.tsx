// Zero data retention in the composer (U56.3): the line the model chip's tooltip carries, the chip with what this
// session sent (no board draws it; its menu is today's), and the card under the box while the picked model is refused. What the engine refuses, and holding Send, stay in components/prompt-input.tsx.
// The look is in zdr.css.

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
  // The engine whose log was opened, for as long as it is this chat's.
  const [log, setLog] = createSignal<VectorClient>()
  const title = () => (props.on ? CHIP : STICKY).title
  // An engine from before it kept a network log for zero data retention says nothing about one.
  const kept = () => props.reader.status()?.log
  // Read each time the menu opens, with what was kept from before this Vector started.
  const [events] = createResource(
    () => (open() && kept() ? props.reader.client() : false),
    (client) =>
      client.local.egress
        .list(
          { kept: true, setting: "zdr", ...(props.sessionID ? { session: props.sessionID } : {}) },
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
            <VxsMenuItem data-action="zdr-open-log" onSelect={() => setLog(props.reader.client())}>
              {LOG_TITLE}
            </VxsMenuItem>
          </Show>
          <VxsMenuItem data-action="zdr-open-settings" onSelect={() => props.onSettings()}>
            {language.t("sidebar.settings")}
          </VxsMenuItem>
        </VxsMenuContent>
      </VxsMenu>
      <Show when={log() === props.reader.client() && log()}>
        {(client) => (
          <Suspense>
            <NetworkLogDialog
              view="zdr"
              client={client()}
              session={props.sessionID}
              retainDays={kept()?.retain_days ?? 30}
              onClose={() => setLog(undefined)}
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
