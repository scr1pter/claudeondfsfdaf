import { fileURLToPath } from "node:url"
import { defineConfig, mergeConfig } from "vite"
import appConfig from "../../vite.config"

// The app's own dev config, with three changes for the acceptance run. Vite runs from the run's temporary HOME, so the
// app is named as its root. Vite finds a dependency the first time a page imports it and then reloads the page, which
// breaks a spec mid-step; crawling every source file at startup finds them all before any page loads. The optimized
// copies get a cache of their own, so this config and plain `vite` never invalidate each other's.
export default defineConfig((env) =>
  mergeConfig(appConfig(env), {
    root: fileURLToPath(new URL("../../", import.meta.url)),
    cacheDir: "node_modules/.vite-acceptance",
    optimizeDeps: {
      entries: ["index.html", "src/**/*.{ts,tsx}", "!src/**/*.test.{ts,tsx}", "!src/**/*.stories.tsx", "!src/phone/**"],
    },
  }),
)
