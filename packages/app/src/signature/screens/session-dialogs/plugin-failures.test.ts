import { expect, test } from "bun:test"
import type { Notification } from "@/context/notification"
import { isPlugin, pluginFailures } from "./plugin-failures"

const failure = (message: string, time: number, directory = "/work/vector"): Notification => ({
  type: "error",
  directory,
  session: "global",
  time,
  viewed: false,
  error: { name: "UnknownError", data: { message } },
})

test("reads every way the engine says a plugin did not start", () => {
  const list = [
    failure("Failed to install plugin vector-notify@1.2.0: registry said no", 10),
    failure("Failed to load plugin file:///work/plugin.ts: no default export", 11),
    failure("Plugin vector-old skipped: needs Vector 3", 12),
    failure("Failed to load plugin file:///work/My Plugins/a.ts: no default export", 13),
  ]
  expect(pluginFailures(list, "/work/vector", 0).map((item) => item.plugin)).toEqual([
    "vector-notify@1.2.0",
    "file:///work/plugin.ts",
    "vector-old",
    "file:///work/My Plugins/a.ts",
  ])
})

test("keeps the last failure of a plugin", () => {
  const list = [failure("Failed to load plugin a: first", 10), failure("Failed to load plugin a: second", 20)]
  expect(pluginFailures(list, "/work/vector", 0)).toEqual([
    { plugin: "a", message: "Failed to load plugin a: second", time: 20 },
  ])
})

test("leaves out other folders, earlier runs, other errors and finished turns", () => {
  const list: Notification[] = [
    failure("Failed to load plugin a: x", 20, "/work/other"),
    failure("Failed to load plugin b: x", 5),
    failure("The provider did not answer", 20),
    { type: "turn-complete", directory: "/work/vector", time: 20, viewed: true },
    { type: "error", directory: "/work/vector", time: 20, viewed: true, error: undefined },
  ]
  expect(pluginFailures(list, "/work/vector", 10)).toEqual([])
})

test("knows the plugin a configuration names without a version", () => {
  const [found] = pluginFailures([failure("Failed to install plugin vector-notify@latest: no", 10)], "/work/vector", 0)
  expect(isPlugin(found!, "vector-notify")).toBe(true)
  expect(isPlugin(found!, "vector-notify@latest")).toBe(true)
  expect(isPlugin(found!, "vector-notify@1.2.0")).toBe(false)
  expect(isPlugin(found!, "vector")).toBe(false)
})

test("knows a plugin from GitHub and one written with npm: in front", () => {
  const list = [
    failure("Failed to install plugin github:acme/vector-tool@: no", 10),
    failure("Failed to install plugin other@latest: no", 11),
  ]
  const [tool, other] = pluginFailures(list, "/work/vector", 0)
  expect(isPlugin(tool!, "github:acme/vector-tool")).toBe(true)
  expect(isPlugin(tool!, "github:acme/vector")).toBe(false)
  expect(isPlugin(other!, "npm:other")).toBe(true)
})
