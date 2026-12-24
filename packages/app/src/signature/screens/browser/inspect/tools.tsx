// Inspect's buttons in row 2: the device sizes, Rotate, Inspect itself (off; the More menu turns it on) and Pick.
import { For, Show } from "solid-js"
import { useCommand } from "@/context/command"
import type { BrowserController } from "../controller"
import { PickGlyph } from "../glyphs"
import { toChat } from "../to-chat"
import { canRotate, type DeviceId } from "./devices"
import { DeviceGlyph, InspectGlyph, RotateGlyph } from "./glyphs"
import { PICK_COMMAND, type Inspect } from "./use-inspect"

const DEVICES: DeviceId[] = ["phone", "tablet", "desktop", "fit"]

export function InspectTools(props: { browser: BrowserController; inspect: Inspect }) {
  const t = props.browser.t
  const command = useCommand()
  const frame = () => props.inspect.frame()
  const pickTitle = () => {
    const keys = command.keybind(PICK_COMMAND)
    return keys ? t("vxs.inspect.pick.keys", { keys }) : t("vxs.browser.pick")
  }
  return (
    <>
      <Show when={props.inspect.active()}>
        <div role="group" aria-label={t("vxs.inspect.sizes")} data-slot="devices">
          <For each={DEVICES}>
            {(device) => (
              <button
                type="button"
                data-hover={props.inspect.device() === device ? undefined : ""}
                aria-pressed={props.inspect.device() === device}
                aria-label={t(`vxs.inspect.size.${device}`)}
                title={t(`vxs.inspect.size.${device}`)}
                onClick={() => props.inspect.setDevice(device)}
              >
                <DeviceGlyph device={device} />
              </button>
            )}
          </For>
        </div>
        <span
          data-slot="readout"
          title={t(props.inspect.zoomHeld() ? "vxs.inspect.readout.held" : "vxs.inspect.readout.title")}
        >
          {t("vxs.inspect.readout", {
            width: Math.round(frame().page.width),
            height: Math.round(frame().page.height),
            zoom: Math.round(frame().scale * 100),
          })}
        </span>
        <button
          type="button"
          data-slot="tool"
          data-rotate=""
          data-hover
          aria-label={t("vxs.inspect.rotate")}
          title={t("vxs.inspect.rotate")}
          disabled={!canRotate(props.inspect.device())}
          onClick={props.inspect.rotate}
        >
          <RotateGlyph />
        </button>
        <button
          type="button"
          data-slot="tool"
          data-hover
          aria-label={t("vxs.inspect.label")}
          aria-pressed={true}
          title={t("vxs.inspect.on")}
          onClick={(event) => {
            // This button goes with Inspect: the focus moves to the menu that turns it on again.
            event.currentTarget
              .closest("[data-vxs-browser]")
              ?.querySelector<HTMLElement>(
                `[data-vxs-part="browser-tabs"] button[aria-label="${t("vxs.browser.more")}"]`,
              )
              ?.focus({ preventScroll: true })
            props.inspect.toggle()
          }}
        >
          <InspectGlyph />
        </button>
      </Show>
      <button
        type="button"
        data-slot="tool"
        data-pick=""
        data-hover
        aria-label={t("vxs.browser.pick")}
        aria-pressed={props.inspect.pick.on}
        {...toChat(props.browser, "pick", { title: pickTitle(), disabled: !props.inspect.pickable() })}
        onClick={props.inspect.togglePick}
      >
        <PickGlyph />
      </button>
    </>
  )
}
