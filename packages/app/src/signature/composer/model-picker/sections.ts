// What the Signature model picker lists, as data: which model belongs to which section, what each section shows before
// "Show more", which sections are open, and the rows from top to bottom. Search, order, names and what a row does come
// from utils/provider-brand.ts, as in today's picker. No JSX, so bun can test it.

import { freeModelsLimitNotice } from "@vectordevai/core/free-model-choice"
import { ModelPlanStatus } from "@vectordevai/core/model-plan-status"
import { Billing } from "@vectordevai/schema/billing"
import { FREE_ROUTER_ID } from "@vectordevai/schema/free-model"
import { providerAllowed } from "@vectordevai/schema/provider-policy"
import { OFF_IN_LOCAL } from "@vectordevai/schema/provider-unavailable"
import {
  brandProviderName,
  buildModelSections,
  isCodingModel,
  isHiddenProvider,
  matchRank,
  modelAccess,
  pickerModelKey,
  pickerModelName,
  type PickerModel,
} from "@/utils/provider-brand"

/** Sections in the board's order. A provider signed in to without a key keeps a section of its own, `provider:<id>`. */
export type GroupID = "codium" | "free" | "key" | "custom" | "local" | `provider:${string}`

export type PickerGroup<T extends PickerModel = PickerModel> = {
  id: GroupID
  /** The provider's name, for a section of one provider's own. */
  provider?: string
  /** Every model of the section, in order; the matches alone while searching. */
  items: T[]
  /** Every model of the section, whatever the search leaves. */
  whole: T[]
  /** Shown while the section is open. */
  lead: T[]
  /** Shown after "Show N more". */
  more: T[]
  /** Below that button: Codium models the plan does not include. */
  tail: T[]
}

/** Rows a section shows before "Show N more". The others show all they have. */
const LEAD: Partial<Record<string, number>> = { free: 4, key: 5 }
const RECENT_LIMIT = 3

export const isFreeRouter = (model: PickerModel) => model.id === FREE_ROUTER_ID && model.freeModel?.source === "shared"

const isAuto = (model: PickerModel) => Billing.isCodium(model.provider.id) && ModelPlanStatus.isAuto(model)
export const isLocked = (model: PickerModel) => Billing.isCodium(model.provider.id) && ModelPlanStatus.isLocked(model)

/** The models that pick another model for each request; their row says so on a second line. */
export function routes(model: PickerModel) {
  if (isAuto(model)) return "codium"
  if (isFreeRouter(model)) return "free"
}

/** Which section a model is in. `keyed` holds the providers that an API key of the person's pays for. */
export function groupOf(
  model: PickerModel,
  input: { hosted: (model: PickerModel) => boolean; keyed: ReadonlySet<string> },
): GroupID {
  if (input.hosted(model)) return "local"
  if (Billing.isCodium(model.provider.id)) return "codium"
  if (model.freeModel?.source === "shared") return "free"
  if (input.keyed.has(model.provider.id)) return "key"
  if (model.provider.source === "config" && !providerAllowed(model.provider.id)) return "custom"
  return `provider:${model.provider.id}`
}

/** One priced model paid by a key is enough: the provider's free models are used with the same key. */
export const keyedProviders = (models: readonly PickerModel[]) =>
  new Set(models.filter((model) => modelAccess(model).kind === "key").map((model) => model.provider.id))

export function pickerGroups<T extends PickerModel>(input: {
  models: readonly T[]
  term: string
  now: number
  popular: readonly string[]
  /** Whether a model runs on a server someone hosts (the engine's own `hosted` list). */
  hosted: (model: PickerModel) => boolean
}): PickerGroup<T>[] {
  const term = input.term.trim().toLowerCase()
  const keyed = keyedProviders(input.models)
  const sorted = (term: string) => {
    const groups = new Map<GroupID, T[]>()
    buildModelSections({
      models: input.models,
      term,
      now: input.now,
      popular: input.popular,
      shown: pickerModelName,
    })
      .flatMap((section) => section.items)
      .forEach((model) => {
        const id = groupOf(model, { hosted: input.hosted, keyed })
        groups.set(id, [...(groups.get(id) ?? []), model])
      })
    return groups
  }
  const whole = sorted("")
  const place = (id: GroupID) => ["codium", "free", "key", "provider", "custom", "local"].indexOf(id.split(":")[0]!)
  return Array.from(term ? sorted(term) : whole, ([id, items]) =>
    split(id, term ? byMatch(items, term, input.now) : items, whole.get(id) ?? items),
  ).toSorted((a, b) => place(a.id) - place(b.id))
}

// A section can hold several providers' models, each already in its best order, so the best match of all comes first.
const byMatch = <T extends PickerModel>(items: readonly T[], term: string, now: number) =>
  items.toSorted(
    (a, b) => (matchRank(a, term, now, pickerModelName(a)) ?? 0) - (matchRank(b, term, now, pickerModelName(b)) ?? 0),
  )

function split<T extends PickerModel>(id: GroupID, items: T[], whole: T[]): PickerGroup<T> {
  const provider = id.startsWith("provider:")
    ? brandProviderName(items[0]!.provider.id, items[0]!.provider.name)
    : undefined
  if (id === "codium") {
    const open = items.filter((model) => !isLocked(model))
    return {
      id,
      items,
      whole,
      lead: open.filter((model) => !model.codium?.manualOnly),
      more: open.filter((model) => model.codium?.manualOnly),
      tail: items.filter(isLocked),
    }
  }
  // Auto (free) leads the free models, as Codium Auto leads the Codium ones.
  const ordered = id === "free" ? items.toSorted((a, b) => Number(isFreeRouter(b)) - Number(isFreeRouter(a))) : items
  const lead = LEAD[id.startsWith("provider:") ? "key" : id] ?? ordered.length
  return { id, provider, items: ordered, whole, lead: ordered.slice(0, lead), more: ordered.slice(lead), tail: [] }
}

/** The last models used, without the current one, that are still listed. */
export function pickerRecents<T extends PickerModel>(
  models: readonly T[],
  recent: readonly (PickerModel | undefined)[] | undefined,
  current: string | undefined,
): T[] {
  const listed = new Map(
    models
      .filter((model) => !isHiddenProvider(model.provider.id, model.provider) && isCodingModel(model))
      .map((model) => [pickerModelKey(model), model]),
  )
  const keys = new Set((recent ?? []).flatMap((model) => (model ? [pickerModelKey(model)] : [])))
  return [...keys]
    .filter((key) => key !== current)
    .flatMap((key) => listed.get(key) ?? [])
    .slice(0, RECENT_LIMIT)
}

// ---- Open sections ----------------------------------------------------------------------------------------------

// Remembered beside today's picker's list (readOpenSections and writeOpenSections), under names of their own: today's
// list only knows open sections, and here the current model's section opens by itself, so a closed one is noted too.
const opened = (id: string) => `signature:open:${id}`
const closed = (id: string) => `signature:closed:${id}`

export function groupOpen(stored: ReadonlySet<string>, id: string, first: boolean) {
  if (stored.has(opened(id))) return true
  return first && !stored.has(closed(id))
}

/** `stored` with the section `id`, which is now `open`, turned the other way. */
export function toggleGroup(stored: ReadonlySet<string>, id: string, open: boolean) {
  const next = new Set([...stored].filter((item) => item !== opened(id) && item !== closed(id)))
  next.add(open ? closed(id) : opened(id))
  return next
}

// ---- What Vector Local keeps off --------------------------------------------------------------------------------

export type OffRow = {
  id: string
  kind: "codium" | "free" | "key" | "other"
  /** The provider's name, for the `other` rows. */
  name: string
  /** The engine's own reason, for the `other` rows and per provider under "Your API key". */
  reasons: { name: string; why: string }[]
}

const CLOUD = OFF_IN_LOCAL.cloud("")

/** The rows of "Off in Vector Local": Vector's two services, the cloud providers together, and each other on its own. */
export function offRows(items: readonly { id: string; name: string; why: string }[]): OffRow[] {
  const vector = (id: string, kind: "codium" | "free") =>
    items.filter((item) => item.id === id).map((item): OffRow => ({ id: kind, kind, name: item.name, reasons: [] }))
  const rest = items.filter((item) => item.id !== Billing.CODIUM_PROVIDER_ID && item.id !== "vector")
  const cloud = rest.filter((item) => item.why.endsWith(CLOUD))
  return [
    ...vector(Billing.CODIUM_PROVIDER_ID, "codium"),
    ...vector("vector", "free"),
    ...(cloud.length ? [{ id: "key", kind: "key" as const, name: "", reasons: cloud.map(reason) }] : []),
    ...rest
      .filter((item) => !cloud.includes(item))
      .map((item): OffRow => ({ id: item.id, kind: "other", name: item.name, reasons: [reason(item)] })),
  ]
}

const reason = (item: { name: string; why: string }) => ({ name: item.name, why: item.why })

/** The first sentence of a reason, for the row; the whole of it is behind Why. */
export const firstSentence = (text: string) => text.match(/^.*?\.(?=\s|$)/)?.[0] ?? text

/** Today's free limit is used and has not been reset yet, as the engine's own error said. */
export function freeLimitUsed(errors: readonly unknown[], now: number) {
  return errors.some((error) => {
    const limit = freeModelsLimitNotice(error)
    if (!limit || limit.resetAt <= now) return false
    return limit.reason === "user_daily" || limit.reason === "shared_daily"
  })
}

// ---- The list, top to bottom ------------------------------------------------------------------------------------

export const CONNECT_KEY = "action:connect-provider"
export const MANAGE_KEY = "action:manage-models"
export const PLANS_KEY = "action:see-plans"
export const SIGN_IN_KEY = "action:sign-in"

export type CaptionID = "current" | "recent" | { label: string } | { group: PickerGroup }

export type PickerEntry =
  | { kind: "caption"; key: string; of: CaptionID }
  | { kind: "head"; key: string; id: string; open: boolean; group?: PickerGroup; count: number }
  | {
      kind: "model"
      key: string
      item: PickerModel
      place: "current" | "recent" | "group" | "search"
      group?: PickerGroup
    }
  | { kind: "more"; key: string; id: string; open: boolean; count: number }
  | { kind: "note"; key: string }
  | { kind: "limit"; key: string }
  | { kind: "plan"; key: string; action: "plans" | "sign-in" }
  | { kind: "off"; key: string; row: OffRow; open: boolean }
  | { kind: "zdr"; key: string; index: number; agreement: boolean }
  | { kind: "empty"; key: string; none: boolean }

export function pickerEntries(input: {
  groups: readonly PickerGroup[]
  searching: boolean
  current?: PickerModel
  recents: readonly PickerModel[]
  /** Whether a section is open, given whether it opens by itself. */
  isOpen: (id: string, first: boolean) => boolean
  /** The sections whose "Show N more" is open, and the off rows whose reason is. */
  expanded: ReadonlySet<string>
  /** Signed in without a Codium plan. */
  offPlan: boolean
  /** Signed out, where this app can sign in. */
  signIn: boolean
  /** Today's free limit is used. */
  limited: boolean
  off: readonly OffRow[]
  /** Connected, but nothing the picker's host starts could run them. */
  withheld?: readonly OffRow[]
  zdr: readonly { key: string; agreement: boolean }[]
}): PickerEntry[] {
  const row =
    (place: "group" | "search", group: PickerGroup) =>
    (item: PickerModel): PickerEntry => ({
      kind: "model",
      key: pickerModelKey(item),
      item,
      place,
      group,
    })
  if (input.searching) {
    if (input.groups.length === 0) return [{ kind: "empty", key: "empty", none: false }]
    return input.groups.flatMap((group): PickerEntry[] => [
      { kind: "caption", key: `caption:${group.id}`, of: { group } },
      ...group.items.map(row("search", group)),
    ])
  }

  // Off a plan every Codium model is locked: "See plans" stands for them, and a search still finds each one.
  const usable = input.groups.filter(
    (group) => group.id !== "codium" || !input.offPlan || group.lead.length + group.more.length > 0,
  )
  const currentKey = input.current && pickerModelKey(input.current)
  // The current model's section opens by itself; with none, the first one does.
  const first =
    usable.find((group) => group.items.some((item) => pickerModelKey(item) === currentKey))?.id ?? usable[0]?.id
  const section = (group: PickerGroup): PickerEntry[] => {
    const open = input.isOpen(group.id, group.id === first)
    const all = input.expanded.has(`more:${group.id}`)
    return [
      { kind: "head", key: `section:${group.id}`, id: group.id, open, group, count: group.items.length },
      ...(open
        ? [
            ...(group.id === "free" && input.limited ? [{ kind: "limit" as const, key: "limit" }] : []),
            ...group.lead.map(row("group", group)),
            ...(all ? group.more.map(row("group", group)) : []),
            ...(group.more.length
              ? [{ kind: "more" as const, key: `more:${group.id}`, id: group.id, open: all, count: group.more.length }]
              : []),
            ...group.tail.map(row("group", group)),
            ...(group.id === "free" ? [{ kind: "note" as const, key: "note" }] : []),
          ]
        : []),
    ]
  }
  const reasons = (id: "off" | "withheld", rows: readonly OffRow[], first: boolean): PickerEntry[] => {
    if (!rows.length) return []
    const open = input.isOpen(id, first)
    return [
      { kind: "head", key: `section:${id}`, id, open, count: rows.length },
      ...(open
        ? rows.map((row) => ({
            kind: "off" as const,
            key: `${id}:${row.id}`,
            row,
            open: input.expanded.has(`${id}:${row.id}`),
          }))
        : []),
    ]
  }
  const of = (match: (id: GroupID) => boolean) => usable.filter((group) => match(group.id)).flatMap(section)
  const codium = of((id) => id === "codium")
  const zdrOpen = input.isOpen("zdr", false)
  const list: PickerEntry[] = [
    ...(input.current
      ? [
          { kind: "caption" as const, key: "caption:current", of: "current" as const },
          { kind: "model" as const, key: `current:${currentKey}`, item: input.current, place: "current" as const },
        ]
      : []),
    ...(input.recents.length
      ? [
          { kind: "caption" as const, key: "caption:recent", of: "recent" as const },
          ...input.recents.map((item) => ({
            kind: "model" as const,
            key: `recent:${pickerModelKey(item)}`,
            item,
            place: "recent" as const,
          })),
        ]
      : []),
    ...codium,
    ...(input.offPlan && codium.length === 0
      ? [{ kind: "plan" as const, key: PLANS_KEY, action: "plans" as const }]
      : []),
    ...of((id) => id === "free" || id === "key"),
    ...(input.signIn ? [{ kind: "plan" as const, key: SIGN_IN_KEY, action: "sign-in" as const }] : []),
    ...of((id) => id.startsWith("provider:")),
    ...of((id) => id === "custom" || id === "local"),
    ...reasons("off", input.off, true),
    ...reasons("withheld", input.withheld ?? [], !usable.length),
    ...(input.zdr.length
      ? [
          { kind: "head" as const, key: "section:zdr", id: "zdr", open: zdrOpen, count: input.zdr.length },
          ...(zdrOpen
            ? input.zdr.map((item, index) => ({
                kind: "zdr" as const,
                key: `zdr:${item.key}`,
                index,
                agreement: item.agreement,
              }))
            : []),
        ]
      : []),
  ]
  return list.length ? list : [{ kind: "empty", key: "empty", none: true }]
}

/** A host's own fixed list, such as an external agent's models: the current one, then the rest, always open. */
export function fixedEntries(input: {
  models: readonly PickerModel[]
  term: string
  now: number
  current?: string
  recent?: readonly (PickerModel | undefined)[]
}): PickerEntry[] {
  const sections = buildModelSections({
    models: input.models,
    term: input.term,
    now: input.now,
    currentKey: input.current,
    recentKeys: input.recent?.flatMap((item) => (item ? [pickerModelKey(item)] : [])),
    fixed: true,
    shown: pickerModelName,
  })
  if (sections.length === 0) return [{ kind: "empty", key: "empty", none: !input.term.trim() }]
  const rows = (items: readonly PickerModel[], place: "current" | "recent" | "group") =>
    items.map(
      (item): PickerEntry => ({
        kind: "model",
        key: place === "group" ? pickerModelKey(item) : `${place}:${pickerModelKey(item)}`,
        item,
        place,
      }),
    )
  return sections.flatMap((section): PickerEntry[] => {
    if (section.kind !== "recent")
      return [
        { kind: "caption", key: `caption:${section.id}`, of: { label: section.label } },
        ...rows(section.items, "group"),
      ]
    const current = section.items.filter((item) => pickerModelKey(item) === input.current)
    const recent = section.items.filter((item) => !current.includes(item))
    return [
      ...(current.length
        ? [{ kind: "caption" as const, key: "caption:current", of: "current" as const }, ...rows(current, "current")]
        : []),
      ...(recent.length
        ? [{ kind: "caption" as const, key: "caption:recent", of: "recent" as const }, ...rows(recent, "recent")]
        : []),
    ]
  })
}

/**
 * Keyboard order from the list, in the shape pickerKeyAction takes: every row and button, also the models zero data
 * retention keeps off, whose reason has to be reachable; then the footer. `headers` are those that open and close, each
 * under its own key.
 */
export function entryNavigation(entries: readonly PickerEntry[], footer: readonly string[]) {
  const stops = entries.filter(
    (entry) =>
      entry.kind === "head" ||
      entry.kind === "model" ||
      entry.kind === "more" ||
      entry.kind === "plan" ||
      entry.kind === "off" ||
      entry.kind === "zdr",
  )
  return {
    keys: [...stops.map((entry) => entry.key), ...footer],
    headers: new Map(
      stops
        .filter((entry) => entry.kind === "head" || entry.kind === "more" || entry.kind === "off")
        .map((entry) => [entry.key, entry.key]),
    ),
  }
}

/** "200k", as the board writes a context size. */
export const lowerContext = (label: string) => label.replace("K", "k")
