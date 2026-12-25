// Set up Vector Local (Settings-More dialog=local-setup): the six steps of features/local/use-local-setup.ts, the same
// ones today's wizard walks. Nothing is added, checked or turned on before its button is pressed.
import { LocalPolicy } from "@vectordevai/core/local-mode/policy"
import type { LocalRecommendation, LocalServer, LocalStatus } from "@vectordevai/sdk/v2/client"
import { VxsButton } from "@vectordevai/ui/signature/recipes/button"
import { VxsDialog, VxsDialogBody, VxsDialogFooter, VxsDialogHeader } from "@vectordevai/ui/signature/recipes/dialog"
import { VxsTextField } from "@vectordevai/ui/signature/recipes/text-field"
import { createEffect, createSignal, createUniqueId, For, Index, Match, on, onMount, Show, Switch } from "solid-js"
import { webNoteLocked } from "@/components/settings-v2/local-model"
import type { Loosening } from "@/features/local/allow-dialog"
import {
  ADMIN,
  CHECK_RESULT,
  DEFINITION,
  LOCKED,
  NOT_ENCRYPTED,
  ROLES,
  SIZE_HINT,
  SUBTITLE,
  WEB_ACCESS,
  enginePlace,
  finite,
  modelFacts,
  serverLabels,
} from "@/features/local/local-model"
import type { LocalStatusReader } from "@/features/local/use-local"
import { STEPS, useLocalSetup } from "@/features/local/use-local-setup"
import { useFrameContext } from "../../frame/frame-context"
import { SettingsSelect } from "../parts"
import { curly } from "../curly"
import { keepFocus } from "./keep-focus"

/** "This computer", or the host a server answers at ("gpu-box"). */
export function useServerWords() {
  const ctx = useFrameContext()
  const models = (list: readonly { id: string }[]) =>
    list.length === 1
      ? ctx.t("vxs.settings.local.servers.model")
      : ctx.t("vxs.settings.local.servers.models", { count: list.length })
  const place = (cls: LocalServer["class"]) =>
    ctx.t(
      cls === "this-computer"
        ? "vxs.settings.local.servers.computer"
        : cls === "your-network"
          ? "vxs.settings.local.servers.network"
          : "vxs.settings.local.servers.internet",
    )
  const name = (origin: string, cls: LocalServer["class"]) =>
    cls === "this-computer" ? place(cls) : URL.canParse(origin) ? new URL(origin).hostname : origin
  return { models, place, name }
}

/** An embedding model answers with vectors, so no role can use it. The same rule as Default models. */
const embeds = (model: { id: string; tools?: boolean }) => model.tools !== true && /embed/i.test(model.id)

/** Whether a typed address would send prompts in plain text over the network, which Vector says before it is added. */
export function plainText(address: string) {
  if (!URL.canParse(address)) return false
  const url = new URL(address)
  return url.protocol === "http:" && !/^(localhost|127\.\d+\.\d+\.\d+|\[::1\])$/.test(url.hostname)
}

export function LocalSetup(props: {
  reader: LocalStatusReader
  confirm: (input: Loosening) => Promise<boolean>
  onDone: (status?: LocalStatus) => void
  onClose: () => void
  /** No Settings page underneath: it says itself what is asked, and what Vector Local covers. */
  alone?: boolean
}) {
  const ctx = useFrameContext()
  const words = useServerWords()
  const id = createUniqueId()
  const [again, setAgain] = createSignal(false)
  const [checked, setChecked] = createSignal(false)
  const setup = useLocalSetup({
    reader: props.reader,
    confirm: props.confirm,
    keepRoles: true,
    // Turning it on finishes the setup: the page underneath shows it on, and anything that still waits.
    onDone: (status) => {
      props.onDone(status)
      if (status) props.onClose()
    },
    onClose: () => props.onClose(),
  })
  const state = setup.state
  // What is on the list, not what this setup added: a server unticked after Back stays on it.
  const names = () =>
    (setup.status()?.policy.endpoints ?? []).map((endpoint) =>
      LocalPolicy.matchesMany(endpoint.origin)
        ? endpoint.origin
        : words.name(
            endpoint.origin,
            URL.canParse(endpoint.origin) ? LocalPolicy.hostClass(new URL(endpoint.origin).hostname) : "internet",
          ),
    )
  const serverOf = (model: string) =>
    state.added.find((item) => item.models.some((entry) => `${item.provider}/${entry}` === model))?.server
  const modelName = (key: string) => key.slice(key.indexOf("/") + 1)
  const main = () => {
    const key = state.roles.agent
    if (!key) return ctx.t("vxs.settings.local.roles.same")
    const server = serverOf(key)
    if (!server) return modelName(key)
    return server.class === "this-computer"
      ? ctx.t("vxs.settings.local.setup.on-computer", { model: modelName(key) })
      : ctx.t("vxs.settings.local.setup.on-server", {
          model: modelName(key),
          server: words.name(server.origin, server.class),
        })
  }
  // Back from Models, with the same servers chosen: they are on the list already.
  const settled = () => {
    const added = state.added.map((item) => item.server.origin)
    return (
      added.length > 0 && added.length === state.chosen.length && added.every((item) => state.chosen.includes(item))
    )
  }
  const next = (event: MouseEvent) => {
    if (setup.step() > 0 || settled()) return setup.next(event)
    setChecked(false)
    void setup.add()
  }
  const last = () => setup.step() === STEPS.length - 1
  // A step's own button is off while it works, and another step may have it off or not at all.
  const [panel, setPanel] = createSignal<HTMLElement>()
  createEffect(() => {
    const element = panel()
    if (element) keepFocus(element)
  })
  createEffect(
    on(
      setup.step,
      () =>
        requestAnimationFrame(() => {
          const active = document.activeElement
          if (!active || active === document.body || active.matches(":disabled"))
            panel()?.focus({ preventScroll: true })
        }),
      { defer: true },
    ),
  )
  const title = ctx.t("vxs.settings.local.setup")

  return (
    <VxsDialog
      open
      width={600}
      class="vxs-local-dialog vxs-local-setup"
      onOpenChange={(open: boolean) => {
        if (!open) props.onClose()
      }}
    >
      <VxsDialogHeader
        title={title}
        description={curly(SUBTITLE)}
        closeLabel={ctx.t("vxs.settings.local.close", { title })}
        closeTitle={ctx.t("vxs.settings.local.close.title")}
      />
      <ol
        ref={(element) => onMount(() => setPanel(element.closest<HTMLElement>('[role="dialog"]') ?? undefined))}
        data-part="steps"
        aria-label={ctx.t("vxs.settings.local.setup.steps")}
      >
        <Index each={STEPS}>
          {(name, index) => (
            <li
              aria-current={setup.step() === index ? "step" : undefined}
              data-done={setup.step() > index ? "" : undefined}
            >
              <span aria-hidden="true">{index + 1}</span>
              {name()}
            </li>
          )}
        </Index>
      </ol>
      <VxsDialogBody>
        <Switch>
          <Match when={setup.step() === 0}>
            <div data-part="heading">
              <h3>{ctx.t("vxs.settings.local.setup.hosted")}</h3>
              <VxsButton
                kind="ghost"
                size={24}
                disabled={state.finding}
                onClick={() => {
                  setAgain(true)
                  void setup.find()
                }}
              >
                {ctx.t("vxs.settings.local.setup.again")}
              </VxsButton>
            </div>
            <Show when={state.finding && state.found.length === 0}>
              <p data-part="muted" role="status">
                {ctx.t("vxs.settings.local.setup.looking", { place: enginePlace(props.reader.remote()) })}
              </p>
            </Show>
            <Show when={state.found.length > 0}>
              <div data-part="card" data-list="found">
                <For each={state.found}>
                  {(server) => (
                    <label>
                      <input
                        type="checkbox"
                        aria-label={ctx.t("vxs.settings.local.setup.use", {
                          server: words.name(server.origin, server.class),
                        })}
                        checked={state.chosen.includes(server.origin)}
                        onChange={(event) =>
                          setup.setState(
                            "chosen",
                            event.currentTarget.checked
                              ? [...state.chosen, server.origin]
                              : state.chosen.filter((origin) => origin !== server.origin),
                          )
                        }
                      />
                      <span data-part="dot" aria-hidden="true" />
                      <span data-part="text">
                        <span data-part="name">{words.name(server.origin, server.class)}</span>
                        <span data-part="url">{server.origin}</span>
                        <For each={serverLabels(server).slice(1)}>
                          {(label) => <span data-part="warning">{curly(label)}</span>}
                        </For>
                      </span>
                      <span data-part="aside">
                        {words.place(server.class)} · {words.models(server.models)}
                      </span>
                    </label>
                  )}
                </For>
              </div>
            </Show>
            <Show when={!state.finding && state.found.length === 0}>
              <NoServer recommendation={state.recommendation} place={enginePlace(props.reader.remote())} />
            </Show>
            <Show when={state.chosen.length > 0 && !settled()}>
              <p data-part="quiet">
                {state.chosen.length === 1
                  ? ctx.t("vxs.settings.local.setup.adds.one")
                  : ctx.t("vxs.settings.local.setup.adds", { count: state.chosen.length })}
              </p>
            </Show>
            {/* The board draws a computer whose servers were found. Another address can be read after looking again. */}
            <Show when={props.alone || (!state.finding && (again() || state.found.length === 0))}>
              <p data-part="muted">
                {ctx.t("vxs.settings.local.setup.asks", {
                  computer: props.reader.remote() ?? ctx.t("vxs.settings.local.setup.computer"),
                })}
              </p>
              <form
                data-part="address"
                onSubmit={(event) => {
                  event.preventDefault()
                  void setup.read()
                }}
              >
                <VxsTextField
                  class="vxs-local-address"
                  aria-label={ctx.t("vxs.settings.local.servers.address")}
                  placeholder="http://gpu-box:8000"
                  autocomplete="off"
                  spellcheck={false}
                  value={state.typed}
                  onInput={(event) => setup.setState("typed", event.currentTarget.value)}
                />
                <VxsButton type="submit" disabled={state.reading || !state.typed.trim()}>
                  {ctx.t(state.reading ? "vxs.settings.local.setup.reading" : "vxs.settings.local.setup.read")}
                </VxsButton>
              </form>
              <Show when={plainText(state.typed)}>
                <p data-part="warning">{NOT_ENCRYPTED}</p>
              </Show>
            </Show>
          </Match>
          <Match when={setup.step() === 1}>
            <div role="table" aria-label={ctx.t("vxs.settings.local.setup.models")} data-part="card" data-list="models">
              <div role="row" data-part="columns">
                <span role="columnheader">{ctx.t("vxs.settings.local.setup.model")}</span>
                <span role="columnheader">{ctx.t("vxs.settings.local.setup.context")}</span>
                <span role="columnheader">{ctx.t("vxs.settings.local.setup.tools")}</span>
                <span role="columnheader">{ctx.t("vxs.settings.local.setup.images")}</span>
              </div>
              <For
                each={state.added
                  .flatMap((item) => item.server.models)
                  .toSorted((a, b) => Number(embeds(a)) - Number(embeds(b)))}
              >
                {(model) => {
                  const facts = modelFacts(model)
                  const context = finite(model.context)
                  return (
                    <div role="row">
                      <span role="cell" data-part="name">
                        {model.id}
                        <Show when={facts.cloud ?? facts.loaded}>{(note) => <small>{note()}</small>}</Show>
                      </span>
                      <span role="cell" title={facts.context}>
                        {context ? `${Math.round(context / 1024)}k` : "—"}
                      </span>
                      <span role="cell">
                        {embeds(model) ? ctx.t("vxs.settings.local.setup.embeddings") : facts.tools}
                      </span>
                      <span role="cell">
                        {ctx.t(model.vision ? "vxs.settings.local.setup.yes" : "vxs.settings.local.setup.no")}
                      </span>
                    </div>
                  )
                }}
              </For>
            </div>
          </Match>
          <Match when={setup.step() === 2}>
            <div data-part="roles">
              <For each={ROLES}>
                {(role) => (
                  <div data-part="role">
                    <div data-part="text">
                      <div data-part="name" id={`${id}-${role.id}`}>
                        {role.label}
                      </div>
                      <div data-part="description">{curly(role.description)}</div>
                      <Show when={setup.roleKept(role.id)}>
                        <div data-part="description">{LOCKED}</div>
                      </Show>
                    </div>
                    <SettingsSelect
                      aria-labelledby={`${id}-${role.id}`}
                      aria-describedby={undefined}
                      menuWidth={240}
                      value={state.roles[role.id] ?? ""}
                      disabled={setup.roleKept(role.id)}
                      options={[
                        {
                          value: "",
                          label: ctx.t(
                            role.id === "small" ? "vxs.settings.local.roles.picked" : "vxs.settings.local.roles.same",
                          ),
                        },
                        ...setup.models().map((model) => {
                          const server = serverOf(model.key)
                          return {
                            value: model.key,
                            label: modelName(model.key),
                            note: server && words.name(server.origin, server.class),
                          }
                        }),
                      ]}
                      onChange={(value) => {
                        setChecked(false)
                        setup.setRole(role.id, value)
                      }}
                    />
                  </div>
                )}
              </For>
              <p data-part="quiet">{ctx.t("vxs.settings.local.setup.later")}</p>
            </div>
          </Match>
          <Match when={setup.step() === 3}>
            <p data-part="lead">{ctx.t("vxs.settings.local.setup.check.text")}</p>
            <Show
              when={state.checks.length > 0}
              fallback={<p data-part="quiet">{ctx.t("vxs.settings.local.more.check.empty")}</p>}
            >
              <VxsButton
                class="vxs-local-check"
                disabled={state.checks.some((item) => item.running)}
                onClick={() => {
                  setChecked(true)
                  void setup.checkAll()
                }}
              >
                {ctx.t("vxs.settings.local.setup.check")}
              </VxsButton>
              <Show when={checked()}>
                <div
                  role="list"
                  data-part="card"
                  data-list="checks"
                  aria-label={ctx.t("vxs.settings.local.check.results")}
                >
                  <For each={state.checks}>
                    {(item, index) => (
                      <div role="listitem">
                        <span data-part="name">
                          {ROLES.find((role) => role.check === item.role)?.label}
                          <Show when={item.result?.message ?? item.error}>
                            {(message) => <small>{curly(message())}</small>}
                          </Show>
                        </span>
                        <span data-part="aside">{modelName(item.model)}</span>
                        <Show when={item.result?.result === "ask"}>
                          <VxsButton size={24} onClick={() => void setup.check(index(), true)}>
                            {ctx.t("vxs.settings.local.anyway")}
                          </VxsButton>
                        </Show>
                        <CheckMark result={item.result?.result} running={item.running} failed={!!item.error} />
                      </div>
                    )}
                  </For>
                </div>
              </Show>
            </Show>
          </Match>
          <Match when={setup.step() === 4}>
            <div role="radiogroup" aria-label={ctx.t("vxs.settings.local.web")} data-part="web">
              <For each={setup.webOptions()}>
                {(option) => (
                  <label data-disabled={option.disabled ? "" : undefined}>
                    <input
                      type="radio"
                      name={`${id}-web`}
                      value={option.id}
                      checked={state.web === option.id}
                      disabled={option.disabled}
                      onChange={() => setup.setState("web", option.id)}
                    />
                    <span data-part="ring" aria-hidden="true" />
                    <span data-part="text">
                      <span data-part="name">{option.label}</span>
                      <span data-part="description">{option.description}</span>
                    </span>
                  </label>
                )}
              </For>
            </div>
            <Show when={setup.status()}>
              {(status) => <Show when={webNoteLocked(status())}>{(note) => <p data-part="quiet">{note()}</p>}</Show>}
            </Show>
          </Match>
          <Match when={last()}>
            <dl>
              <dt>{ctx.t("vxs.settings.local.servers")}</dt>
              <dd>{names().join(", ")}</dd>
              <dt>{ROLES[0].label}</dt>
              <dd>{main()}</dd>
              <dt>{ctx.t("vxs.settings.local.web")}</dt>
              <dd>{WEB_ACCESS.find((item) => item.id === state.web)?.label}</dd>
            </dl>
            <Show when={props.alone}>
              <p data-part="quiet">{curly(DEFINITION)}</p>
            </Show>
            <p data-part="quiet">{ADMIN}</p>
            <Show when={setup.locked()}>
              <p data-part="quiet">{LOCKED}</p>
            </Show>
          </Match>
        </Switch>
        {/* A size is asked where the roles are chosen, and again where Vector Local is turned on. */}
        <Show when={setup.step() === 2 || last()}>
          <For each={setup.unsized()}>
            {(key) => (
              <div data-part="size" data-model={key}>
                <span data-part="name">{ctx.t("vxs.settings.local.setup.size", { model: modelName(key) })}</span>
                <VxsTextField
                  aria-label={ctx.t("vxs.settings.local.setup.size", { model: modelName(key) })}
                  inputmode="numeric"
                  placeholder="32768"
                  autocomplete="off"
                  value={state.sizes[key] ?? ""}
                  onInput={(event) => setup.setSize(key, event.currentTarget.value)}
                />
                <span data-part="quiet">{curly(SIZE_HINT)}</span>
              </div>
            )}
          </For>
          <Show when={setup.blocked()}>{(problem) => <p data-part="warning">{curly(problem())}</p>}</Show>
          <Show when={state.measureError}>
            <VxsButton kind="ghost" onClick={() => void setup.measure()}>
              {ctx.t("vxs.settings.local.setup.retry")}
            </VxsButton>
          </Show>
        </Show>
        <Show when={setup.step() > 0 && setup.toolless()}>
          {(warning) => <p data-part="warning">{curly(warning())}</p>}
        </Show>
        <Show when={state.error}>
          <p data-part="error" role="alert">
            {curly(state.error)}
          </p>
        </Show>
        <Show when={state.notice}>
          <p data-part="muted" role="status">
            {curly(state.notice)}
          </p>
        </Show>
      </VxsDialogBody>
      <VxsDialogFooter>
        <VxsButton
          kind="ghost"
          class="vxs-local-back"
          disabled={setup.step() === 0 || state.finishing}
          onClick={setup.back}
        >
          {ctx.t("vxs.settings.local.setup.back")}
        </VxsButton>
        <Show
          when={last()}
          fallback={
            <VxsButton
              kind="primary"
              disabled={state.saving || (setup.step() === 0 && (state.adding || state.chosen.length === 0))}
              onClick={next}
            >
              {ctx.t(state.adding ? "vxs.settings.local.setup.adding" : "vxs.settings.local.setup.next")}
            </VxsButton>
          }
        >
          <VxsButton kind="ghost" disabled={state.finishing} onClick={() => void setup.finish(false)}>
            {ctx.t("vxs.settings.local.setup.finish")}
          </VxsButton>
          <VxsButton
            kind="primary"
            disabled={
              state.finishing || !!setup.blocked() || (setup.locked() && setup.status()?.policy.enabled === true)
            }
            onClick={() => void setup.finish(true)}
          >
            {ctx.t("vxs.settings.local.setup.enable")}
          </VxsButton>
        </Show>
      </VxsDialogFooter>
    </VxsDialog>
  )
}

/** What a model's check found: Pass, or today's words for what is wrong. */
export function CheckMark(props: { result?: keyof typeof CHECK_RESULT; running?: boolean; failed?: boolean }) {
  const ctx = useFrameContext()
  const tone = () => {
    if (props.running || (!props.result && !props.failed)) return "none"
    if (props.result === "works") return "ready"
    return props.result === "ask" ? "needs" : "failed"
  }
  const text = () => {
    if (props.running) return ctx.t("vxs.settings.local.checking")
    if (props.result === "works") return ctx.t("vxs.settings.local.pass")
    if (props.result) return curly(CHECK_RESULT[props.result])
    return props.failed ? CHECK_RESULT.failed : ctx.t("vxs.settings.local.setup.unchecked")
  }
  return (
    <span data-part="mark" data-tone={tone()} title={props.result && curly(CHECK_RESULT[props.result])}>
      <span data-part="dot" aria-hidden="true" />
      {text()}
    </span>
  )
}

function NoServer(props: { recommendation?: LocalRecommendation; place: string }) {
  const ctx = useFrameContext()
  return (
    <div data-part="no-server">
      <p>{ctx.t("vxs.settings.local.setup.none", { place: props.place })}</p>
      <Show when={props.recommendation}>
        {(recommendation) => (
          <>
            <p data-part="muted">{curly(recommendation().hardware.summary)}</p>
            <p data-part="muted">{curly(recommendation().summary)}</p>
            <Show
              when={recommendation().roles.agent}
              fallback={<p data-part="muted">{ctx.t("vxs.settings.local.setup.none.small")}</p>}
            >
              {(model) => (
                <ol>
                  <li>{ctx.t("vxs.settings.local.setup.none.install", { servers: model().serve.join(", ") })}</li>
                  <li>
                    {ctx.t("vxs.settings.local.setup.none.download", {
                      model: model().name,
                      quantization: model().quantization,
                      size: model().memory_gb,
                      licence: model().licence,
                    })}
                    <Show when={model().ollama}>{(tag) => <code>ollama pull {tag()}</code>}</Show>
                  </li>
                  <li>{ctx.t("vxs.settings.local.setup.none.start")}</li>
                </ol>
              )}
            </Show>
            <Show when={recommendation().roles.agent}>
              <p data-part="quiet">{curly(recommendation().label)}</p>
            </Show>
          </>
        )}
      </Show>
    </div>
  )
}
