// Temporary: does a program that parsed with a grammar always end on Windows?
import path from "node:path"
import { mkdtemp, writeFile } from "node:fs/promises"
import os from "node:os"
const [variant, total] = [process.argv[2]!, Number(process.argv[3])]
const dir = await mkdtemp(path.join(os.tmpdir(), "zz-exit-"))
const at = (file: string) => JSON.stringify(path.join(import.meta.dir, file))
const effect = JSON.stringify(Bun.fileURLToPath(import.meta.resolve("effect")))
const parse = [
  `import { writeSync } from "node:fs"`,
  `import { Effect } from ${effect}`,
  `import { ReviewParse } from ${at("src/review/parse.ts")}`,
  `process.on("exit", () => writeSync(2, "exiting at " + Math.round(performance.now()) + "\\n"))`,
  `const go = await Effect.runPromise(ReviewParse.parse({ path: "/a/main.go", text: "package a\\nfunc A() {}\\n" }))`,
  `const ts = await Effect.runPromise(ReviewParse.parse({ path: "/a/b.ts", text: "export const a = 1\\n" }))`,
  `console.log(JSON.stringify({ go: go.parsed, ts: ts.parsed }))`,
]
const bodies: Record<string, string[]> = {
  natural: parse,
  exit: [...parse, "process.exit(0)"],
  nojit: parse,
  idle: [...parse, "await Bun.sleep(300)"],
  empty: [`process.on("exit", () => require("node:fs").writeSync(2, "exiting at 0\\n"))`, `await Bun.sleep(1)`],
  imports: [...parse.slice(0, 4), `console.log(ReviewParse.parse.length)`],
}
const script = path.join(dir, "child.ts")
await writeFile(script, bodies[variant]!.join("\n"))
const results: string[] = []
const one = async () => {
  const started = performance.now()
  const proc = Bun.spawn([process.execPath, script], {
    cwd: dir,
    env: { ...process.env, ...(variant === "nojit" ? { BUN_JSC_useConcurrentJIT: "0" } : {}) },
    stdout: "pipe",
    stderr: "pipe",
    timeout: 8000,
    killSignal: "SIGKILL",
  })
  const [out, err, code] = await Promise.all([new Response(proc.stdout).text(), new Response(proc.stderr).text(), proc.exited])
  const ms = Math.round(performance.now() - started)
  if (code === 0 && ms < 7900) return results.push("ok")
  results.push("bad")
  console.log(`HANG ${variant} code ${code} after ${ms} out ${out.trim()} err ${err.trim().split("\n").at(-1)}`)
}
const queue = Array.from({ length: total }, (_, i) => i)
const start = performance.now()
await Promise.all(Array.from({ length: 4 }, async () => { while (queue.length) { queue.pop(); await one() } }))
console.log(`COST ${variant}: ${results.filter((x) => x === "bad").length} of ${total} did not end, ${Math.round((performance.now() - start) / 1000)} s`)
