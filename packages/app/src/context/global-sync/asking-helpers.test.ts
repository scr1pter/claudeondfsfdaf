import { expect, test } from "bun:test"
import type { PermissionRequest, QuestionRequest, Session } from "@vectordevai/sdk/v2/client"
import { askingHelpers } from "./asking-helpers"

const session = (id: string, parentID?: string, rest: Partial<Session> = {}): Session => ({
  id,
  slug: id,
  projectID: "project",
  directory: "/repo",
  title: id,
  version: "1",
  parentID,
  time: { created: 1, updated: 1 },
  ...rest,
})
const info = (...list: Session[]) => Object.fromEntries(list.map((item) => [item.id, item]))
const permission = [{ id: "permission" } as PermissionRequest]
const question = [{ id: "question" } as QuestionRequest]

test("a helper that waits is given with the helpers above it, and no other session", () => {
  const data = {
    info: info(
      session("root"),
      session("helper", "root"),
      session("asks", "helper"),
      session("idle", "root"),
      session("archived", "root", { time: { created: 1, updated: 1, archived: 1 } }),
      session("internal", "root", { internal: "vectorscope.review" }),
    ),
    permission: { root: permission, archived: permission, internal: permission, idle: [] },
    question: { asks: question },
  }
  expect(askingHelpers(data).helpers.map((item) => item.id)).toEqual(["asks", "helper"])
  expect(askingHelpers(data).unknown).toEqual([])
})

test("what is not read yet on the way up is named, and a circle ends", () => {
  expect(
    askingHelpers({ info: info(session("asks", "helper")), permission: {}, question: { asks: question, new: question } }),
  ).toMatchObject({ helpers: [{ id: "asks" }], unknown: ["helper", "new"] })
  const circle = info(session("a", "b"), session("b", "a"))
  expect(askingHelpers({ info: circle, permission: { a: permission }, question: {} }).helpers).toHaveLength(2)
})
