// The person's rules for commands, folders and files hold for a command of an agent in its own workspace as they do in
// an ordinary conversation: each command of a line, each folder outside and each file it writes is asked about on its
// own, before anything runs. The engine is started as the desktop starts it, and the model is this test's own.
import { describe, expect } from "bun:test"
import { mkdir, readdir } from "node:fs/promises"
import path from "node:path"
import { Effect, Schedule } from "effect"
import { cliIt } from "../../lib/cli-process"

const asks = (what: string, who = "Your settings ask") =>
  `${who} before ${what}. An agent that works on its own cannot ask you, so it was not done.`
const UNREAD =
  "Vector could not tell for certain what this command does, and your settings have rules about commands, files or folders. It was not run. Try simpler commands, one at a time."
const refused = (what: string) => `A permission rule denies ${what}. Do not retry it.`

// The lines are a POSIX shell's. How cmd's and PowerShell's are read is held in test/tool/command-scan.test.ts.
describe.skipIf(process.platform === "win32")("vector serve started by the desktop app", () => {
  cliIt.live(
    "an agent in its own workspace is held to the rules for each command, folder and file of a line",
    ({ vector, home, llm }) =>
      Effect.gen(function* () {
        const profile = path.join(home, "profile")
        const env = {
          VECTOR_AGENT_CONFIG_DIR: path.join(profile, "config", "vector"),
          XDG_DATA_HOME: path.join(profile, "xdg-data"),
          XDG_CONFIG_HOME: path.join(profile, "xdg-config"),
          XDG_CACHE_HOME: path.join(profile, "xdg-cache"),
          XDG_STATE_HOME: path.join(profile, "xdg-state"),
        }
        yield* Effect.promise(async () => {
          await Promise.all(Object.values(env).map((folder) => mkdir(folder, { recursive: true })))
          await Bun.write(path.join(home, "private", "a.txt"), "Private.\n")
          await Bun.write(path.join(home, "shared", "b.txt"), "Shared.\n")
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
        // What an agent is told about each command, in a workspace of its own opened under these settings, and the files
        // it leaves there.
        const work = Effect.fnUntraced(function* (
          name: string,
          settings: object,
          commands: readonly string[],
          own: { agent?: string; files?: readonly string[] } = {},
        ) {
          const workspace = path.join(profile, "parallel-workspace-runs", name, "workspace")
          yield* Effect.promise(async () => {
            await Promise.all(
              ["notes.txt", ...(own.files ?? [])].map((file) =>
                Bun.write(path.join(workspace, file), "Nothing to note.\n"),
              ),
            )
            await Bun.write(
              path.join(env.XDG_CONFIG_HOME, "vector", "vector.jsonc"),
              JSON.stringify({
                provider: {
                  hosted: {
                    npm: "@ai-sdk/openai-compatible",
                    name: "Hosted",
                    options: { baseURL: llm.url, apiKey: "made-up" },
                    models: { "hosted-model": { name: "Hosted model" } },
                  },
                },
                ...settings,
              }),
            )
          })
          // A save that changes nothing makes the engine read the file again.
          yield* send("PATCH", "/global/config", {})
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
            agent: own.agent,
          })
          yield* Effect.forEach(commands, (command) => llm.tool("bash", { command }))
          yield* llm.text("Finished.")
          yield* send("POST", `/api/session/${session.data.id}/prompt`, { prompt: { text: "Do it." } })
          yield* send("POST", `/api/session/${session.data.id}/wait`)
          const messages: {
            data: { content?: { type: string; state?: { status: string; error?: { message: string } } }[] }[]
          } = yield* send("GET", `/api/session/${session.data.id}/message?order=asc`)
          return {
            told: messages.data
              .flatMap((message) => message.content ?? [])
              .flatMap((part) => (part.type === "tool" ? [part.state?.error?.message ?? part.state?.status] : [])),
            files: yield* Effect.promise(async () => (await readdir(workspace)).toSorted()),
          }
        })

        // Each command of a line, and a line nobody can take apart.
        const unread = "echo ${A#`echo a`} > y"
        expect(
          yield* work("commands", { permission: { bash: { "*": "allow", "git push*": "deny", "rm *": "deny" } } }, [
            "touch x && git push origin main",
            "cd . && rm notes.txt",
            unread,
            "cd . && echo hello && git status --short || true",
            `sh -c "rm 'notes.txt'"`,
            "bash -c 'cat notes.txt | head -1'",
          ]),
        ).toEqual({
          told: [
            refused('bash "git push origin main"'),
            refused('bash "rm notes.txt"'),
            UNREAD,
            "completed",
            refused(`bash "rm 'notes.txt'"`),
            "completed",
          ],
          files: ["notes.txt"],
        })

        // Folders outside the workspace and files a line writes. Where no rule of the person's names a folder, it is
        // read as before.
        const folder = refused(`external_directory "${path.join(home, "private", "*")}"`)
        const lock = refused('edit "bun.lock"')
        expect(
          yield* work(
            "files",
            { permission: { external_directory: { "~/private/*": "deny" }, edit: { "*.lock": "deny" } } },
            [
              "cat ~/private/a.txt > x",
              "cp ~/private/a.txt a.txt",
              "echo x > bun.lock",
              "cp notes.txt bun.lock",
              "[ x > bun.lock ]",
              "cat ~/shared/b.txt > kept.txt",
            ],
          ),
        ).toEqual({ told: [folder, folder, lock, lock, UNREAD, "completed"], files: ["kept.txt", "notes.txt"] })

        // A folder is the same one from wherever the line names it, and so is a file.
        expect(
          yield* work(
            "moved",
            {
              permission: {
                external_directory: { "~/private/*": "deny" },
                edit: { "bun.lock": "deny" },
                read: { "packages/api/.env": "deny", "packages/pl*": "deny" },
              },
            },
            [
              "cd ~ && cat private/a.txt",
              "cd ~/shared && cat ../private/a.txt",
              "cd packages && cp api/x.txt ../bun.lock",
              "cd packages && echo x > ../bun.lock",
              "cd packages/api && cat .env",
              'cat "$PWD/packages/api/.env"',
              "cd packages && head plan.txt",
              "cat ~/priv*/a.txt",
              "grep -c x $HOME/private/a.txt",
              "cd packages && ls && cd ..",
              "cd packages && git commit -m \"$(cat <<'EOF'\nfix: nothing\nEOF\n)\" || true",
              "cat ~/shared/b.txt",
            ],
            { files: ["packages/api/.env", "packages/api/x.txt", "packages/plan.txt"] },
          ),
        ).toEqual({
          told: [
            folder,
            folder,
            lock,
            lock,
            refused('read "packages/api/.env"'),
            refused('read "packages/api/.env"'),
            refused('read "packages/plan.txt"'),
            folder,
            folder,
            "completed",
            "completed",
            "completed",
          ],
          files: ["notes.txt", "packages"],
        })
        // A rule for the folder itself, or for a file in it, speaks for what a command opens there. One that allows a
        // folder says nothing of the others.
        for (const [index, rules] of [{ "~/private": "deny" }, { "*": "allow", "~/private": "deny" }].entries())
          expect(
            yield* work(`folder-${index}`, { permission: { external_directory: rules } }, [
              "cat ~/private/a.txt",
              "cat ~/shared/b.txt",
            ]),
          ).toEqual({
            // Where another rule names every folder, the one that was opened is named beside the rule's own.
            told: [
              refused(
                `external_directory ${[path.join(home, "private"), ...(index ? [path.join(home, "private", "*")] : [])]
                  .map((name) => `"${name}"`)
                  .join(", ")}`,
              ),
              "completed",
            ],
            files: ["notes.txt"],
          })
        // So does one that a wildcard leads to, however wide the rule that allows the rest.
        expect(
          yield* work("wildcard", { permission: { external_directory: { "*": "allow", "~/private/*": "deny" } } }, [
            "cat ~/priv*/a.txt",
            "cp ~/p?iv*/a.txt a.txt",
            "cat ~/sh*/b.txt",
            "cd ~/priv* && cat a.txt",
            "cat < ~/priv*/a.txt",
          ]),
        ).toEqual({
          told: [folder, folder, "completed", folder, folder],
          files: ["notes.txt"],
        })
        expect(
          yield* work("file", { permission: { external_directory: { "~/private/a.txt": "deny" } } }, [
            "cat ~/private/a.txt",
          ]),
        ).toEqual({
          told: [refused(`external_directory "${path.join(home, "private", "a.txt")}"`)],
          files: ["notes.txt"],
        })
        expect(
          yield* work("allowed", { permission: { external_directory: { "~/shared/*": "allow" } } }, [
            "cat ~/private/a.txt",
          ]),
        ).toEqual({ told: ["completed"], files: ["notes.txt"] })

        // What acts on a cloud account is asked about every time, whatever the rules say.
        const cloud = (action: string) => asks(action, "Vector asks")
        expect(yield* work("cloud", { permission: { bash: "allow" } }, ["vercel --prod", "supabase db push"])).toEqual({
          told: [
            cloud('vector_cloud_publish "vercel/workspace/production/shell deploy"'),
            cloud('vector_cloud_database "supabase/workspace/linked Supabase project/shell db push"'),
          ],
          files: ["notes.txt"],
        })
        expect(
          yield* work("cloud-denied", { permission: { vector_cloud_publish: "deny" } }, ["vercel --prod"]),
        ).toEqual({
          told: [refused('vector_cloud_publish "vercel/workspace/production/shell deploy"')],
          files: ["notes.txt"],
        })

        // So is what drops the mark an agent's commands carry.
        expect(yield* work("marker", { permission: { "*": "allow" } }, ["env -i ls > made.txt"])).toEqual({
          told: [asks('agent_marker "env -i ls > made.txt"', "Vector asks")],
          files: ["notes.txt"],
        })

        // A rule for a file means its name in any case, and no line that only speaks of such a file.
        expect(
          yield* work("speaks", { permission: { read: { "*.env": "deny" } } }, [
            "cat .ENV",
            "grep -rn process.env . | head",
            "echo $((1+2))",
            "git commit -m \"$(cat <<'EOF'\nfix(core): one (or two), {a, b}\nEOF\n)\" || true",
            "grep KEY .env",
            `sh -c "cat '.env'"`,
            "sh -c 'grep -rn process.env . | head'",
          ]),
        ).toEqual({
          told: [
            refused('read ".ENV"'),
            "completed",
            "completed",
            "completed",
            refused('read ".env"'),
            refused('read ".env"'),
            "completed",
          ],
          files: ["notes.txt"],
        })

        // Without rules of the person's own nothing is refused, whatever the line.
        expect(yield* work("none", {}, [`${unread}; cat ~/private/a.txt > listed.txt`])).toEqual({
          told: ["completed"],
          files: ["listed.txt", "notes.txt", "y"],
        })

        // The Plan agent changes nothing but its plans. What only reads and prints runs there.
        const reading = [
          "bun test 2>&1 | tail",
          "git log > /dev/null",
          "grep -r x . | sort",
          "find . -name y",
          "sort notes.txt | tee /dev/stderr | uniq -c",
          "awk '$1 > 0 { print $1 }' notes.txt",
          'for f in *.txt; do [ -f "$f" ] && head -1 "$f"; done',
          "cat ~/shared/b.txt 2>/dev/null",
        ]
        expect(yield* work("plan", {}, [...reading, "echo x > made.txt"], { agent: "plan" })).toEqual({
          told: [...reading.map(() => "completed"), refused('edit "made.txt"')],
          files: ["notes.txt"],
        })

        // The shell chosen in the settings takes no rule of its own.
        const shell = Bun.which("bash")!
        expect(
          yield* work("shell", { shell, permission: { "*": "ask", bash: "allow" } }, [
            'test -n "$BASH_VERSION" && touch "$(basename ran)"',
            "echo x > y",
          ]),
        ).toEqual({ told: ["completed", asks('edit "y"')], files: ["notes.txt", "ran"] })

        // One that is not installed is passed over for the computer's own.
        expect(
          yield* work("missing", { shell: "/nowhere/no-such-shell", permission: { bash: "allow" } }, ["touch ran"]),
        ).toEqual({ told: ["completed"], files: ["notes.txt", "ran"] })
      }),
    180_000,
  )
})
