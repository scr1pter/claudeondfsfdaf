import { Wildcard } from "@vectordevai/core/util/wildcard"
import { PermissionPolicy } from "@vectordevai/schema/permission-policy"
import type { PermissionRequest } from "@vectordevai/sdk/v2"
import type { useLanguage } from "@/context/language"
import { readable } from "@/context/permission-policy"

/** How much of one command or name the tooltip repeats, and how many of them. The question shows them all. */
const MAX = 160
const MAX_ITEMS = 5

/**
 * What Allow always would save for this request, in the words of its button's tooltip: which commands, files or sites,
 * in which repository and until when, and which parts of the question would ask again. A request whose saved key says
 * less than it opens (a terminal's id, the platform's name) has a sentence of its own.
 */
export function alwaysScope(
  request: Pick<PermissionRequest, "permission" | "patterns" | "always"> & Partial<Pick<PermissionRequest, "metadata">>,
  repository: string,
  t: ReturnType<typeof useLanguage>["t"],
) {
  // A site is saved as itself and as all of its pages.
  const saved = request.always.filter((item) => !request.always.includes(`${item}/*`))
  const rest = PermissionPolicy.whole(request)
    ? []
    : request.patterns.filter((item) => !request.always.some((rule) => Wildcard.match(item, rule)))
  const list = (items: string[]) => {
    const names = [...new Set(items)]
    if (names.length <= MAX_ITEMS) return names.join(", ")
    const more = t("session.permission.always.more", { count: (names.length - MAX_ITEMS).toLocaleString("en-US") })
    return `${names.slice(0, MAX_ITEMS).join(", ")} ${more}`
  }
  const names = () => list(saved.map(short))
  const allows = () => {
    if (saved.includes("*")) return t("session.permission.always.any", { repository })
    if (request.permission === "unsandboxed_shell") return t("session.permission.always.unsandboxed", { repository })
    if (request.permission === PermissionPolicy.TERMINAL) return t("session.permission.always.terminal")
    if (request.permission === PermissionPolicy.TERMINAL_INPUT) return t("session.permission.always.typing")
    if (request.permission === PermissionPolicy.WORKFLOW) return t("session.permission.always.workflow", { repository })
    if (request.permission === "doom_loop") return t("session.permission.always.repeat", { repository, names: names() })
    if (request.permission !== "bash") return t("session.permission.always.names", { repository, names: names() })
    const commands = saved.map((item) =>
      item.endsWith(" *")
        ? t("session.permission.always.prefix", { command: short(item.slice(0, -2)) })
        : t("session.permission.always.exact", { command: short(item) }),
    )
    return t("session.permission.always.commands", { repository, commands: list(commands) })
  }
  return [
    allows(),
    ...(PermissionPolicy.allowsByName(request.permission, saved) ? [t("session.permission.always.outside")] : []),
    ...(rest.length > 0 ? [t("session.permission.always.rest", { rest: list(rest.map(short)) })] : []),
  ].join(" ")
}

function short(text: string) {
  // The mark the engine puts before a statement it cannot read in full.
  const shown = readable(text.replace(/^#unread /, ""))
  return shown.length > MAX ? `${shown.slice(0, MAX)}…` : shown
}
