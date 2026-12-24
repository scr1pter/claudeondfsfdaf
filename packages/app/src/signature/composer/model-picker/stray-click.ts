/**
 * Opening or closing a section moves what stands under the pointer. The second click of a double click would then press
 * another control than the first one did, such as a model or its switch, so it is dropped.
 */
export function dropStrayClicks(root: HTMLElement) {
  const last: { control?: Element | null } = {}
  root.addEventListener(
    "click",
    (event) => {
      const control =
        event.target instanceof Element ? event.target.closest('button, [data-component="vxs-switch"]') : null
      if (event.detail < 2) {
        last.control = control
        return
      }
      if (control === last.control) return
      event.preventDefault()
      event.stopPropagation()
    },
    true,
  )
}
