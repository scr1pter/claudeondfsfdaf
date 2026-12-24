import { expect, test } from "bun:test"
import { pastedText } from "./terminal-paste"

test("a paste cannot end the terminal's paste mode by itself", () => {
  expect(pastedText("ls\u001b[201~\nrm -r x\u009b201~")).toBe("ls␛[201~\rrm -r x␛201~")
})

test("line ends are those of the Enter key, and the rest stays", () => {
  expect(pastedText("a\r\nb\nc\rd\té")).toBe("a\rb\rc\rd\té")
})
