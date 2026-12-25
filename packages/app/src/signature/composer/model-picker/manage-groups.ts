// What Manage models lists, as data: the picker's own sections (sections.ts) with every model of a provider in them, also
// those the picker never lists because they can't be used to chat, and what keeps a model's switch from turning. No JSX,
// so bun can test it.

import { brandProviderName, isCodingModel, pickerModelKey, type PickerModel } from "@/utils/provider-brand"
import { groupOf, isLocked, keyedProviders, pickerGroups, routes, type GroupID } from "./sections"

/** Models of an API key's section shown before "Show N more". */
const LEAD = 4

/** A run of rows: the whole section, or one provider of a section that holds the models of several keys. */
export type ManagePart<T extends PickerModel = PickerModel> = {
  id: string
  /** Set where the part is one of several: its provider stands over its rows. */
  provider?: T["provider"]
  first: T[]
  /** After "Show N more", between the first rows and the last. */
  more: T[]
  last: T[]
}

export type ManageGroup<T extends PickerModel = PickerModel> = {
  id: GroupID
  /** The provider's name, for a section of one provider's own. */
  provider?: string
  /** The providers whose models it holds, in order; in a search, those it found something of. */
  providers: T["provider"][]
  /** Every model of those providers in the section, found or not: what its switch turns. */
  items: T[]
  /** Those of them the picker can list, which the count is about. */
  listed: T[]
  parts: ManagePart<T>[]
}

export function manageGroups<T extends PickerModel>(input: {
  models: readonly T[]
  /** The keys a search found; left out without a search. */
  found?: ReadonlySet<string>
  now: number
  popular: readonly string[]
  hosted: (model: PickerModel) => boolean
}): ManageGroup<T>[] {
  const keyed = keyedProviders(input.models)
  const groups = pickerGroups({ ...input, term: "" })
  const listed = new Set(groups.flatMap((group) => group.items.map(pickerModelKey)))
  const rest = Map.groupBy(
    input.models.filter((model) => !listed.has(pickerModelKey(model))),
    (model) => groupOf(model, { hosted: input.hosted, keyed }),
  )
  // A provider with nothing the picker lists, such as a server of embedding models, still has a section.
  const only = Array.from(rest)
    .filter(([id]) => !groups.some((group) => group.id === id))
    .map(([id, models]) => ({
      id,
      provider: id.startsWith("provider:")
        ? brandProviderName(models[0]!.provider.id, models[0]!.provider.name)
        : undefined,
      items: [],
      tail: [],
    }))
  return [...groups, ...only].flatMap((group) => {
    const items = (rest.get(group.id) ?? []).reduce(besideProvider<T>, group.items)
    const found = items.filter((item) => !input.found || input.found.has(pickerModelKey(item)))
    if (found.length === 0) return []
    const providers = Array.from(new Map(items.map((item) => [item.provider.id, item.provider])).values())
    const shown = new Set(found.map((item) => item.provider.id))
    const isShown = (item: T) => shown.has(item.provider.id)
    return [
      {
        id: group.id,
        provider: group.provider,
        providers: providers.filter((provider) => shown.has(provider.id)),
        items: items.filter(isShown),
        listed: group.items.filter(isShown),
        parts: parts({ id: group.id, items: found, providers, tail: group.tail, searched: !!input.found }),
      },
    ]
  })
}

/** A model the picker never lists stands after the last model of its own provider. */
function besideProvider<T extends PickerModel>(items: readonly T[], model: T): T[] {
  const last = items.findLastIndex((item) => item.provider.id === model.provider.id)
  return last < 0 ? [...items, model] : items.toSpliced(last + 1, 0, model)
}

function parts<T extends PickerModel>(input: {
  id: GroupID
  /** The rows: all of the section, or what a search found, which has no button to wait behind. */
  items: T[]
  /** Those of the whole section, so that the only one a search leaves of several still says its name. */
  providers: T["provider"][]
  tail: T[]
  searched: boolean
}): ManagePart<T>[] {
  // As in the picker: the models meant for choosing by hand wait behind the button, those of a larger plan stay in view.
  if (input.id === "codium" && !input.searched) {
    const rest = input.items.filter((item) => !input.tail.includes(item))
    return [
      {
        id: input.id,
        first: rest.filter((item) => !item.codium?.manualOnly),
        more: rest.filter((item) => item.codium?.manualOnly),
        last: input.tail,
      },
    ]
  }
  const lead = !input.searched && (input.id === "key" || input.id.startsWith("provider:")) ? LEAD : Infinity
  // Vector Local stays one list, as the board draws it: each of its rows names the server the model is on.
  if (input.providers.length === 1 || input.id === "local" || input.id === "codium")
    return [{ id: input.id, first: input.items.slice(0, lead), more: input.items.slice(lead), last: [] }]
  return input.providers.flatMap((provider) => {
    const own = input.items.filter((item) => item.provider.id === provider.id)
    if (own.length === 0) return []
    return [{ id: `${input.id}:${provider.id}`, provider, first: own.slice(0, lead), more: own.slice(lead), last: [] }]
  })
}

/** Why the picker never lists a model, whatever its switch says. */
export function unusable(model: PickerModel): "embed" | "chat" | "tools" | undefined {
  if (isCodingModel(model)) return undefined
  if (/embed/i.test(`${model.id} ${model.name}`)) return "embed"
  const output = model.capabilities?.output
  if (output?.text === false && Object.values(output).some((value) => value === true)) return "chat"
  if ((model.capabilities?.toolcall ?? model.tool_call) === false) return "tools"
  return "chat"
}

/**
 * A model's switch: on while the picker lists it, and what keeps it from turning. The default model and the models of a
 * larger plan stay in the picker; one that was hidden earlier, or with its whole section, can be shown again.
 */
export function modelSwitch(model: PickerModel, input: { visible: boolean; off: boolean }) {
  const never = unusable(model)
  if (never) return { on: false, kept: never }
  if (input.visible && routes(model) === "codium") return { on: true, kept: "default" as const }
  if (input.visible && isLocked(model)) return { on: true, kept: "plan" as const }
  if (input.off) return { on: input.visible, kept: "local" as const }
  return { on: input.visible, kept: undefined }
}

/** The section that is open when the dialog opens: the first with a model that can be used now. */
export function firstOpen(groups: readonly ManageGroup[], off: (model: PickerModel) => boolean) {
  return groups.find((group) => group.listed.some((item) => !off(item) && !isLocked(item)))?.id
}
