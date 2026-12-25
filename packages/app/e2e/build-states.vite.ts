import { defineConfig, mergeConfig } from "vite"
import testConfig from "./vite.config"

/** The packed app for e2e/tools/build-states.ts: with the test stand-ins, and with the boards' sample data, which only a
 * development build reads. Its CSS is the same as the real build's. */
export default defineConfig(async (env) =>
  mergeConfig(typeof testConfig === "function" ? await testConfig(env) : testConfig, {
    define: { "import.meta.env.DEV": "true" },
  }),
)
