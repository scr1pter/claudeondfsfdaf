import { describe, expect, test } from "bun:test"
import { GlobalRegistrator } from "@happy-dom/global-registrator"
import { clickTargetLabel, inCookieBanner } from "./browser-click-target"

// Against happy-dom (a DOM for tests), the way the page runs it: serialized with toString() and rebuilt with no access
// to this module, so a function that read anything from module scope would fail.
GlobalRegistrator.register({ url: "https://dashboard.example/projects" })

const label = new Function(`return (${clickTargetLabel.toString()})`)() as typeof clickTargetLabel
const banner = new Function(`return (${inCookieBanner.toString()})`)() as typeof inCookieBanner

const page = (html: string) => {
  document.body.innerHTML = html
}
const byId = (id: string) => document.getElementById(id)!

describe("clickTargetLabel", () => {
  test("names what a positional selector would press", () => {
    page(`<button id="promote">Promote</button>
      <button id="rollback"><span id="inside"></span>Instant Rollback</button>
      <button id="more"><svg id="icon" aria-label="More"></svg>Instant Rollback</button>`)
    expect(label(byId("promote"))).toBe("Promote")
    expect(label(byId("inside"))).toBe("Instant Rollback")
    expect(label(byId("icon"))).toContain("Instant Rollback")
  })

  test("reads an icon button's accessible name and a submit input's value", () => {
    page(`<button id="delete" aria-label="Delete project"></button><input id="save" type="submit" value="Save">`)
    expect(label(byId("delete"))).toContain("Delete project")
    expect(label(byId("save"))).toBe("Save")
  })

  test("reads a name given by aria-labelledby, in the document or the button's own shadow root", () => {
    page(`<button id="icon" aria-labelledby="tip"><svg></svg></button>
      <span id="tip" role="tooltip">Delete repository</span>
      <div id="host"></div>`)
    expect(label(byId("icon"))).toBe("Delete repository")
    const shadow = byId("host").attachShadow({ mode: "open" })
    shadow.innerHTML = `<button id="inner" aria-labelledby="inner-tip"></button><span id="inner-tip">Remove member</span>`
    expect(label(shadow.getElementById("inner")!)).toBe("Remove member")
  })

  test("reads an image's alt, inside a button or as an image input", () => {
    page(`<button id="remove"><img src="x.png" alt="Remove member"></button>
      <input id="pay" type="image" src="pay.png" alt="Pay now">`)
    expect(label(byId("remove"))).toBe("Remove member")
    expect(label(byId("pay"))).toBe("Pay now")
  })

  test("never puts what a text or password field holds into the label", () => {
    page(`<input id="secret" type="password" value="sk_live_abcdefghijklmnop">
      <input id="search" type="text" value="how to delete my account">
      <label id="wrap">Search <input id="wrapped" value="delete everything"></label>`)
    expect(label(byId("secret"))).toBe("")
    expect(label(byId("search"))).toBe("")
    expect(label(byId("wrapped"))).toBe("Search")
  })
})

describe("clickTargetLabel, split", () => {
  test("gives each name and each run of the text apart, so a title, an image or an icon ahead of the text is no start", () => {
    page(`<button id="comment" title="Ctrl+Enter">Comment</button>
      <button id="post"><img src="plane.png" alt="paper plane">Post</button>
      <button id="ligature"><span class="material-icons">edit_note</span> Post</button>
      <button id="grant"><span id="mark">✓</span> Grant access</button>`)
    expect(label(byId("comment"))).toBe("Ctrl+Enter Comment")
    expect(label(byId("comment"), true).split("\n")).toEqual(["Ctrl+Enter", "Comment"])
    expect(label(byId("post"), true).split("\n")).toEqual(["paper plane", "Post"])
    expect(label(byId("ligature"), true).split("\n")).toEqual(["edit_note", "Post"])
    // A click on the mark inside the button: the button's runs already hold the mark's text.
    expect(label(byId("mark"), true).split("\n")).toEqual(["✓", "Grant access"])
  })
})

describe("inCookieBanner", () => {
  test("reads the page's own marks on the element and on the elements around it, out of a shadow root too", () => {
    page(`<div id="onetrust-banner-sdk"><div><button id="inside">Accept</button></div></div>
      <button id="onetrust-accept-btn-handler">Accept</button>
      <div class="cc-window"><a id="allow-cookies" class="cc-btn">Allow</a></div>
      <div id="usercentrics-root"></div>`)
    expect(banner(byId("inside"))).toBe(true)
    expect(banner(byId("onetrust-accept-btn-handler"))).toBe(true)
    expect(banner(byId("allow-cookies"))).toBe(true)
    const shadow = byId("usercentrics-root").attachShadow({ mode: "open" })
    shadow.innerHTML = `<div><button id="accept">Accept</button></div>`
    expect(banner(shadow.getElementById("accept")!)).toBe(true)
  })

  test("an OAuth consent screen's Allow is no cookie banner's, even while the page marks its body for one", () => {
    page(`<form id="consent" class="oauth-consent"><button id="allow" class="primary">Allow</button></form>`)
    expect(banner(byId("allow"))).toBe(false)
    document.body.className = "cookie-banner-open"
    document.documentElement.className = "has-cookie-notice"
    expect(banner(byId("allow"))).toBe(false)
    document.body.className = ""
    document.documentElement.className = ""
  })
})
