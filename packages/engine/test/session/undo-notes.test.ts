import { afterEach, describe, expect } from "bun:test"
import { $ } from "bun"
import { mkdirSync, renameSync, rmSync, symlinkSync, writeFileSync } from "node:fs"
import path from "node:path"
import { Effect } from "effect"
import { CrossSpawnSpawner } from "@vectordevai/core/cross-spawn-spawner"
import { LayerNode } from "@vectordevai/core/effect/layer-node"
import { ModelV2 } from "@vectordevai/core/model"
import { ProviderV2 } from "@vectordevai/core/provider"
import { SessionProjector } from "@vectordevai/core/session/projector"
import type { PermissionV1 } from "@vectordevai/core/v1/permission"
import { FileUndo } from "@/project/file-undo"
import { SessionPrompt } from "@/session/prompt"
import { SessionID } from "@/session/schema"
import { Session } from "@/session/session"
import { UndoNotes } from "@/session/undo-notes"
import { FileState } from "@/tool/file-state"
import { disposeAllInstances, TestInstance } from "../fixture/fixture"
import { testEffect } from "../lib/effect"

// What a session's model is sent of an undo in the Changes view, from the undo of a real file to the message that
// carries the note. The words "secret" and "plain" stand for a file's text.

const it = testEffect(
  LayerNode.compile(
    LayerNode.group([FileUndo.node, Session.node, SessionPrompt.node, SessionProjector.node, CrossSpawnSpawner.node]),
  ),
)
const git = { git: true }

const setup = Effect.gen(function* () {
  const directory = (yield* TestInstance).directory
  const undos = yield* FileUndo.Service
  const sessions = yield* Session.Service
  const prompt = yield* SessionPrompt.Service
  const at = (file: string) => path.join(directory, file)
  const write = (file: string, content: string) => {
    mkdirSync(path.dirname(at(file)), { recursive: true })
    writeFileSync(at(file), content)
  }
  return {
    at,
    write,
    commit: (files: Record<string, string>) =>
      Effect.promise(async () => {
        Object.entries(files).forEach(([file, content]) => write(file, content))
        await $`git add -A`.cwd(directory).quiet()
        await $`git commit -q -m files`.cwd(directory).quiet()
      }),
    session: (rules?: PermissionV1.Ruleset) =>
      sessions.create({ title: "Undo", permission: rules }).pipe(Effect.map((session) => session.id)),
    /** As the read tool notes it. */
    read: Effect.fnUntraced(function* (sessionID: SessionID, file: string) {
      FileState.record(sessionID, at(file), yield* FileState.stamp(at(file)))
    }),
    undo: (sessionID: SessionID, file: string, before: string, after: string) =>
      undos.undo({ file, source: "git", sessionID, block: { line: 1, before, after } }),
    restore: (undone: FileUndo.Result) => undos.restore({ id: undone.id, file: undone.file }),
    /** Sends the user's next message and returns the hidden text that goes with it. */
    told: Effect.fnUntraced(function* (sessionID: SessionID, agent = "build") {
      const message = yield* prompt.prompt({
        sessionID,
        agent,
        model: { providerID: ProviderV2.ID.make("test"), modelID: ModelV2.ID.make("test") },
        noReply: true,
        parts: [{ type: "text", text: "next" }],
      })
      expect(UndoNotes.take(sessionID)).toEqual([])
      return message.parts.flatMap((part) => (part.type === "text" && part.synthetic ? [part.text] : [])).join("\n")
    }),
  }
})

function namedOnly(text: string, file: string, back = false) {
  expect(text).toContain(
    back ? `They put back a change they had undone in ${file}.` : `They undid a change in ${file}.`,
  )
  expect(text).toContain("read them again before you edit them")
  expect(text).not.toMatch(/secret|plain|The diff shows|@@|\bline \d/)
}

afterEach(async () => {
  await disposeAllInstances()
})

describe("what the model is sent of an undo", () => {
  it.instance(
    "the text of a file the session has read goes along",
    () =>
      Effect.gen(function* () {
        const root = yield* setup
        yield* root.commit({ "src/a.ts": "plain one\n" })
        root.write("src/a.ts", "plain two\n")
        root.write("src/new.ts", "plain new\n")
        const id = yield* root.session()
        yield* root.read(id, "src/a.ts")
        yield* root.read(id, "src/new.ts")
        const done = yield* root.undo(id, "src/a.ts", "plain one\n", "plain two\n")
        expect(yield* root.told(id)).toContain("-plain two\n+plain one")
        yield* root.restore(done)
        expect(yield* root.told(id)).toContain("-plain one\n+plain two")
        yield* root.undo(id, "src/new.ts", "", "plain new\n")
        expect(yield* root.told(id)).toContain("-plain new")
        // Said once.
        expect(yield* root.told(id)).toBe("")
      }),
    git,
  )

  for (const file of [".env", "certs/prod.pem", "deploy/.env.live"]) {
    it.instance(
      `${file}, which it must ask for, is only named when a change is undone and put back`,
      () =>
        Effect.gen(function* () {
          const root = yield* setup
          yield* root.commit({ [file]: "secret one\n" })
          root.write(file, "secret two\n")
          const id = yield* root.session()
          // Read after a question that was answered once: still asked for, so still not sent.
          yield* root.read(id, file)
          const done = yield* root.undo(id, file, "secret one\n", "secret two\n")
          namedOnly(yield* root.told(id), file)
          yield* root.restore(done)
          namedOnly(yield* root.told(id), file, true)
        }),
      git,
    )

    it.instance(
      `${file}, which it must ask for, is only named when it is removed and restored`,
      () =>
        Effect.gen(function* () {
          const root = yield* setup
          const id = yield* root.session()
          root.write(file, "secret new\n")
          yield* root.read(id, file)
          const gone = yield* root.undo(id, file, "", "secret new\n")
          namedOnly(yield* root.told(id), file)
          yield* root.restore(gone)
          namedOnly(yield* root.told(id), file, true)
          // The same for one that was deleted and comes back.
          yield* root.commit({ [file]: "secret new\n" })
          rmSync(root.at(file))
          yield* root.undo(id, file, "secret new\n", "")
          namedOnly(yield* root.told(id), file)
        }),
      git,
    )
  }

  it.instance(
    "a file this session has not read is only named, whoever else has",
    () =>
      Effect.gen(function* () {
        const root = yield* setup
        yield* root.commit({ "src/a.ts": "plain one\n" })
        root.write("src/a.ts", "plain two\n")
        const open = yield* root.session()
        const reader = yield* root.session()
        yield* root.read(reader, "src/a.ts")
        const done = yield* root.undo(open, "src/a.ts", "plain one\n", "plain two\n")
        namedOnly(yield* root.told(open), "src/a.ts")
        expect(yield* root.told(reader)).toContain("-plain two\n+plain one")
        yield* root.restore(done)
        namedOnly(yield* root.told(open), "src/a.ts", true)

        // A session that deleted the file has not read it either.
        yield* root.undo(reader, "src/a.ts", "plain one\n", "plain two\n")
        yield* root.told(reader)
        rmSync(root.at("src/a.ts"))
        FileState.wrote(open, root.at("src/a.ts"), undefined)
        yield* root.undo(open, "src/a.ts", "plain one\n", "")
        namedOnly(yield* root.told(open), "src/a.ts")
        yield* root.told(reader)
        root.write("src/a.ts", "plain two\n")

        // Forgotten, as after a restart.
        yield* root.undo(reader, "src/a.ts", "plain one\n", "plain two\n")
        FileState.forget(reader)
        namedOnly(yield* root.told(reader), "src/a.ts")
      }),
    git,
  )

  it.instance(
    "a rule of the user's or the session's that asks or denies holds the text back",
    () =>
      Effect.gen(function* () {
        const root = yield* setup
        yield* root.commit({ "src/a.ts": "plain one\n", "lib/b.ts": "plain one\n", "held/c.ts": "plain one\n" })
        const id = yield* root.session([{ permission: "read", pattern: "held/*", action: "ask" }])
        for (const file of ["src/a.ts", "held/c.ts"]) {
          root.write(file, "plain two\n")
          yield* root.read(id, file)
          yield* root.undo(id, file, "plain one\n", "plain two\n")
          namedOnly(yield* root.told(id), file)
        }
        root.write("lib/b.ts", "plain two\n")
        yield* root.read(id, "lib/b.ts")
        yield* root.undo(id, "lib/b.ts", "plain one\n", "plain two\n")
        expect(yield* root.told(id)).toContain("-plain two\n+plain one")
      }),
    { git: true, config: { permission: { read: { "src/**": "deny" } } } },
  )

  it.instance(
    "planning asks for a secret file again after a rule that allows everything",
    () =>
      Effect.gen(function* () {
        const root = yield* setup
        yield* root.commit({ ".env": "secret one\n", "a.ts": "plain one\n" })
        const id = yield* root.session([{ permission: "read", pattern: "*", action: "allow" }])
        const change = Effect.fnUntraced(function* (file: string, word: string) {
          root.write(file, `${word} two\n`)
          yield* root.read(id, file)
          yield* root.undo(id, file, `${word} one\n`, `${word} two\n`)
        })
        yield* change(".env", "secret")
        namedOnly(yield* root.told(id, "plan"), ".env")
        yield* change("a.ts", "plain")
        expect(yield* root.told(id, "plan")).toContain("-plain two\n+plain one")
        yield* change(".env", "secret")
        expect(yield* root.told(id)).toContain("-secret two\n+secret one")
      }),
    git,
  )

  // The old name is gone and the new one is new, and they are undone one after the other, in either order.
  for (const [from, to] of [
    [".env", "notes.txt"],
    ["notes.txt", "prod.key"],
  ])
    for (const first of [from, to])
      it.instance(
        `${from} renamed to ${to} is only named under both names, ${first} undone first`,
        () =>
          Effect.gen(function* () {
            const root = yield* setup
            yield* root.commit({ [from]: "secret one\n" })
            const id = yield* root.session()
            yield* root.read(id, from)
            renameSync(root.at(from), root.at(to))
            yield* root.read(id, to)
            const undo = (file: string) =>
              file === from ? root.undo(id, from, "secret one\n", "") : root.undo(id, to, "", "secret one\n")
            const one = yield* undo(first)
            namedOnly(yield* root.told(id), first)
            yield* undo(first === from ? to : from)
            namedOnly(yield* root.told(id), first === from ? to : from)
            yield* root.restore(one)
            namedOnly(yield* root.told(id), first, true)
          }),
        git,
      )

  it.instance(
    "a renamed file whose names may both be read goes along under the name that was read",
    () =>
      Effect.gen(function* () {
        const root = yield* setup
        yield* root.commit({ "old.txt": "plain old\n" })
        const id = yield* root.session()
        renameSync(root.at("old.txt"), root.at("new.txt"))
        yield* root.read(id, "new.txt")
        yield* root.undo(id, "new.txt", "", "plain old\n")
        expect(yield* root.told(id)).toContain("-plain old")
        yield* root.undo(id, "old.txt", "plain old\n", "")
        namedOnly(yield* root.told(id), "old.txt")
      }),
    git,
  )

  it.instance(
    "a linked folder and a file of another folder follow the names they have",
    () =>
      Effect.gen(function* () {
        const root = yield* setup
        const id = yield* root.session()
        mkdirSync(root.at("real/.ssh"), { recursive: true })
        symlinkSync(root.at("real/.ssh"), root.at("keys"))
        for (const file of ["keys/id", "../beside.txt"]) {
          const target = path.resolve(root.at("."), file)
          FileState.record(id, target, { size: 1, mtime: 1 })
          UndoNotes.add([id], { id: file, file, target, names: [target], action: "undid", diff: "-secret" })
          namedOnly(yield* root.told(id), file)
        }
        // What could not be told is not allowed.
        FileState.record(id, root.at("a.ts"), { size: 1, mtime: 1 })
        UndoNotes.add([id], { id: "a", file: "a.ts", target: root.at("a.ts"), action: "undid", diff: "-secret" })
        namedOnly(yield* root.told(id), "a.ts")
      }),
    git,
  )
})
