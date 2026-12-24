import { describe, expect } from "bun:test"
import { execFileSync } from "node:child_process"
import { mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises"
import path from "node:path"
import { Effect, Layer, Schema } from "effect"
import { Config } from "@vectordevai/core/config"
import { AppNodeBuilder } from "@vectordevai/core/effect/app-node-builder"
import { LayerNode } from "@vectordevai/core/effect/layer-node"
import { EventV2 } from "@vectordevai/core/event"
import { Location } from "@vectordevai/core/location"
import { Pty } from "@vectordevai/core/pty"
import type { PtyID } from "@vectordevai/core/pty/schema"
import { ShellIntegration } from "@vectordevai/core/pty/shell-integration"
import { AbsolutePath } from "@vectordevai/core/schema"
import { which } from "@vectordevai/core/util/which"
import { location } from "../fixture/location"
import { tmpdir } from "../fixture/tmpdir"
import { testEffect } from "../lib/effect"

const { live } = testEffect(Layer.empty)

// Startup files of a user's own, for each shell: they set a variable, print a line, and hook the prompt themselves. The
// prompt says which status it found.
const SHELLS = {
  bash: {
    files: {
      ".bash_profile": "echo profile-was-read\n. ~/.bashrc\n",
      ".bashrc": [
        "MINE=from-bashrc",
        "HISTCONTROL=ignoreboth",
        `PROMPT_COMMAND='printf "\\e]133;D;%s\\a" "$?"'`,
        `PS1='\\[\\e]133;A\\a\\]status=$? ready> '`,
        `PS0='\\e]133;C\\a'`,
        "",
      ].join("\n"),
    },
    fails: "ls --no-such-option-here",
    after: "echo mine=$MINE history=$HISTFILE posix=$(shopt -qo posix && echo on || echo off)",
    expected: (home: string) => `mine=from-bashrc history=${home}/.bash_history posix=off`,
  },
  zsh: {
    files: {
      ".zshenv": "ENV_FILE=read\n",
      ".zprofile": "echo profile-was-read\n",
      ".zshrc": [
        "MINE=from-zshrc",
        "setopt promptsubst",
        `precmd() { print -n "\\e]133;D;$?\\a" }`,
        "alias print='echo aliased' local='echo aliased'",
        "PS1='status=%? ready> '",
        "",
      ].join("\n"),
    },
    fails: "ls --no-such-option-here",
    after: "echo mine=$MINE env=$ENV_FILE dir=${ZDOTDIR-unset}",
    expected: () => "mine=from-zshrc env=read dir=unset",
  },
  fish: {
    files: {
      ".config/fish/config.fish": [
        "set -g MINE from-config",
        "echo profile-was-read",
        "function fish_greeting; end",
        "function fish_prompt; echo -n status=$status 'ready> '; end",
        "",
      ].join("\n"),
    },
    fails: "ls --no-such-option-here",
    after: "echo mine=$MINE",
    expected: () => "mine=from-config",
  },
  pwsh: {
    files: {
      ".config/powershell/profile.ps1": [
        "$MINE = 'from-profile'",
        "Write-Host profile-was-read",
        'function prompt { $ok = $?; "status=$ok ready> " }',
        "",
      ].join("\n"),
    },
    fails: "/bin/ls --no-such-option-here",
    after: 'Write-Host "mine=$MINE"',
    expected: () => "mine=from-profile",
  },
}

// bash marks its commands from 4.4 on, and the one macOS ships never does.
function supported(name: string, file: string) {
  if (process.platform === "win32") return false
  if (name !== "bash") return true
  if (process.platform === "darwin" && file === "/bin/bash") return false
  const [major, minor] = execFileSync(file, ["-c", 'echo "${BASH_VERSINFO[0]} ${BASH_VERSINFO[1]}"'], {
    encoding: "utf8",
  })
    .split(" ")
    .map(Number)
  return major * 100 + minor >= 404
}

const waitFor = <A>(what: string, read: () => A | undefined | false) =>
  Effect.gen(function* () {
    while (true) {
      const value = read()
      if (value) return value
      yield* Effect.sleep("20 millis")
    }
  }).pipe(
    Effect.timeoutOrElse({
      duration: "20 seconds",
      orElse: () => Effect.fail(new Error(`timed out waiting for ${what}`)),
    }),
  )

// A terminal as the app opens one, with `shell` as the user's configured shell and a home of its own.
const open = Effect.fn("ShellIntegrationTest.open")(function* (
  shell: string,
  files: Record<string, string>,
  input: Partial<Pty.CreateInput> = {},
) {
  const home = (yield* Effect.acquireRelease(Effect.promise(tmpdir), (dir) =>
    Effect.promise(() => dir[Symbol.asyncDispose]()),
  )).path
  yield* Effect.promise(() =>
    Promise.all(
      Object.entries(files).map(async ([name, content]) => {
        await mkdir(path.dirname(path.join(home, name)), { recursive: true })
        await writeFile(path.join(home, name), content)
      }),
    ),
  )
  const layer = AppNodeBuilder.build(LayerNode.group([Pty.node, EventV2.node]), [
    [
      Config.node,
      Layer.mock(Config.Service)({
        entries: () =>
          Effect.succeed([
            new Config.Document({ type: "document", info: Schema.decodeUnknownSync(Config.Info)({ shell }) }),
          ]),
      }),
    ],
    [
      Location.node,
      Layer.succeed(Location.Service, Location.Service.of(location({ directory: AbsolutePath.make(home) }))),
    ],
  ])
  const services = yield* Layer.build(Layer.fresh(layer))
  const pty = yield* Pty.Service.pipe(Effect.provide(services))
  const events = yield* EventV2.Service.pipe(Effect.provide(services))
  const failures: (Pty.Info["failure"] | undefined)[] = []
  const unsubscribe = yield* events.listen((event) =>
    Effect.sync(() => {
      if (event.type === Pty.Event.Updated.type)
        failures.push((event.data as typeof Pty.Event.Updated.data.Type).info.failure)
    }),
  )
  yield* Effect.addFinalizer(() => unsubscribe)
  const info = yield* Effect.acquireRelease(
    pty.create({
      cwd: home,
      ...input,
      env: {
        HOME: home,
        XDG_CONFIG_HOME: path.join(home, ".config"),
        XDG_DATA_HOME: path.join(home, ".local/share"),
        POWERSHELL_UPDATECHECK: "Off",
        POWERSHELL_TELEMETRY_OPTOUT: "1",
        ...input.env,
      },
    }),
    (created) => pty.remove(created.id).pipe(Effect.ignore),
  )
  const shown = { text: "" }
  const attachment = yield* pty.attach(info.id, {
    cursor: 0,
    onData: (chunk) => {
      shown.text += chunk
      // A terminal answers where its cursor is, which PowerShell waits for.
      if (chunk.includes("\x1b[6n")) attachment.write("\x1b[1;1R")
    },
    onEnd: () => {},
  })
  shown.text += attachment.replay
  attachment.activate()
  const prompts = () => shown.text.split("ready>").length - 1
  // Types a line once the shell is at its prompt, and waits for the prompt after it.
  const run = Effect.fnUntraced(function* (line: string) {
    const seen = prompts()
    attachment.write(`${line}\r`)
    yield* waitFor(`the prompt after ${line}`, () => prompts() > seen)
  })
  return { home, pty, id: info.id as PtyID, info, shown, failures, run, attachment, prompts }
})

describe("shell integration", () => {
  for (const [name, shell] of Object.entries(SHELLS)) {
    const file = which(name)
    const test = file && supported(name, file) ? live : live.skip
    test(
      `${name} reports a failed command, keeps the user's startup files, and clears it on the next one`,
      () =>
        Effect.gen(function* () {
          const terminal = yield* open(file!, shell.files)
          yield* waitFor("the first prompt", () => terminal.prompts() > 0)
          expect(terminal.shown.text).toContain("profile-was-read")

          yield* terminal.run(shell.fails)
          const failure = yield* waitFor("the failure", () => terminal.failures.at(-1))
          expect(failure).toEqual({ id: 1, command: shell.fails, cwd: terminal.home, exitCode: 2 })
          expect((yield* terminal.pty.get(terminal.id)).failure).toEqual(failure)
          const report = yield* terminal.pty.failure(terminal.id)
          expect(report).toMatchObject({ ...failure, truncated: false })
          expect(report.output).toContain("no-such-option-here")
          expect(report.output).not.toContain("ready>")
          expect(report.output).not.toContain("\x1b")

          // The prompt after it found the command's status, and the next command ends the report.
          yield* terminal.run(shell.after)
          expect(terminal.shown.text).toMatch(name === "pwsh" ? /status=False/ : /status=2/)
          yield* waitFor("the failure to clear", () => terminal.failures.length === 2)
          expect(terminal.failures.at(-1)).toBeUndefined()
          expect(terminal.shown.text).toContain(shell.expected(terminal.home))
          const gone = yield* terminal.pty.failure(terminal.id).pipe(Effect.flip)
          expect(gone._tag).toBe("Pty.NoFailureError")

          // Nothing of Vector's reaches the screen or the programs run in the terminal.
          yield* terminal.run("env")
          expect(terminal.shown.text).toContain("VECTOR_TERMINAL=1")
          expect(terminal.shown.text).not.toMatch(/VECTOR_SHELL|]633;[0-9a-f]{32}/)
          expect(terminal.info.args).toEqual(name === "pwsh" ? [] : ["-l"])
        }),
      60_000,
    )

    test(
      `${name} says nothing of an empty line, Ctrl+C or a command that worked`,
      () =>
        Effect.gen(function* () {
          const terminal = yield* open(file!, shell.files)
          yield* waitFor("the first prompt", () => terminal.prompts() > 0)
          yield* terminal.run("")
          yield* terminal.run("echo fine")
          const seen = terminal.prompts()
          terminal.attachment.write(`${name === "pwsh" ? "/bin/sleep" : "sleep"} 30\r`)
          yield* Effect.sleep("500 millis")
          terminal.attachment.write("\x03")
          yield* waitFor("the prompt after Ctrl+C", () => terminal.prompts() > seen)
          yield* terminal.run("")
          expect(terminal.failures).toEqual([])
        }),
      60_000,
    )
  }

  // As where PowerShell's policy lets no script run: loading Vector's fails, and it can take nothing away itself.
  const pwsh = which("pwsh")
  const withPwsh = pwsh && supported("pwsh", pwsh) ? live : live.skip
  withPwsh(
    "pwsh that cannot load Vector's script hands nothing of Vector's to the programs it runs",
    () =>
      Effect.gen(function* () {
        const home = (yield* Effect.acquireRelease(Effect.promise(tmpdir), (dir) =>
          Effect.promise(() => dir[Symbol.asyncDispose]()),
        )).path
        const launch = yield* ShellIntegration.prepare(pwsh!, ["-NoProfile"], {}, home)
        const scripts = yield* Effect.promise(() => Array.fromAsync(new Bun.Glob("*/vector.ps1").scan(home)))
        expect(scripts).toHaveLength(1)
        yield* Effect.promise(() => rm(path.join(home, scripts[0])))
        const shown = execFileSync(pwsh!, launch!.args, {
          encoding: "utf8",
          input: 'env\nWrite-Host "left=[$__VectorShell]"\nexit\n',
          env: {
            PATH: process.env.PATH,
            HOME: home,
            POWERSHELL_UPDATECHECK: "Off",
            POWERSHELL_TELEMETRY_OPTOUT: "1",
            ...launch!.env,
          },
        })
        expect(shown).toContain(`HOME=${home}`)
        expect(shown).not.toContain(launch!.nonce)
        expect(shown).toContain("left=[]")
      }),
    60_000,
  )

  const bash = which("bash")
  const withBash = bash && supported("bash", bash) ? live : live.skip

  withBash("the same command failing twice is named both times, and one kept out of the history is not misnamed", () =>
    Effect.gen(function* () {
      const terminal = yield* open(bash!, SHELLS.bash.files)
      yield* waitFor("the first prompt", () => terminal.prompts() > 0)
      yield* terminal.run("ls /no-such-folder")
      yield* terminal.run("ls /no-such-folder")
      yield* terminal.run(" false")
      yield* waitFor("the third failure", () => terminal.failures.at(-1)?.id === 3)
      expect(terminal.failures.map((failure) => failure && [failure.command, failure.exitCode])).toEqual([
        ["ls /no-such-folder", 2],
        undefined,
        ["ls /no-such-folder", 2],
        undefined,
        ["", 1],
      ])
    }),
  )

  withBash("a failure names the folder it ran in without the secret in its path", () =>
    Effect.gen(function* () {
      const terminal = yield* open(bash!, SHELLS.bash.files)
      yield* waitFor("the first prompt", () => terminal.prompts() > 0)
      yield* terminal.run(`mkdir ghp_${"a1".repeat(18)}; cd ghp_*; false`)
      yield* terminal.run("ls /no-such-folder")
      const failure = yield* waitFor("the failure", () => terminal.failures.at(-1))
      expect(failure.cwd).toBe(path.join(terminal.home, "[redacted]"))
    }),
  )

  withBash("a prompt command put before Vector's own is not taken for the command that failed", () =>
    Effect.gen(function* () {
      const terminal = yield* open(bash!, SHELLS.bash.files)
      yield* waitFor("the first prompt", () => terminal.prompts() > 0)
      // What reading ~/.bashrc again does where it has such a line.
      yield* terminal.run(`PROMPT_COMMAND="(exit 9); $PROMPT_COMMAND"`)
      yield* terminal.run("true")
      yield* terminal.run("ls /no-such-folder")
      yield* terminal.run("true")
      yield* waitFor("the failure to clear", () => terminal.failures.length >= 2)
      expect(terminal.failures.map((failure) => failure && [failure.command, failure.exitCode])).toEqual([
        ["ls /no-such-folder", 2],
        undefined,
      ])
    }),
  )

  withBash("a dismissed failure is gone for everyone, and an older id dismisses nothing", () =>
    Effect.gen(function* () {
      const terminal = yield* open(bash!, SHELLS.bash.files)
      yield* waitFor("the first prompt", () => terminal.prompts() > 0)
      yield* terminal.run("false")
      yield* terminal.run("ls /no-such-folder")
      yield* waitFor("the second failure", () => terminal.failures.at(-1)?.id === 2)
      expect((yield* terminal.pty.update(terminal.id, { dismissedFailure: 1 })).failure?.id).toBe(2)
      expect((yield* terminal.pty.update(terminal.id, { dismissedFailure: 2 })).failure).toBeUndefined()
      expect((yield* terminal.pty.failure(terminal.id).pipe(Effect.flip))._tag).toBe("Pty.NoFailureError")
    }),
  )

  withBash("a terminal attached again replays the output without the marks, and its cursors match the text", () =>
    Effect.gen(function* () {
      const terminal = yield* open(bash!, SHELLS.bash.files)
      yield* waitFor("the first prompt", () => terminal.prompts() > 0)
      yield* terminal.run("ls /no-such-folder")
      yield* waitFor("the failure", () => terminal.failures.at(-1))
      const again = yield* terminal.pty.attach(terminal.id, { cursor: 0, onData: () => {}, onEnd: () => {} })
      expect(again.replay).toBe(terminal.shown.text)
      expect(again.cursor).toBe(terminal.shown.text.length)
      expect(again.replay).toContain("\x1b]133;D;2\x07")
      expect((yield* terminal.pty.get(terminal.id)).failure?.command).toBe("ls /no-such-folder")
    }),
  )

  withBash("a shell inside the terminal marks nothing, and leaving it is not a failure", () =>
    Effect.gen(function* () {
      const terminal = yield* open(bash!, SHELLS.bash.files)
      yield* waitFor("the first prompt", () => terminal.prompts() > 0)
      yield* terminal.run("bash")
      yield* terminal.run("ls /no-such-folder")
      yield* terminal.run("exit 3")
      expect(terminal.failures).toEqual([])
      expect(terminal.shown.text).not.toContain("command not found")
      yield* terminal.run("ls /no-such-folder")
      yield* waitFor("the failure", () => terminal.failures.at(-1)?.command === "ls /no-such-folder")
    }),
  )

  withBash("a program a caller names runs as given, and no failure of its is reported", () =>
    Effect.gen(function* () {
      const terminal = yield* open(bash!, SHELLS.bash.files, { command: bash!, args: ["-l"] })
      yield* waitFor("the first prompt", () => terminal.prompts() > 0)
      yield* terminal.run("ls /no-such-folder")
      yield* terminal.run("echo PS0=${PS0@Q} env=[$ENV]")
      expect(terminal.shown.text).toContain("env=[]")
      expect(terminal.shown.text).not.toContain("__vector")
      expect(terminal.failures).toEqual([])
    }),
  )

  withBash("the user's own files are only read", () =>
    Effect.gen(function* () {
      const terminal = yield* open(bash!, SHELLS.bash.files)
      yield* waitFor("the first prompt", () => terminal.prompts() > 0)
      const names = yield* Effect.promise(() => readdir(terminal.home))
      expect(names.filter((name) => name.startsWith(".bash")).toSorted()).toEqual([".bash_profile", ".bashrc"])
      expect(yield* Effect.promise(() => readFile(path.join(terminal.home, ".bashrc"), "utf8"))).toBe(
        SHELLS.bash.files[".bashrc"],
      )
    }),
  )

  const sh = which("sh")
  const withSh = sh && process.platform !== "win32" ? live : live.skip
  withSh("a shell Vector has no integration for runs as it always did", () =>
    Effect.gen(function* () {
      const terminal = yield* open(sh!, { ".profile": "PS1='ready> '\n" })
      yield* waitFor("the first prompt", () => terminal.prompts() > 0)
      yield* terminal.run("ls /no-such-folder")
      yield* terminal.run("echo env=[$ENV]")
      expect(terminal.shown.text).toContain("env=[]")
      expect(terminal.failures).toEqual([])
    }),
  )
})
