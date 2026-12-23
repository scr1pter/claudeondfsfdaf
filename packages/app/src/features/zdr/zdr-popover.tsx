import { Show, createResource, createUniqueId } from "solid-js"
import { MenuV2 } from "@vectordevai/ui/v2/menu-v2"
import { CHIP, STICKY, TITLE, logCounts } from "@/components/settings-v2/zdr-model"
import { LOG_TITLE } from "@/features/local/local-model"
import type { ZdrReader } from "./use-zdr"
import "./zdr-popover.css"

// What the composer's zero data retention chip opens: what the network log has of this session, sent and refused, its
// subagents and helpers included, read each time it opens, with what was logged before this Vector started. Its items
// open the log for this session, and Settings.

export function ZdrPopover(props: {
  on: boolean
  reader: ZdrReader
  sessionID?: string
  /** Opens the network log or the settings, from an owner that outlives the popover. */
  onOpen: (view: "log" | "settings") => void
}) {
  const about = createUniqueId()
  // An engine from before it kept a network log for zero data retention says nothing about one.
  const kept = () => props.reader.status()?.log !== undefined
  const [events] = createResource(
    () => (kept() ? props.reader.client() : false),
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
    <MenuV2.Content aria-describedby={about} class="zdr-popover">
      <div id={about} data-slot="zdr-popover-about">
        <strong>{TITLE}</strong>
        <span>{(props.on ? CHIP : STICKY).title}</span>
        <Show when={kept()}>
          <span data-slot="zdr-popover-counts">
            {events.loading ? "Reading the network log…" : logCounts(events(), props.sessionID !== undefined)}
          </span>
        </Show>
      </div>
      <MenuV2.Separator />
      <Show when={kept()}>
        <MenuV2.Item data-action="zdr-open-log" onSelect={() => props.onOpen("log")}>
          {LOG_TITLE}
        </MenuV2.Item>
      </Show>
      <MenuV2.Item data-action="zdr-open-settings" onSelect={() => props.onOpen("settings")}>
        Settings
      </MenuV2.Item>
    </MenuV2.Content>
  )
}
