export * as ConfigCompanyRules from "./company-rules"

import { holdbackSpelling } from "@vectordevai/core/review/permission"
import { ConfigPermissionV1 } from "@vectordevai/core/v1/config/permission"
import { Wildcard } from "@vectordevai/core/util/wildcard"
import { sortBy } from "remeda"
import { Permission } from "@/permission"
import { UNREAD } from "@/tool/shell/unread"

type Rules = ConfigPermissionV1.Info
type Action = ConfigPermissionV1.Action
type Item = { tool: string; pattern: string; action: Action }

/**
 * The person's and a trusted repository's rules of one place, for every agent or for one, with the company's for the
 * same place over them. The company's answer holds for what it names, and what the others refuse stays refused. A
 * question of theirs stays too where the company allows only what they name before it themselves.
 */
export function over(rules: Rules, company: Rules): Rules {
  return combined(rules, company, (own, theirs, tool) => {
    const named = stays(theirs, tool)
    // What nothing after it lifts stands once at the end.
    const always = unlifted(named, tool)
    const others = named.filter((item) => !always.has(item))
    return [...own, ...others, ...refused(own, others, tool), ...always]
  })
}

// What a company refuses for some tools stays refused beside its later rule for more of them.
function stays(company: Item[], tool: string) {
  return [...Map.groupBy(company, (item) => item.tool).values()].reduce((done, items) => {
    const narrower = done.filter((item) => item.tool !== items[0]!.tool && Wildcard.covers(items[0]!.tool, item.tool))
    return [...done, ...items, ...refused(narrower, items, tool)]
  }, [])
}

/**
 * Rules with the older ones of a mode over them: what the mode asks about or refuses holds, and what it allows is still
 * asked about or refused where the rules say so.
 */
export function stricter(rules: Rules, mode: Rules): Rules {
  return combined(rules, mode, (own, theirs, tool) => [
    ...own,
    ...theirs,
    ...refused(own, theirs, tool, { asks: true }),
  ])
}

/** A company's rules with those of a later file of its own over them, which have the say on what both name. */
export function later(rules: Rules, next: Rules): Rules {
  return combined(rules, next, (own, theirs) => [...own, ...theirs])
}

/**
 * What the person's rules refuse, with what they except from it: there the company's answer counts, but for what it
 * refuses (Permission.hold). An agent's rules are given with those for every agent that come `before` them.
 */
export function ceiling(rules: Rules, company: Rules, before: Rules = {}): Rules {
  if (Object.keys(company).length === 0) return rules
  return object(
    entries([before, rules], company, (own, theirs, tool) =>
      refused(
        own,
        theirs.filter((item) => item.action !== "deny"),
        tool,
        { all: Object.keys(before).length > 0 },
      ),
    ),
  )
}

/** One owner's rules, those for one agent behind those for every agent, with what a `later` file excepts from them. */
type Owner = { rules: Rules[]; later?: Rules[] }

/**
 * The last of the rules, which are given in the order they count, with what each owner refuses behind it wherever a rule
 * after the first ones allows or asks. What an owner excepts from its own refusals is answered as it was before.
 */
export function held(rules: Rules[], owners: Owner[]): Rules {
  const [first, ...after] = rules.map(listed)
  const others = owners.map((owner) => [
    ...owner.rules.flatMap(listed),
    ...(owner.later ?? []).flatMap(listed).filter((item) => item.action !== "deny"),
  ])
  // Files have an entry in any case, since a refusal means them in more than one spelling.
  const all = [...rules, ...owners.flatMap((owner) => [...owner.rules, ...(owner.later ?? [])]), { read: {} }]
  return object(
    entries(all, {}, (_own, _theirs, tool) => {
      const named = (items: Item[]) => items.filter((item) => Wildcard.covers(item.tool, tool))
      return others.reduce(
        (done, owner) => {
          const later = [...after.slice(0, -1).flatMap(named), ...done]
          const lifts = later.filter((item) => item.action !== "deny")
          const before = lasting([...named(first!), ...later])
          const again = where(named(owner), lifts, tool).flatMap((own) =>
            refused(own, before, tool, { answered: true }),
          )
          // A question about files means them in any case, so what is refused of them with capitals stands behind it.
          const asked = tool === "read" ? again.filter((item) => item.action === "ask") : []
          const hidden = asked.length === 0 ? [] : [...unlifted(before, tool)]
          return [
            ...done,
            ...again,
            ...hidden.filter((rule) =>
              asked.some((item) => Wildcard.covers(folded(item.pattern), folded(rule.pattern))),
            ),
          ]
        },
        named(after.at(-1)!),
      )
    }),
  )
}

// The rules one by one, their folders spelled as they are asked about.
const listed = (rules: Rules): Item[] =>
  Permission.fromConfig(rules).map((rule) => ({ tool: rule.permission, pattern: rule.pattern, action: rule.action }))

// The rules for what each of the others names as well. Beside many others and for files they stay whole.
function where(own: Item[], others: Item[], tool: string) {
  if (others.length === 0 || own.every((item) => item.action !== "deny")) return []
  if (others.length > 50 || tool === "read") return [own]
  return others.map((other) =>
    own.flatMap((item) =>
      reach(item, tool).flatMap((pattern) =>
        (Wildcard.overlap(pattern, other.pattern) ?? [pattern]).map((part) => ({ ...item, pattern: part })),
      ),
    ),
  )
}

type Join = (own: Item[], theirs: Item[], tool: string) => Item[]

function combined(rules: Rules, next: Rules, join: Join): Rules {
  if (Object.keys(next).length === 0) return rules
  if (Object.keys(rules).length === 0) return next
  return words(
    entries([rules], next, (own, theirs, tool) => (theirs.length === 0 ? own : join(own, theirs, tool))),
    next,
  )
}

type Entry = { tool: string; items: Item[]; wider: Item[] }

// Each tool either side names has an entry with all that both say about it, also in their rules for more tools, and it
// stands behind the entries for more tools: so the last rule that fits is one of its own.
function entries(rules: Rules[], next: Rules, join: Join) {
  const tools = common([...new Set([...rules, next].flatMap((item) => Object.keys(item)))])
  return sortBy(tools, (tool) => tools.filter((name) => Wildcard.covers(name, tool)).length).reduce<Entry[]>(
    (done, tool) => [
      ...done,
      {
        tool,
        items: lasting(
          join(
            rules.flatMap((item) => about(item, tool)),
            about(next, tool),
            tool,
          ),
        ),
        wider: done.findLast((entry) => Wildcard.covers(entry.tool, tool))?.items ?? [],
      },
    ],
    [],
  )
}

// Two rules such as "mcp_*" and "*_delete" both name some tools: those have an entry too.
function common(tools: string[]): string[] {
  const found = tools
    .flatMap((one, at) =>
      tools
        .slice(at + 1)
        .flatMap((other) =>
          Wildcard.covers(one, other) || Wildcard.covers(other, one) ? [] : (Wildcard.overlap(one, other) ?? []),
        ),
    )
    .filter((tool) => !tools.includes(tool))
  return found.length === 0 || tools.length > 200 ? tools : common([...new Set([...tools, ...found])])
}

const about = (rules: Rules, tool: string): Item[] =>
  Object.entries(rules).flatMap(([name, rule]) =>
    Wildcard.covers(name, tool)
      ? Object.entries(typeof rule === "string" ? { "*": rule } : rule).map(([pattern, action]) => ({
          tool: name,
          pattern,
          action,
        }))
      : [],
  )

// The last rule that fits counts: of a pattern named twice the last one, and none before the last "*".
function lasting(items: Item[]) {
  const places = new Map(items.map((item, at) => [item.pattern, at]))
  const from = places.get("*") ?? 0
  return items.filter((item, at) => at >= from && places.get(item.pattern) === at)
}

// What an entry for more tools says already is left out, unless that is all there is to say.
function object(all: Entry[]): Rules {
  return Object.fromEntries(
    all.flatMap(({ tool, items, wider }): [string, ConfigPermissionV1.Rule][] => {
      const own = begins(items, wider) && items.length > wider.length ? items.slice(wider.length) : items
      if (own.length === 0) return []
      if (own[0]!.pattern === "*" && own.every((item) => item.action === own[0]!.action))
        return [[tool, own[0]!.action]]
      return [[tool, Object.fromEntries(own.map((item) => [item.pattern, item.action]))]]
    }),
  )
}

const begins = (items: Item[], first: Item[]) =>
  first.every((item, at) => items[at]?.pattern === item.pattern && items[at]?.action === item.action)

// These take one word only.
const WORDS = ["todowrite", "question", "webfetch", "websearch", "doom_loop"]

// One word says it where the rest is what a rule for more tools says: it stands before that one then, or is not needed.
// Else the strictest word is taken. What a company refuses holds without it (Permission.hold).
function words(all: Entry[], company: Rules): Rules {
  const kept = all.map((entry) => {
    const [word, ...rest] = entry.items
    if (!WORDS.includes(entry.tool) || rest.length === 0) return { entry, first: false }
    if (word!.pattern !== "*" || (entry.items.length === entry.wider.length && begins(entry.items, entry.wider)))
      return { entry: { ...entry, items: [] }, first: false }
    // The rule for more tools may say more than the rest, as of what is in a folder, but nothing looser than the word.
    const said = new Map(rest.map((item) => [item.pattern, item.action]))
    const wider = new Map(entry.wider.map((item) => [item.pattern, item.action]))
    if (
      !wider.has("*") &&
      rest.every((item) => wider.get(item.pattern) === item.action) &&
      entry.wider.every((item) => said.has(item.pattern) || RANK[item.action] >= RANK[word!.action])
    )
      return { entry: { ...entry, items: [word!] }, first: true }
    const refused = [...unlifted(about(company, entry.tool), entry.tool)]
    const held = entry.items.filter(
      (item) =>
        item.pattern === "*" ||
        item.action !== "deny" ||
        !refused.some((rule) => Wildcard.covers(rule.pattern, item.pattern)),
    )
    return { entry: { ...entry, items: [{ ...word!, action: strictest(held) }] }, first: false }
  })
  return object([...kept.filter((item) => item.first), ...kept.filter((item) => !item.first)].map((item) => item.entry))
}

const RANK = { allow: 0, ask: 1, deny: 2 }

const strictest = (items: Item[]): Action =>
  (["deny", "ask"] as const).find((action) => items.some((item) => item.action === action)) ?? "allow"

// What the person's rules refuse, in their order, with the later ones that except something from it. In what those
// name, the company's answer counts again. With `asks`, what they ask about is kept as well, and with `all` every rule.
// With `answered`, the others' rules have the person's own among them already, and say alone what holds there.
function refused(
  own: Item[],
  company: Item[],
  tool: string,
  keep: { all?: boolean; asks?: boolean; answered?: boolean } = {},
) {
  if (own.length === 0) return []
  const reached = own.flatMap((item, at) => reach(item, tool).map((pattern) => ({ at, pattern: folded(pattern) })))
  const near = Wildcard.sharing(reached.map((item) => item.pattern))
  const lifts = (item: Item, done: Set<number>) =>
    near(folded(item.pattern)).some((place) => {
      const other = reached[place]!
      return done.has(other.at) && Wildcard.overlap(other.pattern, folded(item.pattern))?.length !== 0
    })
  const names = new Map(own.map((item, at) => [key(item), at]).toReversed() as [string, number][])
  const theirs = company.flatMap((item) =>
    reach(item, tool).map((pattern) => ({
      ...known({ ...item, pattern }),
      named: (keep.answered ? undefined : names.get(key(item))) ?? own.length,
    })),
  )
  const beside = Wildcard.sharing(theirs.map((item) => item.small))
  // The first of the others' rules after which a question of theirs may stay.
  const first = theirs.reduce((at, item) => (item.action === "allow" ? Math.min(at, item.named) : at), own.length)
  const kept = own.reduce(
    (done, item, at) =>
      keep.all ||
      item.action === "deny" ||
      (item.action === "ask" && (keep.asks || at > first)) ||
      (done.size > 0 && lifts(item, done))
        ? done.add(at)
        : done,
    new Set<number>(),
  )
  return [...kept].flatMap((at) => {
    const item = known(own[at]!)
    if (item.action === "deny") return [own[at]!]
    const rules = beside(item.small).map((place) => {
      const rule = theirs[place]!
      return item.action === "ask" && rule.action === "allow" && (keep.asks || rule.named < at)
        ? { ...rule, action: item.action }
        : rule
    })
    return [...(keep.answered ? [] : [own[at]!]), ...answers(item, rules, tool)]
  })
}

const key = (item: Item) => JSON.stringify([item.tool, item.pattern])

// A rule with the longest text in it that has no wildcard: a pattern that covers another one has its text in it.
type Known = Item & { small: string; text: string; plain: boolean }

function known(item: Item): Known {
  const small = folded(item.pattern)
  const texts = small.replace(/ \*$/, "").split(/[*?]/)
  return {
    ...item,
    small,
    text: texts.reduce((longest, text) => (text.length > longest.length ? text : longest)),
    plain: !/[*?]/.test(small),
  }
}

const covers = (rule: Known, other: Known) =>
  other.small.includes(rule.text) && Wildcard.covers(rule.pattern, other.pattern)

// The company's rules for the part one of the person's names. A list of sites has thousands that have next to nothing in
// common with it, such as "https://*.one.example/*" and "https://*.two.example/*": of those the strictest word counts.
function answers(item: Known, company: Known[], tool: string): Item[] {
  const near = company.filter((rule) => {
    if (!rule.plain && !item.plain) return true
    const [text, other] = item.plain ? [item, rule] : [rule, item]
    // Beyond plain letters, folding can join two of them, and the text of a rule that fits is not found then.
    return (text.small.includes(other.text) || /[^ -~]/.test(text.small)) && part(rule, item, tool).length > 0
  })
  if (near.length <= 50)
    return near.flatMap((rule) =>
      part(rule, item, tool).map((pattern) => ({
        tool: rule.tool,
        pattern,
        // An allow not written for a statement that cannot be read asks there (Permission.evaluate).
        action: rule.action === "allow" && unread(pattern) && !unread(rule.pattern) ? ("ask" as const) : rule.action,
      })),
    )
  const whole = near.findLastIndex((rule) => covers(rule, item))
  const rest = near.slice(whole + 1)
  const inside = new Set(rest.filter((rule) => covers(item, rule)))
  const word = { ...item, action: strictest(rest.filter((rule) => !inside.has(rule))) }
  return [
    { ...item, action: strictest([near[whole] ?? item, word]) },
    ...[...inside].map((rule) => ({ ...rule, action: strictest([rule, word]) })),
  ]
}

// The refusals that no later rule lifts for any call. In a long list only a rule for part of the same site or for more
// than it lifts one.
function unlifted(items: Item[], tool: string) {
  const others = items.flatMap((item, at) =>
    item.action === "deny" ? [] : [{ at, ...known({ ...item, pattern: folded(item.pattern) }) }],
  )
  const sharing = Wildcard.sharing(others.map((other) => other.small))
  const last = others.at(-1)?.at ?? -1
  return new Set(
    items.filter((item, at) => {
      if (item.action !== "deny") return false
      if (at > last) return true
      return reach(item, tool).every((pattern) => {
        const own = known({ ...item, pattern: folded(pattern) })
        const near = sharing(own.small).map((place) => others[place]!)
        return near.every(
          (other) =>
            other.at < at ||
            (near.length > 50
              ? !covers(own, other) && !covers(other, own)
              : Wildcard.overlap(own.pattern, other.pattern)?.length === 0),
        )
      })
    }),
  )
}

const unread = (pattern: string) => pattern.startsWith(UNREAD.trim())

const folded = holdbackSpelling

// A folder outside that is refused by its name alone is refused with what is in it (PermissionV2.holdsFolder).
const reach = (item: Item, tool: string) =>
  item.action === "deny" && Wildcard.match("external_directory", tool)
    ? [item.pattern, `${item.pattern.replace(/[\\/]+$/, "")}/*`]
    : [item.pattern]

// The part of a rule that another one names. One that asks to read a file or refuses it means the file in any case, so
// also where this rule spells it with capitals.
function part(rule: Known, item: Known, tool: string) {
  const named = Wildcard.overlap(rule.pattern, item.pattern) ?? [item.pattern]
  const small = item.small
  if (rule.action === "allow" || small === item.pattern || !Wildcard.match("read", tool)) return named
  if (Wildcard.covers(rule.pattern, item.pattern)) return named
  if (Wildcard.covers(rule.pattern, small)) return [item.pattern]
  return [...named, ...(Wildcard.overlap(rule.pattern, small) ?? [small])]
}
