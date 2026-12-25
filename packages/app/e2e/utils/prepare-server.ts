import type { FullConfig } from "@playwright/test"
import { get } from "node:http"

/**
 * The dev server answers at once, but holds every page back until it has looked through the app and prepared its
 * packages: 10 to 30 seconds on an empty cache, and over a minute on a slow machine. That was part of whichever test came
 * first, and used up its time. It is asked for a package here, before the first test; a built app answers at once.
 *
 * By plain http, as Playwright itself looks for the server: with `fetch`, three runs on GitHub's Windows machines ended
 * at this point with exit code 9 and no message.
 */
export default async function prepareServer(config: FullConfig) {
  const address = config.projects[0]?.use.baseURL
  if (!address) return
  await new Promise<void>((resolve, reject) => {
    get(new URL("/node_modules/.vite/deps/solid-js.js", address), (answer) => {
      answer.on("error", reject)
      answer.on("end", resolve)
      answer.resume()
    }).on("error", reject)
  })
}
