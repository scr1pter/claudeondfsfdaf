// What today's model picker and the Signature one share: the pointer highlight, and the models that Vector Local or zero
// data retention keeps out, with why. The lists themselves are dialog-select-model.tsx and signature/composer/model-picker.

import { useDialog } from "@vectordevai/ui/context/dialog"
import { createMemo } from "solid-js"
import { pickerRows, type PickerRow } from "@/components/settings-v2/zdr-model"
import { useServerSDK } from "@/context/server-sdk"
import { useServerSync } from "@/context/server-sync"
import { offInLocalProviders } from "@/features/local/local-model"
import { DialogZdrAgreement } from "@/features/zdr/attest-dialog"
import { useZdrStatus } from "@/features/zdr/use-zdr"
import { brandProviderName, type PickerModel } from "@/utils/provider-brand"

/** Pointer highlight that follows real movement only. Rows render under a resting
    pointer (when the picker opens, on every keystroke, while the arrow keys scroll the
    list), and the browser then reports the pointer again at the same spot. Acting on
    that would steal the keyboard highlight. */
export function createPointerGuard() {
  let last: string | undefined
  return (event: MouseEvent) => {
    const at = `${event.clientX},${event.clientY}`
    const moved = last !== undefined && last !== at
    last = at
    return moved
  }
}

/** What Vector Local keeps out of the picker, from the provider list the picker reads, so nothing leaves it silently. */
export function useOffInLocal(directory?: () => string | undefined) {
  const serverSync = useServerSync()
  return createMemo(() => {
    const dir = directory?.()
    const child = dir ? serverSync().child(dir)[0] : undefined
    const catalog = child ? child.provider : serverSync().data.provider
    return offInLocalProviders(catalog.unavailable).map((item) => ({
      ...item,
      name: brandProviderName(item.id, catalog.all.get(item.id)?.name),
    }))
  })
}

/**
 * The models zero data retention keeps out of the picker while it is on, each with why; none of them can be picked.
 * `started` is for a chat's own models: one that began under it keeps to it once it is off, and then the engine's list
 * still has the models it will refuse that chat, so the picker leaves out what it `refuses`.
 */
export function useNotZdr(
  directory?: () => string | undefined,
  options: { wait: boolean; started?: () => boolean } = { wait: true },
) {
  // Of the server this picker's chat runs on: agreeing would change another computer's setting otherwise.
  const reader = useZdrStatus({ directory, sdk: useServerSDK() })
  const serverSync = useServerSync()
  const dialog = useDialog()
  // Reading the status before its first answer holds back the page around it. Without `wait` the rows come when it does.
  const rows = createMemo<ReturnType<typeof pickerRows>>(
    (rows) => (!options.wait && reader.loading() ? rows : pickerRows(reader.status(), options.started?.())),
    [],
  )
  const keys = createMemo(() => new Set(rows().map((row) => row.key)))
  return {
    rows,
    refuses: (model: PickerModel) => keys().has(`${model.provider.id}/${model.id}`),
    /** "Needs your agreement" rows open the agreement dialog for their provider. */
    agreement: (row: PickerRow, before?: () => void, show = dialog.show) => {
      const client = reader.client()
      if (!client) return
      before?.()
      const name = brandProviderName(row.providerID, serverSync().data.provider.all.get(row.providerID)?.name)
      void show(() => (
        <DialogZdrAgreement
          providerID={row.providerID}
          name={name}
          {...(row.host ? { host: row.host } : {})}
          client={client}
          onDone={reader.set}
        />
      ))
    },
  }
}
