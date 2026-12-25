import { expect, test, type Page } from "@playwright/test"
import { isCredentialField } from "../../../../desktop/src/main/browser-credential-field"
import {
  componentOf,
  coverFields,
  holdTarget,
  installPicker,
  moveTo,
  pointAt,
  readPicked,
  stopPicker,
  uncoverFields,
  type Clip,
  type PageComponent,
  type PageElement,
  type PageTarget,
} from "../../../../desktop/src/main/preview-picker-page"

// What the desktop runs inside a page while the user picks an element in Preview (preview-picker-page.ts), in a real
// Chromium page and in an isolated JavaScript world, as Electron runs it: pages with a strict content security policy,
// frames, shadow roots, zoom and scrolling. No engine and no app take part, so this uses Playwright's own test.

const SITE = "http://page.test"
const POLICY =
  "default-src 'none'; style-src 'nonce-x'; frame-src *; base-uri 'none'; require-trusted-types-for 'script'"

async function open(page: Page, body: string, options: { head?: string; pages?: Record<string, string> } = {}) {
  const pages: Record<string, string> = { "http://page.test/shop": body, ...options.pages }
  await page.route("**/*", (route) => {
    const found =
      pages[
        route
          .request()
          .url()
          .replace(/[?#].*$/, "")
      ]
    if (found === undefined) return route.abort()
    return route.fulfill({
      contentType: "text/html",
      headers: { "content-security-policy": POLICY },
      body: `<!doctype html><title>Shop</title><style nonce="x">body{margin:0;font:16px/20px sans-serif}${options.head ?? ""}</style>${found}`,
    })
  })
  await page.setViewportSize({ width: 800, height: 600 })
  await page.goto(`${SITE}/shop?token=abc#part`)
  const cdp = await page.context().newCDPSession(page)
  const frame = (await cdp.send("Page.getFrameTree")).frameTree.frame.id
  const world = (await cdp.send("Page.createIsolatedWorld", { frameId: frame, worldName: "vector-picker" }))
    .executionContextId
  const evaluate = async <T>(contextId: number | undefined, fn: unknown, args: unknown[]) => {
    const given = args.map((arg) => `, ${typeof arg === "function" ? arg.toString() : JSON.stringify(arg)}`).join("")
    const done = await cdp.send("Runtime.evaluate", {
      expression: `(${String(fn)})(window${given})`,
      contextId,
      returnByValue: true,
      awaitPromise: true,
    })
    if (done.exceptionDetails)
      throw new Error(done.exceptionDetails.exception?.description ?? done.exceptionDetails.text)
    return done.result.value as T
  }
  const run = <T>(fn: unknown, ...args: unknown[]) => evaluate<T>(world, fn, args)
  expect(await run(installPicker, isCredentialField)).toBe(true)
  return {
    run,
    at: (x: number, y: number) => run<PageTarget | undefined>(pointAt, x, y),
    move: (way: string) => run<PageTarget | undefined>(moveTo, way),
    read: () => run<PageElement>(readPicked),
    component: async () =>
      evaluate<PageComponent | undefined>(undefined, componentOf, [(await run<PageElement>(readPicked)).path]),
    /** How many elements of the page carry Vector's outline. */
    outlines: () => page.locator('html > div[popover="manual"][aria-hidden="true"]').count(),
  }
}

const centre = async (page: Page, selector: string) => {
  const box = (await page.locator(selector).boundingBox())!
  return [box.x + box.width / 2, box.y + box.height / 2] as const
}
const named = (list: { name: string; value: string }[], name: string) => list.find((item) => item.name === name)?.value

test("points at an element on a page with a strict policy, reads it and leaves nothing behind", async ({ page }) => {
  const picker = await open(
    page,
    `<main><button id="buy" class="cta css-1x2y3z" data-user="u_42" onclick="alert(1)">Buy <b>now</b></button></main>`,
    { head: ".cta{display:flex;padding:8px 16px;margin:20px;color:rgb(255,0,0);border-radius:6px}" },
  )
  await page.evaluate(() =>
    document.querySelector("#buy")!.addEventListener("click", () => {
      document.title = "clicked"
    }),
  )
  expect(await picker.at(...(await centre(page, "#buy b")))).toMatchObject({ label: "b", secret: false })
  expect((await picker.move("parent"))?.label).toBe("button#buy")
  expect(await picker.outlines()).toBe(1)
  await picker.move("parent")
  await picker.move("child")
  const read = await picker.read()
  // The address without its query and fragment.
  expect(read.page).toBe(`${SITE}/shop`)
  expect(read.title).toBe("Shop")
  expect(read.path).toEqual([{ kind: "element", selector: "#buy" }])
  // As the page lays it out: the parts of a flex box are lines of their own.
  expect(read.text).toBe("Buy\nnow")
  expect(read.attributes).toEqual([
    { name: "id", value: "buy" },
    { name: "class", value: "cta css-1x2y3z" },
  ])
  expect(named(read.styles, "display")).toBe("flex")
  expect(named(read.styles, "padding")).toBe("8px 16px")
  expect(named(read.styles, "color")).toBe("rgb(255, 0, 0)")
  // Styles that say nothing are left out.
  expect(named(read.styles, "transform")).toBeUndefined()
  // No handler and none of the page's own data.
  expect(read.html).not.toContain("onclick")
  expect(read.html).not.toContain("u_42")
  // The page's own click does not run, though it is a real one.
  await page.mouse.click(...(await centre(page, "#buy")))
  expect(await page.title()).toBe("Shop")
  await picker.run(stopPicker)
  expect(await picker.outlines()).toBe(0)
  await page.mouse.click(...(await centre(page, "#buy")))
  expect(await page.title()).toBe("clicked")
})

test("the outline is drawn on the element, scrolled, transformed and zoomed", async ({ page }) => {
  const picker = await open(
    page,
    `<div class="tall"></div><div class="scaled"><p id="deep">Deep</p></div><div class="tall"></div>`,
    {
      head: "html{zoom:1.25}.tall{height:900px}.scaled{transform:scale(1.5);transform-origin:0 0;width:200px}#deep{margin:0;height:40px;background:#fff}",
    },
  )
  await page.locator("#deep").scrollIntoViewIfNeeded()
  await page.mouse.wheel(0, 40)
  await page.waitForTimeout(200)
  const box = (await page.locator("#deep").boundingBox())!
  const target = await picker.at(box.x + box.width / 2, box.y + box.height / 2)
  expect(target?.label).toBe("p#deep")
  expect(target?.width).toBe(Math.round(box.width))
  const read = await picker.read()
  expect(Math.abs(read.box.x - box.x)).toBeLessThanOrEqual(1)
  expect(Math.abs(read.box.y - box.y)).toBeLessThanOrEqual(1)
  expect(Math.abs(read.box.height - box.height)).toBeLessThanOrEqual(1)
  expect(read.viewport.scrollY).toBeGreaterThan(0)
  await outlined(page, (await page.locator("#deep").boundingBox())!)
  // It follows the page as it scrolls, with the pointer still.
  await page.mouse.wheel(0, 30)
  await page.waitForTimeout(200)
  await outlined(page, (await page.locator("#deep").boundingBox())!)
})

// Where a colour is in a picture: its first and last column and row, and how many pixels have it.
async function painted(page: Page, picture: Buffer, colour: readonly [number, number, number]) {
  const reader = await page.context().newPage()
  const found = await reader.evaluate(
    async ([url, red, green, blue]) => {
      const image = new Image()
      image.src = url
      await image.decode()
      const canvas = document.createElement("canvas")
      canvas.width = image.width
      canvas.height = image.height
      const context = canvas.getContext("2d")!
      context.drawImage(image, 0, 0)
      const pixels = context.getImageData(0, 0, image.width, image.height).data
      const at = Array.from({ length: pixels.length / 4 }, (_, index) => index).filter(
        (index) =>
          Math.abs(pixels[index * 4]! - red) < 6 &&
          Math.abs(pixels[index * 4 + 1]! - green) < 6 &&
          Math.abs(pixels[index * 4 + 2]! - blue) < 6,
      )
      const xs = at.map((index) => index % image.width)
      const ys = at.map((index) => Math.floor(index / image.width))
      const least = (list: number[]) => list.reduce((a, b) => Math.min(a, b), Infinity)
      const most = (list: number[]) => list.reduce((a, b) => Math.max(a, b), -Infinity)
      return { count: at.length, box: [least(xs), least(ys), most(xs) + 1, most(ys) + 1] }
    },
    [`data:image/png;base64,${picture.toString("base64")}`, ...colour] as const,
  )
  await reader.close()
  return found
}
const PURPLE = [139, 108, 240] as const
// The outline is on this box of the screen, within two pixels: a border on a fraction of a pixel is drawn beside it.
async function outlined(page: Page, box: { x: number; y: number; width: number; height: number }) {
  await expect
    .poll(async () => {
      const found = (await painted(page, await page.screenshot(), PURPLE)).box
      const wanted = [box.x, box.y, box.x + box.width, box.y + box.height]
      return Math.max(...found.map((value, index) => Math.abs(value - wanted[index]!)))
    })
    .toBeLessThanOrEqual(2)
}
test("arrow keys walk to the parent, back to the child and along siblings, and scroll to what is off screen", async ({
  page,
}) => {
  const picker = await open(
    page,
    `<ul id="list"><li class="one">One</li><script type="x">1</script><li class="gone" hidden>Gone</li><li class="two"><i>T</i><em>wo</em></li><li class="far">Far</li></ul>`,
    { head: ".far{margin-top:2000px}" },
  )
  expect((await picker.at(...(await centre(page, ".two em"))))?.label).toBe("em")
  expect((await picker.move("parent"))?.label).toBe("li.two")
  expect((await picker.move("parent"))?.label).toBe("ul#list")
  // Down goes back the way it came up, not to the first child.
  expect((await picker.move("child"))?.label).toBe("li.two")
  expect((await picker.move("child"))?.label).toBe("em")
  expect((await picker.move("previous"))?.label).toBe("i")
  // The first of its siblings stays where it is.
  expect((await picker.move("previous"))?.label).toBe("i")
  await picker.move("parent")
  // What the page does not show is passed over.
  expect((await picker.move("previous"))?.label).toBe("li.one")
  await picker.move("next")
  expect((await picker.move("next"))?.label).toBe("li.far")
  expect(await page.evaluate(() => window.scrollY)).toBeGreaterThan(1_000)
  // The pointer has not moved, so nothing takes the keyboard's choice away.
  await page.waitForTimeout(100)
  expect((await picker.run<PageTarget>(holdTarget)).label).toBe("li.far")
})

test("with nothing pointed at, the keyboard starts on what has the focus, or the page's main part", async ({
  page,
}) => {
  const picker = await open(page, `<header>Top</header><main><button id="go">Go</button></main>`)
  expect((await picker.move("parent"))?.label).toBe("main")
  await picker.at(-1, -1)
  await page.locator("#go").focus()
  expect((await picker.move("child"))?.label).toBe("button#go")
})

test("reaches into frames of the page's own site and open shadow roots, and picks another site's frame whole", async ({
  page,
}) => {
  const picker = await open(
    page,
    `<shop-card id="card"><template shadowrootmode="open"><section class="inner"><button class="add">Add</button></section></template></shop-card>
     <iframe id="own" src="/inside"></iframe><iframe id="other" src="http://other.test/ad"></iframe>`,
    {
      head: "shop-card{display:block;height:80px}iframe{display:block;border:5px solid;padding:3px;width:300px;height:120px}#own{transform:scale(1.2);transform-origin:0 0;margin-bottom:40px}.inner{display:block}",
      pages: {
        [`${SITE}/inside`]: `<p class="note" style="margin:30px">Inside</p><a class="link" href="/go?session=1">Go</a>`,
        "http://other.test/ad": `<p>Ad with a secret</p>`,
      },
    },
  )
  await page.frameLocator("#other").locator("p").waitFor()
  const button = (await page.locator(".add").boundingBox())!
  expect((await picker.at(button.x + 5, button.y + 5))?.label).toBe("button.add")
  expect((await picker.read()).path).toEqual([
    { kind: "shadow", selector: "#card" },
    { kind: "element", selector: "button.add" },
  ])
  // Up from a shadow root is the element that holds it.
  await picker.move("parent")
  expect((await picker.move("parent"))?.label).toBe("shop-card#card")
  expect((await picker.read()).html).toContain('<template shadowrootmode="open">')

  const link = (await page.frameLocator("#own").locator(".link").boundingBox())!
  const target = await picker.at(link.x + link.width / 2, link.y + link.height / 2)
  expect(target?.label).toBe("a.link")
  const read = await picker.read()
  expect(read.path).toEqual([
    { kind: "frame", selector: "#own" },
    { kind: "element", selector: "a.link" },
  ])
  // Measured through the frame's border, padding and scale, as the browser itself measures it.
  expect(Math.abs(read.box.x - link.x)).toBeLessThanOrEqual(1)
  expect(Math.abs(read.box.y - link.y)).toBeLessThanOrEqual(1)
  expect(Math.abs(read.box.width - link.width)).toBeLessThanOrEqual(1)
  // An address in the page goes without its query too.
  expect(named(read.attributes, "href")).toBe("/go")
  await outlined(page, link)
  await picker.move("parent")
  expect((await picker.move("parent"))?.label).toBe("html")
  expect((await picker.move("parent"))?.label).toBe("iframe#own")

  const other = (await page.locator("#other").boundingBox())!
  expect((await picker.at(other.x + 60, other.y + 30))?.label).toBe("iframe#other")
  const frame = await picker.read()
  expect(JSON.stringify(frame)).not.toContain("secret")
  expect(await picker.run(coverFields)).toBeUndefined()
  await picker.run(uncoverFields)
})

test("never reads what is typed into fields, and refuses a password or card field", async ({ page }) => {
  const picker = await open(
    page,
    `<form id="pay" action="/pay?key=1"><label>Name <input id="name" name="who" value="Ada private"></label>
      <input id="pass" type="password" value="hunter2-private"><input id="card" autocomplete="cc-number" value="4242-private">
      <textarea id="note">note-private</textarea><select id="size"><option selected>Large-private</option></select>
      <div id="rich" contenteditable="true">rich-private</div><input type="hidden" name="csrf" value="csrf-private">
      <img name="getAttribute"><img name="children"><img name="localName"><input name="parentElement"></form>`,
  )
  expect(await picker.at(...(await centre(page, "#pass")))).toMatchObject({ label: "input#pass", secret: true })
  expect(await picker.read()).toBeUndefined()
  expect(await picker.at(...(await centre(page, "#card")))).toMatchObject({ secret: true })
  expect(await picker.read()).toBeUndefined()
  expect((await picker.at(...(await centre(page, "#name"))))?.secret).toBe(false)
  expect(JSON.stringify(await picker.read())).not.toContain("private")
  // The form around them, though its fields are named after the DOM's own properties.
  await picker.move("parent")
  expect((await picker.move("parent"))?.label).toBe("form#pay")
  const read = await picker.read()
  expect(JSON.stringify(read)).not.toContain("private")
  expect(read.html).toContain("left out")
  expect(read.html).toContain('action="/pay"')
  expect(named(read.attributes, "action")).toBe("/pay")
})

test("what stands in an editor was typed, whichever of its elements is pointed at", async ({ page }) => {
  const picker = await open(
    page,
    `<div id="rich" contenteditable="true"><p id="line">rich-private</p></div>
      <div id="box" role="textbox"><p id="part">box-private</p></div>
      <div id="otp" contenteditable="true"><p id="code">code-private</p></div>
      <iframe id="design" src="/design"></iframe><p id="own">Own words</p>`,
    { pages: { [`${SITE}/design`]: `<p id="note">design-private</p>` } },
  )
  await page.frameLocator("#design").locator("#note").waitFor()
  await page.evaluate(() => {
    ;(document.querySelector("#design") as HTMLIFrameElement).contentDocument!.designMode = "on"
  })
  for (const selector of ["#line", "#part"]) {
    expect(await picker.at(...(await centre(page, selector)))).toMatchObject({ label: `p${selector}`, secret: false })
    expect(JSON.stringify(await picker.read())).not.toContain("private")
  }
  const note = (await page.frameLocator("#design").locator("#note").boundingBox())!
  expect((await picker.at(note.x + 5, note.y + 5))?.label).toBe("p#note")
  expect(JSON.stringify(await picker.read())).not.toContain("private")
  // An editor for a code is refused as a code field is, and so is what stands in it.
  expect(await picker.at(...(await centre(page, "#code")))).toMatchObject({ label: "p#code", secret: true })
  expect(await picker.read()).toBeUndefined()
  await picker.at(...(await centre(page, "#own")))
  expect((await picker.read()).text).toBe("Own words")
})

test("a choice of a list is left out, also when it is the choice that is picked", async ({ page }) => {
  const picker = await open(
    page,
    `<select id="many" multiple size="4"><optgroup label="Group"><option id="one">choice-private</option></optgroup></select>`,
  )
  expect((await picker.at(...(await centre(page, "#one"))))?.label).toBe("option#one")
  expect(JSON.stringify(await picker.read())).not.toContain("private")
  expect((await picker.move("parent"))?.label).toBe("optgroup")
  expect(JSON.stringify(await picker.read())).not.toContain("private")
})

test("an address in a style goes without its sign-in, query and data, as every address does", async ({ page }) => {
  const picker = await open(page, `<div id="photo">Photo</div><div id="drawn">Drawn</div>`, {
    head: `#photo{background-image:url("https://ada:pw-private@files.test/a.png?sid=private#private"),url("/b.png?x=private")}#drawn{background-image:url("data:image/svg+xml,private")}`,
  })
  await picker.at(...(await centre(page, "#photo")))
  const read = await picker.read()
  expect(named(read.styles, "background-image")).toBe(`url("https://files.test/a.png"), url("${SITE}/b.png")`)
  expect(JSON.stringify(read)).not.toContain("private")
  await picker.at(...(await centre(page, "#drawn")))
  expect(named((await picker.read()).styles, "background-image")).toBe('url("data:image/svg+xml…")')
})

test("what the page does not show is in the outline without its text", async ({ page }) => {
  const picker = await open(
    page,
    `<section id="box"><b>Seen</b><span id="gone" hidden>gone-private</span><i class="off">off-<u>private</u></i><em class="unseen">unseen-private</em></section>`,
    { head: ".off{display:none}.unseen{visibility:hidden}#box{display:block;height:60px}" },
  )
  const box = (await page.locator("#box").boundingBox())!
  await picker.at(box.x + 400, box.y + 40)
  const read = await picker.read()
  expect(read.label).toBe("section#box")
  expect(read.html).toContain("<b>Seen</b>")
  expect(read.html).toContain('<span id="gone" hidden>…</span>')
  expect(JSON.stringify(read)).not.toContain("private")
})

test("what shows inside a hidden element is kept, and the hidden element's own words are not", async ({ page }) => {
  const picker = await open(
    page,
    `<section id="box"><b id="seen">Seen</b><div id="veil">veil-private<i id="lit">Lit</i></div><p class="clear">clear-private</p><details id="more"><summary>More</summary>more-private<u>deep-private</u></details><div class="kept">kept-private</div><x-card id="card">unslotted-private</x-card></section>`,
    {
      head: "#veil{visibility:hidden}#lit{visibility:visible}.clear{opacity:0}.kept{content-visibility:hidden;height:20px}",
    },
  )
  await page.locator("#card").evaluate((element) => {
    element.attachShadow({ mode: "open" }).append("Card")
  })
  await picker.at(...(await centre(page, "#seen")))
  expect((await picker.move("parent"))?.label).toBe("section#box")
  const read = await picker.read()
  expect(read.html).toContain('<i id="lit">Lit</i>')
  expect(read.text).toContain("Lit")
  expect(read.text).toContain("Card")
  expect(JSON.stringify(read)).not.toContain("private")
  // The arrow keys reach the hidden parent of what shows, and it is read by the same rule.
  await picker.at(...(await centre(page, "#lit")))
  expect((await picker.move("parent"))?.label).toBe("div#veil")
  const veil = await picker.read()
  expect(veil.text).toBe("Lit")
  expect(JSON.stringify(veil)).not.toContain("private")
})

test("an editor is one through shadow roots and frames, by its role, by its style and by its kind", async ({
  page,
}) => {
  const picker = await open(
    page,
    `<div id="host" contenteditable="true"></div>
      <div contenteditable="true"><iframe id="inner" src="/inner"></iframe></div>
      <iframe id="body" src="/body"></iframe>
      <div id="styled"><p id="line">line-private</p></div>
      <button id="combo" role="combobox" aria-label="City">combo-private</button>
      <div role="listbox"><div id="one" role="option" title="title-private" aria-label="label-private">option-private</div></div>
      <div class="monaco-editor"><div class="view-lines"><span id="code">code-private</span></div></div>
      <div contenteditable="true"><a id="link" class="link" href="/href-private" title="title-private">link-private</a></div>`,
    {
      head: "div,button{height:24px}iframe{border:0;height:24px}#styled{-webkit-user-modify:read-write}p{margin:0}",
      pages: {
        [`${SITE}/inner`]: `<p id="note">inner-private</p>`,
        [`${SITE}/body`]: `<body contenteditable="true"><p id="note">body-private</p></body>`,
      },
    },
  )
  await page.locator("#host").evaluate((element) => {
    const line = document.createElement("p")
    line.id = "deep"
    line.textContent = "deep-private"
    element.attachShadow({ mode: "open" }).append(line)
  })
  for (const [selector, label] of [
    ["#deep", "p#deep"],
    ["#line", "p#line"],
    ["#combo", "button#combo"],
    ["#one", "div#one"],
    ["#code", "span#code"],
    ["#link", "a#link"],
  ] as const) {
    expect((await picker.at(...(await centre(page, selector))))?.label).toBe(label)
    expect(JSON.stringify(await picker.read()), selector).not.toContain("private")
  }
  for (const frame of ["#inner", "#body"]) {
    const note = (await page.frameLocator(frame).locator("#note").boundingBox())!
    expect((await picker.at(note.x + 5, note.y + 5))?.label).toBe("p#note")
    expect(JSON.stringify(await picker.read()), frame).not.toContain("private")
    expect((await picker.move("parent"))?.label).toBe("body")
    expect(JSON.stringify(await picker.read()), frame).not.toContain("private")
  }
  // What the page itself says about the field stays.
  await picker.at(...(await centre(page, "#combo")))
  expect(named((await picker.read()).attributes, "aria-label")).toBe("City")
  await picker.at(...(await centre(page, "#link")))
  expect((await picker.read()).attributes).toEqual([
    { name: "id", value: "link" },
    { name: "class", value: "link" },
  ])
})

test("no way the arrow keys go gives a choice, or what stands in a frame in design mode", async ({ page }) => {
  const picker = await open(
    page,
    `<select multiple size="5"><optgroup label="group-private"><option id="one">one-private</option><option id="two">two-private</option></optgroup></select>
      <section id="box"><iframe id="design" src="/design"></iframe></section>`,
    { pages: { [`${SITE}/design`]: `<p id="note">design-private</p>` } },
  )
  await page.frameLocator("#design").locator("#note").waitFor()
  await page.evaluate(() => {
    document.querySelector<HTMLIFrameElement>("#design")!.contentDocument!.designMode = "on"
  })
  const walk = async (ways: [string, string][]) => {
    for (const [way, label] of ways) {
      expect((await picker.move(way))?.label).toBe(label)
      expect(JSON.stringify(await picker.read()), label).not.toContain("private")
    }
  }
  await picker.at(...(await centre(page, "#one")))
  await walk([
    ["next", "option#two"],
    ["parent", "optgroup"],
    ["parent", "select"],
  ])
  const note = (await page.frameLocator("#design").locator("#note").boundingBox())!
  expect((await picker.at(note.x + 5, note.y + 5))?.label).toBe("p#note")
  await walk([
    ["parent", "body"],
    ["parent", "html"],
    ["parent", "iframe#design"],
    ["parent", "section#box"],
  ])
})

test("no address in what is read has a sign-in, a query, a fragment or a script", async ({ page }) => {
  const secret = "https://ada:pw-private@files.test/a.png?sid=private#private"
  const picker = await open(
    page,
    `<section id="box"><img src="${secret}" srcset="${secret} 2x" alt="A"><video poster="${secret}" src="${secret}"></video><form action="${secret}"><button formaction="${secret}">Send</button></form><a href="${secret}" data-url="${secret}" style="--at:url('${secret}')">Link</a></section>
      <div id="set">Set</div><a href="ftp://ada:pw-private@files.test/a">Files</a><br><a href="javascript:go('js-private')">Go</a>`,
    {
      head: `#set{background-image:image-set(url("${secret}") 1x,url("${secret}") 2x);mask-image:url("${secret}");border-image:url("${secret}") 1;list-style-image:url("${secret}");cursor:url("${secret}"),auto;filter:url("${secret}")}`,
    },
  )
  await picker.at(...(await centre(page, "#box")))
  for (let step = 0; step < 4 && (await picker.read()).label !== "section#box"; step++) await picker.move("parent")
  const box = await picker.read()
  expect(box.label).toBe("section#box")
  expect(box.html.split('"https://files.test/a.png"')).toHaveLength(7)
  expect(JSON.stringify(box)).not.toContain("private")
  await picker.move("next")
  const set = await picker.read()
  expect(set.label).toBe("div#set")
  expect(named(set.styles, "background-image")).toContain('image-set(url("https://files.test/a.png")')
  expect(JSON.stringify(set)).not.toContain("private")
  for (const label of ["Files", "Go"]) {
    const at = (await page.getByText(label, { exact: true }).boundingBox())!
    expect((await picker.at(at.x + 5, at.y + 5))?.label).toBe("a")
    expect(JSON.stringify(await picker.read())).not.toContain("private")
  }
})

test("a picture has neither the outline nor what is typed into fields, and the page is put back as it was", async ({
  page,
}) => {
  const picker = await open(
    page,
    `<section id="box"><input id="name" value="WWWWWWWW"><textarea id="note">MMMMMM</textarea><b id="seen">Seen</b></section>`,
    {
      head: "#box{padding:20px;background:#fff}input,textarea{color:#00f;font:900 40px sans-serif;transition:color 1s}",
    },
  )
  await picker.at(...(await centre(page, "#seen")))
  await picker.move("parent")
  const before = await page.locator("#box").evaluate((element) => element.outerHTML)
  const clip = (await picker.run<Clip>(coverFields))!
  const box = (await page.locator("#box").boundingBox())!
  expect(clip.width).toBe(Math.min(800, Math.ceil(box.width) + 8))
  // Playwright hides the caret through the fields' own styles, unless told not to.
  const shot = await page.screenshot({ clip, caret: "initial" })
  await picker.run(uncoverFields)
  // The typed text is blue and the outline purple: neither is in the picture, and the page's own words are.
  expect((await painted(page, shot, [0, 0, 255])).count).toBe(0)
  expect((await painted(page, shot, PURPLE)).count).toBe(0)
  expect((await painted(page, shot, [0, 0, 0])).count).toBeGreaterThan(0)
  // Without the outline's tint over it, the typed text is as blue as it was.
  await picker.run(stopPicker)
  expect((await painted(page, await page.screenshot({ clip, caret: "initial" }), [0, 0, 255])).count).toBeGreaterThan(0)
  expect(await page.locator("#box").evaluate((element) => element.outerHTML)).toBe(before)
  expect(await page.locator("#name").evaluate((element) => getComputedStyle(element).color)).toBe("rgb(0, 0, 255)")
})

test("a picture has nothing typed in a document that is an editor, nor in text with a colour of its own", async ({
  page,
}) => {
  const picker = await open(
    page,
    `<section id="box"><div contenteditable="true"><p class="own">MMMM</p></div><iframe id="design" src="/design"></iframe><b id="seen">Seen</b></section>`,
    {
      head: "#box,iframe{display:block}iframe{border:0;width:400px;height:60px}p{margin:0;color:#00f;font:900 40px sans-serif}.own{-webkit-text-fill-color:#00f}",
      pages: { [`${SITE}/design`]: `<p id="note">MMMM</p>` },
    },
  )
  await page.frameLocator("#design").locator("#note").waitFor()
  await page.evaluate(() => {
    ;(document.querySelector("#design") as HTMLIFrameElement).contentDocument!.designMode = "on"
  })
  const before = await page.locator("#box").evaluate((element) => element.outerHTML)
  await picker.at(...(await centre(page, "#seen")))
  expect((await picker.move("parent"))?.label).toBe("section#box")
  const clip = (await picker.run<Clip>(coverFields))!
  const shot = await page.screenshot({ clip, caret: "initial" })
  await picker.run(stopPicker)
  expect((await painted(page, shot, [0, 0, 255])).count).toBe(0)
  expect((await painted(page, shot, [0, 0, 0])).count).toBeGreaterThan(0)
  expect((await painted(page, await page.screenshot({ clip, caret: "initial" }), [0, 0, 255])).count).toBeGreaterThan(0)
  expect(await page.locator("#box").evaluate((element) => element.outerHTML)).toBe(before)
})

test("a picture has nothing of what a component keeps in a closed shadow root", async ({ page }) => {
  const picker = await open(page, `<section id="box"><sealed-field></sealed-field><b id="seen">Seen</b></section>`, {
    head: "sealed-field{display:block}",
  })
  await page.evaluate(() =>
    customElements.define(
      "sealed-field",
      class extends HTMLElement {
        connectedCallback() {
          const field = document.createElement("input")
          field.value = "MMMM"
          field.style.cssText = "color:#00f;font:900 40px sans-serif"
          this.attachShadow({ mode: "closed" }).append(field)
        }
      },
    ),
  )
  const before = await page.locator("#box").evaluate((element) => element.outerHTML)
  await picker.at(...(await centre(page, "#seen")))
  expect((await picker.move("parent"))?.label).toBe("section#box")
  const clip = (await picker.run<Clip>(coverFields))!
  const shot = await page.screenshot({ clip, caret: "initial" })
  await picker.run(stopPicker)
  expect((await painted(page, shot, [0, 0, 255])).count).toBe(0)
  expect((await painted(page, shot, [0, 0, 0])).count).toBeGreaterThan(0)
  expect((await painted(page, await page.screenshot({ clip, caret: "initial" }), [0, 0, 255])).count).toBeGreaterThan(0)
  expect(await page.locator("#box").evaluate((element) => element.outerHTML)).toBe(before)
})

test("a picture has nothing typed that is selected, drawn by a background, pasted or behind a shadow root", async ({
  page,
}) => {
  for (const [what, body, setup] of [
    ["selected", `<input id="field" value="MMMM">`, () => document.querySelector<HTMLInputElement>("#field")!.select()],
    [
      "highlighted",
      `<div id="field" contenteditable="true">MMMM</div>`,
      () => {
        const range = document.createRange()
        range.selectNodeContents(document.querySelector("#field")!)
        CSS.highlights.set("found", new Highlight(range))
      },
    ],
    ["gradient", `<div class="gradient" contenteditable="true">MMMM</div>`, () => undefined],
    ["gradient field", `<input class="gradient" value="MMMM">`, () => undefined],
    [
      "pasted",
      `<div contenteditable="true"><canvas id="field" width="60" height="40"></canvas></div>`,
      () => {
        const context = document.querySelector<HTMLCanvasElement>("#field")!.getContext("2d")!
        context.fillStyle = "#00f"
        context.fillRect(0, 0, 60, 40)
      },
    ],
    [
      "shadow of an editor",
      `<div id="field" contenteditable="true"></div>`,
      () => document.querySelector("#field")!.attachShadow({ mode: "open" }).append("MMMM"),
    ],
  ] as const) {
    const picker = await open(page, `<section id="box">${body}<b id="seen">Seen</b></section>`, {
      head: `#box{display:block}#box>:first-child{font:900 40px sans-serif;height:50px;color:#00f}::selection{color:#00f;background:#fff}::highlight(found){color:#00f}#box>.gradient{background:linear-gradient(#00f,#00f);-webkit-background-clip:text;-webkit-text-fill-color:transparent}`,
    })
    await page.evaluate(setup)
    const before = await page.locator("#box").evaluate((element) => element.outerHTML)
    await picker.at(...(await centre(page, "#seen")))
    expect((await picker.move("parent"))?.label).toBe("section#box")
    const clip = (await picker.run<Clip>(coverFields))!
    const shot = await page.screenshot({ clip, caret: "initial" })
    await picker.run(stopPicker)
    expect.soft((await painted(page, shot, [0, 0, 255])).count, what).toBe(0)
    expect((await painted(page, shot, [0, 0, 0])).count, what).toBeGreaterThan(0)
    const after = await painted(page, await page.screenshot({ clip, caret: "initial" }), [0, 0, 255])
    expect(after.count, what).toBeGreaterThan(0)
    expect(await page.locator("#box").evaluate((element) => element.outerHTML)).toBe(before)
    expect(await page.evaluate(() => document.adoptedStyleSheets.length)).toBe(0)
    await page.unrouteAll()
    await page.goto("about:blank")
  }
})

test("a sealed component's own drawing is left out of a picture, and what the page put into it is kept", async ({
  page,
}) => {
  const picker = await open(
    page,
    `<section id="box"><sealed-chip></sealed-chip><sealed-field><i id="name">Name</i></sealed-field><b id="seen">Seen</b></section>`,
    { head: "sealed-chip,sealed-field{display:block}#name{color:#0f0;font:900 40px sans-serif}" },
  )
  await page.evaluate(() => {
    const field =
      (tag: "input" | "textarea", style = "") =>
      () => {
        const made = document.createElement(tag)
        made.value = "MMMM"
        made.style.cssText = `color:#00f;font:900 40px sans-serif;${style}`
        return made
      }
    const seal = (name: string, ...parts: (() => HTMLElement)[]) =>
      customElements.define(
        name,
        class extends HTMLElement {
          connectedCallback() {
            this.attachShadow({ mode: "closed" }).append(...parts.map((part) => part()))
          }
        },
      )
    seal("sealed-chip", field("textarea", "-webkit-text-fill-color:#00f"))
    seal("sealed-field", () => document.createElement("slot"), field("input"), field("textarea"))
  })
  const before = await page.locator("#box").evaluate((element) => element.outerHTML)
  await picker.at(...(await centre(page, "#seen")))
  expect((await picker.move("parent"))?.label).toBe("section#box")
  const clip = (await picker.run<Clip>(coverFields))!
  const shot = await page.screenshot({ clip, caret: "initial" })
  await picker.run(stopPicker)
  expect((await painted(page, shot, [0, 0, 255])).count).toBe(0)
  expect((await painted(page, shot, [0, 255, 0])).count).toBeGreaterThan(0)
  expect((await painted(page, await page.screenshot({ clip, caret: "initial" }), [0, 0, 255])).count).toBeGreaterThan(0)
  expect(await page.locator("#box").evaluate((element) => element.outerHTML)).toBe(before)
})

test("a picture has nothing typed at the end of a page of many thousand elements", async ({ page }) => {
  const picker = await open(
    page,
    `<div hidden>${"<i></i>".repeat(50_000)}</div><section id="box"><input id="name" value="MMMM"><b id="seen">Seen</b></section>`,
    { head: "input{color:#00f;font:900 40px sans-serif}" },
  )
  await picker.at(...(await centre(page, "#seen")))
  expect((await picker.move("parent"))?.label).toBe("section#box")
  const clip = (await picker.run<Clip>(coverFields))!
  const shot = await page.screenshot({ clip, caret: "initial" })
  await picker.run(stopPicker)
  expect((await painted(page, shot, [0, 0, 255])).count).toBe(0)
  expect((await painted(page, shot, [0, 0, 0])).count).toBeGreaterThan(0)
})

test("no picture is taken of a page that has not drawn its fields empty", async ({ page }) => {
  const picker = await open(page, `<section id="box"><input value="typed"><b id="seen">Seen</b></section>`)
  await picker.at(...(await centre(page, "#seen")))
  expect(await picker.run<Clip>(coverFields)).toBeDefined()
  await picker.run(uncoverFields)
  await picker.run((win: Window) => {
    win.requestAnimationFrame = () => 0
  })
  expect(await picker.run<Clip>(coverFields)).toBeUndefined()
  await picker.run(stopPicker)
  expect(await page.locator("input").getAttribute("style")).toBeNull()
})

test("a selector finds its element alone, by names people gave it before its place in the page", async ({ page }) => {
  const picker = await open(
    page,
    `<div id="r_1a2b3c4d"><button data-testid="save">Save</button><a href="/docs">Docs</a>
      <div class="row sc-gKprtX"><span>A</span><span>B</span></div><div class="row"><span>C</span></div>
      <div><div><i>first</i></div><div><i>second</i></div></div>
      <button aria-label='Close "it"'>x</button></div>`,
  )
  const cases: [string, string][] = [
    ["button >> nth=0", '[data-testid="save"]'],
    ["a", 'a[href="/docs"]'],
    ["span >> nth=1", "div.sc-gKprtX > span:nth-of-type(2)"],
    ["i >> nth=1", ""],
    ["button >> nth=1", 'button[aria-label="Close \\"it\\""]'],
  ]
  for (const [locator, selector] of cases) {
    await picker.at(...(await centre(page, locator)))
    const found = (await picker.read()).path.at(-1)!.selector
    if (selector && !selector.includes("sc-")) expect(found).toBe(selector)
    // Never an id or a class a build made up.
    expect(found).not.toMatch(/r_1a2b|sc-/)
    expect(
      await page.locator(locator).evaluate((element, css) => {
        const all = document.querySelectorAll(css)
        return all.length === 1 && all[0] === element
      }, found),
    ).toBe(true)
  }
})

test("a page's huge or hostile content is cut, and its own scripts cannot reach or stop the picker", async ({
  page,
}) => {
  const picker = await open(page, `<article id="big">${"<p>word word word</p>".repeat(3_000)}</article>`)
  await page.evaluate(() => {
    Element.prototype.getAttribute = () => "hijacked"
    Document.prototype.elementFromPoint = () => null
    window.requestAnimationFrame = () => 0
    window.getComputedStyle = () => {
      throw new Error("no")
    }
  })
  await picker.at(20, 60)
  await picker.move("parent")
  const read = await picker.read()
  expect(read.label).toBe("article#big")
  expect(read.text.length).toBeLessThanOrEqual(1_001)
  expect(read.html.length).toBeLessThanOrEqual(6_001)
  expect(await page.evaluate(() => "__vectorPicker" in window)).toBe(false)
  // The page can take the outline out of its document; it comes back.
  await page.evaluate(() => document.querySelector('html > div[popover="manual"]')?.remove())
  await picker.at(20, 80)
  expect(await picker.outlines()).toBe(1)
})

test("a word the cut goes through is left out whole, so half a token never passes for text", async ({ page }) => {
  const token = `ghp_${"a1B2c3D4".repeat(5)}`
  const picker = await open(
    page,
    `<p id="long" title="${"title ".repeat(30)}${token}">${"word ".repeat(197)}${token} end</p>`,
  )
  expect((await picker.at(...(await centre(page, "#long"))))?.label).toBe("p#long")
  const read = await picker.read()
  expect(read.text).toMatch(/word …$/)
  expect(named(read.attributes, "title")).toMatch(/title …$/)
  expect(JSON.stringify(read)).not.toContain("ghp_")
})

test("the outline is over the page's own modal dialog", async ({ page }) => {
  const picker = await open(page, `<dialog id="ask"><button id="yes">Yes</button></dialog>`, {
    head: "dialog{width:300px;height:200px;border:0;padding:40px}#yes{display:block;width:120px;height:40px}",
  })
  await page.evaluate(() => (document.querySelector("#ask") as HTMLDialogElement).showModal())
  expect((await picker.at(...(await centre(page, "#yes"))))?.label).toBe("button#yes")
  await outlined(page, (await page.locator("#yes").boundingBox())!)
})

test("the component and its file come from what the page's framework keeps in development", async ({ page }) => {
  const picker = await open(
    page,
    `<div id="react"><b>1</b></div><div id="server">2</div><div id="vue">3</div><div id="svelte">4</div><div id="solid" data-source-loc="src/App.tsx:7:3">5</div><div id="built">6</div><div id="liar">7</div>`,
  )
  // The records as each framework's development build writes them on its elements (checked against React 18 and 19,
  // Vue 3 and Svelte 4 and 5 themselves when this was written).
  await page.evaluate(() => {
    const set = (id: string, record: Record<string, unknown>) => Object.assign(document.getElementById(id)!, record)
    const App = { type: { name: "App" }, _debugOwner: null }
    const Card = { type: { displayName: "PriceCard" }, _debugOwner: App }
    set("react", {
      __reactFiber$abc: {
        _debugOwner: Card,
        _debugSource: { fileName: "/work/shop/src/PriceCard.tsx", lineNumber: 31 },
      },
    })
    set("server", {
      __reactFiber$abc: {
        _debugOwner: { name: "Page", owner: null },
        _debugStack: Object.assign(new Error("react-stack-top-frame"), {
          stack:
            "Error: react-stack-top-frame\n    at exports.jsxDEV (http://localhost:5173/node_modules/.vite/deps/react.js?v=1:200:3)\n    at Page (http://localhost:5173/src/Page.tsx?t=17:24:9)",
        }),
      },
    })
    set("vue", {
      __vueParentComponent: {
        type: { __name: "TheCart", __file: "/work/shop/src/TheCart.vue" },
        parent: { type: { name: "App" } },
      },
    })
    set("svelte", { __svelte_meta: { loc: { file: "src/routes/+page.svelte", line: 12, column: 2 } } })
    set("built", { __reactFiber$abc: { type: "div", return: null } })
    Object.defineProperty(document.getElementById("liar")!, "__vueParentComponent", {
      get: () => {
        throw new Error("no")
      },
    })
  })
  const at = async (selector: string) => {
    await picker.at(...(await centre(page, selector)))
    return picker.component()
  }
  // An element with no record of its own takes its nearest ancestor's.
  expect(await at("#react b")).toEqual({
    framework: "React",
    name: "PriceCard",
    parents: ["App"],
    file: "/work/shop/src/PriceCard.tsx",
    line: 31,
  })
  expect(await at("#server")).toEqual({ framework: "React", name: "Page", parents: [], file: "src/Page.tsx" })
  expect(await at("#vue")).toEqual({
    framework: "Vue",
    name: "TheCart",
    parents: ["App"],
    file: "/work/shop/src/TheCart.vue",
  })
  expect(await at("#svelte")).toEqual({
    framework: "Svelte",
    name: "+page",
    parents: [],
    file: "src/routes/+page.svelte",
    line: 12,
  })
  expect(await at("#solid")).toMatchObject({ file: "src/App.tsx", line: 7, name: "App" })
  // A production build says nothing, and a page that throws is told nothing.
  expect(await at("#built")).toBeUndefined()
  expect(await at("#liar")).toBeUndefined()
})
