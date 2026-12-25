import { afterEach, expect, test } from "bun:test"
import { mkdtemp, mkdir, rm, stat } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { createRoot, createSignal } from "solid-js"
import { createPresentFolder } from "../src/signature/frame/present-folder"

// Real folders on this computer, and the desktop's own check (packages/desktop/src/main/ipc.ts, path-exists).
const exists = async (path: string) => Boolean(await stat(path).catch(() => undefined))

const ends: (() => unknown)[] = []
afterEach(() => Promise.all(ends.splice(0).map((end) => end())))

async function folder() {
  const root = await mkdtemp(join(tmpdir(), "vector-present-"))
  ends.push(() => rm(root, { recursive: true, force: true }))
  await mkdir(join(root, "website"))
  await mkdir(join(root, "engine"))
  return { website: join(root, "website"), engine: join(root, "engine") }
}

function open(first: string | undefined, check: ((path: string) => Promise<boolean>) | undefined = exists) {
  const [path, setPath] = createSignal(first)
  const present = createRoot((dispose) => {
    ends.push(dispose)
    return createPresentFolder(path, () => check)
  })
  return { present, setPath }
}

async function until(check: () => boolean) {
  const started = performance.now()
  while (!check() && performance.now() - started < 2000) await new Promise((resolve) => setTimeout(resolve, 5))
  expect(check()).toBe(true)
}
const focus = () => window.dispatchEvent(new Event("focus"))

test("a folder that is deleted while Vector is open counts as none, until it is back", async () => {
  const at = await folder()
  const { present } = open(at.website)
  expect(present()).toBe(at.website)

  await rm(at.website, { recursive: true })
  focus()
  await until(() => present() === undefined)

  await mkdir(at.website)
  focus()
  await until(() => present() === at.website)
})

test("each folder has its own answer, also when it was already gone", async () => {
  const at = await folder()
  await rm(at.engine, { recursive: true })
  const { present, setPath } = open(at.website)
  setPath(at.engine)
  await until(() => present() === undefined)
  setPath(at.website)
  expect(present()).toBe(at.website)
  setPath(undefined)
  expect(present()).toBeUndefined()
})

test("an early answer that comes late does not undo a newer one", async () => {
  const answers: ((value: boolean) => void)[] = []
  const { present } = open("/work/website", () => new Promise((resolve) => answers.push(resolve)))
  await until(() => answers.length === 1)
  focus()
  await until(() => answers.length === 2)
  answers[1]!(true)
  answers[0]!(false)
  await new Promise((resolve) => setTimeout(resolve, 10))
  expect(present()).toBe("/work/website")
})

test("a check that fails says nothing, and without one every folder counts", async () => {
  const failing = open("/work/website", () => Promise.reject(new Error("no answer")))
  await new Promise((resolve) => setTimeout(resolve, 10))
  expect(failing.present()).toBe("/work/website")

  const [path] = createSignal("/on/another/computer")
  const present = createRoot((dispose) => {
    ends.push(dispose)
    return createPresentFolder(path, () => undefined)
  })
  focus()
  await new Promise((resolve) => setTimeout(resolve, 10))
  expect(present()).toBe("/on/another/computer")
})
