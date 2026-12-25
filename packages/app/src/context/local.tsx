import { unavailableModel } from "@vectordevai/schema/provider-unavailable"
import { renamedModel } from "@vectordevai/schema/provider-policy"
import { FREE_ROUTER_ID, isFreeModelRef, retainFreeModelSelection } from "@vectordevai/schema/free-model"
import { useLanguage } from "./language"
import { showToast } from "@/utils/toast"
import { takeProviderNotice } from "@/utils/provider-notices"
import { bestOwnFreeModel } from "@vectordevai/core/free-model-choice"
import { ModelPlanStatus } from "@vectordevai/core/model-plan-status"
import { createSimpleContext } from "@vectordevai/ui/context"
import { base64Encode } from "@vectordevai/core/util/encode"
import { useParams } from "@solidjs/router"
import { batch, createEffect, createMemo, startTransition } from "solid-js"
import { createStore } from "solid-js/store"
import { useModels } from "@/context/models"
import { useProviders } from "@/hooks/use-providers"
import { hostedServer } from "@/features/local/local-model"
import { startedUnderZdr } from "@/features/zdr/started"
import { useZdrStatus } from "@/features/zdr/use-zdr"
import { withheld } from "@/components/settings-v2/zdr-model"
import { Persist, persisted } from "@/utils/persist"
import {
  cycleModelVariant,
  getConfiguredAgentVariant,
  modelSelectionState,
  resolveModelVariant,
  visibleModelVariants,
} from "./model-variant"
import { useSDK } from "./sdk"
import { useSync } from "./sync"
import { useServerSDK } from "./server-sdk"
import { ScopedKey, type ServerScope } from "@/utils/server-scope"

export type ModelKey = { providerID: string; modelID: string; variant?: string }

type State = {
  agent?: string
  model?: ModelKey
  variant?: string | null
}

type Saved = {
  session: Record<string, State | undefined>
}

const WORKSPACE_KEY = "__workspace__"
const handoff = new Map<string, State>()

const handoffKey = (scope: ServerScope, dir: string, id: string) => ScopedKey.from(scope, dir, id)

const migrate = (value: unknown) => {
  if (!value || typeof value !== "object") return { session: {} }

  const item = value as {
    session?: Record<string, State | undefined>
    pick?: Record<string, State | undefined>
  }

  if (item.session && typeof item.session === "object") return { session: item.session }
  if (!item.pick || typeof item.pick !== "object") return { session: {} }

  return {
    session: Object.fromEntries(Object.entries(item.pick).filter(([key]) => key !== WORKSPACE_KEY)),
  }
}

const clone = (value: State | undefined) => {
  if (!value) return
  return {
    ...value,
    model: value.model ? { ...value.model } : undefined,
  } satisfies State
}

export const { use: useLocal, provider: LocalProvider } = createSimpleContext({
  name: "Local",
  init: () => {
    const params = useParams()
    const sdk = useSDK()
    const sync = useSync()
    const serverSDK = useServerSDK()
    const providers = useProviders(() => sdk().directory)
    const models = useModels()
    const language = useLanguage()
    const zdr = useZdrStatus({ directory: () => sdk().directory, sdk: serverSDK })

    const id = createMemo(() => params.id || undefined)
    // Deep research is a mode of the composer, not an agent to pick: the research lead is left out by name.
    const list = createMemo(() =>
      sync().data.agent.filter((item) => item.mode !== "subagent" && !item.hidden && item.name !== "research"),
    )
    const connected = createMemo(() => new Set(providers.connected().map((item) => item.id)))

    const [saved, setSaved, , savedReady] = persisted(
      {
        ...Persist.serverWorkspace(serverSDK().scope, sdk().directory, "model-selection", ["model-selection.v1"]),
        migrate,
      },
      createStore<Saved>({
        session: {},
      }),
    )

    const [store, setStore] = createStore<{
      current?: string
      draft?: State
      promoting?: State
      last?: {
        type: "agent" | "model" | "variant"
        agent?: string
        model?: ModelKey | null
        variant?: string | null
      }
    }>({
      current: list()[0]?.name,
      draft: undefined,
      last: undefined,
    })

    // A Codium model the plan no longer includes is never restored, defaulted or cycled to: every request to it would
    // be refused. The person chooses it from the picker, which opens Change plan instead.
    const validModel = (model: ModelKey) => {
      const info = providers.all().get(model.providerID)?.models[model.modelID]
      return (
        !!info &&
        connected().has(model.providerID) &&
        !(model.providerID === ModelPlanStatus.PROVIDER_ID && ModelPlanStatus.isLocked(info))
      )
    }

    // A Vector choice stays on the shared allowance, even when the user's own OpenRouter account lists the same model.
    const resolveSelection = (saved: ModelKey) => renamedModel(saved)

    // A free model, or one zero data retention keeps off the engine's list, stays the choice when the list can't resolve
    // it: the transport refuses the free model it no longer offers, and the composer holds Send and says why zero data
    // retention keeps the other off, instead of moving the conversation to another model. Until GET /zdr has answered any
    // choice the list can't resolve may be such a model, so it stays and no other model stands in for it.
    const keptSelection = (model: ModelKey) => isFreeModelRef(model) || !zdr.settled() || withheld(zdr.status(), model)

    // Saved choices follow a provider rename, so they keep working with their carried-over credential.
    const firstModel = (...items: Array<() => ModelKey | undefined>) => {
      for (const item of items) {
        const saved = item()
        if (!saved) continue
        const model = resolveSelection(saved)
        if (validModel(model) || keptSelection(model)) return model
      }
    }

    const pickAgent = (name: string | undefined) => {
      const items = list()
      if (items.length === 0) return
      return items.find((item) => item.name === name) ?? items[0]
    }

    createEffect(() => {
      const items = list()
      if (items.length === 0) {
        if (store.current !== undefined) setStore("current", undefined)
        return
      }
      if (items.some((item) => item.name === store.current)) return
      setStore("current", items[0]?.name)
    })

    const scope = createMemo<State | undefined>(() => {
      const session = id()
      if (!session) return store.draft ?? store.promoting
      return saved.session[session] ?? handoff.get(handoffKey(serverSDK().scope, sdk().directory, session))
    })

    createEffect(() => {
      const session = id()
      if (!session) return

      const key = handoffKey(serverSDK().scope, sdk().directory, session)
      const next = handoff.get(key)
      if (!next) return
      if (saved.session[session] !== undefined) {
        handoff.delete(key)
        setStore("promoting", undefined)
        return
      }

      setSaved("session", session, clone(next))
      handoff.delete(key)
      setStore("promoting", undefined)
    })

    /** The open conversation's own choices are still to come, with its messages (`restore`). */
    const coming = () => {
      const session = id()
      return !!session && !sync().data.message[session]
    }

    const configuredModel = () => {
      const configured = sync().data.config.model
      if (!configured) return
      const [providerID, ...rest] = configured.split("/")
      const model = resolveSelection({ providerID, modelID: rest.join("/") })
      if (validModel(model) || keptSelection(model)) return model
    }

    const recentModel = () => {
      for (const item of models.recent.list()) {
        const model = resolveSelection(item)
        if (validModel(model) || keptSelection(model)) return model
      }
    }

    const defaultModel = () => {
      const defaults = providers.default()
      const connected = providers.connected()
      const free = bestOwnFreeModel(connected.flatMap((provider) => Object.values(provider.models)))
      if (free) return { providerID: "openrouter", modelID: free.id }
      if (connected.some((provider) => provider.id === "openrouter")) return
      // Codium spends the account's credits, so it is never chosen automatically, even as the only provider.
      for (const provider of ModelPlanStatus.automaticProviders(connected)) {
        const configured = defaults[provider.id]
        if (configured) {
          const model = { providerID: provider.id, modelID: configured }
          if (validModel(model)) return model
        }

        // OpenRouter's free router picks a model at random, so it is never chosen for anyone, even as the only model.
        const first = Object.values(provider.models).find((model) => model.id !== FREE_ROUTER_ID)
        if (!first) continue
        const model = { providerID: provider.id, modelID: first.id }
        if (validModel(model)) return model
      }
    }

    const fallback = createMemo<ModelKey | undefined>(() => configuredModel() ?? recentModel() ?? defaultModel())

    const agent = {
      list,
      current() {
        return pickAgent(scope()?.agent ?? store.current)
      },
      set(name: string | undefined) {
        const item = pickAgent(name)
        if (!item) {
          setStore("current", undefined)
          return
        }

        const prev = scope()
        // Before the conversation is read, a model that only stands in for its own is not kept in its place.
        const retained = coming() && !prev?.model ? undefined : retainFreeModelSelection(currentSelection())
        const next = {
          agent: item.name,
          model: retained ?? item.model ?? prev?.model,
          variant: retained ? (model.variant.current() ?? prev?.variant) : (item.variant ?? prev?.variant),
        } satisfies State
        batch(() => {
          setStore("current", item.name)
          setStore("last", {
            type: "agent",
            agent: item.name,
            model: next.model,
            variant: next.variant ?? null,
          })
          const session = id()
          if (session) {
            setSaved("session", session, next)
            return
          }
          setStore("draft", next)
        })
      },
      move(direction: 1 | -1) {
        const items = list()
        if (items.length === 0) {
          setStore("current", undefined)
          return
        }

        let next = items.findIndex((item) => item.name === agent.current()?.name) + direction
        if (next < 0) next = items.length - 1
        if (next >= items.length) next = 0
        const item = items[next]
        if (!item) return
        agent.set(item.name)
      },
    }

    const currentSelection = () => {
      // Until the project's list is there, or when it could not be read, nothing can be checked against it: the saved
      // choice stays, and nothing else takes its place.
      if (!sync().data.provider_loaded) {
        const saved = scope()?.model ?? agent.current()?.model
        return saved && resolveSelection(saved)
      }
      return firstModel(
        () => scope()?.model,
        () => agent.current()?.model,
        fallback,
      )
    }
    const current = () => {
      const item = currentSelection()
      if (!item) return
      return models.find(item)
    }

    // A model zero data retention keeps off is not unavailable: it stays the choice and the composer's banner says why,
    // so nothing is said until GET /zdr has answered. Nor of a list that could not be read.
    createEffect(() => {
      if (
        !sync().data.provider_ready ||
        !sync().data.provider_loaded ||
        !savedReady() ||
        !models.ready() ||
        !zdr.settled()
      )
        return
      const configured = sync().data.config.model?.split("/")
      const previous = unavailableModel(
        [
          scope()?.model,
          agent.current()?.model,
          configured ? { providerID: configured[0], modelID: configured.slice(1).join("/") } : undefined,
          ...models.recent.list(),
        ],
        (model) => validModel(model) || withheld(zdr.status(), model),
        (providerID) =>
          providers.all().has(providerID) ||
          providerID in (sync().data.config.provider ?? {}) ||
          !!sync().data.config.disabled_providers?.includes(providerID) ||
          !!sync().data.config.enabled_providers?.includes(providerID),
      )
      if (!previous) return
      const next = current()
      const model = `${previous.providerID}/${previous.modelID}`
      const replacement = next ? `${next.provider.id}/${next.id}` : undefined
      if (!takeProviderNotice(serverSDK().scope, `model:${sdk().directory}:${model}:${replacement ?? "none"}`)) return
      showToast({
        title: language.t("model.unavailable.title"),
        description: replacement
          ? language.t("model.unavailable.replaced", { model, replacement })
          : language.t("model.unavailable.empty", { model }),
        duration: 10000,
      })
    })

    const configured = () => {
      const item = agent.current()
      const model = current()
      if (!item || !model) return
      return getConfiguredAgentVariant({
        agent: { model: item.model, variant: item.variant },
        model: { providerID: model.provider.id, modelID: model.id, variants: model.variants },
      })
    }

    const selected = () => scope()?.variant

    const snapshot = () => {
      const model = current()
      return {
        agent: agent.current()?.name,
        model: model ? { providerID: model.provider.id, modelID: model.id } : undefined,
        variant: selected(),
      } satisfies State
    }

    // Only what was chosen while the rest is still to come from the conversation. Else the agent on screen goes with it,
    // or this one would change along with the agent of another conversation.
    const write = (next: Partial<State>) => {
      const state = {
        ...scope(),
        ...(coming() || scope()?.agent ? {} : { agent: agent.current()?.name }),
        ...next,
      } satisfies State

      const session = id()
      if (session) {
        setSaved("session", session, state)
        return
      }
      setStore("draft", state)
    }

    const recent = createMemo(() =>
      models.recent
        .list()
        .map(models.find)
        .filter(
          (item) => item && !(item.provider.id === ModelPlanStatus.PROVIDER_ID && ModelPlanStatus.isLocked(item)),
        ),
    )

    const model = {
      ready: models.ready,
      current,
      /**
       * The saved choice even when the connected list can't resolve it, such as a model zero data retention keeps off,
       * so the composer can say why it is held.
       */
      selected: currentSelection,
      /** Whether this draft or session keeps a model of its own: a picked one, or one that came with a picked agent. */
      picked: () => !!scope()?.model,
      /** The model server the engine says the current model's requests (or `key`'s) go to, when someone hosts it. */
      hosted: (key?: ModelKey) => {
        const item = key ? models.find(key) : current()
        return item ? hostedServer(providers.hosted(), { providerID: item.provider.id, modelID: item.id }) : undefined
      },
      recent,
      /** Whether this session began under zero data retention, so it may use only what that allows once it is off too. */
      started: () => startedUnderZdr(id(), sync().session.get),
      list: models.list,
      cycle(direction: 1 | -1) {
        const items = recent()
        const item = current()
        if (!item) return

        const index = items.findIndex((entry) => entry?.provider.id === item.provider.id && entry?.id === item.id)
        if (index === -1) return

        let next = index + direction
        if (next < 0) next = items.length - 1
        if (next >= items.length) next = 0

        const entry = items[next]
        if (!entry) return
        model.set({ providerID: entry.provider.id, modelID: entry.id })
      },
      set(item: ModelKey | undefined, options?: { recent?: boolean }) {
        startTransition(() =>
          batch(() => {
            const next = modelSelectionState(
              item,
              visibleModelVariants(Object.keys(item ? (models.find(item)?.variants ?? {}) : {})),
            )
            if (!next) return
            setStore("last", {
              type: "model",
              agent: agent.current()?.name,
              model: item ?? null,
              variant: next.variant ?? selected(),
            })
            write(next)
            if (!item) return
            if (next.variant !== undefined) models.variant.set(item, next.variant)
            models.setVisibility(item, true)
            if (!options?.recent) return
            models.recent.push(item)
          }),
        )
      },
      visible(item: ModelKey) {
        return models.visible(item)
      },
      setVisibility(item: ModelKey, visible: boolean) {
        models.setVisibility(item, visible)
      },
      variant: {
        configured,
        selected,
        current() {
          const model = current()
          return resolveModelVariant({
            variants: this.list(),
            selected: this.selected(),
            configured: this.configured(),
            saved: model && models.variant.get({ providerID: model.provider.id, modelID: model.id }),
          })
        },
        list() {
          const item = current()
          if (!item?.variants) return []
          return visibleModelVariants(Object.keys(item.variants))
        },
        set(value: string | undefined) {
          startTransition(() =>
            batch(() => {
              const model = current()
              setStore("last", {
                type: "variant",
                agent: agent.current()?.name,
                model: model ? { providerID: model.provider.id, modelID: model.id } : null,
                variant: value ?? null,
              })
              write({ variant: value ?? null })
              if (model) {
                models.variant.set({ providerID: model.provider.id, modelID: model.id }, value ?? undefined)
              }
            }),
          )
        },
        cycle() {
          const items = this.list()
          if (items.length === 0) return
          this.set(
            cycleModelVariant({
              variants: items,
              selected: this.selected(),
              configured: this.configured(),
            }),
          )
        },
      },
    }

    const result = {
      slug: createMemo(() => base64Encode(sdk().directory)),
      model,
      agent,
      /** Whether the engine has said what zero data retention allows: anything that asks a model waits for it (ask.ts). */
      zdr: { answer: zdr.answer, confirm: zdr.confirm },
      session: {
        reset() {
          setStore({ draft: undefined, promoting: undefined })
        },
        /** What was chosen for the draft, and the same given back to its page when that is built again. */
        draft: () => clone(store.draft),
        resume: (draft: State) => setStore("draft", clone(draft)),
        /** The draft's choices as they are now, for a session that is made after its page was left. */
        keep() {
          const next = clone(snapshot())
          const scope = serverSDK().scope
          return (dir: string, session: string) => void (next && handoff.set(handoffKey(scope, dir, session), next))
        },
        /** Carries the draft's choices into its new session; `model` is the one its first prompt was routed to. */
        promote(dir: string, session: string, model?: ModelKey) {
          const next = clone({ ...snapshot(), ...(model ? { model } : {}) })
          if (!next) return
          const key = handoffKey(serverSDK().scope, dir, session)
          handoff.set(key, next)

          if (dir === sdk().directory) {
            setSaved("session", session, next)
          }

          setStore("promoting", next)
          setStore("draft", undefined)
        },
        restore(msg: {
          sessionID: string
          agent: string
          model: ModelKey
          selected?: { providerID: string; modelID: string }
        }) {
          const session = id()
          if (!session) return
          if (msg.sessionID !== session) return
          // Its page can stand before its messages are read: an effort chosen there says nothing of the model.
          const own = saved.session[session]
          if (own?.agent && own.model) return
          if (handoff.has(handoffKey(serverSDK().scope, sdk().directory, session))) return

          // A session on Codium Auto shows Auto again, not the model it picked for the last message.
          const model = ModelPlanStatus.sessionModel(msg)
          // A message sent on Codium Auto does not say which effort was chosen; any other one without had Default.
          const variant = model?.variant ?? (msg.selected ? undefined : null)
          setSaved("session", session, {
            agent: own?.agent ?? msg.agent,
            model: own?.model ?? model,
            // The effort of a model chosen since is its own. One the model does not have counts as none (model-variant.ts).
            variant: own?.model || own?.variant !== undefined ? own.variant : variant,
          })
        },
      },
    }
    return result
  },
})
