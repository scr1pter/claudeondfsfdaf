// What the pane adds to the message being written: a screenshot as a picture, log lines as a text attachment. Log text is
// the app's own, so it never becomes message text.
import type { ImageAttachmentPart, usePrompt } from "@/context/prompt"
import type { Frame, LogLine } from "@/features/simulator/types"
import { uuid } from "@/utils/uuid"

type Prompt = ReturnType<typeof usePrompt>

const encode = (bytes: Uint8Array) => btoa(Array.from(bytes, (byte) => String.fromCharCode(byte)).join(""))

function attach(prompt: Prompt, file: Pick<ImageAttachmentPart, "filename" | "mime">, bytes: Uint8Array) {
  const target = prompt.capture()
  const part: ImageAttachmentPart = {
    type: "image",
    id: uuid(),
    ...file,
    dataUrl: `data:${file.mime};base64,${encode(bytes)}`,
    bytes: bytes.length,
  }
  target.set([...target.current(), part], target.cursor())
}

export function sendScreenshot(
  prompt: Prompt,
  frame: Frame,
  device: { name: string; width: number; height: number },
) {
  attach(prompt, { filename: `${device.name} · ${device.width} × ${device.height}`, mime: "image/jpeg" }, frame.jpeg)
}

export function sendLogs(prompt: Prompt, name: string, lines: readonly LogLine[]) {
  const text = lines.map((line) => `${logTime(line.at)} ${line.level} ${line.source}: ${line.text}`).join("\n")
  attach(prompt, { filename: name, mime: "text/plain" }, new TextEncoder().encode(text))
}

/** 10:41:06 */
export function logTime(at: number) {
  const date = new Date(at)
  return [date.getHours(), date.getMinutes(), date.getSeconds()].map((part) => String(part).padStart(2, "0")).join(":")
}

/** The short name of what a line is about: the error's type, the file a build stopped at, else its text. */
export function logSubject(line: LogLine) {
  const error = line.text.match(/^(?:Uncaught )?([A-Z]\w*(?:Error|Exception))\b/)?.[1]
  const file = line.text.match(/^([^\s:]+[(:]\d+\)?)/)?.[1]
  const text = line.text.length > 40 ? `${line.text.slice(0, 39)}…` : line.text
  return error ?? file ?? text
}
