import { expect, test } from "bun:test"
import type { LocalStatus, VectorClient } from "@vectordevai/sdk/v2/client"
import { useReach } from "./use-reach"

const HERE = "http://127.0.0.1:11434"
const NETWORK = "http://192.168.1.20:8000"
const OUTSIDE = "https://models.example.com"

function page(policy?: { enabled: boolean; web: string }) {
  const asked: string[] = []
  const state = { policy }
  const client = {
    local: {
      probe: async (input: { url: string }) => {
        asked.push(input.url)
        return { data: { server: { origin: input.url } } }
      },
    },
  } as unknown as VectorClient
  const reach = useReach({
    client: () => client,
    guest: () => false,
    status: () => state.policy && ({ policy: state.policy } as unknown as LocalStatus),
  })
  return { asked, state, visit: () => Promise.all([HERE, NETWORK, OUTSIDE, HERE].map((origin) => reach(origin))) }
}

test("with Web access None, no model server on the internet is asked whether it answers", async () => {
  const view = page({ enabled: true, web: "none" })
  expect(await view.visit()).toEqual([true, true, undefined, true])
  expect(view.asked).toEqual([HERE, NETWORK])
  // It is asked as soon as Vector may read the internet.
  view.state.policy = { enabled: true, web: "ask" }
  expect(await view.visit()).toEqual([true, true, true, true])
  expect(view.asked).toEqual([HERE, NETWORK, OUTSIDE])
})

test("no server is asked before the engine has said what may be asked", async () => {
  const view = page()
  expect(await view.visit()).toEqual([undefined, undefined, undefined, undefined])
  expect(view.asked).toEqual([])
  view.state.policy = { enabled: false, web: "none" }
  await view.visit()
  expect(view.asked).toEqual([HERE, NETWORK, OUTSIDE])
})
