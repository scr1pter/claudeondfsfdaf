const prefixes = {
  session: "ses",
  message: "msg",
  permission: "per",
  user: "usr",
  part: "prt",
  pty: "pty",
} as const

const LENGTH = 26
let lastTimestamp = 0
let counter = 0

type Prefix = keyof typeof prefixes
export namespace Identifier {
  export function ascending(prefix: Prefix, given?: string) {
    return generateID(prefix, false, given)
  }

  export function descending(prefix: Prefix, given?: string) {
    return generateID(prefix, true, given)
  }

  /**
   * The ID of a message that goes out after `messages`, those of its conversation. The clock's own would sort before the
   * last of them on a device that is behind, and in every conversation from before 2026-08-14, when the time in an ID
   * started over: the engine would take the message for one that is answered already.
   */
  export function next(messages: readonly { id: string }[] | undefined) {
    const id = create("message", false)
    const newest = last(messages)?.slice(4, 16)
    if (!newest || newest < id.slice(4, 16)) return id
    const field = BigInt(`0x${newest}`) + 1n
    // Nothing comes after the last of all, so its other half has to sort after most.
    if (field > 0xffffffffffffn) return `msg_ffffffffffffz${id.slice(17)}`
    return `msg_${field.toString(16).padStart(12, "0")}${id.slice(16)}`
  }

  /** The message ID that sorts last. It need not be the newest one's: messages from after that day can sort first. */
  export function last(messages: readonly { id: string }[] | undefined) {
    return messages?.reduce<string | undefined>(
      (last, message) => (/^msg_[0-9a-f]{12}/.test(message.id) && (!last || message.id > last) ? message.id : last),
      undefined,
    )
  }

  /** When the time in an ID last started over: it keeps 36 bits of the milliseconds. */
  export const startedOver = () => Math.floor(Date.now() / 2 ** 36) * 2 ** 36
}

function generateID(prefix: Prefix, descending: boolean, given?: string): string {
  if (!given) {
    return create(prefix, descending)
  }

  if (!given.startsWith(prefixes[prefix])) {
    throw new Error(`ID ${given} does not start with ${prefixes[prefix]}`)
  }

  return given
}

function create(prefix: Prefix, descending: boolean, timestamp?: number): string {
  const currentTimestamp = timestamp ?? Date.now()

  if (currentTimestamp !== lastTimestamp) {
    lastTimestamp = currentTimestamp
    counter = 0
  }

  counter += 1

  let now = BigInt(currentTimestamp) * BigInt(0x1000) + BigInt(counter)

  if (descending) {
    now = ~now
  }

  const timeBytes = new Uint8Array(6)
  for (let i = 0; i < 6; i += 1) {
    timeBytes[i] = Number((now >> BigInt(40 - 8 * i)) & BigInt(0xff))
  }

  return prefixes[prefix] + "_" + bytesToHex(timeBytes) + randomBase62(LENGTH - 12)
}

function bytesToHex(bytes: Uint8Array): string {
  let hex = ""
  for (let i = 0; i < bytes.length; i += 1) {
    hex += bytes[i].toString(16).padStart(2, "0")
  }
  return hex
}

function randomBase62(length: number): string {
  const chars = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz"
  const bytes = getRandomBytes(length)
  let result = ""
  for (let i = 0; i < length; i += 1) {
    result += chars[bytes[i] % 62]
  }
  return result
}

function getRandomBytes(length: number): Uint8Array {
  const bytes = new Uint8Array(length)
  const cryptoObj = typeof globalThis !== "undefined" ? globalThis.crypto : undefined

  if (cryptoObj && typeof cryptoObj.getRandomValues === "function") {
    cryptoObj.getRandomValues(bytes)
    return bytes
  }

  for (let i = 0; i < length; i += 1) {
    bytes[i] = Math.floor(Math.random() * 256)
  }

  return bytes
}
