import type { VectorClient, ZdrStatus } from "@vectordevai/sdk/v2/client"
import { For, Show, createMemo, createSignal } from "solid-js"
import { useDialog } from "@vectordevai/ui/context/dialog"
import { ButtonV2 } from "@vectordevai/ui/v2/button-v2"
import { Switch } from "@vectordevai/ui/v2/switch-v2"
import { usePlatform } from "@/context/platform"
import { useServer } from "@/context/server"
import { useServerSync } from "@/context/server-sync"
import { brandProviderName } from "@/utils/provider-brand"
import { DialogZdrAgreement, useZdrConfirm } from "@/features/zdr/attest-dialog"
import { useZdrStatus, zdrChange } from "@/features/zdr/use-zdr"
import { ZdrLogCard } from "@/features/zdr/zdr-log"
import { surfaceNote } from "./local-model"
import {
  DESCRIPTION,
  HELD,
  LOCKED,
  NOT_COVERED,
  SURFACE,
  SWITCH,
  TAG,
  TITLE,
  TURN_OFF,
  WEB,
  WEB_CONFIRM,
  legacyText,
  preview,
  providerRows,
  type ProviderRow,
} from "./zdr-model"
import "@/features/local/local.css"

// Settings › Zero data retention. Turning it on, turning the web off and removing an agreement only tighten it, so they
// apply at once; turning it off and turning the web on ask first, and adding an agreement is the owner's own statement
// in its dialog. A change the config file holds waits here for Confirm change or Discard. The engine decides every
// model; this pane only shows what it answered.

export function SettingsZdrV2() {
  const reader = useZdrStatus()
  const platform = usePlatform()
  const server = useServer()
  const serverSync = useServerSync()
  const dialog = useDialog()
  const ask = useZdrConfirm()
  const [pending, setPending] = createSignal(false)
  const [error, setError] = createSignal("")
  const name = (id: string) => brandProviderName(id, serverSync().data.provider.all.get(id)?.name)
  const rows = createMemo(() => {
    const status = reader.status()
    return status ? providerRows(status, name) : []
  })

  // One change, then what the engine answered. A change that loosens zero data retention is sent with `confirm` only
  // after the owner said yes here, so a ZdrConfirmError means the config changed meanwhile.
  const send = async (run: (client: VectorClient) => Promise<{ data?: unknown; error?: unknown }>) => {
    const client = reader.client()
    if (!client) return
    setPending(true)
    setError("")
    const outcome = await zdrChange(() => run(client))
    setPending(false)
    if ("status" in outcome) return reader.set(outcome.status)
    setError("error" in outcome ? outcome.error : "Zero data retention changed meanwhile. Look at it again.")
    reader.refresh()
  }

  const toggle = async (enabled: boolean) => {
    if (enabled) return send((client) => client.zdr.update({ enabled: true }, { throwOnError: false }))
    if (!(await ask(TURN_OFF))) return
    return send((client) => client.zdr.update({ enabled: false, confirm: true }, { throwOnError: false }))
  }
  const web = async (on: boolean) => {
    if (!on) return send((client) => client.zdr.update({ web: false }, { throwOnError: false }))
    if (!(await ask({ ...WEB_CONFIRM, description: WEB.description }))) return
    return send((client) => client.zdr.update({ web: true, confirm: true }, { throwOnError: false }))
  }
  // Pushed over Settings, which is itself a dialog: show would close it.
  const agreement = (row: ProviderRow) => {
    const current = reader.client()
    if (!current) return
    void dialog.push(() => (
      <DialogZdrAgreement
        providerID={row.id}
        name={row.name}
        {...(row.host ? { host: row.host } : {})}
        client={current}
        onDone={(status) => reader.set(status)}
      />
    ))
  }

  return (
    <section class="settings-v2-page" data-component="settings-zdr">
      <div class="settings-v2-page-hero">
        <div>
          <p class="settings-v2-page-kicker">Agents & environment</p>
          <h2 class="settings-v2-page-title">{TITLE}</h2>
          <p class="settings-v2-page-subtitle">{DESCRIPTION}</p>
        </div>
      </div>
      <Show
        when={reader.status()}
        fallback={
          <p class="settings-v2-card-description">
            {reader.guest()
              ? "Zero data retention is the server owner's setting. Ask them to change it."
              : (reader.failure() ??
                (reader.loading()
                  ? "Reading zero data retention…"
                  : "This engine does not support zero data retention."))}
          </p>
        }
      >
        {(status) => (
          <>
            <Show when={error()}>
              <p data-slot="local-error" role="alert">
                {error()}
              </p>
            </Show>
            <Show when={status().held.length > 0}>
              <HeldCard
                status={status()}
                pending={pending()}
                onConfirm={() =>
                  void send((client) => client.zdr.confirm({ changes: [...status().held] }, { throwOnError: false }))
                }
                onDiscard={() => void send((client) => client.zdr.discard({}, { throwOnError: false }))}
              />
            </Show>

            <div class="settings-v2-card settings-v2-card--wide" data-section="switch">
              <div class="settings-v2-card-head">
                <div class="settings-v2-card-copy">
                  <h3 class="settings-v2-card-title">{SWITCH}</h3>
                  <p class="settings-v2-card-description">{preview(status())}</p>
                </div>
                <Switch
                  checked={status().enabled}
                  disabled={status().locked || status().forced || pending()}
                  onChange={(enabled) => void toggle(enabled)}
                  data-action="settings-zdr-switch"
                  hideLabel
                >
                  {SWITCH}
                </Switch>
              </div>
              <div class="settings-v2-card-body">
                <Show when={status().locked}>
                  <p data-slot="local-note">{LOCKED}</p>
                </Show>
                <Show when={status().forced}>
                  <p data-slot="local-note">VECTOR_ZDR is set for this engine, so zero data retention stays on.</p>
                </Show>
                <For each={[...status().problems, ...status().unreadable]}>
                  {(problem) => <p data-slot="local-note">{problem}</p>}
                </For>
                <Show
                  when={surfaceNote({ desktop: platform.platform === "desktop", connection: server.current }, SURFACE)}
                >
                  {(note) => <p data-slot="local-muted">{note()}</p>}
                </Show>
                <p data-slot="local-muted">{NOT_COVERED}</p>
              </div>
            </div>

            <div class="settings-v2-card settings-v2-card--wide" data-section="web">
              <div class="settings-v2-card-head">
                <div class="settings-v2-card-copy">
                  <h3 class="settings-v2-card-title">{WEB.label}</h3>
                  <p class="settings-v2-card-description">{WEB.description}</p>
                </div>
                <Switch
                  checked={status().web}
                  disabled={status().locked || pending()}
                  onChange={(on) => void web(on)}
                  data-action="settings-zdr-web"
                  hideLabel
                >
                  {WEB.label}
                </Switch>
              </div>
            </div>

            <ZdrLogCard status={status()} client={reader.client()} />

            <Show when={legacyText(status())}>
              {(text) => (
                <div class="settings-v2-card settings-v2-card--wide" data-section="legacy">
                  <div class="settings-v2-card-body">
                    <p data-slot="local-note">{text()}</p>
                    <div data-slot="local-actions">
                      <ButtonV2
                        size="small"
                        variant="outline"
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
                        Copy
                      </ButtonV2>
                    </div>
                  </div>
                </div>
              )}
            </Show>

            <div class="settings-v2-card settings-v2-card--wide" data-section="providers">
              <div class="settings-v2-card-head">
                <div class="settings-v2-card-copy">
                  <h3 class="settings-v2-card-title">Providers</h3>
                  <p class="settings-v2-card-description">
                    An agreement is your own statement that the provider agreed not to keep your data. Vector can't
                    check it.
                  </p>
                </div>
              </div>
              <div class="settings-v2-card-body">
                <For each={rows()}>
                  {(row) => (
                    <div data-slot="local-row" data-component="settings-zdr-provider" data-tag={row.tag}>
                      <div data-slot="local-off-head">
                        <strong>{row.name}</strong>
                        <span data-slot="local-off-label">{TAG[row.tag]}</span>
                        <Show when={row.agreement}>
                          <button
                            type="button"
                            data-slot="local-link"
                            data-action="settings-zdr-add"
                            disabled={status().locked || pending()}
                            onClick={() => agreement(row)}
                          >
                            Add agreement
                          </button>
                        </Show>
                        <Show when={row.attested}>
                          {(entry) => (
                            <button
                              type="button"
                              data-slot="local-link"
                              data-action="settings-zdr-remove"
                              disabled={status().locked || pending()}
                              onClick={() =>
                                void send((client) =>
                                  client.zdr.attestations.remove({ id: entry().id }, { throwOnError: false }),
                                )
                              }
                            >
                              Remove
                            </button>
                          )}
                        </Show>
                      </div>
                      <Show when={row.reason}>
                        <p data-slot="local-muted">{row.reason}</p>
                      </Show>
                    </div>
                  )}
                </For>
              </div>
            </div>
          </>
        )}
      </Show>
    </section>
  )
}

function HeldCard(props: { status: ZdrStatus; pending: boolean; onConfirm: () => void; onDiscard: () => void }) {
  return (
    <div class="settings-v2-card settings-v2-card--wide" data-section="held" data-component="settings-zdr-held">
      <div class="settings-v2-card-body">
        <p data-slot="local-note">{HELD}</p>
        <ul data-slot="local-list">
          <For each={props.status.held}>{(change) => <li>{change}</li>}</For>
        </ul>
        <div data-slot="local-actions">
          <ButtonV2
            size="small"
            variant="contrast"
            disabled={props.pending || props.status.locked}
            data-action="settings-zdr-confirm"
            onClick={props.onConfirm}
          >
            Confirm change
          </ButtonV2>
          <ButtonV2
            size="small"
            variant="outline"
            disabled={props.pending || props.status.locked}
            data-action="settings-zdr-discard"
            onClick={props.onDiscard}
          >
            Discard
          </ButtonV2>
        </div>
      </div>
    </div>
  )
}
