import { type Accessor, createContext, createMemo, createResource, type ParentProps, useContext } from "solid-js"
import { createStore } from "solid-js/store"
import { uniqueBy } from "remeda"
import { createSimpleContext } from "@vectordevai/ui/context"
import { type connectedProviders, useProviders } from "@/hooks/use-providers"
import { Persist, persisted } from "@/utils/persist"

export type ModelKey = { providerID: string; modelID: string }

type Visibility = "show" | "hide"
type User = ModelKey & { visibility: Visibility; favorite?: boolean }
type Store = {
  user: User[]
  recent: ModelKey[]
  variant?: Record<string, string | undefined>
}

const RECENT_LIMIT = 5

function modelKey(model: ModelKey) {
  return `${model.providerID}:${model.modelID}`
}

const StoreContext = createContext<ReturnType<typeof createModelsStore>>()

function createModelsStore() {
  return persisted(
    Persist.global("model", ["model.v1"]),
    createStore<Store>({
      user: [],
      recent: [],
      variant: {},
    }),
  )
}

/** The models of these providers, as the pickers list them. */
export function listedModels(providers: ReturnType<typeof connectedProviders>) {
  return providers.flatMap((provider) =>
    Object.values(provider.models).map((model) => ({
      ...model,
      provider,
      name: model.name.replace("(latest)", "").trim(),
      latest: model.name.includes("(latest)"),
    })),
  )
}

const models = createSimpleContext({
  name: "Models",
  gate: false,
  init: (props: { directory?: Accessor<string | undefined> }) => {
    const providers = useProviders(props.directory)
    const [store, setStore, _, ready] = useContext(StoreContext)!

    const visibility = createMemo(() => {
      const map = new Map<string, Visibility>()
      for (const item of store.user) map.set(`${item.providerID}:${item.modelID}`, item.visibility)
      return map
    })

    const list = createMemo(() => listedModels(providers.connected()))

    const find = (key: ModelKey) => list().find((m) => m.id === key.modelID && m.provider.id === key.providerID)

    function update(model: ModelKey, state: Visibility) {
      const index = store.user.findIndex((x) => x.modelID === model.modelID && x.providerID === model.providerID)
      if (index >= 0) {
        setStore("user", index, (current) => ({ ...current, visibility: state }))
        return
      }
      setStore("user", store.user.length, { ...model, visibility: state })
    }

    // Every model is listed until the user hides it in Manage models.
    const visible = (model: ModelKey) => visibility().get(modelKey(model)) !== "hide"

    const setVisibility = (model: ModelKey, state: boolean) => {
      update(model, state ? "show" : "hide")
    }

    const push = (model: ModelKey) => {
      const uniq = uniqueBy([model, ...store.recent], (x) => `${x.providerID}:${x.modelID}`)
      if (uniq.length > RECENT_LIMIT) uniq.pop()
      setStore("recent", uniq)
    }

    const variantKey = (model: ModelKey) => `${model.providerID}/${model.modelID}`
    const getVariant = (model: ModelKey) => store.variant?.[variantKey(model)]

    const setVariant = (model: ModelKey, value: string | undefined) => {
      const key = variantKey(model)
      if (!store.variant) {
        setStore("variant", { [key]: value })
        return
      }
      setStore("variant", key, value)
    }

    const [recentModels] = createResource(
      async () => {
        const recent = store.recent
        await ready.promise
        return recent
      },
      (p) => p,
      { initialValue: [] },
    )
    return {
      ready,
      list,
      find,
      visible,
      setVisibility,
      recent: {
        list: () => recentModels.latest!,
        push,
      },
      variant: {
        get: getVariant,
        set: setVariant,
      },
    }
  },
})

export const useModels = models.use

/**
 * Drafts, sessions and Settings nest a provider of their own, for their server's models. The user's choices are one
 * list, so all of them share the outermost one's copy: a second copy would neither show the others' changes nor keep
 * them when it saves.
 */
export function ModelsProvider(props: ParentProps<{ directory?: Accessor<string | undefined> }>) {
  const store = useContext(StoreContext) ?? createModelsStore()
  return (
    <StoreContext.Provider value={store}>
      <models.provider directory={props.directory}>{props.children}</models.provider>
    </StoreContext.Provider>
  )
}
