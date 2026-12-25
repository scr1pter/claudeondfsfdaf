import { Component, createSignal, Show } from "solid-js"
import { Dialog } from "@vectordevai/ui/dialog"
import { List } from "@vectordevai/ui/list"
import { Switch } from "@vectordevai/ui/switch"
import { useLanguage } from "@/context/language"
import { oneClick, oneKey } from "@/utils/one-press"
import { OffInLocal } from "@/features/local/off-in-local"
import { MCP_STATUS_LABELS, useMcpServers } from "./use-mcp-servers"

const inputClass =
  "rounded-[10px] border border-[rgba(178,140,255,0.16)] bg-white/[0.03] px-3 py-2 text-13-regular text-text-base outline-none transition-[border-color,box-shadow] duration-200 ease-[cubic-bezier(0.22,0.7,0.28,1)] focus:border-[rgba(147,116,236,0.55)] focus:shadow-[0_0_0_3px_rgba(147,116,236,0.14)]"

const submitButtonClass =
  "self-start rounded-full border border-[rgba(178,140,255,0.24)] bg-[rgba(147,116,236,0.16)] px-4 py-2 text-12-bold text-text-base transition-transform duration-200 ease-[cubic-bezier(0.22,0.7,0.28,1)] hover:enabled:-translate-y-px disabled:opacity-50"

export const DialogSelectMcp: Component = () => {
  const language = useLanguage()
  const mcp = useMcpServers()
  // Open by default when the workspace has nothing configured yet, so the
  // primary call-to-action isn't hidden behind a fold on first run.
  const [connectOpen, setConnectOpen] = createSignal(mcp.items().length === 0)

  return (
    <Dialog
      title={language.t("dialog.mcp.title")}
      description={language.t("dialog.mcp.description", { enabled: mcp.connected(), total: mcp.items().length })}
      class="vector-mcp-dialog"
    >
      <div class="max-h-[72vh] overflow-y-auto px-3 pb-3 flex flex-col gap-4">
        <OffInLocal source="mcp-remote" named />
        <div class="flex flex-col gap-2">
          <button
            type="button"
            class="flex w-full items-center justify-between gap-2 rounded-full border border-[rgba(178,140,255,0.16)] bg-white/[0.035] px-4 py-2.5 text-left text-13-bold text-text-base transition-colors duration-200 ease-[cubic-bezier(0.22,0.7,0.28,1)] hover:border-[rgba(178,140,255,0.35)]"
            aria-expanded={connectOpen()}
            aria-controls="mcp-connect-panel"
            onClick={() => setConnectOpen((v) => !v)}
          >
            <span>{language.t("dialog.mcp.connect.title")}</span>
            <svg
              viewBox="0 0 16 16"
              fill="none"
              class="size-3.5 shrink-0 text-text-muted transition-transform duration-200 ease-[cubic-bezier(0.22,0.7,0.28,1)]"
              classList={{ "rotate-180": connectOpen() }}
              aria-hidden="true"
            >
              <path
                d="M4 6l4 4 4-4"
                stroke="currentColor"
                stroke-width="1.4"
                stroke-linecap="round"
                stroke-linejoin="round"
              />
            </svg>
          </button>

          <Show when={connectOpen()}>
            <div
              id="mcp-connect-panel"
              class="flex flex-col gap-4 rounded-[14px] border border-[rgba(178,140,255,0.16)] bg-white/[0.02] p-4"
            >
              <p class="text-12-regular text-text-muted">{language.t("dialog.mcp.connect.subtitle")}</p>
              <div class="grid grid-cols-1 md:grid-cols-2 gap-4">
                <form class="flex flex-col gap-2" onSubmit={mcp.addLocal}>
                  <div>
                    <div class="text-13-bold text-text-base">{language.t("dialog.mcp.local.title")}</div>
                    <div class="text-12-regular text-text-muted">{language.t("dialog.mcp.local.description")}</div>
                  </div>
                  <input
                    class={inputClass}
                    placeholder={language.t("dialog.mcp.local.name.placeholder")}
                    value={mcp.form.localName}
                    onInput={(event) => mcp.setForm("localName", event.currentTarget.value)}
                  />
                  <input
                    class={`${inputClass} font-mono`}
                    placeholder={language.t("dialog.mcp.local.command.placeholder")}
                    value={mcp.form.localCommand}
                    onInput={(event) => mcp.setForm("localCommand", event.currentTarget.value)}
                  />
                  <button
                    type="submit"
                    disabled={!mcp.localReady() || mcp.add.isPending}
                    class={submitButtonClass}
                  >
                    {language.t("dialog.mcp.local.submit")}
                  </button>
                </form>

                <form class="flex flex-col gap-2" onSubmit={mcp.addRemote}>
                  <div>
                    <div class="text-13-bold text-text-base">{language.t("dialog.mcp.remote.title")}</div>
                    <div class="text-12-regular text-text-muted">{language.t("dialog.mcp.remote.description")}</div>
                  </div>
                  <input
                    class={inputClass}
                    placeholder={language.t("dialog.mcp.remote.name.placeholder")}
                    value={mcp.form.remoteName}
                    onInput={(event) => mcp.setForm("remoteName", event.currentTarget.value)}
                  />
                  <input
                    class={`${inputClass} font-mono`}
                    placeholder={language.t("dialog.mcp.remote.url.placeholder")}
                    value={mcp.form.remoteUrl}
                    onInput={(event) => mcp.setForm("remoteUrl", event.currentTarget.value)}
                  />
                  <input
                    class={inputClass}
                    placeholder={language.t("dialog.mcp.remote.auth.placeholder")}
                    autocomplete="off"
                    spellcheck={false}
                    value={mcp.form.remoteAuth}
                    onInput={(event) => mcp.setForm("remoteAuth", event.currentTarget.value)}
                  />
                  <button
                    type="submit"
                    disabled={!mcp.remoteReady() || mcp.add.isPending}
                    class={submitButtonClass}
                  >
                    {language.t("dialog.mcp.remote.submit")}
                  </button>
                </form>
              </div>
            </div>
          </Show>
        </div>

        <div class="flex flex-col gap-3">
          <div class="flex flex-col gap-0.5 px-1">
            <div class="text-13-bold text-text-base">{language.t("dialog.mcp.configured.title")}</div>
            <div class="text-12-regular text-text-muted">{language.t("dialog.mcp.configured.description")}</div>
          </div>

          <List
            class="min-h-[132px] rounded-[14px] border border-[rgba(178,140,255,0.16)] bg-white/[0.02] px-1"
            search={{ placeholder: language.t("common.search.placeholder"), autofocus: false }}
            emptyMessage={language.t("dialog.mcp.empty")}
            key={(x) => x?.name ?? ""}
            items={mcp.items}
            filterKeys={["name", "status"]}
            sortBy={(a, b) => a.name.localeCompare(b.name)}
            onSelect={(x) => {
              if (!x || mcp.toggle.isPending) return
              mcp.toggle.mutate(x.name)
            }}
          >
            {(i) => {
              const current = () => mcp.status(i.name)?.status
              const statusLabel = () => {
                const key = current() ? MCP_STATUS_LABELS[current()!] : undefined
                if (!key) return
                return language.t(key)
              }
              const [errorExpanded, setErrorExpanded] = createSignal(false)
              const [confirmingRemove, setConfirmingRemove] = createSignal(false)
              return (
                <div class="w-full flex items-center justify-between gap-x-3 px-2 py-1.5">
                  <div class="flex flex-col gap-0.5 min-w-0">
                    <div class="flex items-center gap-2">
                      <span class="truncate text-13-regular text-text-base">{i.name}</span>
                      <Show when={statusLabel()}>
                        <span class="flex items-center gap-1.5 text-12-regular text-text-weaker">
                          <span
                            class="size-1.5 shrink-0 rounded-full"
                            classList={{
                              "bg-[#65c78e]": current() === "connected",
                              "bg-[#e6787d]": current() === "failed",
                              "bg-[#d6a95c]": current() === "needs_auth" || current() === "needs_client_registration",
                              "bg-[#7d7986]": current() === "disabled",
                            }}
                            aria-hidden="true"
                          />
                          {statusLabel()}
                        </span>
                      </Show>
                    </div>
                    <Show when={mcp.error(i.name)}>
                      <button
                        type="button"
                        class="w-fit text-left text-11-regular text-text-weaker break-words"
                        classList={{ "line-clamp-2": !errorExpanded() }}
                        onClick={(event) => {
                          event.stopPropagation()
                          setErrorExpanded((value) => !value)
                        }}
                      >
                        {mcp.error(i.name)}
                      </button>
                    </Show>
                  </div>
                  <div class="flex items-center gap-2" onClick={(e) => e.stopPropagation()}>
                    <button
                      type="button"
                      class="text-11-regular text-text-weaker transition-colors hover:text-[#e6787d] disabled:opacity-50"
                      disabled={mcp.remove.isPending}
                      onKeyDown={oneKey}
                      onClick={oneClick(() => {
                        if (!confirmingRemove()) {
                          setConfirmingRemove(true)
                          return
                        }
                        mcp.remove.mutate(i.name, { onSuccess: () => setConfirmingRemove(false) })
                      })}
                    >
                      {confirmingRemove() ? "Remove server?" : "Remove"}
                    </button>
                    <Switch
                      checked={current() === "connected"}
                      disabled={mcp.toggle.isPending && mcp.toggle.variables === i.name}
                      onChange={() => {
                        if (mcp.toggle.isPending) return
                        mcp.toggle.mutate(i.name)
                      }}
                    />
                  </div>
                </div>
              )
            }}
          </List>
        </div>
      </div>
    </Dialog>
  )
}
