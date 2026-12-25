// The person's settings ask before a command, and an agent in its own workspace has no window that shows the question.
// The desktop's engine refuses it at once, so the agent goes on and its chat says why. The model is this test's own.
import { describe, expect } from "bun:test"
import { mkdir } from "node:fs/promises"
import path from "node:path"
import { Effect, Schedule } from "effect"
import { cliIt } from "../../lib/cli-process"

const asks = (what: string) =>
  `Your settings ask before ${what}. An agent that works on its own cannot ask you, so it was not done.`

describe("vector serve started by the desktop app", () => {
  cliIt.live(
    "an agent in its own workspace is told that nobody could be asked, and finishes",
    ({ vector, home, llm }) =>
      Effect.gen(function* () {
        const profile = path.join(home, "profile")
        const workspace = path.join(profile, "parallel-workspace-runs", "one", "workspace")
        const env = {
          VECTOR_AGENT_CONFIG_DIR: path.join(profile, "config", "vector"),
          XDG_DATA_HOME: path.join(profile, "xdg-data"),
          XDG_CONFIG_HOME: path.join(profile, "xdg-config"),
          XDG_CACHE_HOME: path.join(profile, "xdg-cache"),
          XDG_STATE_HOME: path.join(profile, "xdg-state"),
        }
        yield* Effect.promise(async () => {
          await Promise.all([...Object.values(env), workspace].map((folder) => mkdir(folder, { recursive: true })))
          await Bun.write(path.join(workspace, "notes.txt"), "Nothing to note.\n")
        })
        const server = yield* vector.serve({
          env: { ...env, VECTOR_CLIENT: "desktop", VECTOR_CONFIG_CONTENT: "{}" },
          readyTimeoutMs: 60_000,
        })
        const send = (method: string, route: string, body?: unknown) =>
          Effect.promise(async () => {
            const response = await fetch(new URL(route, server.url), {
              method,
              headers: { "content-type": "application/json" },
              ...(body === undefined ? {} : { body: JSON.stringify(body) }),
            })
            const text = await response.text()
            expect({ route, ok: response.ok, body: response.ok ? "" : text }).toEqual({ route, ok: true, body: "" })
            return text ? JSON.parse(text) : undefined
          })

        yield* send("PATCH", "/global/config", {
          provider: {
            hosted: {
              npm: "@ai-sdk/openai-compatible",
              name: "Hosted",
              options: { baseURL: llm.url, apiKey: "made-up" },
              models: { "hosted-model": { name: "Hosted model" } },
            },
          },
          permission: { bash: { "*": "ask", "echo *": "allow", "rm *": "deny" }, edit: "ask" },
        })
        yield* send("GET", `/api/model?${new URLSearchParams({ "location[directory]": workspace }).toString()}`).pipe(
          Effect.filterOrFail((body: { data: { providerID: string }[] }) =>
            body.data.some((model) => model.providerID === "hosted"),
          ),
          Effect.retry(Schedule.spaced("200 millis").pipe(Schedule.both(Schedule.recurs(100)))),
        )
        const session = yield* send("POST", "/api/session", {
          title: "Agent",
          location: { directory: workspace },
          model: { providerID: "hosted", id: "hosted-model" },
        })

        yield* llm.tool("bash", { command: "touch made.txt" })
        yield* llm.tool("write", { path: "written.txt", content: "Written." })
        yield* llm.tool("bash", { command: "rm notes.txt" })
        yield* llm.tool("bash", { command: "echo allowed" })
        yield* llm.text("Finished without the command.")
        yield* send("POST", `/api/session/${session.data.id}/prompt`, { prompt: { text: "Make the file." } })
        // Returns only once the agent rests: a question that waits for its answer would hold it.
        yield* send("POST", `/api/session/${session.data.id}/wait`)

        const files = yield* Effect.promise(() =>
          Promise.all(
            ["made.txt", "written.txt", "notes.txt"].map((file) => Bun.file(path.join(workspace, file)).exists()),
          ),
        )
        expect(files).toEqual([false, false, true])
        expect(yield* send("GET", `/api/session/${session.data.id}/permission`)).toEqual({ data: [] })

        // The chat keeps the reason where any refused step has its own, and the agent went on from there.
        const messages: {
          data: {
            content?: { type: string; text?: string; state?: { status: string; error?: { message: string } } }[]
          }[]
        } = yield* send("GET", `/api/session/${session.data.id}/message?order=asc`)
        const content = messages.data.flatMap((message) => message.content ?? [])
        expect(
          content.flatMap((part) => (part.type === "tool" ? [part.state?.error?.message ?? part.state?.status] : [])),
        ).toEqual([
          asks('bash "touch made.txt"'),
          asks('edit "written.txt"'),
          'A permission rule denies bash "rm notes.txt". Do not retry it.',
          "completed",
        ])
        expect(content.findLast((part) => part.type === "text")?.text).toBe("Finished without the command.")

        const inputs = yield* llm.inputs
        expect(JSON.stringify(inputs[1].messages)).toContain("An agent that works on its own cannot ask you")
        // Its own question tool would wait as long, so it is not offered one.
        const offered = JSON.stringify(inputs[0].tools)
        expect(offered).toContain('"name":"bash"')
        expect(offered).not.toContain('"name":"question"')
      }),
    180_000,
  )
})
