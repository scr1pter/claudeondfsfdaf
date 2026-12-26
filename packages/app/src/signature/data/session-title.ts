// What a session without a name of its own is called, and the sessions that only hold a launched agent.
import type { Session } from "@vectordevai/sdk/v2/client"

/** The engine names a session after the moment it was made, until its first message gives it a title. */
const UNNAMED = /^New session - \d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/

export const unnamed = (title: string | undefined) => !!title && UNNAMED.test(title)

/** The title as the new design shows it. The stored one stays as it is. */
export const shownTitle = (title: string, name: string) => (unnamed(title) ? name : title)

/** Written into the session that an agent launched from a new session works for. Its box was empty then. */
export const LAUNCH_ONLY = { vector: { kind: "agent-launch" } }

export function madeForLaunch(session: Pick<Session, "metadata"> | undefined) {
  const written = session?.metadata?.vector
  return !!written && typeof written === "object" && "kind" in written && written.kind === LAUNCH_ONLY.vector.kind
}

/**
 * Its mark alone leaves it out of the lists. Once it has an agent's name, which stands in the mark too, it has a row, and
 * by the mark the engine knows that the first message may still name it.
 */
export const leftOutForLaunch = (session: Pick<Session, "metadata"> | undefined) =>
  madeForLaunch(session) && !(session?.metadata?.vector as { name?: unknown }).name

/**
 * Nothing was ever said in it and it was not renamed. The first message writes its agent and model into the session. When
 * it changed says nothing: the desktop writes to it as well.
 */
export const unused = (session: Pick<Session, "title" | "agent" | "model">) =>
  unnamed(session.title) && !session.agent && !session.model

/** A list has the agent, and no empty chat beside it. */
export const launchOnly = (session: Pick<Session, "title" | "metadata" | "agent" | "model">) =>
  madeForLaunch(session) && unused(session)
