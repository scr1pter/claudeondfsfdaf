// What a dev server prints, for the drawer: the output of the terminal tab it runs in, read as the Terminal panel reads
// it. The engine keeps a terminal's last output and sends it to every reader, so reading here takes nothing from that
// tab. This never writes to it. Only a server started from the app has such a tab; for any other there is no output.
import { Option, Schema } from "effect"
import { createEffect, createMemo, createSignal, on, onCleanup } from "solid-js"
import { useSDK } from "@/context/sdk"
import { useServerSDK } from "@/context/server-sdk"
import { terminalWebSocketURL } from "@/utils/terminal-websocket-url"
import { serverRows } from "./logs"

const readCursor = Schema.decodeUnknownOption(Schema.fromJsonString(Schema.Struct({ cursor: Schema.Number })))
const KEPT = 200_000
const RETRY_MS = 2_000
/** Where the user cleared each terminal's output, in the engine's own count of it. */
const clearedAt = new Map<string, number>()

export function createServerLog(input: { server(): { name: string; terminal: string } | undefined }) {
  const sdk = useSDK()
  const server = useServerSDK()
  const [output, setOutput] = createSignal("")
  let end = 0

  createEffect(
    on(
      () => input.server()?.terminal,
      (terminal) => {
        setOutput("")
        if (!terminal) return
        const directory = sdk().directory
        const now: { socket?: WebSocket; retry?: ReturnType<typeof setTimeout>; over: boolean } = { over: false }
        const again = () => {
          if (!now.over) now.retry = setTimeout(() => void connect(), RETRY_MS)
        }
        const connect = async () => {
          const ticket = await sdk()
            .client.pty.connectToken(
              { ptyID: terminal, directory },
              { throwOnError: false, headers: { "x-vector-ticket": "1" } },
            )
            .then(
              (result) => result.data?.ticket,
              () => undefined,
            )
          if (now.over) return
          const url = sdk().url
          const cursor = clearedAt.get(terminal) ?? 0
          const socket = new WebSocket(
            terminalWebSocketURL({
              url,
              id: terminal,
              directory,
              cursor,
              ticket,
              sameOrigin: new URL(url, location.href).origin === location.origin,
              username: server().server.http?.username ?? "vector",
              password: server().server.http?.password ?? "",
            }),
          )
          socket.binaryType = "arraybuffer"
          now.socket = socket
          // A new connection sends everything from there once more.
          socket.addEventListener("open", () => {
            end = cursor
            setOutput("")
          })
          socket.addEventListener("message", (event) => {
            if (typeof event.data === "string") {
              end += event.data.length
              return void setOutput((text) => (text + event.data).slice(-KEPT))
            }
            // A control frame: the engine's count, which is ahead of ours when it no longer kept the start.
            const bytes = new Uint8Array(event.data)
            const told =
              bytes[0] === 0
                ? Option.getOrUndefined(readCursor(new TextDecoder().decode(bytes.subarray(1))))
                : undefined
            if (told) end = told.cursor
          })
          socket.addEventListener("close", again)
        }
        void connect()
        onCleanup(() => {
          now.over = true
          clearTimeout(now.retry)
          now.socket?.close()
        })
      },
    ),
  )

  return {
    rows: createMemo(() => serverRows(output(), input.server()?.name ?? "")),
    clear: () => {
      const terminal = input.server()?.terminal
      if (terminal) clearedAt.set(terminal, end)
      setOutput("")
    },
  }
}
