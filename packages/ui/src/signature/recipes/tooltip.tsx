import { Tooltip as Kobalte } from "@kobalte/core/tooltip"
import { createEffect, createUniqueId, onCleanup, Show, splitProps, type ComponentProps, type JSX } from "solid-js"
import { createStore } from "solid-js/store"

export type VxsTooltipProps = Omit<ComponentProps<typeof Kobalte>, "children"> & {
  /** Tooltip text. */
  label: JSX.Element
  /** Shortcut shown after the text, for example "⌘B". */
  keys?: string
  /** Render the children alone, with no tooltip. */
  inactive?: boolean
  children: JSX.Element
}

/**
 * Kobalte tooltip with a 300 ms open delay. It stays closed while the trigger's own menu is open
 * or the pointer has just pressed it (same suppression idea as the legacy tooltip, own component).
 *
 * Kobalte's trigger is the span around the control, which never has the focus itself. So a control reached with the
 * keyboard opens the tooltip here, and the control, not the span, is what the tooltip describes.
 */
export function VxsTooltip(props: VxsTooltipProps) {
  let ref: HTMLSpanElement | undefined
  const id = createUniqueId()
  // When the control's own menu closed. It hands the focus back a moment later, which is no reason for a tooltip.
  let closed = Number.NEGATIVE_INFINITY
  const [state, setState] = createStore({ open: false, block: false })
  const [local, rest] = splitProps(props, ["label", "keys", "inactive", "children"])

  const hovered = () => !!ref?.matches(":hover")
  const focused = () => !!ref && !!document.activeElement && ref.contains(document.activeElement)
  const expanded = () => !!ref?.querySelector('[aria-expanded="true"], [data-expanded]')

  const sync = () => {
    if (expanded()) {
      closed = Number.POSITIVE_INFINITY
      setState({ block: true, open: false })
      return
    }
    if (closed === Number.POSITIVE_INFINITY) closed = performance.now()
    if (!hovered() && !focused()) setState("block", false)
  }

  createEffect(() => {
    if (!ref) return
    sync()
    const obs = new MutationObserver(sync)
    obs.observe(ref, {
      subtree: true,
      childList: true,
      attributes: true,
      attributeFilter: ["aria-expanded", "data-expanded"],
    })
    onCleanup(() => obs.disconnect())
  })

  createEffect(() => {
    if (!state.open) return
    const control = ref?.querySelector("button, a[href], input, select, textarea, [tabindex]")
    if (!control) return
    const before = control.getAttribute("aria-describedby")
    control.setAttribute("aria-describedby", before ? `${before} ${id}` : id)
    onCleanup(() =>
      before ? control.setAttribute("aria-describedby", before) : control.removeAttribute("aria-describedby"),
    )
  })

  return (
    <Show when={!local.inactive} fallback={local.children}>
      <Kobalte
        gutter={6}
        openDelay={300}
        closeDelay={0}
        skipDelayDuration={300}
        ignoreSafeArea
        {...rest}
        open={state.open}
        onOpenChange={(open) => {
          if (open && state.block) return
          setState("open", open)
        }}
      >
        <Kobalte.Trigger
          ref={ref}
          as="span"
          data-component="vxs-tooltip-trigger"
          aria-describedby=""
          onFocusIn={(event: FocusEvent) => {
            if (state.block || performance.now() - closed < 500) return
            if (!(event.target instanceof Element) || !event.target.matches(":focus-visible")) return
            setState("open", true)
          }}
          onPointerDownCapture={() => setState({ block: true, open: false })}
          onKeyDownCapture={(event: KeyboardEvent) => {
            if (event.key === "Enter" || event.key === " ") setState({ block: true, open: false })
          }}
          onPointerLeave={() => {
            setState("open", false)
            sync()
          }}
          onFocusOut={() => {
            setState("open", false)
            requestAnimationFrame(sync)
          }}
        >
          {local.children}
        </Kobalte.Trigger>
        <Kobalte.Portal>
          <Kobalte.Content id={id} data-component="vxs-tooltip" data-placement={props.placement}>
            <span data-slot="text">{local.label}</span>
            <Show when={local.keys}>
              <span data-slot="keys">{local.keys}</span>
            </Show>
          </Kobalte.Content>
        </Kobalte.Portal>
      </Kobalte>
    </Show>
  )
}
