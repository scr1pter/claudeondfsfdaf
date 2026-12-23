import { createContext, createSignal, Show, useContext, type JSX, type ParentProps } from "solid-js"

/**
 * Signature route header (SCREENS 1.2): the 44 px sibling of the session header for stage routes
 * that are not a session (Vectorscope, Settings, Connected tools, Automations, ...). Left: route
 * glyph, title, subtitle (shrinks first). Right: the route's controls, then a Close icon button.
 * No bottom line at rest; a hairline fades in once the content scrolls (`scrolled`). The bar is a
 * drag region and its controls opt out. Text comes in as props; the caller translates.
 */

export type VxsRouteHeaderProps = ParentProps<{
  /** The route glyph, 14 px in `--vxs-icon` (a VxsIcon). */
  glyph?: JSX.Element
  title: JSX.Element
  subtitle?: JSX.Element
  /** Content has scrolled: the hairline fades in over 120 ms. */
  scrolled?: boolean
  /** aria-label of Close, "Close {route}". Omit to draw no Close button. */
  closeLabel?: string
  /** Native tooltip of Close, "Close  Esc". */
  closeTitle?: string
  onClose?: () => void
  /** Windows: reserve the caption-button area on the right (`env(titlebar-area-width)`). */
  windows?: boolean
}>

/**
 * What the frame adds to every route header under it, so that no route has to: the app provides it once, around the
 * places. Without a provider the header is drawn as beside an expanded sidebar.
 */
export const VxsRouteHeaderFrame = createContext<{
  /** Beside a rail and over a hidden sidebar the header keeps clear of what the frame draws at the window's top left. */
  sidebar: () => "expanded" | "rail" | "hidden"
  /** The Live pill, first on the right. It opens under the header it is given. */
  live: (header: () => HTMLElement | undefined) => JSX.Element
}>()

const Cross = () => (
  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
    <path d="M6.5 6.5l11 11M17.5 6.5l-11 11" />
  </svg>
)

export function VxsRouteHeader(props: VxsRouteHeaderProps) {
  const frame = useContext(VxsRouteHeaderFrame)
  let header: HTMLElement | undefined
  return (
    <header
      ref={header}
      data-vxs="route-header"
      data-sidebar={frame?.sidebar()}
      data-scrolled={props.scrolled ? "" : undefined}
      data-windows={props.windows ? "" : undefined}
    >
      <Show when={props.glyph}>
        <span data-part="glyph" aria-hidden="true">
          {props.glyph}
        </span>
      </Show>
      <span data-part="title">{props.title}</span>
      <Show when={props.subtitle}>
        <span data-part="subtitle">{props.subtitle}</span>
      </Show>
      <div data-part="right">
        {frame?.live(() => header)}
        {props.children}
        <Show when={props.closeLabel}>
          {(label) => (
            <button
              type="button"
              data-vxs="route-close"
              aria-label={label()}
              title={props.closeTitle}
              onClick={() => props.onClose?.()}
            >
              <Cross />
            </button>
          )}
        </Show>
      </div>
    </header>
  )
}

/**
 * Wires a scroll container to the header's hairline: spread `onScroll` on the scroller and pass
 * `scrolled()` to the header.
 */
export function createScrolledHairline() {
  const [scrolled, setScrolled] = createSignal(false)
  return {
    scrolled,
    onScroll: (e: Event & { currentTarget: HTMLElement }) => setScrolled(e.currentTarget.scrollTop > 0),
  }
}
