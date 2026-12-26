// Settings › Permissions: the folder's Allow always answers, which last until Vector quits and can be removed here, and
// each tool's rule, read-only. The calls, the rules and most words are today's page's (settings-v2/permissions.tsx).
import { Hands } from "@vectordevai/schema/hands"
import type { PermissionRule, VectorClient } from "@vectordevai/sdk/v2/client"
import { VxsButton } from "@vectordevai/ui/signature/recipes/button"
import { createMemo, createResource, createSignal, For, Match, Show, Switch } from "solid-js"
import { permissionAgent, permissionTitle, toolDefaults } from "@/components/settings-v2/permissions-model"
import { useGlobal } from "@/context/global"
import { useLanguage } from "@/context/language"
import { useServer } from "@/context/server"
import { useServerSync } from "@/context/server-sync"
import { oneClick, oneKey } from "@/utils/one-press"
import { defineSettingsPage } from "../../registry/settings-pages"
import { useSettingsFolder } from "../page-data"
import { SettingsCard, SettingsCardRow, SettingsPage, SettingsRow, SettingsSection } from "../parts"
import { settingsEntry } from "../search-index"

function PermissionsPage() {
  const global = useGlobal()
  const server = useServer()
  const language = useLanguage()
  const settings = useSettingsFolder()
  const folder = createMemo(settings.folder)
  const sdk = createMemo(() => (server.current ? global.ensureServerCtx(server.current).sdk : undefined))
  const client = createMemo(() => {
    const directory = folder()
    return directory ? sdk()?.createClient({ directory }) : undefined
  })
  // Keyed: another folder starts again, so one folder's answers never show, or are removed, under another.
  return (
    <Show
      when={client()}
      keyed
      fallback={
        <SettingsPage title={language.t("settings.permissions.title")}>
          <Switch fallback={<p data-vxs-permissions="line">{language.t("settings.permissions.noFolder")}</p>}>
            <Match when={settings.state() === "loading"}>
              <Loading />
            </Match>
            <Match when={settings.state() === "failed"}>
              <LoadFailed />
            </Match>
          </Switch>
        </SettingsPage>
      }
    >
      {(client) => <FolderPermissions client={client} folder={folder()!} />}
    </Show>
  )
}

function FolderPermissions(props: { client: VectorClient; folder: string }) {
  const language = useLanguage()
  const sync = useServerSync()
  // An older server, or one the person is a guest of, knows no modes: its rules alone decide what Manual asks. Nothing
  // is said until the server has answered.
  const asks = (mode: "manual" | "approved.manual", rules: "manual.rules" | "approved.rules") => {
    if (sync().capabilitiesState() === "reading" || sync().capabilitiesUnreached()) return ""
    return language.t(`vxs.settings.permissions.${sync().capabilities().permissionMode ? mode : rules}`)
  }
  const [agents] = createResource(() =>
    props.client.app.agents({}, { throwOnError: true }).then((result) => result.data),
  )
  const [approved, { refetch }] = createResource(() =>
    props.client.permission.approved.list({}, { throwOnError: true }).then((result) => result.data),
  )
  // `latest` throws after a failed read, and before the first answer it hides the page behind the frame's Suspense.
  const agent = createMemo(() => (settled(agents.state) ? permissionAgent(agents.latest ?? []) : undefined))
  // A rule that is still there keeps its object, so its row and the focus in it survive a new list. Answering the same
  // request twice stores it twice; removing it takes both, so it is one row.
  const rules = createMemo<PermissionRule[]>((shown) => {
    if (!settled(approved.state)) return []
    const list = approved.latest ?? []
    return list
      .filter((rule, index) => list.findIndex((other) => sameRule(other, rule)) === index)
      .map((rule) => shown.find((other) => sameRule(other, rule)) ?? rule)
  }, [])
  const [busy, setBusy] = createSignal<PermissionRule>()
  const [failed, setFailed] = createSignal(false)
  const [list, setList] = createSignal<HTMLElement>()

  const title = (permission: string) =>
    permissionTitle(permission, (key) => language.t(key as Parameters<typeof language.t>[0]))

  const remove = async (rule: PermissionRule) => {
    if (busy()) return
    const index = rules().indexOf(rule)
    setBusy(rule)
    setFailed(false)
    const removed = await props.client.permission.approved
      .forget({ permission: rule.permission, pattern: rule.pattern }, { throwOnError: true })
      .then(() => true)
      .catch(() => false)
    setFailed(!removed)
    await refetch()
    setBusy(undefined)
    keepFocus(list(), index)
  }

  return (
    <SettingsPage
      title={language.t("settings.permissions.title")}
      subtitle={
        <>
          {agent() ? language.t("vxs.settings.permissions.about", { agent: agent()!.name }) : undefined}
          {/* An agent's own workspace has its own answers, so the page says whose these are. */}
          <span data-vxs-permissions="folder">{props.folder}</span>
        </>
      }
    >
      <SettingsSection
        title="vxs.settings.permissions.approved"
        description={`${language.t("vxs.settings.permissions.approved.text")} ${asks("approved.manual", "approved.rules")}`}
        body="plain"
      >
        <div ref={setList}>
          <Switch fallback={<Loading />}>
            <Match when={approved.error}>
              <LoadFailed />
            </Match>
            <Match when={rules().length > 0}>
              <SettingsCard label={language.t("vxs.settings.permissions.approved")}>
                <For each={rules()}>
                  {(rule) => (
                    <SettingsCardRow
                      name="permissions.approved"
                      height={52}
                      title={title(rule.permission)}
                      description={<span data-vxs-permissions="pattern">{rule.pattern}</span>}
                    >
                      {/* The one being removed stays enabled, or it would drop the focus. */}
                      <VxsButton
                        kind="ghost"
                        size={24}
                        disabled={!!busy() && busy() !== rule}
                        aria-busy={busy() === rule ? "true" : undefined}
                        aria-label={language.t("vxs.settings.permissions.remove", {
                          permission: title(rule.permission),
                          pattern: rule.pattern,
                        })}
                        onKeyDown={oneKey}
                        onClick={oneClick(() => void remove(rule))}
                      >
                        {language.t("settings.permissions.approved.remove")}
                      </VxsButton>
                    </SettingsCardRow>
                  )}
                </For>
              </SettingsCard>
            </Match>
            <Match when={settled(approved.state)}>
              <p data-vxs-permissions="line">{language.t("settings.permissions.approved.empty")}</p>
            </Match>
          </Switch>
          <Show when={failed()}>
            <p data-vxs-permissions="line" data-tone="error" role="alert">
              {language.t("settings.permissions.approved.removeFailed")}
            </p>
          </Show>
        </div>
      </SettingsSection>

      <SettingsSection
        title="vxs.settings.permissions.tools"
        description={`${asks("manual", "manual.rules")} ${language.t("vxs.settings.permissions.full")}`.trim()}
      >
        <Switch>
          <Match when={agents.error}>
            <LoadFailed />
          </Match>
          <Match when={agents.loading}>
            <Loading />
          </Match>
          <Match when={agent()}>
            {(agent) => (
              <For each={toolDefaults(agent().permission)}>
                {(row) => (
                  <SettingsRow
                    name={`permissions.${row.tool}`}
                    title={title(row.tool)}
                    description={
                      <>
                        {language.t(`settings.permissions.tool.${row.tool}.description`)}
                        <Show when={row.rules.length > 0}>
                          <div data-vxs-permissions="exceptions">
                            {language.t("settings.permissions.rules.specific")}{" "}
                            {row.rules
                              .map(
                                (rule) =>
                                  `${rule.pattern}: ${language.t(`settings.permissions.action.${rule.action}`)}`,
                              )
                              .join(", ")}
                          </div>
                        </Show>
                      </>
                    }
                  >
                    <span data-vxs-permissions="action" data-action={row.action}>
                      {language.t(`settings.permissions.action.${row.action}`)}
                    </span>
                  </SettingsRow>
                )}
              </For>
            )}
          </Match>
        </Switch>
      </SettingsSection>
    </SettingsPage>
  )
}

function Loading() {
  return (
    <p data-vxs-permissions="line" role="status">
      {useLanguage().t("vxs.settings.permissions.loading")}
    </p>
  )
}

function LoadFailed() {
  return (
    <p data-vxs-permissions="line" data-tone="error" role="alert">
      {useLanguage().t("settings.permissions.loadFailed")}
    </p>
  )
}

const settled = (state: string) => state === "ready" || state === "refreshing"
const sameRule = (a: PermissionRule, b: PermissionRule) => a.permission === b.permission && a.pattern === b.pattern

/**
 * A removed row takes the focus with it. The row now in its place gets it, else the last row, else the section's
 * heading. Never taken from anything else.
 */
function keepFocus(list: HTMLElement | undefined, index: number) {
  if (!list?.isConnected || (document.activeElement && document.activeElement !== document.body)) return
  const buttons = list.querySelectorAll<HTMLElement>("button")
  const next = buttons[Math.min(index, buttons.length - 1)] ?? list.closest("section")?.querySelector<HTMLElement>("h2")
  next?.focus({ preventScroll: true })
}

/** The tools the page names. A row stands there for each one the engine has. */
const TOOLS = [
  "read, edit, glob, grep, list, bash, task, skill, lsp",
  "todo write, web fetch, web search",
  "external directory, doom loop",
  `${Hands.NAME} app access, sensitive actions`,
  "prompt files, agent marker, learned skill",
  "publish, supabase, environment variables, hosting settings",
  // Only among the approvals an earlier version saved.
  "inspect database",
]

export default defineSettingsPage({
  ...settingsEntry("permissions"),
  component: PermissionsPage,
  search: [
    { section: "vxs.settings.permissions.approved", keywords: ["allow", "always", "approvals", "remove", "forget"] },
    { section: "vxs.settings.permissions.tools", keywords: ["rules", "ask", "allow", "deny", "exceptions", ...TOOLS] },
  ],
})
