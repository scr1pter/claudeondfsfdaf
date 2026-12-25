// Settings › Zero data retention, the new look of settings-v2/zdr.tsx: the same reader, rows, words and requests.
// Turning it on, turning the web off and removing an agreement only tighten it, so they apply at once; turning it off
// and turning the web on ask first, and adding an agreement is the owner's own statement in its dialog. The engine
// decides every model, and every switch shows what the engine answered, not what was clicked.
import type { VectorClient } from "@vectordevai/sdk/v2/client"
import { VxsButton } from "@vectordevai/ui/signature/recipes/button"
import { createEffect, createMemo, createSignal, For, lazy, on, onCleanup, Show, Suspense, type JSX } from "solid-js"
import {
  DESCRIPTION,
  HELD,
  LOCKED,
  NOT_COVERED,
  SWITCH,
  TAG,
  TITLE,
  TURN_OFF,
  WEB,
  WEB_CONFIRM,
  legacyText,
  logCardText,
  preview,
  providerRows,
  type ProviderRow,
} from "@/components/settings-v2/zdr-model"
import { useOptionalServerSync, useServerSync } from "@/context/server-sync"
import { useZdrStatus, zdrChange } from "@/features/zdr/use-zdr"
import { brandProviderName } from "@/utils/provider-brand"
import { oneClick, oneKey } from "@/utils/one-press"
import { useFrameContext } from "../../frame/frame-context"
import { askZdr, rememberFocus } from "../../overlays/zdr-confirm.overlay"
import { defineSettingsPage } from "../../registry/settings-pages"
import {
  SettingsCard,
  SettingsCardRow,
  SettingsNote,
  SettingsPage,
  SettingsRow,
  SettingsSection,
  SettingsSwitch,
} from "../parts"
import { settingsEntry } from "../search-index"

const NetworkLogDialog = lazy(() => import("./local-dialogs").then((module) => ({ default: module.NetworkLogDialog })))

function ZdrPage() {
  const ctx = useFrameContext()
  const server = useOptionalServerSync()
  return (
    <SettingsPage title={TITLE} subtitle={DESCRIPTION}>
      {/* The first read suspends: without a boundary here the whole page would be blank until the engine answers. */}
      <Suspense fallback={<Line>{ctx.t("vxs.settings.zdr.reading")}</Line>}>
        {/* No server, no engine to ask. */}
        <Show when={server} fallback={<Line>{ctx.t("vxs.settings.zdr.unsupported")}</Line>}>
          <Zdr />
        </Show>
      </Suspense>
    </SettingsPage>
  )
}

// A change on its way, and what went wrong with it, by the engine it was sent to. Kept outside the page, which can be left
// and opened again before the engine answers: nothing is sent twice, and a late refusal is still said.
const [sending, setSending] = createSignal<readonly VectorClient[]>([])
const [problem, setProblem] = createSignal<{ client: VectorClient; text: string }>()

function Zdr() {
  const ctx = useFrameContext()
  const reader = useZdrStatus()
  const serverSync = useServerSync()
  // The reader keeps its last answer when a reconnect reaches an engine without zero data retention. That answer is not
  // that engine's, so nothing of it shows.
  const supported = () => serverSync().capabilities().zeroDataRetention
  const current = () => (supported() ? reader.status() : undefined)
  const pending = () => sending().some((client) => client === reader.client())
  const mounted = { now: true }
  // The servers this page's own switches are waiting for: `send` shows those answers itself.
  const own = new Set<VectorClient>()
  const setPending = (client: VectorClient, on: boolean) =>
    setSending((list) => (on ? [...list, client] : list.filter((other) => other !== client)))
  const error = () => (problem()?.client === reader.client() ? (problem()?.text ?? "") : "")
  const [column, setColumn] = createSignal<HTMLElement>()
  const [logOf, setLog] = createSignal<VectorClient>()
  const name = (id: string) => brandProviderName(id, serverSync().data.provider.all.get(id)?.name)
  const rows = createMemo(() => {
    const status = current()
    return status ? providerRows(status, name) : []
  })
  const changed = ctx.t("vxs.settings.zdr.changed")

  // A question is about the server it was asked on: when the page or that server goes away, so does the question.
  const closeDialogs = () => {
    ctx.overlays.close("zdr-confirm")
    ctx.overlays.close("zdr-agreement")
  }
  createEffect(on([reader.client, supported], closeDialogs, { defer: true }))
  // Any other change that ends (one sent before this page was left and opened again, or an agreement): read what it did.
  createEffect(
    on([pending, reader.client], ([now, client], before) => {
      if (before?.[0] && before[1] === client && !now && !(client && own.has(client))) reader.refresh()
    }),
  )
  onCleanup(() => {
    mounted.now = false
    setProblem(undefined)
    closeDialogs()
  })

  // One change, then what the engine answered. A change that loosens zero data retention is sent with `confirm` only
  // after the owner said yes here, so a ZdrConfirmError means the config changed meanwhile.
  const send = async (
    run: (client: VectorClient) => Promise<{ data?: unknown; error?: unknown }>,
    restore = rememberFocus(),
  ) => {
    const client = reader.client()
    if (!client || !supported() || pending()) return
    own.add(client)
    setPending(client, true)
    setProblem(undefined)
    const outcome = await zdrChange(() => run(client))
    setPending(client, false)
    own.delete(client)
    if (!("status" in outcome)) setProblem({ client, text: "error" in outcome ? outcome.error : changed })
    if (!mounted.now || reader.client() !== client) return
    if ("status" in outcome) reader.set(outcome.status)
    if (!("status" in outcome)) reader.refresh()
    restore(column()?.closest('[data-vxs-settings="content"]'))
  }
  const ask = async (copy: Parameters<typeof askZdr>[1], from: Element | null | undefined) => {
    const client = reader.client()
    return (await askZdr(ctx, copy, from)) && mounted.now && supported() && reader.client() === client
  }

  // A click changes a switch before it has the focus, so the focus goes back to the switch itself.
  const control = (setting: string) => column()?.querySelector(`[data-vxs-setting="${setting}"] input`)

  const toggle = async (enabled: boolean) => {
    const from = control("zdr.enabled")
    const restore = rememberFocus(from)
    if (enabled) return send((client) => client.zdr.update({ enabled: true }, { throwOnError: false }), restore)
    if (!(await ask(TURN_OFF, from))) return
    return send((client) => client.zdr.update({ enabled: false, confirm: true }, { throwOnError: false }), restore)
  }
  const web = async (on: boolean) => {
    const from = control("zdr.web")
    const restore = rememberFocus(from)
    if (!on) return send((client) => client.zdr.update({ web: false }, { throwOnError: false }), restore)
    if (!(await ask({ ...WEB_CONFIRM, description: WEB.description }, from))) return
    return send((client) => client.zdr.update({ web: true, confirm: true }, { throwOnError: false }), restore)
  }
  const agreement = (row: ProviderRow) => {
    const client = reader.client()
    if (!client || pending()) return
    setProblem(undefined)
    ctx.overlays.open("zdr-agreement", {
      providerID: row.id,
      name: row.name,
      ...(row.host ? { host: row.host } : {}),
      client,
      onDone: (status: Parameters<typeof reader.set>[0]) => {
        if (mounted.now && reader.client() === client) reader.set(status)
      },
      // Closing the dialog does not take back what was sent: until the answer the page waits, and says what went wrong.
      onPending: (on: boolean) => setPending(client, on),
      onLateError: (text: string) => {
        setProblem({ client, text })
        if (mounted.now && reader.client() === client) reader.refresh()
      },
    })
  }

  return (
    <div ref={setColumn} data-vxs-zdr="page">
      <Show
        when={current()}
        fallback={
          <Show
            when={supported() && reader.guest()}
            fallback={
              <Show
                when={supported() && reader.failure()}
                fallback={
                  <Line>
                    {ctx.t(
                      reader.loading() || !reader.settled()
                        ? "vxs.settings.zdr.reading"
                        : "vxs.settings.zdr.unsupported",
                    )}
                  </Line>
                }
              >
                {(failure) => <ErrorLine>{failure()}</ErrorLine>}
              </Show>
            }
          >
            {/* The engine tells a guest nothing, so there is no switch: one would show a value nobody knows. */}
            <Line>{ctx.t("vxs.settings.zdr.guest")}</Line>
          </Show>
        }
      >
        {(status) => (
          <>
            <Show when={error()} keyed>
              {(text) => <ErrorLine>{text}</ErrorLine>}
            </Show>
            <Show when={status().held.length > 0}>
              <SettingsSection body="plain">
                <SettingsCard pad>
                  <div data-vxs-zdr="card" data-component="settings-zdr-held">
                    <p>{HELD}</p>
                    <ul>
                      <For each={status().held}>{(change) => <li>{change}</li>}</For>
                    </ul>
                    <div data-part="actions">
                      <VxsButton
                        kind="primary"
                        disabled={pending() || status().locked}
                        data-action="settings-zdr-confirm"
                        onClick={() =>
                          void send((client) =>
                            client.zdr.confirm({ changes: [...status().held] }, { throwOnError: false }),
                          )
                        }
                      >
                        {ctx.t("vxs.settings.zdr.confirm")}
                      </VxsButton>
                      <VxsButton
                        disabled={pending() || status().locked}
                        data-action="settings-zdr-discard"
                        onClick={() => void send((client) => client.zdr.discard({}, { throwOnError: false }))}
                      >
                        {ctx.t("vxs.settings.zdr.discard")}
                      </VxsButton>
                    </div>
                  </div>
                </SettingsCard>
              </SettingsSection>
            </Show>

            <SettingsSection>
              <SettingsRow name="zdr.enabled" title={SWITCH} description={preview(status())}>
                {(row) => (
                  <SettingsSwitch
                    {...row}
                    checked={status().enabled}
                    disabled={status().locked || status().forced || pending()}
                    onChange={(enabled) => void toggle(enabled)}
                  />
                )}
              </SettingsRow>
              <Show when={status().locked}>
                <Notice>{LOCKED}</Notice>
              </Show>
              <Show when={status().forced}>
                <Notice>{ctx.t("vxs.settings.zdr.forced")}</Notice>
              </Show>
              <For each={[...status().problems, ...status().unreadable]}>
                {(problem) => <Notice tone="needs">{problem}</Notice>}
              </For>
              <SettingsRow name="zdr.web" title={WEB.label} description={WEB.description}>
                {(row) => (
                  <SettingsSwitch
                    {...row}
                    checked={status().web}
                    disabled={status().locked || pending()}
                    onChange={(on) => void web(on)}
                  />
                )}
              </SettingsRow>
            </SettingsSection>

            {/* An engine from before it kept a log for zero data retention says nothing about it. */}
            <Show when={status().log}>
              {(log) => (
                <SettingsSection
                  title="vxs.settings.local.log"
                  description={logCardText(log().retain_days)}
                  body="plain"
                  actions={
                    <VxsButton
                      size={24}
                      aria-haspopup="dialog"
                      data-action="settings-zdr-open-log"
                      onClick={() => setLog(reader.client())}
                    >
                      {ctx.t("vxs.settings.local.log.open")}
                    </VxsButton>
                  }
                >
                  <Show when={log().problem}>{(problem) => <Notice tone="needs">{problem()}</Notice>}</Show>
                  {/* For the engine it was opened on; another server's log is another log. */}
                  <Show when={logOf() === reader.client() && logOf()}>
                    {(client) => (
                      // Its own boundary, so the page stays while the dialog's file loads.
                      <Suspense>
                        <NetworkLogDialog
                          view="zdr"
                          client={client()}
                          retainDays={log().retain_days}
                          onClose={() => setLog(undefined)}
                        />
                      </Suspense>
                    )}
                  </Show>
                </SettingsSection>
              )}
            </Show>

            <Show when={legacyText(status())}>
              {(text) => (
                <SettingsSection body="plain">
                  <SettingsCard pad>
                    <div data-vxs-zdr="card" data-component="settings-zdr-legacy">
                      <p>{text()}</p>
                      <div data-part="actions">
                        <VxsButton
                          disabled={status().locked || pending()}
                          data-action="settings-zdr-copy"
                          onClick={() =>
                            void send((client) =>
                              client.zdr.attestations.add(
                                { attestations: [...status().legacy], confirm: true },
                                { throwOnError: false },
                              ),
                            )
                          }
                        >
                          {ctx.t("vxs.settings.zdr.copy")}
                        </VxsButton>
                      </div>
                    </div>
                  </SettingsCard>
                </SettingsSection>
              )}
            </Show>

            <SettingsSection
              title="vxs.settings.zdr.providers"
              description={ctx.t("vxs.settings.zdr.providers.text")}
              body="plain"
            >
              <Show when={rows().length > 0}>
                <SettingsCard label={ctx.t("vxs.settings.zdr.providers")}>
                  {/* By id, so a row keeps its place in the page, and the focus, when the engine answers again. */}
                  <For each={rows().map((row) => row.id)}>
                    {(id) => (
                      <Provider
                        row={rows().find((row) => row.id === id)}
                        disabled={(current()?.locked ?? true) || pending()}
                        onAdd={agreement}
                        onRemove={(attestation) =>
                          void send((client) =>
                            client.zdr.attestations.remove({ id: attestation }, { throwOnError: false }),
                          )
                        }
                      />
                    )}
                  </For>
                </SettingsCard>
              </Show>
            </SettingsSection>

            {/* The note on which Vector the switch is for (SURFACE, through surfaceNote) goes here. */}

            <SettingsNote>{NOT_COVERED}</SettingsNote>
          </>
        )}
      </Show>
    </div>
  )
}

function Provider(props: {
  row: ProviderRow | undefined
  disabled: boolean
  onAdd: (row: ProviderRow) => void
  onRemove: (attestation: string) => void
}) {
  const ctx = useFrameContext()
  return (
    <Show when={props.row}>
      {(row) => {
        const id = `vxs-zdr-${row().id}`
        return (
          <SettingsCardRow
            name={`zdr.provider.${row().id}`}
            height={52}
            title={
              <span data-vxs-zdr="name">
                <span id={id}>{row().name}</span>
                <span data-vxs-zdr="tag" data-tag={row().tag}>
                  {TAG[row().tag]}
                </span>
              </span>
            }
            description={row().reason}
          >
            <Show when={row().agreement}>
              <VxsButton
                kind="ghost"
                size={24}
                aria-describedby={id}
                data-action="settings-zdr-add"
                disabled={props.disabled}
                onClick={() => props.onAdd(row())}
              >
                {ctx.t("vxs.settings.zdr.add")}
              </VxsButton>
            </Show>
            <Show when={row().attested}>
              {(entry) => (
                <VxsButton
                  kind="ghost"
                  size={24}
                  aria-describedby={id}
                  data-action="settings-zdr-remove"
                  disabled={props.disabled}
                  onKeyDown={oneKey}
                  onClick={oneClick(() => props.onRemove(entry().id))}
                >
                  {ctx.t("vxs.settings.zdr.remove")}
                </VxsButton>
              )}
            </Show>
          </SettingsCardRow>
        )
      }}
    </Show>
  )
}

/** The one line of a page with nothing to set. */
function Line(props: { children: JSX.Element }) {
  return (
    <p data-vxs-zdr="line" role="status">
      {props.children}
    </p>
  )
}

/** What went wrong. The button that caused it may be far below, so the line comes into view. */
function ErrorLine(props: { children: JSX.Element }) {
  return (
    <p
      data-vxs-zdr="error"
      role="alert"
      ref={(element) => requestAnimationFrame(() => element.scrollIntoView({ block: "nearest" }))}
    >
      {props.children}
    </p>
  )
}

/** What the engine says about the switches, between their rows. */
function Notice(props: { tone?: "needs"; children: JSX.Element }) {
  return (
    <div data-vxs-zdr="notice" data-tone={props.tone}>
      <Show when={props.tone}>
        <span data-part="mark" aria-hidden="true" />
      </Show>
      <p>{props.children}</p>
    </div>
  )
}

export default defineSettingsPage({
  ...settingsEntry("zdr"),
  component: ZdrPage,
  search: [
    {
      section: "vxs.settings.zdr.providers",
      keywords: ["zdr", "agreement", "addendum", "attestation", "ready", "retention", "web"],
    },
    { section: "vxs.settings.local.log", keywords: ["requests", "what vector sent"] },
  ],
})
