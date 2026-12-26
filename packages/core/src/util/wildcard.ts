export * as Wildcard from "./wildcard"

// "*" stands for any text and "?" for one character. "ls *" matches "ls" alone too.
export function match(input: string, pattern: string) {
  const [text, rule] = [spelled(input), spelled(pattern)]
  return (rule.endsWith(" *") && fits(text, rule.slice(0, -2))) || fits(text, rule)
}

/**
 * Whether a pattern matches all that another one does: it matches its text then, but a "?" is one character only, and
 * "ls *" matches "ls" alone too.
 */
export function covers(pattern: string, other: string) {
  if (pattern === "*" || pattern === other) return true
  if (pattern.includes("?") && other.includes("*")) return false
  return match(other, pattern) && (!other.endsWith(" *") || match(other.slice(0, -2), pattern))
}

/** A text or a pattern as they are compared. */
export function spelled(text: string) {
  // The desktop renderer has no `process` (VS-23d's holdback runs there), so it matches with case, as on Linux.
  const windows = typeof process !== "undefined" && process.platform === "win32"
  return (windows ? text.toLowerCase() : text).replaceAll("\\", "/")
}

// Read letter by letter, not with an expression: a pattern with many wildcards would take ages to say no, and with
// hundreds of browser rules each turn compares thousands of them.
function fits(text: string, rule: string) {
  // Where to go on from when what follows a "*" does not fit: the "*" takes one character more.
  const back = { star: -1, at: 0 }
  const now = { rule: 0, at: 0 }
  while (now.at < text.length) {
    if (rule[now.rule] === "*") {
      back.star = now.rule++
      back.at = now.at
      continue
    }
    if (rule[now.rule] === text[now.at] || rule[now.rule] === "?") {
      now.rule++
      now.at++
      continue
    }
    if (back.star < 0) return false
    now.rule = back.star + 1
    now.at = ++back.at
  }
  return /^\**$/.test(rule.slice(now.rule))
}

/**
 * The patterns for what two patterns both match, or undefined where they have too many wildcards to work that out.
 * "ls *" matches "ls" alone too, so the two are worked out apart.
 */
export function overlap(first: string, second: string) {
  const [one, other] = [spelled(first), spelled(second)]
  if (one === "*" || one === other) return [other]
  if (other === "*") return [one]
  const plain = [one, other].find((pattern) => !/[*?]/.test(pattern))
  if (plain !== undefined) return match(plain, plain === one ? other : one) ? [plain] : []
  // Several "*" in a row stand for what one does, but "ls **" does not match "ls" alone.
  const stars = (pattern: string) => pattern.split(/\*+/).length - 1
  if (stars(one) * stars(other) > 12) return
  if (differ(ends(one), ends(other))) return []
  const apart = (pattern: string) =>
    (pattern.endsWith(" *") ? [pattern.slice(0, -2), pattern] : [pattern]).map((part) => part.replace(/\*+/g, "*"))
  const found = new Set(apart(one).flatMap((a) => apart(other).flatMap((b) => meet(a, b))))
  return [...found].map((pattern) =>
    pattern.endsWith(" *") && !found.has(pattern.slice(0, -2)) ? `${pattern}*` : pattern,
  )
}

/**
 * Finds the places in a list, from one on, of the patterns that may match something another pattern matches too. For a
 * long list that is looked through for many patterns.
 */
export function sharing(list: readonly string[]) {
  const all = list.map((pattern, at) => ({ ...ends(spelled(pattern)), at }))
  return (pattern: string, from = 0) => {
    const own = ends(spelled(pattern))
    return all.filter((other) => other.at >= from && !differ(own, other)).map((other) => other.at)
  }
}

type Ends = { start: string; end: string }

// Whether two patterns begin or end with different text, so that nothing matches both. Lists of sites hold thousands of
// patterns, nearly all of which are told apart here.
const differ = (one: Ends, other: Ends) =>
  !(one.start.startsWith(other.start) || other.start.startsWith(one.start)) ||
  !(one.end.endsWith(other.end) || other.end.endsWith(one.end))

// The text before a pattern's first wildcard and after its last one. "ls *" matches "ls" alone too.
function ends(pattern: string): Ends {
  const text = pattern.endsWith(" *") ? pattern.slice(0, -2) : pattern
  const first = text.search(/[*?]/)
  return {
    start: first === -1 ? text : text.slice(0, first),
    end: text === pattern ? text.slice(Math.max(text.lastIndexOf("*"), text.lastIndexOf("?")) + 1) : "",
  }
}

function meet(one: string, other: string): string[] {
  if (one === "*" || one === other) return [other]
  if (other === "*") return [one]
  if (!one || !other) return /^\**$/.test(one + other) ? [""] : []
  if (one[0] !== "*" && other[0] !== "*") {
    if (one[0] !== other[0] && one[0] !== "?" && other[0] !== "?") return []
    return meet(one.slice(1), other.slice(1)).map((rest) => (one[0] === "?" ? other[0] : one[0]) + rest)
  }
  if (one[0] === other[0])
    return [...meet(one.slice(1), other), ...meet(one, other.slice(1))].map((rest) =>
      rest.startsWith("*") ? rest : `*${rest}`,
    )
  const [star, text] = one[0] === "*" ? [one, other] : [other, one]
  return [...meet(star.slice(1), text), ...meet(star, text.slice(1)).map((rest) => text[0] + rest)]
}
