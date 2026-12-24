import type { PermissionRule, VectorClient } from "@vectordevai/sdk/v2/client"
import { createMemo, createResource, createSignal, For, Show } from "solid-js"
import { useGlobal } from "@/context/global"
import { useLanguage } from "@/context/language"
import { useServer } from "@/context/server"
import { permissionAgent, permissionTitle, toolDefaults } from "./permissions-model"

// Settings › Permissions: the folder's Allow always answers, which last until Vector quits and can be removed here, and
// each tool's rule, read-only. Rules themselves are changed in the settings file.
export function SettingsPermissionsV2(props: { repositoryPath?: string; sessionDirectory?: string }) {
  const global = useGlobal()
  const server = useServer()
  const language = useLanguage()
  const client = createMemo(() => {
    const conn = server.current
    const directory = props.sessionDirectory ?? props.repositoryPath
    if (!conn || !directory) return undefined
    return global.ensureServerCtx(conn).sdk.createClient({ directory })
  })
  const [agents] = createResource(client, (sdk) =>
    sdk.app.agents({}, { throwOnError: true }).then((result) => result.data),
  )
  const [approved, { refetch }] = createResource(client, (sdk) =>
    sdk.permission.approved.list({}, { throwOnError: true }).then((result) => result.data),
  )
  // Reading `agents.latest` after a failed read throws its error, which would reach the app's error page.
  const agent = createMemo(() => permissionAgent(agents.error ? [] : (agents.latest ?? [])))
  const [busy, setBusy] = createSignal("")
  const [error, setError] = createSignal("")

  const title = (permission: string) =>
    permissionTitle(permission, (key) => language.t(key as Parameters<typeof language.t>[0]))

  const remove = async (sdk: VectorClient, rule: PermissionRule) => {
    const key = `${rule.permission}\n${rule.pattern}`
    if (busy()) return
    setBusy(key)
    setError("")
    const removed = await sdk.permission.approved
      .forget({ permission: rule.permission, pattern: rule.pattern }, { throwOnError: true })
      .then(() => true)
      .catch(() => false)
    setBusy("")
    if (!removed) setError(language.t("settings.permissions.approved.removeFailed"))
    void refetch()
  }

  return (
    <section class="settings-v2-page" data-component="settings-permissions">
      <div class="settings-v2-page-hero">
        <div>
          <h2 class="settings-v2-page-title">{language.t("settings.permissions.title")}</h2>
          <Show when={agent()}>
            {(item) => (
              <p class="settings-v2-page-subtitle">
                {language.t("settings.permissions.page.description", { agent: item().name })}
              </p>
            )}
          </Show>
        </div>
      </div>

      <Show when={client()} fallback={<Notice description={language.t("settings.permissions.noFolder")} />} keyed>
        {(sdk) => (
          <>
            <div class="settings-v2-card settings-v2-card--wide" data-section="approved">
              <div class="settings-v2-card-head">
                <div class="settings-v2-card-copy">
                  <h3 class="settings-v2-card-title">{language.t("settings.permissions.approved.title")}</h3>
                  <p class="settings-v2-card-description">{language.t("settings.permissions.approved.description")}</p>
                </div>
              </div>
              <div class="settings-v2-card-body">
                <Show when={!approved.error} fallback={<p>{language.t("settings.permissions.loadFailed")}</p>}>
                  <For
                    each={approved.latest ?? []}
                    fallback={
                      <Show when={approved.latest}>
                        <p class="settings-v2-row-description">{language.t("settings.permissions.approved.empty")}</p>
                      </Show>
                    }
                  >
                    {(rule) => (
                      <div class="settings-v2-row-modern" data-row="approved">
                        <div class="settings-v2-row-copy">
                          <div class="settings-v2-row-title">{title(rule.permission)}</div>
                          <div class="settings-v2-row-description">
                            <code>{rule.pattern}</code>
                          </div>
                        </div>
                        <div class="settings-v2-row-control settings-v2-row-control--compact">
                          <button
                            type="button"
                            class="settings-v2-action"
                            disabled={busy() !== ""}
                            onClick={() => void remove(sdk, rule)}
                          >
                            {language.t("settings.permissions.approved.remove")}
                          </button>
                        </div>
                      </div>
                    )}
                  </For>
                </Show>
                <Show when={error()}>
                  <p class="settings-v2-error" role="alert">
                    {error()}
                  </p>
                </Show>
              </div>
            </div>

            <div class="settings-v2-card settings-v2-card--wide" data-section="defaults">
              <div class="settings-v2-card-head">
                <div class="settings-v2-card-copy">
                  <h3 class="settings-v2-card-title">{language.t("settings.permissions.section.tools")}</h3>
                </div>
              </div>
              <div class="settings-v2-card-body">
                <Show
                  when={agent()}
                  fallback={
                    <Show when={agents.error}>
                      <p>{language.t("settings.permissions.loadFailed")}</p>
                    </Show>
                  }
                >
                  {(item) => (
                    <For each={toolDefaults(item().permission)}>
                      {(row) => (
                        <div class="settings-v2-row-modern" data-row={row.tool}>
                          <div class="settings-v2-row-copy">
                            <div class="settings-v2-row-title">{title(row.tool)}</div>
                            <div class="settings-v2-row-description">
                              {language.t(
                                `settings.permissions.tool.${row.tool}.description` as Parameters<typeof language.t>[0],
                              )}
                            </div>
                            <Show when={row.rules.length > 0}>
                              <div class="settings-v2-row-description">
                                {language.t("settings.permissions.rules.specific")}{" "}
                                {row.rules
                                  .map(
                                    (rule) =>
                                      `${rule.pattern}: ${language.t(`settings.permissions.action.${rule.action}`)}`,
                                  )
                                  .join(", ")}
                              </div>
                            </Show>
                          </div>
                          <div class="settings-v2-row-control settings-v2-row-control--compact">
                            <span data-slot="permission-action" data-action={row.action}>
                              {language.t(`settings.permissions.action.${row.action}`)}
                            </span>
                          </div>
                        </div>
                      )}
                    </For>
                  )}
                </Show>
              </div>
            </div>
          </>
        )}
      </Show>
    </section>
  )
}

function Notice(props: { description: string }) {
  return (
    <div class="settings-v2-card settings-v2-card--wide">
      <div class="settings-v2-card-head">
        <div class="settings-v2-card-copy">
          <p class="settings-v2-card-description">{props.description}</p>
        </div>
      </div>
    </div>
  )
}
