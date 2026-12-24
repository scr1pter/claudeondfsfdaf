import { PermissionMode } from "@vectordevai/schema/permission-mode"
import { Wildcard } from "@vectordevai/core/util/wildcard"
import type { PermissionConfig, Session, VectorClient } from "@vectordevai/sdk/v2/client"
import { Persist, storageOf } from "@/utils/persist"
import type { ServerScope } from "@/utils/server-scope"
import type { Platform } from "./platform"

// Telling the engine the mode of the message box. The engine keeps it with the conversation and asks by it
// (packages/engine/src/session/manual.ts); this window only says what the person chose.

/** What Manual asks before: every change to a file and every command. */
const ACTS = ["edit", "bash"]

/**
 * What the person's own settings file lets run without a question. `everything`: every edit and every command, so
 * nothing asks and the message box says Full access. `some`: any edit or any command, so Manual does not ask before
 * each one. One rule that asks or denies is enough for Manual to mean something.
 */
export function ownSettingsAllow(permission: PermissionConfig | undefined): "everything" | "some" | "nothing" {
  if (typeof permission === "string") return permission === "allow" ? "everything" : "nothing"
  const rules = Object.entries(permission ?? {}).flatMap(([name, rule]) =>
    typeof rule === "string"
      ? [{ name, pattern: "*", action: rule }]
      : Object.entries(rule ?? {}).map(([pattern, action]) => ({ name, pattern, action })),
  )
  // The last rule that matches counts, so nothing before a rule for everything does.
  const counting = ACTS.map((act) => {
    const matching = rules.filter((rule) => Wildcard.match(act, rule.name))
    return matching.slice(
      Math.max(
        0,
        matching.findLastIndex((rule) => rule.pattern === "*"),
      ),
    )
  })
  if (counting.every((rules) => rules[0]?.pattern === "*" && rules.every((rule) => rule.action === "allow")))
    return "everything"
  return counting.flat().some((rule) => rule.action === "allow") ? "some" : "nothing"
}

/**
 * This app's key for one server. Whoever sets Manual with it is the only one who can loosen that conversation, so it is
 * made here, kept in the app's own storage, and shown to that server alone. It is read afresh each time: another window
 * may have made it.
 */
export async function modeKey(scope: ServerScope, platform: Pick<Platform, "platform" | "storage">) {
  const target = Persist.serverGlobal(scope, "mode-key")
  const storage = storageOf(target, platform)
  const held = await storage.getItem(target.key)
  if (held) return held
  const key = Array.from(crypto.getRandomValues(new Uint8Array(32)), (byte) => byte.toString(16).padStart(2, "0"))
  await storage.setItem(target.key, key.join(""))
  return (await storage.getItem(target.key)) ?? key.join("")
}

/** How long the engine may take to answer. Every later choice and message of the conversation waits for this one. */
export const ANSWER_WITHIN_MS = 10_000

/**
 * The last question before words leave. A mode picked while they wait is in the engine before they go, and then the
 * question is asked again. Taken or not, the engine has the mode the message box says.
 */
export async function mayLeave(
  allowed: () => Promise<boolean>,
  changing: () => Promise<boolean> | undefined,
): Promise<boolean> {
  if (!(await allowed())) return false
  const picked = changing()
  if (!picked) return true
  await picked
  return mayLeave(allowed, changing)
}

/** Sets the mode of a conversation. `refused`: it is in Manual, and another window's to loosen. */
export function setMode(
  client: { session: Pick<VectorClient["session"], "mode"> },
  input: { sessionID: string; directory: string; mode: PermissionMode.Mode; key: string },
): Promise<{ session: Session } | { refused: boolean; error: unknown }> {
  return client.session.mode(input, { throwOnError: false, signal: AbortSignal.timeout(ANSWER_WITHIN_MS) }).then(
    (result) =>
      result.data ? { session: result.data } : { refused: result.response?.status === 403, error: result.error },
    (error: unknown) => ({ refused: false, error }),
  )
}
