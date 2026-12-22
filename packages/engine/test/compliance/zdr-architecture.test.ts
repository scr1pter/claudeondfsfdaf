import { expect, test } from "bun:test"
import path from "node:path"

// Zero data retention holds a model call in provider.ts's fetch (ReviewRoutes.hold). That covers every call the AI SDK
// makes through a language model the provider built, so the AI SDK's calling functions may appear only where the session
// runtime and agent.generate decide on them; the native runtime, which sends through @vectordevai/llm and never reaches
// that fetch, is chosen only where ReviewRoutes.turn says the call is not held; and telemetry never records what a held
// call sends or receives. These read the source, so a new caller fails here until someone reviews it.

const SRC = path.join(import.meta.dir, "../../src")
const files = await Promise.all(
  [...new Bun.Glob("**/*.{ts,tsx}").scanSync({ cwd: SRC })].map(async (file) => ({
    // Named with "/" on Windows too, as the lists below name them.
    file: file.split(path.sep).join("/"),
    text: await Bun.file(path.join(SRC, file)).text(),
  })),
)
const source = (file: string) => files.find((item) => item.file === file)?.text ?? ""

const SENDING = ["streamText", "generateText", "generateObject", "streamObject", "embed", "embedMany"]

test("only the session runtime and agent.generate import the AI SDK's calling functions", () => {
  const importers = files.filter((item) => {
    const named = [...item.text.matchAll(/import\s+\{([^}]*)\}\s+from\s+"ai"/g)].flatMap((match) =>
      match[1]!
        .split(",")
        .map((name) => name.trim())
        .filter((name) => name !== "" && !name.startsWith("type ")),
    )
    return named.some((name) => SENDING.includes(name)) || /import\(\s*"ai"\s*\)/.test(item.text)
  })
  expect(importers.map((item) => item.file).toSorted()).toEqual(["agent/agent.ts", "session/llm.ts"])
})

test("the native runtime sends only behind the session runtime's hold", () => {
  const importers = files.filter(
    (item) =>
      item.text.includes('from "@/session/llm/native-runtime"') || item.text.includes('from "./llm/native-runtime"'),
  )
  expect(importers.map((item) => item.file).toSorted()).toEqual(["computer/native.ts", "session/llm.ts"])
  // The computer adapter only asks whether the native runtime supports a request.
  expect([...source("computer/native.ts").matchAll(/LLMNativeRuntime\.(\w+)/g)].map((match) => match[1])).toEqual([
    "status",
  ])
  const llm = source("session/llm.ts")
  expect(llm).toContain("const zdr = ReviewRoutes.turn(")
  expect(llm).toMatch(/const nativeComputer =\s+!zdr &&/)
  const gate = llm.indexOf("if (!zdr && (flags.experimentalNativeLlm || nativeComputer)) {")
  expect(gate).toBeGreaterThan(-1)
  const calls = [...llm.matchAll(/LLMNativeRuntime\.(\w+)\(/g)]
  expect(calls.map((match) => match[1])).toEqual(["stream"])
  const index = calls[0]!.index
  expect(index).toBeGreaterThan(gate)
  expect(index).toBeLessThan(blockEnd(llm, llm.indexOf("{", gate)))
})

test("telemetry never records what a held call sends or receives", () => {
  const sites = files.flatMap((item) =>
    [...item.text.matchAll(/experimental_telemetry:\s*\{/g)].map((match) => ({
      file: item.file,
      block: item.text.slice(match.index, blockEnd(item.text, match.index + match[0].length - 1)),
    })),
  )
  expect(sites.map((site) => site.file).toSorted()).toEqual(["agent/agent.ts", "session/llm.ts"])
  for (const site of sites) {
    expect(site.block).toMatch(/recordInputs:\s*!(?:zdr|ReviewRoutes\.held\(\)),/)
    expect(site.block).toMatch(/recordOutputs:\s*!(?:zdr|ReviewRoutes\.held\(\)),/)
  }
})

// The index of the brace that closes the block opening at `open`.
function blockEnd(text: string, open: number) {
  const end = [...text.slice(open)].reduce<{ depth: number; at?: number }>(
    (state, char, offset) => {
      if (state.at !== undefined) return state
      const depth = state.depth + (char === "{" ? 1 : char === "}" ? -1 : 0)
      return depth === 0 ? { depth, at: open + offset } : { depth }
    },
    { depth: 0 },
  )
  return end.at ?? text.length
}
