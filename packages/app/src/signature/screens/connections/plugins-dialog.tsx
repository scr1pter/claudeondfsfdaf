// The Plugins dialog over Connected tools: today's catalog (components/plugins) in the Signature look. A token goes
// from its field into the encrypted vault (use-plugins.ts); this file never shows or keeps one.
import { VxsDialog, VxsDialogBody, VxsDialogHeader } from "@vectordevai/ui/signature/recipes/dialog"
import { VxsSwitch } from "@vectordevai/ui/signature/recipes/switch"
import { createMemo, createSignal, For, onCleanup, Show } from "solid-js"
import type { PluginDef } from "@/components/plugins/catalog"
import { pluginServerName } from "@/components/plugins/use-plugins"
import type { McpSource, Translate } from "./connections-model"
import { PluginMark, type PluginMarkKind } from "./glyphs"
import { holdShortcuts, keepFocus } from "./keep-focus"
import { FocusAfter, RemoveButton, Status, statusWord } from "./mcp-dialog"
import type { RepositoryTools } from "./tool-sources"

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

// No brand's own mark is drawn: each card gets the glyph of its kind.
const MARK: Record<string, PluginMarkKind | undefined> = {
  "Issue tracking": "issue",
  "Issues & planning": "issue",
  "Docs and knowledge": "docs",
  "Docs & comms": "docs",
  "Search & knowledge": "docs",
  "Content & CMS": "docs",
  "Google Workspace": "docs",
  "Microsoft 365": "docs",
  Monitoring: "pulse",
  Observability: "pulse",
  "Analytics & warehouses": "pulse",
  Design: "pen",
  "Design & browser": "pen",
}

export function PluginsDialog(props: DialogProps) {
  return (
    <VxsDialog width={760} open={props.open} onOpenChange={(open) => !open && props.onClose()}>
      <PluginsBody {...props} />
    </VxsDialog>
  )
}

function PluginsBody(props: DialogProps) {
  holdShortcuts()
  const categories = createMemo(() => [...new Set(props.repository.catalog().map((plugin) => plugin.category))])
  const [removing, setRemoving] = createSignal<string>()
  // A key that was typed and not installed is forgotten with the dialog.
  onCleanup(props.repository.plugins.closeForm)
  return (
    <div data-vxs-connections="dialog" data-dialog="plugins" ref={keepFocus}>
      <FocusAfter target={props.restore} />
      <VxsDialogHeader
        title={props.t("vxs.connections.plugins")}
        description={props.t("vxs.connections.plugins.count", props.repository.pluginCounts())}
        closeLabel={props.t("vxs.connections.plugins.close")}
        closeTitle={props.t("vxs.connections.closeTip")}
      />
      <VxsDialogBody>
        <For each={categories()}>
          {(category) => (
            <section aria-label={category}>
              <h3>{category}</h3>
              <div data-part="cards">
                <For each={props.repository.catalog().filter((plugin) => plugin.category === category)}>
                  {(plugin) => (
                    <Card
                      plugin={plugin}
                      repository={props.repository}
                      servers={props.servers}
                      removing={removing() === plugin.id}
                      onRemoving={(on) => setRemoving(on ? plugin.id : undefined)}
                      t={props.t}
                    />
                  )}
                </For>
              </div>
            </section>
          )}
        </For>
      </VxsDialogBody>
      <div data-part="foot">{props.t("vxs.connections.plugins.foot")}</div>
    </div>
  )
}

function Card(props: {
  servers: DialogProps["servers"]
  plugin: PluginDef
  repository: RepositoryTools
  removing: boolean
  onRemoving: (on: boolean) => void
  t: Translate
}) {
  const plugins = props.repository.plugins
  const server = () => pluginServerName(props.plugin)
  const source = () => (props.plugin.soon ? undefined : props.servers.find((item) => item.name === server()))
  const status = () => source()?.status
  const refused = () => source()?.refused
  const copy = createMemo(() => plugins.copy(props.plugin))
  const token = () => (props.plugin.auth.kind === "token" ? props.plugin.auth : undefined)
  // A new token does not help a server that Vector Local refuses.
  const fixes = () => !refused() && status() === "failed" && !!token()
  const form = () => (plugins.openForm() === props.plugin.id && (!status() || fixes()) ? token() : undefined)
  const formID = `ct-plugin-${props.plugin.id}`
  const start = () => {
    if (!plugins.add.isPending) plugins.startConnect(props.plugin)
  }
  const asks = () => !refused() && (status() === "needs_auth" || status() === "needs_client_registration")
  const Remove = () => (
    <RemoveButton
      name={props.plugin.name}
      question={props.t("vxs.connections.remove.plugin")}
      confirming={props.removing}
      pending={plugins.remove.isPending}
      onAsk={() => props.onRemoving(true)}
      onRemove={() => plugins.remove.mutate(server(), { onSuccess: () => props.onRemoving(false) })}
      t={props.t}
    />
  )
  return (
    <div data-part="card" data-plugin={props.plugin.id} data-soon={props.plugin.soon ? "" : undefined}>
      <div data-part="card-top">
        <span data-part="tile" aria-hidden="true">
          <PluginMark kind={MARK[props.plugin.category] ?? "plugin"} />
        </span>
        <div data-part="about">
          <div data-part="title-line">
            <span>{props.plugin.name}</span>
            <Show when={props.plugin.badge === "community"}>
              <span data-part="tag">{props.t("vxs.connections.plugins.community")}</span>
            </Show>
          </div>
          <div data-part="blurb" title={copy().blurb}>
            {copy().blurb}
          </div>
        </div>
        <div data-part="controls">
          <Show
            when={!props.plugin.soon}
            fallback={<span data-part="tag">{props.t("vxs.connections.plugins.soon")}</span>}
          >
            <Show
              when={status()}
              fallback={
                <button
                  type="button"
                  data-ct="button"
                  data-kind="secondary"
                  data-h=""
                  aria-label={props.t("vxs.connections.plugins.connect.label", { name: props.plugin.name })}
                  aria-expanded={token() ? !!form() : undefined}
                  aria-controls={form() ? formID : undefined}
                  aria-disabled={plugins.add.isPending ? "true" : undefined}
                  onClick={start}
                >
                  {props.t(
                    plugins.installing(props.plugin)
                      ? "vxs.connections.plugins.connecting"
                      : token()
                        ? "vxs.connections.plugins.connectToken"
                        : "vxs.connections.plugins.connect",
                  )}
                </button>
              }
            >
              <Show when={fixes()}>
                <button
                  type="button"
                  data-ct="button"
                  data-kind="secondary"
                  data-h=""
                  aria-label={props.t("vxs.connections.plugins.fix.label", { name: props.plugin.name })}
                  aria-expanded={!!form()}
                  aria-controls={form() ? formID : undefined}
                  aria-disabled={plugins.add.isPending ? "true" : undefined}
                  onClick={start}
                >
                  {props.t("vxs.connections.plugins.fix")}
                </button>
              </Show>
              <Show when={asks()}>
                <button
                  type="button"
                  data-ct="button"
                  data-kind="tint"
                  aria-label={props.t("vxs.connections.action.authorize.label", { name: props.plugin.name })}
                  onClick={() => props.repository.turn(server(), true)}
                >
                  {props.t("vxs.connections.action.authorize")}
                </button>
              </Show>
              <Show when={!asks()}>
                <Remove />
                <Show when={!refused()}>
                  <VxsSwitch
                    ariaLabel={props.t("vxs.connections.switch", { name: props.plugin.name })}
                    checked={status() === "connected"}
                    readOnly={props.repository.switching(server())}
                    onChange={(on: boolean) => props.repository.turn(server(), on)}
                  />
                </Show>
              </Show>
            </Show>
          </Show>
        </div>
      </div>
      <Show when={copy().notice}>
        {(text) => (
          <div data-part="notice">
            {text()}{" "}
            <button type="button" data-ct="button" data-kind="small" data-h="" onClick={() => plugins.dismissNotice()}>
              {props.t("vxs.connections.plugins.dismiss")}
            </button>
          </div>
        )}
      </Show>
      <Show
        when={refused()}
        fallback={
          <Show when={status()}>
            {(value) => (
              <Status
                tone={
                  value() === "connected"
                    ? "ready"
                    : value() === "failed"
                      ? "failed"
                      : value() === "disabled"
                        ? "quiet"
                        : "needs"
                }
              >
                {value() === "disabled" ? props.t("vxs.connections.state.turnedOff") : statusWord(value(), props.t)}
              </Status>
            )}
          </Show>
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
      {/* A plugin that waits for a sign-in shows Authorize alone; pointing at its card, or Tab, brings up its Remove. */}
      <Show when={asks()}>
        <div data-part="late" data-kept={props.removing ? "" : undefined}>
          <Remove />
        </div>
      </Show>
      <Show when={!refused() && source()?.error}>{(text) => <div data-part="reason">{text()}</div>}</Show>
      <Show when={form()}>
        {(auth) => (
          <form id={formID} onSubmit={(event) => plugins.submitToken(props.plugin, event)}>
            <For each={auth().fields}>
              {(field) => (
                <div>
                  <label for={`${formID}-${field.key}`}>{field.label}</label>
                  <input
                    id={`${formID}-${field.key}`}
                    data-ct="field"
                    data-mono=""
                    type={field.secret ? "password" : "text"}
                    autocomplete="off"
                    spellcheck={false}
                    placeholder={field.placeholder}
                    value={plugins.fields[field.key] ?? ""}
                    onInput={(event) => plugins.setFields(field.key, event.currentTarget.value)}
                  />
                </div>
              )}
            </For>
            <div data-part="form-end">
              <button
                type="submit"
                data-ct="button"
                data-kind="primary"
                disabled={!plugins.formReady(props.plugin)}
                aria-disabled={plugins.add.isPending ? "true" : undefined}
              >
                {props.t(
                  plugins.installing(props.plugin)
                    ? "vxs.connections.plugins.connecting"
                    : "vxs.connections.plugins.install",
                )}
              </button>
              <a data-part="docs" href={auth().docsUrl} target="_blank" rel="noopener noreferrer" class="external-link">
                {auth().docsLabel} ↗
              </a>
            </div>
          </form>
        )}
      </Show>
    </div>
  )
}
