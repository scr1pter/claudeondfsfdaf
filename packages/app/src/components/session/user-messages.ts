import type { Message, Part, TextPart } from "@vectordevai/sdk/v2/client"

export interface ForkableMessage {
  id: string
  text: string
  time: string
  created: number
}

function formatTime(date: Date): string {
  return date.toLocaleTimeString(undefined, { timeStyle: "short" })
}

/** What the user wrote in a session, newest first. Fork lists it, and Share for the message a copy ends at. */
export function userMessages(
  data: { message: Record<string, Message[] | undefined>; part: Record<string, Part[] | undefined> },
  sessionID: string,
): ForkableMessage[] {
  return (data.message[sessionID] ?? [])
    .flatMap((message) => {
      if (message.role !== "user") return []
      const text = data.part[message.id]?.find(
        (part): part is TextPart => part.type === "text" && !part.synthetic && !part.ignored,
      )?.text
      if (text === undefined) return []
      return [
        {
          id: message.id,
          text: text.replace(/\n/g, " ").slice(0, 200),
          time: formatTime(new Date(message.time.created)),
          created: message.time.created,
        },
      ]
    })
    .reverse()
}
