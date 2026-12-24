import { For, Show, createSignal } from "solid-js"
import { useDialog } from "@vectordevai/ui/context/dialog"
import { Icon } from "@vectordevai/ui/icon"
import { ButtonV2 } from "@vectordevai/ui/v2/button-v2"
import { MenuV2 } from "@vectordevai/ui/v2/menu-v2"
import { CHIP, STICKY } from "@/components/settings-v2/zdr-model"
import type { ZdrChoice } from "@/components/prompt-input/submit"
import { DialogEgressLog } from "@/features/local/egress-log"
import type { ZdrReader } from "./use-zdr"
import { ZdrPopover } from "./zdr-popover"

// The composer's zero data retention chip and banner. The chip shows while zero data retention is on, or for a
// conversation that started under it (which stays under it after it is turned off). It opens what this session sent
// and what was refused, with the network log and Settings behind it, as Vector Local's does. The banner shows while the
// selected model is not Ready: Send is off, and it offers up to three Ready models and Settings.

export function ZdrChip(props: {
  on: boolean
  sticky: boolean
  reader: ZdrReader
  sessionID?: string
  /** The title of a session the network log names, when the app knows it. */
  sessionTitle?: (id: string) => string | undefined
  onSettings: () => void
}) {
  // Dialogs open from here, not from the popover, whose content is gone once it closes.
  const dialog = useDialog()
  const [open, setOpen] = createSignal(false)
  const [trigger, setTrigger] = createSignal<HTMLElement>()
  const copy = () => (props.on ? CHIP : STICKY)
  const show = (view: "log" | "settings") => {
    setOpen(false)
    // A pushed dialog hands the focus back to what had it, and the popover's own item is gone by then.
    trigger()?.focus()
    if (view === "settings") return props.onSettings()
    const client = props.reader.client()
    if (!client) return
    void dialog.push(() => (
      <DialogEgressLog
        view="zdr"
        client={client}
        retainDays={props.reader.status()?.log?.retain_days}
        session={props.sessionID}
        sessionTitle={props.sessionTitle}
      />
    ))
  }
  return (
    <Show when={props.on || props.sticky}>
      <MenuV2 open={open()} onOpenChange={setOpen} gutter={6} modal={false} placement="top-start">
        <MenuV2.Trigger
          type="button"
          ref={setTrigger}
          data-action="prompt-zdr-chip"
          class="flex h-7 shrink-0 items-center gap-1 rounded-[6px] px-2 text-12-medium text-v2-text-text-muted hover:bg-white/[0.06]"
          title={copy().title}
          aria-label={copy().title}
        >
          <Icon name="shield" size="small" />
          <span>{copy().label}</span>
        </MenuV2.Trigger>
        <MenuV2.Portal>
          <ZdrPopover on={props.on} reader={props.reader} sessionID={props.sessionID} onOpen={show} />
        </MenuV2.Portal>
      </MenuV2>
    </Show>
  )
}

export function ZdrBanner(props: {
  message: string
  ready: readonly ZdrChoice[]
  onUse: (model: ZdrChoice) => void
  onSettings?: () => void
}) {
  return (
    <div data-component="zdr-banner" class="flex flex-col gap-1.5 px-3 pt-2 text-12-regular" role="alert">
      <span>{props.message}</span>
      <div class="flex flex-wrap gap-1.5">
        <For each={props.ready.slice(0, 3)}>
          {(model) => (
            <ButtonV2 size="small" variant="outline" data-action="zdr-use-model" onClick={() => props.onUse(model)}>
              {`Use ${model.name}`}
            </ButtonV2>
          )}
        </For>
        <Show when={props.onSettings}>
          {(open) => (
            <ButtonV2 size="small" variant="ghost" data-action="zdr-settings" onClick={() => open()()}>
              Settings
            </ButtonV2>
          )}
        </Show>
      </div>
    </div>
  )
}
