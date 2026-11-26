// A real Ctrl+C on `vector run` at a terminal (5.I.6, src/cli/cmd/run/interrupt.ts).
//
// The CLI runs under a pseudo-terminal, as it does in a person's shell, so it handles the interrupt itself
// (`handlesInterrupt` needs a terminal), and it gets a real SIGINT from the operating system. The SIGINT case in
// run-process.test.ts runs with piped output (no terminal), so there the CLI never handles the press, and it only
// checks that the run ends.
//
// - Without --attach the engine runs in the CLI's own process, so one press stops everything and exits 130.
// - With --attach, the first press stops the main turn and says which helpers keep running; a second press within 5 s
//   stops them too and exits 130.
//
// Bun's pseudo-terminal (`Bun.spawn({ terminal })`) exists only on POSIX systems, so these cases are skipped on
// Windows, as the engine's other POSIX-only cases are. The model is the in-process fake (TestLLMServer) and the
// attached server is a real `vector serve` on 127.0.0.1 that talks to it: nothing leaves this computer.
import { expect } from "bun:test"
import { Effect } from "effect"
import path from "node:path"
import { INTERRUPT_EXIT_CODE, INTERRUPT_WINDOW_MS, helpersLeftMessage } from "@/cli/cmd/run/interrupt"
import { testModelID, withCliFixture } from "../../lib/cli-process"
import { it, pollWithTimeout } from "../../lib/effect"
import { reply, type Hit } from "../../lib/llm-server"
import { testProviderConfig } from "../../lib/test-provider"

const cliEntry = path.resolve(import.meta.dir, "../../../src/index.ts")
const live = process.platform === "win32" ? it.live.skip : it.live

// The environment test/lib/cli-process.ts gives every CLI it starts, so this computer's config, accounts and data stay
// out of the run.
function isolated(home: string, llmUrl: string): Record<string, string> {
  return {
    VECTOR_TEST_HOME: home,
    HOME: home,
    XDG_CONFIG_HOME: path.join(home, ".config"),
    XDG_DATA_HOME: path.join(home, ".local/share"),
    XDG_STATE_HOME: path.join(home, ".local/state"),
    XDG_CACHE_HOME: path.join(home, ".cache"),
    VECTOR_CONFIG_CONTENT: JSON.stringify(testProviderConfig(llmUrl)),
    VECTOR_DISABLE_PROJECT_CONFIG: "1",
    VECTOR_PURE: "1",
    VECTOR_DISABLE_AUTOUPDATE: "1",
    VECTOR_DISABLE_AUTOCOMPACT: "1",
    VECTOR_DISABLE_MODELS_FETCH: "1",
    VECTOR_AUTH_CONTENT: "{}",
  }
}

type Row = { pid: number; ppid: number; command: string }

// Every process on this computer, as `ps` lists it on macOS and Linux alike.
function processes(): Row[] {
  const listed = Bun.spawnSync(["ps", "-A", "-o", "pid=", "-o", "ppid=", "-o", "command="], {
    stdout: "pipe",
    stderr: "ignore",
  })
  return listed.stdout
    .toString()
    .split("\n")
    .flatMap((line) => {
      const match = line.trim().match(/^(\d+)\s+(\d+)\s+(.*)$/)
      return match ? [{ pid: Number(match[1]), ppid: Number(match[2]), command: match[3] }] : []
    })
}

// The processes under `root`: its children, theirs, and so on.
function descendants(root: number) {
  const rows = processes()
  const found: Row[] = []
  const queue = [root]
  while (queue.length > 0) {
    const parent = queue.shift()!
    for (const row of rows)
      if (row.ppid === parent && !found.some((seen) => seen.pid === row.pid)) {
        found.push(row)
        queue.push(row.pid)
      }
  }
  return found
}

function alive(pid: number) {
  try {
    process.kill(pid, 0)
    return true
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "EPERM"
  }
}

// `vector <args>` under a pseudo-terminal: stdin, stdout and stderr are all the terminal, and `output` is everything
// the CLI wrote to it.
const underTerminal = (args: string[], home: string, llmUrl: string) =>
  Effect.acquireRelease(
    Effect.sync(() => {
      const decoder = new TextDecoder()
      let output = ""
      const proc = Bun.spawn(["bun", "run", "--conditions=browser", cliEntry, ...args], {
        cwd: home,
        env: { ...process.env, ...isolated(home, llmUrl) },
        // Wide enough that no message is cut by the terminal's width.
        terminal: {
          cols: 240,
          rows: 50,
          data: (_terminal, data) => {
            output += decoder.decode(data, { stream: true })
          },
        },
      })
      return { proc, output: () => output }
    }),
    // A case that failed while the CLI still ran leaves nothing behind: what the CLI started, then the CLI itself.
    ({ proc }) =>
      Effect.promise(async () => {
        if (proc.exitCode === null && proc.signalCode === null) {
          for (const row of descendants(proc.pid).reverse())
            try {
              process.kill(row.pid, "SIGKILL")
            } catch {}
          proc.kill("SIGKILL")
        }
        await proc.exited
        proc.terminal?.close()
      }).pipe(Effect.ignore),
  )

// Waits up to `ms` for the process to exit; it is still running afterwards when it did not.
const exited = (proc: { exited: Promise<number> }, ms: number) =>
  Effect.promise(() => Promise.race([proc.exited, new Promise((resolve) => setTimeout(resolve, ms))]))

// Waits up to `ms` for `ready`, and says whether it came.
const until = (ready: () => boolean, ms: number) =>
  Effect.promise(async () => {
    const deadline = Date.now() + ms
    while (!ready() && Date.now() < deadline) await new Promise((resolve) => setTimeout(resolve, 20))
    return ready()
  })

// The model request's last user text, and whether it carries a tool result, as run-process.test.ts reads them.
const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null

function lastUserText(body: Record<string, unknown>) {
  const messages: unknown[] = Array.isArray(body.messages) ? body.messages : []
  const user = messages.findLast((message) => isRecord(message) && message.role === "user")
  const content = isRecord(user) ? user.content : undefined
  if (typeof content === "string") return content
  const parts: unknown[] = Array.isArray(content) ? content : []
  return parts.map((part) => (isRecord(part) && typeof part.text === "string" ? part.text : "")).join("\n")
}

function hasTool(body: Record<string, unknown>) {
  const messages: unknown[] = Array.isArray(body.messages) ? body.messages : []
  return messages.some((message) => isRecord(message) && message.role === "tool")
}

const asking = (marker: string) => (hit: Hit) => lastUserText(hit.body).includes(marker)

live(
  "one real Ctrl+C on an in-process run at a terminal stops everything, exits 130 and leaves no child running",
  () =>
    withCliFixture(({ home, llm }) =>
      Effect.gen(function* () {
        // The model starts a background command that would run for five minutes, then never answers again.
        yield* llm.pushMatch(
          (hit) => asking("start the slow command")(hit) && !hasTool(hit.body),
          reply().tool("bash", { command: "sleep 300", description: "Run the slow command", background: true }),
        )
        yield* llm.pushMatch((hit) => asking("start the slow command")(hit) && hasTool(hit.body), reply().hang())
        const run = yield* underTerminal(
          ["run", "--model", testModelID, "--dangerously-skip-permissions", "start the slow command"],
          home,
          llm.url,
        )
        // The command was started once the model is asked to continue after it.
        yield* pollWithTimeout(
          llm.hits.pipe(Effect.map((hits) => (hits.some((hit) => hasTool(hit.body)) ? true : undefined))),
          "the run never sent the background command's result to the model",
          "40 seconds",
        )
        const started = descendants(run.proc.pid)
        expect(started.some((row) => /\bsleep 300\b/.test(row.command))).toBe(true)

        run.proc.kill("SIGINT")
        yield* exited(run.proc, 15_000)
        if (run.proc.exitCode === null && run.proc.signalCode === null)
          throw new Error(`the run kept running after one Ctrl+C:\n${run.output().slice(-2000)}`)
        // Ended by its own handler, not by the signal.
        expect({ exitCode: run.proc.exitCode, signalCode: run.proc.signalCode }).toEqual({
          exitCode: INTERRUPT_EXIT_CODE,
          signalCode: null,
        })

        // Nothing it started outlives it. A process left over is stopped here so the case leaves nothing behind.
        yield* until(() => !started.some((row) => alive(row.pid)), 5_000)
        const left = started.filter((row) => alive(row.pid))
        for (const row of left)
          try {
            process.kill(row.pid, "SIGKILL")
          } catch {}
        expect(left.map((row) => row.command)).toEqual([])
      }),
    ),
  60_000,
)

live(
  "with --attach, a first real Ctrl+C stops the main turn and names the running helper, and a second exits 130",
  () =>
    withCliFixture(({ home, llm, vector }) =>
      Effect.gen(function* () {
        // The main agent starts one background helper; neither the helper nor the main turn after it ever finishes.
        yield* llm.pushMatch(
          (hit) => asking("start the helper")(hit) && !hasTool(hit.body),
          reply().tool("task", {
            description: "survey",
            prompt: "HELPER_BRIEF: list the handlers.",
            subagent_type: "general",
            background: true,
          }),
        )
        yield* llm.pushMatch(asking("HELPER_BRIEF"), reply().hang())
        yield* llm.pushMatch((hit) => asking("start the helper")(hit) && hasTool(hit.body), reply().hang())
        const server = yield* vector.serve({ hostname: "127.0.0.1" })
        const run = yield* underTerminal(
          [
            "run",
            "--model",
            testModelID,
            "--attach",
            server.url,
            "--dangerously-skip-permissions",
            "--size",
            "thorough",
            "start the helper",
          ],
          home,
          llm.url,
        )
        yield* pollWithTimeout(
          llm.hits.pipe(
            Effect.map((hits) =>
              hits.some(asking("HELPER_BRIEF")) &&
              hits.some((hit) => asking("start the helper")(hit) && hasTool(hit.body))
                ? true
                : undefined,
            ),
          ),
          "the helper and the main turn after it never both reached the model",
          "40 seconds",
        )

        const first = Date.now()
        run.proc.kill("SIGINT")
        const message = helpersLeftMessage(1)
        if (!(yield* until(() => run.output().includes(message), 4_000)))
          throw new Error(`the first Ctrl+C never said the helper keeps running:\n${run.output().slice(-2000)}`)
        // The first press stopped only the main turn: the run keeps waiting for its helper.
        expect({ exitCode: run.proc.exitCode, signalCode: run.proc.signalCode }).toEqual({
          exitCode: null,
          signalCode: null,
        })

        // The second press, inside the window the first one opened, stops the helper too and exits.
        expect(Date.now() - first).toBeLessThan(INTERRUPT_WINDOW_MS)
        run.proc.kill("SIGINT")
        yield* exited(run.proc, 15_000)
        if (run.proc.exitCode === null && run.proc.signalCode === null)
          throw new Error(`the run kept running after a second Ctrl+C:\n${run.output().slice(-2000)}`)
        expect({ exitCode: run.proc.exitCode, signalCode: run.proc.signalCode }).toEqual({
          exitCode: INTERRUPT_EXIT_CODE,
          signalCode: null,
        })
      }),
    ),
  60_000,
)
