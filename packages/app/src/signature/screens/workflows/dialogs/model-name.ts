// A "provider/model" reference, as a plan names a model, in the names the model picker shows. A model the app does not
// list keeps its reference.
import { useModels } from "@/context/models"
import { brandProviderName, pickerModelName } from "@/utils/provider-brand"

export function useModelName() {
  const models = useModels()
  const find = (ref: string) => models.list().find((model) => `${model.provider.id}/${model.id}` === ref)
  const name = (ref: string) => {
    const model = find(ref)
    return model ? pickerModelName(model) : ref
  }
  const provider = (ref: string) => {
    const model = find(ref)
    return model ? brandProviderName(model.provider.id, model.provider.name) : undefined
  }
  return {
    find,
    name,
    provider,
    /** "Claude Sonnet 5.5 · Vector Codium": the plan says which provider gets the code. */
    full: (ref: string) => [name(ref), provider(ref)].filter(Boolean).join(" · "),
  }
}
