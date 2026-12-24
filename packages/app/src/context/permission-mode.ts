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
 * Whether the person's own settings file lets every edit and every command run. Nothing asks there, so the message box
 * says Full access. One rule that asks or denies is enough for Manual to mean something.
 */
export function ownSettingsAllow(permission: PermissionConfig | undefined) {
  if (typeof permission === "string") return permission === "allow"
  const rules = Object.entries(permission ?? {}).flatMap(([name, rule]) =>
    typeof rule === "string"
      ? [{ name, pattern: "*", action: rule }]
      : Object.entries(rule ?? {}).map(([pattern, action]) => ({ name, pattern, action })),
  )
  return ACTS.every((act) => {
    const matching = rules.filter((rule) => Wildcard.match(act, rule.name))
    const all = matching.findLastIndex((rule) => rule.pattern === "*")
    return all >= 0 && matching.slice(all).every((rule) => rule.action === "allow")
  })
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
const ANSWER_WITHIN_MS = 15_000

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
