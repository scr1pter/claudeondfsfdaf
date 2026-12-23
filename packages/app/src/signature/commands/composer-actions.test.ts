import { expect, test } from "bun:test"
import type { FrameContext } from "../registry/context"
import { composerActions, registerComposerActions, type ComposerActions } from "./composer-actions"
import commands from "./composer.command"

const composer = (name: string, log: string[], shown: readonly string[] = ["computer", "cloud", "vectorscope"]) =>
  ({
    insertHands: () => log.push(`${name} hands`),
    setPlan: () => log.push(`${name} plan`),
    openCloud: () => log.push(`${name} cloud`),
    insertCommand: (trigger) => log.push(`${name} /${trigger}`),
    shown: (id) => shown.includes(id),
    rows: () => [],
  }) satisfies ComposerActions

// These commands read nothing from the frame.
const ctx = {} as FrameContext
const enabled = () => commands.filter((command) => command.when?.(ctx) !== false).map((command) => command.id)
const run = (id: string) => commands.find((command) => command.id === id)?.run(ctx)

test("the newest composer answers, and the one before it once that has gone", () => {
  const log: string[] = []
  const first = registerComposerActions(composer("first", log))
  const second = registerComposerActions(composer("second", log))
  run("vxs.plan")
  second()
  run("vxs.computer")
  run("vxs.cloud")
  run("vxs.vectorscope")
  first()
  run("vxs.plan")
  expect(composerActions()).toBeUndefined()
  expect(log).toEqual(["second plan", "first hands", "first cloud", "first /vectorscope"])
})

test("removing the older composer leaves the newer one", () => {
  const log: string[] = []
  const first = registerComposerActions(composer("first", log))
  const second = registerComposerActions(composer("second", log))
  first()
  run("vxs.plan")
  second()
  expect(log).toEqual(["second plan"])
})

test("every command is off without a composer, and each needs what it opens", () => {
  expect(enabled()).toEqual([])
  const remove = registerComposerActions(composer("only", [], ["cloud"]))
  expect(enabled()).toEqual(["vxs.cloud", "vxs.plan"])
  remove()
  expect(enabled()).toEqual([])
})

test("none of them joins today's list", () => {
  expect(commands.filter((command) => command.slash)).toEqual([])
})
