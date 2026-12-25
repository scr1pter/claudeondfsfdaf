import type { FullConfig } from "@playwright/test"

/**
 * The dev server answers at once, but holds every page back until it has looked through the app and prepared its
 * packages: 10 to 30 seconds on an empty cache, and over a minute on a slow machine. That was part of whichever test came
 * first, and used up its time. It is asked for a package here, before the first test; a built app answers at once.
 */
export default async function prepareServer(config: FullConfig) {
  const address = config.projects[0]?.use.baseURL
  if (address) await fetch(new URL("/node_modules/.vite/deps/solid-js.js", address))
}
