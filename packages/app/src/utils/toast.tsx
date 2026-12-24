import { Icon, type IconProps } from "@vectordevai/ui/icon"
import { Toast, showToast as showLegacyToast, type ToastOptions, type ToastVariant } from "@vectordevai/ui/toast"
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
  if (typeof options === "string") return showToastV2(options)

  if (readSignatureMirror()) watchToastClose()

  return showToastV2({
    ...options,
    icon: resolveIcon(options.icon, options.variant),
    // The redesign's card always has the ×, so an action that only dismisses is not drawn a second time.
    actions: options.actions
      ?.filter((action) => action.onClick !== "dismiss" || !readSignatureMirror())
      .map((action) => ({
        ...action,
        variant: action.onClick === "dismiss" ? "secondary" : "primary",
      })),
  })
}

function resolveIcon(icon: IconProps["name"] | undefined, variant: ToastVariant | undefined) {
  const name = icon ?? (variant === "success" ? "check" : undefined)
  if (!name) return
  return <Icon name={name} />
}
