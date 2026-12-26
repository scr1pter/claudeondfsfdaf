// Settings › GitHub (U39B, the Settings-More board): the connection, workflow setup, this account's bindings, its runs,
// the repository's schedules and returned Brain proposals. All state and every GitHub call come from the controllers
// today's page uses (features/github-agents); this file only draws them.
import { Checkbox } from "@kobalte/core/checkbox"
import { getFilename } from "@vectordevai/core/util/path"
import { VxsIcon } from "@vectordevai/ui/signature/icon"
import { VxsButton } from "@vectordevai/ui/signature/recipes/button"
import { VxsDialog, VxsDialogBody, VxsDialogFooter, VxsDialogHeader } from "@vectordevai/ui/signature/recipes/dialog"
import { VxsMenu, VxsMenuContent, VxsMenuItem, VxsMenuTrigger } from "@vectordevai/ui/signature/recipes/menu"
import { Option, Schema } from "effect"
import {
  createEffect,
  createResource,
  createSignal,
  createUniqueId,
  For,
  on,
  onCleanup,
  onMount,
  Show,
  type JSX,
} from "solid-js"
import { createStore } from "solid-js/store"
import { githubApi } from "@/components/github-connect"
import { useLanguage } from "@/context/language"
import {
  ACTIONS_COPY,
  agentHandle,
  agentsApi,
  runMinutes,
  type AgentBinding,
  type AgentRun,
  type AgentsStatus,
} from "@/features/github-agents/agents-model"
import { useAgentsBindings } from "@/features/github-agents/use-bindings"
import { useAgentsRun } from "@/features/github-agents/use-run"
import { useAgentsSetup } from "@/features/github-agents/use-setup"
import { useFrameContext } from "../../frame/frame-context"
import type { VxsKey } from "../../i18n"
import { DeviceCode } from "../../screens/onboarding/dialog-clone"
import { OrbitGlyph } from "../../sidebar/glyphs"
import { SettingsPage, SettingsRow, SettingsSection, SettingsSelect } from "../parts"
import { useSettingsRepository } from "../page-data"
import "./github.css"

export default function GithubPage() {
  const ctx = useFrameContext()
  const repository = useSettingsRepository()
  const setup = useAgentsSetup({
    get cwd() {
      return repository()
    },
    named: true,
  })
  const [page, setPage] = createStore({
    change: false,
    run: false,
    signingIn: false,
    /** What the person picked to run with. */
    pick: undefined as "own-key" | "codium" | undefined,
  })
  const status = () => setup.status.state.status
  const view = () => setup.view()
  // Binding lets others spend the person's plan, so the steps that change a repository name it.
  const name = () => status()?.repo || getFilename(repository())
  // The controller starts over when the repository or the account changes; so does what is open here.
  createEffect(
    on(repository, () => setPage({ change: false, run: false, signingIn: false, pick: undefined }), { defer: true }),
  )
  // While Codium is offered: what the person picked, also after "Check again" or another sign-in, else what the
  // repository runs with already.
  createEffect(() => {
    if (view().codium) setup.setState("mode", page.pick ?? status()?.options?.mode ?? "codium")
  })
  createEffect(() => {
    if (!status()) setPage("run", false)
  })
  const [auth] = createResource(
    () => (status()?.signedIn ? setup.status.state.authorityEpoch + 1 : undefined),
    () =>
      githubApi()
        ?.auth?.status()
        .catch(() => undefined) ?? Promise.resolve(undefined),
  )
  const login = () => (auth.state === "ready" ? auth()?.login : undefined)
  const settingUp = () => !!status() && view().setup && (view().kind === "setup" || page.change)
  const bindable = () => view().kind === "ready" || view().kind === "unavailable"
  // The board draws no way to the setup while the repository waits for a binding; today's card always has one.
  const stuck = () => !!status()?.signedIn && (view().kind === "bind" || view().kind === "unavailable")
  let opener: HTMLElement | undefined

  return (
    <SettingsPage
      title={ctx.t("vxs.settings.github.title")}
      subtitle={ctx.t("vxs.settings.github.subtitle", { actions: ACTIONS_COPY })}
    >
      <div data-vxs-github="">
        <SettingsSection
          title="vxs.settings.github.connection"
          actions={
            // Only when there is something to show: an empty actions box still makes the section head taller.
            stuck() ? (
              <VxsMenu placement="bottom-end">
                <VxsMenuTrigger type="button" data-part="options" aria-label={ctx.t("vxs.settings.github.options")}>
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                    <circle cx="5" cy="12" r="1.6" />
                    <circle cx="12" cy="12" r="1.6" />
                    <circle cx="19" cy="12" r="1.6" />
                  </svg>
                </VxsMenuTrigger>
                <VxsMenuContent aria-label={ctx.t("vxs.settings.github.options")}>
                  <VxsMenuItem disabled={!view().setup} onSelect={() => setPage("change", (value) => !value)}>
                    {ctx.t("vxs.settings.github.workflow.change")}
                  </VxsMenuItem>
                  <VxsMenuItem disabled={setup.state.busy} onSelect={() => setup.status.reload()}>
                    {ctx.t("vxs.settings.github.check")}
                  </VxsMenuItem>
                </VxsMenuContent>
              </VxsMenu>
            ) : undefined
          }
        >
          <Show when={repository()} fallback={<SettingsRow title={ctx.t("vxs.settings.github.no-repository")} />}>
            <Show when={agentsApi()} fallback={<SettingsRow title={ctx.t("vxs.settings.github.no-desktop")} />}>
              <Show when={setup.status.state.loading}>
                <SettingsRow title={<span role="status">{ctx.t("vxs.settings.github.checking")}</span>} />
              </Show>
              <Show when={setup.status.state.error}>
                <SettingsRow
                  title={
                    <span role={setup.status.state.offGithub ? "status" : "alert"}>{setup.status.state.error}</span>
                  }
                >
                  <CheckAgain reload={setup.status.reload} disabled={setup.state.busy} />
                </SettingsRow>
              </Show>
              <Show when={view().kind === "sign-in"}>
                <SettingsRow title={ctx.t("vxs.settings.github.signin.text")}>
                  <VxsButton kind="primary" onClick={() => setPage("signingIn", true)}>
                    {ctx.t("vxs.settings.github.signin")}
                  </VxsButton>
                </SettingsRow>
              </Show>
              <Show when={status()?.signedIn}>
                <SettingsRow
                  title={
                    login()
                      ? ctx.t("vxs.settings.github.connected", { login: login()! })
                      : ctx.t("vxs.settings.github.connected.unnamed")
                  }
                  description={ctx.t("vxs.settings.github.write")}
                >
                  <VxsButton
                    kind="ghost"
                    size={24}
                    disabled={setup.state.busy}
                    onClick={() => setPage("signingIn", true)}
                  >
                    {ctx.t("vxs.settings.github.permissions")}
                  </VxsButton>
                </SettingsRow>
              </Show>
              <Show when={page.signingIn}>
                {/* Drawn as the sign-in of "Clone from GitHub". */}
                <div data-part="device" data-onboarding="clone">
                  <DeviceCode
                    page={{
                      intro: ctx.t("vxs.settings.github.signin.intro"),
                      note: ctx.t("vxs.settings.github.signin.workflow"),
                    }}
                    onConnected={() => {
                      setPage("signingIn", false)
                      setup.status.reload()
                    }}
                    onBack={() => setPage("signingIn", false)}
                  />
                </div>
              </Show>
              <Show when={view().kind === "update-cli"}>
                <SettingsRow title={ctx.t("vxs.settings.github.update-cli")}>
                  <CheckAgain reload={setup.status.reload} disabled={setup.state.busy} />
                </SettingsRow>
              </Show>
              <Show when={status() && !view().setup}>
                <SettingsRow title={ctx.t("vxs.settings.github.unsupported")} />
              </Show>
              <Show when={view().kind === "ready" && status()}>
                {(current) => (
                  <SettingsRow
                    title={ctx.t("vxs.settings.github.ready", { repo: current().repo ?? "" })}
                    description={
                      <>
                        {ctx.t("vxs.settings.github.ready.comment")}{" "}
                        <code>{ctx.t("vxs.settings.github.ready.task", { handle: agentHandle(current()) })}</code>{" "}
                        {ctx.t("vxs.settings.github.ready.rest")}
                      </>
                    }
                  >
                    <VxsButton
                      disabled={!current().canDispatch || setup.state.busy}
                      onClick={(event: MouseEvent) => {
                        opener = event.currentTarget as HTMLElement
                        setPage("run", true)
                      }}
                    >
                      {ctx.t("vxs.settings.github.run")}
                    </VxsButton>
                  </SettingsRow>
                )}
              </Show>
              <Show when={view().kind === "bind"}>
                <SettingsRow
                  title={
                    <>
                      {ctx.t("vxs.settings.github.bind.title")} <code data-part="repository">{name()}</code>
                    </>
                  }
                  description={<Warning />}
                >
                  <Show when={setup.state.busy || setup.state.error || setup.state.opened}>
                    <CheckAgain reload={setup.status.reload} />
                  </Show>
                  <VxsButton
                    kind="primary"
                    disabled={!status()?.canDispatch || setup.state.busy}
                    onClick={() => void setup.bind()}
                  >
                    {setup.state.busy ? ctx.t("vxs.settings.github.bind.waiting") : ctx.t("vxs.settings.github.bind")}
                  </VxsButton>
                </SettingsRow>
              </Show>
              <Show when={view().kind === "unavailable"}>
                <SettingsRow
                  title={ctx.t("vxs.settings.github.unavailable.title")}
                  description={ctx.t("vxs.settings.github.unavailable.text")}
                >
                  <CheckAgain reload={setup.status.reload} disabled={setup.state.busy} />
                  <VxsButton disabled>{ctx.t("vxs.settings.github.run")}</VxsButton>
                </SettingsRow>
              </Show>
              <Show when={!settingUp()}>
                <Outcome setup={setup} />
              </Show>
            </Show>
          </Show>
        </SettingsSection>

        <Show when={settingUp()}>
          <Setup setup={setup} name={name()} reveal={page.change} onPick={(mode) => setPage("pick", mode)} />
        </Show>

        {/* As today: whatever the step, a signed-in account keeps Unbind, its runs and the workflow's schedules. */}
        <Show when={status()?.signedIn && status()?.options?.mode && status()}>
          {(current) => <Activity cwd={repository()} status={current()} quiet={!bindable()} />}
        </Show>

        <Show when={view().kind === "ready" && status()?.workflow === "current" && status()}>
          {(current) => (
            <SettingsSection label={ctx.t("vxs.settings.github.workflow")}>
              <SettingsRow
                title={ctx.t("vxs.settings.github.workflow")}
                description={
                  current().options?.autoReview
                    ? ctx.t("vxs.settings.github.workflow.auto")
                    : ctx.t("vxs.settings.github.workflow.asked", { handle: agentHandle(current()) })
                }
              >
                <Show when={current().url}>
                  {(url) => (
                    <a data-part="link" href={url()} target="_blank" rel="noopener noreferrer">
                      {ctx.t("vxs.settings.github.workflow.view")}
                    </a>
                  )}
                </Show>
                <VxsButton
                  kind="ghost"
                  size={24}
                  aria-expanded={page.change}
                  disabled={!view().setup}
                  onClick={() => setPage("change", (value) => !value)}
                >
                  {ctx.t("vxs.settings.github.workflow.change")}
                </VxsButton>
              </SettingsRow>
            </SettingsSection>
          )}
        </Show>

        <Show when={page.run && !!repository() && status()}>
          {(current) => (
            <RunDialog
              cwd={repository()!}
              status={current()}
              onClose={() => {
                setPage("run", false)
                setTimeout(() => opener?.focus())
              }}
            />
          )}
        </Show>
      </div>
    </SettingsPage>
  )
}

function CheckAgain(props: { reload: () => void; disabled?: boolean; size?: 28 | 24 }) {
  const language = useLanguage()
  return (
    <VxsButton kind="ghost" size={props.size ?? 28} disabled={props.disabled} onClick={() => props.reload()}>
      {language.t("vxs.settings.github.check")}
    </VxsButton>
  )
}

function Warning() {
  const language = useLanguage()
  return (
    <span data-part="warning">
      <span data-part="diamond" aria-hidden="true" />
      {language.t("vxs.settings.github.bind.warning")}
    </span>
  )
}

/** What the last setup or binding step answered: the link to GitHub, or why it did not work. */
function Outcome(props: { setup: ReturnType<typeof useAgentsSetup> }) {
  const language = useLanguage()
  return (
    <>
      <Show when={props.setup.state.opened}>
        {(url) => (
          <p data-part="line" role="status">
            <a data-part="accent" href={url()} target="_blank" rel="noopener noreferrer">
              {language.t("vxs.settings.github.opened")}
            </a>
            {props.setup.state.merge ? language.t("vxs.settings.github.opened.rest") : "."}
          </p>
        )}
      </Show>
      <Show when={props.setup.state.error}>
        <p data-part="error" role="alert">
          {props.setup.state.error}
        </p>
      </Show>
    </>
  )
}

function Setup(props: {
  setup: ReturnType<typeof useAgentsSetup>
  name: string
  reveal: boolean
  onPick: (mode: "own-key" | "codium") => void
}) {
  const language = useLanguage()
  const id = createUniqueId()
  const status = () => props.setup.status.state.status
  const view = () => props.setup.view()
  const state = () => props.setup.state
  const locked = () => state().busy || !status()?.signedIn || view().kind === "update-cli" || !view().setup
  // "Change setup" sits below this section, so the section comes into view when it opens.
  onMount(() => {
    if (!props.reveal) return
    // No wrapper to hold a ref: it would undo the space between sections.
    const section = document.querySelector('[data-vxs-github] [data-section="vxs.settings.github.setup"]')
    section?.scrollIntoView({ block: "nearest" })
    section?.querySelector<HTMLElement>('[data-part="title"]')?.focus()
  })
  return (
    <SettingsSection
      title="vxs.settings.github.setup"
      description={
        <>
          {language.t("vxs.settings.github.setup.text")} <code data-part="repository">{props.name}</code>
        </>
      }
    >
      <Show when={view().codium}>
        <SettingsRow title={language.t("vxs.settings.github.mode")}>
          {(row) => (
            <SettingsSelect
              {...row}
              value={state().mode}
              disabled={locked()}
              menuWidth={240}
              options={[
                { value: "own-key" as const, label: language.t("vxs.settings.github.mode.own-key") },
                {
                  value: "codium" as const,
                  label: language.t(
                    view().noSecret ? "vxs.settings.github.mode.codium.no-key" : "vxs.settings.github.mode.codium",
                  ),
                },
              ]}
              onChange={(mode) => props.onPick(mode)}
            />
          )}
        </SettingsRow>
      </Show>
      <Show when={state().mode === "own-key"}>
        <div data-part="own-key">
          <p>
            {language.t("vxs.settings.github.key.before")} <code>VECTOR_CLI_TOKEN</code>{" "}
            {language.t("vxs.settings.github.key.after")}
          </p>
          <div data-part="fields">
            <label for={`${id}-model`}>
              <span>{language.t("vxs.settings.github.model")}</span>
              <input
                id={`${id}-model`}
                data-part="field"
                data-mono=""
                autocomplete="off"
                spellcheck={false}
                placeholder="provider/model"
                disabled={locked()}
                value={state().model}
                onInput={(event) => props.setup.setState("model", event.currentTarget.value)}
              />
            </label>
            <label for={`${id}-keys`}>
              <span>{language.t("vxs.settings.github.secrets")}</span>
              <input
                id={`${id}-keys`}
                data-part="field"
                data-mono=""
                autocomplete="off"
                spellcheck={false}
                placeholder="PROVIDER_API_KEY"
                disabled={locked()}
                value={state().keys}
                onInput={(event) => props.setup.setState("keys", event.currentTarget.value)}
              />
            </label>
          </div>
          <div data-part="checks">
            <Check
              checked={state().autoReview}
              disabled={locked()}
              onChange={(value) => props.setup.setState("autoReview", value)}
              label={language.t("vxs.settings.github.auto-review")}
            />
            <Check
              checked={state().share}
              disabled={locked()}
              onChange={(value) => props.setup.setState("share", value)}
              label={language.t("vxs.settings.github.share")}
            />
          </div>
        </div>
      </Show>
      <div data-part="setup-actions">
        <VxsButton disabled={!props.setup.allowed() || state().busy} onClick={() => void props.setup.preview()}>
          {state().busy ? language.t("vxs.settings.github.preparing") : language.t("vxs.settings.github.preview")}
        </VxsButton>
        <CheckAgain reload={props.setup.status.reload} disabled={state().busy || props.setup.status.state.loading} />
      </div>
      <Outcome setup={props.setup} />
      <Show when={state().preview}>
        {(workflow) => (
          <article data-part="preview" aria-labelledby={`${id}-path`}>
            <h3 id={`${id}-path`}>{workflow().path}</h3>
            <pre tabIndex={0} aria-label={language.t("vxs.settings.github.preview.label")}>
              {workflow().content}
            </pre>
            <Show when={workflow().secrets.length}>
              <h4>{language.t("vxs.settings.github.preview.secrets")}</h4>
              <ul>
                <For each={workflow().secrets}>
                  {(secret) => (
                    <li>
                      <code>{secret.name}</code>
                      <span>{secret.detail}</span>
                      <Show when={secret.url}>
                        <a
                          data-part="link"
                          href={secret.url}
                          target="_blank"
                          rel="noopener noreferrer"
                          aria-label={language.t("vxs.settings.github.preview.open-secrets.for", {
                            name: secret.name,
                          })}
                        >
                          {language.t("vxs.settings.github.preview.open-secrets")}
                        </a>
                      </Show>
                    </li>
                  )}
                </For>
              </ul>
            </Show>
            <div data-part="end">
              <VxsButton
                kind="primary"
                disabled={!props.setup.allowed() || state().busy || state().previewKey !== props.setup.key()}
                onClick={() => void props.setup.setup()}
              >
                {language.t("vxs.settings.github.preview.open-pr")}
              </VxsButton>
            </div>
          </article>
        )}
      </Show>
    </SettingsSection>
  )
}

/** A 14 px box in a 24 px target, with its label beside it and an optional line under the label. */
function Check(props: {
  checked: boolean
  onChange: (checked: boolean) => void
  label: string
  description?: JSX.Element
  disabled?: boolean
}) {
  return (
    <Checkbox data-vxs-github-check="" checked={props.checked} onChange={props.onChange} disabled={props.disabled}>
      <Checkbox.Input data-part="input" />
      <Checkbox.Control data-part="box">
        <Checkbox.Indicator>
          <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3">
            <path d="M5.5 12.5l4 4 9-9" stroke-linecap="round" stroke-linejoin="round" />
          </svg>
        </Checkbox.Indicator>
      </Checkbox.Control>
      <div data-part="words">
        <Checkbox.Label data-part="label">{props.label}</Checkbox.Label>
        <Show when={props.description}>
          <Checkbox.Description data-part="description">{props.description}</Checkbox.Description>
        </Show>
      </div>
    </Checkbox>
  )
}

/** "today", "yesterday", or the day, in the person's language. */
function day(time: number, locale: string) {
  const start = (value: number) => new Date(value).setHours(0, 0, 0, 0)
  const ago = Math.round((start(Date.now()) - start(time)) / 86_400_000)
  if (ago === 0 || ago === 1) return new Intl.RelativeTimeFormat(locale, { numeric: "auto" }).format(-ago, "day")
  return new Date(time).toLocaleDateString(locale, {
    month: "short",
    day: "numeric",
    ...(new Date(time).getFullYear() === new Date().getFullYear() ? {} : { year: "numeric" }),
  })
}

const Proposals = Schema.fromJsonString(
  Schema.Struct({
    memory: Schema.Struct({
      entries: Schema.Array(Schema.Struct({ text: Schema.String })),
      skills: Schema.optional(Schema.Array(Schema.Struct({ text: Schema.String }))),
    }),
  }),
)

/** The returned file as rows; undefined when it is not in the shape the engine writes, so the text shows as it is. */
function proposals(text: string) {
  return Option.getOrUndefined(
    Option.map(Schema.decodeUnknownOption(Proposals)(text), (file) => [
      ...file.memory.entries.map((item) => ({ kind: "vxs.settings.github.brain.memory" as const, text: item.text })),
      ...(file.memory.skills ?? []).map((item) => ({
        kind: "vxs.settings.github.brain.skill" as const,
        text: item.text,
      })),
    ]),
  )
}

/** Runs looked through, newest first, for returned proposals when the page opens. */
const LOOKED = 5

function Activity(props: { cwd?: string; status: AgentsStatus; quiet: boolean }) {
  const language = useLanguage()
  const list = useAgentsBindings(props)
  const state = () => list.state
  // Before the repository is ready the board draws no bindings or runs: they show there only when there are some.
  const shown = () =>
    !state().retired &&
    props.status.listed.agents &&
    props.status.options?.mode === "codium" &&
    (!props.quiet || !!state().bindings.length || !!state().runs.length || !!state().error)
  const schedules = () =>
    props.status.options?.mode === "own-key" || (props.status.listed.agents && props.status.listed.scheduled)
      ? (props.status.options?.schedules ?? [])
      : []
  const [brain, setBrain] = createStore<{ open?: string; count?: number; looked: boolean; none?: boolean }>({
    looked: false,
  })
  let pass = 0
  onCleanup(() => {
    pass += 1
  })
  // Every load (a refresh, an unbind, another repository) starts the proposals over once its runs are in.
  createEffect(
    on(
      () => state().loading,
      (loading) => {
        if (!loading) return
        pass += 1
        setBrain({ looked: false, open: undefined, count: undefined, none: undefined })
      },
    ),
  )
  // Once the runs are in, find the newest one that returned proposals. Both calls only read; nothing is imported.
  createEffect(() => {
    if (brain.looked || state().loading || !state().runs.length || !props.cwd || !props.status.listed.brain) return
    setBrain("looked", true)
    void look(
      state()
        .runs.filter((run) => run.repositoryId === props.status.repositoryId && run.endedAt)
        .slice(0, LOOKED),
      true,
    )
  })
  const look = async (runs: AgentRun[], quiet: boolean) => {
    const current = ++pass
    setBrain({ open: undefined, count: undefined, none: undefined })
    for (const run of runs) {
      await list.artifacts(run.rid, quiet)
      if (current !== pass || state().retired) return
      const first = state().artifacts?.[0]
      if (!first) continue
      await list.preview(first.artifactId, quiet)
      if (current !== pass || state().retired) return
      const value = state().preview
      if (value) return setBrain("count", proposals(value.text)?.length)
      if (!quiet) return
      // A run can return a session and no proposals: that is not a result to show.
      list.setState("artifacts", undefined)
    }
    if (!quiet && !state().error) setBrain("none", true)
  }
  const show = async (artifactId: string) => {
    if (brain.open === artifactId) return setBrain("open", undefined)
    // A preview expires, so opening it asks for a fresh one.
    await list.preview(artifactId)
    const value = state().preview
    if (!value) return
    setBrain({ open: artifactId, count: proposals(value.text)?.length ?? brain.count })
  }
  const importShown = async () => {
    const value = state().preview
    if (!value) return
    // The button sits under the exact content, beside the sentence that says what it does: pressing it approves it.
    list.setState("approved", value.sha256)
    await list.importProposals()
    setBrain("open", undefined)
    answer?.focus()
  }
  let answer: HTMLParagraphElement | undefined
  const heading = (index: number) => {
    if (index > 0 || brain.count === undefined) return language.t("vxs.settings.github.brain.result")
    if (brain.count === 1) return language.t("vxs.settings.github.brain.one")
    return language.t("vxs.settings.github.brain.many", { count: brain.count })
  }
  const found = () => (state().result ? [] : (state().artifacts ?? []))

  return (
    <>
      <Show when={shown()}>
        <SettingsSection title="vxs.settings.github.bindings" description={<Warning />} body="plain">
          <Show when={state().loading}>
            <p data-part="line" role="status">
              {language.t("vxs.settings.github.loading")}
            </p>
          </Show>
          <For each={state().bindings}>
            {(binding) => <Binding binding={binding} status={props.status} list={list} />}
          </For>
          <Show when={!state().loading && !state().bindings.length}>
            <p data-part="none">{language.t("vxs.settings.github.bindings.none")}</p>
          </Show>
        </SettingsSection>

        <SettingsSection title="vxs.settings.github.runs" body="plain">
          <Show when={state().runs.length}>
            <ul data-part="runs">
              <For each={state().runs}>
                {(run) => (
                  <Run
                    run={run}
                    disabled={state().busy}
                    onProposals={
                      props.status.listed.brain && run.endedAt && run.repositoryId === props.status.repositoryId
                        ? () => void look([run], false)
                        : undefined
                    }
                  />
                )}
              </For>
            </ul>
          </Show>
          <Show when={!state().loading && !state().runs.length}>
            <p data-part="none">{language.t("vxs.settings.github.runs.none")}</p>
          </Show>
          <Show when={state().error}>
            <p data-part="error" role="alert">
              {state().error}
            </p>
            <VxsButton
              kind="ghost"
              size={24}
              disabled={state().busy || state().loading}
              onClick={() => list.setState("revision", (value) => value + 1)}
            >
              {language.t("vxs.settings.github.refresh")}
            </VxsButton>
          </Show>
        </SettingsSection>
      </Show>

      <Show when={schedules().length}>
        <SettingsSection
          title="vxs.settings.github.schedules"
          description={language.t("vxs.settings.github.schedules.text")}
        >
          <For each={schedules()}>
            {(schedule) => (
              <SettingsRow title={schedule.id} description={schedule.prompt}>
                <span data-part="cron">
                  <code>{schedule.cron}</code> {language.t("vxs.settings.github.schedules.utc")}
                </span>
              </SettingsRow>
            )}
          </For>
        </SettingsSection>
      </Show>

      <Show when={shown() && (found().length || state().result || brain.none)}>
        <SettingsSection title="vxs.settings.github.brain">
          <For each={found()}>
            {(artifact, index) => (
              <>
                <SettingsRow title={heading(index())} description={language.t("vxs.settings.github.brain.consent")}>
                  <VxsButton
                    size={24}
                    aria-expanded={brain.open === artifact.artifactId}
                    disabled={state().busy}
                    onClick={() => void show(artifact.artifactId)}
                  >
                    {language.t(
                      brain.open === artifact.artifactId
                        ? "vxs.settings.github.brain.hide"
                        : "vxs.settings.github.brain.preview",
                    )}
                  </VxsButton>
                </SettingsRow>
                <Show when={brain.open === artifact.artifactId && state().preview}>
                  {(value) => (
                    <div data-part="proposals">
                      <Show when={proposals(value().text)}>
                        {(rows) => (
                          <ul aria-label={language.t("vxs.settings.github.brain.list")}>
                            <For each={rows()}>
                              {(row) => (
                                <li>
                                  <span>{language.t(row.kind)}</span>
                                  <code>{row.text}</code>
                                </li>
                              )}
                            </For>
                          </ul>
                        )}
                      </Show>
                      {/* The rows are a summary. Importing approves the whole file, so the whole file is here. */}
                      <pre
                        tabIndex={0}
                        title={value().sha256}
                        aria-label={language.t("vxs.settings.github.brain.exact")}
                      >
                        {value().text}
                      </pre>
                      <Show when={value().publicRepository && !value().currentPublicRepository}>
                        <p data-part="line">{language.t("vxs.settings.github.brain.public")}</p>
                      </Show>
                      <div data-part="end">
                        <VxsButton kind="primary" size={24} disabled={state().busy} onClick={() => void importShown()}>
                          {language.t("vxs.settings.github.brain.import")}
                        </VxsButton>
                      </div>
                    </div>
                  )}
                </Show>
              </>
            )}
          </For>
          <Show when={brain.none && !found().length}>
            <p data-part="line" role="status">
              {language.t("vxs.settings.github.brain.none")}
            </p>
          </Show>
          <Show when={state().result}>
            <p ref={answer} tabIndex={-1} data-part="line" role="status">
              {state().result}
            </p>
          </Show>
        </SettingsSection>
      </Show>
    </>
  )
}

function Binding(props: { binding: AgentBinding; status: AgentsStatus; list: ReturnType<typeof useAgentsBindings> }) {
  const language = useLanguage()
  const left = () => props.binding.suspended === "binder-left"
  const confirming = () =>
    props.list.state.confirm?.repositoryId === props.binding.repositoryId &&
    props.list.state.confirm?.authorityId === props.binding.authorityId
  const meta = () =>
    [
      !left() && props.binding.binder
        ? language.t("vxs.settings.github.binding.by", { login: props.binding.binder.login })
        : undefined,
      language.t("vxs.settings.github.binding.with", {
        mode: language.t(
          props.status.listed.noSecret ? "vxs.settings.github.mode.codium.no-key" : "vxs.settings.github.mode.codium",
        ),
      }),
      language.t("vxs.settings.github.binding.last", {
        when: props.binding.lastUsedAt
          ? day(props.binding.lastUsedAt, language.intl())
          : language.t("vxs.settings.github.binding.never"),
      }),
      language.t(
        props.binding.codium === "ready" && !props.binding.suspended
          ? "vxs.settings.github.binding.ready"
          : "vxs.settings.github.binding.not-ready",
      ),
    ]
      .filter(Boolean)
      .join(" · ")
  return (
    <article data-part="binding">
      <div data-part="main">
        <span data-part="glyph" aria-hidden="true">
          <VxsIcon name="pull" size={16} />
        </span>
        <div data-part="text">
          <div data-part="name">
            <span>
              {left()
                ? language.t("vxs.settings.github.binding.changed")
                : (props.binding.repository ?? language.t("vxs.settings.github.binding.name"))}
            </span>
            <Show when={!left() && props.binding.repository}>
              <span data-part="badge">{language.t("vxs.settings.github.binding.name")}</span>
            </Show>
          </div>
          <div data-part="meta">{meta()}</div>
        </div>
        <Show when={!confirming()}>
          <VxsButton
            kind="ghost"
            size={24}
            disabled={props.list.state.busy || !props.binding.authorityId}
            onClick={() => {
              if (!props.binding.authorityId) return
              props.list.setState("confirm", {
                repositoryId: props.binding.repositoryId,
                authorityId: props.binding.authorityId,
                operationId: crypto.randomUUID(),
              })
            }}
          >
            {language.t("vxs.settings.github.unbind")}
          </VxsButton>
        </Show>
      </div>
      <Show when={confirming()}>
        <div data-part="confirm" role="alert">
          <span>{language.t("vxs.settings.github.unbind.ask")}</span>
          <VxsButton
            ref={(element: HTMLButtonElement) => queueMicrotask(() => element.focus())}
            kind="ghost"
            size={24}
            disabled={props.list.state.busy}
            onClick={() => props.list.setState("confirm", undefined)}
          >
            {language.t("vxs.settings.github.unbind.keep")}
          </VxsButton>
          <VxsButton
            kind="danger"
            size={24}
            disabled={props.list.state.busy || !props.binding.authorityId}
            onClick={() => void props.list.unbind(props.binding)}
          >
            {language.t("vxs.settings.github.unbind.confirm")}
          </VxsButton>
        </div>
      </Show>
      <Show when={!props.binding.authorityId}>
        <p data-part="confirm">{language.t("vxs.settings.github.binding.refresh")}</p>
      </Show>
    </article>
  )
}

function Run(props: { run: AgentRun; disabled: boolean; onProposals?: () => void }) {
  const language = useLanguage()
  const title = () => props.run.title ?? language.t(`vxs.settings.github.runs.${props.run.purpose}` as VxsKey)
  const meta = () =>
    [
      props.run.repository ?? language.t("vxs.settings.github.runs.repository"),
      day(props.run.startedAt, language.intl()),
      props.run.endedAt
        ? language.t("vxs.settings.github.runs.minutes", {
            count: Math.max(0, Math.round((props.run.endedAt - props.run.startedAt) / 60000)),
          })
        : language.t("vxs.settings.github.runs.progress"),
      props.run.outcome
        ? language.t(`vxs.settings.github.outcome.${props.run.outcome}` as VxsKey) || props.run.outcome
        : props.run.endedAt
          ? language.t("vxs.settings.github.runs.pending")
          : undefined,
    ]
      .filter(Boolean)
      .join(" · ")
  const tone = () => {
    if (!props.run.endedAt) return "running"
    if (props.run.outcome === "failed" || props.run.outcome === "refused") return "failed"
    return "done"
  }
  return (
    <li>
      <span data-part="mark" data-tone={tone()} aria-hidden="true">
        <svg width="12" height="12" viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="1.5">
          <circle cx="6" cy="6" r="4.75" />
          <Show when={tone() === "done"}>
            <path d="M3.9 6.1l1.4 1.4 2.8-2.9" stroke-linecap="round" stroke-linejoin="round" />
          </Show>
          <Show when={tone() === "failed"}>
            <path d="M4.4 4.4l3.2 3.2M7.6 4.4L4.4 7.6" stroke-linecap="round" />
          </Show>
        </svg>
      </span>
      <div data-part="text">
        <div data-part="name">{title()}</div>
        <div data-part="meta">{meta()}</div>
      </div>
      <Show when={props.onProposals}>
        {/* Older runs than the page looks through keep their own way in. It shows on hover and keyboard focus. */}
        <span data-part="more">
          <VxsButton
            kind="ghost"
            size={24}
            disabled={props.disabled}
            aria-label={language.t("vxs.settings.github.runs.proposals.named", { title: title() })}
            onClick={() => props.onProposals?.()}
          >
            {language.t("vxs.settings.github.runs.proposals")}
          </VxsButton>
        </span>
      </Show>
      <Show when={props.run.runUrl}>
        <a
          data-part="link"
          href={props.run.runUrl}
          target="_blank"
          rel="noopener noreferrer"
          aria-label={language.t("vxs.settings.github.runs.open.named", { title: title() })}
        >
          {language.t("vxs.settings.github.runs.open")}
        </a>
      </Show>
    </li>
  )
}

/**
 * The task of a run that has not started, by folder, repository and account: one Escape or a press beside the dialog
 * closes it, and opened again the words are there. They live as long as the window.
 */
const drafts = new Map<string, string>()

function RunDialog(props: { cwd: string; status: AgentsStatus; onClose: () => void }) {
  const language = useLanguage()
  const id = createUniqueId()
  const run = useAgentsRun(props)
  const state = () => run.state
  const draft = [props.cwd, props.status.repositoryId, props.status.authorityId].join("\n")
  run.setState("prompt", drafts.get(draft) ?? "")
  createEffect(() => state().dispatched && drafts.delete(draft))
  return (
    <VxsDialog
      open
      width={520}
      class="vxs-github-run"
      onOpenChange={(open: boolean) => {
        if (!open) run.close()
      }}
    >
      <VxsDialogHeader
        title={language.t("vxs.settings.github.run")}
        closeLabel={language.t("vxs.settings.github.dialog.close")}
        closeTitle={language.t("vxs.settings.github.dialog.close.title")}
        description={
          <>
            <strong>{props.status.repo}</strong> ·{" "}
            {language.t(
              props.status.options?.mode === "codium"
                ? "vxs.settings.github.dialog.codium"
                : "vxs.settings.github.mode.own-key",
            )}{" "}
            · {language.t("vxs.settings.github.dialog.runs")}{" "}
            <a
              href="https://docs.github.com/en/billing/managing-billing-for-your-products/managing-billing-for-github-actions/about-billing-for-github-actions"
              target="_blank"
              rel="noopener noreferrer"
            >
              {ACTIONS_COPY}
            </a>
            . {runMinutes(props.status)?.replace("'", "’")}
          </>
        }
      />
      <VxsDialogBody>
        <Show when={props.status.publicRepository}>
          <div data-part="public" role="note">
            <span data-part="diamond" aria-hidden="true" />
            {language.t("vxs.settings.github.dialog.public")}
          </div>
        </Show>
        <Show when={!run.ready()}>
          <p data-part="error" role="alert">
            {language.t("vxs.settings.github.dialog.not-ready")}
          </p>
        </Show>
        <form id={`${id}-form`} onSubmit={(event) => void run.run(event)}>
          <Show when={!state().dispatched}>
            <label data-part="task" for={`${id}-task`}>
              {language.t("vxs.settings.github.dialog.task")}
            </label>
            <textarea
              id={`${id}-task`}
              data-part="field"
              rows={3}
              // The dialog focuses its first link a tick after it opens, so the task takes the focus the tick after.
              ref={(element) => setTimeout(() => setTimeout(() => element.focus()))}
              required
              maxlength={12000}
              value={state().prompt}
              disabled={state().busy}
              onInput={(event) => {
                run.setState("prompt", event.currentTarget.value)
                drafts.set(draft, event.currentTarget.value)
              }}
            />
            <Show when={run.brainAvailable()}>
              <Check
                checked={state().includeBrain}
                disabled={state().busy}
                onChange={run.includeBrain}
                label={language.t("vxs.settings.github.dialog.brain")}
                description={state().includeBrain ? language.t("vxs.settings.github.dialog.brain.text") : undefined}
              />
              <Show when={state().includeBrain && !state().preview}>
                <VxsButton
                  size={24}
                  class="vxs-github-indent"
                  disabled={state().busy || !run.ready()}
                  onClick={() => void run.preview()}
                >
                  {language.t("vxs.settings.github.dialog.brain.preview")}
                </VxsButton>
              </Show>
              <Show when={state().includeBrain && state().preview}>
                {(value) => (
                  <div data-part="brain">
                    <div data-part="counts">
                      {language.t("vxs.settings.github.dialog.brain.counts", {
                        entries: value().entries,
                        skills: value().skills,
                        bytes: value().bytes.toLocaleString(language.intl()),
                      })}
                    </div>
                    <pre
                      tabIndex={0}
                      title={value().sha256}
                      aria-label={language.t("vxs.settings.github.dialog.brain.label")}
                    >
                      {value().text}
                    </pre>
                    <Show when={value().publicRepository}>
                      <p>{language.t("vxs.settings.github.dialog.brain.public")}</p>
                    </Show>
                    <Check
                      checked={run.approved()}
                      disabled={state().busy}
                      onChange={(checked) => run.setState("approved", checked ? value().sha256 : undefined)}
                      label={language.t("vxs.settings.github.dialog.brain.approve")}
                    />
                    <Show when={run.approved()}>
                      <p>{language.t("vxs.settings.github.dialog.brain.stored")}</p>
                    </Show>
                  </div>
                )}
              </Show>
            </Show>
          </Show>
          <Show when={state().error}>
            <p data-part="error" role="alert">
              {state().error}
            </p>
          </Show>
          <Show when={state().dispatched}>
            <p data-part="sent" role="status">
              <OrbitGlyph />
              {language.t("vxs.settings.github.dialog.sent")}
            </p>
            <Show when={state().runUrl}>
              <a data-part="link" data-sent="" href={state().runUrl} target="_blank" rel="noopener noreferrer">
                {language.t("vxs.settings.github.dialog.open")}
              </a>
            </Show>
          </Show>
        </form>
      </VxsDialogBody>
      <VxsDialogFooter>
        <Show
          when={!state().dispatched}
          fallback={
            <VxsButton kind="primary" onClick={run.close}>
              {language.t("vxs.settings.github.dialog.done")}
            </VxsButton>
          }
        >
          <VxsButton kind="ghost" disabled={state().starting} onClick={run.close}>
            {language.t("vxs.settings.github.dialog.shut")}
          </VxsButton>
          <VxsButton
            kind="primary"
            type="submit"
            form={`${id}-form`}
            disabled={
              !run.ready() || !state().prompt.trim() || state().busy || (state().includeBrain && !run.approved())
            }
          >
            {language.t(state().starting ? "vxs.settings.github.dialog.starting" : "vxs.settings.github.dialog.start")}
          </VxsButton>
        </Show>
      </VxsDialogFooter>
    </VxsDialog>
  )
}
