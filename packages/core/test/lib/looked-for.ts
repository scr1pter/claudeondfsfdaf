import childProcess from "node:child_process"
import * as nodeFs from "node:fs"
import * as nodeFsPromises from "node:fs/promises"
import { mock, spyOn } from "bun:test"
import { LayerNode } from "@vectordevai/core/effect/layer-node"
import { FSUtil } from "@vectordevai/core/fs-util"
import { Effect, Layer } from "effect"

const modules = [
  ["node:fs", { ...nodeFs }],
  ["node:fs/promises", { ...nodeFsPromises }],
] as const

const lists = new Set<string[]>()
const note = (by: string, args: unknown[]) => {
  const names = args.flat().flatMap((arg) => (typeof arg === "string" ? [`${by} ${arg}`] : []))
  for (const list of lists) list.push(...names)
}

/** The file service, which keeps the functions of `node:fs` that it started with, so what it gets is noted here. */
export const filesystem = Layer.effect(
  FSUtil.Service,
  FSUtil.Service.use((fs) =>
    Effect.succeed(
      FSUtil.Service.of(
        new Proxy(fs, {
          get: (target, key) => {
            const value: unknown = Reflect.get(target, key)
            if (typeof value !== "function") return value
            return (...args: unknown[]) => {
              note(String(key), args)
              return Reflect.apply(value, target, args)
            }
          },
        }),
      ),
    ),
  ),
).pipe(Layer.provide(LayerNode.compile(FSUtil.node)))

/**
 * Every name that goes to the disk or to a program while `self` runs, each behind the function that got it. The layers
 * of the test have `filesystem` for the file service.
 */
export const noted = <A, E, R>(names: string[], self: Effect.Effect<A, E, R>) => {
  const watched = (value: unknown, by: string): unknown =>
    typeof value === "function"
      ? new Proxy(value, {
          apply: (target, self, args) => {
            note(by, args)
            return Reflect.apply(target, self, args)
          },
          get: (target, key) => (key === "native" ? watched(Reflect.get(target, key), key) : Reflect.get(target, key)),
        })
      : value
  return Effect.acquireUseRelease(
    Effect.sync(() => {
      lists.add(names)
      for (const [name, own] of modules) {
        const all = Object.fromEntries(Object.entries(own).map(([key, value]) => [key, watched(value, key)]))
        void mock.module(name, () => ({ ...all, default: all }))
      }
      return spyOn(childProcess, "spawn")
    }),
    () => self,
    (started) =>
      Effect.sync(() => {
        for (const [file, args, options] of started.mock.calls as unknown[][])
          note("spawn", [file, args, Reflect.get(Object(options), "cwd")])
        lists.delete(names)
        started.mockRestore()
        for (const [name, own] of modules) void mock.module(name, () => ({ ...own, default: own }))
      }),
  )
}

/** Of those names, what Windows looks for on the computer `made-up-host`, also through a link of the name `link`. */
export const there = (names: readonly string[]) =>
  names.filter(
    (name) =>
      /[\\/]{2}(?:[?.][\\/]+UNC[\\/]+)?made-up-host/i.test(name) ||
      (/[\\/]link(?:[\\/]|$)/.test(name) && !/^(?:lstat|readlink)\w* .*[\\/]link$/.test(name)),
  )
