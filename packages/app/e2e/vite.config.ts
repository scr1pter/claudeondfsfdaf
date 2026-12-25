import { readdirSync } from "node:fs"
import { fileURLToPath } from "node:url"
import { defineConfig, mergeConfig } from "vite"
import appConfig from "../vite.config"
import { withDoorFixtures } from "./signature/doors-fixture"

/**
 * What the specs put into the app's own files. On the dev server they rewrite a file as it is served, and the app's
 * development-only hooks are on; the test build has neither, so the same is written in here. Nothing here
 * is in the app people get. Each `from` must be found: a file that moved on breaks the build, not a test.
 */
const HOOK = /import\.meta\.env\.DEV(?=\s*(?:&&|\?)\s*(?:!!)?window\.__vector)/g
const STAND_INS: { file: string; from: string | RegExp; to: string }[] = [
  // installCloud and the first-run scenarios: a desktop's platform.
  { file: "/src/entry.tsx", from: /const platform(?:: Platform)? = \{/, to: "$& ...(window as any).__hostedPlatform," },
  {
    file: "/src/entry.tsx",
    from: "void bootstrap()",
    to: "Object.assign(platform, (globalThis as any).__platform)\nvoid bootstrap()",
  },
  { file: "/src/entry.tsx", from: HOOK, to: "true" },
  // two-servers.spec.ts: the desktop app's own engine is not an address of the list.
  {
    file: "/src/entry.tsx",
    from: /const server(?:: [\w.]+)? = \{\s*type: "http",/,
    to: "$& ...(window as any).__ownEngine,",
  },
  // workflow-review's scenario opens a dialog as the app does.
  {
    file: "/src/signature/frame/shell-bridge.tsx",
    from: /$/,
    to: "\n;((globalThis as any).__signatureModules ??= {})['shell-bridge'] = { useShellBridge }\n",
  },
  {
    file: "/src/signature/frame/overlays.tsx",
    from: /$/,
    to: "\n;((globalThis as any).__signatureModules ??= {}).overlays = { openSignatureOverlay }\n",
  },
  // The engine's address, when the build is given one, as `bun run dev` takes it. Otherwise the app's own.
  {
    file: "/src/entry.tsx",
    from: /import\.meta\.env\.DEV(?=\)\s*return normalizeServerUrl)/,
    to: "import.meta.env.VITE_VECTOR_SERVER_PORT",
  },
  { file: "/src/signature/screens/brain/brain.tsx", from: HOOK, to: "true" },
  { file: "/src/signature/screens/brain/memory-tools.tsx", from: HOOK, to: "true" },
  { file: "/src/signature/screens/connections/tool-sources.tsx", from: "import.meta.env.DEV", to: "true" },
  { file: "/src/signature/data/sample.ts", from: "import.meta.env.DEV", to: "true" },
  { file: "/src/signature/composer/ring.ts", from: "import.meta.env.DEV", to: "true" },
  // changes-reader.spec.ts fills the small store the open file's diff is kept in.
  {
    file: "/session-ui/src/components/session-diff.ts",
    from: /$/,
    to: "\n;(globalThis as any).__sessionDiff = { resolveFileDiff }\n",
  },
  // composer-handoff.spec.ts and focus-after.spec.ts call these as the app's own parts do.
  {
    file: "/src/utils/composer-handoff.ts",
    from: /$/,
    to: "\n;((globalThis as any).__appModules ??= {}).handoff = { requestComposerPrompt }\n",
  },
  {
    file: "/src/utils/persist.ts",
    from: /$/,
    to: "\n;((globalThis as any).__appModules ??= {}).persist = { Persist }\n",
  },
  {
    file: "/src/utils/toast.tsx",
    from: /$/,
    to: "\n;((globalThis as any).__appModules ??= {}).toast = { showToast }\n",
  },
  // settings-remote.spec.ts tells the app its plan changed.
  { file: "/src/vector-account.ts", from: /$/, to: "\n;(globalThis as any).__codiumChanged = codiumChanged\n" },
]

// Compile the App and every regression fixture before browsers start. Preview
// serves stable chunks without dev optimizer generations invalidating imports.
export default defineConfig(async (env) => mergeConfig(await appConfig(env), {
  plugins: [
    {
      name: "vector-e2e-stand-ins",
      enforce: "pre",
      transform: (code: string, id: string) => {
        const wanted = STAND_INS.filter((item) => id.replaceAll("\\", "/").endsWith(item.file))
        if (wanted.length === 0) return undefined
        return wanted.reduce((text, item) => {
          const next = text.replace(item.from, item.to)
          if (next === text) throw new Error(`e2e/vite.config.ts: ${item.file} no longer has ${item.from}`)
          return next
        }, code)
      },
    },
    {
      name: "vector-e2e-door-fixtures",
      enforce: "pre",
      transform: (code: string, id: string) =>
        id.replaceAll("\\", "/").endsWith("/signature/registry/load.glob.ts") ? withDoorFixtures(code) : undefined,
    },
  ],
  build: {
    outDir: "dist-e2e",
    rollupOptions: {
      input: [
        fileURLToPath(new URL("../index.html", import.meta.url)),
        ...readdirSync(new URL("./fixtures", import.meta.url))
          .filter((name) => name.endsWith(".html"))
          .sort()
          .map((name) => fileURLToPath(new URL(`./fixtures/${name}`, import.meta.url))),
      ],
    },
  },
}))
