import { Icon, type IconProps } from "@vectordevai/ui/icon"
import { Toast, showToast as showLegacyToast, type ToastOptions, type ToastVariant } from "@vectordevai/ui/toast"
import { showVxsToast, type VxsToastOptions } from "@vectordevai/ui/signature/recipes/toast"
import { ToastV2, showToastV2 } from "@vectordevai/ui/v2/toast-v2"
import { readSignatureMirror } from "@/signature/flag"
import { watchToastClose } from "@/signature/frame/toast-focus"

let v2 = false

export function setV2Toast(value: boolean) {
  v2 = value
}

export function ToastRegion(props: { v2: boolean }) {
  if (props.v2) return <ToastV2.Region />
  return <Toast.Region />
}

export function showToast(options: ToastOptions | string) {
  if (!v2) return showLegacyToast(options)
  if (readSignatureMirror()) return showVxsToast(signatureToast(options))
  if (typeof options === "string") return showToastV2(options)

  if (readSignatureMirror()) watchToastClose()

  return showToastV2({
    ...options,
    icon: resolveIcon(options.icon, options.variant),
    actions: options.actions?.map((action) => ({
      ...action,
      variant: action.onClick === "dismiss" ? "secondary" : "primary",
    })),
  })
}

/** For a caller that keeps today's first look with the redesign off. */
export function showPlainToast(options: ToastOptions) {
  return readSignatureMirror() ? showVxsToast(signatureToast(options)) : showLegacyToast(options)
}

/** Today's options in the redesign's look. */
export function signatureToast(input: ToastOptions | string): VxsToastOptions {
  const options = typeof input === "string" ? { description: input } : input
  const title = options.title ?? options.description ?? ""
  const description = options.title ? options.description : undefined
  const icon = resolveIcon(options.icon, undefined)
  // The card always has the ×, so an action that only dismisses is not drawn a second time.
  const actions = (options.actions ?? []).flatMap((action) =>
    typeof action.onClick === "function" ? [{ label: action.label, onClick: action.onClick }] : [],
  )
  // Only good news in one line is the boards' line with its check. Anything else can be read at leisure and closed.
  const done = options.variant === "success" || options.icon === "check" || options.icon === "circle-check"
  const line = done && !description && !options.persistent && !options.actions?.length
  return {
    title,
    description,
    variant: line ? "line" : "card",
    icon: line ? undefined : icon,
    actions,
    duration: options.duration,
    persistent: options.persistent,
  }
}

function resolveIcon(icon: IconProps["name"] | undefined, variant: ToastVariant | undefined) {
  const name = icon ?? (variant === "success" ? "check" : undefined)
  if (!name) return
  return <Icon name={name} />
}
