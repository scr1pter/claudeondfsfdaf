// Finds Signature style rules whose winner depends on the order of the style files: two rules of equal strength, from
// two files, that set one property of one element to different values. Joining units, or bundling them another way,
// changes that order, and with it the look. The rules are read from the source files and matched against the real page,
// so any browser test can drive it:
//
//   CSS_TIES=/tmp/ties.jsonl bunx vite --config e2e/tools/css-ties.vite.ts --host 127.0.0.1 --port 3219 --strictPort
//   PLAYWRIGHT_BASE_URL=http://127.0.0.1:3219 bunx playwright test signature/<spec>
//
// Each line of the file is one pair, once. `loose` is a file that a component imports itself: its place is the
// bundler's choice, so those pairs can turn over without anybody touching a style file.
import { appendFileSync, globSync, readFileSync } from "node:fs"
import { join, relative, resolve } from "node:path"
import { defineConfig, mergeConfig } from "vite"
import appConfig from "../../vite.config"

const packages = resolve(import.meta.dirname, "../../..")
const files = ["app/src", "ui/src/signature", "session-ui/src"].flatMap((dir) =>
  globSync("**/*.css", { cwd: join(packages, dir) }).map((file) => join(packages, dir, file)),
)
const imported = (file: string): string[] =>
  [...readFileSync(file, "utf8").matchAll(/@import\s+"(\.[^"]+)"/g)].flatMap((match) => {
    const next = resolve(file, "..", match[1]!)
    return [next, ...(files.includes(next) ? imported(next) : [])]
  })
const listed = new Set(files.filter((file) => /\/(styles|index)\.css$/.test(file)).flatMap(imported))
const sheets = () =>
  files.flatMap((file) => {
    const css = readFileSync(file, "utf8").replace(/@import[^;]+;/g, "")
    return css.includes('data-shell="signature"')
      ? [{ file: relative(packages, file), loose: !listed.has(file), css }]
      : []
  })

const seen = new Set<string>()

export default defineConfig(async (env) =>
  mergeConfig(typeof appConfig === "function" ? await appConfig(env) : appConfig, {
    plugins: [
      {
        name: "vector-css-ties",
        configureServer(server: import("vite").ViteDevServer) {
          server.middlewares.use("/__css-ties", (request, response) => {
            if (request.method === "GET") return void response.end(JSON.stringify(sheets()))
            const chunks: Buffer[] = []
            request.on("data", (chunk: Buffer) => chunks.push(chunk))
            request.on("end", () => {
              for (const tie of JSON.parse(Buffer.concat(chunks).toString()) as unknown[]) {
                const line = JSON.stringify(tie)
                if (seen.has(line)) continue
                seen.add(line)
                appendFileSync(process.env.CSS_TIES ?? "css-ties.jsonl", `${line}\n`)
              }
              response.end()
            })
          })
        },
        transformIndexHtml: () => [{ tag: "script", children: `(${watch})()`, injectTo: "body" as const }],
      },
    ],
  }),
)

/** Runs in the page. */
function watch() {
  type Rule = {
    file: string
    loose: boolean
    selector: string
    strength: string
    style: CSSStyleDeclaration
    when: string[]
  }

  const split = (list: string) => {
    const parts = [""]
    let depth = 0
    let quote = ""
    for (const char of list) {
      if (quote) quote = char === quote ? "" : quote
      else if (char === '"' || char === "'") quote = char
      else if ("([".includes(char)) depth++
      else if (")]".includes(char)) depth--
      if (char === "," && !depth && !quote) parts.push("")
      else parts[parts.length - 1] += char
    }
    return parts.map((part) => part.trim())
  }
  // Ids, then classes with attributes and pseudo-classes, then elements with pseudo-elements.
  const strength = (selector: string): [number, number, number] => {
    const total: [number, number, number] = [0, 0, 0]
    const add = (value: [number, number, number]) => value.forEach((count, at) => (total[at]! += count))
    let rest = selector
    while (rest) {
      const attribute = /^\[(?:"[^"]*"|'[^']*'|[^\]])*\]/.exec(rest)
      const inner = /^:(is|not|has|where|nth-child|nth-last-child)\(/.exec(rest)
      if (attribute) {
        total[1]++
        rest = rest.slice(attribute[0].length)
        continue
      }
      if (inner) {
        let end = inner[0].length
        for (let depth = 1; depth && end < rest.length; end++)
          depth += rest[end] === "(" ? 1 : rest[end] === ")" ? -1 : 0
        const body = rest.slice(inner[0].length, end - 1)
        if (inner[1]!.startsWith("nth")) total[1]++
        else if (inner[1] !== "where")
          add(
            split(body)
              .map(strength)
              .sort((a, b) => b[0] - a[0] || b[1] - a[1] || b[2] - a[2])[0]!,
          )
        rest = rest.slice(end)
        continue
      }
      const token = /^(::[\w-]+(?:\([^)]*\))?|:[\w-]+(?:\([^)]*\))?|#[\w-]+|\.[\w-]+|[a-z][\w-]*|.)/is.exec(rest)![0]
      if (token.startsWith("#")) total[0]++
      else if (token.startsWith("::") || /^[a-z]/i.test(token)) total[2]++
      else if (/^[.:]/.test(token) && token.length > 1) total[1]++
      rest = rest.slice(token.length)
    }
    return total
  }

  const rules: Rule[] = []
  const read = (list: CSSRuleList, file: { file: string; loose: boolean }, when: string[]) => {
    for (const rule of list) {
      if (rule instanceof CSSStyleRule)
        for (const selector of split(rule.selectorText)) {
          // The part after "::" is another box: it only meets rules for the same one.
          rules.push({ ...file, selector, strength: strength(selector).join(), style: rule.style, when })
        }
      if (rule instanceof CSSMediaRule) read(rule.cssRules, file, [...when, rule.media.mediaText])
    }
  }

  const sent = new Set<string>()
  const check = () => {
    const met = new Map<Element, Map<string, Rule[]>>()
    for (const rule of rules) {
      if (!rule.when.every((media) => matchMedia(media).matches)) continue
      const box = /::[\w-]+(\([^)]*\))?$/.exec(rule.selector)?.[0] ?? ""
      const found = document.querySelectorAll(rule.selector.slice(0, rule.selector.length - box.length) || "*")
      for (const element of found) {
        const boxes = met.get(element) ?? new Map<string, Rule[]>()
        met.set(element, boxes)
        boxes.set(box, [...(boxes.get(box) ?? []), rule])
      }
    }
    const ties: unknown[] = []
    for (const boxes of met.values())
      for (const [box, group] of boxes) {
        const best = new Map<string, Rule[]>()
        const rank = (rule: Rule, property: string) => {
          const [a, b, c] = rule.strength.split(",").map(Number)
          return (rule.style.getPropertyPriority(property) ? 1e9 : 0) + a! * 1e6 + b! * 1e3 + c!
        }
        for (const rule of group)
          for (const property of rule.style) {
            const top = best.get(property)
            const by = top ? rank(rule, property) - rank(top[0]!, property) : 1
            if (by > 0) best.set(property, [rule])
            else if (by === 0) top!.push(rule)
          }
        const pairs = new Map<string, string[]>()
        for (const [property, top] of best)
          for (const [at, one] of top.entries())
            for (const two of top.slice(at + 1)) {
              const values = [one, two].map((rule) => rule.style.getPropertyValue(property))
              if (one.file === two.file || values[0] === values[1]) continue
              const key = JSON.stringify([one, two].map((rule) => [rule.file, rule.loose, rule.selector]))
              pairs.set(key, [...(pairs.get(key) ?? []), `${property}: ${values.join(" | ")}`])
            }
        for (const [key, properties] of pairs) {
          const tie = { rules: JSON.parse(key), box, properties: properties.sort() }
          const text = JSON.stringify(tie)
          if (!sent.has(text)) ties.push(tie)
          sent.add(text)
        }
      }
    if (ties.length) void fetch("/__css-ties", { method: "POST", body: JSON.stringify(ties), keepalive: true })
  }

  void fetch("/__css-ties")
    .then((response) => response.json())
    .then((sheets: { file: string; loose: boolean; css: string }[]) => {
      for (const { css, ...file } of sheets) {
        const sheet = new CSSStyleSheet()
        sheet.replaceSync(css)
        read(sheet.cssRules, file, [])
      }
      let dirty = true
      new MutationObserver(() => (dirty = true)).observe(document, { subtree: true, childList: true, attributes: true })
      setInterval(() => {
        if (!dirty) return
        dirty = false
        check()
      }, 400)
    })
}
