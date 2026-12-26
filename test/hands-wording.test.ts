import { expect, test } from "bun:test"
import { readdir } from "node:fs/promises"
import path from "node:path"
import ts from "typescript"

// Owner rule (24 Dec 2026): what a person reads says Vector Hands, never "computer use". The Terms and Privacy pages
// keep their words until the owner changes them. Every text in the shipped sources is read here, in any language file.
const root = path.resolve(import.meta.dir, "..")
const words = /computer[\s-]use\b/i

// Each of these was read and kept on purpose: none of it is shown.
const reviewed: Record<string, string[]> = {
  // Words that find the feature in the @ list and in Settings' search.
  "packages/schema/src/hands.ts": ["computer use"],
  "packages/app/src/components/settings-v2/settings-registry.ts": ["computer use"],
  "packages/app/src/signature/settings/search-index.tsx": [
    "hands computer use my computer desktop control screen recording screenshots mouse allowed blocked apps keep my screen from models that may train on it training",
  ],
  // The id of a community plugin's server, the key of its notice, and model ids of a provider.
  "packages/app/src/components/plugins/catalog.tsx": ["computer-use"],
  "packages/app/src/components/plugins/use-plugins.ts": ["plugins.computer-use-notice"],
  "packages/core/src/github-copilot/responses/openai-responses-language-model.ts": ["computer-use"],
  "packages/engine/src/session/compaction.ts": ["computer-use"],
}

const packages = await readdir(path.join(root, "packages"))
const sources = [
  "api",
  ...packages.flatMap((name) => [`packages/${name}/src`, `packages/${name}/public`, `packages/${name}/api`]),
  "packages/sdk/js/src",
]

test("no text a person reads calls Vector Hands computer use", async () => {
  const files = (
    await Promise.all(
      sources.map(async (source) =>
        (await readdir(path.join(root, source), { recursive: true }).catch((): string[] => [])).map((file) =>
          path.join(source, file).split(path.sep).join("/"),
        ),
      ),
    )
  )
    .flat()
    .filter(
      (file) =>
        /\.(tsx?|astro|json|html|mdx?|txt)$/.test(file) &&
        !/\.(test|spec|stories|d)\.tsx?$/.test(file) &&
        !/\/(node_modules|dist|legal)\//.test(file) &&
        // The names and descriptions other makers gave their models.
        file !== "packages/web/public/models/api.json",
    )
  const found = (
    await Promise.all(
      files.map(async (file) => {
        const source = await Bun.file(path.join(root, file)).text()
        if (!words.test(source)) return []
        return texts(file, source).flatMap((text) =>
          words.test(text) && !reviewed[file]?.includes(text) ? [`${file}: ${JSON.stringify(text.slice(0, 200))}`] : [],
        )
      }),
    )
  ).flat()
  // The scan has to reach the sources it guards, or an empty result would mean nothing.
  expect(files.length).toBeGreaterThan(2500)
  for (const file of ["api/_lib/model-plan-gateway-hooks.ts", "packages/app/src/i18n/de.ts", ...Object.keys(reviewed)])
    expect(files).toContain(file)
  expect([...new Set(found)]).toEqual([])
})

test("the check reads texts, not comments or patterns, however the words are written", () => {
  const read = (source: string) => texts("a.tsx", source).filter((text) => words.test(text))
  expect(read('// computer use\nconst a = /computer-use/\nimport "./computer-use"')).toEqual([])
  expect(read('const a = "Computer Use is on"')).toHaveLength(1)
  expect(read("const a = `Computer-use ${b} tools`")).toHaveLength(1)
  expect(read("const a = <p>Turn on computer\n  use here</p>")).toHaveLength(1)
  expect(read('const a = "a review on this computer uses your computer user name"')).toEqual([])
})

/** String literals, template text and JSX text of a script; the whole of any other file. */
function texts(file: string, source: string) {
  if (!/\.tsx?$/.test(file)) return [source.replace(/\s+/g, " ")]
  const found: string[] = []
  const visit = (node: ts.Node) => {
    if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) return
    if (ts.isStringLiteralLike(node) || ts.isTemplateLiteralToken(node) || ts.isJsxText(node))
      found.push(node.text.replace(/\s+/g, " ").trim())
    ts.forEachChild(node, visit)
  }
  visit(
    ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true, file.endsWith("x") ? ts.ScriptKind.TSX : undefined),
  )
  return found
}
