export * as Wildcard from "./wildcard"

// "*" stands for any text and "?" for one character. "ls *" matches "ls" alone too.
export function match(input: string, pattern: string) {
  // The desktop renderer has no `process` (VS-23d's holdback runs there), so it matches with case, as on Linux.
  const windows = typeof process !== "undefined" && process.platform === "win32"
  const plain = (text: string) => (windows ? text.toLowerCase() : text).replaceAll("\\", "/")
  const [text, rule] = [plain(input), plain(pattern)]
  return (rule.endsWith(" *") && fits(text, rule.slice(0, -2))) || fits(text, rule)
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
