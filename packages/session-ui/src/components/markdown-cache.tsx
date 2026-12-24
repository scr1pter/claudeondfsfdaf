import { checksum } from "@vectordevai/core/util/encode"
import DOMPurify from "dompurify"
import { looksSimple } from "./markdown-guard"
import { networkAttributes, networkStyle, networkTags, neutralizeNetworkMarkup } from "./markdown-network"
import { project } from "./markdown-stream"

export type MarkdownCacheEntry = {
  raw: string
  hash: string
  html: string
}

const max = 200
const cache = new Map<string, MarkdownCacheEntry>()
// A message has no control to press: its words can be anyone's, and a button in a form would load the app again.
const controls = ["button", "dialog", "form", "label", "optgroup", "option", "select", "textarea"]
const config = {
  USE_PROFILES: { html: true, mathMl: true },
  SANITIZE_NAMED_PROPS: true,
  FORBID_TAGS: ["style", ...controls, ...networkTags],
  FORBID_ATTR: [...networkAttributes],
  FORBID_CONTENTS: ["style", "script"],
  ADD_TAGS: ["svg", "path"],
  ADD_ATTR: ["d", "viewBox", "preserveAspectRatio", "xmlns", "target"],
}

if (typeof window !== "undefined" && DOMPurify.isSupported) {
  DOMPurify.addHook("afterSanitizeAttributes", (node: Element) => {
    for (const attribute of Array.from(node.attributes)) {
      const name = attribute.name.toLowerCase()
      if (
        networkAttributes.has(name) ||
        (name === "href" && !(node instanceof HTMLAnchorElement)) ||
        (name === "style" && networkStyle.test(attribute.value))
      ) {
        node.removeAttribute(attribute.name)
      }
    }

    if (!(node instanceof HTMLAnchorElement)) return
    const href = node.getAttribute("href")
    if (!href) return

    try {
      const url = new URL(href, document.baseURI)
      if (url.protocol !== "http:" && url.protocol !== "https:" && !href.startsWith("#")) {
        node.removeAttribute("href")
        node.removeAttribute("target")
        node.removeAttribute("rel")
        return
      }
    } catch {
      node.removeAttribute("href")
      node.removeAttribute("target")
      node.removeAttribute("rel")
      return
    }

    const rel = node.getAttribute("rel") ?? ""
    const set = new Set(rel.split(/\s+/).filter(Boolean))
    set.add("noopener")
    set.add("noreferrer")
    node.setAttribute("rel", Array.from(set).join(" "))
    if (!href.startsWith("#")) node.setAttribute("target", "_blank")
  })
}

export function sanitizeMarkdown(html: string) {
  if (!DOMPurify.isSupported) return ""
  return DOMPurify.sanitize(neutralizeNetworkMarkup(html), config)
}

export function getCachedMarkdown(key: string) {
  return cache.get(key)
}

export function touchCachedMarkdown(key: string, value: MarkdownCacheEntry) {
  cache.delete(key)
  cache.set(key, value)

  if (cache.size <= max) return

  const first = cache.keys().next().value
  if (!first) return
  cache.delete(first)
}

export async function preloadMarkdown(
  text: string,
  cacheKey: string,
  parser: { parse(text: string): string | Promise<string> },
) {
  // Anything else is tried out first, when it is opened (markdown-gate.ts).
  if (!looksSimple(text)) return
  await Promise.all(
    project(undefined, text, false).blocks.map(async (block, index) => {
      if (block.mode === "code") return
      const key = `${cacheKey}:${index}:${block.mode}`
      const cached = getCachedMarkdown(key)
      if (cached?.raw === block.raw) {
        touchCachedMarkdown(key, cached)
        return
      }
      const hash = checksum(block.raw)
      if (!hash) return
      touchCachedMarkdown(key, {
        raw: block.raw,
        hash,
        html: sanitizeMarkdown(await Promise.resolve(parser.parse(block.src))),
      })
    }),
  )
}
