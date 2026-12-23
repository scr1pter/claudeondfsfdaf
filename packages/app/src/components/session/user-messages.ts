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

/**
 * What the user wrote in a session, newest first. Fork lists it, and Share for the message a copy ends at. A message
 * that holds only files is left out, unless there is a name for it.
 */
export function userMessages(
  data: { message: Record<string, Message[] | undefined>; part: Record<string, Part[] | undefined> },
  sessionID: string,
  attachment?: string,
): ForkableMessage[] {
  return (data.message[sessionID] ?? [])
    .flatMap((message) => {
      if (message.role !== "user") return []
      const parts = data.part[message.id]
      const words = parts?.find(
        (part): part is TextPart => part.type === "text" && !part.synthetic && !part.ignored,
      )?.text
      const text = attachment && !words?.trim() && parts?.some((part) => part.type === "file") ? attachment : words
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
