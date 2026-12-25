import { afterAll, expect, mock, test } from "bun:test"
import type { ElectronAPI } from "../preload/types"

type Status = Parameters<Parameters<ElectronAPI["vectorAccount"]["onChange"]>[0]>[0]

const listeners = new Map<string, Set<(event: unknown, value: unknown) => void>>()
const state: { api?: ElectronAPI } = {}
mock.module("electron", () => ({
  contextBridge: {
    exposeInMainWorld(_name: string, api: ElectronAPI) {
      state.api = api
    },
  },
  ipcRenderer: {
    invoke: async () => undefined,
    send: () => {},
    on(name: string, callback: (event: unknown, value: unknown) => void) {
      listeners.set(name, (listeners.get(name) ?? new Set()).add(callback))
    },
    removeListener(name: string, callback: (event: unknown, value: unknown) => void) {
      listeners.get(name)?.delete(callback)
    },
  },
  webUtils: { getPathForFile: () => "" },
}))
await import("../preload/index")
afterAll(() => mock.restore())

const change = (email: string) => {
  for (const listener of [...(listeners.get("vector-account-changed") ?? [])]) listener({}, { email } as Status)
}

test("however many parts follow the account, one listener serves them, and it goes with the last", () => {
  const account = state.api!.vectorAccount
  const seen: string[] = []
  // The same callback given twice is two followers: ending one leaves the other.
  const twice = (status: Status) => void seen.push(`twice ${status.email}`)
  const stops = [
    account.onChange(twice),
    account.onChange(twice),
    ...Array.from({ length: 12 }, (_, index) =>
      account.onChange((status) => void seen.push(`${index} ${status.email}`)),
    ),
  ]
  expect(listeners.get("vector-account-changed")?.size).toBe(1)
  change("a")
  expect(seen).toHaveLength(14)

  seen.length = 0
  for (const stop of stops.slice(1)) stop()
  stops[1]!()
  change("b")
  expect(seen).toEqual(["twice b"])

  stops[0]!()
  expect(listeners.get("vector-account-changed")?.size).toBe(0)
  const again = account.onChange((status) => void seen.push(`again ${status.email}`))
  change("c")
  expect(seen).toEqual(["twice b", "again c"])
  again()
})

test("a part that follows anew because of a change is not told of that change again", () => {
  const account = state.api!.vectorAccount
  const seen: string[] = []
  const follow = { stop: () => {} }
  const start = () => {
    follow.stop = account.onChange((status) => {
      seen.push(status.email ?? "")
      follow.stop()
      if (seen.length < 10) start()
    })
  }
  start()
  change("a")
  expect(seen).toEqual(["a"])
  change("b")
  expect(seen).toEqual(["a", "b"])
  follow.stop()
})
