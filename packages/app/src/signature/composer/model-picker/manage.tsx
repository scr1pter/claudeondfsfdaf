// Manage models in the Signature look (Models board, view=manage; U24B): the picker's sections as boxes that open, and a
// switch for each model. Which models there are, the search and what a switch does are today's
// (components/manage-models-parts.tsx); how they are grouped is manage-groups.ts.

import { Dialog } from "@kobalte/core/dialog"
import { FREE_MODELS_TITLE, freeModelRegionLabel, freeModelTrainingLabel } from "@vectordevai/core/free-model-choice"
import { useDialog } from "@vectordevai/ui/context/dialog"
import { VxsIcon } from "@vectordevai/ui/signature/icon"
import { VxsButton } from "@vectordevai/ui/signature/recipes/button"
import { VxsDialogBody, VxsDialogHeader } from "@vectordevai/ui/signature/recipes/dialog"
import { VxsSwitch } from "@vectordevai/ui/signature/recipes/switch"
import { batch, createMemo, createSignal, For, onMount, Show } from "solid-js"
import { useManageModels } from "@/components/manage-models-parts"
import { useOffInLocal } from "@/components/model-picker-parts"
import { useLanguage } from "@/context/language"
import { useServerSync } from "@/context/server-sync"
import { hostedServer } from "@/features/local/local-model"
import { popularProviders, useProviders } from "@/hooks/use-providers"
import {
  brandProviderName,
  codiumBadge,
  contextLabel,
  isHiddenProvider,
  matchRank,
  pickerModelKey,
  pickerModelName,
  type PickerModel,
} from "@/utils/provider-brand"
import type { VxsKey } from "../../i18n"
import { ChevronGlyph, ClearGlyph, SearchGlyph } from "./glyphs"
import { firstOpen, manageGroups, modelSwitch, unusable, type ManageGroup, type ManagePart } from "./manage-groups"
import { isLocked, lowerContext, routes } from "./sections"
import { dropStrayClicks } from "./stray-click"

export function SignatureManageModels() {
  const language = useLanguage()
  const dialog = useDialog()
  const manage = useManageModels()
  const providers = useProviders(manage.directory)
  const off = useOffInLocal(manage.directory)
  const sync = useServerSync()
  const refs: { search?: HTMLInputElement } = {}
  // Read once, so the order of models by age cannot change while the dialog is open.
  const now = Date.now()
  const searching = () => manage.search.filter().trim() !== ""

  // As the picker does when it opens: models can have arrived, or the last read failed, since the list was read.
  onMount(() => void sync().refreshProviders())

  // With Vector Local on, the providers it keeps off stay listed, each said to be off.
  const refused = createMemo(() => {
    const all = providers.all()
    return off().flatMap((item): PickerModel[] => {
      const provider = all.get(item.id)
      if (!provider || isHiddenProvider(provider.id, provider)) return []
      // Named as context/models.tsx names the models that are on.
      return Object.values(provider.models).map((model) => ({
        ...model,
        name: model.name.replace("(latest)", "").trim(),
        provider,
      }))
    })
  })
  const refusedKeys = createMemo(() => new Set(refused().map(pickerModelKey)))
  const isOff = (model: PickerModel) => refusedKeys().has(pickerModelKey(model))
  const server = (model: PickerModel) =>
    hostedServer(providers.hosted(), { providerID: model.provider.id, modelID: model.id })

  const list = (found?: ReadonlySet<string>) =>
    manageGroups<PickerModel>({
      models: [...manage.list(), ...refused()],
      found,
      now,
      popular: popularProviders,
      hosted: (model) => !!server(model),
    })
  const whole = createMemo(() => list())
  const groups = createMemo(() => {
    if (!searching()) return whole()
    const term = manage.search.filter().trim().toLowerCase()
    const kept = refused().filter((model) => matchRank(model, term, now, pickerModelName(model)) !== undefined)
    // Today's search knows a model by its own name only, which is not always the one its row shows ("Auto (free)").
    const shown = manage.list().filter((model) => pickerModelName(model).toLowerCase().includes(term))
    return list(new Set([...manage.search.flat(), ...shown, ...kept].map(pickerModelKey)))
  })
  const byID = createMemo(() => new Map(groups().map((group) => [group.id, group])))
  // The first section opens by itself; what the person opens or closes stands above that. A search opens all it finds.
  const [toggled, setToggled] = createSignal<ReadonlyMap<string, boolean>>(new Map())
  const [closed, setClosed] = createSignal<ReadonlySet<string>>(new Set())
  const [expanded, setExpanded] = createSignal<ReadonlySet<string>>(new Set())
  const isOpen = (id: string) =>
    searching() ? !closed().has(id) : (toggled().get(id) ?? id === firstOpen(whole(), isOff))
  const toggle = (id: string) => {
    if (searching()) return void setClosed((set) => flip(set, id))
    setToggled((map) => new Map(map).set(id, !isOpen(id)))
  }
  const find = (text: string) => {
    setClosed(new Set<string>())
    manage.search.onInput(text)
  }

  // Why there is nothing to list: the engine's own list is late, could not be read, or holds nothing to use. Without a
  // folder only the server's list says so, and that one is empty after a failure: an engine always names providers.
  // (A query made here would never see it: dialogs run under another QueryClient than the server's.)
  const empty = () => {
    const dir = manage.directory()
    const child = dir ? sync().child(dir)[0] : undefined
    if (child ? !child.provider_ready : !sync().data.ready) return language.t("vxs.manage.loading")
    if (child ? !child.provider_loaded : sync().data.provider.all.size === 0) return language.t("vxs.manage.failed")
    return language.t("vxs.manage.none")
  }

  const label = (group: ManageGroup) => {
    if (group.provider) return group.provider
    if (group.id === "free") return FREE_MODELS_TITLE
    return language.t(`vxs.models.group.${group.id}` as VxsKey)
  }
  const nameOf = (provider: PickerModel["provider"]) => brandProviderName(provider.id, provider.name)
  const count = (models: readonly PickerModel[]) =>
    language.t("vxs.manage.count", { shown: models.filter(manage.visible).length, count: models.length })

  // On Vector Local, the server the model is on: that section holds the models of all of them.
  const tag = (group: ManageGroup, model: PickerModel) => {
    if (routes(model) === "codium") return language.t("vxs.manage.default")
    if (isLocked(model)) return model.codium?.locked?.name
    if (codiumBadge(model)) return codiumBadge(model)!.label
    if (group.id !== "local") return undefined
    const found = server(model)
    if (found?.local) return language.t("vxs.models.server.here")
    if (found) return URL.canParse(found.origin) ? new URL(found.origin).hostname : found.origin
    return nameOf(model.provider)
  }

  const Row = (props: { group: ManageGroup; model: PickerModel }) => {
    const name = () => pickerModelName(props.model)
    // Every write makes all rows look their model up again; only a row whose answer changed is drawn again.
    const visible = createMemo(() => manage.visible(props.model))
    const state = createMemo(() => modelSwitch(props.model, { visible: visible(), off: isOff(props.model) }))
    const context = () => contextLabel(props.model.limit?.context)
    const note = () => {
      const why = unusable(props.model)
      if (why) return language.t(`vxs.manage.${why}`)
      return isLocked(props.model) ? language.t("vxs.manage.plan") : undefined
    }
    const kept = () => {
      const why = state().kept
      if (why === "plan") return language.t("vxs.manage.plan")
      if (why === "local") return language.t("vxs.manage.off")
      if (why === "embed") return language.t("vxs.manage.chat.title")
      return why && language.t(`vxs.manage.${why}.title`)
    }
    return (
      <div data-slot="row" data-model={pickerModelKey(props.model)}>
        <span data-slot="name" title={name()}>
          {name()}
        </span>
        <Tag text={tag(props.group, props.model)} />
        <Tag text={freeModelTrainingLabel(props.model)} tone="needs" />
        <Tag text={freeModelRegionLabel(props.model)} />
        <Show when={context()}>
          {(size) => (
            <span data-slot="context">{language.t("vxs.manage.context", { size: lowerContext(size()) })}</span>
          )}
        </Show>
        <span data-slot="space" />
        <Show when={note()}>{(text) => <span data-slot="note">{text()}</span>}</Show>
        <span data-slot="switch" title={kept()}>
          <VxsSwitch
            checked={state().on}
            disabled={!!state().kept}
            onChange={(on: boolean) => manage.setModelVisibility(props.model, on)}
            ariaLabel={language.t("vxs.manage.show", { name: name() })}
          />
        </span>
      </div>
    )
  }

  /** Turns the models of a section, or of one provider in it. Left out where Vector Local keeps all of them off. */
  const AllSwitch = (props: { name: string; models: readonly PickerModel[] }) => {
    const own = createMemo(() => props.models.filter((model) => !isOff(model)))
    const listed = createMemo(() => own().filter((model) => !unusable(model)))
    return (
      <Show when={listed().length}>
        <span data-slot="switch" data-all="" title={language.t("vxs.manage.all.title")}>
          <VxsSwitch
            checked={listed().every(manage.visible)}
            onChange={(on: boolean) => batch(() => own().forEach((model) => manage.setModelVisibility(model, on)))}
            ariaLabel={language.t("vxs.manage.all", { name: props.name })}
          />
        </span>
      </Show>
    )
  }

  const Part = (props: { group: ManageGroup; part: ManagePart }) => {
    const all = () => expanded().has(props.part.id)
    const rows = createMemo(
      () =>
        new Map(
          [...props.part.first, ...(all() ? props.part.more : []), ...props.part.last].map((model) => [
            pickerModelKey(model),
            model,
          ]),
        ),
    )
    return (
      <>
        <Show when={props.part.provider}>
          {(provider) => (
            <div data-slot="provider">
              <span data-slot="name" title={nameOf(provider())}>
                {nameOf(provider())}
              </span>
              <span data-slot="count">
                {count(props.group.listed.filter((model) => model.provider.id === provider().id))}
              </span>
              <span data-slot="space" />
              <AllSwitch
                name={nameOf(provider())}
                models={props.group.items.filter((model) => model.provider.id === provider().id)}
              />
            </div>
          )}
        </Show>
        <For each={[...rows().keys()]}>
          {(key) => {
            // A row that is going away keeps its last content until it is gone.
            const model = createMemo<PickerModel>((last) => rows().get(key) ?? last!)
            return <Row group={props.group} model={model()} />
          }}
        </For>
        <Show when={props.part.more.length}>
          <div data-slot="more">
            <VxsButton
              kind="ghost"
              size={24}
              aria-expanded={all()}
              onClick={() => setExpanded((set) => flip(set, props.part.id))}
            >
              {all()
                ? language.t("vxs.models.fewer")
                : language.t("vxs.models.more", { count: props.part.more.length })}
            </VxsButton>
          </div>
        </Show>
      </>
    )
  }

  return (
    <Dialog.Content
      data-vxs="dialog"
      data-vxs-models="manage"
      ref={dropStrayClicks}
      style={{ width: "560px" }}
      onOpenAutoFocus={(event) => {
        event.preventDefault()
        refs.search?.focus()
      }}
    >
      <VxsDialogHeader
        title={language.t("vxs.manage.title")}
        description={language.t("vxs.manage.about")}
        closeLabel={language.t("common.close")}
        closeTitle={language.t("common.close")}
      />
      <div data-slot="search">
        <span data-slot="glyph" aria-hidden="true">
          <SearchGlyph />
        </span>
        <input
          ref={refs.search}
          type="text"
          aria-label={language.t("vxs.models.search")}
          autocomplete="off"
          autocorrect="off"
          autocapitalize="off"
          spellcheck={false}
          placeholder={language.t("vxs.models.search")}
          value={manage.search.filter()}
          onInput={(event) => find(event.currentTarget.value)}
        />
        <Show when={manage.search.filter()}>
          <button
            type="button"
            data-slot="clear"
            aria-label={language.t("vxs.models.clear")}
            onClick={() => {
              find("")
              refs.search?.focus()
            }}
          >
            <ClearGlyph />
          </button>
        </Show>
      </div>
      <VxsDialogBody>
        <For each={groups().map((group) => group.id)}>
          {(id) => {
            const group = createMemo<ManageGroup>((last) => byID().get(id) ?? last!)
            return (
              <div data-slot="group" data-group={id} role="group" aria-label={label(group())}>
                <div data-slot="head">
                  <button
                    type="button"
                    data-slot="toggle"
                    aria-expanded={isOpen(id)}
                    title={id === "key" || id === "custom" ? group().providers.map(nameOf).join(", ") : undefined}
                    onClick={() => toggle(id)}
                  >
                    <span data-slot="glyph" aria-hidden="true">
                      <VxsIcon name="generic-provider" size={16} />
                    </span>
                    <span data-slot="name" title={group().provider}>
                      {label(group())}
                    </span>
                    <span data-slot="count">{count(group().listed)}</span>
                    <span data-slot="space" />
                    <Show when={group().items.every(isOff)}>
                      <span data-slot="off">{language.t("vxs.manage.off")}</span>
                    </Show>
                    <span data-slot="chevron" data-open={isOpen(id) ? "" : undefined} aria-hidden="true">
                      <ChevronGlyph />
                    </span>
                  </button>
                  <AllSwitch name={label(group())} models={group().items} />
                </div>
                <Show when={isOpen(id)}>
                  <For each={group().parts.map((part) => part.id)}>
                    {(part) => {
                      const current = createMemo<ManagePart>(
                        (last) => group().parts.find((item) => item.id === part) ?? last!,
                      )
                      return <Part group={group()} part={current()} />
                    }}
                  </For>
                </Show>
              </div>
            )
          }}
        </For>
        <Show when={groups().length === 0}>
          <div data-slot="empty" role="status">
            {searching() && whole().length > 0 ? language.t("dialog.model.empty") : empty()}
          </div>
        </Show>
        <div data-slot="connect">
          <VxsButton
            kind="ghost"
            size={24}
            aria-haspopup="dialog"
            // Shift+Tab from the first control comes here without scrolling the list.
            onFocus={(event: FocusEvent & { currentTarget: HTMLElement }) =>
              event.currentTarget.matches(":focus-visible") && event.currentTarget.scrollIntoView({ block: "nearest" })
            }
            onClick={() =>
              void import("../../screens/onboarding/dialog-connect").then((module) =>
                dialog.show(() => <module.DialogConnectModel directory={manage.directory} />),
              )
            }
          >
            {language.t("vxs.manage.connect")}
          </VxsButton>
        </div>
      </VxsDialogBody>
    </Dialog.Content>
  )
}

const flip = (set: ReadonlySet<string>, id: string) =>
  set.has(id) ? new Set([...set].filter((item) => item !== id)) : new Set([...set, id])

const Tag = (props: { text?: string; tone?: "needs" }) => (
  <Show when={props.text}>
    <span data-slot="tag" data-tone={props.tone}>
      {props.text}
    </span>
  </Show>
)
