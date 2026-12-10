// The header's small status glyphs, drawn as the boards draw them (Chat 404-470, viewBox 0 0 12 12): the needs
// diamond, the running ring with its dot (static or orbiting), the close cross and the check.

export function NeedsDiamond(props: { size: number }) {
  return (
    <svg width={props.size} height={props.size} viewBox="0 0 12 12" aria-hidden="true">
      <rect x="2" y="2" width="8" height="8" rx="1.5" transform="rotate(45 6 6)" fill="currentColor" />
    </svg>
  )
}

export function RunningRing(props: { size: number; spin?: boolean }) {
  return (
    <svg width={props.size} height={props.size} viewBox="0 0 12 12" aria-hidden="true">
      <circle cx="6" cy="6" r="4.25" fill="none" stroke="currentColor" stroke-width="1.5" opacity="0.3" />
      {props.spin ? (
        <g data-vxs-part="orbit" style={{ "transform-origin": "6px 6px" }}>
          <circle cx="6" cy="1.75" r="1.5" fill="currentColor" />
        </g>
      ) : (
        <circle cx="6" cy="1.75" r="1.5" fill="currentColor" />
      )}
    </svg>
  )
}

export function CloseCross() {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
      <path d="M6.5 6.5l11 11M17.5 6.5l-11 11" />
    </svg>
  )
}

export function CheckMark() {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
      <path d="M5.5 12.5l4 4 9-9" />
    </svg>
  )
}

export function PlusMark() {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
      <path d="M12 5.5v13M5.5 12h13" />
    </svg>
  )
}

/** Context ring (FRAME 5.3): 14 px, circumference 34.6, the value arc starts at 12 o'clock. */
export const RING_CIRCUMFERENCE = 34.6

export function ringDash(share: number) {
  const value = Math.max(0, Math.min(1, Number.isFinite(share) ? share : 0)) * RING_CIRCUMFERENCE
  return `${value.toFixed(1)} ${RING_CIRCUMFERENCE}`
}

export function ContextRing(props: { share: number }) {
  return (
    <svg width="14" height="14" viewBox="0 0 14 14" aria-hidden="true">
      <circle cx="7" cy="7" r="5.5" fill="none" stroke="var(--vxs-hairline-strong)" stroke-width="1.5" />
      <circle
        cx="7"
        cy="7"
        r="5.5"
        fill="none"
        stroke="var(--vxs-text-3)"
        stroke-width="1.5"
        stroke-linecap="round"
        stroke-dasharray={ringDash(props.share)}
        transform="rotate(-90 7 7)"
      />
    </svg>
  )
}
