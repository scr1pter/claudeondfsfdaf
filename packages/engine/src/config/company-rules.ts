export * as ConfigCompanyRules from "./company-rules"

import { holdbackSpelling } from "@vectordevai/core/review/permission"
import { ConfigPermissionV1 } from "@vectordevai/core/v1/config/permission"
import { Wildcard } from "@vectordevai/core/util/wildcard"
import { mapValues, pickBy, sortBy } from "remeda"
import { Permission } from "@/permission"
import { UNREAD } from "@/tool/shell/unread"

type Rules = ConfigPermissionV1.Info
type Action = ConfigPermissionV1.Action
/** One `alone` is what another rule says for just that pattern: of a folder, not of what is in it. */
type Item = { tool: string; pattern: string; action: Action; alone?: boolean }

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
 * Rules with all files of a repository merged into them, where what a `file` names again of the `earlier` ones kept its
 * place. What it refuses or asks about there behind a looser rule of its own stands behind that one here too, or that one
 * before it. What the person's own files name keeps its place (inOrder), and so does what the `nearer` ones say.
 */
export function nested(rules: Rules, file: Rules, earlier: Rules, person: Rules = {}, nearer: Rules = {}): Rules {
  const inside = mapValues(rules, (rule, tool): ConfigPermissionV1.Rule => {
    const own = file[tool]
    if (typeof rule === "string" || own === undefined || typeof own === "string") return rule
    const names = (owner: Rules) => {
      const said = owner[tool] ?? {}
      return Object.keys(typeof said === "string" ? { "*": said } : said)
    }
    return behind(rule, Object.keys(own), names(earlier), names(person), names(nearer), (pattern) =>
      reach({ tool, pattern, action: rule[pattern]! }, tool).map(folded),
    )
  })
  // The file's own word for more tools keeps the say on what else was said of this one, and on what this one allows.
  return behind(
    inside,
    Object.keys(file),
    Object.keys(earlier),
    Object.keys(person),
    Object.keys(nearer),
    (tool) => [tool],
    (rule, tool, other) => {
      const [own, word, last] = [file[tool]!, inside[other], nearer[tool] ?? {}]
      if (typeof word !== "string" || !Wildcard.covers(other, tool)) return
      if (typeof rule === "string" || typeof own === "string") return rule
      return mapValues(
        pickBy(rule, (_, pattern) => Object.hasOwn(own, pattern) || Object.hasOwn(last as object, pattern)),
        (action) => (RANK[action] < RANK[word] ? word : action),
      )
    },
  )
}

// Tools or patterns, where each named `again` that `file` is stricter about than about one it names before it goes behind
// that one. Where that would lift what others refuse in between, or move one of the person's, what the file allows goes
// before it instead. `alone` is what is left of a rule under one of the file's own for more tools.
function behind<T extends ConfigPermissionV1.Rule>(
  rules: Record<string, T>,
  file: string[],
  again: string[],
  person: string[],
  nearer: string[],
  spellings: (name: string) => string[],
  alone?: (rule: T, name: string, other: string) => T | undefined,
): Record<string, T> {
  const places = new Map(file.map((name, at) => [name, at]))
  const [before, persons, others] = [new Set(again), new Set(person), new Set(nearer)]
  const ranks = mapValues(rules, (rule: ConfigPermissionV1.Rule) =>
    (typeof rule === "string" ? [rule] : Object.values(rule)).map((action) => RANK[action]),
  )
  const least = (name: string) => Math.min(...(ranks[name] ?? []))
  const most = (name: string) => Math.max(...(ranks[name] ?? []))
  const reached = Object.keys(rules).flatMap((name) => spellings(name).map((pattern) => ({ name, pattern })))
  const sharing = Wildcard.sharing(reached.map((item) => item.pattern))
  const near = (name: string) =>
    new Set(
      spellings(name).flatMap((pattern) =>
        sharing(pattern)
          .map((at) => reached[at]!)
          .filter((other) => Wildcard.overlap(other.pattern, pattern)?.length !== 0)
          .map((other) => other.name),
      ),
    )
  const done = file.reduce(
    (done, name, at) => {
      // What a nearer file names of this has the say there, but its word for more than this is one as the file's own.
      const theirs = (other: string) => others.has(other) && !Wildcard.covers(other, name)
      const own = (other: string) => (places.get(other) ?? at) < at && !theirs(other)
      const looser = (other: string) => own(other) && least(other) < most(name)
      if (!before.has(name) || !(most(name) > 0)) return done
      const place = done.order.indexOf(name)
      if (!done.order.some((other, there) => there > place && looser(other))) return done
      const fitting = near(name)
      const last = done.order.findLastIndex((other) => looser(other) && fitting.has(other))
      if (last < place) return done
      const passed = done.order.slice(place + 1, last + 1)
      const between = passed.filter((other) => fitting.has(other))
      const lifted = (other: string) => most(other) > least(name)
      const under = (rule: T, other: string) =>
        own(other) && !(others.has(other) && lifted(other)) ? alone?.(rule, name, other) : undefined
      const rule = done.rules[name]!
      const lifts = (other: string) => lifted(other) && under(rule, other) === undefined
      // What the file itself excepts from it further on, or a nearer one does, stays behind it.
      const excepts = (other: string) => (theirs(other) || places.get(other)! > at) && least(other) < most(name)
      if (persons.has(name) || between.some((other) => lifts(other) || excepts(other))) {
        const allowed = new Set(passed.filter((other) => own(other) && most(other) === 0 && !persons.has(other)))
        // Before them, what the file allows would no longer answer the person's other questions.
        const asked = passed.filter((other) => persons.has(other) && most(other) > 0)
        if (asked.some((other) => [...near(other)].some((item) => allowed.has(item)))) return done
        const rest = done.order.slice(place).filter((other) => !allowed.has(other))
        return { ...done, order: [...done.order.slice(0, place), ...allowed, ...rest] }
      }
      return {
        order: [...done.order.slice(0, place), ...passed, name, ...done.order.slice(last + 1)],
        rules: alone
          ? { ...done.rules, [name]: between.reduce((rule, other) => under(rule, other) ?? rule, rule) }
          : done.rules,
      }
    },
    { order: Object.keys(rules), rules },
  )
  return Object.fromEntries(done.order.map((name) => [name, done.rules[name]!]))
}

/**
 * What the person's rules refuse, with what they except from it: there the company's answer counts, but for what it
 * refuses (Permission.hold). An agent's rules are given with those for every agent that come `before` them. `all` are
 * the rules of the same place, also those left out of `rules`: a question behind one of them stays as it does in `over`.
 */
export function ceiling(rules: Rules, company: Rules, all: Rules, before: Rules = {}): Rules {
  if (Object.keys(company).length === 0) return rules
  const own = finder([before, rules].flatMap(itemsOf))
  const said = finder(itemsOf(all))
  const theirs = finder(itemsOf(company).filter((item) => item.action !== "deny"))
  return object(
    entries([before, rules, company], (tool) =>
      refused(own(tool), theirs(tool), tool, {
        all: Object.keys(before).length > 0,
        questions: true,
        said: said(tool),
      }),
    ),
  )
}

/**
 * An agent's rules with a company's questions over them for the tools a `repository` names for that agent, but for what
 * the `person` says there for it.
 */
export function asked(rules: Rules, repository: Rules, company: Rules, person: Rules): Rules {
  const about = (owner: Rules) => finder(itemsOf(owner).filter((item) => item.action !== "deny"))
  const questions = about(company)
  const answered = about(person)
  return stricter(
    rules,
    object(
      entries(
        [company, person, repository],
        (tool) => refused(questions(tool), answered(tool), tool, { questions: true }),
        [Object.keys(repository)],
      ),
    ),
  )
}

/** One owner's rules, those for one agent behind those for every agent, with what a `later` file excepts from them. */
type Owner = { rules: Rules[]; later?: Rules[] }

/**
 * The last of the rules, which are given in the order they count, with what each owner refuses behind it wherever one of
 * them allows or asks. What an owner excepts from its own refusals is answered as it was before. Of `named`, where it is
 * given, only the tools have an entry.
 */
export function held(rules: Rules[], owners: Owner[], named?: Rules): Rules {
  const lists = rules.map(listed)
  const last = lists.at(-1)!
  const others = owners.map((owner) => ({ rules: owner.rules.map(listed), later: (owner.later ?? []).map(listed) }))
  const refuses = others.flatMap((owner) => owner.rules.flatMap((list) => list.refuses))
  // Files have an entry in any case, since a refusal means them in more than one spelling.
  const all = [...rules, ...owners.flatMap((owner) => [...owner.rules, ...(owner.later ?? [])]), { read: {} }]
  return object(
    entries(
      all,
      (tool) => {
        const earlier = lists.slice(0, -1).flatMap((list) => list.about(tool))
        return others.reduce((done, owner) => {
          const denies = owner.rules.flatMap((list) => list.about(tool)).filter((item) => item.action === "deny")
          if (denies.length === 0) return done
          const both = shared(denies, tool)
          // A later file excepts something from the rules for as many agents, but for what it refuses there itself.
          const own = owner.rules.flatMap((list, at) => [
            ...list.about(tool),
            ...(owner.later[at]?.about(tool) ?? []).flatMap((item) => (item.action === "deny" ? both(item) : [item])),
          ])
          const before = lasting([...earlier, ...done], tool)
          const again = refused(own, before, tool, { answered: true })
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
        }, last.about(tool))
      },
      [[...Object.keys(rules.at(-1)!), ...refuses], ...(named ? [Object.keys(named)] : [])],
    ),
  )
}

// Finds what some refusals and another one both name. Where that would be a long list, the other one stands for it.
function shared(denies: Item[], tool: string) {
  const reached = denies.flatMap((item) => reach(item, tool))
  const near = Wildcard.sharing(reached)
  return (item: Item) =>
    reach(item, tool).flatMap((pattern) => {
      const places = near(pattern)
      if (places.length > 50) return [{ ...item, pattern }]
      return places.flatMap((place) =>
        (Wildcard.overlap(reached[place]!, pattern) ?? [pattern]).map((part) => ({ ...item, pattern: part })),
      )
    })
}

type List = { about: (tool: string) => Item[]; refuses: string[] }

// The rules one by one, their folders spelled as they are asked about. Agents share most of them, so each owner's are
// listed once.
function listed(rules: Rules): List {
  const known = LISTS.get(rules)
  if (known) return known
  const items = Permission.fromConfig(rules).map((rule) => ({
    tool: rule.permission,
    pattern: rule.pattern,
    action: rule.action,
  }))
  const about = finder(items)
  const list = {
    about: (tool: string) =>
      tool === "external_directory" ? about(tool).filter((item) => !fitsNone(item)) : about(tool),
    refuses: [...new Set(items.filter((item) => item.action === "deny").map((item) => item.tool))],
  }
  LISTS.set(rules, list)
  return list
}

// Folders are asked about in one spelling, in which only their own rules are read. So one for more tools that allows
// `/work/private/` or asks there fits none, and would behind theirs.
const fitsNone = (item: Item) =>
  item.action !== "deny" && item.tool !== "external_directory" && spelled(item, "external_directory") !== item.pattern

const LISTS = new WeakMap<Rules, List>()

// Finds what some rules say about a tool, in their order: those for it and those for more tools.
function finder(items: Item[]) {
  const tools = Map.groupBy(
    items.map((item, at) => ({ item, at })),
    ({ item }) => Wildcard.spelled(item.tool),
  )
  const wide = [...tools.keys()].filter(wild)
  return (tool: string) => {
    const own = Wildcard.spelled(tool)
    return [own, ...wide.filter((name) => name !== own && Wildcard.covers(name, own))]
      .flatMap((name) => tools.get(name) ?? [])
      .toSorted((one, other) => one.at - other.at)
      .map(({ item }) => item)
  }
}

type Join = (own: Item[], theirs: Item[], tool: string) => Item[]

function combined(rules: Rules, next: Rules, join: Join): Rules {
  if (Object.keys(next).length === 0) return rules
  if (Object.keys(rules).length === 0) return next
  const own = finder(itemsOf(rules))
  const theirs = finder(itemsOf(next))
  return words(
    entries([rules, next], (tool) => {
      const said = theirs(tool)
      return said.length === 0 ? own(tool) : join(own(tool), said, tool)
    }),
    theirs,
  )
}

type Entry = { tool: string; items: Item[]; wider: Item[] }

// Each tool either side names has an entry with all that both say about it, also in their rules for more tools, and it
// stands behind the entries for more tools: so the last rule that fits is one of its own. Where lists of names are given,
// only the tools that one of each list has do.
function entries(rules: Rules[], join: (tool: string) => Item[], named: string[][] = []) {
  const names = named.map(among)
  const tools = common(
    [...new Set(rules.flatMap((item) => Object.keys(item)))].filter((tool) => names.every((name) => name.share(tool))),
  ).filter((tool) => names.every((name) => name.cover(tool)))
  const covering = tools.filter(wild)
  const order = sortBy(tools, (tool) => covering.filter((name) => name !== tool && Wildcard.covers(name, tool)).length)
  const wide = order.filter(wild)
  const done = order.reduce((done, tool) => {
    const wider = wide.findLast((name) => done.has(name) && Wildcard.covers(name, tool))
    return done.set(tool, { tool, items: lasting(join(tool), tool), wider: done.get(wider ?? "")?.items ?? [] })
  }, new Map<string, Entry>())
  return [...done.values()]
}

const wild = (name: string) => /[*?]/.test(name)

// Whether some names have a tool among them, or share some of its with it. A name without a wildcard is one tool.
function among(list: string[]) {
  const names = new Set(list)
  const wide = [...names].filter(wild)
  return {
    cover: (tool: string) => names.has(tool) || wide.some((name) => Wildcard.covers(name, tool)),
    share: (tool: string) =>
      names.has(tool) || (wild(tool) ? [...names] : wide).some((name) => Wildcard.overlap(name, tool)?.length !== 0),
  }
}

// Two rules such as "mcp_*" and "*_delete" both name some tools: those have an entry too.
function common(tools: string[]): string[] {
  const wide = tools.filter(wild)
  if (wide.length > 200) return tools
  const found = wide
    .flatMap((one, at) =>
      wide
        .slice(at + 1)
        .flatMap((other) =>
          Wildcard.covers(one, other) || Wildcard.covers(other, one) ? [] : (Wildcard.overlap(one, other) ?? []),
        ),
    )
    .filter((tool) => !tools.includes(tool))
  return found.length === 0 ? tools : common([...new Set([...tools, ...found])])
}

const itemsOf = (rules: Rules): Item[] =>
  Object.entries(rules).flatMap(([tool, rule]) =>
    Object.entries(typeof rule === "string" ? { "*": rule } : rule).map(([pattern, action]) => ({
      tool,
      pattern,
      action,
    })),
  )

// The last rule that fits counts: of a pattern named twice the last one, and none before the last "*". What is in a
// folder that is refused by its name stays refused where a later rule names the folder alone.
function lasting(items: Item[], tool: string) {
  const last = new Map(items.map((item) => [item.pattern, item.action]))
  const all = items.flatMap((item) =>
    tool === "external_directory" && !item.alone && last.get(item.pattern) !== "deny"
      ? reach(item, tool).map((pattern) => ({ ...item, pattern }))
      : [item],
  )
  const places = new Map(all.map((item, at) => [item.pattern, at]))
  const from = places.get("*") ?? 0
  return all.filter((item, at) => at >= from && places.get(item.pattern) === at)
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
function words(all: Entry[], company: (tool: string) => Item[]): Rules {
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
    const refused = [...unlifted(company(entry.tool), entry.tool)]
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
// name, the company's answer counts again. With `questions`, what they ask about is kept too, but for the company's
// answer to it, with `asks`, their question holds over that, and with `all` every rule is kept.
// With `answered`, the others' rules have the person's own among them already, and say alone what holds there. What
// they `said` that is not among their rules here came before those.
function refused(
  own: Item[],
  company: Item[],
  tool: string,
  keep: { all?: boolean; asks?: boolean; questions?: boolean; answered?: boolean; said?: Item[] } = {},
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
  const before = new Set(keep.said?.map(key))
  const theirs = company.flatMap((item) =>
    reach(item, tool).map((pattern) => ({
      ...known({ ...item, pattern }),
      named: (keep.answered ? undefined : names.get(key(item))) ?? (before.has(key(item)) ? -1 : own.length),
    })),
  )
  const beside = Wildcard.sharing(theirs.map((item) => item.small))
  // The first of the others' rules after which a question of theirs may stay.
  const first = theirs.reduce((at, item) => (item.action === "allow" ? Math.min(at, item.named) : at), own.length)
  // A question a later rule of theirs answers has no say, and would bring that rule along.
  const asks = (item: Item, at: number) =>
    !own.slice(at + 1).some((rule) => reach(rule, tool).some((pattern) => Wildcard.covers(pattern, item.pattern)))
  const kept = own.reduce(
    (done, item, at) =>
      keep.all ||
      item.action === "deny" ||
      (item.action === "ask" && (keep.asks || at > first || (keep.questions && asks(item, at)))) ||
      (done.size > 0 && lifts(item, done))
        ? done.add(at)
        : done,
    new Set<number>(),
  )
  // Beside few exceptions a long list is spelled out in each. Beside many, only a part of it is.
  const most = Math.max(50, 5000 / [...kept].filter((at) => own[at]!.action !== "deny").length)
  const found = [...kept].flatMap((at) => {
    const item = known(own[at]!)
    if (item.action === "deny") return [own[at]!]
    const rules = beside(item.small).map((place) => {
      const rule = theirs[place]!
      return item.action === "ask" && rule.action === "allow" && (keep.asks || rule.named < at)
        ? { ...rule, action: item.action }
        : rule
    })
    const said = answers(item, rules, tool, most).map((answer) => ({ ...answer, alone: true }))
    return [...(keep.answered ? [] : [own[at]!]), ...said]
  })
  return tool === "external_directory" ? spelledRight(notAgain(found), own) : found
}

// A folder alone that is refused before already is not refused again, as that would take in what is allowed in it.
const notAgain = (found: Item[]) =>
  found.filter((item, at) => {
    if (!item.alone || item.action !== "deny" || wild(item.pattern)) return true
    const last = found
      .slice(0, at)
      .findLast((rule) => reach(rule, "external_directory").some((pattern) => Wildcard.covers(pattern, item.pattern)))
    return last?.action !== "deny"
  })

// Folders are asked about in one spelling: a rule for `/work/private/` is for `/work/private`, and not for what is in it.
// So where the person refuses that folder, no such rule is left beside what they say of the folders in it.
function spelledRight(found: Item[], own: Item[]) {
  const others = found.filter((item) => item.action !== "deny" && spelled(item, "external_directory") !== item.pattern)
  if (others.length === 0) return found
  const rules = own.flatMap((item) =>
    reach({ ...item, pattern: spelled(item) }, "external_directory").map((pattern) => ({ ...item, pattern })),
  )
  const refused = new Set(
    others.filter((item) => {
      const pattern = spelled(item, "external_directory")
      const last = rules.findLast((rule) => Wildcard.overlap(rule.pattern, pattern)?.length !== 0)
      return last?.action === "deny" && Wildcard.covers(last.pattern, pattern)
    }),
  )
  return found.filter((item) => !refused.has(item))
}

const spelled = (item: Item, tool = item.tool) =>
  Permission.fromConfig({ [tool]: { [item.pattern]: item.action } })[0]!.pattern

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
// common with it, such as "https://*.one.example/*" and "https://*.two.example/*": of more than `most` the strictest word
// counts.
function answers(item: Known, company: Known[], tool: string, most: number): Item[] {
  const near = company.filter((rule) => {
    if (!rule.plain && !item.plain) return true
    const [text, other] = item.plain ? [item, rule] : [rule, item]
    // Beyond plain letters, folding can join two of them, and the text of a rule that fits is not found then.
    return (text.small.includes(other.text) || /[^ -~]/.test(text.small)) && part(rule, item, tool).length > 0
  })
  if (near.length <= most)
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
