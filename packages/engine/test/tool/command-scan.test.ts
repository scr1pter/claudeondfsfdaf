// Core's bash tool, which scheduled and parallel agents use, is told of a line what the shell tool asks about it: the
// same commands, folders and files, under each kind of shell.
import { describe, expect } from "bun:test"
import fs from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { Effect, Layer } from "effect"
import { LayerNode } from "@vectordevai/core/effect/layer-node"
import { CrossSpawnSpawner } from "@vectordevai/core/cross-spawn-spawner"
import { FSUtil } from "@vectordevai/core/fs-util"
import { CommandScan } from "@vectordevai/core/tool/command-scan"
import type { PermissionV1 } from "@vectordevai/core/v1/permission"
import { Agent } from "@/agent/agent"
import { ComputerSession } from "@/computer/session"
import { Config } from "@/config/config"
import { InstanceState } from "@/effect/instance-state"
import { RuntimeFlags } from "@/effect/runtime-flags"
import { Session } from "@/session/session"
import { Truncate } from "@/tool/truncate"
import { Plugin } from "../../src/plugin"
import { MessageID, SessionID } from "../../src/session/schema"
import { ShellTool } from "../../src/tool/shell"
import { EngineCommandScan } from "../../src/tool/shell/command-scan"
import { UNREAD } from "../../src/tool/shell/unread"
import { provideInstance, testInstanceStoreLayer, tmpdirScoped } from "../fixture/fixture"
import { testEffect } from "../lib/effect"

const it = testEffect(
  Layer.mergeAll(
    LayerNode.compile(
      LayerNode.group([
        CrossSpawnSpawner.node,
        FSUtil.node,
        Plugin.node,
        Truncate.node,
        Config.node,
        Agent.node,
        RuntimeFlags.node,
        ComputerSession.node,
        Session.node,
        EngineCommandScan.node,
      ]),
    ),
    testInstanceStoreLayer,
  ),
)

const home = os.homedir()
type Expected = Partial<Omit<CommandScan.Line, "unread">> & { readonly unread?: true }

// What each line comes to. Only the parts that are not empty are named.
const LINES: Record<"bash" | "sh" | "zsh" | "pwsh" | "cmd", Record<string, Expected>> = {
  bash: {
    "touch x && git push origin main": { commands: ["touch x", "git push origin main"] },
    "cd . && rm notes.txt": { commands: ["rm notes.txt"] },
    "cd src": {},
    "git status | head -5; (rm a || rm b) &": { commands: ["git status", "head -5", "rm a", "rm b"] },
    'echo "$(rm notes.txt)" `rm b`': { commands: ['echo "$(rm notes.txt)" `rm b`', "rm notes.txt", "rm b"] },
    "if test -f a; then rm a; fi": { commands: ["test -f a", "rm a"] },
    "A=1 git push": { commands: ["A=1 git push"] },
    "export A=1; git push": { commands: ["git push", "export A=1"] },
    "cat ~/private/a.txt > x": {
      commands: ["cat ~/private/a.txt > x"],
      directories: [path.join(home, "private")],
      writes: ["x"],
    },
    "cd ~ && cat a.txt": { commands: ["cat a.txt"], directories: [home] },
    "echo x > bun.lock": { commands: ["echo x > bun.lock"], writes: ["bun.lock"] },
    "echo x >> src/../bun.lock 2> /dev/null": {
      commands: ["echo x >> src/../bun.lock 2> /dev/null"],
      writes: ["bun.lock"],
    },
    'echo x > "$OUT"': { commands: ['echo x > "$OUT"'], writes: ['"$OUT"'] },
    "cp notes.txt bun.lock": { commands: ["cp notes.txt bun.lock"], writes: ["bun.lock"] },
    "ls | tee bun.lock": { commands: ["ls", "tee bun.lock"], writes: ["bun.lock"] },
    "sed -i s/a/b/ bun.lock": { commands: ["sed -i s/a/b/ bun.lock"], writes: ["bun.lock"] },
    "cat .env": { commands: ["cat .env"], reads: [".env"] },
    "cat < notes.txt": { commands: ["cat < notes.txt"], reads: ["notes.txt"] },
    "echo 'open": { unread: true },
    "echo ${A#`rm notes.txt`}": { unread: true },
    "cat <<EOF\n${A#$(rm notes.txt)}\nEOF": { unread: true },
    "< notes.txt": { unread: true, reads: ["notes.txt"] },
    "sort a | tee /dev/stderr b": { commands: ["sort a", "tee /dev/stderr b"], writes: ["b"] },
    // `[` is a command like any other, so what follows a `>` is a file and what follows a `||` runs.
    "[ x > bun.lock ]": { unread: true },
    "ls && [ -n x -a y >> bun.lock ]": { unread: true },
    "[ x || reboot ]": { unread: true },
    "[ x | reboot ]": { unread: true },
    '[ -f a ] && [ "$A" != b ] && [ $((2 > 1)) = 1 ] && ls': {
      commands: ["ls", '[ "$A" != b ]', "[ $((2 > 1)) = 1 ]"],
    },
    "[[ a > b && -f c || d < e ]] && ((n > 3)) && ls": {
      commands: ["((n > 3))", "ls", "[[ a > b && -f c || d < e ]]"],
    },
    "ls &> a b": { commands: ["ls &> a b"], writes: ["a"] },
    // A name means a file of each folder the line changes to.
    "cd src && cp a.ts ../bun.lock": {
      commands: ["cp a.ts ../bun.lock"],
      directories: [".."],
      writes: ["../bun.lock", "bun.lock"],
    },
    "cd src && echo x > ../bun.lock": {
      commands: ["echo x > ../bun.lock"],
      directories: [".."],
      writes: ["../bun.lock", "bun.lock"],
    },
    "cd ~ && cat private/a.txt < b.txt": {
      commands: ["cat private/a.txt < b.txt"],
      directories: [home, path.join(home, "private")],
      reads: ["b.txt", "~/b.txt"],
    },
    "cd src/api && cat .env": { commands: ["cat .env"], reads: [".env", "src/api/.env"] },
    "cd src && ls && cd ..": { commands: ["ls"], directories: [".."] },
    // What acts on a cloud account, also in a line another shell runs.
    "vercel --prod && vercel build": {
      commands: ["vercel --prod", "vercel build"],
      asks: [{ action: "vector_cloud_publish", resource: "vercel/{folder}/production/shell deploy" }],
    },
    'sh -c "supabase db push"; supabase start; supabase db reset; supabase migration new a': {
      commands: ['sh -c "supabase db push"', "supabase start", "supabase db reset", "supabase migration new a"],
      asks: [{ action: "vector_cloud_database", resource: "supabase/{folder}/linked Supabase project/shell db push" }],
    },
  },
  // Not every sh knows bash's own tests and redirects. macOS's does.
  sh: {
    "touch x && git push origin main": { commands: ["touch x", "git push origin main"] },
    "[[ -f a ]] && ls &> b": { commands: ["ls &> b"], writes: ["b"] },
    "i=$((2 > 1))": { commands: ["i=$((2 > 1))"] },
    "[ x > bun.lock ]": { unread: true },
    ...(process.platform !== "darwin" && {
      "[[ x > bun.lock ]]": { unread: true },
      "[[ x || reboot ]]": { unread: true },
      "((a = 1, b > 2))": { unread: true },
      "ls &> a reboot": { unread: true, writes: ["a"] },
    }),
  },
  zsh: {
    "touch x && git push origin main": { commands: ["touch x", "git push origin main"] },
    "echo x >! bun.lock": { commands: ["echo x >! bun.lock"], writes: ["bun.lock"] },
    "echo ${(e)A}": { unread: true },
  },
  pwsh: {
    "ls; git push origin main": { commands: ["ls", "git push origin main"] },
    "if ($true) { Remove-Item notes.txt }": { commands: ["Remove-Item notes.txt"] },
    "Get-Content ~/private/a.txt": {
      commands: ["Get-Content ~/private/a.txt"],
      directories: [path.join(home, "private")],
    },
    "Copy-Item notes.txt -Destination bun.lock": {
      commands: ["Copy-Item notes.txt -Destination bun.lock"],
      writes: ["bun.lock"],
    },
    "echo x > bun.lock": { commands: ["echo x > bun.lock"], writes: ["bun.lock"] },
    "Get-Content (": { unread: true },
  },
  cmd: {
    "echo a # b & del notes.txt": { commands: ["echo a # b", "del notes.txt"] },
    "echo a ' & git push origin main": { commands: ["echo a '", "git push origin main"] },
    "copy notes.txt bun.lock": { commands: ["copy notes.txt bun.lock"], writes: ["bun.lock"] },
    "echo x > bun.lock": { commands: ["echo x > bun.lock"], writes: ["bun.lock"] },
    "for /f %a in (notes.txt) do (del %a": { unread: true },
  },
}

describe("the scan core's bash tool gets", () => {
  for (const [name, lines] of Object.entries(LINES)) {
    it.live(`tells what the shell tool asks about under ${name}`, () =>
      Effect.gen(function* () {
        const shell = path.join(yield* tmpdirScoped(), process.platform === "win32" ? `${name}.exe` : name)
        yield* Effect.promise(async () => {
          // It runs nothing: what is compared here is only how a line is read.
          await Bun.write(shell, "#!/bin/sh\nexit 3\n")
          await fs.chmod(shell, 0o755)
        })
        const folder = yield* tmpdirScoped({ git: true, trusted: true, config: { shell } })
        yield* Effect.promise(async () => {
          await Promise.all(
            ["notes.txt", ".env", "src/a.ts", "src/api/.env"].map((file) =>
              Bun.write(path.join(folder, file), "Nothing.\n"),
            ),
          )
        })
        yield* Effect.gen(function* () {
          const instance = yield* InstanceState.context
          const scan = yield* CommandScan.Service
          const tool = yield* (yield* ShellTool).init()
          for (const [command, expected] of Object.entries(lines)) {
            const requests: Omit<PermissionV1.Request, "id" | "sessionID" | "tool">[] = []
            yield* tool
              .execute(
                { command },
                {
                  sessionID: SessionID.make("ses_test"),
                  messageID: MessageID.make("msg_test"),
                  callID: "",
                  agent: "build",
                  abort: AbortSignal.any([]),
                  messages: [],
                  metadata: () => Effect.void,
                  ask: (request) => Effect.sync(() => void requests.push(request)),
                },
              )
              .pipe(Effect.exit)
            // Where the folder is is known only here.
            const here = (file: string) =>
              file === ".."
                ? path.dirname(folder)
                : file.startsWith("~/")
                  ? path.relative(folder, path.join(home, file.slice(2)))
                  : file
            const asked = (permission: string) =>
              requests.flatMap((request) => (request.permission === permission ? request.patterns : []))
            const line = yield* scan.read({
              command,
              cwd: instance.directory,
              shell,
              directory: instance.directory,
              worktree: instance.worktree,
              git: true,
            })
            expect({ command, ...line }).toEqual({
              command,
              directories: [],
              writes: [],
              reads: [],
              commands: expected.unread ? [command] : [],
              ...expected,
              ...(expected.directories && { directories: expected.directories.map(here) }),
              ...(expected.reads && { reads: expected.reads.map(here) }),
              asks: (expected.asks ?? []).map((item) => ({
                ...item,
                resource: item.resource.replace("{folder}", path.basename(folder)),
              })),
              unread: expected.unread && EngineCommandScan.UNREAD,
            })
            expect({ command, ...line, unread: line.unread !== undefined }).toEqual({
              command,
              unread: asked("bash").some((pattern) => pattern.startsWith(UNREAD)),
              commands: line.unread ? [command] : asked("bash"),
              directories: asked("external_directory").map((pattern) => path.dirname(pattern)),
              writes: asked("edit"),
              reads: asked("read"),
              asks: requests
                .filter((request) => request.permission.startsWith("vector_cloud_"))
                .flatMap((request) => request.patterns.map((resource) => ({ action: request.permission, resource }))),
            })
          }
        }).pipe(provideInstance(folder))
      }),
    )
  }

  it.live("reads a line with rows of stars at once", () =>
    Effect.gen(function* () {
      const folder = yield* tmpdirScoped()
      yield* Effect.promise(() => Bun.write(path.join(folder, "a-name-of-more-letters-than-stars.txt"), "Nothing.\n"))
      const scan = yield* CommandScan.Service
      const command = `echo "${"*".repeat(16)} Results ${"*".repeat(16)}"`
      const start = performance.now()
      const line = yield* scan.read({
        command,
        cwd: folder,
        shell: "/bin/bash",
        directory: folder,
        worktree: folder,
        git: false,
      })
      expect(line.commands).toEqual([command])
      expect(performance.now() - start).toBeLessThan(5_000)
    }),
  )
})
