import { Component, For, Show, createMemo, createSignal } from "solid-js"
import { Dialog } from "@vectordevai/ui/dialog"
import { Switch } from "@vectordevai/ui/switch"
import { useLanguage } from "@/context/language"
import { oneClick, oneKey } from "@/utils/one-press"
import { PLUGIN_CATEGORIES, PluginLogo } from "./plugins/catalog"
import { pluginServerName, usePlugins } from "./plugins/use-plugins"

const inputClass =
  "w-full rounded-[10px] border border-[rgba(178,140,255,0.16)] bg-white/[0.03] px-3 py-2 text-13-regular text-text-base outline-none transition-[border-color,box-shadow] duration-200 ease-[cubic-bezier(0.22,0.7,0.28,1)] focus:border-[rgba(147,116,236,0.55)] focus:shadow-[0_0_0_3px_rgba(147,116,236,0.14)]"

const pillButtonClass =
  "shrink-0 rounded-full border border-[rgba(178,140,255,0.24)] bg-[rgba(147,116,236,0.16)] px-3.5 py-1.5 text-12-bold text-text-base transition-transform duration-200 ease-[cubic-bezier(0.22,0.7,0.28,1)] hover:enabled:-translate-y-px disabled:opacity-50"

const statusMeta: Record<string, { label: string; dot: string }> = {
  connected: { label: "Connected", dot: "bg-[#65c78e]" },
  failed: { label: "Failed", dot: "bg-[#e6787d]" },
  needs_auth: { label: "Needs authorization", dot: "bg-[#d6a95c]" },
  needs_client_registration: { label: "Needs registration", dot: "bg-[#d6a95c]" },
  disabled: { label: "Off", dot: "bg-[#7d7986]" },
}

export const DialogSelectPlugins: Component = () => {
  const language = useLanguage()
  const plugins = usePlugins()

  return (
    <Dialog
      title="Plugins"
      description={`${plugins.installedCount()} connected · ${plugins.availableCount()} available. One-click integrations that make Vector a better IDE.`}
      class="vector-mcp-dialog vector-plugins-dialog"
    >
      <div class="max-h-[72vh] overflow-y-auto px-3 pb-3 flex flex-col gap-5">
        <For each={PLUGIN_CATEGORIES}>
          {(category) => (
            <div class="flex flex-col gap-2">
              <div class="px-1 text-11-bold uppercase tracking-[0.08em] text-text-weaker">{category}</div>
              <div class="grid grid-cols-1 gap-2.5 md:grid-cols-2">
                <For each={plugins.list().filter((plugin) => plugin.category === category)}>
                  {(plugin) => {
                    const entry = () => plugins.entry(plugin)
                    const copy = createMemo(() => plugins.copy(plugin))
                    const status = () => entry()?.status
                    const meta = () => (status() ? statusMeta[status() as string] : undefined)
                    const busy = () => plugins.switching(plugin)
                    const statusError = () => plugins.statusError(plugin)
                    const [errorExpanded, setErrorExpanded] = createSignal(false)
                    const [confirmingRemove, setConfirmingRemove] = createSignal(false)
                    return (
                      <div
                        class="flex flex-col gap-3 rounded-[14px] border border-[rgba(178,140,255,0.16)] bg-white/[0.02] p-3.5 transition-colors duration-200 ease-[cubic-bezier(0.22,0.7,0.28,1)] hover:border-[rgba(178,140,255,0.3)]"
                        classList={{ "opacity-60": plugin.soon }}
                        data-plugin={plugin.id}
                      >
                        <div class="flex items-center gap-3">
                          <PluginLogo plugin={plugin} />
                          <div class="flex min-w-0 flex-1 flex-col gap-0.5">
                            <div class="flex items-center gap-2">
                              <span class="truncate text-13-bold text-text-base">{plugin.name}</span>
                              <Show when={plugin.badge === "community"}>
                                <span class="rounded-full border border-[rgba(178,140,255,0.2)] px-1.5 py-px text-[10px] text-text-weaker">
                                  Community
                                </span>
                              </Show>
                            </div>
                            <span class="line-clamp-2 text-12-regular text-text-muted" title={copy().blurb}>
                              {copy().blurb}
                            </span>
                          </div>
                          <Show
                            when={!plugin.soon}
                            fallback={
                              <span class="shrink-0 rounded-full border border-[rgba(178,140,255,0.2)] px-2.5 py-1 text-[10px] font-semibold uppercase tracking-wide text-text-weaker">
                                Soon
                              </span>
                            }
                          >
                            <Show
                              when={entry()}
                              fallback={
                                <button
                                  type="button"
                                  class={pillButtonClass}
                                  disabled={plugins.add.isPending}
                                  aria-expanded={plugin.auth.kind === "token" ? plugins.openForm() === plugin.id : undefined}
                                  aria-controls={
                                    plugin.auth.kind === "token" ? `plugin-token-form-${plugin.id}` : undefined
                                  }
                                  onClick={() => plugins.startConnect(plugin)}
                                >
                                  {plugin.auth.kind === "token" ? "Connect…" : "Connect"}
                                </button>
                              }
                            >
                              <div class="flex shrink-0 items-center gap-2.5">
                                <Show when={status() === "failed" && plugin.auth.kind === "token"}>
                                  <button
                                    type="button"
                                    class={pillButtonClass}
                                    disabled={plugins.add.isPending}
                                    aria-expanded={plugins.openForm() === plugin.id}
                                    aria-controls={`plugin-token-form-${plugin.id}`}
                                    onClick={() => plugins.startConnect(plugin)}
                                  >
                                    Fix token…
                                  </button>
                                </Show>
                                <Show
                                  when={status() === "needs_auth" || status() === "needs_client_registration"}
                                  fallback={
                                    <Switch
                                      hideLabel
                                      checked={status() === "connected"}
                                      disabled={busy()}
                                      onChange={() => plugins.flip(plugin)}
                                    >
                                      {plugin.name} connection
                                    </Switch>
                                  }
                                >
                                  <button
                                    type="button"
                                    class={pillButtonClass}
                                    disabled={busy()}
                                    onClick={() => plugins.flip(plugin)}
                                  >
                                    Authorize
                                  </button>
                                </Show>
                                <button
                                  type="button"
                                  class="text-11-regular text-text-weaker transition-colors hover:text-[#e6787d] disabled:opacity-50"
                                  disabled={plugins.remove.isPending}
                                  onKeyDown={oneKey}
                                  onClick={oneClick(() => {
                                    if (!confirmingRemove()) {
                                      setConfirmingRemove(true)
                                      return
                                    }
                                    plugins.remove.mutate(pluginServerName(plugin), {
                                      onSuccess: () => setConfirmingRemove(false),
                                    })
                                  })}
                                >
                                  {confirmingRemove() ? "Remove integration?" : "Remove"}
                                </button>
                              </div>
                            </Show>
                          </Show>
                        </div>

                        <Show when={copy().notice}>
                          {(text) => (
                            <div
                              class="flex items-start gap-3 pl-[46px] text-12-regular text-text-muted"
                              data-computer-notice
                            >
                              <span class="min-w-0 flex-1">{text()}</span>
                              <button
                                type="button"
                                class="shrink-0 text-11-regular text-text-weaker transition-colors hover:text-text-base"
                                onClick={() => plugins.dismissNotice()}
                              >
                                {language.t("common.dismiss")}
                              </button>
                            </div>
                          )}
                        </Show>

                        <Show when={!plugin.soon && meta()}>
                          <div class="flex flex-col gap-1 pl-[46px]">
                            <div class="flex items-center gap-1.5 text-12-regular text-text-weaker">
                              <span class={`size-1.5 shrink-0 rounded-full ${meta()!.dot}`} aria-hidden="true" />
                              {meta()!.label}
                            </div>
                            <Show when={statusError()}>
                              <button
                                type="button"
                                class="w-fit text-left text-11-regular text-text-weaker break-words"
                                classList={{ "line-clamp-2": !errorExpanded() }}
                                onClick={() => setErrorExpanded((value) => !value)}
                              >
                                {statusError()}
                              </button>
                            </Show>
                          </div>
                        </Show>

                        <Show
                          when={
                            plugins.openForm() === plugin.id &&
                            plugin.auth.kind === "token" &&
                            (!entry() || status() === "failed")
                          }
                        >
                          <form
                            id={`plugin-token-form-${plugin.id}`}
                            class="flex flex-col gap-2 pl-[46px]"
                            onSubmit={(event) => plugins.submitToken(plugin, event)}
                          >
                            <For each={plugin.auth.kind === "token" ? plugin.auth.fields : []}>
                              {(field) => (
                                <label class="flex flex-col gap-1">
                                  <span class="text-11-regular text-text-weaker">{field.label}</span>
                                  <input
                                    class={`${inputClass} font-mono`}
                                    type={field.secret ? "password" : "text"}
                                    autocomplete="off"
                                    spellcheck={false}
                                    placeholder={field.placeholder}
                                    value={plugins.fields[field.key] ?? ""}
                                    onInput={(event) => plugins.setFields(field.key, event.currentTarget.value)}
                                  />
                                </label>
                              )}
                            </For>
                            <div class="flex items-center justify-between gap-2">
                              <Show when={plugin.auth.kind === "token" ? plugin.auth : undefined}>
                                {(auth) => (
                                  <a
                                    href={auth().docsUrl}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    class="external-link text-11-regular text-text-weaker underline decoration-[rgba(178,140,255,0.4)] underline-offset-2 hover:text-text-muted"
                                  >
                                    {auth().docsLabel} ↗
                                  </a>
                                )}
                              </Show>
                              <button
                                type="submit"
                                class={pillButtonClass}
                                disabled={!plugins.formReady(plugin) || plugins.add.isPending}
                              >
                                {plugins.installing(plugin)
                                  ? "Connecting…"
                                  : "Install"}
                              </button>
                            </div>
                          </form>
                        </Show>
                      </div>
                    )
                  }}
                </For>
              </div>
            </div>
          )}
        </For>

        <p class="px-1 text-11-regular text-text-weaker">
          Plugins run as MCP servers scoped to this repository. Tokens stay in Vector's encrypted credential vault and
          are only revealed to the service process or request that needs them.
        </p>
      </div>
    </Dialog>
  )
}
