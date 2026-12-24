import path from "node:path"

/** The Electron half of the capture as one file, with the values electron.vite.config.ts puts into a published build. */
export async function bundleCapture(outdir: string) {
  const built = await Bun.build({
    entrypoints: [path.join(import.meta.dir, "local-mode-capture-electron.ts")],
    target: "node",
    format: "esm",
    outdir,
    naming: "capture.mjs",
    external: ["electron"],
    define: { "import.meta.env.VECTOR_CHANNEL": JSON.stringify("prod") },
  })
  if (!built.success) throw new AggregateError(built.logs, "Capture entry did not bundle")
}
