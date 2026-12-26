// Settings › Vector Local (U39A), over the same hooks as today's page (use-local-settings.ts). Every change goes
// through the Local API, which asks the owner before anything loosens; the question is LoosenDialog. An invited guest is
// told whose settings these are and sees none of them.
import type { LocalStatus } from "@vectordevai/sdk/v2/client"
import { VxsIcon } from "@vectordevai/ui/signature/icon"
import { VxsButton } from "@vectordevai/ui/signature/recipes/button"
import { VxsTextField } from "@vectordevai/ui/signature/recipes/text-field"
import { createMemo, createSignal, createUniqueId, For, Show, type JSX } from "solid-js"
import { everywhereView } from "@/components/settings-v2/everywhere-model"
import {
  CERTIFICATES,
  CHECK_STATUS,
  DICTATION_LOCAL,
  allowedRows,
  certificateLines,
  checkVerdict,
  heldText,
  serverRows,
  switchView,
  webChoices,
  webNote,
  webNoteLocked,
} from "@/components/settings-v2/local-model"
import { SettingsMemorySearchModel } from "@/components/settings-v2/memory-search-model"
import {
  useLocalCheck,
  useLocalConfig,
  useLocalReach,
  useLocalRoles,
  useLocalServers,
  useLocalSettings,
  useLocalSummary,
} from "@/components/settings-v2/use-local-settings"
import { useServerSync } from "@/context/server-sync"
import {
  AGENT,
  COVERS_TITLE,
  DEFINITION,
  FORWARDING,
  GUEST,
  LOCKED,
  NOT_COVERED,
  NOT_ENCRYPTED,
  OFF_STATE,
  RESTART,
  ROLES,
  SHARED_MACHINE,
  SUBTITLE,
  identityChanged,
  notCovered,
  offInLocal,
  pillText,
  popoverLines,
  retention,
  roleLocked,
  serverLabels,
  sourceName,
} from "@/features/local/local-model"
import { readErrorText, retryText, type ReadFailure, type RetryState } from "@/features/local/read-retry"
import type { LocalStatusReader } from "@/features/local/use-local"
import { oneClick, oneKey } from "@/utils/one-press"
import { useFrameContext } from "../../frame/frame-context"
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
import { curly } from "../curly"
import { AllowDialog, LoosenDialog, NetworkLogDialog, useLoosening } from "./local-dialogs"
import { CheckMark, LocalSetup, plainText, useServerWords } from "./local-setup"
import "./local.css"

/** The three roles the board lists; the others are under More roles. */
const MAIN_ROLES = ["agent", "subagent", "review"]
/** The section whose change the last notice or error is about: it shows there, where the person pressed. */
type Place = "switch" | "web" | "servers" | "allowed"
/** What a listed server's row says when it did not answer as the server that was added. */
const REACH = {
  many: "vxs.settings.local.servers.many",
  kept: "vxs.settings.local.servers.kept",
  unasked: "vxs.settings.local.servers.unasked",
  asking: "vxs.settings.local.servers.asking",
  none: "vxs.settings.local.servers.unknown",
  changed: "vxs.settings.local.servers.changed",
  unchecked: "vxs.settings.local.servers.unchecked",
} as const
/** A company's wildcard as its policy has it: a URL parser writes the star of a host as %2A. */
const asWritten = (text: string) => text.replaceAll("%2A", "*")
type Page = ReturnType<typeof useLocalSettings>
type Roles = ReturnType<typeof useLocalRoles>

export default function LocalPage() {
  const ctx = useFrameContext()
  const loosening = useLoosening()
  const page = useLocalSettings({ confirm: loosening.confirm })
  const reader = page.reader
  const serverSync = useServerSync()
  const [place, setPlace] = createSignal<Place>("switch")
  const [dialog, setDialog] = createSignal<{ type: "setup" | "log" } | { type: "allow"; source: string }>()
  const act = (at: Place, ...args: Parameters<Page["run"]>) => {
    setPlace(at)
    void page.run(...args)
  }
  const tell = (at: Place, notice: string, error = "") => {
    setPlace(at)
    page.setNotice(notice)
    page.setError(error)
  }
  const close = () => setDialog(undefined)
  const allowing = () => {
    const current = dialog()
    return current?.type === "allow" ? current.source : undefined
  }

  const Feedback = (props: { at: Place }) => (
    <Show when={place() === props.at}>
      <Show when={page.notice()}>{(notice) => <SettingsNote live>{curly(notice())}</SettingsNote>}</Show>
      <Show when={page.error()}>
        {(error) => (
          <p data-part="error" role="alert">
            {curly(error())}
          </p>
        )}
      </Show>
    </Show>
  )

  return (
    <SettingsPage title={ctx.t("vxs.settings.page.local")} subtitle={curly(SUBTITLE)}>
      <div data-vxs-local="">
        <Show when={!reader.guest()} fallback={<SettingsNote kind="box">{GUEST}</SettingsNote>}>
          <Show
            when={reader.status()}
            fallback={
              <Show
                when={reader.failure()}
                fallback={
                  <SettingsNote kind="box">
                    {ctx.t(
                      reader.loading()
                        ? "vxs.settings.local.reading"
                        : reader.unsupported()
                          ? "vxs.settings.local.unsupported"
                          : "vxs.settings.local.disconnected",
                    )}
                  </SettingsNote>
                }
              >
                {(failure) => (
                  <ReadError
                    failure={failure()}
                    retry={reader.retry()}
                    trying={reader.loading()}
                    remote={reader.remote()}
                    onRetry={reader.again}
                  />
                )}
              </Show>
            }
          >
            {(status) => (
              <>
                <SwitchSection
                  status={status()}
                  page={page}
                  act={(...args) => act("switch", ...args)}
                  onSetup={() => setDialog({ type: "setup" })}
                >
                  <Feedback at="switch" />
                </SwitchSection>

                <SettingsSection title="vxs.settings.local.web">
                  <SettingsRow
                    title={ctx.t("vxs.settings.local.web")}
                    description={webChoices(status()).find((option) => option.checked)?.description}
                  >
                    {(row) => (
                      <SettingsSelect
                        {...row}
                        menuWidth={200}
                        value={status().policy.web}
                        disabled={page.pending() || status().locked.includes("web")}
                        options={webChoices(status())
                          .filter((option) => option.checked || !option.disabled)
                          .map((option) => ({ value: option.id, label: option.label }))}
                        onChange={(web) => {
                          const choice = webChoices(status()).find((option) => option.id === web)?.label ?? web
                          act("web", { web }, ctx.t("vxs.settings.local.web.done", { choice }))
                        }}
                      />
                    )}
                  </SettingsRow>
                  <Show when={webNoteLocked(status())}>{(note) => <SettingsNote>{note()}</SettingsNote>}</Show>
                  <Show when={webNote(status().policy)}>
                    {(note) => <SettingsNote>{asWritten(note())}</SettingsNote>}
                  </Show>
                  <Feedback at="web" />
                </SettingsSection>

                <ServersSection
                  status={status()}
                  reader={reader}
                  confirm={loosening.confirm}
                  onError={(message) => tell("servers", "", message)}
                  onNotice={(message) => tell("servers", message)}
                >
                  <Feedback at="servers" />
                </ServersSection>
                <RoleSections
                  status={status()}
                  reader={reader}
                  onAllow={(source) => setDialog({ type: "allow", source })}
                >
                  <SettingsSection
                    title="vxs.settings.local.allowed"
                    description={ctx.t("vxs.settings.local.allowed.text")}
                    body="plain"
                  >
                    <Show
                      when={status().policy.allow.length > 0}
                      fallback={<p data-part="empty">{ctx.t("vxs.settings.local.allowed.empty")}</p>}
                    >
                      <SettingsCard label={ctx.t("vxs.settings.local.allowed")}>
                        <For each={allowedRows(status())}>
                          {(row) => (
                            <SettingsCardRow
                              height={52}
                              title={
                                <span data-part="line">
                                  <span>{curly(row.name)}</span>
                                  <span data-part="tag" title={[row.by, row.when].filter(Boolean).join(", ")}>
                                    {ctx.t(
                                      row.removable
                                        ? "vxs.settings.local.allowed.you"
                                        : "vxs.settings.local.allowed.company",
                                    )}
                                  </span>
                                </span>
                              }
                              description={
                                <>
                                  <span title={curly(`Sends ${row.sends.toLowerCase()} to ${row.hosts}.`)}>
                                    {ctx.t("vxs.settings.local.allowed.reason", { reason: curly(row.reason) })}
                                  </span>
                                  <Show when={row.ignored}>
                                    {(ignored) => <span data-part="extra">{ignored()}</span>}
                                  </Show>
                                </>
                              }
                            >
                              <Show when={row.removable}>
                                <VxsButton
                                  kind="ghost"
                                  size={24}
                                  aria-label={ctx.t("vxs.settings.local.servers.remove", { server: curly(row.name) })}
                                  disabled={page.pending()}
                                  onKeyDown={oneKey}
                                  onClick={oneClick(() =>
                                    act(
                                      "allowed",
                                      { allow: { remove: [row.source] } },
                                      ctx.t("vxs.settings.local.allowed.done", { service: curly(row.name) }),
                                    ),
                                  )}
                                >
                                  {ctx.t("vxs.settings.local.remove")}
                                </VxsButton>
                              </Show>
                            </SettingsCardRow>
                          )}
                        </For>
                      </SettingsCard>
                    </Show>
                    <Feedback at="allowed" />
                  </SettingsSection>

                  <SettingsSection
                    title="vxs.settings.local.off"
                    description={ctx.t("vxs.settings.local.off.text")}
                    body="plain"
                  >
                    <SettingsCard label={ctx.t("vxs.settings.local.off")}>
                      {/* What is allowed is in the list above, with its reason. */}
                      <For
                        each={offInLocal(status(), {
                          everywhere: everywhereView(serverSync().globalConfig()).written,
                        }).filter((item) => item.state !== "allowed")}
                      >
                        {(item) => (
                          <SettingsCardRow
                            height={52}
                            title={
                              <span data-part="line">
                                <span>{curly(item.name)}</span>
                                <span data-part="state">{OFF_STATE[item.state]}</span>
                              </span>
                            }
                            description={
                              <span title={curly(item.why)}>
                                {/* One that can't be let through says why; the others say it in Allow…. */}
                                {curly(item.state === "never" ? item.why : item.source.why)}
                              </span>
                            }
                          >
                            <Show when={item.allowable}>
                              <VxsButton
                                kind="ghost"
                                size={24}
                                aria-label={ctx.t("vxs.settings.local.allow.name", { service: curly(item.name) })}
                                onClick={() => setDialog({ type: "allow", source: item.source.id })}
                              >
                                {ctx.t("vxs.settings.local.allow")}
                              </VxsButton>
                            </Show>
                          </SettingsCardRow>
                        )}
                      </For>
                    </SettingsCard>
                  </SettingsSection>
                </RoleSections>

                <CertificatesSection reader={reader} />
                <LogSection status={status()} reader={reader} onOpen={() => setDialog({ type: "log" })} />
                <CheckSection reader={reader} />

                <Show when={reader.client()}>
                  {(client) => (
                    <>
                      <Show when={dialog()?.type === "setup"}>
                        <LocalSetup
                          reader={reader}
                          confirm={loosening.confirm}
                          onDone={(next) => {
                            tell(
                              "switch",
                              ctx.t(
                                next
                                  ? "vxs.settings.local.on"
                                  : status().policy.enabled
                                    ? "vxs.settings.local.setup.saved.on"
                                    : "vxs.settings.local.setup.saved",
                              ),
                            )
                            reader.refresh()
                          }}
                          onClose={close}
                        />
                      </Show>
                      <Show when={status().sources.find((source) => source.id === allowing())}>
                        {(source) => (
                          <AllowDialog
                            source={source()}
                            status={status()}
                            client={client()}
                            onDone={(next) => {
                              if (!next) return reader.refresh()
                              reader.set(next)
                              tell(
                                "allowed",
                                ctx.t("vxs.settings.local.allow.done", { service: curly(sourceName(source().id)) }),
                              )
                            }}
                            onClose={close}
                          />
                        )}
                      </Show>
                      <Show when={dialog()?.type === "log"}>
                        <NetworkLogDialog
                          client={client()}
                          sources={status().sources}
                          retainDays={status().log.retain_days}
                          onClose={close}
                        />
                      </Show>
                    </>
                  )}
                </Show>
              </>
            )}
          </Show>
        </Show>
        {/* Last, so the question is over the dialog whose button asked it. */}
        <LoosenDialog loosening={loosening} />
      </div>
    </SettingsPage>
  )
}

function SwitchSection(props: {
  status: LocalStatus
  page: Page
  act: (...args: Parameters<Page["run"]>) => void
  onSetup: () => void
  children: JSX.Element
}) {
  const ctx = useFrameContext()
  const id = createUniqueId()
  const [covers, setCovers] = createSignal(false)
  const view = () => switchView(props.status)
  const desktop = props.page.desktop
  const notes = () => [
    ...[view().note, props.status.agent ? AGENT : undefined].filter((note) => note !== undefined),
    // What the policy's resolver ignored, such as "Ignored a policy file that standard users can change."
    ...props.status.policy.warnings,
    ...[
      desktop.latest?.mismatch,
      desktop.latest?.restartNeeded && props.status.policy.enabled ? RESTART : undefined,
    ].filter((note) => note !== undefined),
  ]
  return (
    <SettingsSection label={ctx.t("vxs.settings.page.local")}>
      <SettingsRow
        title={ctx.t("vxs.settings.page.local")}
        description={
          <>
            {ctx.t("vxs.settings.local.switch.text")}
            <span data-part="links">
              <VxsButton kind="ghost" size={24} onClick={props.onSetup}>
                {ctx.t("vxs.settings.local.setup.open")}
              </VxsButton>
              <VxsButton
                kind="ghost"
                size={24}
                aria-expanded={covers()}
                aria-controls={id}
                onClick={() => setCovers((open) => !open)}
              >
                <span data-part="turn" data-open={covers() ? "" : undefined} aria-hidden="true">
                  <VxsIcon name="chevron-right" size={12} />
                </span>
                {ctx.t("vxs.settings.local.covers")}
              </VxsButton>
            </span>
            <Show when={covers()}>
              <div data-part="covers" id={id}>
                <h3>{COVERS_TITLE}</h3>
                <p>{curly(DEFINITION)}</p>
                <h3>{ctx.t("vxs.settings.local.covers.not")}</h3>
                <ul>
                  <For each={NOT_COVERED}>
                    {(item) => (
                      <li>
                        <strong>{item.title}.</strong> {curly(item.body)}
                      </li>
                    )}
                  </For>
                  {/* NOT_COVERED already says what the programs the agent starts do. */}
                  <For each={notCovered(props.status).filter((source) => source.id !== "agent-programs")}>
                    {(source) => (
                      <li>
                        <strong>{curly(sourceName(source.id))}.</strong> {curly(source.why)}.
                        {source.note ? ` ${curly(source.note)}.` : ""}
                      </li>
                    )}
                  </For>
                  <Show when={props.page.surface()}>{(note) => <li>{curly(note())}</li>}</Show>
                </ul>
              </div>
            </Show>
          </>
        }
      >
        {(row) => (
          <>
            <Show when={view().on}>
              <span data-part="pill" title={ctx.t("vxs.settings.local.pill.title")}>
                <span data-part="dot" aria-hidden="true" />
                {pillText(props.status.policy, props.page.reader.remote())}
              </span>
            </Show>
            <SettingsSwitch
              aria-labelledby={row["aria-labelledby"]}
              aria-describedby={undefined}
              checked={view().on}
              disabled={view().disabled || props.page.pending()}
              onChange={(enabled) =>
                props.act({ enabled }, ctx.t(enabled ? "vxs.settings.local.on" : "vxs.settings.local.off.done"))
              }
            />
          </>
        )}
      </SettingsRow>
      <For each={notes()}>{(note) => <SettingsNote>{curly(note)}</SettingsNote>}</For>
      <Show when={props.status.held}>
        {(held) => (
          <div data-part="held">
            <SettingsNote
              kind="box"
              actions={
                <VxsButton
                  size={24}
                  disabled={props.page.pending() || props.status.agent}
                  onClick={() => props.act({ held: [...held().changes] }, ctx.t("vxs.settings.local.held.done"))}
                >
                  {ctx.t("vxs.settings.local.held.apply")}
                </VxsButton>
              }
            >
              {curly(heldText(held()))}
            </SettingsNote>
          </div>
        )}
      </Show>
      {props.children}
    </SettingsSection>
  )
}

function ServersSection(props: Parameters<typeof useLocalServers>[0] & { children: JSX.Element }) {
  const ctx = useFrameContext()
  const words = useServerWords()
  const servers = useLocalServers(props)
  const [adding, setAdding] = createSignal(false)
  // An address is the row's key, so a change elsewhere on the page does not ask every server again.
  const origins = createMemo(() => serverRows(props.status).map((row) => row.origin))
  const add = async (url: string) => {
    if (await servers.add(url)) setAdding(false)
  }
  const find = () => {
    const computer = props.reader.remote()
    return computer ? ctx.t("vxs.settings.local.find.remote", { computer }) : ctx.t("vxs.settings.local.find")
  }
  return (
    <SettingsSection
      title="vxs.settings.local.servers"
      description={ctx.t("vxs.settings.local.servers.text")}
      body="plain"
      actions={
        <Show when={!adding()}>
          <VxsButton kind="ghost" size={24} disabled={servers.locked()} onClick={() => setAdding(true)}>
            {ctx.t("vxs.settings.local.servers.add")}
          </VxsButton>
        </Show>
      }
    >
      <Show when={adding()}>
        <form
          data-part="add"
          onSubmit={(event) => {
            event.preventDefault()
            void add(servers.typed())
          }}
        >
          <VxsTextField
            class="vxs-local-address"
            aria-label={ctx.t("vxs.settings.local.servers.address")}
            placeholder="http://gpu-box:8000"
            autocomplete="off"
            spellcheck={false}
            ref={(element: HTMLInputElement) => queueMicrotask(() => element.focus())}
            value={servers.typed()}
            onInput={(event) => servers.setTyped(event.currentTarget.value)}
          />
          <VxsButton
            kind="ghost"
            onClick={() => {
              servers.setTyped("")
              setAdding(false)
            }}
          >
            {ctx.t("vxs.settings.local.cancel")}
          </VxsButton>
          <VxsButton type="submit" disabled={servers.busy() || !servers.typed().trim()}>
            {ctx.t("vxs.settings.local.add")}
          </VxsButton>
        </form>
        <div data-part="find">
          <Show when={plainText(servers.typed())}>
            <SettingsNote live>{NOT_ENCRYPTED}</SettingsNote>
          </Show>
          <VxsButton kind="ghost" size={24} disabled={servers.finding()} onClick={servers.finder.now}>
            {servers.finding() ? ctx.t("vxs.settings.local.finding") : find()}
          </VxsButton>
          <Show when={servers.findFailure()}>
            {(failure) => (
              <ReadError
                failure={failure()}
                retry={servers.findRetry()}
                trying={servers.finding()}
                remote={props.reader.remote()}
                onRetry={servers.finder.now}
              />
            )}
          </Show>
          <For each={(servers.found() ?? []).filter((server) => !servers.listed().has(server.origin))}>
            {(server) => (
              <SettingsCard>
                <SettingsCardRow
                  height={52}
                  glyph={<ServerGlyph />}
                  title={
                    <span data-part="line">
                      <span data-part="name">
                        {server.name}
                        {server.version ? ` ${server.version}` : ""}
                      </span>
                      <span data-part="url">{server.origin}</span>
                      <span data-part="tag">{words.place(server.class)}</span>
                    </span>
                  }
                  description={
                    <>
                      {words.models(server.models)}
                      <For each={serverLabels(server).slice(1)}>
                        {(label) => <span data-part="extra">{curly(label)}</span>}
                      </For>
                    </>
                  }
                >
                  <VxsButton
                    kind="ghost"
                    size={24}
                    disabled={servers.busy() || servers.locked()}
                    onClick={() => void add(server.baseURL)}
                  >
                    {ctx.t("vxs.settings.local.add")}
                  </VxsButton>
                </SettingsCardRow>
              </SettingsCard>
            )}
          </For>
        </div>
      </Show>
      <Show when={origins().length > 0} fallback={<p data-part="empty">{ctx.t("vxs.settings.local.servers.empty")}</p>}>
        <SettingsCard label={ctx.t("vxs.settings.local.servers")}>
          <For each={origins()}>
            {(origin) => <ServerRow origin={origin} status={props.status} reader={props.reader} servers={servers} />}
          </For>
        </SettingsCard>
      </Show>
      <Show when={servers.locked()}>
        <SettingsNote>{LOCKED}</SettingsNote>
      </Show>
      <Show when={props.status.policy.lock && !servers.locked()}>
        <SettingsNote>
          {props.status.policy.endpoint_domains.length
            ? ctx.t("vxs.settings.local.servers.domains", {
                domains: props.status.policy.endpoint_domains.join(", "),
              })
            : ctx.t("vxs.settings.local.servers.network-only")}
        </SettingsNote>
      </Show>
      {props.children}
    </SettingsSection>
  )
}

function ServerRow(props: {
  origin: string
  status: LocalStatus
  reader: LocalStatusReader
  servers: ReturnType<typeof useLocalServers>
}) {
  const ctx = useFrameContext()
  const words = useServerWords()
  const server = useLocalReach(props)
  const reach = createMemo(server.reach)
  const row = createMemo(() => serverRows(props.status).find((item) => item.origin === props.origin))
  const place = () => row()?.labels[0]?.text ?? ""
  const computer = () => place() === ctx.t("vxs.settings.local.servers.computer")
  const name = () => {
    if (reach().type === "many") return props.origin
    return words.name(props.origin, computer() ? "this-computer" : "your-network")
  }
  const text = () => {
    const now = reach()
    if (now.type !== "same") return ctx.t(REACH[now.type])
    return ctx.t("vxs.settings.local.servers.reachable", {
      models: now.server.models.length === 1 ? now.server.models[0]!.id : words.models(now.server.models),
    })
  }
  const tone = () => {
    const type = reach().type
    if (type === "same") return "ready"
    if (type === "unchecked") return "needs"
    return type === "none" || type === "changed" ? "failed" : "none"
  }
  // What a person has to know before prompts go there is text, not a tooltip.
  const warnings = () => {
    const now = reach()
    const answered = "server" in now ? now.server : undefined
    return [
      now.type === "changed" ? identityChanged(name(), now.changes) : undefined,
      ...(row()?.labels ?? [])
        .map((label) => label.text)
        .filter((label) => label === NOT_ENCRYPTED || label === SHARED_MACHINE),
      answered?.forwards ? FORWARDING : undefined,
      now.type !== "many" && row() && !props.status.policy.pins?.[props.origin] ? row()!.identity : undefined,
    ].filter((warning) => warning !== undefined)
  }
  const message = () => {
    const now = reach()
    return now.type === "none" ? now.message : undefined
  }
  return (
    <SettingsCardRow
      height={52}
      glyph={<ServerGlyph />}
      title={
        <span data-part="line">
          <span
            data-part="name"
            title={row() && (reach().type === "many" ? row()!.from : `${row()!.from} · ${row()!.identity}`)}
          >
            {name()}
          </span>
          <Show when={reach().type !== "many"}>
            <span data-part="url">{props.origin}</span>
          </Show>
          <span
            data-part="tag"
            title={
              row()
                ?.labels.slice(1)
                .map((label) => label.text)
                .join(" ") || undefined
            }
          >
            {place()}
          </span>
        </span>
      }
      description={
        <>
          <span data-part="reach" title={message()}>
            <Show when={reach().type !== "many"}>
              <span data-part="dot" data-tone={tone()} aria-hidden="true" />
            </Show>
            {text()}
          </span>
          <For each={warnings()}>{(warning) => <span data-part="extra">{curly(warning)}</span>}</For>
        </>
      }
    >
      <Show when={reach().type === "unasked"}>
        <VxsButton
          kind="ghost"
          size={24}
          aria-label={ctx.t("vxs.settings.local.servers.check.name", { server: name() })}
          onClick={server.ask}
        >
          {ctx.t("vxs.settings.local.servers.check")}
        </VxsButton>
      </Show>
      <Show when={row()?.removable} fallback={<span data-part="aside">{row()?.from}</span>}>
        <VxsButton
          kind="ghost"
          size={24}
          aria-label={ctx.t("vxs.settings.local.servers.remove", { server: name() })}
          disabled={props.servers.busy()}
          onKeyDown={oneKey}
          onClick={oneClick(() => void props.servers.remove(props.origin))}
        >
          {ctx.t("vxs.settings.local.remove")}
        </VxsButton>
      </Show>
    </SettingsCardRow>
  )
}

/** Roles, then the services between them and what the board leaves out: the other roles and a check of each model. */
function RoleSections(props: {
  status: LocalStatus
  reader: LocalStatusReader
  onAllow: (source: string) => void
  children: JSX.Element
}) {
  const ctx = useFrameContext()
  const [more, setMore] = createSignal(false)
  const roles = useLocalRoles(props)
  const row = (role: (typeof ROLES)[number]) => <RoleRow role={role} status={props.status} roles={roles} />
  const error = () => (
    <Show when={roles.error()}>
      {(message) => (
        <p data-part="error" role="alert">
          {curly(message())}
        </p>
      )}
    </Show>
  )
  return (
    <>
      <SettingsSection title="vxs.settings.local.roles" description={ctx.t("vxs.settings.local.roles.text")}>
        <For each={MAIN_ROLES.flatMap((id) => ROLES.filter((role) => role.id === id))}>{row}</For>
        <Show when={!more()}>{error()}</Show>
      </SettingsSection>
      {props.children}
      <SettingsSection
        title="vxs.settings.local.more"
        description={ctx.t("vxs.settings.local.more.text")}
        body={more() ? "rows" : "plain"}
        actions={
          <VxsButton
            kind="ghost"
            size={24}
            aria-expanded={more()}
            aria-label={ctx.t(more() ? "vxs.settings.local.more.hide.name" : "vxs.settings.local.more.show.name")}
            onClick={() => setMore((open) => !open)}
          >
            {ctx.t(more() ? "vxs.settings.local.more.hide" : "vxs.settings.local.more.show")}
          </VxsButton>
        }
      >
        <Show when={more()}>
          <For each={ROLES.filter((role) => !MAIN_ROLES.includes(role.id))}>{row}</For>
          <SettingsRow
            title={ctx.t("vxs.settings.local.more.dictation")}
            description={
              <>
                {ctx.t(
                  roles.dictation.latest
                    ? "vxs.settings.local.more.dictation.installed"
                    : "vxs.settings.local.more.dictation.missing",
                )}
                <Show when={roles.dictationAsks() && !roles.dictation.latest}>
                  <span data-part="extra">{DICTATION_LOCAL}</span>
                </Show>
              </>
            }
          >
            <Show when={roles.dictationAsks() && !roles.dictation.latest}>
              <VxsButton kind="ghost" size={24} onClick={() => props.onAllow("dictation-model")}>
                {ctx.t("vxs.settings.local.more.dictation.allow")}
              </VxsButton>
            </Show>
            <label data-part="file">
              {ctx.t("vxs.settings.local.more.dictation.install")}
              <input
                type="file"
                {...{ webkitdirectory: "" }}
                onChange={(event) => void roles.install(event.currentTarget.files)}
              />
            </label>
          </SettingsRow>
          <div data-part="group">
            <h3>{ctx.t("vxs.settings.local.more.memory")}</h3>
            <SettingsMemorySearchModel client={props.reader.client} />
          </div>
          <div data-part="group">
            <h3>{ctx.t("vxs.settings.local.more.check")}</h3>
            <p>{ctx.t("vxs.settings.local.more.check.text")}</p>
            <Show
              when={ROLES.some((role) => role.check && roles.roles()[role.id])}
              fallback={<p>{ctx.t("vxs.settings.local.more.check.empty")}</p>}
            >
              <SettingsCard label={ctx.t("vxs.settings.local.more.check")}>
                <For each={ROLES.filter((role) => role.check && roles.roles()[role.id])}>
                  {(role) => <RoleCheck role={role} roles={roles} />}
                </For>
              </SettingsCard>
            </Show>
          </div>
          {error()}
        </Show>
      </SettingsSection>
    </>
  )
}

function RoleRow(props: { role: (typeof ROLES)[number]; status: LocalStatus; roles: Roles }) {
  const ctx = useFrameContext()
  const words = useServerWords()
  const serverSync = useServerSync()
  const value = () => props.roles.roles()[props.role.id] ?? ""
  const options = () => {
    const catalog = serverSync().data.provider
    return props.roles.models().map((model) => {
      const at = model.key.indexOf("/")
      const provider = model.key.slice(0, at)
      const id = model.key.slice(at + 1)
      const origin = catalog.hosted?.find((item) => item.providerID === provider && item.modelID === id)?.origin
      const listed = origin && serverRows(props.status).find((row) => row.origin === origin)
      const computer = listed && listed.labels[0]?.text === ctx.t("vxs.settings.local.servers.computer")
      return {
        value: model.key,
        label: catalog.all.get(provider)?.models[id]?.name || id,
        note: origin
          ? words.name(origin, computer ? "this-computer" : "your-network")
          : catalog.all.get(provider)?.name,
      }
    })
  }
  return (
    <SettingsRow
      title={props.role.label}
      description={
        <>
          {curly(props.role.description)}
          <Show when={roleLocked(props.role.id, props.status.policy)}>
            <span data-part="extra">{LOCKED}</span>
          </Show>
        </>
      }
    >
      {(row) => (
        <SettingsSelect
          {...row}
          menuWidth={240}
          value={value()}
          disabled={roleLocked(props.role.id, props.status.policy)}
          options={[
            {
              value: "",
              label: ctx.t(
                props.role.id === "small" ? "vxs.settings.local.roles.picked" : "vxs.settings.local.roles.same",
              ),
            },
            ...options(),
          ]}
          onChange={(model) => void props.roles.save(props.role.id, model)}
        />
      )}
    </SettingsRow>
  )
}

function RoleCheck(props: { role: (typeof ROLES)[number]; roles: Roles }) {
  const ctx = useFrameContext()
  const state = () => props.roles.checks()[props.role.id]
  return (
    <SettingsCardRow
      title={props.role.label}
      description={
        <>
          {props.roles.roles()[props.role.id]}
          <Show when={state()?.result?.message ?? state()?.error}>
            {(message) => <span data-part="extra">{curly(message())}</span>}
          </Show>
        </>
      }
    >
      <Show when={state()}>
        {(current) => (
          <CheckMark
            result={current().result?.result}
            running={current().running}
            failed={current().error !== undefined}
          />
        )}
      </Show>
      <Show when={state()?.result?.result === "ask"}>
        <VxsButton size={24} onClick={() => void props.roles.check(props.role, true)}>
          {ctx.t("vxs.settings.local.anyway")}
        </VxsButton>
      </Show>
      <VxsButton
        kind="ghost"
        size={24}
        aria-label={ctx.t("vxs.settings.local.more.check.name", { role: props.role.label })}
        disabled={state()?.running}
        onClick={() => void props.roles.check(props.role)}
      >
        {ctx.t("vxs.settings.local.more.check.action")}
      </VxsButton>
    </SettingsCardRow>
  )
}

function CertificatesSection(props: { reader: LocalStatusReader }) {
  const ctx = useFrameContext()
  const config = useLocalConfig(props.reader)
  return (
    <SettingsSection title="vxs.settings.local.certificates" description={curly(CERTIFICATES)} body="plain">
      <Show
        when={certificateLines(config()).length > 0}
        fallback={
          <p data-part="empty">
            {ctx.t("vxs.settings.local.certificates.empty")} <code>local.ca.files</code>.
          </p>
        }
      >
        <SettingsCard label={ctx.t("vxs.settings.local.certificates")}>
          <For each={certificateLines(config())}>
            {(file) => <SettingsCardRow height={40} title={<code>{file}</code>} />}
          </For>
        </SettingsCard>
      </Show>
    </SettingsSection>
  )
}

function LogSection(props: { status: LocalStatus; reader: LocalStatusReader; onOpen: () => void }) {
  const ctx = useFrameContext()
  const summary = useLocalSummary(props.reader)
  return (
    <SettingsSection
      title="vxs.settings.local.log"
      description={ctx.t("vxs.settings.local.log.text", { kept: retention(props.status.log.retain_days) })}
      body="plain"
      actions={
        <VxsButton size={24} aria-haspopup="dialog" onClick={props.onOpen}>
          {ctx.t("vxs.settings.local.log.open")}
        </VxsButton>
      }
    >
      <Show when={summary()}>
        {(counters) => (
          <ul data-part="summary" aria-label={ctx.t("vxs.settings.local.log.summary")}>
            <For each={popoverLines(counters(), { sources: props.status.sources })}>
              {(line) => <li>{curly(line.text)}</li>}
            </For>
          </ul>
        )}
      </Show>
    </SettingsSection>
  )
}

const CHECK_TONE = { pass: "ready", warn: "needs", fail: "failed" } as const

function CheckSection(props: { reader: LocalStatusReader }) {
  const ctx = useFrameContext()
  const check = useLocalCheck(props.reader)
  return (
    <SettingsSection
      title="vxs.settings.local.check"
      description={ctx.t("vxs.settings.local.check.text")}
      body="plain"
      actions={
        <VxsButton size={24} disabled={check.running()} onClick={() => void check.run()}>
          {ctx.t(check.running() ? "vxs.settings.local.checking" : "vxs.settings.local.check")}
        </VxsButton>
      }
    >
      <Show when={check.error()}>
        {(error) => (
          <p data-part="error" role="alert">
            {curly(error())}
          </p>
        )}
      </Show>
      <Show when={check.report()}>
        {(report) => (
          <>
            <p data-part="verdict" role="status">
              {checkVerdict(report())}
            </p>
            <Show when={report().rows.length > 0}>
              <SettingsCard label={ctx.t("vxs.settings.local.check.results")}>
                <For each={report().rows}>
                  {(row) => (
                    <SettingsCardRow height={40} title={curly(row.title)} description={row.detail && curly(row.detail)}>
                      <span data-part="mark" data-tone={CHECK_TONE[row.status]} data-layer={row.layer}>
                        <span data-part="dot" aria-hidden="true" />
                        {CHECK_STATUS[row.status]}
                      </span>
                    </SettingsCardRow>
                  )}
                </For>
              </SettingsCard>
            </Show>
          </>
        )}
      </Show>
    </SettingsSection>
  )
}

/** Why Vector Local's status or this computer's servers could not be read, the next try, and Try again. */
function ReadError(props: {
  failure: ReadFailure
  retry: RetryState
  trying: boolean
  remote?: string
  onRetry: () => void
}) {
  const ctx = useFrameContext()
  const text = () => readErrorText(props.failure, props.remote)
  return (
    <div data-part="read-error" data-target={props.failure.target} role="alert">
      <SettingsNote
        kind="box"
        actions={
          <VxsButton size={24} disabled={props.trying} onClick={props.onRetry}>
            {ctx.t("vxs.settings.local.retry")}
          </VxsButton>
        }
      >
        {curly(`${text().title} ${text().reason}`)}
        <Show when={retryText(props.failure, props.retry, props.trying)}>
          {(line) => <span data-part="extra">{line()}</span>}
        </Show>
      </SettingsNote>
    </div>
  )
}

/** The board's two stacked boxes; the icon set's server is another drawing. */
function ServerGlyph() {
  return (
    <svg
      width="16"
      height="16"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      stroke-width="1.75"
      stroke-linecap="round"
      stroke-linejoin="round"
      aria-hidden="true"
    >
      <rect x="4" y="4" width="16" height="7" rx="2" />
      <rect x="4" y="13" width="16" height="7" rx="2" />
      <path d="M8 7.5h.01M8 16.5h.01" />
    </svg>
  )
}
