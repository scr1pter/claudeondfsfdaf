// Settings › Browser: the Settings-General board's page=browser. Access is permission rules in the engine's global
// config (browser-model.ts), Profile is the desktop's browser-data.ts, Links is frame/link-store.ts with
// feeds/open-links.feed.ts. Profile and Links are about Vector's own browser, so only the desktop app draws them.
import { VxsIcon } from "@vectordevai/ui/signature/icon"
import { VxsButton } from "@vectordevai/ui/signature/recipes/button"
import { showVxsToast } from "@vectordevai/ui/signature/recipes/toast"
import { createMemo, createSignal, createUniqueId, For, Show, Suspense } from "solid-js"
import { nothingRunning } from "@/components/settings-v2/subagent-switches"
import { useRunningWork } from "@/components/settings-v2/use-running-work"
import { useLanguage } from "@/context/language"
import { usePlatform } from "@/context/platform"
import { useServerSync } from "@/context/server-sync"
import { formatServerError } from "@/utils/server-errors"
import { oneClick, oneKey } from "@/utils/one-press"
import { signatureSample } from "../../data/sample"
import { useFrameContext } from "../../frame/frame-context"
import { useShellLinks } from "../../frame/link-store"
import { defineSettingsPage } from "../../registry/settings-pages"
import { ImportSignins, refreshImported } from "../../screens/browser/import-signins"
import {
  SettingsCard,
  SettingsCardRow,
  SettingsNote,
  SettingsPage,
  SettingsRow,
  SettingsSection,
  SettingsSelect,
  SettingsSwitch,
} from "../parts"
import { settingsEntry } from "../search-index"
import {
  browserOn,
  browserWritable,
  newSites,
  newSitesPatch,
  newSitesWritable,
  removable,
  sitePatch,
  sites,
  sitesWritable,
  type BrowserRules,
  type Site,
  type SiteAccess,
} from "./browser-model"
import { LocalServers } from "./browser-servers"
import { useStopWorkQuestion } from "./stop-work"

function BrowserPage() {
  const ctx = useFrameContext()
  return (
    <SettingsPage title={ctx.t("vxs.settings.browser.title")} subtitle={ctx.t("vxs.settings.browser.subtitle")}>
      <Access />
      <Profile />
      <Links />
      <Checks />
      {/* Reading the repository's files must not blank the rest of the page. */}
      <Suspense>
        <LocalServers />
      </Suspense>
    </SettingsPage>
  )
}

/** Saving reloads the engine, which stops what is running, so ask first as the Agents and Playbooks pages do. */
function useAskedSave() {
  const language = useLanguage()
  const work = useRunningWork({ settled: true })
  const question = useStopWorkQuestion()
  return {
    confirm: (title: string, apply: () => void) => {
      void work.currentWork().then((current) => {
        if (nothingRunning(current)) return apply()
        question.ask({ title, work: current, confirm: language.t("vxs.settings.playbooks.confirm"), onConfirm: apply })
      })
    },
    dialog: question.dialog,
  }
}

function Access() {
  const ctx = useFrameContext()
  const language = useLanguage()
  const serverSync = useServerSync()
  const heading = createUniqueId()
  // Until the engine's config is read, nothing may be written: a "*" added blind would undo the rules in the file.
  // A company lock on `permission` puts the person's own rules out of force and refuses every write.
  const locked = () => !!serverSync().globalConfig()?.locked?.includes("permission")
  const loaded = () => !!serverSync().globalConfig() && !serverSync().globalConfigFailed() && !locked()
  const rules = (): BrowserRules => {
    const permission = serverSync().globalConfig()?.permission
    return typeof permission === "object" && permission ? (permission as BrowserRules) : {}
  }
  const on = () => browserOn(rules())
  const list = createMemo(() => sites(rules()))
  const mayChange = createMemo(() => sitesWritable(rules()))
  const mayRemove = createMemo(() => removable(rules()))

  const asked = useAskedSave()
  const save = (permission: Record<string, unknown>, done: string) =>
    asked.confirm(
      ctx.t("vxs.settings.browser.access"),
      () =>
        void serverSync()
          .updateConfig({
            permission: permission as NonNullable<ReturnType<typeof serverSync>["data"]["config"]["permission"]>,
          })
          .then(() => showVxsToast({ title: done, variant: "pill", duration: 2400 }))
          .catch((error: unknown) =>
            showVxsToast({
              title: ctx.t("vxs.settings.browser.failed"),
              description: formatServerError(error, language.t),
              dismissLabel: language.t("common.dismiss"),
            }),
          ),
    )

  const access = (site: Site, value: SiteAccess) =>
    save(sitePatch(rules(), site.key, value), ctx.t("vxs.settings.browser.saved"))

  return (
    <SettingsSection title="vxs.settings.browser.access" description={ctx.t("vxs.settings.browser.access.text")}>
      <Show when={locked()}>
        <SettingsNote kind="text">{ctx.t("vxs.settings.browser.locked")}</SettingsNote>
      </Show>
      <SettingsRow title={ctx.t("vxs.settings.browser.use")} description={ctx.t("vxs.settings.browser.use.text")}>
        {(row) => (
          <SettingsSwitch
            {...row}
            checked={on()}
            disabled={!loaded() || !browserWritable(rules())}
            onChange={(value) =>
              save(
                { browser: value ? "allow" : "deny" },
                ctx.t(value ? "vxs.settings.browser.use.on" : "vxs.settings.browser.use.off"),
              )
            }
          />
        )}
      </SettingsRow>
      <SettingsRow title={ctx.t("vxs.settings.browser.new")} description={ctx.t("vxs.settings.browser.new.text")}>
        {(row) => (
          <SettingsSelect
            {...row}
            value={newSites(rules()) ?? "custom"}
            placeholder={ctx.t("vxs.settings.browser.custom")}
            disabled={!loaded() || !on() || !newSitesWritable(rules())}
            options={[
              {
                value: "ask",
                label: ctx.t("vxs.settings.browser.new.ask"),
                note: ctx.t("vxs.settings.browser.default"),
              },
              { value: "allow", label: ctx.t("vxs.settings.browser.new.allow") },
              { value: "read", label: ctx.t("vxs.settings.browser.read") },
              { value: "block", label: ctx.t("vxs.settings.browser.new.block") },
            ]}
            onChange={(value) => {
              if (value !== "custom") save(newSitesPatch(rules(), value), ctx.t("vxs.settings.browser.saved"))
            }}
          />
        )}
      </SettingsRow>
      <div data-u37="sites">
        <div data-part="head">
          <div id={heading} data-part="title">
            {ctx.t("vxs.settings.browser.sites")}
          </div>
          <span data-part="count">{list().length}</span>
        </div>
        <div data-part="description">
          {ctx.t(
            newSites(rules()) === "ask" ? "vxs.settings.browser.sites.text" : "vxs.settings.browser.sites.text.decided",
          )}
        </div>
        <SettingsCard label={ctx.t("vxs.settings.browser.sites")}>
          <Show
            when={list().length > 0}
            fallback={
              <div data-u37="empty" role="listitem">
                {ctx.t("vxs.settings.browser.sites.empty")}
              </div>
            }
          >
            <For each={list().map((site) => site.key)}>
              {(key) => {
                // Keyed by the pattern, so a row keeps its menu button (and the focus) when its value changes.
                const site = () => list().find((item) => item.key === key)!
                return (
                  <SettingsCardRow
                    glyph={<VxsIcon name="globe" size={14} />}
                    title={
                      <span data-u37="site">
                        <span data-part="host">{site().host}</span>
                        <Show when={site().local}>
                          <span data-u37="tag">{ctx.t("vxs.settings.browser.local")}</span>
                        </Show>
                      </span>
                    }
                  >
                    <span data-u37={site().local ? "fixed" : undefined}>
                      <SettingsSelect
                        aria-label={ctx.t("vxs.settings.browser.site.access", { host: site().host })}
                        value={site().access ?? "custom"}
                        placeholder={ctx.t(
                          site().asks ? "vxs.settings.browser.new.ask" : "vxs.settings.browser.custom",
                        )}
                        // An address of this computer never asks and is never refused, so its choice would do nothing.
                        disabled={!loaded() || !on() || site().local || !mayChange()}
                        menuWidth={200}
                        options={[
                          { value: "use", label: ctx.t("vxs.settings.browser.site.use") },
                          { value: "read", label: ctx.t("vxs.settings.browser.read") },
                          { value: "blocked", label: ctx.t("vxs.settings.browser.site.blocked") },
                        ]}
                        onChange={(value) => {
                          if (value !== "custom") access(site(), value)
                        }}
                      />
                    </span>
                    <VxsButton
                      kind="ghost"
                      size={24}
                      aria-label={ctx.t("vxs.settings.browser.site.removeNamed", { host: site().host })}
                      disabled={!loaded() || !mayRemove()}
                      onKeyDown={oneKey}
                      onClick={oneClick(() =>
                        save(
                          sitePatch(rules(), key, "removed"),
                          ctx.t("vxs.settings.browser.site.removed", { host: site().host }),
                        ),
                      )}
                    >
                      {ctx.t("vxs.settings.browser.site.remove")}
                    </VxsButton>
                  </SettingsCardRow>
                )
              }}
            </For>
          </Show>
        </SettingsCard>
      </div>
      {asked.dialog()}
    </SettingsSection>
  )
}

const announce = (title: string) => showVxsToast({ title, variant: "pill", duration: 2400 })

/** The sample stands in for the desktop app in the board comparison and the tests of the web build. */
const desktopBrowser = () => !!signatureSample()?.settings?.desktopBrowser

function Profile() {
  const ctx = useFrameContext()
  const platform = usePlatform()
  const profile = platform.browserProfile
  // Nothing is claimed before it is read, nor when it cannot be: the switch then stands off and cannot be used.
  const [remember, setRemember] = createSignal(profile ? undefined : true)
  const [unread, setUnread] = createSignal(false)
  const [asking, setAsking] = createSignal(false)
  void profile?.remembers().then(setRemember, () => setUnread(true))
  return (
    <Show when={profile || desktopBrowser()}>
      <SettingsSection title="vxs.settings.browser.profile" description={ctx.t("vxs.settings.browser.profile.text")}>
        <SettingsRow
          title={ctx.t("vxs.settings.browser.remember")}
          description={[
            ctx.t("vxs.settings.browser.remember.text"),
            remember() === false ? ctx.t("vxs.settings.browser.remember.off") : "",
            unread() ? ctx.t("vxs.settings.browser.remember.unread") : "",
          ]
            .filter(Boolean)
            .join(" ")}
        >
          {(row) => (
            <SettingsSwitch
              {...row}
              checked={!!remember()}
              disabled={remember() === undefined}
              onChange={(value) => {
                setRemember(value)
                void profile?.setRemember(value).then(
                  () => announce(ctx.t("vxs.settings.browser.saved")),
                  () => {
                    setRemember(!value)
                    announce(ctx.t("vxs.settings.browser.failed"))
                  },
                )
              }}
            />
          )}
        </SettingsRow>
        <ImportSignins />
        <div data-u37="actions">
          <VxsButton kind="danger" size={28} aria-expanded={asking()} onClick={() => setAsking(!asking())}>
            {ctx.t("vxs.settings.browser.clear")}
          </VxsButton>
        </div>
        <Show when={asking()}>
          <SettingsNote
            kind="danger"
            label={ctx.t("vxs.settings.browser.clear.confirm")}
            actions={
              <>
                <VxsButton
                  kind="danger"
                  size={24}
                  onClick={() => {
                    setAsking(false)
                    void profile?.clear().then(
                      () => {
                        announce(ctx.t("vxs.settings.browser.clear.done"))
                        void refreshImported()
                      },
                      () => announce(ctx.t("vxs.settings.browser.clear.failed")),
                    )
                  }}
                >
                  {ctx.t("vxs.settings.browser.clear.yes")}
                </VxsButton>
                <VxsButton kind="ghost" size={24} onClick={() => setAsking(false)}>
                  {ctx.t("vxs.settings.browser.clear.no")}
                </VxsButton>
              </>
            }
          >
            {ctx.t("vxs.settings.browser.clear.text")}
          </SettingsNote>
        </Show>
      </SettingsSection>
    </Show>
  )
}

function Links() {
  const ctx = useFrameContext()
  const platform = usePlatform()
  const links = useShellLinks()
  return (
    <Show when={platform.browserProfile || desktopBrowser()}>
      <SettingsSection title="vxs.settings.browser.links" description={ctx.t("vxs.settings.browser.links.text")}>
        <SettingsRow
          title={ctx.t("vxs.settings.browser.open")}
          description={ctx.t(
            // A browser build names no system, so the keyboard the page runs on decides.
            (platform.os ? platform.os === "macos" : /Mac|iPhone|iPad/.test(navigator.platform))
              ? "vxs.settings.browser.open.mac"
              : "vxs.settings.browser.open.other",
          )}
        >
          {(row) => (
            <SettingsSelect
              {...row}
              value={links.target()}
              menuWidth={220}
              options={[
                { value: "vector", label: ctx.t("vxs.settings.browser.open.vector") },
                { value: "system", label: ctx.t("vxs.settings.browser.open.system") },
              ]}
              onChange={(value) => {
                links.setTarget(value)
                announce(ctx.t("vxs.settings.browser.saved"))
              }}
            />
          )}
        </SettingsRow>
      </SettingsSection>
    </Show>
  )
}

/** The engine adds the instruction to check pages only while this is on (session/prompt.ts). */
function Checks() {
  const ctx = useFrameContext()
  const platform = usePlatform()
  const language = useLanguage()
  const serverSync = useServerSync()
  const asked = useAskedSave()
  const config = () => serverSync().globalConfig()
  const on = () => !!config()?.experimental?.browser_check
  const usable = () => {
    const permission = config()?.permission
    return (
      !!config() &&
      !config()?.locked?.includes("experimental") &&
      browserOn(typeof permission === "object" && permission ? (permission as BrowserRules) : {})
    )
  }
  return (
    <Show when={platform.browserProfile || desktopBrowser()}>
      <SettingsSection title="vxs.settings.browser.checks" description={ctx.t("vxs.settings.browser.checks.text")}>
        <SettingsRow title={ctx.t("vxs.settings.browser.check")} description={ctx.t("vxs.settings.browser.check.text")}>
          {(row) => (
            <SettingsSwitch
              {...row}
              checked={on()}
              disabled={!usable()}
              onChange={(value) =>
                asked.confirm(
                  ctx.t("vxs.settings.browser.checks"),
                  () =>
                    void serverSync()
                      .updateConfig({ experimental: { browser_check: value } })
                      .then(() => announce(ctx.t("vxs.settings.browser.saved")))
                      .catch((error: unknown) =>
                        showVxsToast({
                          title: ctx.t("vxs.settings.browser.failed"),
                          description: formatServerError(error, language.t),
                          dismissLabel: language.t("common.dismiss"),
                        }),
                      ),
                )
              }
            />
          )}
        </SettingsRow>
        {asked.dialog()}
      </SettingsSection>
    </Show>
  )
}

export default defineSettingsPage({
  ...settingsEntry("browser"),
  component: BrowserPage,
  search: [
    { section: "vxs.settings.browser.access", keywords: ["browser", "sites", "permission", "block", "allow"] },
    { section: "vxs.settings.browser.access", row: "vxs.settings.browser.use", keywords: ["allow", "turn off"] },
    {
      section: "vxs.settings.browser.access",
      row: "vxs.settings.browser.new",
      keywords: ["permission", "ask", "allow", "block"],
    },
    { section: "vxs.settings.browser.profile", keywords: ["cookies", "sign in", "clear", "browsing data"] },
    { section: "vxs.settings.browser.profile", row: "vxs.settings.browser.remember", keywords: ["cookies", "logins"] },
    { section: "vxs.settings.browser.profile", row: "vxs.browser.import", keywords: ["chrome", "cookies", "logins"] },
    { section: "vxs.settings.browser.links", keywords: ["links", "open", "default browser"] },
    { section: "vxs.settings.browser.links", row: "vxs.settings.browser.open", keywords: ["default browser"] },
    { section: "vxs.settings.browser.checks", keywords: ["check", "verify", "errors", "page"] },
    { section: "vxs.settings.browser.checks", row: "vxs.settings.browser.check", keywords: ["verify"] },
    { section: "vxs.settings.browser.servers", keywords: ["dev server", "localhost", "stop"] },
  ],
})
