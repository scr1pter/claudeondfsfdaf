export * as ClaudeVersion from "./claude-version"

const FAMILY = "opus|sonnet|haiku|fable|mythos"
// Providers write the version behind the family or in front of it, with a dot, a dash or nothing between the digits. A
// longer number behind it is a date.
const NAME = new RegExp(
  `(?:claude|duo-chat)-(?:(${FAMILY})-?(?:(latest|preview)|(\\d)(?:[.-]?(\\d{1,2}))?(?!\\d))|(\\d)(?:[.-]?(\\d{1,2}))?-(${FAMILY}))`,
  "i",
)

/**
 * Which Claude a provider calls `name`, or undefined for another model and one without a version. The version is a
 * number to compare: 407 is 4.7. A name that always means the newest one is above every version.
 */
export function read(name: string) {
  const match = NAME.exec(name)
  if (!match) return undefined
  const family = (match[1] ?? match[7]).toLowerCase()
  const alias = match[2]?.toLowerCase()
  if (alias) return { family, version: alias === "latest" ? Infinity : PREVIEW, preview: alias === "preview" }
  return { family, version: Number(match[3] ?? match[5]) * 100 + Number(match[4] ?? match[6] ?? 0), preview: false }
}

// Mythos Preview, the one Claude with a word for its version, takes what 4.7 takes but for the xhigh effort.
const PREVIEW = 407
