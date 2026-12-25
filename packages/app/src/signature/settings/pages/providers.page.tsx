// Settings › Providers & keys: the Settings-General board's page=providers. Connecting opens the Onboarding board's
// dialogs (screens/onboarding), disconnecting makes today's calls (components/settings-v2/providers.tsx, which stays in
// use with shell.signature off). A key is typed only into those dialogs; this page never reads one.
import { Billing } from "@vectordevai/schema/billing"
import { providerEnabled, providerRuntimeEnabled } from "@vectordevai/schema/provider-policy"
import { useDialog } from "@vectordevai/ui/context/dialog"
import { VxsIcon } from "@vectordevai/ui/signature/icon"
import { VxsButton } from "@vectordevai/ui/signature/recipes/button"
import { showVxsToast } from "@vectordevai/ui/signature/recipes/toast"
import { createMemo, createResource, createUniqueId, For, onCleanup, Show, type JSX } from "solid-js"
import { createStore } from "solid-js/store"
import { disconnectProvider } from "@/components/provider-disconnect"
import { useLanguage } from "@/context/language"
import { usePlatform } from "@/context/platform"
import { useServerSDK } from "@/context/server-sdk"
import { useServerSync } from "@/context/server-sync"
import { OffInLocal } from "@/features/local/off-in-local"
import { popularProviders, useProviders } from "@/hooks/use-providers"
import { brandProviderName } from "@/utils/provider-brand"
import { onCodiumChange } from "@/vector-account"
import { oneClick, oneKey } from "@/utils/one-press"
import { signatureSample } from "../../data/sample"
import { useFrameContext } from "../../frame/frame-context"
import { defineSettingsPage, type SettingsSearchEntry } from "../../registry/settings-pages"
import { DialogConnectModel } from "../../screens/onboarding/dialog-connect"
import { DialogCustomModel } from "../../screens/onboarding/dialog-custom"
import { DialogProviderSteps } from "../../screens/onboarding/dialog-provider"
import { settingsShown } from "../facts"
import { SettingsCard, SettingsCardRow, SettingsPage, SettingsSection } from "../parts"
import { settingsEntry } from "../search-index"
import { Organization } from "./organization"

type ProviderItem = ReturnType<ReturnType<typeof useProviders>["connected"]>[number]
/** A provider disconnected here keeps its row, with Connect, until the page is left. `at`: its place among the rows. */
type Left = Record<string, { id: string; name: string; tag: string; at: number }>

const PROVIDER_NOTES = [
  { match: (id: string) => id === "anthropic", key: "dialog.provider.anthropic.note" },
  { match: (id: string) => !providerEnabled(id), key: "dialog.provider.copilot.note" },
  { match: (id: string) => id === "openai", key: "dialog.provider.openai.note" },
  { match: (id: string) => id === "google", key: "dialog.provider.google.note" },
  { match: (id: string) => id === "openrouter", key: "dialog.provider.openrouter.note" },
  { match: (id: string) => id === "vercel", key: "dialog.provider.vercel.note" },
] as const

/** The board lists three popular providers; the rest are behind "Show more providers". */
const POPULAR_SHOWN = 3

function ProvidersPage() {
  const ctx = useFrameContext()
  const platform = usePlatform()
  const [left, setLeft] = createStore<Left>({})
  return (
    <SettingsPage title={ctx.t("vxs.settings.providers.title")} subtitle={ctx.t("vxs.settings.providers.subtitle")}>
      <OffInLocal source={["cloud-inference", "chatgpt-signin", "vector-free-models"]} named />
      <Connected left={left} onLeave={(item) => setLeft(item.id, item)} />
      <Popular left={left} />
      <Custom />
      {/* The choice stands on Account, which a browser does not have. */}
      <Show when={!platform.vectorAccount}>
        <Organization />
      </Show>
    </SettingsPage>
  )
}

function Tag(props: { children: JSX.Element }) {
  return <span data-u37="tag">{props.children}</span>
}

function Name(props: { name: string; tag: string }) {
  return (
    <span data-u37="name">
      <span>{props.name}</span>
      <Tag>{props.tag}</Tag>
    </span>
  )
}

function Connected(props: { left: Left; onLeave: (item: Left[string]) => void }) {
  const ctx = useFrameContext()
  const language = useLanguage()
  const dialog = useDialog()
  const platform = usePlatform()
  const serverSdk = useServerSDK()
  const serverSync = useServerSync()
  const providers = useProviders()

  // Vector Codium has a plan, not a key: it is listed with the plan's name and has nothing to disconnect.
  const connected = createMemo(() => providers.connected().filter((provider) => provider.id !== "vector"))
  const codium = createMemo(() => connected().find((provider) => provider.id === Billing.CODIUM_PROVIDER_ID))
  const others = createMemo(() => connected().filter((provider) => provider.id !== Billing.CODIUM_PROVIDER_ID))
  const rows = createMemo(() =>
    Object.values(props.left)
      .filter((item) => providers.all().has(item.id) && !others().some((provider) => provider.id === item.id))
      .sort((a, b) => a.at - b.at)
      .reduce<(ProviderItem | Left[string])[]>((list, item) => list.toSpliced(item.at, 0, item), others()),
  )
  const [status, { refetch }] = createResource(
    () => (platform.vectorAccount?.codium ? true : false),
    () => platform.vectorAccount?.codium?.().catch(() => undefined),
    // With a first value the row shows its plan-less text at once; without one the page is blank until this answers.
    { initialValue: undefined },
  )
  onCleanup(onCodiumChange(() => void refetch()))
  const included = () => {
    const plan = status.latest?.plan?.name ?? signatureSample().account?.plan
    if (!plan) return ctx.t("vxs.settings.providers.codium.included")
    return ctx.t("vxs.settings.providers.codium.plan", {
      plan: plan.includes("Codium") ? plan : `Codium ${plan}`,
    })
  }

  const isConfigCustom = (providerID: string) => {
    const provider = serverSync().data.config.provider?.[providerID]
    if (!provider) return false
    if (provider.npm !== "@ai-sdk/openai-compatible") return false
    return !!provider.models && Object.keys(provider.models).length > 0
  }

  const source = (item: ProviderItem) => ("source" in item ? item.source : undefined)

  const tag = (item: ProviderItem) => {
    const current = source(item)
    if (current === "env") return language.t("settings.providers.tag.environment")
    if (current === "api") return language.t("provider.connect.method.apiKey")
    if (current === "config")
      return language.t(isConfigCustom(item.id) ? "settings.providers.tag.custom" : "settings.providers.tag.config")
    if (current === "custom") return language.t("settings.providers.tag.custom")
    return language.t("settings.providers.tag.other")
  }

  const about = (item: ProviderItem) => {
    const current = source(item)
    if (current === "env") return language.t("settings.providers.connected.environmentDescription")
    if (current === "api") return ctx.t("vxs.settings.providers.from.api")
    if (current === "config") return ctx.t("vxs.settings.providers.from.config")
    if (current === "custom") return ctx.t("vxs.settings.providers.from.custom")
    return undefined
  }

  // A provider that stays listed after Disconnect (set up in a config file or on this computer) says why under its row,
  // until the page is left.
  const [stays, setStays] = createStore<Record<string, { note: string; source: string | undefined }>>({})
  // The note holds only while the provider is still set up the way it was: a new key says nothing about the old one.
  const stayed = (item: ProviderItem) => (stays[item.id]?.source === source(item) ? stays[item.id]?.note : undefined)

  const failed = (error: unknown) =>
    showVxsToast({
      title: language.t("common.requestFailed"),
      description: error instanceof Error ? error.message : String(error),
      dismissLabel: language.t("common.dismiss"),
    })

  const disable = async (providerID: string, name: string) => {
    const before = serverSync().data.config.disabled_providers ?? []
    const next = before.includes(providerID) ? before : [...before, providerID]
    serverSync().set("config", "disabled_providers", next)
    await serverSync()
      .updateConfig({ disabled_providers: next })
      .then(() =>
        showVxsToast({
          title: language.t("provider.disconnect.toast.disconnected.title", { provider: name }),
          description: language.t("provider.disconnect.toast.disconnected.description", { provider: name }),
        }),
      )
      .catch((error: unknown) => {
        serverSync().set("config", "disabled_providers", before)
        failed(error)
      })
  }

  const disconnect = async (item: ProviderItem) => {
    const name = brandProviderName(item.id, item.name)
    if (isConfigCustom(item.id)) {
      await serverSdk()
        .client.auth.remove({ providerID: item.id })
        .catch(() => undefined)
      await disable(item.id, name)
      return
    }
    // It shows only once the provider is off the list.
    props.onLeave({ id: item.id, name, tag: tag(item), at: rows().indexOf(item) })
    await disconnectProvider({
      client: serverSdk().client,
      providerID: item.id,
      name,
      source: source(item),
      env: item.env,
      t: language.t,
    })
      .then((notice) => {
        const gone = notice.title === language.t("provider.disconnect.toast.disconnected.title", { provider: name })
        if (gone) return void showVxsToast({ title: notice.title, description: notice.description })
        setStays(item.id, { note: `${notice.title}. ${notice.description}`, source: source(item) })
      })
      .catch(failed)
  }

  return (
    <SettingsSection
      title="vxs.settings.providers.connected"
      description={ctx.t("vxs.settings.providers.connected.text")}
    >
      <div data-u37="card" data-component="connected-providers-section">
        <SettingsCard label={ctx.t("vxs.settings.providers.connected")}>
          <Show when={codium()}>
            {(item) => (
              <SettingsCardRow
                glyph="settings-provider"
                title={<Name name={brandProviderName(item().id, item().name)} tag="Codium" />}
                description={included()}
              />
            )}
          </Show>
          <For each={rows()}>
            {(item) => {
              if ("at" in item)
                return (
                  <SettingsCardRow
                    glyph="settings-provider"
                    title={<Name name={item.name} tag={item.tag} />}
                    description={ctx.t("vxs.settings.providers.notConnected")}
                  >
                    <VxsButton
                      ref={(button: HTMLElement) =>
                        // The keyboard was on Disconnect, which this one replaces.
                        queueMicrotask(
                          () => document.activeElement === document.body && button.focus({ preventScroll: true }),
                        )
                      }
                      size={24}
                      aria-label={ctx.t("vxs.settings.providers.connectNamed", { provider: item.name })}
                      onClick={() => connectProvider(dialog, item.id)}
                    >
                      {language.t("common.connect")}
                    </VxsButton>
                  </SettingsCardRow>
                )
              return (
                <SettingsCardRow
                  glyph="settings-provider"
                  title={<Name name={brandProviderName(item.id, item.name)} tag={tag(item)} />}
                  description={stayed(item) ?? about(item)}
                >
                  <Show when={source(item) !== "env"}>
                    <VxsButton
                      kind="ghost"
                      size={24}
                      aria-label={ctx.t("vxs.settings.providers.disconnectNamed", {
                        provider: brandProviderName(item.id, item.name),
                      })}
                      onKeyDown={oneKey}
                      onClick={oneClick(() => void disconnect(item))}
                    >
                      {language.t("common.disconnect")}
                    </VxsButton>
                  </Show>
                </SettingsCardRow>
              )
            }}
          </For>
          <Show when={!codium() && rows().length === 0}>
            <div data-u37="empty" role="listitem">
              {language.t("settings.providers.connected.empty")}
            </div>
          </Show>
        </SettingsCard>
      </div>
    </SettingsSection>
  )
}

const connectProvider = (dialog: ReturnType<typeof useDialog>, id: string) =>
  dialog.show(() => <DialogProviderSteps provider={id} onBack={() => dialog.show(() => <DialogConnectModel />)} />)

function Popular(props: { left: Left }) {
  const ctx = useFrameContext()
  const language = useLanguage()
  const dialog = useDialog()
  const providers = useProviders()

  const popular = createMemo(() => {
    const connected = new Set(providers.connected().map((provider) => provider.id))
    return providers
      .popular()
      .filter((provider) => provider.id !== "vector" && provider.id !== Billing.CODIUM_PROVIDER_ID)
      .filter((provider) => !connected.has(provider.id) && !props.left[provider.id])
      .sort((a, b) => popularProviders.indexOf(a.id) - popularProviders.indexOf(b.id))
      .slice(0, POPULAR_SHOWN)
  })

  const note = (id: string) => {
    const key = PROVIDER_NOTES.find((item) => item.match(id))?.key
    if (key === "dialog.provider.copilot.note" && providerRuntimeEnabled(id, providers.all().get(id))) return
    return key ? language.t(key) : undefined
  }

  return (
    <SettingsSection title="vxs.settings.providers.popular" description={ctx.t("vxs.settings.providers.popular.text")}>
      <div data-u37="card">
        <Show when={popular().length > 0}>
          <SettingsCard label={ctx.t("vxs.settings.providers.popular")}>
            <For each={popular()}>
              {(item) => (
                <SettingsCardRow
                  glyph="settings-provider"
                  title={<span data-u37="popular">{brandProviderName(item.id, item.name)}</span>}
                  description={note(item.id) ? <span data-u37="popular">{note(item.id)}</span> : undefined}
                >
                  <VxsButton
                    size={24}
                    aria-label={ctx.t("vxs.settings.providers.connectNamed", {
                      provider: brandProviderName(item.id, item.name),
                    })}
                    onClick={() => connectProvider(dialog, item.id)}
                  >
                    {language.t("common.connect")}
                  </VxsButton>
                </SettingsCardRow>
              )}
            </For>
          </SettingsCard>
        </Show>
        <button type="button" data-u37="more" onClick={() => dialog.show(() => <DialogConnectModel />)}>
          {ctx.t("vxs.settings.providers.more")}
          <VxsIcon name="chevron-down" size={12} />
        </button>
      </div>
    </SettingsSection>
  )
}

function Custom() {
  const ctx = useFrameContext()
  const language = useLanguage()
  const dialog = useDialog()
  const id = createUniqueId()
  return (
    <SettingsSection label={ctx.t("vxs.settings.providers.custom")} body="plain">
      {/* The heading carries a tag, which the shared one cannot; data-section is what Search scrolls to. */}
      <div data-u37="custom" data-section="vxs.settings.providers.custom" data-component="custom-provider-section">
        <div data-part="head">
          <h2 id={id} data-part="title" tabIndex={-1}>
            {ctx.t("vxs.settings.providers.custom")}
          </h2>
          <Tag>{language.t("settings.providers.tag.custom")}</Tag>
        </div>
        <p data-part="description">{ctx.t("vxs.settings.providers.custom.text")}</p>
        <div data-part="row">
          <span>{ctx.t("vxs.settings.providers.custom.add")}</span>
          <VxsButton
            aria-describedby={id}
            onClick={() => dialog.show(() => <DialogCustomModel onBack={() => dialog.close()} />)}
          >
            {language.t("common.connect")}
          </VxsButton>
        </div>
      </div>
    </SettingsSection>
  )
}

export default defineSettingsPage({
  ...settingsEntry("providers"),
  component: ProvidersPage,
  get search(): SettingsSearchEntry[] {
    return [
      { section: "vxs.settings.providers.connected", keywords: ["api", "key", "disconnect"] },
      { section: "vxs.settings.providers.popular", keywords: ["connect", "api", "key", ...popularProviders] },
      { section: "vxs.settings.providers.custom", keywords: ["base", "url", "openai", "compatible", "gateway"] },
      // Stands here only where there is no Account page.
      ...(settingsShown("account")
        ? []
        : [{ section: "vxs.settings.account.organization" as const, keywords: ["organization"] }]),
    ]
  },
})
