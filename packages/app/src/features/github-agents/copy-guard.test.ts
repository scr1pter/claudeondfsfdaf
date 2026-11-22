import { describe, expect, test } from "bun:test"
import { readdirSync, readFileSync } from "node:fs"
import path from "node:path"
import { fileURLToPath } from "node:url"

// INV-H1 copy guard (deviations BT13 items 2 and 5): the app's GitHub agent surfaces never promise coverage,
// availability or capacity. The words are agents-model.test.ts's ACTIONS_COPY list without "compute", which the
// Automations card's "when this computer is off" legitimately contains, and with "guarantee" for "guaranteed" and
// `\bSLA\b` as a word. Every other word of that list appears in none of these files today.

const HERE = fileURLToPath(new URL(".", import.meta.url))

/** The feature's components, the Automations card that offers Run in GitHub, and the GitHub agents settings page. */
const FILES = [
  ...readdirSync(HERE)
    .filter((name) => name.endsWith(".tsx") && !/\.(test|spec)\.tsx$/.test(name))
    .map((name) => path.join(HERE, name)),
  path.join(HERE, "../scheduled/automations.tsx"),
  path.join(HERE, "../../components/settings-v2/github-agents.tsx"),
]

const BANNED = /every PR|every pull request|guarantee|24\/7|\bSLA\b|exclusive|hosted|cloud hours|cloud capacity|our cloud/i

/** `file:line: text` for every line of a file that matches the banned words. */
function hits(file: string): string[] {
  return readFileSync(file, "utf8")
    .split("\n")
    .flatMap((line, index) =>
      BANNED.test(line) ? [`${path.relative(HERE, file)}:${index + 1}: ${line.trim()}`] : [],
    )
}

describe("GitHub agent copy (INV-H1)", () => {
  test("no GitHub agent surface promises every pull request, availability or capacity", () => {
    // The guard reads real files: the setup card, the Automations card and the settings page are among them.
    expect(FILES.map((file) => path.basename(file))).toEqual(
      expect.arrayContaining(["setup-card.tsx", "run-dialog.tsx", "automations.tsx", "github-agents.tsx"]),
    )
    expect(FILES.flatMap(hits)).toEqual([])
  })

  test("a current workflow with automatic reviews says so without promising every pull request", () => {
    const card = readFileSync(path.join(HERE, "setup-card.tsx"), "utf8")
    expect(card).toContain("Reviews pull requests automatically.")
  })
})
