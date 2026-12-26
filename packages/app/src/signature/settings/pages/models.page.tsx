// Settings > Default models (U38A): the Settings-Models board. Which models the picker shows is today's Models page
// (context/models.tsx, listed and searched as the picker does it, utils/provider-brand.ts). The model for each job is
// today's Settings > Vector Local > Roles (features/local/local-model.ts): the same config keys, the same check. Codium
// is only ever a share of the month here, never tokens or a price.
import { freeModelTrainingLabel } from "@vectordevai/core/free-model-choice"
import { ModelPlanStatus } from "@vectordevai/core/model-plan-status"
import { LocalPolicy } from "@vectordevai/core/local-mode/policy"
import { getFilename } from "@vectordevai/core/util/path"
import { CodiumPlan } from "@vectordevai/schema/codium-plan"
import type { Config, LocalModelCheck } from "@vectordevai/sdk/v2/client"
import { VxsIcon } from "@vectordevai/ui/signature/icon"
import { VxsButton } from "@vectordevai/ui/signature/recipes/button"
import { VxsCard } from "@vectordevai/ui/signature/recipes/card"
import { VxsPopover, VxsPopoverContent, VxsPopoverTrigger } from "@vectordevai/ui/signature/recipes/popover"
import { createMemo, createResource, createSignal, createUniqueId, For, Show, type JSX } from "solid-js"
import { createStore } from "solid-js/store"
import { Option, Schema } from "effect"
import { codiumSummary } from "@/components/settings-v2/account-model"
import { readVectorScope } from "@/components/settings-v2/vectorscope-model"
import { useLanguage } from "@/context/language"
import { useModels } from "@/context/models"
import { useServerSync } from "@/context/server-sync"
import {
  CHECK_RESULT,
  configRoles,
  hostedServer,
  LOCKED,
  offInLocalProviders,
  refusal,
  roleLocked,
  ROLES,
  rolesPatch,
  type Role,
} from "@/features/local/local-model"
import { useLocalStatus, type LocalStatusReader } from "@/features/local/use-local"
import { useReach } from "@/features/local/use-reach"
import { popularProviders, useProviders } from "@/hooks/use-providers"
import {
  brandProviderName,
  buildModelSections,
  contextLabel,
  isCodingModel,
  isHiddenProvider,
  matchRank,
  modelDisplayName,
  pickerModelName,
  type PickerSection,
} from "@/utils/provider-brand"
import { useCodiumRing } from "../../data/codium-ring"
import { useFrameContext } from "../../frame/frame-context"
import type { VxsKey } from "../../i18n"
import { defineSettingsPage } from "../../registry/settings-pages"
import { settingsShown } from "../facts"
import { useSettingsRepository } from "../page-data"
import { SettingsPage, SettingsSection, SettingsSwitch } from "../parts"
import { settingsEntry } from "../search-index"
import "./models.page.css"

type Item = ReturnType<ReturnType<typeof useModels>["list"]>[number]
type Server = { origin: string; name: string; computer: boolean; items: Item[] }

const keyOf = (item: Item) => ({ providerID: item.provider.id, modelID: item.id })
const refOf = (item: Item) => `${item.provider.id}/${item.id}`
/** How many of a provider's models show before "Show 8 more". */
const FIRST = 4

/** The board's own shapes, where they differ from the icon set's. */
const SHAPES = {
  search: { stroke: 1.75, d: "M16.5 10.5a6 6 0 1 1-12 0 6 6 0 0 1 12 0zM15 15l5 5" },
  clear: { stroke: 2, d: "M7 7l10 10M17 7L7 17" },
  chevron: { stroke: 1.75, d: "M6 9.5l6 6 6-6" },
  plus: { stroke: 2, d: "M12 5.5v13M5.5 12h13" },
  check: { stroke: 1.75, d: "M5.5 12.5l4 4 9-9" },
  shield: { stroke: 1.75, d: "M12 3.5l7 2.6v5.4c0 4.4-3 7.6-7 9-4-1.4-7-4.6-7-9V6.1z" },
  computer: {
    stroke: 1.75,
    d: "M7 5h10a2 2 0 0 1 2 2v6a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2zM3 19h18",
  },
  cloud: {
    stroke: 1.75,
    d: "M7 18.5a4.5 4.5 0 0 1-.4-8.98 5.5 5.5 0 0 1 10.6 1.1A3.9 3.9 0 0 1 17 18.5zM10.05 12h3.9a.8.8 0 0 1 .8.8v1.9a.8.8 0 0 1-.8.8h-3.9a.8.8 0 0 1-.8-.8v-1.9a.8.8 0 0 1 .8-.8z",
  },
} as const

function Shape(props: { name: keyof typeof SHAPES; size: number }) {
  return (
    <svg
      width={props.size}
      height={props.size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      stroke-width={SHAPES[props.name].stroke}
      stroke-linecap="round"
      stroke-linejoin="round"
      aria-hidden="true"
    >
      <path d={SHAPES[props.name].d} />
    </svg>
  )
}

const Diamond = () => (
  <svg width="10" height="10" viewBox="0 0 12 12" aria-hidden="true">
    <rect x="2" y="2" width="8" height="8" rx="1.5" transform="rotate(45 6 6)" fill="currentColor" />
  </svg>
)

/** A model's name. `data-model` says which model it is, whatever the name. */
const Name = (props: { item: Item }) => (
  <span data-part="name" data-model={refOf(props.item)} title={modelDisplayName(props.item)}>
    <span>{modelDisplayName(props.item)}</span>
  </span>
)

/** The label of a free model whose provider may train on prompts, as every other list of models has it. */
const Training = (props: { item: Item }) => (
  <Show when={freeModelTrainingLabel(props.item)}>{(label) => <span data-part="training">{label()}</span>}</Show>
)

/** Every model this page and its job menus list, by where it runs. */
function useModelLists(reader: LocalStatusReader) {
  const ctx = useFrameContext()
  const models = useModels()
  const providers = useProviders()
  const serverSync = useServerSync()
  const now = Date.now()

  // Providers Vector Local keeps off are not connected while it is on. The engine still lists the models of those in its
  // public catalog; Codium and the ones a person set up come with a reason and no models.
  const refusals = createMemo(() => offInLocalProviders(serverSync().data.provider.unavailable))
  const off = createMemo(() => new Set(refusals().map((item) => item.id)))
  const connected = createMemo(() => models.list().filter((item) => !isHiddenProvider(item.provider.id, item.provider)))
  const refused = createMemo(() =>
    [...providers.all().values()]
      .filter((provider) => off().has(provider.id))
      .flatMap((provider) =>
        Object.values(provider.models).map((model): Item => ({ ...model, provider, latest: false })),
      ),
  )
  // The catalog calls every provider it lists "custom", so for one that is off only the config says who set it up.
  const isCustom = (item: Item) =>
    !!serverSync().data.config.provider?.[item.provider.id] ||
    (item.provider.source === "custom" && !off().has(item.provider.id))
  const host = (item: Item) => hostedServer(providers.hosted(), keyOf(item))
  // The picker's own sections and order: Codium first by its catalog, providers by name, each newest first.
  const sections = createMemo(() =>
    buildModelSections({
      models: [...connected().filter((item) => !host(item)), ...refused()],
      now,
      popular: popularProviders,
    }),
  )
  const servers = createMemo(() => {
    const groups = new Map<string, Server>()
    for (const item of connected()) {
      const origin = host(item)?.origin
      if (!origin) continue
      const name = URL.canParse(origin) ? new URL(origin).hostname : origin
      const group = groups.get(origin) ?? { origin, name, computer: LocalPolicy.loopback(name), items: [] }
      group.items.push(item)
      groups.set(origin, group)
    }
    return [...groups.values()].sort((a, b) => Number(a.computer) - Number(b.computer) || a.name.localeCompare(b.name))
  })
  const server = (item: Item) => servers().find((entry) => entry.items.includes(item))
  return {
    models,
    now,
    /** The refused providers the engine lists no models of, by name, each with its reason. */
    bare: createMemo(() =>
      refusals()
        .filter((item) => !sections().some((section) => section.providerID === item.id))
        .map((item) => {
          const set = serverSync().data.config.provider?.[item.id]
          return {
            ...item,
            name:
              item.id === ModelPlanStatus.PROVIDER_ID
                ? ctx.t("vxs.settings.models.codium")
                : brandProviderName(item.id, set?.name ?? providers.all().get(item.id)?.name),
            custom: !!set,
          }
        }),
    ),
    /** Whether Vector Local refuses a saved "provider/model", which may no longer be listed anywhere. */
    refusedRef: (ref: string | undefined) => !!ref && off().has(ref.split("/")[0]!),
    codium: createMemo(() => sections().find((section) => section.providerID === ModelPlanStatus.PROVIDER_ID)),
    codiumOff: () => off().has(ModelPlanStatus.PROVIDER_ID),
    // The board lists the providers a person set up themselves after the others.
    providers: createMemo(() =>
      sections()
        .filter((section) => section.providerID !== ModelPlanStatus.PROVIDER_ID)
        .toSorted((a, b) => Number(isCustom(a.items[0]!)) - Number(isCustom(b.items[0]!))),
    ),
    isCustom,
    servers,
    server,
    /** What a server is called: its host, or the computer the engine runs on, which may be another one. */
    place: (entry: Server) =>
      entry.computer ? (reader.remote() ?? ctx.t("vxs.settings.models.local.computer")) : entry.name,
    remote: reader.remote,
    refused: (item: Item) => off().has(item.provider.id),
    isDefault: (item: Item) => providers.default()[item.provider.id] === item.id,
    all: createMemo(() => [...connected(), ...refused()]),
  }
}
type Lists = ReturnType<typeof useModelLists>

/** The model's switch: today's "Show in the model picker" choice, kept on this computer. */
function PickerSwitch(props: {
  lists: Lists
  item: Item
  label?: string
  checked?: boolean
  disabled?: boolean
  tip?: string
}) {
  const ctx = useFrameContext()
  return (
    <span data-part="switch" title={props.tip}>
      <SettingsSwitch
        aria-label={props.label ?? ctx.t("vxs.settings.models.show", { name: modelDisplayName(props.item) })}
        checked={props.checked ?? props.lists.models.visible(keyOf(props.item))}
        disabled={props.disabled}
        onChange={(checked) => props.lists.models.setVisibility(keyOf(props.item), checked)}
      />
    </span>
  )
}

/** "Off in Vector Local: cloud models are refused.", with why. */
function OffNote(props: { label: VxsKey; why: VxsKey }) {
  const ctx = useFrameContext()
  const [open, setOpen] = createSignal(false)
  return (
    <div data-part="off" role="note">
      <div data-part="line">
        <span data-part="mark" aria-hidden="true">
          <Diamond />
        </span>
        <span data-part="text">{ctx.t("vxs.settings.models.off.text")}</span>
        <button
          type="button"
          data-part="why"
          aria-expanded={open()}
          aria-label={ctx.t(props.label)}
          onClick={() => setOpen(!open())}
        >
          <span>{ctx.t("vxs.settings.models.off.why")}</span>
        </button>
      </div>
      <Show when={open()}>
        <p>{ctx.t(props.why)}</p>
      </Show>
    </div>
  )
}

const Empty = (props: { children: JSX.Element; indent?: boolean }) => (
  <div data-part="empty" data-indent={props.indent ? "" : undefined} role="status">
    {props.children}
  </div>
)

function CodiumSection(props: { lists: Lists; query: string; off: boolean }) {
  const ctx = useFrameContext()
  const ring = useCodiumRing()
  const plan = createMemo(() => ring.status()?.plan)
  const left = createMemo(() => {
    const summary = codiumSummary(ring.status())
    return summary.kind === "plan" ? summary.left : undefined
  })
  const items = createMemo(() =>
    (props.lists.codium()?.items ?? []).filter(
      (item) => matchRank(item, props.query.toLowerCase(), props.lists.now, pickerModelName(item)) !== undefined,
    ),
  )
  // The plan a model starts at, as the engine's list says it. An older one names it only for a model the account does
  // not have, and then the page says nothing for the others.
  const tag = (item: Item) => {
    const locked = item.codium?.locked
    const id = locked?.plan ?? item.codium?.minPlan
    if (!id) return
    const name = locked?.name ?? CodiumPlan.name(id)
    if (!name) return
    return CodiumPlan.rank(id) === CodiumPlan.PLANS.length
      ? name
      : ctx.t("vxs.settings.models.codium.up", { plan: name })
  }
  return (
    <SettingsSection
      title="vxs.settings.models.codium"
      description={
        plan()
          ? ctx.t("vxs.settings.models.codium.text", { plan: plan()!.name })
          : ctx.t("vxs.settings.models.codium.text.none")
      }
      actions={
        <Show when={left() !== undefined}>
          <span data-part="share">
            <span
              data-part="meter"
              role="meter"
              aria-label={ctx.t("vxs.settings.models.codium.left.label")}
              aria-valuenow={Math.round(left()! * 100)}
              aria-valuemin="0"
              aria-valuemax="100"
            >
              <span style={{ width: `${Math.min(1, Math.max(0, left()!)) * 100}%` }} />
            </span>
            <span>{ctx.t("vxs.settings.models.codium.left", { share: ModelPlanStatus.formatShare(left()!) })}</span>
          </span>
        </Show>
      }
      body="plain"
    >
      <Show when={props.off}>
        <OffNote label="vxs.settings.models.codium.why.label" why="vxs.settings.models.codium.why" />
      </Show>
      <VxsCard data-part="card">
        <For each={items()}>
          {(item) => {
            const auto = ModelPlanStatus.isAuto(item)
            const locked = () => ModelPlanStatus.isLocked(item)
            // Auto stays in the picker. One that was hidden before this page can still be put back.
            const kept = () => auto && props.lists.models.visible(keyOf(item))
            return (
              <div data-part="codium" data-auto={auto ? "" : undefined}>
                <span data-part="glyph" aria-hidden="true">
                  <VxsIcon name="generic-provider" size={16} />
                </span>
                <Show
                  when={auto}
                  fallback={
                    <div data-part="what">
                      <Name item={item} />
                      <Show when={tag(item)}>{(text) => <span data-part="tag">{text()}</span>}</Show>
                    </div>
                  }
                >
                  <div data-part="about">
                    <div>
                      <Name item={item} />
                      <Show when={props.lists.isDefault(item)}>
                        <span data-part="tag">{ctx.t("vxs.settings.models.codium.default")}</span>
                      </Show>
                    </div>
                    <div data-part="text">{ctx.t("vxs.settings.models.codium.auto")}</div>
                  </div>
                </Show>
                <Show when={locked()}>
                  <span data-part="quiet">{ctx.t("vxs.settings.models.codium.locked")}</span>
                </Show>
                <PickerSwitch
                  lists={props.lists}
                  item={item}
                  label={
                    auto ? ctx.t("vxs.settings.models.codium.auto.label", { name: modelDisplayName(item) }) : undefined
                  }
                  checked={locked() ? false : undefined}
                  disabled={kept() || locked() || props.off}
                  tip={
                    kept()
                      ? ctx.t("vxs.settings.models.codium.auto.tip")
                      : locked()
                        ? ctx.t("vxs.settings.models.codium.locked")
                        : props.off
                          ? ctx.t("vxs.settings.models.off")
                          : undefined
                  }
                />
              </div>
            )
          }}
        </For>
        <For each={props.lists.bare().filter((item) => item.id === ModelPlanStatus.PROVIDER_ID)}>
          {(item) => <Refused item={item} />}
        </For>
        <Show when={props.query && props.lists.codium() && items().length === 0}>
          <Empty>{ctx.t("vxs.settings.models.empty.codium", { query: props.query })}</Empty>
        </Show>
        <div data-part="foot">
          <span>{ctx.t("vxs.settings.models.codium.note")}</span>
          <VxsButton kind="ghost" size={24} disabled={props.off} onClick={() => ctx.bridge.open.settings("usage")}>
            {ctx.t("vxs.settings.models.codium.usage")}
          </VxsButton>
        </div>
      </VxsCard>
    </SettingsSection>
  )
}

/** A provider Vector Local refuses and the engine lists no models of: its name and the engine's reason. */
function Refused(props: { item: ReturnType<Lists["bare"]>[number] }) {
  const language = useLanguage()
  return (
    <div data-part="refused">
      <span data-part="glyph" aria-hidden="true">
        <VxsIcon name="generic-provider" size={16} />
      </span>
      <div data-part="about">
        <div>
          <span data-part="title">{props.item.name}</span>
          <Show when={props.item.custom}>
            <span data-part="tag">{language.t("settings.providers.tag.custom")}</span>
          </Show>
        </div>
        <div data-part="text">{props.item.why}</div>
      </div>
    </div>
  )
}

function ProviderCard(props: { lists: Lists; section: PickerSection<Item>; query: string; first: boolean }) {
  const ctx = useFrameContext()
  const language = useLanguage()
  const id = createUniqueId()
  // The board opens the first provider and leaves the others closed.
  const [open, setOpen] = createSignal(props.first)
  const [all, setAll] = createSignal(false)
  const off = () => props.lists.refused(props.section.items[0]!)
  const matches = createMemo(() =>
    props.section.items.filter(
      (item) => matchRank(item, props.query.toLowerCase(), props.lists.now, pickerModelName(item)) !== undefined,
    ),
  )
  // A search opens every provider with a match, as it does in the picker.
  const found = () => !!props.query && matches().length > 0
  const shown = () => open() || found()
  const rows = () => (props.query || all() ? matches() : matches().slice(0, FIRST))
  const count = () => props.section.items.filter((item) => props.lists.models.visible(keyOf(item))).length
  const tag = () => {
    if (props.section.kind !== "provider") return
    const provider = props.section.items[0]!.provider
    if (off() && provider.source === "custom" && !props.lists.isCustom(props.section.items[0]!)) return
    if (provider.source === "env") return language.t("settings.providers.tag.environment")
    if (provider.source === "api") return language.t("provider.connect.method.apiKey")
    if (props.lists.isCustom(props.section.items[0]!)) return language.t("settings.providers.tag.custom")
    return language.t("settings.providers.tag.config")
  }
  return (
    <VxsCard data-part="card">
      <button
        type="button"
        data-part="head"
        aria-expanded={shown()}
        aria-controls={id}
        disabled={found()}
        onClick={() => setOpen(!open())}
      >
        <span data-part="glyph" aria-hidden="true">
          <VxsIcon name="generic-provider" size={16} />
        </span>
        <span data-part="title">{props.section.label}</span>
        <Show when={tag()}>{(text) => <span data-part="tag">{text()}</span>}</Show>
        <span data-part="detail">
          {ctx.t("vxs.settings.models.count", { count: count(), total: props.section.items.length })}
        </span>
        <span data-part="space" />
        <span data-part="chevron" data-open={shown() ? "" : undefined} aria-hidden="true">
          <Shape name="chevron" size={12} />
        </span>
      </button>
      <div id={id} hidden={!shown()}>
        <Show when={shown()}>
          <For each={rows()}>
            {(item) => (
              <div data-part="model">
                <Name item={item} />
                <Training item={item} />
                <span data-part="space" />
                <PickerSwitch
                  lists={props.lists}
                  item={item}
                  disabled={off()}
                  tip={off() ? ctx.t("vxs.settings.models.off") : undefined}
                />
              </div>
            )}
          </For>
          <Show when={props.query && matches().length === 0}>
            <Empty indent>{ctx.t("vxs.settings.models.empty", { query: props.query })}</Empty>
          </Show>
          <Show when={!props.query && matches().length > FIRST}>
            <div data-part="more">
              <VxsButton kind="ghost" size={24} aria-expanded={all()} disabled={off()} onClick={() => setAll(!all())}>
                {all()
                  ? ctx.t("vxs.settings.models.fewer")
                  : ctx.t("vxs.settings.models.more", { count: matches().length - FIRST })}
              </VxsButton>
            </div>
          </Show>
        </Show>
      </div>
    </VxsCard>
  )
}

/** "128k context · tool calls". */
function useFacts() {
  const ctx = useFrameContext()
  // An embedding model answers with vectors, so it cannot hold a conversation.
  const embeds = (item: Item) => !isCodingModel(item) && /embed/i.test(`${item.id} ${item.family ?? ""}`)
  return {
    text: (item: Item) => {
      if (embeds(item)) return ctx.t("vxs.settings.models.local.embeddings")
      const context = contextLabel(item.limit?.context).replace("K", "k")
      return [
        ...(context ? [ctx.t("vxs.settings.models.local.context", { context })] : []),
        ctx.t(
          item.capabilities?.toolcall === false
            ? "vxs.settings.models.local.noTools"
            : "vxs.settings.models.local.tools",
        ),
      ].join(" · ")
    },
    /** Why the picker never lists the model. */
    cannot: (item: Item) =>
      isCodingModel(item)
        ? undefined
        : ctx.t(embeds(item) ? "vxs.settings.models.local.cannotChat" : "vxs.settings.models.local.cannotCode"),
  }
}

function ServerCard(props: { lists: Lists; server: Server; query: string; reach: ReturnType<typeof useReach> }) {
  const ctx = useFrameContext()
  const facts = useFacts()
  const place = () => props.lists.place(props.server)
  const rows = createMemo(() =>
    props.server.items.filter((item) =>
      [
        modelDisplayName(item),
        item.id,
        facts.text(item),
        place(),
        brandProviderName(item.provider.id, item.provider.name),
      ]
        .join(" ")
        .toLowerCase()
        .includes(props.query.toLowerCase()),
    ),
  )
  const origin = createMemo(() => props.server.origin)
  const [found] = createResource(
    () => ({ asked: props.reach(origin()) }),
    (input) => input.asked ?? false,
    { initialValue: false },
  )
  return (
    <VxsCard data-part="card" data-origin={props.server.origin}>
      <div data-part="head">
        <span data-part="glyph" data-computer={props.server.computer ? "" : undefined} aria-hidden="true">
          <Show when={props.server.computer} fallback={<VxsIcon name="generic-provider" size={16} />}>
            <Shape name="computer" size={16} />
          </Show>
        </span>
        <span data-part="title">{place()}</span>
        <span data-part="address">{props.server.origin}</span>
        <Show when={found.latest}>
          <span data-part="reach" data-state="ready">
            <span data-part="dot" aria-hidden="true" />
            {ctx.t("vxs.settings.models.local.reachable")}
          </span>
        </Show>
        <span data-part="space" />
        <span data-part="total">
          {props.server.items.length === 1
            ? ctx.t("vxs.settings.models.local.one")
            : ctx.t("vxs.settings.models.local.many", { count: props.server.items.length })}
        </span>
      </div>
      <For each={rows()}>
        {(item) => (
          <div data-part="model" data-local>
            <Name item={item} />
            <span data-part="facts">{facts.text(item)}</span>
            <PickerSwitch
              lists={props.lists}
              item={item}
              checked={facts.cannot(item) ? false : undefined}
              disabled={!!facts.cannot(item)}
              tip={facts.cannot(item)}
            />
          </div>
        )}
      </For>
      <Show when={rows().length === 0}>
        <Empty indent>
          {ctx.t("vxs.settings.models.empty.server", {
            query: props.query,
            server:
              props.server.computer && !props.lists.remote()
                ? ctx.t("vxs.settings.models.local.computer.search")
                : place(),
          })}
        </Empty>
      </Show>
    </VxsCard>
  )
}

/** Where a model's requests go, in the board's words. */
function useDestination(lists: Lists) {
  const ctx = useFrameContext()
  return (item: Item) => {
    const server = lists.server(item)
    if (server?.computer && lists.remote())
      return {
        text: ctx.t("vxs.settings.models.to.remote", { name: lists.remote()! }),
        glyph: <Shape name="computer" size={12} />,
      }
    if (server?.computer)
      return {
        text: ctx.t("vxs.settings.models.to.computer"),
        glyph: <Shape name="computer" size={12} />,
        tag: ctx.t("vxs.settings.models.where.local"),
      }
    if (server)
      return {
        text: ctx.t("vxs.settings.models.to.server", { name: server.name }),
        glyph: <VxsIcon name="generic-provider" size={12} />,
        tag:
          LocalPolicy.hostClass(server.name) === "your-network"
            ? ctx.t("vxs.settings.models.where.network")
            : undefined,
      }
    if (item.provider.id === ModelPlanStatus.PROVIDER_ID)
      return { text: ctx.t("vxs.settings.models.codium"), glyph: <Shape name="cloud" size={12} /> }
    // Vector's own free models: nobody configured them here.
    if (item.freeModel?.source === "shared")
      return {
        text: brandProviderName(item.provider.id, item.provider.name),
        glyph: <Shape name="cloud" size={12} />,
      }
    return {
      text: ctx.t("vxs.settings.models.to.provider", { name: brandProviderName(item.provider.id, item.provider.name) }),
      glyph: <VxsIcon name="globe" size={12} />,
    }
  }
}

const Where = (props: { children: string }) => (
  <span data-part="where">
    <span aria-hidden="true" />
    {props.children}
  </span>
)

/** The menu of one job: every model the picker shows, by where it runs, and what choosing one sends where. */
function JobMenu(props: {
  lists: Lists
  role: (typeof ROLES)[number]
  empty: string
  /** The saved "provider/model"; undefined when none is set, or when the config was not read (`known`). */
  current: string | undefined
  known: boolean
  item: Item | undefined
  onPick: (ref: string) => void
}) {
  const ctx = useFrameContext()
  const destination = useDestination(props.lists)
  const [query, setQuery] = createSignal("")
  const [ahead, setAhead] = createSignal<string>()
  const review = () => props.role.id === "review"
  const offered = (item: Item) =>
    isCodingModel(item) &&
    !ModelPlanStatus.isLocked(item) &&
    (props.lists.models.visible(keyOf(item)) || refOf(item) === props.current)
  const groups = createMemo(() => {
    const term = query().trim().toLowerCase()
    const found = (item: Item, name: string) =>
      matchRank(item, term, props.lists.now, pickerModelName(item)) !== undefined || name.toLowerCase().includes(term)
    const codium = props.lists.codium()
    return [
      ...(codium ? [{ name: codium.label, items: codium.items }] : []),
      ...props.lists.providers().map((section) => ({ name: section.label, items: section.items })),
      ...props.lists.servers().map((server) => ({
        name: props.lists.place(server),
        items: server.items,
      })),
    ]
      .map((group) => ({ ...group, items: group.items.filter((item) => offered(item) && found(item, group.name)) }))
      .filter((group) => group.items.length > 0)
  })
  const sends = (item: Item) =>
    props.lists.refused(item)
      ? ctx.t("vxs.settings.models.dest.refused")
      : ctx.t(review() ? "vxs.settings.models.dest.diff" : "vxs.settings.models.dest.requests", {
          to: destination(item).text,
        })
  const now = () => {
    if (!props.known) return ctx.t("vxs.settings.models.jobs.unread")
    const item = props.item
    if (props.lists.refusedRef(props.current)) return ctx.t("vxs.settings.models.dest.refused.now")
    if (item)
      return ctx.t(review() ? "vxs.settings.models.dest.diff.now" : "vxs.settings.models.dest.requests.now", {
        to: destination(item).text,
      })
    if (props.current) return props.current
    if (props.role.id === "small") return ctx.t("vxs.settings.models.dest.picked.now")
    return ctx.t(review() ? "vxs.settings.models.dest.diff.same.now" : "vxs.settings.models.dest.same.now")
  }
  const follows = () => {
    if (props.role.id === "small") return ctx.t("vxs.settings.models.dest.picked")
    return ctx.t(review() ? "vxs.settings.models.dest.diff.same" : "vxs.settings.models.dest.same")
  }
  const hint = (text: () => string) => ({
    onPointerEnter: () => setAhead(text()),
    onPointerLeave: () => setAhead(undefined),
    onFocus: () => setAhead(text()),
    onBlur: () => setAhead(undefined),
  })
  const move = (event: KeyboardEvent & { currentTarget: HTMLElement }) => {
    if (event.isComposing || (event.key !== "ArrowDown" && event.key !== "ArrowUp")) return
    const stops = [...event.currentTarget.querySelectorAll<HTMLElement>("input, button")]
    const at = stops.findIndex((node) => node === document.activeElement)
    event.preventDefault()
    stops[(at + (event.key === "ArrowDown" ? 1 : -1) + stops.length) % stops.length]?.focus()
  }
  const Mark = () => (
    <span data-part="mark" aria-hidden="true">
      <Shape name="check" size={14} />
    </span>
  )
  return (
    <VxsPopoverContent
      width={300}
      flush
      data-vxs-models-menu=""
      aria-label={ctx.t("vxs.settings.models.jobs.choose", { job: props.role.label })}
      onKeyDown={move}
      // Escape drops the word an input method is still writing; the menu stays.
      onEscapeKeyDown={(event: KeyboardEvent) => event.isComposing && event.preventDefault()}
    >
      <input
        type="text"
        autocomplete="off"
        spellcheck={false}
        aria-label={ctx.t("vxs.settings.models.search")}
        placeholder={ctx.t("vxs.settings.models.search")}
        value={query()}
        onInput={(event) => setQuery(event.currentTarget.value)}
      />
      <div data-part="list">
        <Show when={!query().trim()}>
          <button
            type="button"
            aria-pressed={props.known && !props.current}
            onClick={() => props.onPick("")}
            {...hint(follows)}
          >
            <span data-part="text">{props.empty}</span>
            <Show when={props.known && !props.current}>
              <Mark />
            </Show>
          </button>
          <div role="separator" />
        </Show>
        <For each={groups()}>
          {(group) => (
            <div role="group" aria-label={group.name}>
              <div data-part="group">{group.name}</div>
              <For each={group.items}>
                {(item) => {
                  const picked = () => refOf(item) === props.current
                  const refused = () => props.lists.refused(item)
                  return (
                    <button
                      type="button"
                      aria-pressed={picked()}
                      aria-disabled={refused() ? "true" : undefined}
                      onClick={() => !refused() && props.onPick(refOf(item))}
                      {...hint(() => sends(item))}
                    >
                      <Name item={item} />
                      <Training item={item} />
                      <Show when={!refused() && destination(item).tag}>{(tag) => <Where>{tag()}</Where>}</Show>
                      <span data-part="space" />
                      <Show when={refused()}>
                        <span data-part="off">{ctx.t("vxs.settings.models.off")}</span>
                      </Show>
                      <Show when={picked()}>
                        <Mark />
                      </Show>
                    </button>
                  )
                }}
              </For>
            </div>
          )}
        </For>
        <Show when={groups().length === 0}>
          <p role="status">{ctx.t("vxs.settings.models.jobs.none")}</p>
        </Show>
      </div>
      <div data-part="foot">
        <Shape name="shield" size={12} />
        <span>{ahead() ?? now()}</span>
      </div>
    </VxsPopoverContent>
  )
}

/**
 * What the Vectorscope row says besides its model: where the diff goes, and what the repository's file sets. The job is
 * the Review subagent's model (agent.review.model), which pull request reviews and `vector review` use. Reviews the
 * VectorScope service runs itself read agent.vectorscope.model instead (engine review/model.ts), so while that service
 * can run, the row says which reviews are meant and what the service uses.
 */
function ReviewDetail(props: {
  lists: Lists
  item: Item | undefined
  current: string | undefined
  config: Config
  reader: LocalStatusReader
}) {
  const ctx = useFrameContext()
  const serverSync = useServerSync()
  const destination = useDestination(props.lists)
  const repository = useSettingsRepository()
  const [file] = createResource(
    () => {
      const client = props.reader.client()
      const directory = repository()
      return client && directory ? { client, directory } : false
    },
    async (input) => {
      const { parseReviewConfig, REVIEW_CONFIG_PATH } = await import("@vectordevai/core/review/config")
      const read = await input.client.file
        .read({ directory: input.directory, path: REVIEW_CONFIG_PATH }, { throwOnError: false })
        .catch(() => undefined)
      // The engine answers a missing file with empty text. Anything else that is not text was not read.
      if (read?.data?.type !== "text") return { failed: true as const }
      const json = read.data.content.replace(/^\uFEFF/, "")
      if (json.trim() && Option.isNone(decodeObject(json))) return { failed: true as const }
      const { config } = parseReviewConfig({ json: json.trim() ? json : undefined })
      return {
        failed: false as const,
        repo: getFilename(input.directory),
        model: config.model,
        triage: config.triageModel,
      }
    },
    { initialValue: undefined },
  )
  const read = () => (file.latest?.failed === false ? file.latest : undefined)
  const none = () => ctx.t("vxs.settings.models.review.triage.none")
  const refused = () => props.lists.refusedRef(props.current)
  const scope = () => readVectorScope(props.config)
  const local = () => props.config.experimental?.vectorscope === true && scope()?.disabled !== true
  const service = () => local() || (serverSync().capabilities().connections && scope()?.disabled !== true)
  const named = (ref: string) => {
    const item = props.lists.all().find((entry) => refOf(entry) === ref)
    return props.lists.refusedRef(ref)
      ? `${item ? modelDisplayName(item) : ref} (${ctx.t("vxs.settings.models.off")})`
      : item
        ? modelDisplayName(item)
        : ref
  }
  // The engine's order: VectorScope's own model, then the global one, then its default.
  const uses = () => {
    const ref = scope()?.model || props.config.model
    return ref
      ? ctx.t("vxs.settings.models.review.service", { model: named(ref) })
      : ctx.t("vxs.settings.models.review.service.default")
  }
  return (
    <div data-part="review">
      <div>
        <Show when={!refused()} fallback={<span data-part="quiet">{ctx.t("vxs.settings.models.review.none")}</span>}>
          <span>{ctx.t("vxs.settings.models.review.sends")}</span>
          <Show
            when={props.item}
            fallback={<span data-part="quiet">{props.current ?? ctx.t("vxs.settings.models.review.same")}</span>}
          >
            {(item) => (
              <>
                <span data-part="to" title={ctx.t("vxs.settings.models.review.tip", { to: destination(item()).text })}>
                  <span aria-hidden="true">{destination(item()).glyph}</span>
                  <span data-part="text">{destination(item()).text}</span>
                </span>
                <Show when={destination(item()).tag}>{(tag) => <Where>{tag()}</Where>}</Show>
              </>
            )}
          </Show>
        </Show>
        <Show when={service()}>
          <span>{ctx.t("vxs.settings.models.review.scope")}</span>
        </Show>
      </div>
      <Show when={service()}>
        <div data-part="service">{uses()}</div>
      </Show>
      <Show
        when={file.latest?.failed !== true}
        fallback={<div data-part="file">{ctx.t("vxs.settings.models.review.unread")}</div>}
      >
        <Show when={read()}>
          {(found) => (
            <div>
              <span>{ctx.t("vxs.settings.models.review.triage", { model: found().triage ?? none() })}</span>
              <span data-part="file">
                {ctx.t("vxs.settings.models.review.triage.in")} <code>.vector/review.json</code>
              </span>
            </div>
          )}
        </Show>
      </Show>
      <div data-part="file">
        {ctx.t("vxs.settings.models.review.wins")}
        <Show when={read()}>
          {(found) =>
            ` ${ctx.t("vxs.settings.models.review.repo", { repo: found().repo, model: found().model ?? none() })}`
          }
        </Show>
      </div>
    </div>
  )
}

const decodeObject = Schema.decodeUnknownOption(Schema.fromJsonString(Schema.Record(Schema.String, Schema.Unknown)))

type ConfigRead = { client: object; data?: Config; failed: boolean }
/** A save the engine has not answered by then has failed, and the next one of that job may go. */
const PATIENCE = 20_000
/** The saves of each job for one engine go one after the other, so it ends with the model picked last. Kept here so that
    a page opened anew waits for those of the page before. */
const saving = new WeakMap<object, Map<Role, Promise<unknown>>>()
type CheckState = { running?: boolean; result?: LocalModelCheck; error?: string }

function JobsSection(props: { lists: Lists; reader: LocalStatusReader }) {
  const ctx = useFrameContext()
  const [open, setOpen] = createSignal<Role>()
  const [checks, setChecks] = createStore<Partial<Record<Role, CheckState>>>({})
  const [error, setError] = createSignal("")
  /** The latest check of each job, so an older one that answers late changes nothing. */
  const runs = new Map<Role, number>()
  const begin = (role: Role) => {
    runs.set(role, (runs.get(role) ?? 0) + 1)
    return runs.get(role)
  }
  // The same config, read and written the same way, as Vector Local's Roles. A read that fails keeps what this engine
  // said last, and never counts as "nothing is set".
  const [config, { refetch }] = createResource(
    () => (props.reader.guest() ? undefined : props.reader.client()),
    async (client, info: { value?: ConfigRead }): Promise<ConfigRead> => {
      const read = await client.global.config.get({ throwOnError: false }).catch(() => undefined)
      if (read?.data) return { client, data: read.data, failed: false }
      return { client, data: info.value?.client === client ? info.value.data : undefined, failed: true }
    },
    // With a first value `latest` never holds the page back while a slow engine answers.
    { initialValue: undefined },
  )
  const known = () => config.latest?.data
  const roles = createMemo(() => configRoles(known()))
  const message = (cause: unknown) => {
    const refused = refusal(cause)
    return refused.type === "confirm" ? ctx.t("vxs.settings.models.jobs.loosen") : refused.message
  }
  const save = async (role: Role, model: string) => {
    setOpen(undefined)
    const client = props.reader.client()
    if (!client) return
    const saves = saving.get(client) ?? new Map<Role, Promise<unknown>>()
    saving.set(client, saves)
    // Once something was saved here the page may lag behind the engine, so from then on every choice is sent.
    if (!saves.has(role) && known() && model === (roles()[role] ?? "")) return
    setError("")
    const sent = Promise.resolve(saves.get(role)).then(() =>
      client.global.config
        .update(
          { config: rolesPatch({ [role]: model || null }) },
          { throwOnError: false, signal: AbortSignal.timeout(PATIENCE) },
        )
        .catch((cause: unknown) => ({ error: cause, data: undefined })),
    )
    saves.set(role, sent)
    const saved = await sent
    // Also after an error: a save that was given up on may still have reached the engine.
    void refetch()
    if (saved.error) {
      // A newer choice is on its way, and says itself how it went.
      if (saves.get(role) === sent) setError(ctx.t("vxs.settings.models.jobs.error", { error: message(saved.error) }))
      return
    }
    // What a check found was about the model before.
    begin(role)
    setChecks(role, undefined)
  }
  const check = async (role: (typeof ROLES)[number], confirmed = false) => {
    const client = props.reader.client()
    const model = roles()[role.id]
    if (!client || !model || !role.check) return
    const item = props.lists.all().find((entry) => refOf(entry) === model)
    // The engine refuses every model without a server of its own, so say that here and send nothing.
    if (item && !props.lists.server(item))
      return setChecks(role.id, { result: undefined, error: ctx.t("vxs.settings.models.jobs.cloud") })
    const run = begin(role.id)
    setChecks(role.id, { running: true, result: undefined, error: undefined })
    const result = await client.local
      .check({ model, role: role.check, ...(confirmed ? { confirmed: true } : {}) }, { throwOnError: false })
      .catch((cause: unknown) => ({ error: cause, data: undefined }))
    if (runs.get(role.id) !== run) return
    // Another model was set meanwhile: what was found is not about it.
    if (roles()[role.id] !== model) return setChecks(role.id, undefined)
    setChecks(role.id, {
      running: false,
      result: result.data?.model,
      error: result.data?.model
        ? undefined
        : result.data
          ? ctx.t("vxs.settings.models.jobs.unchecked")
          : message(result.error),
    })
  }
  return (
    <SettingsSection
      title="vxs.settings.models.jobs"
      description={<span data-part="narrow">{ctx.t("vxs.settings.models.jobs.text")}</span>}
    >
      <Show when={config.latest?.failed}>
        <div data-part="unread" role="alert">
          <span>
            {ctx.t(known() ? "vxs.settings.models.jobs.readError.kept" : "vxs.settings.models.jobs.readError")}
          </span>
          <VxsButton size={24} disabled={config.loading} onClick={() => void refetch()}>
            {ctx.t("vxs.settings.models.jobs.retry")}
          </VxsButton>
        </div>
      </Show>
      <Show when={props.reader.guest()}>
        <p data-part="guest">{ctx.t("vxs.settings.models.jobs.guest")}</p>
      </Show>
      <For each={props.reader.guest() ? [] : ROLES}>
        {(role) => {
          const current = () => roles()[role.id]
          const item = createMemo(() => props.lists.all().find((entry) => refOf(entry) === current()))
          const off = () => props.lists.refusedRef(current())
          const checkable = () => !!role.check && !!item() && !off()
          const locked = () => {
            const policy = props.reader.status()?.policy
            return !!policy && roleLocked(role.id, policy)
          }
          const empty = () =>
            ctx.t(role.id === "small" ? "vxs.settings.models.jobs.picked" : "vxs.settings.models.jobs.same")
          const value = () => {
            if (!known())
              return ctx.t(config.loading ? "vxs.settings.models.jobs.reading" : "vxs.settings.models.jobs.unread")
            if (off()) return ctx.t("vxs.settings.models.off")
            return item() ? modelDisplayName(item()!) : (current() ?? empty())
          }
          const state = () => checks[role.id]
          return (
            <div data-part="job" data-role={role.id}>
              <div data-part="about">
                <div data-part="title">{role.label}</div>
                <div data-part="text">{role.description}</div>
                <Show when={locked()}>
                  <div data-part="text">{LOCKED}</div>
                </Show>
                <Show when={state()}>
                  {(found) => (
                    <div data-part="found" role="status" data-result={found().result?.result}>
                      <Show
                        when={!found().running}
                        fallback={
                          <>
                            <span data-part="spin" aria-hidden="true" />
                            {ctx.t("vxs.settings.models.jobs.checking")}
                          </>
                        }
                      >
                        <span data-part="dot" aria-hidden="true" />
                        <span>
                          {found().result
                            ? [CHECK_RESULT[found().result!.result], found().result!.message].filter(Boolean).join(". ")
                            : found().error}
                        </span>
                      </Show>
                    </div>
                  )}
                </Show>
                <Show when={role.id === "review" && known()}>
                  {(data) => (
                    <ReviewDetail
                      lists={props.lists}
                      item={item()}
                      current={current()}
                      config={data()}
                      reader={props.reader}
                    />
                  )}
                </Show>
              </div>
              <div data-part="controls">
                <VxsPopover
                  open={open() === role.id}
                  onOpenChange={(next) => setOpen(next ? role.id : undefined)}
                  placement={ROLES.indexOf(role) >= 3 ? "top-end" : "bottom-end"}
                >
                  <VxsPopoverTrigger
                    type="button"
                    data-part="chip"
                    data-tone={off() ? "off" : current() ? "set" : undefined}
                    disabled={locked()}
                    aria-label={ctx.t("vxs.settings.models.jobs.chip", { job: role.label, model: value() })}
                  >
                    <Show when={current() && !off()}>
                      <span data-part="glyph" aria-hidden="true">
                        <VxsIcon name="generic-provider" size={14} />
                      </span>
                    </Show>
                    <Show when={!off() && item()} fallback={<span data-part="value">{value()}</span>}>
                      {(chosen) => <Name item={chosen()} />}
                    </Show>
                    <span data-part="chevron" aria-hidden="true">
                      <VxsIcon name="chevron-down" size={12} />
                    </span>
                  </VxsPopoverTrigger>
                  <JobMenu
                    lists={props.lists}
                    role={role}
                    empty={empty()}
                    current={current()}
                    known={!!known()}
                    item={item()}
                    onPick={(ref) => void save(role.id, ref)}
                  />
                </VxsPopover>
                <Show when={checkable()}>
                  <VxsButton
                    kind="ghost"
                    size={24}
                    disabled={state()?.running}
                    aria-label={ctx.t("vxs.settings.models.jobs.check.label", { job: role.label })}
                    title={ctx.t("vxs.settings.models.jobs.check.title")}
                    onClick={() => void check(role)}
                  >
                    {ctx.t("vxs.settings.models.jobs.check")}
                  </VxsButton>
                </Show>
                <Show when={state()?.result?.result === "ask"}>
                  <VxsButton
                    size={24}
                    title={ctx.t("vxs.settings.models.jobs.anyway.title")}
                    onClick={() => void check(role, true)}
                  >
                    {ctx.t("vxs.settings.models.jobs.anyway")}
                  </VxsButton>
                </Show>
              </div>
            </div>
          )
        }}
      </For>
      <Show when={error()}>
        <p data-part="error" role="alert">
          {error()}
        </p>
      </Show>
    </SettingsSection>
  )
}

function ModelsPage() {
  const ctx = useFrameContext()
  const reader = useLocalStatus()
  const lists = useModelLists(reader)
  const reach = useReach(reader)
  const [typed, setTyped] = createSignal("")
  const query = () => typed().trim()
  const bare = () =>
    lists
      .bare()
      .filter(
        (item) =>
          item.id !== ModelPlanStatus.PROVIDER_ID &&
          `${item.name} ${item.id}`.toLowerCase().includes(query().toLowerCase()),
      )
  let field: HTMLInputElement | undefined
  const clear = () => {
    setTyped("")
    field?.focus()
  }
  const Go = (props: { to: string; children: string }) => (
    <VxsButton kind="ghost" size={24} data-part="go" onClick={() => ctx.bridge.open.settings(props.to)}>
      {props.children}
      <VxsIcon name="chevron-right" size={12} />
    </VxsButton>
  )
  return (
    <SettingsPage title={ctx.t("vxs.settings.models.title")} subtitle={ctx.t("vxs.settings.models.subtitle")}>
      <div data-vxs-models="search">
        <span data-part="glyph" aria-hidden="true">
          <Shape name="search" size={14} />
        </span>
        <input
          ref={field}
          type="text"
          autocomplete="off"
          spellcheck={false}
          aria-label={ctx.t("vxs.settings.models.search")}
          placeholder={ctx.t("vxs.settings.models.search")}
          value={typed()}
          onInput={(event) => setTyped(event.currentTarget.value)}
          onKeyDown={(event) => {
            // Escape clears a search first; the next one closes Settings.
            if (event.isComposing || event.key !== "Escape" || !typed()) return
            event.preventDefault()
            clear()
          }}
        />
        <Show when={typed()}>
          <button
            type="button"
            aria-label={ctx.t("vxs.settings.models.search.clear")}
            title={ctx.t("vxs.settings.models.search.clear.title")}
            onClick={clear}
          >
            <Shape name="clear" size={12} />
          </button>
        </Show>
      </div>
      <div data-vxs-models="page" data-component="settings-models">
        <Show when={lists.codium() || lists.codiumOff()}>
          <CodiumSection lists={lists} query={query()} off={lists.codiumOff()} />
        </Show>

        <SettingsSection
          title="vxs.settings.models.providers"
          description={ctx.t("vxs.settings.models.providers.text")}
          actions={<Go to="providers">{ctx.t("vxs.settings.models.providers.open")}</Go>}
          body="plain"
        >
          <Show
            when={
              lists.providers().some((section) => lists.refused(section.items[0]!)) ||
              lists.bare().some((item) => item.id !== ModelPlanStatus.PROVIDER_ID)
            }
          >
            <OffNote label="vxs.settings.models.providers.why.label" why="vxs.settings.models.providers.why" />
          </Show>
          <div data-part="cards">
            <For
              each={lists.providers().map((section) => section.id)}
              fallback={
                <Show when={lists.bare().every((item) => item.id === ModelPlanStatus.PROVIDER_ID)}>
                  <VxsCard data-part="card">
                    <Empty>{ctx.t("vxs.settings.models.providers.none")}</Empty>
                  </VxsCard>
                </Show>
              }
            >
              {/* By id: a new read of the providers keeps a card as the person left it. */}
              {(id, index) => (
                <Show when={lists.providers().find((section) => section.id === id)}>
                  {(section) => (
                    <ProviderCard lists={lists} section={section()} query={query()} first={index() === 0} />
                  )}
                </Show>
              )}
            </For>
            <For each={bare()}>
              {(item) => (
                <VxsCard data-part="card">
                  <Refused item={item} />
                </VxsCard>
              )}
            </For>
          </div>
        </SettingsSection>

        <SettingsSection
          title="vxs.settings.models.local"
          description={ctx.t("vxs.settings.models.local.text")}
          actions={<Go to="local">{ctx.t("vxs.settings.models.local.open")}</Go>}
          body="plain"
        >
          <div data-part="cards">
            <For
              each={lists.servers().map((server) => server.origin)}
              fallback={
                <VxsCard data-part="card">
                  <Empty>{ctx.t("vxs.settings.models.local.none")}</Empty>
                </VxsCard>
              }
            >
              {(origin) => (
                <Show when={lists.servers().find((server) => server.origin === origin)}>
                  {(server) => <ServerCard lists={lists} server={server()} query={query()} reach={reach} />}
                </Show>
              )}
            </For>
          </div>
          <VxsButton
            kind="ghost"
            size={24}
            data-part="add"
            title={ctx.t("vxs.settings.models.local.add.title")}
            onClick={() => ctx.bridge.open.settings("local")}
          >
            <Shape name="plus" size={12} />
            {ctx.t("vxs.settings.models.local.add")}
          </VxsButton>
        </SettingsSection>

        <JobsSection lists={lists} reader={reader} />
      </div>
    </SettingsPage>
  )
}

export default defineSettingsPage({
  ...settingsEntry("models"),
  component: ModelsPage,
  search: [
    {
      section: "vxs.settings.models.codium",
      keywords: ["codium", "plan", "picker", "auto", "usage"],
      visible: () => settingsShown("codiumModels"),
    },
    { section: "vxs.settings.models.providers", keywords: ["api", "key", "custom", "picker", "show", "hide"] },
    { section: "vxs.settings.models.local", keywords: ["server", "offline", "network", "reachable"] },
    {
      section: "vxs.settings.models.jobs",
      keywords: [
        "role",
        "main agent",
        "subagents",
        "judge",
        "vectorscope",
        "review",
        "titles and summaries",
        "deep research",
        "check",
      ],
    },
  ],
})
