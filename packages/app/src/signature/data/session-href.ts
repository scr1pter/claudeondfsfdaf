// The address of a session of the connected server. It names the server, so the session opens at once: the old address,
// by folder (legacySessionHref), goes through a redirect and guesses the server from the open tabs.
import { ServerConnection, useServer } from "@/context/server"
import { sessionHref } from "@/utils/session-route"

export function useSessionHref() {
  const server = useServer()
  // The connection may have fallen back to the first server, when the chosen one is no longer in the list.
  return (sessionID: string) =>
    sessionHref(server.current ? ServerConnection.key(server.current) : server.key, sessionID)
}
