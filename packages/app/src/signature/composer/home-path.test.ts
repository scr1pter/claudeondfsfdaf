import { expect, test } from "bun:test"
import { homePath } from "./home-path"

test("only what is in the home folder is shortened to ~", () => {
  expect(homePath("/home/sam/code", "/home/sam")).toBe("~/code")
  expect(homePath("/home/sam", "/home/sam/")).toBe("~")
  expect(homePath("/home/sam-old/code", "/home/sam")).toBe("/home/sam-old/code")
  expect(homePath("C:\\Users\\Sam\\code", "C:\\Users\\Sam")).toBe("~\\code")
  expect(homePath("/srv/code", "/")).toBe("/srv/code")
  expect(homePath("/srv/code", undefined)).toBe("/srv/code")
})
