import { expect, test } from "@playwright/test"
import { pageVisibleText } from "../tools/signature-compare"

test("leaving out a masked text does not move the texts that are still to be measured", async ({ page }) => {
  await page.setContent(
    `<body style="margin:0;font:16px/20px monospace"><div>One</div><div>Two</div><div>Three</div></body>`,
  )
  const read = () =>
    page.evaluate(pageVisibleText, {
      root: "body",
      masks: [{ x: 0, y: 0, width: 400, height: 20 }],
      origin: { x: 0, y: 0 },
    })
  expect(await read()).toBe("Two\nThree")
  // The page is as it was, so a second reading says the same.
  expect(await page.locator("body").innerText()).toBe("One\nTwo\nThree")
  expect(await read()).toBe("Two\nThree")
})
