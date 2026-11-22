export * as HostedAgent from "./hosted-agent"

import path from "node:path"
import { Hosted } from "@vectordevai/schema/hosted"

/*
 * The engine on a cloud computer (contract WP A54). hostd starts the agent with `VECTOR_HOSTED=1`, the session's id,
 * the run-API host and the path of its own Unix socket (packages/hosted-computer/src/hostd.ts `agentEnv`), and with no
 * secret of any kind: the provider's egress proxy adds the session's run token to requests for the run-API host only.
 * This is the one place that reads those variables. Every hosted path (Codium through the run-API host, the computer
 * tool, tool-call bounds and git through hostd's socket) is a no-op when `read` answers nothing, so a desktop, a CLI
 * and a GitHub run behave exactly as before.
 */

/** The host rule hostd applies to its own `--run-host` argument (hostd.ts `HOST`). */
export const HOST = /^(?=.{4,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/

export type Info = {
  /** Where Codium and the session's other requests go (the provider's proxy adds the run token there). */
  readonly runHost: string
  readonly session: string
  /** hostd's socket: `POST /v1/computer`, `POST /v1/tool`, `POST /v1/git`, `GET /v1/status`. */
  readonly socket: string
}

/**
 * The cloud computer this engine runs on, or nothing. All four variables must be exactly as hostd writes them: anything
 * else (a missing or malformed host, session or socket path) reads as not hosted.
 */
export function read(env: Readonly<Record<string, string | undefined>> = process.env): Info | undefined {
  if (env.VECTOR_HOSTED !== "1") return undefined
  const runHost = env.VECTOR_HOSTED_RUN_HOST
  const session = env.VECTOR_HOSTED_SESSION
  const socket = env.VECTOR_COMPUTER_SOCKET
  if (!runHost || !HOST.test(runHost)) return undefined
  if (!session || !Hosted.SESSION_ID.test(session)) return undefined
  if (!socket || !path.isAbsolute(socket)) return undefined
  return { runHost, session, socket }
}

/** Codium's chat endpoint on the run-API host (api/_lib/model-plan-caller.ts accepts the run token there). */
export function chatURL(info: Info) {
  return `https://${info.runHost}/api/model-plans/chat`
}

/** Codium's catalog on the run-API host. */
export function catalogURL(info: Info) {
  return `https://${info.runHost}/api/model-plans/models`
}
