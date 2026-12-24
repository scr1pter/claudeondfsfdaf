/**
 * Finds a control of a board the way a story names it: by its accessible name or its words, or any element by a CSS
 * selector (a name with "[", "." or "#", or one that starts with a tag). "aside >> Approve" looks inside the first aside.
 */
export function findControl(
  root: ParentNode,
  name: string,
  shown: (element: HTMLElement) => boolean,
): HTMLElement | undefined {
  const [scope, inner] = name.split(" >> ")
  if (inner) {
    const area = Array.from(root.querySelectorAll<HTMLElement>(scope!)).find(shown)
    return area && findControl(area, inner, shown)
  }
  const all = Array.from(root.querySelectorAll<HTMLElement>("button,a,input,textarea,select,[role]")).filter(shown)
  return (
    all.find((item) => item.getAttribute("aria-label") === name) ??
    all.find((item) => words(item) === name) ??
    all.find((item) => item.title === name) ??
    all.find((item) => item.getAttribute("aria-label")?.startsWith(name) || words(item).startsWith(name)) ??
    select(root, name, shown)
  )
}

const words = (item: HTMLElement) => (item.textContent ?? "").replace(/\s+/g, " ").trim()

function select(root: ParentNode, selector: string, shown: (element: HTMLElement) => boolean) {
  if (!/^(?:[.#[]|(?:main|aside|nav|section|dialog|button|input|textarea|ul|li|div)\b)/.test(selector)) return
  return Array.from(root.querySelectorAll<HTMLElement>(selector)).find(shown)
}
