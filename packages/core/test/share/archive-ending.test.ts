import { describe, expect, test } from "bun:test"
import { Schema } from "effect"
import { PublicSession } from "@vectordevai/schema/public-session"
import { SessionArchive } from "../../src/share/archive"

const AFTER = "AFTER_THE_CHOSEN_MESSAGE"
const session = "ses_ending"
const tokens = { input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } }

// Today's engine orders a history by message id. `created` is the engine's clock; the id carries the sender's.
const legacy = (messages: readonly { id: string; created: number; text: string; parent?: string }[]) =>
  Schema.decodeUnknownSync(SessionArchive.Legacy)({
    info: {
      id: session,
      slug: "ending",
      projectID: "global",
      directory: "/tmp",
      title: `${AFTER}_TITLE`,
      version: "fixture",
      time: { created: 1, updated: 99 },
      summary: { additions: 1, deletions: 0, files: 1, diffs: [] },
    },
    messages: messages.map((message) => ({
      info: message.parent
        ? {
            id: message.id,
            sessionID: session,
            role: "assistant",
            parentID: message.parent,
            time: { created: message.created },
            modelID: "fixture",
            providerID: "vector",
            mode: "build",
            agent: "build",
            path: { cwd: "/tmp", root: "/tmp" },
            cost: 0,
            tokens,
          }
        : {
            id: message.id,
            sessionID: session,
            role: "user",
            time: { created: message.created },
            agent: "build",
            model: { providerID: "vector", modelID: "fixture" },
          },
      parts: [{ id: `prt_${message.id}`, sessionID: session, messageID: message.id, type: "text", text: message.text }],
    })),
  })
const ids = (archive: PublicSession.Archive) => archive.messages.map((message) => message.id)

describe("a public transcript that ends at a chosen message", () => {
  test("holds that message, a closing notice and nothing after, its title included", () => {
    const source = legacy([
      { id: "msg_1", created: 1, text: "\n  First question\nand its details" },
      { id: "msg_2", created: 2, text: "First answer", parent: "msg_1" },
      { id: "msg_3", created: 3, text: "Second question" },
      { id: "msg_4", created: 4, text: `${AFTER}_ANSWER`, parent: "msg_3" },
      { id: "msg_5", created: 5, text: `${AFTER}_QUESTION` },
    ])
    const archive = SessionArchive.publicArchive(source, { untilMessageID: "msg_3" })
    expect(ids(archive)).toEqual(["msg_1", "msg_2", "msg_3", PublicSession.END_ID])
    expect(archive.title).toBe("First question")
    expect(archive.messages.at(-1)?.role).toBe("notice")
    expect(JSON.stringify(archive.messages.at(-1))).toContain("This shared session ends here.")
    expect(JSON.stringify(archive)).not.toContain(AFTER)
    // Without an end the transcript is the whole session under its own title, as before.
    expect(ids(SessionArchive.publicArchive(source))).toEqual(["msg_1", "msg_2", "msg_3", "msg_4", "msg_5"])
    expect(SessionArchive.publicArchive(source).title).toBe(`${AFTER}_TITLE`)
  })

  test("leaves out later messages that a fast sender's clock placed before it", () => {
    // The chosen message was sent from a device ten minutes ahead, so everything the engine wrote next has a lower id.
    const archive = SessionArchive.publicArchive(
      legacy([
        { id: "msg_1", created: 1, text: "First question" },
        { id: "msg_2", created: 2, text: "First answer", parent: "msg_1" },
        { id: "msg_3", created: 5, text: `${AFTER}_SAME_MOMENT`, parent: "msg_9" },
        { id: "msg_4", created: 6, text: `${AFTER}_ANSWER`, parent: "msg_9" },
        { id: "msg_5", created: 7, text: `${AFTER}_QUESTION` },
        { id: "msg_9", created: 5, text: "Chosen question" },
      ]),
      { untilMessageID: "msg_9" },
    )
    expect(ids(archive)).toEqual(["msg_1", "msg_2", "msg_9", PublicSession.END_ID])
    expect(JSON.stringify(archive)).not.toContain(AFTER)
  })

  test("keeps earlier answers that a slow sender's clock placed after it, in the order they were written", () => {
    const archive = SessionArchive.publicArchive(
      legacy([
        { id: "msg_1", created: 1, text: "First question" },
        { id: "msg_2", created: 8, text: "Chosen question" },
        { id: "msg_5", created: 2, text: "First answer", parent: "msg_1" },
        { id: "msg_6", created: 9, text: `${AFTER}_ANSWER`, parent: "msg_2" },
      ]),
      { untilMessageID: "msg_2" },
    )
    expect(ids(archive)).toEqual(["msg_1", "msg_5", "msg_2", PublicSession.END_ID])
  })

  test("leaves out a question that was queued before the chosen one and stands after it, with its answer", () => {
    const archive = SessionArchive.publicArchive(
      legacy([
        { id: "msg_1", created: 1, text: "First question" },
        { id: "msg_2", created: 2, text: "First answer", parent: "msg_1" },
        { id: "msg_3", created: 6, text: "Chosen question" },
        { id: "msg_4", created: 7, text: `${AFTER}_ANSWER`, parent: "msg_3" },
        { id: "msg_5", created: 3, text: AFTER },
        { id: "msg_6", created: 5, text: `${AFTER}_QUEUED_ANSWER`, parent: "msg_5" },
      ]),
      { untilMessageID: "msg_3" },
    )
    expect(ids(archive)).toEqual(["msg_1", "msg_2", "msg_3", PublicSession.END_ID])
    expect(JSON.stringify(archive)).not.toContain(AFTER)
  })

  test("leaves out a question that was sent while the last answer was being written", () => {
    const archive = SessionArchive.publicArchive(
      legacy([
        { id: "msg_1", created: 1, text: "First question" },
        { id: "msg_2", created: 2, text: "First answer", parent: "msg_1" },
        { id: "msg_3", created: 3, text: AFTER },
        { id: "msg_4", created: 4, text: "First answer, continued", parent: "msg_1" },
        { id: "msg_5", created: 5, text: `${AFTER}_ANSWER`, parent: "msg_3" },
      ]),
      { untilMessageID: "msg_4" },
    )
    expect(ids(archive)).toEqual(["msg_1", "msg_2", "msg_4", PublicSession.END_ID])
    expect(JSON.stringify(archive)).not.toContain(AFTER)
  })

  test("keeps a question that arrived after the summary its answer hangs on", () => {
    // Its picture was still being sent while the engine summarized, so its id is older than the summary's.
    const archive = SessionArchive.publicArchive(
      legacy([
        { id: "msg_1", created: 1, text: "First question" },
        { id: "msg_2", created: 2, text: "First answer", parent: "msg_1" },
        { id: "msg_3", created: 6, text: "Chosen question" },
        { id: "msg_4", created: 4, text: "Continue" },
        { id: "msg_5", created: 5, text: "First answer, continued", parent: "msg_4" },
        { id: "msg_6", created: 7, text: "Answer to the chosen question", parent: "msg_4" },
        { id: "msg_7", created: 8, text: AFTER },
      ]),
      { untilMessageID: "msg_6" },
    )
    expect(ids(archive)).toEqual(["msg_1", "msg_2", "msg_4", "msg_5", "msg_3", "msg_6", PublicSession.END_ID])
    expect(JSON.stringify(archive)).not.toContain(AFTER)
  })

  test("can end at an answer, and refuses a message that is not in the conversation", () => {
    const source = legacy([
      { id: "msg_1", created: 1, text: "x".repeat(200) },
      { id: "msg_2", created: 2, text: "First answer", parent: "msg_1" },
      { id: "msg_3", created: 3, text: `${AFTER}_ANSWER`, parent: "msg_1" },
    ])
    const archive = SessionArchive.publicArchive(source, { untilMessageID: "msg_2" })
    expect(ids(archive)).toEqual(["msg_1", "msg_2", PublicSession.END_ID])
    expect(archive.title).toBe(`${"x".repeat(79)}…`)
    expect(() => SessionArchive.publicArchive(source, { untilMessageID: "msg_7" })).toThrow(
      "no longer in the conversation",
    )
  })
})
