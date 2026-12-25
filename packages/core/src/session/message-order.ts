export * as MessageOrder from "./message-order"

type Placed = { readonly id: string; readonly time: { readonly created: number } }

/**
 * The order messages of one conversation were written in, as the engine lists them: its own clock, then the id. The id
 * alone does not say it: its time starts over every 795 days (Identifier.compare).
 */
export function compare(a: Placed, b: Placed) {
  return a.time.created - b.time.created || plain(a.id, b.id)
}

/**
 * Where messages stand to the one with this id: below zero before it, zero at it, above zero after it. An id that names
 * none of them, such as one made as a mark, is compared as it is.
 */
export function to(messages: readonly { readonly info: Placed }[], id: string) {
  const mark = messages.find((message) => message.info.id === id)?.info
  return (message: { readonly info: Placed }) => (mark ? compare(message.info, mark) : plain(message.info.id, id))
}

function plain(a: string, b: string) {
  return a < b ? -1 : a > b ? 1 : 0
}
