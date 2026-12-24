import { QueryClient } from "@tanstack/solid-query"

/**
 * The query client of the app's windows and of each server's own pages, so both read and save by the same rules. The
 * engine is usually on this computer: without a network a request goes out at once and works or says why it did not. It
 * never waits for the network, to be carried out by itself hours later.
 */
export function createQueryClient() {
  return new QueryClient({
    defaultOptions: {
      queries: {
        networkMode: "always",
        refetchOnReconnect: false,
        refetchOnMount: false,
        refetchOnWindowFocus: false,
      },
      mutations: { networkMode: "always" },
    },
  })
}
