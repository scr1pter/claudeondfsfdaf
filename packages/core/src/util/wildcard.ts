export * as Wildcard from "./wildcard"

export function match(input: string, pattern: string) {
  const normalized = input.replaceAll("\\", "/")
  // The desktop renderer has no `process` (VS-23d's holdback runs there), so it matches with case, as on Linux.
  const windows = typeof process !== "undefined" && process.platform === "win32"
  // A name without a wildcard needs no expression. With hundreds of browser rules each turn compares thousands of them.
  if (!windows && !/[*?]/.test(pattern)) return normalized === pattern.replaceAll("\\", "/")

  let escaped = pattern
    .replaceAll("\\", "/")
    .replace(/[.+^${}()|[\]\\]/g, "\\$&")
    .replace(/\*/g, ".*")
    .replace(/\?/g, ".")

  if (escaped.endsWith(" .*")) escaped = escaped.slice(0, -3) + "( .*)?"

  return new RegExp("^" + escaped + "$", windows ? "si" : "s").test(normalized)
}
