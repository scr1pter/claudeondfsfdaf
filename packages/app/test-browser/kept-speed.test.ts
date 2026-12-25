import { expect, test } from "bun:test"
import { createRoot } from "solid-js"
import { createStore } from "solid-js/store"
import type { Message, Part } from "@vectordevai/sdk/v2/client"
import { createSpeed, sendsHere, type SpeedPick } from "@/components/prompt-input/chip-state"

const user = (at: number, agent: string) =>
  ({ id: `msg_${at}`, role: "user", agent, time: { created: at } }) as unknown as Message

/** A chat whose list can be dropped and read again, as after many others were opened. */
function chat(first: Message[], on = true) {
  const [data, setData] = createStore<{ messages?: Message[] }>({ messages: first })
  const kept: { pick?: SpeedPick } = {}
  const open = () =>
    createRoot((dispose) => ({
      dispose,
      speed: createSpeed({
        sessionID: () => "ses_dropped",
        directory: () => "/repo-dropped",
        hosted: () => false,
        research: () => true,
        messages: () => data.messages,
        shell: () => false,
        storage: () => undefined,
        left: {
          on: () => on,
          get: () => (on ? kept.pick : undefined),
          set: (pick) => (kept.pick = pick),
          parts: () => [{ type: "text", text: "Go on" }] as Part[],
        },
      }),
    }))
  return { open, read: (messages?: Message[]) => setData("messages", messages) }
}

test("a pick that a newer message replaced does not come back when only the end of the chat is read again", () => {
  const list = chat([user(1, "build")])
  const page = list.open()
  page.speed.set("research")
  expect(page.speed.value()).toBe("research")
  list.read([user(1, "build"), user(2, "build")])
  expect(page.speed.value()).toBe("normal")
  sendsHere("msg_3")
  list.read([user(1, "build"), user(2, "build"), user(3, "build")])
  list.read(undefined)
  list.read([user(3, "build")])
  expect(page.speed.value()).toBe("normal")
  page.dispose()
  const again = list.open()
  expect(again.speed.value()).toBe("normal")
  again.speed.set("research")
  expect(again.speed.value()).toBe("research")
  again.dispose()
})

test("a pick that still stands is there when the end of the chat is read again", () => {
  const list = chat([user(1, "research")])
  const page = list.open()
  page.speed.set("normal")
  list.read(undefined)
  expect(page.speed.value()).toBe("normal")
  list.read([user(1, "research")])
  expect(page.speed.value()).toBe("normal")
  page.dispose()
})

test("today's design: a pick made on the chat's own page holds there, whatever is sent from elsewhere", () => {
  const list = chat([user(1, "research")], false)
  const page = list.open()
  expect(page.speed.value()).toBe("research")
  page.speed.set("normal")
  list.read([user(1, "research"), user(2, "research")])
  expect(page.speed.value()).toBe("normal")
  page.dispose()
})
