export * as ConfigCompanyRules from "./company-rules"

import { holdbackSpelling } from "@vectordevai/core/review/permission"
import { ConfigPermissionV1 } from "@vectordevai/core/v1/config/permission"
import { Wildcard } from "@vectordevai/core/util/wildcard"
import { mapValues, omit } from "remeda"
import { isRecord } from "@/util/record"

type Rules = ConfigPermissionV1.Info
type Rule = ConfigPermissionV1.Rule
type Patterns = ConfigPermissionV1.Object
type Action = ConfigPermissionV1.Action

/**
 * The person's and a trusted repository's rules of one place, for every agent or for one, with the company's for the
 * same place over them. The company's answer holds for what it names, and what the others refuse stays refused.
 */
export function over(rules: Rules, company: Rules): Rules {
  return held(joined(apart(rules, company), company, true), company, ["ask", "deny"])
}

/**
 * Rules with later ones of the same owner over them, which have the say on what both name: a company's later file over
 * its earlier one, or a mode over the agent of its name.
 */
export function later(rules: Rules, company: Rules): Rules {
  return held(joined(apart(rules, company), company, false), company, ["ask", "deny"])
}

const patterns = (rule: Rule): Patterns => (typeof rule === "string" ? { "*": rule } : rule)

const says = (rule: Rule, actions: readonly Action[]) =>
  Object.values(patterns(rule)).some((action) => actions.includes(action))

// The rules with all they say of a tool the company names gathered under that tool, so that the company's go beside each
// of them: a rule for more tools, such as "*", says something of it too. The same for a tool that is refused something
// before a rule for more tools that the company adds to.
function apart(rules: Rules, company: Rules): Rules {
  const names = Object.keys(rules)
  const gathered = [...new Set([...Object.keys(company), ...names])].flatMap((tool) => {
    const at = names.indexOf(tool)
    const wider = names.filter((name) => Wildcard.covers(name, tool))
    const last = names.indexOf(wider.at(-1) ?? "")
    if (last === -1 || (wider.length === 1 && at !== -1)) return []
    const adds = names.some(
      (name, place) => place > at && wider.includes(name) && Object.hasOwn(company, name) && company[name] !== "deny",
    )
    if (Object.hasOwn(company, tool)) {
      if (!wider.some((name) => says(rules[name]!, ["ask", "deny"]))) return []
    } else if (!says(rules[tool]!, ["deny"]) || !adds) return []
    // Behind a rule for some of these tools it would have the say over that one.
    const others = names.slice(at + 1, last).filter((name) => at !== -1 || says(rules[name]!, ["deny"]))
    if (others.some((name) => !wider.includes(name) && Wildcard.overlap(name, tool)?.length !== 0)) return []
    const all = wider
      .map((name) => patterns(rules[name]!))
      .reduce((own, next) => ({ ...omit(own, Object.keys(next)), ...next }))
    return [{ tool, last, all }]
  })
  const behind = Map.groupBy(gathered, (item) => item.last)
  const moved = new Set(gathered.map((item) => item.tool))
  return Object.fromEntries(
    names.flatMap((name, at) => [
      ...(moved.has(name) ? [] : [[name, rules[name]!] as const]),
      ...(behind.get(at) ?? []).map((item) => [item.tool, item.all] as const),
    ]),
  )
}

const joined = (rules: Rules, company: Rules, refusals: boolean): Rules =>
  placed<Rule>(rules, company, refusals, (own, rule) =>
    typeof own === "string" && typeof rule === "string"
      ? stricter(refusals)(own, rule)
      : placed<Action>(patterns(own), patterns(rule), refusals, stricter(refusals)),
  )

const stricter = (refusals: boolean) => (own: Action, company: Action) => (refusals && own === "deny" ? own : company)

// The last rule that fits counts, so the company's go last, in its order. One goes before the first rule it would lift:
// one that refuses, if `refusals` stay, and for a key that is named already also a later one that asks. Capitals make no
// difference here, since a rule that refuses to read a file or asks for it means the file in any case.
function placed<T extends Rule>(
  rules: Record<string, T>,
  company: Record<string, T>,
  refusals: boolean,
  both: (own: T, company: T) => T,
): Record<string, T> {
  const names = Object.keys(rules)
  const all = {
    ...rules,
    ...mapValues(company, (rule, name) => (Object.hasOwn(rules, name) ? both(rules[name]!, rule) : rule)),
  }
  const stays = (name: string) =>
    !Object.hasOwn(company, name) || (refusals && rules[name] === "deny" && company[name] !== "deny")
  const places = new Map(names.map((name, at) => [name, at]))
  const strict = (actions: readonly Action[]) => {
    const found = names.flatMap((name, at) => (says(rules[name]!, actions) ? [{ name, at }] : []))
    const sharing = Wildcard.sharing(found.map((item) => holdbackSpelling(item.name)))
    return (name: string, from: number) =>
      sharing(holdbackSpelling(name))
        .map((at) => found[at]!)
        .find(
          (next) =>
            next.at > from && Wildcard.overlap(holdbackSpelling(name), holdbackSpelling(next.name))?.length !== 0,
        )?.at
  }
  const [refusing, asking] = [strict(refusals ? ["deny"] : []), strict(["ask", "deny"])]
  const lifted = (name: string) => {
    const at = places.get(name)
    return at === undefined ? refusing(name, -1) : asking(name, at)
  }
  const before = Map.groupBy(
    Object.keys(company).filter((name) => !stays(name)),
    lifted,
  )
  return Object.fromEntries(
    [
      ...names.flatMap((name, at) => [...(before.get(at) ?? []), ...(stays(name) ? [name] : [])]),
      ...(before.get(undefined) ?? []),
    ].map((name) => [name, all[name]!]),
  )
}

const STRICT: Record<Action, number> = { allow: 0, ask: 1, deny: 2 }

// What the company asks about, or refuses, holds also where a looser rule stands after its own: that one says it for the
// part both name. Not one of the company's that it names after the other itself.
function held(rules: Rules, company: Rules, actions: readonly Action[]): Rules {
  const places = new Map(listed(company).map((item, at) => [item.key, { at, action: item.action }]))
  const all = listed(rules).map((item, at) => {
    const place = places.get(item.key)
    return { ...item, at, says: place?.action, place: place?.action === item.action ? place.at : -1 }
  })
  // Also where the others refuse what the company asks about: a rule after theirs may allow some of it.
  const strict = all.flatMap((item) =>
    item.says && actions.includes(item.says) && STRICT[item.action] >= STRICT[item.says]
      ? [{ ...item, action: item.says, place: places.get(item.key)!.at }]
      : [],
  )
  if (strict.length === 0) return rules
  const written = all.flatMap((item) => {
    if (item.action === "deny") return [item]
    const parts = strict
      .filter(
        (rule) =>
          rule.at < item.at &&
          rule.place > item.place &&
          STRICT[rule.action] > STRICT[item.action] &&
          Wildcard.overlap(rule.tool, item.tool)?.length !== 0,
      )
      .toSorted((a, b) => a.place - b.place)
      .flatMap((rule) =>
        part(rule.pattern, item).map((pattern) => ({
          ...item,
          pattern,
          action: rule.action,
        })),
      )
    return [item, ...parts]
  })
  const tools = Map.groupBy(written, (item) => item.tool)
  return mapValues(rules, (rule, tool) => {
    // Of a pattern written twice the last counts, in its own place.
    const own = tools.get(tool) ?? []
    const last = new Map(own.map((item, at) => [item.pattern, at]))
    const kept = own.filter((item, at) => last.get(item.pattern) === at)
    if (typeof rule === "string" && kept.length === 1) return kept[0]!.action
    return Object.fromEntries(kept.map((item) => [item.pattern, item.action]))
  }) as Rules
}

// The part of a rule that another one's pattern names. One that asks to read a file or refuses it means the file in any
// case, so also where this rule spells it with capitals.
function part(pattern: string, item: { tool: string; pattern: string }) {
  const named = Wildcard.overlap(pattern, item.pattern) ?? [item.pattern]
  const folded = holdbackSpelling(item.pattern)
  if (folded === item.pattern || Wildcard.covers(pattern, item.pattern) || !Wildcard.match("read", item.tool))
    return named
  if (Wildcard.covers(pattern, folded)) return [item.pattern]
  return [...named, ...(Wildcard.overlap(pattern, folded) ?? [folded])]
}

const listed = (rules: Rules) =>
  Object.entries(rules).flatMap(([tool, rule]) =>
    Object.entries(patterns(rule)).map(([pattern, action]) => ({
      tool,
      pattern,
      action,
      key: JSON.stringify([tool, pattern]),
    })),
  )
