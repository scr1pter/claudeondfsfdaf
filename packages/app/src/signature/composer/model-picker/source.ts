// Where a model comes from, as the picker writes it, and whether today's free limit is used. Shared with the short menu of
// the used-up month (screens/codium/other-model.tsx), so both say the same about a model.
import { createMemo } from "solid-js"
import { useLanguage } from "@/context/language"
import { useNotification } from "@/context/notification"
import { brandProviderName, type PickerModel } from "@/utils/provider-brand"
import { freeLimitUsed, type GroupID } from "./sections"

/** `hosted` is the engine's own answer about the server a model runs on. */
export function useModelSource(hosted: (model: PickerModel) => { origin: string; local: boolean } | undefined) {
  const language = useLanguage()
  const serverName = (model: PickerModel) => {
    const found = hosted(model)
    if (!found) return undefined
    if (found.local) return language.t("vxs.models.server.here")
    return URL.canParse(found.origin) ? new URL(found.origin).hostname : found.origin
  }
  const source = (id: GroupID, model: PickerModel) => {
    if (id === "local") return serverName(model)
    if (id === "codium" || id === "free" || id === "key" || id === "custom") return language.t(`vxs.models.tag.${id}`)
    return brandProviderName(model.provider.id, model.provider.name)
  }
  return { serverName, source }
}

/** Today's free limit is used, as the engine last said for this folder. */
export function useFreeLimit(directory: () => string | undefined, now: () => number) {
  const notification = useNotification()
  return createMemo(() => {
    const dir = directory()
    if (!dir) return false
    return freeLimitUsed(
      notification.project.all(dir).flatMap((item) => (item.type === "error" ? [item.error] : [])),
      now(),
    )
  })
}
