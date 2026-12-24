// What a dev server prints, for the drawer: the output of the terminal tab it runs in, read as the Terminal panel reads
// it. The engine keeps a terminal's last output and sends it to every reader, so reading here takes nothing from that
// tab. This never writes to it. Only a server started from the app has such a tab; for any other there is no output.
import { Option, Schema } from "effect"
import { createEffect, createSignal, on, onCleanup } from "solid-js"
import { createStore, reconcile } from "solid-js/store"
import { useSDK } from "@/context/sdk"
import { useServerSDK } from "@/context/server-sdk"
import { terminalWebSocketURL } from "@/utils/terminal-websocket-url"
import { createServerLines, type OutputPoint, type ServerRow } from "./logs"

const readCursor = Schema.decodeUnknownOption(Schema.fromJsonString(Schema.Struct({ cursor: Schema.Number })))
const RETRY_MS = { first: 2_000, most: 30_000 }
const DRAW_MS = 50
/** Where the user cleared each terminal's output. */
const clearedAt = new Map<string, OutputPoint>()

export function createServerLog(input: { server(): { name: string; terminal: string } | undefined }) {
  const sdk = useSDK()
  const server = useServerSDK()
  // By their ids, so a row the user has focused stays the same element while more is printed.
  const [state, setState] = createStore({ rows: [] as ServerRow[] })
  const [failed, setFailed] = createSignal(false)
  const lines = { now: createServerLines("") }
  const show = () => setState("rows", reconcile(lines.now.rows(), { key: "id" }))

  createEffect(
    on(
      () => input.server()?.terminal,
      (terminal) => {
        const name = input.server()?.name ?? ""
        lines.now = createServerLines(name)
        show()
        setFailed(false)
        if (!terminal) return
        const directory = sdk().directory
        const now = {
          over: false,
          wait: RETRY_MS.first,
          socket: undefined as WebSocket | undefined,
          retry: undefined as ReturnType<typeof setTimeout> | undefined,
          draw: undefined as ReturnType<typeof setTimeout> | undefined,
        }
        const draw = () => {
          now.draw ??= setTimeout(() => {
            now.draw = undefined
            show()
          }, DRAW_MS)
        }
        const again = () => {
          if (now.over) return
          now.retry = setTimeout(start, now.wait)
          now.wait = Math.min(RETRY_MS.most, now.wait * 2)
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
          const from = clearedAt.get(terminal) ?? { cursor: 0 }
          const socket = new WebSocket(
            terminalWebSocketURL({
              url,
              id: terminal,
              directory,
              cursor: from.cursor,
              ticket,
              sameOrigin: new URL(url, location.href).origin === location.origin,
              username: server().server.http?.username ?? "vector",
              password: server().server.http?.password ?? "",
            }),
          )
          socket.binaryType = "arraybuffer"
          now.socket = socket
          socket.addEventListener("open", () => {
            // A new connection sends everything from there once more.
            lines.now = createServerLines(name, from)
            now.wait = RETRY_MS.first
            setFailed(false)
          })
          socket.addEventListener("message", (event) => {
            if (typeof event.data === "string") {
              lines.now.add(event.data)
              return draw()
            }
            const bytes = new Uint8Array(event.data)
            const told =
              bytes[0] === 0
                ? Option.getOrUndefined(readCursor(new TextDecoder().decode(bytes.subarray(1))))
                : undefined
            if (!told) return
            lines.now.reached(told.cursor)
            draw()
          })
          // An error is always followed by a close.
          socket.addEventListener("close", () => {
            if (now.over) return
            setFailed(true)
            again()
          })
        }
        const start = () =>
          void connect().catch(() => {
            if (now.over) return
            setFailed(true)
            again()
          })
        start()
        onCleanup(() => {
          now.over = true
          clearTimeout(now.retry)
          clearTimeout(now.draw)
          now.socket?.close()
        })
      },
    ),
  )

  return {
    rows: () => state.rows,
    /** Its terminal cannot be reached. It is tried again. */
    failed,
    clear: () => {
      const terminal = input.server()?.terminal
      if (!terminal) return
      clearedAt.set(terminal, lines.now.clear())
      show()
    },
  }
}
