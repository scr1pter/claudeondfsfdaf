import { mkdir, readdir, rm, stat, symlink, writeFile } from "node:fs/promises"
import type { ServerResponse } from "node:http"
import path from "node:path"
import type { Locator, Page } from "@playwright/test"
import { BrainEmbedManifest } from "@vectordevai/core/brain/embed-manifest"
import { expect, harness, newProject, newSession, restartEngine, sendPrompt, test, waitForReply } from "../helpers"
import { modelHosts, missing, send, sendPart, startOf } from "./model-hosts"
import { card, closeSettings, dataDir, memory, memoryPage, openMemory } from "./support-b"

// The search model's download (feature 60), from Settings > Memory > Search model, by an engine that asks the real
// addresses of a server on this computer (model-hosts.ts). The model itself is not here and is never fetched, so no
// file these tests serve is the pinned one: each download ends refused, which is the point. What a download that
// succeeds does is tested with a small model of its own in packages/core/test/brain/embed-download.test.ts.

type Hosts = Awaited<ReturnType<typeof modelHosts>>

const model = BrainEmbedManifest.MODELS["arctic-embed-xs-q8"]
const graph = model.files.model
const total = BrainEmbedManifest.size(model)
// The right size and the wrong bytes.
const wrong = new Uint8Array(graph.bytes)
const isGraph = (asked: { path: string }) => asked.path.endsWith("model_quantized.onnx")

const models = () => path.join(dataDir(), "models", "embedding")
const folder = () => path.join(models(), `${model.id}@${model.revision}`)
const part = () => path.join(folder(), `${graph.name}.part`)

const running: { hosts?: Hosts } = {}
const hosts = () => running.hosts!

test.beforeAll(async () => {
  running.hosts = await modelHosts()
})
test.beforeEach(async () => {
  hosts().answer(missing)
  hosts().online(true)
  await restartEngine({ env: hosts().env })
  await rm(models(), { recursive: true, force: true })
})
test.afterAll(async () => {
  await rm(models(), { recursive: true, force: true })
  await restartEngine()
  await hosts().close()
})

const search = (panel: Locator) => card(panel, "Search by meaning")
const headline = (panel: Locator) =>
  search(panel).locator('[data-component="settings-memory-model-headline"], h2[tabindex] + p')
const row = (panel: Locator) =>
  search(panel).locator(`:is([data-component="settings-memory-model"], [data-brain="model"])[data-model="${model.id}"]`)
const download = (panel: Locator) =>
  row(panel).getByRole("button", { name: `Download (${BrainEmbedManifest.megabytes(total)})`, exact: true })
const problem = (panel: Locator) => search(panel).getByRole("alert")

async function status(project: string) {
  return (await memory(project, "/model")).json() as { state: string; error?: string; bytes?: number }
}

async function onDisk() {
  const files = await readdir(models(), { recursive: true, withFileTypes: true }).catch(() => [])
  return files.filter((file) => file.isFile()).map((file) => file.name)
}

async function modelPage(page: Page, project: string) {
  const panel = await openMemory(page, project, "Search model")
  await expect(headline(panel)).toContainText("Searching by keywords and code links")
  return panel
}

test("a cut download goes on from where it was, and a file with the wrong bytes or size is never kept", async ({
  page,
}) => {
  const project = await newProject("search-model-wrong")
  const panel = await modelPage(page, project)
  // Nothing is fetched until the person asks.
  await expect(row(panel)).toContainText("a one-time 24 MB download, then it runs on this computer with no network")
  expect(hosts().opened).toEqual([])

  const held: { response?: ServerResponse } = {}
  const half = Math.round(graph.bytes / 2)
  hosts().answer((asked, response) => {
    if (!isGraph(asked)) return missing(asked, response, response.req)
    // Hugging Face's answer is a file that goes on past its size.
    if (asked.host === "huggingface.co") {
      response.writeHead(200).end(new Uint8Array(graph.bytes + 4096))
      return
    }
    if (held.response) return send(asked, response, wrong)
    held.response = response
    sendPart(response, wrong, half)
  })
  await download(panel).click()
  const bar = search(panel).getByRole("progressbar")
  await expect(bar).toHaveAttribute("aria-valuenow", String(Math.round((half / total) * 100)))
  await expect(headline(panel)).toContainText(/Downloading 4\d% of 24 MB/)
  await expect(download(panel)).toHaveCount(0)

  // Another page of the same engine shows the same download, and asking again starts no second one.
  const again = await memory(project, "/model", { method: "POST", body: { action: "download" } })
  expect(again.json()).toMatchObject({ state: "downloading" })
  await page.reload()
  const reloaded = await memoryPage(page, "Search model")
  await expect(search(reloaded).getByRole("progressbar")).toBeVisible()
  expect(hosts().asked).toHaveLength(1)

  held.response!.destroy()
  await expect(problem(reloaded)).toContainText("it grew past its pinned size")
  await expect(problem(reloaded)).toContainText("Nothing was installed. You can try the download again.")
  await expect(download(reloaded)).toBeVisible()

  const [first, second, last] = hosts().asked
  expect(first.range).toBeUndefined()
  expect(startOf(second)).toBeGreaterThan(0)
  expect(startOf(second)).toBeLessThanOrEqual(half)
  // The copy's half file is not what Hugging Face is asked to go on from.
  expect(last).toMatchObject({ host: "huggingface.co" })
  expect(last.range).toBeUndefined()
  expect(hosts().asked).toHaveLength(3)
  expect(await onDisk()).toEqual([])
  expect(await status(project)).toMatchObject({ state: "absent" })

  // A download says nothing about the person or the repository.
  for (const asked of hosts().asked) {
    expect(asked.headers.cookie ?? asked.headers.authorization ?? asked.headers.referer).toBeUndefined()
    expect(JSON.stringify(asked)).not.toContain("search-model-wrong")
  }
})

test("with no network the page says so, and the button tries again", async ({ page }) => {
  const project = await newProject("search-model-offline")
  const panel = await modelPage(page, project)
  hosts().online(false)
  await download(panel).click()
  await expect(problem(panel)).toContainText("could not be reached")
  await expect(download(panel)).toBeVisible()
  expect(hosts().asked).toEqual([])

  // Right size, wrong bytes, from both places.
  hosts().online(true)
  hosts().answer((asked, response) => {
    if (!isGraph(asked)) return missing(asked, response, response.req)
    send(asked, response, wrong)
  })
  await download(panel).click()
  await expect(problem(panel)).toContainText("its sha256 was")
  await expect(problem(panel)).toContainText(graph.sha256!)
  expect(hosts().asked.map((asked) => asked.host.split(".").at(-2))).toEqual(["vercel-storage", "huggingface"])
  expect(await onDisk()).toEqual([])
})

test("a download an engine restart cuts short goes on from the same byte when asked again", async ({ page }) => {
  const project = await newProject("search-model-restart")
  const panel = await modelPage(page, project)
  const third = Math.round(graph.bytes / 3)
  hosts().answer((asked, response) => {
    if (!isGraph(asked)) return missing(asked, response, response.req)
    sendPart(response, wrong, third)
  })
  await download(panel).click()
  await expect(search(panel).getByRole("progressbar")).toBeVisible()
  const size = () =>
    stat(part()).then(
      (file) => file.size,
      () => 0,
    )
  await expect.poll(size).toBe(third)
  await restartEngine({ env: hosts().env })

  expect(await size()).toBe(third)
  await page.reload()
  const after = await memoryPage(page, "Search model")
  // Half a file is not a model.
  await expect(headline(after)).toContainText("Searching by keywords and code links")
  hosts().answer((asked, response) => {
    if (!isGraph(asked)) return missing(asked, response, response.req)
    send(asked, response, wrong)
  })
  await download(after).click()
  await expect(problem(after)).toContainText("its sha256 was")
  expect(startOf(hosts().asked[0])).toBe(third)
  expect(await onDisk()).toEqual([])
})

test("a disk that takes no more is named, and the next download is not in its way", async ({ page }) => {
  const project = await newProject("search-model-disk")
  const panel = await modelPage(page, project)
  hosts().answer((asked, response) => {
    if (!isGraph(asked)) return missing(asked, response, response.req)
    send(asked, response, wrong)
  })
  // Every write to /dev/full fails as a write to a full disk does.
  await mkdir(path.dirname(part()), { recursive: true })
  await symlink("/dev/full", part())
  await download(panel).click()
  await expect(problem(panel)).toContainText("Vector could not save the search model here")
  await expect(problem(panel)).toContainText("no space left on device")
  expect(await status(project)).toMatchObject({ state: "absent" })

  await rm(part())
  await download(panel).click()
  await expect(problem(panel)).toContainText("its sha256 was")
})

test("files put in the model's folder with the wrong bytes are never used", async ({ page, model: scripted }) => {
  const project = await newProject("search-model-planted")
  const files = BrainEmbedManifest.files(model)
  for (const file of files) {
    await mkdir(path.dirname(path.join(folder(), file.name)), { recursive: true })
    await writeFile(path.join(folder(), file.name), new Uint8Array(file.bytes))
  }
  await writeFile(
    path.join(folder(), "manifest.json"),
    JSON.stringify({
      id: model.id,
      revision: model.revision,
      variants: ["int8"],
      files: Object.fromEntries(files.map((file) => [file.name, { bytes: file.bytes, sha256: file.sha256 }])),
      source: "mirror",
      installedAt: Date.now(),
    }),
  )
  await restartEngine({ env: hosts().env })
  const added = await memory(project, "/documents/text", {
    method: "POST",
    body: { name: "Deploys.md", text: "# Deploys\n\nThe Kentrosaurus service deploys on Mondays." },
  })
  expect(added.status, added.text).toBe(200)

  const panel = await openMemory(page, project, "Search model")
  await expect(headline(panel)).toContainText("The model cannot be used on this computer")
  await expect(headline(panel)).toContainText("changed since it was installed")
  await panel.getByRole("button", { name: "Remove model", exact: true }).click()
  await expect(headline(panel)).toContainText("Searching by keywords and code links")
  expect((await onDisk()).filter((name) => name !== "settings.json")).toEqual([])
  expect(hosts().opened).toEqual([])

  // Keywords still find the document for the next prompt.
  await scripted.setDefault({ text: "On Mondays." })
  await closeSettings(page)
  await newSession(page)
  await sendPrompt(page, "When does the Kentrosaurus service deploy?")
  await waitForReply(page, "On Mondays.")
  expect(JSON.stringify(await scripted.chats())).toContain("Kentrosaurus service deploys on Mondays")
})

test("with Vector Local on nothing goes out until it is allowed once, and once is once", async ({ page }) => {
  await restartEngine({ env: { ...hosts().env, VECTOR_LOCAL: "1" } })
  const project = await newProject("search-model-local")
  const panel = await modelPage(page, project)
  hosts().answer((asked, response) => {
    if (!isGraph(asked)) return missing(asked, response, response.req)
    send(asked, response, wrong)
  })
  await download(panel).click()
  await expect(problem(panel)).toContainText("Vector Local")
  expect(hosts().opened).toEqual([])

  const allowed = await fetch(`${harness().engine}/local/grant`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ source: "embedding-model" }),
  })
  expect(allowed.status).toBe(200)
  await download(panel).click()
  await expect(problem(panel)).toContainText("its sha256 was")
  expect(hosts().asked.length).toBeGreaterThan(0)

  hosts().answer(missing)
  await download(panel).click()
  await expect(problem(panel)).toContainText("Vector Local")
  expect(hosts().opened).toEqual([])
})

test("zero data retention leaves the download as it is: it sends nothing of the person's", async ({ page }) => {
  const project = await newProject("search-model-zdr")
  const changed = await fetch(`${harness().engine}/global/config`, {
    method: "PATCH",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ zdr: { enabled: true } }),
  })
  expect(changed.status).toBe(200)
  try {
    const panel = await modelPage(page, project)
    hosts().answer((asked, response) => {
      if (!isGraph(asked)) return missing(asked, response, response.req)
      send(asked, response, wrong)
    })
    await download(panel).click()
    await expect(problem(panel)).toContainText("its sha256 was")
    for (const asked of hosts().asked) {
      // The whole set: a header more would be something more that is said.
      expect(Object.keys(asked.headers).toSorted()).toEqual([
        "accept",
        "accept-encoding",
        "connection",
        "host",
        "user-agent",
      ])
      expect(asked.headers["user-agent"]).toMatch(/^Bun\/[\d.]+$/)
      expect(JSON.stringify(asked)).not.toContain(project)
    }
  } finally {
    // The confirmed state outlives a restart, which would leave every later engine of the run under it.
    const state = path.join(harness().root, "xdg/state/vector")
    const files = await readdir(state).catch(() => [])
    await Promise.all(
      files.filter((file) => file.startsWith("zdr-confirmed-")).map((file) => rm(path.join(state, file))),
    )
  }
})
