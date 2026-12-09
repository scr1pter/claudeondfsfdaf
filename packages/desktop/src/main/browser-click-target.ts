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
// With `split`, the names come apart, a line break between them, and so do the
// icons and marks the control's text starts with, ahead of the rest of that
// text in one piece. The engine asks for a command (Post, Grant access)
// wherever one of these begins, so a title, an image's alt or an icon's
// ligature ahead of the visible word is not what the element's name starts
// with. Ordinary text is never split: a count or a heading in a span of its own
// ahead of the rest (1 comment, Politics Grant funding cut) and a screen
// reader's title after it (Continue reading "Share your story") only open a
// page.
//
// It is stringified into the injected page script, like isCredentialField, so
// it must stay a self-contained function with no imports or closure references.
export function clickTargetLabel(element: Element, split = false) {
  const control =
    element.closest(
      'button, a, summary, label, [role="button"], [role="link"], [role="menuitem"], [role="tab"], [role="option"], [role="switch"], [role="checkbox"], input[type="submit"], input[type="button"], input[type="reset"], input[type="image"]',
    ) ?? element
  const text = (node: Element | null) => (node ? ((node as HTMLElement).innerText ?? node.textContent) : null)
  const runs = (node: Node): Text[] =>
    Array.from(node.childNodes).flatMap((child) => (child.nodeType === Node.TEXT_NODE ? [child as Text] : runs(child)))
  // A run of the text that a command may follow: no count, and either symbols alone (a check mark, an emoji), an icon
  // font's ligature in an element of its own (`edit_note`), or what the page draws, shows as a key or hides from screen
  // readers inside the control (an svg's title, a <kbd>, `aria-hidden`).
  const mark = (run: Text) => {
    const value = run.data.trim()
    const drawn = run.parentElement?.closest('svg, kbd, [aria-hidden="true"]')
    return (
      !/\p{N}/u.test(value) &&
      (!/\p{L}/u.test(value) ||
        (run.parentNode !== control && /^[a-z]+(?:_[a-z]+)*$/.test(value)) ||
        (drawn !== control && control.contains(drawn ?? null)))
    )
  }
  // The control's text, split: the icons and marks it starts with apart, then the rest in one piece.
  const pieces = (node: Element) => {
    const all = runs(node).filter((run) => run.data.trim() !== "")
    const lead = all.findIndex((run) => !mark(run))
    const marks = lead === -1 ? all : all.slice(0, lead)
    return [...marks.map((run) => run.data), all.slice(marks.length).reduce((rest, run) => rest + run.data, "")]
  }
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
      // The text of an element inside the control is the control's own already.
      ...(split ? (node === control ? pieces(node) : []) : [text(node)]),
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
