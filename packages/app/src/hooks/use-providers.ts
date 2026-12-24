import { isHiddenProvider } from "@/utils/provider-brand"
import { createEffect } from "solid-js"
import { useLanguage } from "@/context/language"
import { useServerSDK } from "@/context/server-sdk"
import { takeProviderNotice } from "@/utils/provider-notices"
import { showToast } from "@/utils/toast"
import { providerEnabled } from "@vectordevai/schema/provider-policy"
import { useServerSync } from "@/context/server-sync"
import { decode64 } from "@/utils/base64"
import { useParams } from "@solidjs/router"
import { Iterable, pipe } from "effect"
import type { Accessor } from "solid-js"
import { selectProviderCatalog } from "./provider-catalog"

export const popularProviders = ["anthropic", "github-copilot", "openai", "google", "openrouter", "vercel"].filter(
  providerEnabled,
)
const popularProviderSet = new Set(popularProviders)
// Built-in catalog entries and explicit custom providers can appear in setup.

type ProviderInfo = ReturnType<typeof selectProviderCatalog>["all"] extends Map<string, infer T> ? T : never

function connectedProvider(provider: ProviderInfo | undefined): ProviderInfo[] {
  return provider ? [provider] : []
}

/** The connected providers of a catalog, without the ones Vector never shows. */
export function connectedProviders(catalog: ReturnType<typeof selectProviderCatalog>) {
  return catalog.connected
    .filter((id) => !isHiddenProvider(id, catalog.all.get(id)))
    .flatMap((id) => connectedProvider(catalog.all.get(id)))
}

export function useProviders(directory?: Accessor<string | undefined>) {
  const serverSync = useServerSync()
  const params = useParams()
  const serverSDK = useServerSDK()
  const language = useLanguage()
  const dir = () => (directory ? directory() : decode64(params.dir))
  const providers = () => {
    const value = dir()
    const projectStore = value ? serverSync().child(value)[0] : undefined
    if (!projectStore) return serverSync().data.provider
    // A project's own settings can close a provider, so the app's list never stands in for a project's while it loads.
    return selectProviderCatalog({
      explicit: true,
      directory: value,
      catalog: { ready: projectStore.provider_ready, providers: projectStore.provider },
    })
  }
  createEffect(() => {
    const directory = dir()
    if (directory ? !serverSync().child(directory)[0].provider_ready : !serverSync().data.ready) return
    for (const item of providers().unavailable ?? []) {
      // Vector Local keeps these off on purpose and keeps the credential; the model picker's Off in Vector Local group
      // says why, so an expected block is not toasted as an ignored credential.
      if (item.reason === "off-in-local") continue
      if (!takeProviderNotice(serverSDK().scope, `credential:${item.id}:${item.reason}`)) continue
      showToast({
        title: language.t("provider.unavailable.title", { provider: providers().all.get(item.id)?.name ?? item.id }),
        // A saved ChatGPT sign-in points at OpenAI's own routes: an API key, or the user's Codex CLI in Host locally.
        description:
          item.id === "openai" && item.reason === "sign-in-paused"
            ? language.t("provider.unavailable.openai.sign-in-paused")
            : language.t(`provider.unavailable.${item.reason}`, { provider: item.id }),
        duration: 10000,
      })
    }
  })
  return {
    all: () => new Map([...providers().all].filter(([id, provider]) => !isHiddenProvider(id, provider))),
    default: () => providers().default,
    /** The connected models the engine says run on a model server someone hosts. */
    hosted: () => providers().hosted ?? [],
    popular: () =>
      pipe(
        providers().all,
        Iterable.map(([, p]) => p),
        Iterable.filter((p) => popularProviderSet.has(p.id)),
        Iterable.filter((p) => !isHiddenProvider(p.id, p)),
        (v) => Array.from(v),
      ),
    connected: () => connectedProviders(providers()),
    paid: () => {
      const connected = new Set(providers().connected)
      return [
        ...Iterable.filter(providers().all, ([id, provider]) => connected.has(id) && !isHiddenProvider(id, provider)),
      ]
    },
  }
}
