import { describe, expect, test } from "bun:test"
import type { Message, Part, PermissionRequest, Project, QuestionRequest, Session } from "@vectordevai/sdk/v2/client"
import { createStore } from "solid-js/store"
import type { State } from "./types"
import { applyDirectoryEvent, applyGlobalEvent, cleanupDroppedSessionCaches } from "./event-reducer"

const rootSession = (input: { id: string; parentID?: string; archived?: number }) =>
  ({
    id: input.id,
    parentID: input.parentID,
    time: {
      created: 1,
      updated: 1,
      archived: input.archived,
    },
  }) as Session

const userMessage = (id: string, sessionID: string) =>
  ({
    id,
    sessionID,
    role: "user",
    time: { created: 1 },
    agent: "assistant",
    model: { providerID: "openai", modelID: "gpt" },
  }) as Message

const textPart = (id: string, sessionID: string, messageID: string) =>
  ({
    id,
    sessionID,
    messageID,
    type: "text",
    text: id,
  }) as Part

const permissionRequest = (id: string, sessionID: string, title = id) =>
  ({
    id,
    sessionID,
    permission: title,
    patterns: ["*"],
    metadata: {},
    always: [],
  }) as PermissionRequest

const questionRequest = (id: string, sessionID: string, title = id) =>
  ({
    id,
    sessionID,
    questions: [
      {
        question: title,
        header: title,
        options: [{ label: title, description: title }],
      },
    ],
  }) as QuestionRequest

const baseState = (input: Partial<State> = {}) =>
  ({
    status: "complete",
    agent: [],
    command: [],
    project: "",
    projectMeta: undefined,
    icon: undefined,
    provider: {} as State["provider"],
    config: {} as State["config"],
    path: { directory: "/tmp" } as State["path"],
    session: [],
    sessionTotal: 0,
    sessionCount: 0,
    session_status: {},
    session_spend: {},
    session_diff: {},
    todo: {},
    permission: {},
    question: {},
    mcp: {},
    lsp: [],
    vcs: undefined,
    limit: 10,
    message: {},
    part: {},
    part_text_accum_delta: {},
    ...input,
  }) as State

describe("applyGlobalEvent", () => {
  test("upserts project.updated in sorted position", () => {
    const project = [{ id: "a" }, { id: "c" }] as Project[]
    let refreshCount = 0
    applyGlobalEvent({
      event: { type: "project.updated", properties: { id: "b" } },
      project,
      refresh: () => {
        refreshCount += 1
      },
      setGlobalProject(next) {
        if (typeof next === "function") next(project)
      },
    })

    expect(project.map((x) => x.id)).toEqual(["a", "b", "c"])
    expect(refreshCount).toBe(0)
  })

  test("handles global.disposed by triggering refresh", () => {
    let refreshCount = 0
    applyGlobalEvent({
      event: { type: "global.disposed" },
      project: [],
      refresh: () => {
        refreshCount += 1
      },
      setGlobalProject() {},
    })

    expect(refreshCount).toBe(1)
  })

  test("handles server.connected by triggering refresh", () => {
    let refreshCount = 0
    applyGlobalEvent({
      event: { type: "server.connected" },
      project: [],
      refresh: () => {
        refreshCount += 1
      },
      setGlobalProject() {},
    })

    expect(refreshCount).toBe(1)
  })
})

describe("applyDirectoryEvent", () => {
  test("stores the latest session.spend reading per root session, even with session content off", () => {
    const [store, setStore] = createStore(baseState())
    const spend = (spentUsd: number, state: "ok" | "warn") => ({
      type: "session.spend",
      properties: { sessionID: "ses_root", state, spentUsd, capUsd: 5, steps: 3, unpricedSteps: 0, costKind: "priced" },
    })
    applyDirectoryEvent({
      event: spend(1.2, "ok"),
      store,
      setStore,
      push() {},
      directory: "/tmp",
      loadLsp() {},
      sessionContent: false,
    })
    applyDirectoryEvent({
      event: spend(4.1, "warn"),
      store,
      setStore,
      push() {},
      directory: "/tmp",
      loadLsp() {},
      sessionContent: false,
    })

    expect(store.session_spend.ses_root).toMatchObject({ state: "warn", spentUsd: 4.1, capUsd: 5 })
  })

  test("initializes text delta accumulation from the current part text", () => {
    const part = { ...textPart("part", "session", "message"), text: "existing" }
    const [store, setStore] = createStore(baseState({ part: { message: [part] } }))

    applyDirectoryEvent({
      event: {
        type: "message.part.delta",
        properties: { messageID: "message", partID: "part", field: "text", delta: " appended" },
      },
      store,
      setStore,
      push() {},
      directory: "/tmp",
      loadLsp() {},
    })

    expect(store.part_text_accum_delta.part).toBe("existing appended")
    expect((store.part.message?.[0] as { text: string }).text).toBe("existing appended")
  })

  test("preserves a Home-specific retained session limit", () => {
    const [store, setStore] = createStore(
      baseState({
        limit: 1,
        session: [rootSession({ id: "a" }), rootSession({ id: "b" }), rootSession({ id: "c" })],
      }),
    )

    applyDirectoryEvent({
      event: { type: "session.created", properties: { info: rootSession({ id: "d" }) } },
      store,
      setStore,
      push() {},
      directory: "/tmp",
      loadLsp() {},
      retainedLimit: 3,
    })

    expect(store.session).toHaveLength(3)
  })

  test("inserts root sessions in sorted order and updates sessionTotal", () => {
    const [store, setStore] = createStore(
      baseState({
        session: [rootSession({ id: "b" })],
        sessionTotal: 1,
      }),
    )

    applyDirectoryEvent({
      event: { type: "session.created", properties: { info: rootSession({ id: "a" }) } },
      store,
      setStore,
      push() {},
      directory: "/tmp",
      loadLsp() {},
    })

    expect(store.session.map((x) => x.id)).toEqual(["a", "b"])
    expect(store.sessionTotal).toBe(2)

    applyDirectoryEvent({
      event: { type: "session.created", properties: { info: rootSession({ id: "c", parentID: "a" }) } },
      store,
      setStore,
      push() {},
      directory: "/tmp",
      loadLsp() {},
    })

    expect(store.sessionTotal).toBe(2)
  })

  test("keeps Vector's helper sessions out of the session list and the total", () => {
    const [store, setStore] = createStore(
      baseState({
        session: [{ ...rootSession({ id: "ses_old_tool" }), title: "Autocomplete" }, rootSession({ id: "ses_task" })],
        sessionTotal: 2,
      }),
    )
    const apply = (type: string, info: Session) =>
      applyDirectoryEvent({
        event: { type, properties: { info } },
        store,
        setStore,
        push() {},
        directory: "/tmp",
        loadLsp() {},
      })
    const helper = { ...rootSession({ id: "ses_review" }), internal: "vectorscope.review" } as Session
    const standalone = { ...rootSession({ id: "ses_verify" }), internal: "vectorscope.verify" } as Session

    apply("session.created", { ...helper, parentID: "ses_task" })
    apply("session.created", standalone)
    apply("session.updated", standalone)
    expect(store.session.map((x) => x.id)).toEqual(["ses_old_tool", "ses_task"])
    expect(store.sessionTotal).toBe(2)

    // A helper already listed from before it was marked leaves the list when its marked record arrives.
    apply("session.updated", { ...rootSession({ id: "ses_old_tool" }), internal: "codespace.autocomplete" } as Session)
    expect(store.session.map((x) => x.id)).toEqual(["ses_task"])

    apply("session.deleted", standalone)
    expect(store.sessionTotal).toBe(2)
  })

  test("cleans session caches when archived", () => {
    const message = userMessage("msg_1", "ses_1")
    const [store, setStore] = createStore(
      baseState({
        session: [rootSession({ id: "ses_1" }), rootSession({ id: "ses_2" })],
        sessionTotal: 2,
        message: { ses_1: [message] },
        part: { [message.id]: [textPart("prt_1", "ses_1", message.id)] },
        session_diff: { ses_1: [] },
        todo: { ses_1: [] },
        permission: { ses_1: [] },
        question: { ses_1: [] },
        session_status: { ses_1: { type: "busy" } },
      }),
    )

    applyDirectoryEvent({
      event: { type: "session.updated", properties: { info: rootSession({ id: "ses_1", archived: 10 }) } },
      store,
      setStore,
      push() {},
      directory: "/tmp",
      loadLsp() {},
    })

    expect(store.session.map((x) => x.id)).toEqual(["ses_2"])
    expect(store.sessionTotal).toBe(1)
    expect(store.message.ses_1).toBeUndefined()
    expect(store.part[message.id]).toBeUndefined()
    expect(store.session_diff.ses_1).toBeUndefined()
    expect(store.todo.ses_1).toBeUndefined()
    expect(store.permission.ses_1).toBeUndefined()
    expect(store.question.ses_1).toBeUndefined()
    expect(store.session_status.ses_1).toBeUndefined()
  })

  test("counts a session out once when it left the list before the event that archived it", () => {
    // The Archive action takes the newest session, the last of the list, off it as soon as the engine answers.
    const [store, setStore] = createStore(baseState({ session: [rootSession({ id: "ses_1" })], sessionTotal: 2 }))
    applyDirectoryEvent({
      event: { type: "session.updated", properties: { info: rootSession({ id: "ses_2", archived: 10 }) } },
      store,
      setStore,
      push() {},
      directory: "/tmp",
      loadLsp() {},
    })
    expect(store.session.map((x) => x.id)).toEqual(["ses_1"])
    expect(store.sessionTotal).toBe(1)
  })

  test("a new session does not push out an old helper that has an open question", () => {
    const helper = rootSession({ id: "ses_helper", parentID: "ses_archived" })
    const [store, setStore] = createStore(baseState({ session: [helper] }))
    applyDirectoryEvent({
      event: { type: "session.created", properties: { info: rootSession({ id: "ses_new" }) } },
      store,
      setStore,
      push() {},
      directory: "/tmp",
      loadLsp() {},
      question: { ses_helper: [{ id: "question", sessionID: "ses_helper", questions: [] }] },
    })
    expect(store.session.map((item) => item.id)).toEqual(["ses_helper", "ses_new"])
  })

  test("sessionCount counts a session out once however often it updates, and back in once", () => {
    // The list shares its objects with the session store, which has applied each event already.
    const [store, setStore] = createStore(
      baseState({ session: [rootSession({ id: "ses_1", archived: 10 })], sessionTotal: 3, sessionCount: 3 }),
    )
    const apply = (type: string, info: Session, wasArchived: boolean, unarchived?: true) => {
      applyDirectoryEvent({
        event: { type, properties: { info, unarchived } },
        store,
        setStore,
        push() {},
        directory: "/tmp",
        loadLsp() {},
        wasArchived,
      })
      return store.sessionCount
    }
    const archived = rootSession({ id: "ses_1", archived: 10 })
    expect(apply("session.updated", archived, false)).toBe(2)
    expect(apply("session.updated", archived, true)).toBe(2)
    expect(apply("session.updated", rootSession({ id: "ses_old", archived: 5 }), true)).toBe(2)
    expect(apply("session.updated", rootSession({ id: "ses_1" }), true)).toBe(3)
    expect(apply("session.updated", rootSession({ id: "ses_1" }), false)).toBe(3)
    // The unarchive command's answer came before the event.
    expect(apply("session.updated", archived, false)).toBe(2)
    expect(apply("session.updated", rootSession({ id: "ses_1" }), false, true)).toBe(3)
    // A helper is no root session.
    expect(apply("session.updated", rootSession({ id: "ses_h", parentID: "ses_1", archived: 10 }), false)).toBe(3)
    expect(apply("session.created", rootSession({ id: "ses_2" }), false)).toBe(4)
    expect(apply("session.deleted", rootSession({ id: "ses_old", archived: 5 }), true)).toBe(4)
    expect(apply("session.deleted", rootSession({ id: "ses_2" }), false)).toBe(3)
  })

  test("sessionCount follows the ids once every root session was read, whatever the window still knows of them", () => {
    const active = new Set(["ses_1", "ses_2"])
    const [store, setStore] = createStore(baseState({ sessionTotal: 2, sessionCount: 2 }))
    // `wasArchived` as a window guesses it that let the session go; the ids know better.
    const apply = (type: string, info: Session, wasArchived: boolean, unarchived?: true) => {
      applyDirectoryEvent({
        event: { type, properties: { info, unarchived } },
        store,
        setStore,
        push() {},
        directory: "/tmp",
        loadLsp() {},
        wasArchived,
        active,
      })
      return store.sessionCount
    }
    const archived = rootSession({ id: "ses_1", archived: 10 })
    expect(apply("session.updated", archived, true)).toBe(1)
    expect(apply("session.updated", archived, false)).toBe(1)
    expect(apply("session.deleted", archived, false)).toBe(1)
    expect(apply("session.created", rootSession({ id: "ses_3" }), false)).toBe(2)
    expect(apply("session.updated", rootSession({ id: "ses_3", archived: 10 }), true)).toBe(1)
    expect(apply("session.updated", rootSession({ id: "ses_3" }), false, true)).toBe(2)
    // The read had these two already when their events came.
    expect(apply("session.created", rootSession({ id: "ses_2" }), false)).toBe(2)
    expect(apply("session.updated", rootSession({ id: "ses_2" }), false, true)).toBe(2)
    expect(apply("session.updated", rootSession({ id: "ses_h", parentID: "ses_2" }), false)).toBe(2)
    expect(apply("session.deleted", rootSession({ id: "ses_2" }), false)).toBe(1)
    expect([...active]).toEqual(["ses_3"])
  })

  test("counts an unarchived root session back into sessionTotal, so more sessions can still load", () => {
    // Ten of eleven root sessions are listed, so the sidebar can load one more (sessionTotal > listed).
    const listed = Array.from({ length: 10 }, (_, index) =>
      rootSession({ id: `ses_${String(index).padStart(2, "0")}` }),
    )
    const [store, setStore] = createStore(baseState({ session: listed, sessionTotal: 11 }))
    const apply = (properties: { info: Session; unarchived?: true }) =>
      applyDirectoryEvent({
        event: { type: "session.updated", properties },
        store,
        setStore,
        push() {},
        directory: "/tmp",
        loadLsp() {},
      })

    apply({ info: rootSession({ id: "ses_04", archived: 10 }) })
    expect(store.session).toHaveLength(9)
    expect(store.sessionTotal).toBe(10)

    // The unarchive event finds the session gone from the list.
    apply({ info: rootSession({ id: "ses_04" }), unarchived: true })
    expect(store.session.map((x) => x.id)).toContain("ses_04")
    expect(store.session).toHaveLength(10)
    expect(store.sessionTotal).toBe(11)

    // The unarchive command's response put the session back in the list before the event came.
    apply({ info: rootSession({ id: "ses_04", archived: 20 }) })
    expect(store.sessionTotal).toBe(10)
    setStore("session", (sessions) =>
      [...sessions, rootSession({ id: "ses_04" })].sort((a, b) => a.id.localeCompare(b.id)),
    )
    apply({ info: rootSession({ id: "ses_04" }), unarchived: true })
    expect(store.session).toHaveLength(10)
    expect(store.sessionTotal).toBe(11)

    // An update that does not unarchive, for a session outside the list, and an unarchived child leave the total alone.
    apply({ info: rootSession({ id: "ses_99" }) })
    apply({ info: rootSession({ id: "ses_child", parentID: "ses_00" }), unarchived: true })
    expect(store.sessionTotal).toBe(11)
  })

  test("cleans session caches when deleted and decrements only root totals", () => {
    const cases = [
      { info: rootSession({ id: "ses_1" }), expectedTotal: 1 },
      { info: rootSession({ id: "ses_2", parentID: "ses_1" }), expectedTotal: 2 },
    ]

    for (const item of cases) {
      const message = userMessage("msg_1", item.info.id)
      const [store, setStore] = createStore(
        baseState({
          session: [
            rootSession({ id: "ses_1" }),
            rootSession({ id: "ses_2", parentID: "ses_1" }),
            rootSession({ id: "ses_3" }),
          ],
          sessionTotal: 2,
          message: { [item.info.id]: [message] },
          part: { [message.id]: [textPart("prt_1", item.info.id, message.id)] },
          session_diff: { [item.info.id]: [] },
          todo: { [item.info.id]: [] },
          permission: { [item.info.id]: [] },
          question: { [item.info.id]: [] },
          session_status: { [item.info.id]: { type: "busy" } },
        }),
      )

      applyDirectoryEvent({
        event: { type: "session.deleted", properties: { info: item.info } },
        store,
        setStore,
        push() {},
        directory: "/tmp",
        loadLsp() {},
      })

      expect(store.session.find((x) => x.id === item.info.id)).toBeUndefined()
      expect(store.sessionTotal).toBe(item.expectedTotal)
      expect(store.message[item.info.id]).toBeUndefined()
      expect(store.part[message.id]).toBeUndefined()
      expect(store.session_diff[item.info.id]).toBeUndefined()
      expect(store.todo[item.info.id]).toBeUndefined()
      expect(store.permission[item.info.id]).toBeUndefined()
      expect(store.question[item.info.id]).toBeUndefined()
      expect(store.session_status[item.info.id]).toBeUndefined()
    }
  })

  test("cleans caches for trimmed sessions on session.created", () => {
    const dropped = rootSession({ id: "ses_b" })
    const kept = rootSession({ id: "ses_a" })
    const message = userMessage("msg_1", dropped.id)
    const todos: string[] = []
    const [store, setStore] = createStore(
      baseState({
        limit: 1,
        session: [dropped],
        message: { [dropped.id]: [message] },
        part: { [message.id]: [textPart("prt_1", dropped.id, message.id)] },
        session_diff: { [dropped.id]: [] },
        todo: { [dropped.id]: [] },
        permission: { [dropped.id]: [] },
        question: { [dropped.id]: [] },
        session_status: { [dropped.id]: { type: "busy" } },
      }),
    )

    applyDirectoryEvent({
      event: { type: "session.created", properties: { info: kept } },
      store,
      setStore,
      push() {},
      directory: "/tmp",
      loadLsp() {},
      setSessionTodo(sessionID, value) {
        if (value !== undefined) return
        todos.push(sessionID)
      },
    })

    expect(store.session.map((x) => x.id)).toEqual([kept.id])
    expect(store.message[dropped.id]).toBeUndefined()
    expect(store.part[message.id]).toBeUndefined()
    expect(store.session_diff[dropped.id]).toBeUndefined()
    expect(store.todo[dropped.id]).toBeUndefined()
    expect(store.permission[dropped.id]).toBeUndefined()
    expect(store.question[dropped.id]).toBeUndefined()
    expect(store.session_status[dropped.id]).toBeUndefined()
    expect(todos).toEqual([dropped.id])
  })

  test("cleanupDroppedSessionCaches clears part-only orphan state", () => {
    const [store, setStore] = createStore(
      baseState({
        session: [rootSession({ id: "ses_keep" })],
        part: { msg_1: [textPart("prt_1", "ses_drop", "msg_1")] },
      }),
    )

    cleanupDroppedSessionCaches(store, setStore, store.session)

    expect(store.part.msg_1).toBeUndefined()
  })

  test("upserts and removes messages while clearing orphaned parts", () => {
    const sessionID = "ses_1"
    const [store, setStore] = createStore(
      baseState({
        message: { [sessionID]: [userMessage("msg_1", sessionID), userMessage("msg_3", sessionID)] },
        part: { msg_2: [textPart("prt_1", sessionID, "msg_2")] },
      }),
    )

    applyDirectoryEvent({
      event: { type: "message.updated", properties: { info: userMessage("msg_2", sessionID) } },
      store,
      setStore,
      push() {},
      directory: "/tmp",
      loadLsp() {},
    })

    expect(store.message[sessionID]?.map((x) => x.id)).toEqual(["msg_1", "msg_2", "msg_3"])

    applyDirectoryEvent({
      event: {
        type: "message.updated",
        properties: {
          info: {
            ...userMessage("msg_2", sessionID),
            role: "assistant",
          } as Message,
        },
      },
      store,
      setStore,
      push() {},
      directory: "/tmp",
      loadLsp() {},
    })

    expect(store.message[sessionID]?.find((x) => x.id === "msg_2")?.role).toBe("assistant")

    applyDirectoryEvent({
      event: { type: "message.removed", properties: { sessionID, messageID: "msg_2" } },
      store,
      setStore,
      push() {},
      directory: "/tmp",
      loadLsp() {},
    })

    expect(store.message[sessionID]?.map((x) => x.id)).toEqual(["msg_1", "msg_3"])
    expect(store.part.msg_2).toBeUndefined()
  })

  test("upserts and prunes message parts", () => {
    const sessionID = "ses_1"
    const messageID = "msg_1"
    const [store, setStore] = createStore(
      baseState({
        part: { [messageID]: [textPart("prt_1", sessionID, messageID), textPart("prt_3", sessionID, messageID)] },
      }),
    )

    applyDirectoryEvent({
      event: { type: "message.part.updated", properties: { part: textPart("prt_2", sessionID, messageID) } },
      store,
      setStore,
      push() {},
      directory: "/tmp",
      loadLsp() {},
    })
    expect(store.part[messageID]?.map((x) => x.id)).toEqual(["prt_1", "prt_2", "prt_3"])

    applyDirectoryEvent({
      event: {
        type: "message.part.updated",
        properties: {
          part: {
            ...textPart("prt_2", sessionID, messageID),
            text: "changed",
          } as Part,
        },
      },
      store,
      setStore,
      push() {},
      directory: "/tmp",
      loadLsp() {},
    })
    const updated = store.part[messageID]?.find((x) => x.id === "prt_2")
    expect(updated?.type).toBe("text")
    if (updated?.type === "text") expect(updated.text).toBe("changed")

    applyDirectoryEvent({
      event: { type: "message.part.removed", properties: { messageID, partID: "prt_1" } },
      store,
      setStore,
      push() {},
      directory: "/tmp",
      loadLsp() {},
    })
    applyDirectoryEvent({
      event: { type: "message.part.removed", properties: { messageID, partID: "prt_2" } },
      store,
      setStore,
      push() {},
      directory: "/tmp",
      loadLsp() {},
    })
    applyDirectoryEvent({
      event: { type: "message.part.removed", properties: { messageID, partID: "prt_3" } },
      store,
      setStore,
      push() {},
      directory: "/tmp",
      loadLsp() {},
    })

    expect(store.part[messageID]).toBeUndefined()
  })

  test("tracks permission and question request lifecycles", () => {
    const sessionID = "ses_1"
    const [store, setStore] = createStore(
      baseState({
        permission: { [sessionID]: [permissionRequest("perm_1", sessionID), permissionRequest("perm_3", sessionID)] },
        question: { [sessionID]: [questionRequest("q_1", sessionID), questionRequest("q_3", sessionID)] },
      }),
    )

    applyDirectoryEvent({
      event: { type: "permission.asked", properties: permissionRequest("perm_2", sessionID) },
      store,
      setStore,
      push() {},
      directory: "/tmp",
      loadLsp() {},
    })
    expect(store.permission[sessionID]?.map((x) => x.id)).toEqual(["perm_1", "perm_2", "perm_3"])

    applyDirectoryEvent({
      event: { type: "permission.asked", properties: permissionRequest("perm_2", sessionID, "updated") },
      store,
      setStore,
      push() {},
      directory: "/tmp",
      loadLsp() {},
    })
    expect(store.permission[sessionID]?.find((x) => x.id === "perm_2")?.permission).toBe("updated")

    applyDirectoryEvent({
      event: { type: "permission.replied", properties: { sessionID, requestID: "perm_2" } },
      store,
      setStore,
      push() {},
      directory: "/tmp",
      loadLsp() {},
    })
    expect(store.permission[sessionID]?.map((x) => x.id)).toEqual(["perm_1", "perm_3"])

    applyDirectoryEvent({
      event: { type: "question.asked", properties: questionRequest("q_2", sessionID) },
      store,
      setStore,
      push() {},
      directory: "/tmp",
      loadLsp() {},
    })
    expect(store.question[sessionID]?.map((x) => x.id)).toEqual(["q_1", "q_2", "q_3"])

    applyDirectoryEvent({
      event: { type: "question.asked", properties: questionRequest("q_2", sessionID, "updated") },
      store,
      setStore,
      push() {},
      directory: "/tmp",
      loadLsp() {},
    })
    expect(store.question[sessionID]?.find((x) => x.id === "q_2")?.questions[0]?.header).toBe("updated")

    applyDirectoryEvent({
      event: { type: "question.rejected", properties: { sessionID, requestID: "q_2" } },
      store,
      setStore,
      push() {},
      directory: "/tmp",
      loadLsp() {},
    })
    expect(store.question[sessionID]?.map((x) => x.id)).toEqual(["q_1", "q_3"])
  })

  test("updates vcs branch in store and cache", () => {
    const [store, setStore] = createStore(baseState({ vcs: { branch: "main", default_branch: "main" } }))
    const [cacheStore, setCacheStore] = createStore({
      value: { branch: "main", default_branch: "main" } as State["vcs"],
    })

    applyDirectoryEvent({
      event: { type: "vcs.branch.updated", properties: { branch: "feature/test" } },
      store,
      setStore,
      push() {},
      directory: "/tmp",
      loadLsp() {},
      vcsCache: {
        store: cacheStore,
        setStore: setCacheStore,
        ready: () => true,
      },
    })

    expect(store.vcs).toEqual({ branch: "feature/test", default_branch: "main" })
    expect(cacheStore.value).toEqual({ branch: "feature/test", default_branch: "main" })
  })

  test("routes disposal and lsp events to side-effect handlers", () => {
    const [store, setStore] = createStore(baseState())
    const pushes: string[] = []
    let lspLoads = 0

    applyDirectoryEvent({
      event: { type: "server.instance.disposed" },
      store,
      setStore,
      push(directory) {
        pushes.push(directory)
      },
      directory: "/tmp",
      loadLsp() {
        lspLoads += 1
      },
    })

    applyDirectoryEvent({
      event: { type: "lsp.updated" },
      store,
      setStore,
      push(directory) {
        pushes.push(directory)
      },
      directory: "/tmp",
      loadLsp() {
        lspLoads += 1
      },
    })

    expect(pushes).toEqual(["/tmp"])
    expect(lspLoads).toBe(1)
  })
})

// The engine publishes mcp.tools.changed when a server is added, connected, disabled or removed, its connection closes,
// it stops answering, or its tools change. The status the app shows has to be read again then, or a crashed server
// keeps showing Connected and its switch disconnects it instead of connecting it, and so has the command list, or a
// server added in the app never offers its prompts as slash commands.
test("an MCP tools change reloads the directory's MCP status and its commands", () => {
  const [store, setStore] = createStore(baseState())
  const pushes: string[] = []
  const loads: string[] = []
  applyDirectoryEvent({
    event: { type: "mcp.tools.changed", properties: { server: "github" } },
    store,
    setStore,
    push: (directory) => pushes.push(directory),
    directory: "/tmp",
    loadLsp: () => loads.push("lsp"),
    loadMcp: () => loads.push("mcp"),
    loadCommands: () => loads.push("commands"),
  })
  expect(loads).toEqual(["mcp", "commands"])
  expect(pushes).toEqual([])
})

test("ancillary usage neither re-bootstraps the directory nor inserts a transcript message", () => {
  const [store, setStore] = createStore(baseState())
  const refreshed: string[] = []
  applyDirectoryEvent({
    event: { type: "session.next.ancillary.usage", properties: { sessionID: "ses_1" } },
    store,
    setStore,
    push: (directory) => {
      refreshed.push(directory)
    },
    directory: "/repo",
    loadLsp: () => {},
  })
  expect(refreshed).toEqual([])
  expect(store.message).toEqual({})
})
