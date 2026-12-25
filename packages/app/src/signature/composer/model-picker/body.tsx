// The inside of the Signature model picker (Models board, U24): search, the list and the two rows under it. The popover
// and the dialog (picker.tsx) both draw it; it lives only while one of them is open, so every opening starts fresh. The
// focus stays in the search: the arrow keys move a highlight through the rows, Enter picks, and Enter or Space on a
// section opens or closes it.

import {
  freeModelRegionLabel,
  freeModelTrainingLabel,
  FREE_MODELS_SIGN_IN,
  FREE_MODELS_TITLE,
} from "@vectordevai/core/free-model-choice"
import { ModelPlanStatus } from "@vectordevai/core/model-plan-status"
import { VxsIcon } from "@vectordevai/ui/signature/icon"
import { useParams } from "@solidjs/router"
import {
  createEffect,
  createMemo,
  createSignal,
  createUniqueId,
  For,
  Match,
  onCleanup,
  onMount,
  Show,
  Switch,
  type JSX,
} from "solid-js"
import { useCodiumPurchase } from "@/components/codium-purchase"
import type { ModelSelectorModelState } from "@/components/dialog-select-model"
import { createPointerGuard, useNotZdr, useOffInLocal } from "@/components/model-picker-parts"
import { createPickerCurrent } from "@/components/model-picker-state"
import { pickerGroupLabel } from "@/components/settings-v2/zdr-model"
import { useLanguage } from "@/context/language"
import { usePlatform } from "@/context/platform"
import { useOptionalSDK } from "@/context/sdk"
import { useServerSync } from "@/context/server-sync"
import { hostedServer } from "@/features/local/local-model"
import { popularProviders } from "@/hooks/use-providers"
import { decode64 } from "@/utils/base64"
import {
  brandProviderName,
  codiumBadge,
  contextLabel,
  contextTitle,
  modelAriaLabel,
  modelTitle,
  pickerKeyAction,
  pickerModelKey,
  pickerModelName,
  pickModel,
  readOpenSections,
  writeOpenSections,
  type PickerModel,
} from "@/utils/provider-brand"
import { showToast } from "@/utils/toast"
import { useShellBridge } from "../../frame/shell-bridge"
import type { VxsKey } from "../../i18n"
import { usePickerAccount } from "./account"
import { CheckGlyph, ChevronGlyph, ClearGlyph, NoticeGlyph, PlusGlyph, SearchGlyph, SlidersGlyph } from "./glyphs"
import {
  CONNECT_KEY,
  entryNavigation,
  firstSentence,
  fixedEntries,
  groupOf,
  groupOpen,
  isLocked,
  keyedProviders,
  lowerContext,
  MANAGE_KEY,
  offRows,
  pickerEntries,
  pickerGroups,
  pickerRecents,
  PLANS_KEY,
  routes,
  SIGN_IN_KEY,
  toggleGroup,
  type OffRow,
  type PickerEntry,
  type PickerGroup,
} from "./sections"
import { useFreeLimit, useModelSource } from "./source"
import { dropStrayClicks } from "./stray-click"

export type ModelPickerBodyProps = {
  model: ModelSelectorModelState
  /** Only this provider's models. */
  provider?: string
  /** The host's own list, such as an external agent's models: its order, always open, nothing to connect. */
  fixed?: boolean
  /** The shortcut that opens this picker, drawn in the search field. */
  keys?: string
  /** The folder whose models these are, when one is open. */
  directory: () => string | undefined
  /** Read by the picker's host, not here: a first read holds back the page around it until the engine has answered. */
  zdr: ReturnType<typeof useNotZdr>
  /** Opens a dialog from the picker. */
  show: (element: () => JSX.Element) => Promise<void>
  /** Closes the picker and runs `next` once it has gone. */
  leave: (next: () => void) => void
  onEscape: () => void
  /** After a model was picked. */
  onPicked?: () => void
}

type EntryOf<K extends PickerEntry["kind"]> = Extract<PickerEntry, { kind: K }>

/** The open session's or draft's folder. Settings and the sidebar draw a picker outside one. */
export function usePickerDirectory() {
  const params = useParams()
  const sdk = useOptionalSDK()
  return () => sdk?.().directory ?? decode64(params.dir)
}

export function ModelPickerBody(props: ModelPickerBodyProps) {
  const language = useLanguage()
  const platform = usePlatform()
  const serverSync = useServerSync()
  const codiumPlans = useCodiumPurchase()
  const directory = () => props.directory()
  const uid = createUniqueId()
  // Read once, so what a search or a row says about a model's age cannot change while the picker is open.
  const now = Date.now()
  const pointerMoved = createPointerGuard()
  const [search, setSearch] = createSignal("")
  const [picked, setPicked] = createSignal("")
  // How the highlight got where it is. At rest none shows, as on the board, and Enter picks the current model.
  const [nav, setNav] = createSignal<"rest" | "pointer" | "key">("rest")
  const [stored, setStored] = createSignal<ReadonlySet<string>>(readOpenSections())
  const [expanded, setExpanded] = createSignal<ReadonlySet<string>>(new Set())
  const refs: { root?: HTMLDivElement; search?: HTMLInputElement } = {}

  // Account models can arrive after the list was first read; opening the picker reads it again (as today's does).
  onMount(() => {
    if (!props.fixed) void serverSync().refreshProviders()
  })

  const catalog = createMemo(() => {
    const dir = directory()
    const child = dir ? serverSync().child(dir)[0] : undefined
    return child ? child.provider : serverSync().data.provider
  })
  const failed = () => {
    const dir = directory()
    return !props.fixed && !!dir && !serverSync().child(dir)[0].provider_loaded
  }
  const loading = () => {
    const dir = directory()
    return !props.fixed && !!dir && !serverSync().child(dir)[0].provider_ready
  }
  const server = (model: PickerModel) => {
    if (props.fixed) return undefined
    return hostedServer(catalog().hosted, { providerID: model.provider.id, modelID: model.id })
  }
  const sources = useModelSource(server)

  // An installed agent's models are its own, and no engine list has them.
  const allowed = (item: PickerModel) => props.fixed || !props.zdr.refuses(item)
  const models = createMemo(() =>
    props.model
      .list()
      .filter((item) => props.model.visible({ modelID: item.id, providerID: item.provider.id }))
      .filter((item) => (props.provider ? item.provider.id === props.provider : true))
      .filter(allowed),
  )
  const chosen = () => {
    const item = props.model.current()
    return item && allowed(item) ? item : undefined
  }
  const current = createPickerCurrent(chosen)
  const account = usePickerAccount()
  const off = useOffInLocal(directory)
  const searching = () => search().trim() !== ""
  const keyed = createMemo(() => keyedProviders(models()))
  const groups = createMemo(() =>
    pickerGroups({
      models: models(),
      term: search(),
      now,
      popular: popularProviders,
      hosted: (model) => !!server(model),
    }),
  )
  const limited = useFreeLimit(directory, () => now)
  // Above `entries`, which runs at once.
  const offEntries = () =>
    pickerEntries({
      groups: [],
      searching: false,
      recents: [],
      isOpen: (id, first) => groupOpen(stored(), id, first),
      expanded: expanded(),
      offPlan: false,
      signIn: false,
      limited: false,
      off: offRows(off()),
      zdr: [],
    })
  const entries = createMemo((): PickerEntry[] => {
    if (props.fixed) {
      const list = fixedEntries({
        models: models(),
        term: search(),
        now,
        current: current(),
        recent: props.model.recent?.(),
      })
      if (searching() || off().length === 0) return list
      return [...list, ...offEntries()]
    }
    const local = off().length > 0
    return pickerEntries({
      groups: groups(),
      searching: searching(),
      current: chosen(),
      recents: pickerRecents(models(), props.model.recent?.(), current()),
      isOpen: (id, first) => groupOpen(stored(), id, first),
      expanded: expanded(),
      // Vector Local keeps both of Vector's services off, so neither a plan nor signing in would bring a model.
      offPlan: account().offPlan && !local && !props.provider,
      signIn: account().signedOut && !local && !props.provider && !groups().some((group) => group.id === "free"),
      limited: limited(),
      off: offRows(off()),
      withheld: props.model
        .withheld?.()
        .map((item) => ({ id: item.id, kind: "other", name: item.name, reasons: [item] })),
      zdr: props.zdr.rows(),
    })
  })
  const byKey = createMemo(() => new Map(entries().map((entry) => [entry.key, entry])))
  const order = createMemo(() => entries().map((entry) => entry.key))
  const navigation = createMemo(() => entryNavigation(entries(), props.fixed ? [] : [CONNECT_KEY, MANAGE_KEY]))
  // Where the highlight rests: where it was left, else the current model's first row, else the first row of all. A search
  // that finds nothing has none, so Enter does not open what stands under the list.
  const active = createMemo(() => {
    const keys = navigation().keys
    if (keys.includes(picked())) return picked()
    if (searching()) return keys.find((key) => byKey().has(key)) ?? ""
    const row = entries().find((entry) => entry.kind === "model" && pickerModelKey(entry.item) === current())
    return row?.key ?? keys[0] ?? ""
  })
  const rowID = (key: string) => `${uid}-${encodeURIComponent(key)}`
  const reveal = () =>
    queueMicrotask(() => document.getElementById(rowID(active()))?.scrollIntoView({ block: "nearest" }))
  const moveTo = (key: string) => {
    setPicked(key)
    reveal()
  }

  const pick = (item: PickerModel) => {
    if (isLocked(item)) return plans()
    props.leave(() => {
      pickModel(item, {
        set: (chosen) => props.model.set({ modelID: chosen.id, providerID: chosen.provider.id }, { recent: true }),
        plans: codiumPlans,
      })
      props.onPicked?.()
    })
  }
  const plans = () => props.leave(() => void codiumPlans())
  const signIn = () =>
    props.leave(() => {
      // One that waits in the browser is shown where it waits; starting again would end it.
      if (account().signing) return useShellBridge().open.account()
      void platform.vectorAccount?.start().catch(() =>
        showToast({
          variant: "error",
          title: language.t("vxs.models.signIn.failed"),
          description: language.t("vxs.models.signIn.retry"),
        }),
      )
    })
  const connect = () =>
    props.leave(() => {
      void import("../../screens/onboarding/dialog-connect").then((module) =>
        props.show(() => <module.DialogConnectModel directory={directory() ? directory : undefined} />),
      )
    })
  const manage = () =>
    props.leave(() => {
      void import("@/components/dialog-manage-models").then((module) =>
        props.show(() => <module.DialogManageModelsV2 />),
      )
    })
  const toggle = (entry: PickerEntry) => {
    if (entry.kind === "head") {
      const next = toggleGroup(stored(), entry.id, entry.open)
      setStored(next)
      writeOpenSections(next)
    }
    if (entry.kind === "more" || entry.kind === "off") {
      const next = new Set(expanded())
      if (!next.delete(entry.key)) next.add(entry.key)
      setExpanded(next)
    }
    moveTo(entry.key)
  }
  const run = (key: string) => {
    if (key === CONNECT_KEY) return connect()
    if (key === MANAGE_KEY) return manage()
    if (key === PLANS_KEY) return plans()
    if (key === SIGN_IN_KEY) return signIn()
    const entry = byKey().get(key)
    if (entry?.kind === "model") return pick(entry.item)
    if (entry?.kind === "zdr") {
      const row = props.zdr.rows()[entry.index]
      if (row?.agreement) props.leave(() => props.zdr.agreement(row, undefined, props.show))
    }
  }

  const onKeyDown = (event: KeyboardEvent) => {
    // Tab goes on to the buttons beside the rows and under the list; the popover keeps it inside.
    if (event.key === "Tab") return
    const typing = event.target === refs.search
    if (typing) event.stopPropagation()
    // The keys of a word an input method is still writing are its own: Escape drops the word, not the picker.
    if (event.isComposing) return
    if (event.key === "Escape") {
      event.preventDefault()
      event.stopPropagation()
      props.onEscape()
      return
    }
    if (event.altKey || event.metaKey || event.ctrlKey) return
    const arrow = event.key === "ArrowDown" || event.key === "ArrowUp"
    // After a press on a caption the list has the focus. A letter typed there goes to the search, not to the message
    // box, where the chat page sends it. A button keeps its keys.
    const text = event.key.length === 1 || event.key === "Backspace"
    if (!typing && text && !(event.target instanceof HTMLButtonElement)) {
      event.stopPropagation()
      refs.search?.focus()
      return
    }
    if (!typing && !arrow) return
    const action =
      event.key === "ArrowDown" && !active() && navigation().keys.length > 0
        ? { move: navigation().keys[0] }
        : pickerKeyAction(event, navigation(), active())
    if (!action) return
    event.preventDefault()
    event.stopPropagation()
    if ("move" in action) {
      if (!typing) refs.search?.focus({ preventScroll: true })
      setNav("key")
      moveTo(action.move)
      return
    }
    if ("toggle" in action) {
      const entry = byKey().get(action.toggle)
      if (entry) toggle(entry)
      return
    }
    run(action.select)
  }
  const onMouseMove = (event: MouseEvent) => {
    if (!pointerMoved(event) || !(event.target instanceof Element)) return
    const key = event.target.closest<HTMLElement>("[data-option-key]")?.dataset.optionKey
    if (!key) return onMouseLeave()
    setNav("pointer")
    setPicked(key)
  }
  // Enter never takes a row the pointer has left: it is the first match of a search again, or the current model. A row
  // the arrow keys reached stays.
  const onMouseLeave = () => {
    if (nav() !== "pointer") return
    setNav(searching() && document.activeElement === refs.search ? "key" : "rest")
    setPicked("")
  }
  // A press on a row or a button leaves the focus in the search, so typing and the arrow keys still drive the list.
  const onMouseDown = (event: MouseEvent) => {
    if (event.target instanceof Element && event.target.closest("button")) event.preventDefault()
  }
  onMount(() => {
    const root = refs.root
    if (!root) return
    const surface = root.closest<HTMLElement>('[role="dialog"]') ?? root
    // Bound to the element itself: Solid's own handlers run at the document, after the app's shortcuts could have.
    surface.addEventListener("keydown", onKeyDown)
    root.addEventListener("mousedown", onMouseDown)
    dropStrayClicks(root)
    onCleanup(() => {
      surface.removeEventListener("keydown", onKeyDown)
      root.removeEventListener("mousedown", onMouseDown)
    })
  })
  createEffect(() => {
    setPicked("")
    // While searching, Enter takes the first match: it is highlighted, as in today's picker.
    setNav(searching() ? "key" : "rest")
    refs.root?.querySelector('[data-slot="list"]')?.scrollTo({ top: 0 })
  })

  const count = (label: string, value: number) =>
    value === 1
      ? language.t("vxs.models.count.one", { label })
      : language.t("vxs.models.count", { label, count: value })
  const groupLabel = (group: PickerGroup) => {
    if (group.provider) return group.provider
    if (group.id === "free") return FREE_MODELS_TITLE
    return language.t(`vxs.models.group.${group.id}` as VxsKey)
  }
  const captionLabel = (of: EntryOf<"caption">["of"]) => {
    if (of === "current") return language.t("vxs.models.current")
    if (of === "recent") return language.t("vxs.models.recent")
    return "group" in of ? groupLabel(of.group) : of.label
  }
  const head = (entry: EntryOf<"head">) => {
    if (entry.id === "off")
      return {
        label: language.t("vxs.models.off", { count: entry.count }),
        aria: language.t("vxs.models.off.aria", { count: entry.count }),
      }
    if (entry.id === "withheld")
      return {
        label: language.t("vxs.models.withheld", { count: entry.count }),
        aria: language.t("vxs.models.withheld.aria", { count: entry.count }),
      }
    if (entry.id === "zdr" || !entry.group)
      return { label: pickerGroupLabel(entry.count), aria: pickerGroupLabel(entry.count) }
    const label = groupLabel(entry.group)
    const { plan, left } = account()
    if (entry.id !== "codium" || !plan) return { label, meta: String(entry.count), aria: count(label, entry.count) }
    if (left === undefined)
      return {
        label,
        meta: language.t("vxs.models.plan", { plan }),
        aria: language.t("vxs.models.plan.aria", { plan }),
      }
    return {
      label,
      meta: language.t("vxs.models.plan.left", { plan, left }),
      aria: language.t("vxs.models.plan.left.aria", { plan, left }),
    }
  }

  // The word after a model's name. In Current and Recently used it says where the model comes from; in a section that
  // mixes providers it names the provider, and in Vector Local the server when two of them have the same model.
  const tag = (entry: EntryOf<"model">) => {
    const model = entry.item
    const listing = codiumBadge(model)
    if (listing)
      return isLocked(model) && !model.codium?.locked?.previewUntil ? model.codium!.locked!.name : listing.label
    if (entry.place === "current" || entry.place === "recent") {
      if (props.fixed || freeModelTrainingLabel(model) || routes(model)) return undefined
      return sources.source(groupOf(model, { hosted: (item) => !!server(item), keyed: keyed() }), model)
    }
    const group = entry.group
    if (!group) return undefined
    if (group.id === "local") {
      const same = group.whole.filter((item) => pickerModelName(item) === pickerModelName(model))
      return same.length > 1 ? sources.serverName(model) : undefined
    }
    if (group.id !== "key" && group.id !== "custom") return undefined
    return group.whole.some((item) => item.provider.id !== model.provider.id)
      ? sources.source("provider:", model)
      : undefined
  }
  const second = (entry: EntryOf<"model">) => {
    const kind = routes(entry.item)
    if (kind === "codium" && entry.place === "current") return language.t("vxs.models.auto.codium")
    if (kind === "free") return language.t("vxs.models.auto.free")
  }
  // Today's words about a model, with the size of its context as the board writes it: "200k context".
  const sized = (text: string, model: PickerModel, from: string) =>
    from ? text.replace(from, language.t("vxs.models.context", { size: shortContext(model) })) : text
  const spoken = (entry: EntryOf<"model">) => {
    const name = sources.serverName(entry.item)
    return [
      sized(modelAriaLabel(entry.item, now), entry.item, `${contextLabel(entry.item.limit?.context)} context`),
      name ? language.t("vxs.models.server.aria", { server: name }) : "",
      pickerModelKey(entry.item) === current() ? language.t("vxs.models.current.aria") : "",
    ]
      .filter(Boolean)
      .join(", ")
  }

  const stop = (key: string) => ({
    id: rowID(key),
    "data-option-key": key,
    "data-active": active() === key ? "" : undefined,
  })

  return (
    <div ref={refs.root} data-slot="picker" data-nav={nav()} onMouseMove={onMouseMove} onMouseLeave={onMouseLeave}>
      <div data-slot="search">
        <span data-slot="glyph" aria-hidden="true">
          <SearchGlyph />
        </span>
        <input
          ref={refs.search}
          type="text"
          aria-label={language.t("vxs.models.search")}
          aria-controls={`${uid}-list`}
          aria-activedescendant={active() ? rowID(active()) : undefined}
          autocomplete="off"
          autocorrect="off"
          autocapitalize="off"
          spellcheck={false}
          autofocus
          placeholder={language.t("vxs.models.search")}
          value={search()}
          onInput={(event) => setSearch(event.currentTarget.value)}
          // Enter only works from here, so the row it would take is only highlighted while the focus is here.
          onFocus={() => setNav(picked() || searching() ? "key" : "rest")}
          onBlur={() => nav() === "key" && setNav("rest")}
        />
        <Show when={props.keys}>
          <span data-slot="keys" aria-hidden="true">
            {props.keys}
          </span>
        </Show>
        <Show when={search()}>
          <button
            type="button"
            data-slot="clear"
            aria-label={language.t("vxs.models.clear")}
            onClick={() => {
              setSearch("")
              refs.search?.focus()
            }}
          >
            <ClearGlyph />
          </button>
        </Show>
      </div>
      {/* A list that scrolls would otherwise be a stop of Tab by itself. */}
      <div data-slot="list" id={`${uid}-list`} tabIndex={-1}>
        <For each={order()}>
          {(key) => {
            // A row that is going away keeps its last content until it is gone.
            const entry = createMemo<PickerEntry>((last) => byKey().get(key) ?? last!)
            const as =
              <K extends PickerEntry["kind"]>(kind: K) =>
              () =>
                entry().kind === kind ? (entry() as EntryOf<K>) : undefined
            return (
              <Switch>
                <Match when={as("caption")()}>
                  {(item) => <div data-slot="caption">{captionLabel(item().of)}</div>}
                </Match>
                <Match when={as("head")()}>
                  {(item) => (
                    <button
                      type="button"
                      tabIndex={-1}
                      {...stop(key)}
                      data-slot="head"
                      data-group={item().id}
                      aria-expanded={item().open}
                      aria-label={head(item()).aria}
                      onClick={() => toggle(item())}
                    >
                      <span data-slot="glyph" aria-hidden="true">
                        <Show when={item().group} fallback={<VxsIcon name="lock" size={14} />}>
                          <Mark />
                        </Show>
                      </span>
                      <span data-slot="name">{head(item()).label}</span>
                      <span data-slot="meta">{head(item()).meta}</span>
                      <span data-slot="chevron" data-open={item().open ? "" : undefined} aria-hidden="true">
                        <ChevronGlyph />
                      </span>
                    </button>
                  )}
                </Match>
                <Match when={as("model")()}>
                  {(item) => (
                    <Show
                      when={isLocked(item().item)}
                      fallback={
                        <button
                          type="button"
                          tabIndex={-1}
                          {...stop(key)}
                          data-slot="row"
                          data-place={item().place}
                          aria-pressed={pickerModelKey(item().item) === current()}
                          aria-label={spoken(item())}
                          title={sized(modelTitle(item().item), item().item, contextTitle(item().item.limit?.context))}
                          onClick={() => pick(item().item)}
                        >
                          <span data-slot="glyph" aria-hidden="true">
                            <Show when={item().place === "current" || item().place === "recent"}>
                              <Mark />
                            </Show>
                          </span>
                          <span data-slot="lines">
                            <span data-slot="line">
                              <span data-slot="name">{pickerModelName(item().item)}</span>
                              <Tag text={tag(item())} />
                              <Tag text={freeModelTrainingLabel(item().item)} tone="needs" />
                              <Tag text={freeModelRegionLabel(item().item)} />
                              <span data-slot="space" />
                              {/* The board's rows with this tag have no size: the name needs the room. The title says it. */}
                              <Show when={!freeModelTrainingLabel(item().item)}>
                                <Context model={item().item} />
                              </Show>
                              <span
                                data-slot="check"
                                data-on={pickerModelKey(item().item) === current() ? "" : undefined}
                                aria-hidden="true"
                              >
                                <CheckGlyph />
                              </span>
                            </span>
                            <Show when={second(item())}>{(text) => <span data-slot="about">{text()}</span>}</Show>
                          </span>
                        </button>
                      }
                    >
                      <LockedRow
                        model={item().item}
                        tag={tag(item())}
                        current={pickerModelKey(item().item) === current()}
                        stop={stop(key)}
                        onPlans={plans}
                      />
                    </Show>
                  )}
                </Match>
                <Match when={as("more")()}>
                  {(item) => (
                    <button
                      type="button"
                      tabIndex={-1}
                      {...stop(key)}
                      data-slot="more"
                      aria-expanded={item().open}
                      onClick={() => toggle(item())}
                    >
                      {item().open
                        ? language.t("vxs.models.fewer")
                        : language.t("vxs.models.more", { count: item().count })}
                    </button>
                  )}
                </Match>
                <Match when={as("note")()}>
                  <div data-slot="note">{language.t("vxs.models.free.note")}</div>
                </Match>
                <Match when={as("limit")()}>
                  <div data-slot="notice" role="status">
                    <span data-slot="mark" aria-hidden="true">
                      <NoticeGlyph />
                    </span>
                    <span>{language.t("vxs.models.free.limit")}</span>
                  </div>
                </Match>
                <Match when={as("plan")()}>
                  {(item) => (
                    <div data-slot="plan">
                      <span data-slot="glyph" aria-hidden="true">
                        <Mark />
                      </span>
                      <Show
                        when={item().action === "plans"}
                        fallback={
                          <>
                            <span data-slot="name">{FREE_MODELS_SIGN_IN}</span>
                            <Quiet stop={stop(key)} label={language.t("vxs.models.signIn.aria")} onClick={signIn}>
                              {language.t("vxs.models.signIn")}
                            </Quiet>
                          </>
                        }
                      >
                        <span data-slot="name">
                          {language.t("vxs.models.group.codium")}
                          <span data-slot="quiet">{language.t("vxs.models.offPlan")}</span>
                        </span>
                        <Quiet stop={stop(key)} label={language.t("vxs.models.offPlan.aria")} onClick={plans}>
                          {language.t("vxs.models.offPlan.action")}
                        </Quiet>
                      </Show>
                    </div>
                  )}
                </Match>
                <Match when={as("off")()}>
                  {(item) => (
                    <OffItem row={item().row} open={item().open} stop={stop(key)} onToggle={() => toggle(item())} />
                  )}
                </Match>
                <Match when={as("zdr")()}>
                  {(item) => (
                    <Show when={props.zdr.rows()[item().index]}>
                      {(row) => (
                        <button
                          type="button"
                          tabIndex={-1}
                          {...stop(key)}
                          data-slot="row"
                          data-off=""
                          aria-disabled={!item().agreement}
                          onClick={() => run(key)}
                        >
                          <span data-slot="glyph" aria-hidden="true" />
                          <span data-slot="lines">
                            <span data-slot="line">
                              <span data-slot="name">{row().name}</span>
                              <Tag text={row().short} />
                            </span>
                            <Show when={row().caption}>{(text) => <span data-slot="about">{text()}</span>}</Show>
                          </span>
                        </button>
                      )}
                    </Show>
                  )}
                </Match>
                <Match when={as("empty")()}>
                  {(item) => (
                    <Show
                      when={item().none}
                      fallback={
                        <div data-slot="empty" role="status">
                          {language.t("dialog.model.empty")}
                        </div>
                      }
                    >
                      <div data-slot="empty">
                        <Show when={!loading()} fallback={language.t("vxs.models.loading")}>
                          <Show when={!failed()} fallback={language.t("vxs.models.failed")}>
                            {language.t("vxs.models.none")}
                            <Show when={!props.fixed}>
                              <br />
                              {language.t("vxs.models.none.hint")}
                            </Show>
                          </Show>
                        </Show>
                      </div>
                    </Show>
                  )}
                </Match>
              </Switch>
            )
          }}
        </For>
      </div>
      <Show when={!props.fixed}>
        <div data-slot="footer">
          <button type="button" {...stop(CONNECT_KEY)} data-slot="action" aria-haspopup="dialog" onClick={connect}>
            <span data-slot="glyph" aria-hidden="true">
              <PlusGlyph />
            </span>
            <span data-slot="name">{language.t("vxs.models.connect")}</span>
          </button>
          <button type="button" {...stop(MANAGE_KEY)} data-slot="action" aria-haspopup="dialog" onClick={manage}>
            <span data-slot="glyph" aria-hidden="true">
              <SlidersGlyph />
            </span>
            <span data-slot="name">{language.t("vxs.models.manage")}</span>
          </button>
        </div>
      </Show>
    </div>
  )
}

const Mark = () => (
  <span data-slot="mark">
    <VxsIcon name="generic-provider" size={14} />
  </span>
)

const Tag = (props: { text?: string; tone?: "needs" }) => (
  <Show when={props.text}>
    <span data-slot="tag" data-tone={props.tone}>
      {props.text}
    </span>
  </Show>
)

const shortContext = (model: PickerModel) => lowerContext(contextLabel(model.limit?.context))
const Context = (props: { model: PickerModel }) => (
  <Show when={shortContext(props.model)}>{(size) => <span data-slot="context">{size()}</span>}</Show>
)

/** The board's small quiet button at the end of a row: 20 px drawn inside a 24 px press area. */
const Quiet = (props: {
  label: string
  title?: string
  expanded?: boolean
  /** What makes it a stop of the arrow keys. */
  stop?: Stop
  onClick: () => void
  children: JSX.Element
}) => (
  <button
    type="button"
    {...props.stop}
    data-slot="button"
    aria-label={props.label}
    aria-expanded={props.expanded}
    title={props.title}
    onClick={() => props.onClick()}
  >
    <span>{props.children}</span>
  </button>
)

type Stop = Record<string, string | undefined>

/** A Codium model the plan does not include: a press opens the plans, and Upgrade says so on hover or focus. */
function LockedRow(props: { model: PickerModel; tag?: string; current: boolean; stop: Stop; onPlans: () => void }) {
  const language = useLanguage()
  const words = () => ({ name: pickerModelName(props.model), plan: props.model.codium?.locked?.name ?? "" })
  // A preview says which plan has it for now, in the listing's own words.
  const preview = () =>
    props.model.codium?.locked?.previewUntil ? ModelPlanStatus.listingBadge(props.model.codium) : undefined
  const size = () => shortContext(props.model)
  return (
    <div data-slot="locked" data-active={props.stop["data-active"]}>
      <button
        type="button"
        tabIndex={-1}
        {...props.stop}
        data-slot="row"
        aria-label={[
          words().name,
          preview()?.title ?? language.t("vxs.models.locked.aria", words()),
          size() ? language.t("vxs.models.context", { size: size() }) : "",
          props.current ? language.t("vxs.models.current.aria") : "",
        ]
          .filter(Boolean)
          .join(", ")}
        title={preview() ? `${words().name} · ${preview()!.title}` : language.t("vxs.models.locked.title", words())}
        onClick={() => props.onPlans()}
      >
        <span data-slot="glyph" aria-hidden="true" />
        <span data-slot="name">{words().name}</span>
        <Tag text={props.tag} />
        <span data-slot="space" />
        <Context model={props.model} />
        <span data-slot="check" data-on={props.current ? "" : undefined} aria-hidden="true">
          <CheckGlyph />
        </span>
      </button>
      <Quiet
        label={language.t("vxs.models.upgrade.aria", words())}
        title={language.t("vxs.models.upgrade.title")}
        onClick={props.onPlans}
      >
        {language.t("vxs.models.upgrade")}
      </Quiet>
    </div>
  )
}

/** One of the things Vector Local keeps off, with the reason behind Why. */
function OffItem(props: { row: OffRow; open: boolean; stop: Stop; onToggle: () => void }) {
  const language = useLanguage()
  const name = () => {
    if (props.row.kind === "other") return props.row.name
    if (props.row.kind === "free") return FREE_MODELS_TITLE
    return language.t(`vxs.models.group.${props.row.kind}`)
  }
  const about = () =>
    props.row.kind === "other"
      ? firstSentence(props.row.reasons[0]?.why ?? "")
      : language.t(`vxs.models.off.${props.row.kind}`)
  return (
    <div data-slot="off">
      <div data-slot="off-row">
        <span data-slot="glyph" aria-hidden="true" />
        <span data-slot="lines">
          <span data-slot="name">{name()}</span>
          <span data-slot="about">{about()}</span>
        </span>
        <Quiet
          stop={props.stop}
          label={language.t("vxs.models.off.why.aria", { name: name() })}
          expanded={props.open}
          onClick={props.onToggle}
        >
          {language.t("vxs.models.off.why")}
        </Quiet>
      </div>
      <Show when={props.open}>
        <div data-slot="why">
          <Show when={props.row.kind !== "other"}>
            <p>{language.t(`vxs.models.off.${props.row.kind as "codium" | "free" | "key"}.why`)}</p>
          </Show>
          <For each={props.row.reasons}>
            {(item) => <p>{props.row.kind === "key" ? `${item.name}: ${item.why}` : item.why}</p>}
          </For>
        </div>
      </Show>
    </div>
  )
}
