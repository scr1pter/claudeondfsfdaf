import { DropdownMenu } from "@kobalte/core/dropdown-menu"
import { createSignal, For, Show, type JSX } from "solid-js"
import { VxsIcon } from "@vectordevai/ui/signature/icon"
import { VxsButton } from "@vectordevai/ui/signature/recipes/button"
import { VxsChip } from "@vectordevai/ui/signature/recipes/chip"
import {
  VxsDialog,
  VxsDialogBody,
  VxsDialogFooter,
  VxsDialogHeader,
} from "@vectordevai/ui/signature/recipes/dialog"
import { VxsIconButton } from "@vectordevai/ui/signature/recipes/icon-button"
import {
  VxsMenu,
  VxsMenuContent,
  VxsMenuItem,
  VxsMenuRadioGroup,
  VxsMenuRadioItem,
  VxsMenuSeparator,
  VxsMenuSub,
  VxsMenuSubContent,
  VxsMenuSubTrigger,
  VxsMenuTrigger,
} from "@vectordevai/ui/signature/recipes/menu"
import { useSync } from "@/context/sync"
import { displayName } from "@/pages/layout/helpers"
import { StateGlyph } from "./glyph"
import type { PaneModel } from "./pane"

export function SimulatorToolbar(props: { model: PaneModel }) {
  const sync = useSync()
  const t = props.model.ctx.t
  const act = props.model.sim.act
  const view = props.model.view
  const snapshot = () => props.model.sim.snapshot()
  const name = () => props.model.device()?.name ?? ""
  const on = () => props.model.device()?.state === "on" && view() !== "other"
  const [erasing, setErasing] = createSignal(false)
  const errors = () => {
    const count = snapshot()?.build?.errors ?? 0
    if (count === 0) return t("vxs.simulator.failed")
    return count === 1 ? t("vxs.simulator.failed.one") : t("vxs.simulator.failed.many", { count })
  }
  const project = () => {
    const current = sync().project
    return current ? displayName(current) : (props.model.ctx.session?.directory.split("/").at(-1) ?? "")
  }

  return (
    <>
      <div data-part="toolbar" role="toolbar" aria-label={t("vxs.simulator.title")}>
        <VxsMenu placement="bottom-start" gutter={6}>
          <VxsMenuTrigger
            as={VxsChip}
            icon="device-phone"
            data-chip="device"
            aria-label={t("vxs.simulator.device", { name: name() })}
            title={t("vxs.simulator.device.tip")}
          >
            {name()}
          </VxsMenuTrigger>
          <VxsMenuContent width={260} label={t("vxs.simulator.device.menu")} data-vxs-simulator-menu>
            <VxsMenuRadioGroup
              value={props.model.device()?.udid}
              onChange={(udid) => void act({ do: "select", device: udid })}
            >
              <For each={["iPhone", "iPad"] as const}>
                {(family) => (
                  <Show when={snapshot()?.devices.some((device) => device.family === family)}>
                    <div data-vxs="menu-heading">{family}</div>
                    <For each={snapshot()?.devices.filter((device) => device.family === family)}>
                      {(device) => (
                        <PickRow value={device.udid} meta={device.os}>
                          {device.name}
                        </PickRow>
                      )}
                    </For>
                  </Show>
                )}
              </For>
            </VxsMenuRadioGroup>
            <VxsMenuSeparator />
            <VxsMenuItem data-row="manage" onSelect={() => void act({ do: "manage" })}>
              {t("vxs.simulator.device.manage")}
            </VxsMenuItem>
          </VxsMenuContent>
        </VxsMenu>

        <Show
          when={props.model.target()}
          fallback={<span data-slot="no-app">{t("vxs.simulator.app.none")}</span>}
        >
          {(target) => (
            <VxsMenu placement="bottom-start" gutter={6}>
              <VxsMenuTrigger
                as={VxsChip}
                data-chip="app"
                aria-label={t("vxs.simulator.app", { name: target().name })}
                title={t("vxs.simulator.app.tip")}
              >
                {target().name}
              </VxsMenuTrigger>
              <VxsMenuContent width={240} label={t("vxs.simulator.app.menu")} data-vxs-simulator-menu>
                <div data-vxs="menu-heading">{t("vxs.simulator.app.heading", { project: project() })}</div>
                <VxsMenuRadioGroup value={target().id} onChange={(id) => void act({ do: "select", target: id })}>
                  <For each={snapshot()?.targets}>
                    {(item) => (
                      <PickRow value={item.id} meta={item.kind === "web" ? t("vxs.simulator.app.web") : undefined}>
                        {item.name}
                      </PickRow>
                    )}
                  </For>
                </VxsMenuRadioGroup>
              </VxsMenuContent>
            </VxsMenu>
          )}
        </Show>

        <Show when={props.model.target() && view() !== "building" && view() !== "other"}>
          <VxsButton
            kind="primary"
            size={24}
            data-slot="run"
            data-bare={view() === "failed" ? "" : undefined}
            aria-label={t("vxs.simulator.run")}
            title={t("vxs.simulator.run")}
            onClick={() => void act({ do: "run" })}
          >
            <VxsIcon name="play" size={12} />
            <Show when={view() !== "failed"}>
              <span>{t("vxs.simulator.run")}</span>
            </Show>
          </VxsButton>
        </Show>
        <Show when={view() === "building"}>
          <span data-slot="building">
            <StateGlyph kind="running" size={12} />
            <span role="status">{t("vxs.simulator.building")}</span>
            <button
              type="button"
              aria-label={t("vxs.simulator.building.cancel")}
              title={t("vxs.simulator.building.cancel")}
              onClick={() => void act({ do: "cancel" })}
            >
              <Cross />
            </button>
          </span>
        </Show>

        <span data-slot="space" />

        <Show when={view() === "failed"}>
          <span data-slot="failed" role="status">
            <StateGlyph kind="failed" size={12} />
            <span>{errors()}</span>
          </span>
          <VxsButton kind="tint" size={24} data-slot="send" onClick={() => props.model.sendErrors()}>
            {t("vxs.simulator.send")}
          </VxsButton>
        </Show>

        <Show when={snapshot()?.touch !== "none"}>
          <VxsIconButton
            name="rotate"
            label={t("vxs.simulator.rotate")}
            title={`${t("vxs.simulator.rotate")}  ⌘→`}
            aria-disabled={!on()}
            onClick={() => {
              if (on())
                void act({
                  do: "touch",
                  step: { kind: "rotate", to: props.model.landscape() ? "portrait" : "landscape" },
                })
            }}
          />
          <VxsIconButton
            name="home-button"
            label={t("vxs.simulator.home")}
            title={`${t("vxs.simulator.home")}  ⇧⌘H`}
            aria-disabled={!on()}
            onClick={() => {
              if (on()) void act({ do: "touch", step: { kind: "home" } })
            }}
          />
        </Show>
        <VxsIconButton
          name="camera"
          label={t("vxs.simulator.screenshot")}
          title={t("vxs.simulator.screenshot")}
          aria-disabled={!props.model.picture()}
          onClick={() => props.model.screenshot()}
        />
        <VxsMenu placement="bottom-end" gutter={6}>
          <VxsMenuTrigger
            as={VxsIconButton}
            label={t("vxs.simulator.more")}
            title={t("vxs.simulator.more.tip")}
          >
            <svg width="14" height="14" viewBox="0 0 16 16" aria-hidden="true">
              <For each={[2.2, 7.2, 12.2]}>
                {(x) => <rect x={x} y="7.2" width="1.6" height="1.6" rx="0.4" fill="currentColor" />}
              </For>
            </svg>
          </VxsMenuTrigger>
          <VxsMenuContent width={248} label={t("vxs.simulator.more.menu")}>
            <VxsMenuSub>
              <VxsMenuSubTrigger value={t(`vxs.simulator.appearance.${snapshot()?.appearance ?? "dark"}`)} disabled={!on()}>
                {t("vxs.simulator.appearance")}
              </VxsMenuSubTrigger>
              <VxsMenuSubContent width={160} label={t("vxs.simulator.appearance")}>
                <VxsMenuRadioGroup
                  value={snapshot()?.appearance}
                  onChange={(mode) => void act({ do: "appearance", mode: mode === "light" ? "light" : "dark" })}
                >
                  <VxsMenuRadioItem value="light">{t("vxs.simulator.appearance.light")}</VxsMenuRadioItem>
                  <VxsMenuRadioItem value="dark">{t("vxs.simulator.appearance.dark")}</VxsMenuRadioItem>
                </VxsMenuRadioGroup>
              </VxsMenuSubContent>
            </VxsMenuSub>
            <VxsMenuItem disabled={view() === "other"} onSelect={() => setErasing(true)}>
              {t("vxs.simulator.erase")}
            </VxsMenuItem>
            <VxsMenuItem onSelect={() => void act({ do: "open_app" })}>
              {t(snapshot()?.hub ? "vxs.simulator.openHub" : "vxs.simulator.openApp")}
            </VxsMenuItem>
            <VxsMenuItem disabled={!on()} onSelect={() => void act({ do: "shutdown" })}>
              {t("vxs.simulator.shutdown")}
            </VxsMenuItem>
          </VxsMenuContent>
        </VxsMenu>
      </div>

      <Show when={view() === "building"}>
        <div
          data-part="progress"
          role="progressbar"
          aria-label={t("vxs.simulator.building.label", { name: props.model.target()?.name ?? "" })}
        >
          <span />
        </div>
      </Show>

      <VxsDialog open={erasing()} onOpenChange={setErasing} width={480}>
        <VxsDialogHeader
          title={t("vxs.simulator.erase.title", { name: name() })}
          closeLabel={t("vxs.simulator.erase.close")}
        />
        <VxsDialogBody>
          <p data-vxs-simulator-erase>{t("vxs.simulator.erase.body")}</p>
        </VxsDialogBody>
        <VxsDialogFooter>
          <VxsButton kind="ghost" onClick={() => setErasing(false)}>
            {t("vxs.simulator.erase.cancel")}
          </VxsButton>
          <VxsButton
            kind="danger"
            onClick={() => {
              setErasing(false)
              void act({ do: "erase" })
            }}
          >
            {t("vxs.simulator.erase.confirm")}
          </VxsButton>
        </VxsDialogFooter>
      </VxsDialog>
    </>
  )
}

/** The board's radio row for this pane's menus: the check stands before the label. */
function PickRow(props: { value: string; meta?: string; children: JSX.Element }) {
  return (
    <DropdownMenu.RadioItem closeOnSelect value={props.value} data-vxs="menu-item" data-trailing="">
      <span data-part="check" aria-hidden="true">
        <DropdownMenu.ItemIndicator>
          <svg
            width="14"
            height="14"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            stroke-width="2"
            stroke-linecap="round"
            stroke-linejoin="round"
          >
            <path d="M5.5 12.5l4.2 4.2 8.8-9.4" />
          </svg>
        </DropdownMenu.ItemIndicator>
      </span>
      <span data-part="label">{props.children}</span>
      <Show when={props.meta}>
        <span data-part="meta">{props.meta}</span>
      </Show>
    </DropdownMenu.RadioItem>
  )
}

const Cross = () => (
  <svg
    width="10"
    height="10"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    stroke-width="2.25"
    stroke-linecap="round"
    aria-hidden="true"
  >
    <path d="M6.5 6.5l11 11M17.5 6.5l-11 11" />
  </svg>
)
