import { describe, expect, test } from "bun:test"
import type { Message, Part } from "@vectordevai/sdk/v2/client"
import { BUDGET_STOP_CONTINUE_PROMPT } from "@/components/budget-stop-copy"
import { WRAP_UP } from "@/features/research/research-model"
import { browser } from "@/signature/i18n/browser"
import {
  COMPOSER_MODES,
  EFFORT_ORDER,
  chosenSpeed,
  composerModeOf,
  composerModeTarget,
  createComposerMode,
  createEffort,
  createSpeed,
  saidAt,
  sendsHere,
  type SpeedPick,
  draftBlank,
  effortFill,
  effortIndex,
  effortProgress,
  effortSegments,
  effortValueAt,
  effortVariants,
  sendAction,
} from "./chip-state"

describe("access mode", () => {
  test("plan mode wins over full access", () => {
    expect(composerModeOf(false, false)).toBe("manual")
    expect(composerModeOf(false, true)).toBe("full")
    expect(composerModeOf(true, false)).toBe("plan")
    expect(composerModeOf(true, true)).toBe("plan")
  })

  test("every mode maps back to itself", () => {
    for (const mode of COMPOSER_MODES) {
      const target = composerModeTarget(mode.id)
      expect(composerModeOf(target.plan, target.accepting)).toBe(mode.id)
    }
  })

  // The two real switches, as the composer hands them over.
  const switches = (start: { plan: boolean; accepting: boolean }) => {
    const state = { ...start, calls: [] as string[] }
    const mode = createComposerMode({
      plan: () => state.plan,
      setPlan: (enabled) => {
        state.plan = enabled
        state.calls.push(`plan ${enabled}`)
      },
      accepting: () => state.accepting,
      toggleAccepting: () => {
        state.accepting = !state.accepting
        state.calls.push("toggle")
      },
    })
    return { state, mode }
  }

  test("Plan leaves full access before it turns plan mode on", () => {
    const { state, mode } = switches({ plan: false, accepting: true })
    mode.set("plan")
    expect(state.calls).toEqual(["toggle", "plan true"])
    expect(state).toMatchObject({ plan: true, accepting: false })
  })

  test("Full access leaves plan mode before it turns auto-accept on", () => {
    const { state, mode } = switches({ plan: true, accepting: false })
    mode.set("full")
    expect(state.calls).toEqual(["plan false", "toggle"])
    expect(state).toMatchObject({ plan: false, accepting: true })
  })

  test("Manual promises a question only where the engine asks one", () => {
    const { mode } = switches({ plan: false, accepting: false })
    expect(mode.options()).toEqual([...COMPOSER_MODES])
    const chip = (asks: "rules" | "nothing", plan = false) =>
      createComposerMode({
        plan: () => plan,
        setPlan: () => undefined,
        accepting: () => false,
        toggleAccepting: () => undefined,
        asks: () => asks,
      })
    const manual = (asks: "rules" | "nothing") => chip(asks).options()[0]!
    for (const asks of ["rules", "nothing"] as const) {
      expect(manual(asks).label).toBe("Manual")
      expect(manual(asks).description).not.toBe(COMPOSER_MODES[0]!.description)
      expect(chip(asks).options().slice(1)).toEqual(COMPOSER_MODES.slice(1))
    }
    // An engine that knows no modes still asks where the rules say so.
    expect([chip("rules").value(), manual("rules").disabled]).toEqual(["manual", false])
    // The person's own settings allow everything: that is Full access, whatever is chosen.
    expect([chip("nothing").value(), manual("nothing").disabled]).toEqual(["full", true])
    expect(chip("nothing", true).value()).toBe("plan")
  })

  test("a choice still on its way can be taken back, though the box shows the mode the engine has", () => {
    const set: boolean[] = []
    const mode = createComposerMode({
      plan: () => false,
      setPlan: () => undefined,
      accepting: () => true,
      wanted: () => false,
      toggleAccepting: (enabled) => void set.push(enabled),
    })
    expect(mode.value()).toBe("full")
    mode.set("full")
    expect(set).toEqual([true])
  })

  test("a pick of the mode on screen is passed on as well: nobody may have told the engine", () => {
    for (const picked of ["manual", "full"] as const) {
      const set: boolean[] = []
      const mode = createComposerMode({
        plan: () => false,
        setPlan: () => undefined,
        accepting: () => picked === "full",
        toggleAccepting: (enabled) => void set.push(enabled),
      })
      expect(mode.value()).toBe(picked)
      mode.set(picked)
      expect(set).toEqual([picked === "full"])
    }
  })

  test("the box keeps its mode and says what it waits for, except where the engine has no say", () => {
    const mode = (
      pending: "manual" | "full" | "reading" | undefined,
      plan = false,
      asks: "mode" | "nothing" = "mode",
    ) =>
      createComposerMode({
        plan: () => plan,
        setPlan: () => undefined,
        accepting: () => pending === "manual",
        toggleAccepting: () => undefined,
        asks: () => asks,
        pending: () => pending,
      })
    expect([mode("manual").value(), mode("manual").busy()]).toEqual(["full", "Switching to Manual…"])
    expect([mode("full").value(), mode("full").busy()]).toEqual(["manual", "Switching to Full access…"])
    expect(mode("reading").busy()).toBe("Checking the mode…")
    expect(mode(undefined).busy()).toBeUndefined()
    expect(mode("manual", true).busy()).toBeUndefined()
    expect(mode("manual", false, "nothing").busy()).toBeUndefined()
  })
})

describe("effort", () => {
  const list = ["low", "medium", "high", "max"]

  test("the slider keeps today's order, with the default first", () => {
    const variants = effortVariants(list)
    expect(variants).toEqual(["default", "low", "medium", "high", "max"])
    expect(effortIndex(variants, undefined)).toBe(0)
    expect(effortIndex(variants, "high")).toBe(3)
    expect(effortIndex(variants, "gone")).toBe(0)
    expect(effortProgress(variants, 2)).toBe(50)
    expect(effortFill(variants, 0)).toBe(20)
    expect(effortFill(variants, 4)).toBe(100)
    expect(effortValueAt(variants, 0)).toBeUndefined()
    expect(effortValueAt(variants, 2)).toBe("medium")
    expect(effortValueAt(variants, 99)).toBe("max")
  })

  test("the segments run in board order, mapped by label", () => {
    const segments = effortSegments(list, "medium")
    expect(segments.map((segment) => segment.label)).toEqual([...EFFORT_ORDER])
    expect(segments.map((segment) => segment.value)).toEqual(["low", undefined, "medium", "high", "max"])
    // What `select` takes is the place in the slider's list, so a segment and the slider write the same variant.
    expect(segments.map((segment) => segment.index)).toEqual([1, 0, 2, 3, 4])
    expect(segments.map((segment) => segment.checked)).toEqual([false, false, true, false, false])
    expect(segments.map((segment) => segment.lit)).toEqual([true, true, true, false, false])
  })

  test("the default level is the second segment, and Max lights them all", () => {
    expect(effortSegments(list, undefined).map((segment) => segment.lit)).toEqual([true, true, false, false, false])
    expect(effortSegments(list, "max").every((segment) => segment.lit)).toBe(true)
  })

  test("variants that share a label make one segment, and levels the model lacks are left out", () => {
    expect(effortSegments(["minimal", "low", "xhigh"], "xhigh").map((segment) => segment.label)).toEqual([
      "Light",
      "Default",
      "Max",
    ])
  })

  test("a segment click writes the variant its label stands for", () => {
    const state = { current: "medium" as string | undefined }
    const effort = createEffort({
      list: () => list,
      current: () => state.current,
      set: (value) => {
        state.current = value
      },
    })
    const segments = effortSegments(list, state.current)
    effort.select(segments.find((segment) => segment.label === "Max")!.index)
    expect(state.current).toBe("max")
    effort.select(segments.find((segment) => segment.label === "Default")!.index)
    expect(state.current).toBeUndefined()
    effort.select(segments.find((segment) => segment.label === "Light")!.index)
    expect(state.current).toBe("low")
  })
})

describe("speed", () => {
  const research = [{ role: "user", agent: "research" }] as unknown as Message[]

  test("a pick wins, then the session's sticky research, then what the repository remembers", () => {
    const base = { sessionID: undefined, messages: [], remembered: undefined, hosted: false }
    expect(chosenSpeed({ ...base, picked: undefined })).toBe("normal")
    expect(chosenSpeed({ ...base, picked: "quick" })).toBe("quick")
    expect(chosenSpeed({ ...base, picked: undefined, remembered: "research" })).toBe("research")
    expect(chosenSpeed({ ...base, picked: undefined, sessionID: "ses_1", messages: research })).toBe("research")
    // A session never reads the repository's remembered mode.
    expect(chosenSpeed({ ...base, picked: undefined, sessionID: "ses_1", remembered: "research" })).toBe("normal")
  })

  test("Fast is sent as Normal on a model someone hosts", () => {
    const base = { sessionID: undefined, messages: [], remembered: undefined }
    expect(chosenSpeed({ ...base, picked: "fast", hosted: true })).toBe("normal")
    expect(chosenSpeed({ ...base, picked: "fast", hosted: false })).toBe("fast")
  })

  test("the pick for a new session holds in the session its first message makes, until another pick", () => {
    const open = (sessionID?: string) =>
      createSpeed({
        sessionID: () => sessionID,
        directory: () => "/repo",
        hosted: () => false,
        research: () => true,
        messages: () => [],
        shell: () => false,
        storage: () => undefined,
      })
    const draft = open()
    draft.set("quick")
    draft.begin("ses_first")
    // The session's page has a composer of its own.
    expect(open("ses_first").value()).toBe("quick")
    expect(open("ses_other").value()).toBe("normal")
    expect(open().value()).toBe("normal")
    open("ses_first").set("normal")
    expect(open("ses_first").value()).toBe("normal")
  })

  test("the speed of a session is known before its messages are read when it was started or changed here", () => {
    const open = (sessionID?: string) =>
      createSpeed({
        sessionID: () => sessionID,
        directory: () => "/repo-known",
        hosted: () => false,
        research: () => true,
        messages: () => [],
        shell: () => false,
        storage: () => undefined,
      })
    open().begin("ses_made")
    expect(open("ses_made").known()).toBe(true)
    const other = open("ses_not_made")
    expect(other.known()).toBe(false)
    other.set("quick")
    expect(other.known()).toBe(true)
  })

  // A phone or another window can go on in the same conversation while this one shows another page.
  describe("a speed kept for a conversation whose page is built again", () => {
    // `at`: when the engine wrote it, else the number in its ID.
    type Said = { id: string; agent: string; size?: string; parts?: unknown[]; at?: number }
    const conversation = (said: Said[], read = () => true, on = true) => {
      const kept: { pick?: SpeedPick } = {}
      const open = (sessionID?: string) =>
        createSpeed({
          sessionID: () => sessionID,
          directory: () => "/repo-kept",
          hosted: () => false,
          research: () => true,
          messages: () =>
            read()
              ? (said.map((item) => ({
                  role: "user",
                  time: { created: item.at ?? Number(item.id.slice(4)) },
                  ...item,
                })) as unknown as Message[])
              : undefined,
          shell: () => false,
          storage: () => undefined,
          left: {
            on: () => on,
            get: () => (on ? kept.pick : undefined),
            set: (pick) => (kept.pick = pick),
            parts: (id) => {
              const item = said.find((message) => message.id === id)
              return (item && "parts" in item ? item.parts : [{ type: "text", text: "Go on" }]) as Part[] | undefined
            },
          },
        })
      return { open: () => open("ses_kept"), draft: () => open() }
    }

    test("stays while nothing newer was sent there, and when it was sent from here", () => {
      const said: Said[] = [{ id: "msg_1", agent: "build" }]
      const chat = conversation(said)
      chat.open().set("research")
      expect(chat.open().value()).toBe("research")
      expect(chat.open().known()).toBe(true)
      said.push({ id: "msg_2", agent: "research" })
      expect(chat.open().value()).toBe("research")
      chat.open().set("fast")
      expect(chat.open().value()).toBe("fast")
      said.push({ id: "msg_3", agent: "build" })
      expect(chat.open().value()).toBe("fast")
      // A greeting that the quick lane answered says nothing about the speed.
      chat.open().set("research")
      said.push({ id: "msg_4", agent: "quick" })
      expect(chat.open().value()).toBe("research")
    })

    test("gives way to a newer message from elsewhere, into Deep research and out of it", () => {
      const said: Said[] = [{ id: "msg_1", agent: "build" }]
      const chat = conversation(said)
      const here = chat.open()
      here.set("research")
      said.push({ id: "msg_2", agent: "research" }, { id: "msg_3", agent: "build" })
      expect(chat.open().value()).toBe("normal")
      expect(chat.open().known()).toBe(false)
      chat.open().set("normal")
      said.push({ id: "msg_4", agent: "research" })
      expect(chat.open().value()).toBe("research")
    })

    // The note of a finished background helper, the judge's repair, a summary and its word to continue, a command line.
    const engine = [
      ["a note of its own", [{ type: "text", synthetic: true, text: "Automated message from Vector" }]],
      ["a summary", [{ type: "compaction", auto: true }]],
      ["a message whose parts are still on their way", undefined],
    ] as const
    for (const [name, parts] of engine)
      test(`holds when the engine writes ${name} into the run`, () => {
        const said: Said[] = [{ id: "msg_1", agent: "research" }]
        const chat = conversation(said)
        chat.open().set("normal")
        said.push({ id: "msg_2", agent: "research", parts: parts && [...parts] })
        expect(chat.open().value()).toBe("normal")
        said.splice(0, 2, { id: "msg_1", agent: "build" })
        chat.open().set("research")
        said.push({ id: "msg_2", agent: "build", parts: parts && [...parts] })
        expect(chat.open().value()).toBe("research")
      })

    // The words that a button of the app sends: "Wrap up", "Continue" after a budget stop, "Give back" in the browser.
    for (const text of [WRAP_UP, BUDGET_STOP_CONTINUE_PROMPT, browser["vxs.browser.giveBack.message"]])
      test(`holds when a button goes on with the run: ${text}`, () => {
        const said: Said[] = [{ id: "msg_1", agent: "research" }]
        const chat = conversation(said)
        chat.open().set("normal")
        said.push({ id: "msg_2", agent: "research", parts: [{ type: "text", text }] })
        expect(chat.open().value()).toBe("normal")
        // The same words with a picture, or others, are the person's own.
        said.push({ id: "msg_3", agent: "research", parts: [{ type: "text", text }, { type: "file" }] })
        expect(chat.open().value()).toBe("research")
      })

    test("holds when the message before it is told late or taken back, and when it came before the messages", () => {
      const late: Said = { id: "msg_2", agent: "research", parts: undefined }
      const said: Said[] = [{ id: "msg_1", agent: "research" }, late]
      const chat = conversation(said)
      chat.open().set("normal")
      late.parts = [{ type: "text", text: "Go on" }]
      expect(chat.open().value()).toBe("normal")
      said.pop()
      expect(chat.open().value()).toBe("normal")
      const state = { read: false }
      const early = conversation(said, () => state.read)
      early.open().set("normal")
      state.read = true
      expect(early.open().value()).toBe("normal")
    })

    test("holds when a message queued here before it leaves with the speed it was queued in", () => {
      const said: Said[] = [{ id: "msg_1", agent: "build" }]
      const chat = conversation(said)
      chat.open().set("normal")
      sendsHere("msg_20")
      said.push({ id: "msg_20", agent: "research" })
      expect(chat.open().value()).toBe("normal")
      // One from elsewhere after it is still the newest word.
      said.push({ id: "msg_21", agent: "research" })
      expect(chat.open().value()).toBe("research")
    })

    // A conversation opened afresh holds its last two messages; the older ones come when the person scrolls up.
    test("holds when older messages are read after it, also once those it was picked beside are undone", () => {
      const said: Said[] = [
        { id: "msg_9", agent: "research", parts: [{ type: "text", synthetic: true, text: "Note" }] },
      ]
      const chat = conversation(said)
      chat.open().set("normal")
      said.unshift({ id: "msg_7", agent: "research" })
      expect(chat.open().value()).toBe("normal")
      said.pop()
      expect(chat.open().value()).toBe("normal")
      // The list is sorted by ID, and in a conversation from before 2026-08-14 an older message can sort last.
      said.push({ id: "msg_99", agent: "research", at: 5 })
      expect(chat.open().value()).toBe("normal")
      said.push({ id: "msg_100", agent: "research" })
      expect(chat.open().value()).toBe("research")
    })

    test("the clock of this window does not decide what is newer", () => {
      sendsHere("msg_31")
      const said: Said[] = [
        { id: "msg_30", agent: "research" },
        { id: "msg_31", agent: "research", at: 5_000 },
      ]
      const chat = conversation(said)
      chat.open().set("normal")
      said.push({ id: "msg_32", agent: "research" })
      expect(chat.open().value()).toBe("research")
    })

    test("a message queued in another window counts from when it was queued, not from when it leaves", () => {
      const said: Said[] = [{ id: "msg_1", agent: "build" }]
      const chat = conversation(said)
      chat.open().set("normal")
      saidAt.set("msg_40", Date.now() - 60_000)
      said.push({ id: "msg_40", agent: "research" })
      expect(chat.open().value()).toBe("normal")
      saidAt.set("msg_41", Date.now() + 60_000)
      said.push({ id: "msg_41", agent: "research" })
      expect(chat.open().value()).toBe("research")
      // Sent by this window all the same: whose words they are was noted before.
      sendsHere("msg_41")
      expect(chat.open().value()).toBe("research")
    })

    test("the speed a conversation was started with gives way in the same manner", () => {
      const said: Said[] = []
      const chat = conversation(said)
      chat.draft().begin("ses_kept")
      const draft = chat.draft()
      draft.set("research")
      draft.begin("ses_kept")
      said.push({ id: "msg_1", agent: "research" })
      expect(chat.open().value()).toBe("research")
      said.push({ id: "msg_2", agent: "build" })
      expect(chat.open().value()).toBe("normal")
    })

    // Today's design keeps nothing for a page built again.
    for (const [first, next] of [
      ["research", "build"],
      ["normal", "research"],
    ] as const)
      test(`today's design: a conversation started in ${first} follows a newer message in ${next}`, () => {
        const said: Said[] = []
        const chat = conversation(said, () => true, false)
        const draft = chat.draft()
        draft.set(first)
        draft.begin("ses_kept")
        sendsHere("msg_1")
        said.push({ id: "msg_1", agent: first === "research" ? "research" : "build" })
        expect(chat.open().value()).toBe(first)
        said.push({ id: "msg_2", agent: next })
        expect(chat.open().value()).toBe(next === "research" ? "research" : "normal")
      })

    test("today's design: Quick holds after the first message that it started a conversation with", () => {
      const said: Said[] = []
      const chat = conversation(said, () => true, false)
      const draft = chat.draft()
      draft.set("quick")
      draft.begin("ses_kept")
      sendsHere("msg_1")
      said.push({ id: "msg_1", agent: "quick", size: "chat" })
      expect(chat.open().value()).toBe("quick")
    })
  })
})

describe("send, queue, stop", () => {
  test("a draft is blank only with no text, image or comment", () => {
    expect(draftBlank({ text: "  \n", images: 0, comments: 0 })).toBe(true)
    expect(draftBlank({ text: "", images: 1, comments: 0 })).toBe(false)
    expect(draftBlank({ text: "", images: 0, comments: 1 })).toBe(false)
    expect(draftBlank({ text: "go", images: 0, comments: 0 })).toBe(false)
  })

  test("the button stops on an empty draft while working, and queues or sends otherwise", () => {
    expect(sendAction({ working: true, blank: true, queues: false })).toBe("stop")
    expect(sendAction({ working: true, blank: false, queues: true })).toBe("queue")
    expect(sendAction({ working: true, blank: false, queues: false })).toBe("send")
    expect(sendAction({ working: false, blank: false, queues: true })).toBe("send")
    expect(sendAction({ working: false, blank: true, queues: false })).toBe("send")
  })
})
