import { checksum } from "@vectordevai/core/util/encode"
import DOMPurify from "dompurify"
import { looksSimple } from "./markdown-guard"
import { STYLE } from "./markdown-limits"
import { networkAttributes, networkStyle, networkTags, neutralizeNetworkMarkup } from "./markdown-network"
import { project } from "./markdown-stream"

export type MarkdownCacheEntry = {
  raw: string
  hash: string
  html: string
}

// In characters: a long answer has many small blocks, and all of them are asked for at each step it grows by.
const max = 8_000_000
const cache = new Map<string, MarkdownCacheEntry>()
const kept = { size: 0 }
// Its words can be anyone's, so rendered HTML has no control to press and nothing the app knows its own parts by.
const controls = ["button", "dialog", "form", "label", "optgroup", "option", "select", "textarea"]
const config = {
  USE_PROFILES: { html: true, mathMl: true },
  SANITIZE_NAMED_PROPS: true,
  ALLOW_DATA_ATTR: false,
  ALLOW_ARIA_ATTR: false,
  FORBID_TAGS: ["style", ...controls, ...networkTags],
  FORBID_ATTR: ["role", ...networkAttributes],
  FORBID_CONTENTS: ["style", "script"],
  ADD_TAGS: ["svg", "path"],
  ADD_ATTR: ["d", "viewBox", "preserveAspectRatio", "xmlns", "target", "aria-hidden"],
}
// Any other class or style could lay a part of a message over the app. KaTeX moves a sign inside its own line.
const place = /^(?:position\s*:\s*relative$|(?:top|bottom|left)\s*:)/i
// The renderer's own classes, then all that katex.css draws.
const classes = new Set(
  `external-link shiki Vector line
  accent accent-body accent-full amsrm angl anglpad arraycolsep base boldsymbol boxpad brace-center brace-left
  brace-right cancel-lap cancel-pad cd-arrow-pad cd-label-left cd-label-right cd-vert-arrow clap col-align-c
  col-align-l col-align-r delim-size1 delim-size4 delimcenter delimsizing eqn-num fbox fcolorbox fix fleqn
  fontsize-ensurer frac-line halfarrow-left halfarrow-right hbox hdashline hide-tail hline inner katex
  katex-display katex-html katex-mathml katex-version large-op leqno llap mainrm mathbb mathbf mathboldfrak
  mathboldsf mathcal mathfrak mathit mathitsf mathnormal mathrm mathscr mathsf mathsfit mathtt mfrac mml-eqn-num
  mover mspace msupsub mtable mtr-glue mult munder newline nulldelimiter op-limits op-symbol overlay overline
  overline-line pstrut rlap root rule sizing small-op sout sqrt stretchy strut svg-align tag textbb textbf
  textboldfrak textboldsf textfrak textit textitsf textrm textscr textsf texttt thinbox underline underline-line
  vbox vertical-separator vlist vlist-r vlist-s vlist-t vlist-t2 x-arrow x-arrow-pad`.split(/\s+/),
)
const numbered = /^(?:language-\S+|(?:reset-)?size\d+)$/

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
    keep(node, "style", ";", (line) => !line || STYLE.test(line) || place.test(line))
    keep(node, "class", " ", (name) => !name || classes.has(name) || numbered.test(name))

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

function keep(node: Element, name: string, mark: string, allowed: (part: string) => boolean) {
  const value = node.getAttribute(name)
  if (!value) return
  const parts = value.split(mark).filter((part) => allowed(part.trim()))
  if (parts.length < value.split(mark).length) node.setAttribute(name, parts.join(mark))
}

export function sanitizeMarkdown(html: string) {
  if (!DOMPurify.isSupported) return ""
  return DOMPurify.sanitize(neutralizeNetworkMarkup(html), config)
}

export function getCachedMarkdown(key: string) {
  return cache.get(key)
}

export function touchCachedMarkdown(key: string, value: MarkdownCacheEntry) {
  forget(key)
  cache.set(key, value)
  kept.size += value.raw.length + value.html.length

  for (const first of cache.keys()) {
    if (kept.size <= max || first === key) return
    forget(first)
  }
}

function forget(key: string) {
  const value = cache.get(key)
  if (!value) return
  cache.delete(key)
  kept.size -= value.raw.length + value.html.length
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
