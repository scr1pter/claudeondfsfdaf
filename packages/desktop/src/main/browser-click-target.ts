// What a click on a selector would press, as the page names it. The engine
// asks again before a click on an external page whose target reads like a
// release, payment or settings action (`Promote`, `Instant Rollback`, `Save`).
// A positional selector such as `div[role=dialog] button:last-child` says
// nothing about that, so the engine reads the element's own name from here
// before it decides. A click on an icon or span inside a button presses the
// button, so the nearest clickable ancestor's name counts too. Names are read
// as observe reads them (aria-label, aria-labelledby, an image's alt, title),
// and a field's value counts only for a button-like input: what a text or
// password field holds is never a name.
//
// With `split`, the names come apart, a line break between them, and the
// control's text comes in runs, one for each piece of text in it. The engine
// asks for a command (Post, Grant access) wherever a name or a run begins, so a
// title, an image's alt or an icon's ligature ahead of the visible word is not
// what the element's name starts with.
//
// It is stringified into the injected page script, like isCredentialField, so
// it must stay a self-contained function with no imports or closure references.
export function clickTargetLabel(element: Element, split = false) {
  const control =
    element.closest(
      'button, a, summary, label, [role="button"], [role="link"], [role="menuitem"], [role="tab"], [role="option"], [role="switch"], [role="checkbox"], input[type="submit"], input[type="button"], input[type="reset"], input[type="image"]',
    ) ?? element
  const text = (node: Element | null) => (node ? ((node as HTMLElement).innerText ?? node.textContent) : null)
  const runs = (node: Node): string[] =>
    Array.from(node.childNodes).flatMap((child) =>
      child.nodeType === Node.TEXT_NODE ? [child.textContent ?? ""] : runs(child),
    )
  const names = (control === element ? [element] : [control, element]).flatMap((node) => {
    const root = node.getRootNode() as Document | ShadowRoot
    const type = (node.getAttribute("type") ?? "").toLowerCase()
    const button = node.localName === "input" && ["submit", "button", "reset"].includes(type)
    return [
      node.getAttribute("aria-label"),
      ...(node.getAttribute("aria-labelledby") ?? "")
        .split(/\s+/)
        .filter(Boolean)
        .map((id) => text(root.getElementById?.(id) ?? node.ownerDocument.getElementById(id))),
      node.getAttribute("alt"),
      ...Array.from(node.querySelectorAll("img[alt], input[type='image'][alt]")).map((image) =>
        image.getAttribute("alt"),
      ),
      node.getAttribute("title"),
      button ? (node as HTMLInputElement).value : null,
      // The runs of an element inside the control are the control's own already.
      ...(split ? (node === control ? runs(node) : []) : [text(node)]),
    ]
  })
  return names
    .filter((name): name is string => typeof name === "string" && name.trim() !== "")
    .map((name) => name.replace(/\s+/g, " ").trim())
    .join(split ? "\n" : " ")
    .slice(0, 300)
}

// Whether the page marks the element as part of a cookie banner: by its own
// id, class or tag, or by those of an element around it, out of an open shadow
// root too (`#onetrust-accept-btn-handler`, `.cc-btn` in `.cc-window`,
// `#CybotCookiebotDialog`, Usercentrics' `#usercentrics-root`). The engine lets
// a bare Accept or Allow there go unasked, so this reads the page alone, never
// the selector the model wrote. The body and the root element are no mark, as
// a page marks them (`cookie-banner-open`) while a banner shows over all of it,
// an OAuth consent screen's Allow included, and neither is "consent", as that
// screen is one.
//
// It is stringified into the injected page script like clickTargetLabel.
export function inCookieBanner(element: Element) {
  const marked = (node: Element | null): boolean =>
    node !== null &&
    node.localName !== "body" &&
    node.localName !== "html" &&
    (/cookie|onetrust|didomi|usercentrics|\bcc-(?:window|banner|allow|accept|btn)/i.test(
      `${node.localName} ${node.id} ${node.getAttribute("class") ?? ""}`,
    ) ||
      marked(node.parentElement ?? (node.getRootNode() as ShadowRoot).host ?? null))
  return marked(element)
}
