import { expect, test } from "bun:test"
import path from "node:path"

// A build of each channel, from the variable the release workflow sets to the first frame: what vite.js puts into the
// code and the page, then the page's own preload script, the mirror and the settings. In a process of its own, because
// the channel is fixed when these files load.
const app = path.join(import.meta.dirname, "../..")
const build = `
const plugins = (await import("./vite.js")).default.flat()
const plugin = (name) => plugins.find((plugin) => plugin?.name === name)
process.env.VITE_VECTOR_CHANNEL = JSON.parse(
  plugin("vector-desktop:config").config().define["import.meta.env.VITE_VECTOR_CHANNEL"],
)
const { readSignatureMirror, writeSignatureMirror } = await import("./src/signature/flag.ts")
const { readSignature } = await import("./src/context/settings.tsx")
const preload = await Bun.file("./public/vector-theme-preload.js").text()
const opens = await Promise.all(
  ["./index.html", "../desktop/src/renderer/index.html"].map(async (file) => {
    const page = plugin("vector-desktop:theme-preload").transformIndexHtml(await Bun.file(file).text())
    return (shell, mirror) => {
      localStorage.clear()
      if (mirror !== undefined) writeSignatureMirror(mirror)
      delete document.documentElement.dataset.shell
      document.documentElement.toggleAttribute("data-signature-default", /<html[^>]* data-signature-default[ >]/.test(page))
      Function(preload)()
      return [document.documentElement.dataset.shell === "signature", readSignatureMirror(), readSignature(shell)]
    }
  }),
)
console.log(
  JSON.stringify({
    untouched: opens.map((open) => open({})),
    off: opens.map((open) => open({ signatureChoice: false }, false)),
    on: opens.map((open) => open({ signatureChoice: true }, true)),
  }),
)
`
const all = (on: boolean) => [
  [on, on, on],
  [on, on, on],
]

for (const [channel, byDefault] of [
  ["beta", true],
  ["prod", false],
  ["latest", false],
  ["dev", false],
  [undefined, false],
] as const)
  test(`a ${channel ?? "local"} build opens in the ${byDefault ? "new" : "old"} design, and a choice wins`, async () => {
    const child = Bun.spawn([process.execPath, "--preload", "./happydom.ts", "-e", build], {
      cwd: app,
      env: { ...process.env, VECTOR_CHANNEL: channel, VITE_VECTOR_CHANNEL: undefined },
      stderr: "pipe",
    })
    const [output, problem] = await Promise.all([
      new Response(child.stdout).text(),
      new Response(child.stderr).text(),
    ])
    expect(await child.exited, problem).toBe(0)
    expect(JSON.parse(output.trim().split("\n").at(-1)!)).toEqual({
      untouched: all(byDefault),
      off: all(false),
      on: all(true),
    })
  }, 60_000)
