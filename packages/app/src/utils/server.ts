import { createVectorClient } from "@vectordevai/sdk/v2/client"
import type { ServerConnection } from "@/context/server"
import { insecurePasswordReason } from "@/context/server"

export function basicAuthTokenFromCredentials(input: { username?: string; password: string }) {
  return btoa(`${input.username ?? "vector"}:${input.password}`)
}

/** Takes credentials an old link carries, in its query or its fragment, out of the address. Nobody is signed in by them. */
export function clearAuthToken(
  location: Pick<Location, "hash" | "pathname" | "search">,
  replace: (url: string) => void,
) {
  const search = new URLSearchParams(location.search)
  const hash = new URLSearchParams(location.hash.replace(/^#/, ""))
  if (!search.has("auth_token") && !hash.has("auth_token")) return
  const without = (params: URLSearchParams, text: string, mark: string) => {
    if (!params.has("auth_token")) return text
    params.delete("auth_token")
    return params.size ? `${mark}${params}` : ""
  }
  replace(`${location.pathname}${without(search, location.search, "?")}${without(hash, location.hash, "#")}`)
}

export function createSdkForServer({
  server,
  login,
  ...config
}: Omit<NonNullable<Parameters<typeof createVectorClient>[0]>, "baseUrl"> & {
  server: ServerConnection.HttpBase
  /** The user name and password for each request, for a client that outlives a change of them. Default: `server`'s. */
  login?: () => Pick<ServerConnection.HttpBase, "username" | "password">
}) {
  const insecure = insecurePasswordReason(server)
  if (insecure) throw new Error(insecure)
  if (login)
    return createVectorClient({
      ...config,
      baseUrl: server.url,
      fetch: async (request) => {
        const present = login()
        const refused = insecurePasswordReason({ url: server.url, password: present.password })
        if (refused) throw new Error(refused)
        if (present.password)
          request.headers.set(
            "Authorization",
            `Basic ${basicAuthTokenFromCredentials({ username: present.username, password: present.password })}`,
          )
        return (config.fetch ?? globalThis.fetch)(request)
      },
    })
  const auth = (() => {
    if (!server.password) return
    return {
      Authorization: `Basic ${basicAuthTokenFromCredentials({ username: server.username, password: server.password })}`,
    }
  })()

  return createVectorClient({
    ...config,
    headers: {
      ...(config.headers instanceof Headers ? Object.fromEntries(config.headers.entries()) : config.headers),
      ...auth,
    },
    baseUrl: server.url,
  })
}
