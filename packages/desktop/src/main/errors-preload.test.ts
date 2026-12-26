import { afterAll, expect, mock, test } from "bun:test"
import { desktopErrorText, withoutGithub } from "../../../app/src/utils/desktop-error"
import type { ElectronAPI } from "../preload/types"

// What a screen gets when a call to the main process fails. Electron rejects with "Error invoking remote method
// '<channel>': " and the error as text; many screens show that message as it comes.
const failure: { thrown?: unknown } = {}
const state: { api?: ElectronAPI } = {}
mock.module("electron", () => ({
  contextBridge: { exposeInMainWorld: (_: string, api: ElectronAPI) => (state.api = api) },
  ipcRenderer: {
    invoke: async (channel: string) => {
      if (failure.thrown === undefined) return "answer"
      throw new Error(`Error invoking remote method '${channel}': ${failure.thrown}`)
    },
    send: () => {},
    on: () => {},
    removeListener: () => {},
  },
  webUtils: { getPathForFile: () => "" },
}))
await import("../preload/index")
const { NoGithubRemoteError } = await import("./github-api")
afterAll(() => mock.restore())

const list = () =>
  state.api!.pullRequests.list("/work/app").then(
    () => undefined,
    (error: Error) => error,
  )

test("a failed call says why in the main process's own words", async () => {
  failure.thrown = new Error("Couldn't reach GitHub. Check your internet connection and try again.")
  expect((await list())?.message).toBe("Couldn't reach GitHub. Check your internet connection and try again.")
  failure.thrown = undefined
  expect(await list()).toBeUndefined()
})

test("a repository that is not on GitHub is told from a failure, and no screen shows the error's name", async () => {
  failure.thrown = new NoGithubRemoteError()
  const error = await list()
  expect(withoutGithub(error)).toBe(true)
  expect(desktopErrorText(error, "")).toBe(
    "This repository isn't connected to GitHub yet. Add a GitHub remote to it, then try again.",
  )
  failure.thrown = new TypeError("Vector could not read the answer.")
  const other = await list()
  expect(withoutGithub(other)).toBe(false)
  expect(desktopErrorText(other, "")).toBe("Vector could not read the answer.")
})
