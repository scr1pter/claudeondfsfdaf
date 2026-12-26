// Every row and section title of every Settings page is found by typing it: in the navigation's filter and in the search
// palette. The titles are read from the page files, so a row added later without words fails here.
// Run: bun test --isolate --conditions=browser --preload ./happydom.ts ./test-browser/settings-search-words.test.ts
import { expect, test } from "bun:test"
import { CODE_REVIEW_TITLE } from "@/components/settings-v2/code-review-model"
import { PHONE_ALERT_EVENTS } from "@/components/settings-v2/notifications-model"
import { SECOND_OPINION_TITLE } from "@/components/settings-v2/second-opinion-model"
import { CEILING_FIELDS } from "@/components/settings-v2/workflow-settings-model"
import { SWITCH, WEB } from "@/components/settings-v2/zdr-model"
import { ROLES } from "@/features/local/local-model"
import { dict } from "@/i18n/en"
import { Hands } from "@vectordevai/schema/hands"
import { signature, type VxsKey } from "@/signature/i18n"
import type { SettingsPageDefinition } from "@/signature/registry/settings-pages"
import { findSettings } from "@/signature/screens/palette/model"
import { provideSettingsFacts } from "@/signature/settings/facts"
import { filterSettingsRows, settingsRow, settingsRows } from "@/signature/settings/search-index"
import { createRoot } from "solid-js"

// The pages reach the registries, which Vite fills from the file names. Nothing here needs what they hold.
Bun.plugin({
  name: "registries without Vite",
  setup(build) {
    build.onLoad({ filter: /[\\/]registry[\\/]load\.glob\.ts$/ }, async (args) => ({
      contents: (await Bun.file(args.path).text()).replaceAll("import.meta.glob", "((..._: unknown[]) => ({}))"),
      loader: "ts",
    }))
  },
})

const PAGES = import.meta.dir + "/../src/signature/settings/pages/"
const words: Record<string, string | undefined> = { ...dict, ...signature }
const say = (key: string) => (words[key] ?? key).replaceAll("{{name}}", Hands.NAME)
const t = (key: VxsKey) => say(key)

/** The page of a file that is not named after it. */
const HOME: Record<string, string[] | undefined> = {
  "browser-servers.tsx": ["browser"],
  // A link to that page.
  "link-row.tsx": ["subagents"],
  "organization.tsx": ["account"],
}

/** Rows that say how something is, or stand in for the page: nobody looks for them. */
const STATES = new Set([
  "vxs.settings.github.no-repository",
  "vxs.settings.github.no-desktop",
  "vxs.settings.github.signin.text",
  "vxs.settings.github.update-cli",
  "vxs.settings.github.unsupported",
  "vxs.settings.github.ready",
  "vxs.settings.github.unavailable.title",
  "vxs.settings.agents.how.update",
])

/** Titles the page files make from lists, or give a heading of their own, by page. */
const LISTED: Record<string, readonly string[] | undefined> = {
  everywhere: [
    "US dollars per job",
    "Minutes per job",
    "Jobs at once",
    "Jobs a day",
    "Model",
    "Wait for my computer",
    "Push the branch and open a draft pull request",
    "Stay awake to take jobs while plugged in",
  ],
  general: [SECOND_OPINION_TITLE, CODE_REVIEW_TITLE],
  hands: [
    say("computer.settings.company.allowed"),
    say("computer.settings.blocked.builtIn"),
    say("computer.settings.blocked.default"),
    say("computer.settings.blocked.yours"),
    say("computer.onboarding.macos.screenRecording"),
    say("computer.onboarding.macos.accessibility"),
    "use my computer",
    "always allowed apps",
    "accessibility permission",
  ],
  local: [...ROLES.map((role) => role.label), say("vxs.settings.local.more.memory")],
  notifications: [
    ...PHONE_ALERT_EVENTS.map((item) => say(`vxs.settings.notifications.event.${item.event}`)),
    say("settings.notifications.advanced.sound.agent"),
    say("settings.notifications.advanced.sound.permissions"),
    say("settings.notifications.advanced.sound.errors"),
  ],
  permissions: Object.keys(dict)
    .filter((key) => /^settings\.permissions\.tool\.\w+\.title$/.test(key))
    .map(say),
  playbooks: CEILING_FIELDS.map((field) => field.label),
  subagents: [
    say("vxs.settings.playbooks.before"),
    "When Vector uses them",
    "Where they work",
    "Where you see them",
    "How many",
    "How deep",
  ],
  spend: ["Per day", "Per month"],
  usage: [say("vxs.settings.usage.map")],
  zdr: [SWITCH, WEB.label],
}

const TITLE =
  /<Settings(?:Row|Section|LinkRow|Page)\b(?:[^>]|=>)*?\b(?:title|label)=(?:"(vxs\.[^"]+)"|\{(?:\w+\.)?t\("([^"]+)")/g

async function titles(file: string) {
  const source = await Bun.file(PAGES + file).text()
  return [...source.matchAll(TITLE)].map((match) => match[1] ?? match[2]).filter((key) => !STATES.has(key))
}

const files = [...new Bun.Glob("*.tsx").scanSync(PAGES)]
const pageFiles = () =>
  Promise.all(
    files
      .filter((file) => file.endsWith(".page.tsx"))
      .map(async (file): Promise<SettingsPageDefinition> => (await import(PAGES + file)).default),
  )

/** What Settings says when this person has these pages and parts. */
async function having<Result>(available: (page: string) => boolean, read: () => Result | Promise<Result>) {
  const end = createRoot((dispose) => {
    provideSettingsFacts({ available })
    return dispose
  })
  return Promise.resolve(read()).finally(end)
}

test("every row, section and page title of every page is found by typing it", async () => {
  const pages = await pageFiles()
  const rows = settingsRows(pages)
  const wanted = (
    await Promise.all(
      files.map(async (file) => {
        const found = (await titles(file)).map(say)
        return (HOME[file] ?? [file.replace(/(\.page)?\.tsx$/, "")]).flatMap((page) =>
          pages.some((item) => item.id === page) ? found.map((title) => ({ page, title })) : [],
        )
      }),
    )
  ).flat()
  // The reading of the files still works.
  expect(wanted.length).toBeGreaterThan(120)
  const listed = Object.entries(LISTED).flatMap(([page, list]) => (list ?? []).map((title) => ({ page, title })))
  const lost = await having(
    () => true,
    () =>
      [...wanted, ...listed].flatMap((item) => {
        const nav = filterSettingsRows(rows, pages, item.title, t).flatMap((group) => group.pages.map((row) => row.id))
        const palette = findSettings(rows, pages, item.title, t).map((row) => row.rest.split("/")[0])
        return [
          ...(nav.includes(settingsRow(item.page, rows)) ? [] : [`navigation: ${item.page}: ${item.title}`]),
          ...(palette.includes(item.page) ? [] : [`palette: ${item.page}: ${item.title}`]),
        ]
      }),
  )
  expect(lost).toEqual([])
})

// Most people have no Codium plan, and an engine without the staged parts. Search leads them to nothing that is not
// drawn: every one of these is a section or a row that its page leaves out then.
test("nothing is found that its page does not draw for this person", async () => {
  const pages = await pageFiles()
  const rows = settingsRows(pages)
  const absent: [part: string, page: string, title: VxsKey][] = [
    ["connectedTools", "subagents", "vxs.settings.playbooks.tools"],
    ["connectedTools", "playbooks", "vxs.settings.playbooks.tools"],
    ["reviewSettings", "subagents", "vxs.settings.page.review"],
    ["reviewSettings", "review", "vxs.settings.page.review"],
    ["reviewSettings", "review", "vxs.settings.review.model"],
    ["reviewMemory", "memory", "vxs.brain.section.review"],
    ["codiumModels", "models", "vxs.settings.models.codium"],
    ["phoneAlerts", "notifications", "vxs.settings.notifications.phone"],
    ["phoneAlerts", "notifications", "vxs.settings.notifications.quiet"],
    ["githubAgents", "github", "vxs.settings.github.bindings"],
    ["githubAgents", "github", "vxs.settings.github.runs"],
    ["githubAgents", "github", "vxs.settings.github.brain"],
  ]
  const at = (page: string, title: VxsKey) =>
    findSettings(rows, pages, t(title), t).some((row) => row.title === t(title) && row.rest.split("/")[0] === page)
  for (const [part, page, title] of absent) {
    const seen = (has: boolean) =>
      having(
        (name) => has || name !== part,
        () => at(page, title),
      )
    expect([part, page, title, await seen(true), await seen(false)]).toEqual([part, page, title, true, false])
  }
})
