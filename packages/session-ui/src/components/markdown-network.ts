// The first pass over rendered HTML, on its text alone, so that a worker can run it too (markdown-trial.worker.ts).
export const networkTags = [
  "audio",
  "base",
  "embed",
  "frame",
  "iframe",
  "img",
  "input",
  "link",
  "meta",
  "object",
  "picture",
  "source",
  "track",
  "video",
]
export const networkAttributes = new Set([
  "action",
  "background",
  "data",
  "formaction",
  "manifest",
  "ping",
  "poster",
  "src",
  "srcdoc",
  "srcset",
  "xlink:href",
])
// KaTeX lays out math and Shiki colours code with inline styles, so styles stay. A style that could load anything
// (url(), image-set(), src(), @import, legacy expression()) or hide such a call behind a CSS escape is removed.
export const networkStyle = /url\s*\(|image-set|image\s*\(|src\s*\(|@import|expression\s*\(|\\/i
const networkTagPattern = new RegExp(`<\\s*\\/?\\s*(?:${networkTags.join("|")})\\b(?:[^>"']|"[^"]*"|'[^']*')*>`, "gi")
const openingTagPattern = /<\s*([a-z][\w:-]*)\b(?:[^>"']|"[^"]*"|'[^']*')*>/gi
const networkAttributePattern = new RegExp(
  `\\s+(?:${[...networkAttributes].map((name) => name.replace(":", "\\s*:\\s*")).join("|")})\\s*=\\s*(?:"[^"]*"|'[^']*'|[^\\s>]+)`,
  "gi",
)
const hrefAttributePattern = /\s+(?:href|xlink\s*:\s*href)\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi
const styleAttributePattern = /\s+style\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi
export function neutralizeNetworkMarkup(html: string) {
  return html.replace(networkTagPattern, "").replace(openingTagPattern, (tag, name: string) => {
    const withoutNetworkAttributes = tag
      .replace(networkAttributePattern, "")
      .replace(styleAttributePattern, (attribute, value: string) => (networkStyle.test(value) ? "" : attribute))
    return name.toLowerCase() === "a"
      ? withoutNetworkAttributes
      : withoutNetworkAttributes.replace(hrefAttributePattern, "")
  })
}
