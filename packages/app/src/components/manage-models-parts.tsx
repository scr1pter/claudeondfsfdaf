// What today's Manage models and the Signature one share: which models it lists, the search, what a switch does, and the
// way to connect a provider. The two dialogs are dialog-manage-models.tsx and signature/composer/model-picker/manage.tsx.

import { useDialog } from "@vectordevai/ui/context/dialog"
import { useFilteredList } from "@vectordevai/ui/hooks"
import { useLocal } from "@/context/local"
import { useModels } from "@/context/models"
import { popularProviders } from "@/hooks/use-providers"
import { decode64 } from "@/utils/base64"
import { isHiddenProvider } from "@/utils/provider-brand"
import { DialogSelectProvider } from "./dialog-select-provider"

export type ManagedModel = ReturnType<ReturnType<typeof useLocal>["model"]["list"]>[number]

const groupOf = (item: ManagedModel) => item.provider.id

export function useManageModels() {
  // Works both inside a project (chat) and at the shell level (e.g. Parallel
  // Workspaces), where the directory-scoped Local context does not exist.
  const local = (() => {
    try {
      return useLocal()
    } catch {
      return undefined
    }
  })()
  const models = useModels()
  const dialog = useDialog()
  const directory = () => (local ? decode64(local.slug()) : undefined)

  const connect = () => {
    dialog.show(() => <DialogSelectProvider directory={directory} />)
  }
  const list = () => models.list().filter((x) => !isHiddenProvider(x.provider.id, x.provider))
  const groupList = (category: string) => list().filter((x) => groupOf(x) === category)
  const visible = (item: { id: string; provider: { id: string } }) =>
    models.visible({ modelID: item.id, providerID: item.provider.id })
  const groupVisible = (category: string) => groupList(category).every(visible)
  const setModelVisibility = (item: { id: string; provider: { id: string } }, checked: boolean) => {
    models.setVisibility({ modelID: item.id, providerID: item.provider.id }, checked)
  }
  const setGroupVisibility = (category: string, checked: boolean) => {
    groupList(category).forEach((x) => setModelVisibility(x, checked))
  }
  const search = useFilteredList<ManagedModel>({
    items: list,
    key: (x) => `${x.provider.id}:${x.id}`,
    filterKeys: ["provider.name", "name", "id"],
    sortBy: (a, b) => a.name.localeCompare(b.name),
    groupBy: groupOf,
    sortGroupsBy: (a, b) => {
      const aRank = popularProviders.indexOf(a.category)
      const bRank = popularProviders.indexOf(b.category)
      const aPopular = aRank >= 0
      const bPopular = bRank >= 0
      if (aPopular && !bPopular) return -1
      if (!aPopular && bPopular) return 1
      return aRank - bRank
    },
  })

  return { directory, connect, list, visible, groupVisible, setModelVisibility, setGroupVisibility, search }
}
