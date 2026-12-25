// The MCPs dialog over Connected tools: add a server, turn one on or off, remove one. All of it is use-mcp-servers.ts,
// today's dialog's own state; a plugin's server is managed in the Plugins dialog.
import { VxsDialog, VxsDialogBody, VxsDialogHeader } from "@vectordevai/ui/signature/recipes/dialog"
import { VxsSwitch } from "@vectordevai/ui/signature/recipes/switch"
import { createEffect, createSignal, For, onCleanup, Show, Suspense, type JSX } from "solid-js"
import { OffInLocal } from "@/features/local/off-in-local"
import { oneClick, oneKey } from "@/utils/one-press"
import type { McpSource, Translate } from "./connections-model"
import { ChevronDown, Drawing } from "./glyphs"
import { keepFocus } from "./keep-focus"
import type { RepositoryTools } from "./tool-sources"

const TONE: Record<McpSource["status"], "ready" | "needs" | "failed" | "quiet"> = {
  connected: "ready",
  needs_auth: "needs",
  needs_client_registration: "needs",
  failed: "failed",
  disabled: "quiet",
}

export function statusWord(status: McpSource["status"], t: Translate) {
  return {
    connected: t("vxs.connections.state.connected"),
    needs_auth: t("vxs.connections.state.needsAuth"),
    needs_client_registration: t("vxs.connections.state.needsRegistration"),
    failed: t("vxs.connections.state.failed"),
    disabled: t("vxs.connections.mcps.disabled"),
  }[status]
}

type DialogProps = {
  open: boolean
  onClose: () => void
  repository: RepositoryTools
  /** The repository's servers as Vector Local leaves them (`underPolicy`). */
  servers: readonly McpSource[]
  /** Takes the focus once the dialog has left the page. */
  restore: () => HTMLElement | undefined
  t: Translate
}

export function McpDialog(props: DialogProps) {
  return (
    <VxsDialog width={560} open={props.open} onOpenChange={(open) => !open && props.onClose()}>
      <McpBody {...props} />
    </VxsDialog>
  )
}

function McpBody(props: DialogProps) {
  const servers = props.repository.servers
  const list = () => props.servers.filter((server) => !server.plugin)
  // Open at once when there is no server yet, so the way to add the first one is in sight, until the person chooses.
  const [chosen, setChosen] = createSignal<boolean>()
  const [startsEmpty, setStartsEmpty] = createSignal<boolean>()
  createEffect(() => {
    if (startsEmpty() === undefined && props.repository.mcpReady()) setStartsEmpty(list().length === 0)
  })
  const adding = () => chosen() ?? startsEmpty() === true
  // What was typed and not added is forgotten with the dialog.
  onCleanup(() => servers.setForm({ localName: "", localCommand: "", remoteName: "", remoteUrl: "", remoteAuth: "" }))
  const sending = (type: "local" | "remote") => servers.add.isPending && servers.add.variables?.config.type === type
  const [query, setQuery] = createSignal("")
  const [removing, setRemoving] = createSignal<string>()
  const shown = () => {
    const text = query().trim().toLowerCase()
    return list()
      .filter((server) => `${server.name} ${statusWord(server.status, props.t)}`.toLowerCase().includes(text))
      .map((server) => server.name)
  }
  return (
    <div data-vxs-connections="dialog" data-dialog="mcp" ref={keepFocus}>
      <FocusAfter target={props.restore} />
      <VxsDialogHeader
        title={props.t("vxs.connections.mcps")}
        description={props.t("vxs.connections.mcps.count", {
          connected: list().filter((server) => server.status === "connected" && server.refused === undefined).length,
          total: list().length,
        })}
        closeLabel={props.t("vxs.connections.mcps.close")}
        closeTitle={props.t("vxs.connections.closeTip")}
      />
      <VxsDialogBody>
        <Suspense>
          <OffInLocal source="mcp-remote" named />
        </Suspense>
        <button type="button" data-part="add" data-h="" aria-expanded={adding()} onClick={() => setChosen(!adding())}>
          <Drawing box={24} size={14} stroke={1.75}>
            <path d="M12 5.5v13M5.5 12h13" />
          </Drawing>
          <span>{props.t("vxs.connections.mcps.connect")}</span>
          <ChevronDown />
        </button>
        <Show when={adding()}>
          <div data-part="forms">
            <form aria-label={props.t("vxs.connections.mcps.local")} onSubmit={servers.addLocal}>
              <div data-part="title">{props.t("vxs.connections.mcps.local")}</div>
              <Field
                label={props.t("vxs.connections.mcps.name")}
                id="ct-l-name"
                placeholder="files"
                value={servers.form.localName}
                onInput={(value) => servers.setForm("localName", value)}
              />
              <Field
                label={props.t("vxs.connections.mcps.command")}
                id="ct-l-command"
                mono
                placeholder="./tools/mcp-server --stdio"
                value={servers.form.localCommand}
                onInput={(value) => servers.setForm("localCommand", value)}
              />
              <Submit busy={servers.add.isPending}>
                {props.t(sending("local") ? "vxs.connections.mcps.adding" : "vxs.connections.mcps.addLocal")}
              </Submit>
            </form>
            <form aria-label={props.t("vxs.connections.mcps.remote")} onSubmit={servers.addRemote}>
              <div data-part="title">{props.t("vxs.connections.mcps.remote")}</div>
              <Field
                label={props.t("vxs.connections.mcps.name")}
                id="ct-r-name"
                placeholder="docs"
                value={servers.form.remoteName}
                onInput={(value) => servers.setForm("remoteName", value)}
              />
              <Field
                label={props.t("vxs.connections.mcps.url")}
                id="ct-r-url"
                mono
                placeholder="https://mcp.example.com/sse"
                value={servers.form.remoteUrl}
                onInput={(value) => servers.setForm("remoteUrl", value)}
              />
              <Field
                label={props.t("vxs.connections.mcps.token")}
                id="ct-r-token"
                mono
                optional
                placeholder="DOCS_MCP_TOKEN"
                value={servers.form.remoteAuth}
                onInput={(value) => servers.setForm("remoteAuth", value)}
              />
              <Submit busy={servers.add.isPending}>
                {props.t(sending("remote") ? "vxs.connections.mcps.adding" : "vxs.connections.mcps.addRemote")}
              </Submit>
            </form>
          </div>
        </Show>

        <h3 data-part="configured">{props.t("vxs.connections.mcps.configured")}</h3>
        <p data-part="configured-text">{props.t("vxs.connections.mcps.configured.text")}</p>
        <div data-part="list">
          <div data-part="search">
            <label data-sr="" for="ct-mcp-search">
              {props.t("vxs.connections.mcps.search")}
            </label>
            <input
              id="ct-mcp-search"
              data-ct="field"
              type="search"
              autocomplete="off"
              placeholder={props.t("vxs.connections.mcps.search")}
              value={query()}
              onInput={(event) => setQuery(event.currentTarget.value)}
              // Before the dialog hears it: the first Escape clears the search, the next one closes the dialog.
              on:keydown={(event: KeyboardEvent) => {
                if (event.key !== "Escape" || event.isComposing || !query()) return
                event.preventDefault()
                event.stopPropagation()
                setQuery("")
              }}
            />
          </div>
          <For each={shown()}>
            {(name) => (
              <Show when={list().find((server) => server.name === name)}>
                {(server) => (
                  <div data-part="server" data-server={name}>
                    <div>
                      <div data-part="name">{name}</div>
                      <Show
                        when={server().refused}
                        fallback={
                          <>
                            <Status tone={TONE[server().status]}>{statusWord(server().status, props.t)}</Status>
                            <Show when={server().error}>{(text) => <div data-part="reason">{text()}</div>}</Show>
                          </>
                        }
                      >
                        {(why) => (
                          <>
                            <Status tone="quiet">{props.t("vxs.connections.local.source")}</Status>
                            <div data-part="reason" data-quiet="">
                              {why()}
                            </div>
                          </>
                        )}
                      </Show>
                    </div>
                    <RemoveButton
                      name={name}
                      question={props.t("vxs.connections.remove.server")}
                      confirming={removing() === name}
                      pending={servers.remove.isPending}
                      onAsk={() => setRemoving(name)}
                      onRemove={() => servers.remove.mutate(name, { onSuccess: () => setRemoving(undefined) })}
                      t={props.t}
                    />
                    {/* Turning on what Vector Local refuses does nothing. Allow… does: above the list, or on the server's row on
                        the screen when what is allowed names other hosts only. */}
                    <Show when={server().refused === undefined}>
                      <VxsSwitch
                        ariaLabel={props.t("vxs.connections.switch", { name })}
                        // A server that waits for a sign-in is on: turning it off stops it, and signing in is its row's
                        // Authorize button.
                        checked={server().status === "connected" || server().status === "needs_auth"}
                        readOnly={props.repository.switching(name)}
                        onChange={(on: boolean) => props.repository.turn(name, on)}
                      />
                    </Show>
                  </div>
                )}
              </Show>
            )}
          </For>
          <Show when={props.repository.mcpReady() && !shown().length}>
            <div data-part="empty">
              {props.t(list().length ? "vxs.connections.mcps.noMatch" : "vxs.connections.mcps.empty")}
            </div>
          </Show>
        </div>
      </VxsDialogBody>
    </div>
  )
}

function Field(props: {
  label: string
  id: string
  placeholder: string
  mono?: boolean
  /** Every other field has to say something: the browser points at the first one that does not. */
  optional?: boolean
  value: string
  onInput: (value: string) => void
}) {
  return (
    <div>
      <label for={props.id}>{props.label}</label>
      <input
        id={props.id}
        data-ct="field"
        data-mono={props.mono ? "" : undefined}
        type="text"
        autocomplete="off"
        spellcheck={false}
        required={!props.optional}
        pattern=".*\S.*"
        placeholder={props.placeholder}
        value={props.value}
        onInput={(event) => props.onInput(event.currentTarget.value)}
      />
    </div>
  )
}

/** While something is being added the hook takes no second one; the button keeps the focus and says so. */
const Submit = (props: { busy: boolean; children: JSX.Element }) => (
  <button
    type="submit"
    data-ct="button"
    data-kind="primary"
    data-tall=""
    aria-disabled={props.busy ? "true" : undefined}
  >
    {props.children}
  </button>
)

export const Status = (props: { tone: "ready" | "needs" | "failed" | "quiet"; children: JSX.Element }) => (
  <div data-part="status" data-tone={props.tone}>
    <span data-part="dot" aria-hidden="true" />
    {props.children}
  </div>
)

/** Remove, then the same button asks; the second press removes. One element, so the focus stays on it. */
export function RemoveButton(props: {
  name: string
  question: string
  confirming: boolean
  pending: boolean
  onAsk: () => void
  onRemove: () => void
  t: Translate
}) {
  return (
    <button
      type="button"
      data-ct="button"
      data-kind={props.confirming ? "danger" : "ghost"}
      data-h={props.confirming ? undefined : ""}
      aria-disabled={props.pending ? "true" : undefined}
      aria-label={props.confirming ? undefined : props.t("vxs.connections.remove.label", { name: props.name })}
      title={props.confirming ? props.t("vxs.connections.remove.tip", { name: props.name }) : undefined}
      onKeyDown={oneKey}
      onClick={oneClick(() => {
        if (props.pending) return
        if (props.confirming) return props.onRemove()
        props.onAsk()
      })}
    >
      {props.confirming ? props.question : props.t("vxs.connections.remove")}
    </button>
  )
}

/** Inside the dialog, so its cleanup runs as the dialog leaves the page. What the person went on to keeps the focus. */
export function FocusAfter(props: { target: () => HTMLElement | undefined }) {
  onCleanup(() =>
    setTimeout(() => {
      if (document.activeElement && document.activeElement !== document.body) return
      props.target()?.focus({ preventScroll: true })
    }),
  )
  return null
}
