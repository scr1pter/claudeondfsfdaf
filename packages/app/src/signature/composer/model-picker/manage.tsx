// Manage models in the Signature look (Models board, view=manage; U24B): the picker's sections as boxes that open, and a
// switch for each model. Which models there are, the search and what a switch does are today's
// (components/manage-models-parts.tsx); how they are grouped is manage-groups.ts.

import { Dialog } from "@kobalte/core/dialog"
import { FREE_MODELS_TITLE, freeModelRegionLabel, freeModelTrainingLabel } from "@vectordevai/core/free-model-choice"
import { VxsIcon } from "@vectordevai/ui/signature/icon"
import { VxsButton } from "@vectordevai/ui/signature/recipes/button"
import { VxsDialogBody, VxsDialogHeader } from "@vectordevai/ui/signature/recipes/dialog"
import { VxsSwitch } from "@vectordevai/ui/signature/recipes/switch"
import { createMemo, createSignal, For, Show } from "solid-js"
import { useManageModels } from "@/components/manage-models-parts"
import { useOffInLocal } from "@/components/model-picker-parts"
import { useLanguage } from "@/context/language"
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

export function SignatureManageModels() {
  const language = useLanguage()
  const manage = useManageModels()
  const providers = useProviders(manage.directory)
  const off = useOffInLocal(manage.directory)
  const refs: { search?: HTMLInputElement } = {}
  // Read once, so the order of models by age cannot change while the dialog is open.
  const now = Date.now()
  const searching = () => manage.search.filter().trim() !== ""

  // With Vector Local on, the providers it keeps off stay listed, each said to be off.
  const refused = createMemo(() => {
    const all = providers.all()
    return off().flatMap((item): PickerModel[] => {
      const provider = all.get(item.id)
      if (!provider || isHiddenProvider(provider.id, provider)) return []
      return Object.values(provider.models).map((model) => ({ ...model, provider }))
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
    const kept = refused().filter((model) => matchRank(model, term, now) !== undefined)
    return list(new Set([...manage.search.flat(), ...kept].map(pickerModelKey)))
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

  const label = (group: ManageGroup) => {
    if (group.provider) return group.provider
    if (group.id === "free") return FREE_MODELS_TITLE
    return language.t(`vxs.models.group.${group.id}` as VxsKey)
  }
  const nameOf = (provider: PickerModel["provider"]) => brandProviderName(provider.id, provider.name)
  const count = (models: readonly PickerModel[]) =>
    language.t("vxs.manage.count", { shown: models.filter(manage.visible).length, count: models.length })

  // Where a model's section holds more than one, the server it is on or the provider it comes from.
  const tag = (group: ManageGroup, model: PickerModel) => {
    if (routes(model) === "codium") return language.t("vxs.manage.default")
    if (isLocked(model)) return model.codium?.locked?.name
    if (codiumBadge(model)) return codiumBadge(model)!.label
    if (group.id === "local") {
      const found = server(model)
      if (found?.local) return language.t("vxs.models.server.here")
      if (found) return URL.canParse(found.origin) ? new URL(found.origin).hostname : found.origin
      return nameOf(model.provider)
    }
    if (searching() && group.providers.length > 1) return nameOf(model.provider)
  }

  const Row = (props: { group: ManageGroup; model: PickerModel }) => {
    const name = () => pickerModelName(props.model)
    const state = () => modelSwitch(props.model, { visible: manage.visible(props.model), off: isOff(props.model) })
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

  const AllSwitch = (props: { name: string; providers: readonly PickerModel["provider"][] }) => (
    <span data-slot="switch" data-all="" title={language.t("vxs.manage.all.title")}>
      <VxsSwitch
        checked={props.providers.every((provider) => manage.groupVisible(provider.id))}
        onChange={(on: boolean) => props.providers.forEach((provider) => manage.setGroupVisibility(provider.id, on))}
        ariaLabel={language.t("vxs.manage.all", { name: props.name })}
      />
    </span>
  )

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
              <span data-slot="name">{nameOf(provider())}</span>
              <span data-slot="count">
                {count(props.group.listed.filter((model) => model.provider.id === provider().id))}
              </span>
              <span data-slot="space" />
              <AllSwitch name={nameOf(provider())} providers={[provider()]} />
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
            const allOff = () => group().parts.every((part) => [...part.first, ...part.last].every(isOff))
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
                    <span data-slot="name">{label(group())}</span>
                    <span data-slot="count">{count(group().listed)}</span>
                    <span data-slot="space" />
                    <Show when={allOff()}>
                      <span data-slot="off">{language.t("vxs.manage.off")}</span>
                    </Show>
                    <span data-slot="chevron" data-open={isOpen(id) ? "" : undefined} aria-hidden="true">
                      <ChevronGlyph />
                    </span>
                  </button>
                  <Show when={!allOff()}>
                    <AllSwitch name={label(group())} providers={group().providers} />
                  </Show>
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
            <Show when={!manage.search.grouped.loading} fallback={language.t("vxs.manage.loading")}>
              {searching()
                ? language.t("vxs.manage.empty", { search: manage.search.filter().trim() })
                : language.t("vxs.manage.none")}
            </Show>
          </div>
        </Show>
        <div data-slot="connect">
          <VxsButton kind="ghost" size={24} aria-haspopup="dialog" onClick={manage.connect}>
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
