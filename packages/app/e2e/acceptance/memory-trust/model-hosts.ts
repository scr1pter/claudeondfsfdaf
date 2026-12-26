import { execFileSync } from "node:child_process"
import { mkdtempSync, readFileSync } from "node:fs"
import { createServer, type IncomingMessage, type ServerResponse } from "node:http"
import { createServer as createSecureServer } from "node:https"
import net, { type AddressInfo } from "node:net"
import path from "node:path"
import { harness } from "../helpers"

// The two places the search model comes from, played on this computer. The engine keeps the real addresses: its proxy
// (HTTPS_PROXY) is this file's, which opens every connection to a server here with a certificate made for the run, and
// only an engine started with `env` trusts it. No request leaves 127.0.0.1, and `opened` lists every host asked for.

const MIRROR = "42qryducihx01gl0.public.blob.vercel-storage.com"
const HUGGING_FACE = "huggingface.co"

export type Asked = { host: string; path: string; range?: string; headers: IncomingMessage["headers"] }
type Answer = (asked: Asked, response: ServerResponse, request: IncomingMessage) => void

export async function modelHosts() {
  const dir = mkdtempSync(path.join(harness().root, "tmp", "model-hosts-"))
  const key = path.join(dir, "key.pem")
  const cert = path.join(dir, "cert.pem")
  execFileSync(
    "openssl",
    [
      ...["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-days", "1", "-subj", "/CN=Vector acceptance"],
      ...["-keyout", key, "-out", cert],
      ...["-addext", `subjectAltName=DNS:${MIRROR},DNS:${HUGGING_FACE}`],
      ...["-addext", "basicConstraints=critical,CA:TRUE"],
    ],
    { stdio: "ignore" },
  )

  const state = { answer: missing as Answer, online: true }
  const asked: Asked[] = []
  const opened: string[] = []
  const sockets = new Set<net.Socket>()

  const secure = createSecureServer({ key: readFileSync(key), cert: readFileSync(cert) }, (request, response) => {
    const range = request.headers.range
    const item = {
      host: request.headers.host ?? "",
      path: request.url ?? "",
      ...(range ? { range } : {}),
      headers: request.headers,
    }
    asked.push(item)
    state.answer(item, response, request)
  })
  const proxy = createServer((_, response) => response.writeHead(502).end())
  proxy.on("connect", (request: IncomingMessage, client: net.Socket) => {
    const host = (request.url ?? "").replace(/:443$/, "")
    opened.push(host)
    client.on("error", () => client.destroy())
    // No network: the connection drops with no answer.
    if (!state.online) return client.destroy()
    if (host !== MIRROR && host !== HUGGING_FACE) {
      client.end("HTTP/1.1 502 Bad Gateway\r\ncontent-length: 0\r\n\r\n")
      return
    }
    const server = net.connect((secure.address() as AddressInfo).port, "127.0.0.1", () => {
      client.write("HTTP/1.1 200 Connection Established\r\n\r\n")
      server.pipe(client).pipe(server)
    })
    for (const socket of [client, server]) {
      sockets.add(socket)
      socket.on("close", () => sockets.delete(socket))
    }
    server.on("error", () => client.destroy())
  })
  await Promise.all([listening(secure), listening(proxy)])

  const url = `http://127.0.0.1:${(proxy.address() as AddressInfo).port}`
  return {
    asked,
    opened,
    /** What an engine needs to download from here: downloads on, this proxy, and trust in this certificate alone. */
    env: { VECTOR_BRAIN_EMBED: "on", HTTPS_PROXY: url, https_proxy: url, NODE_EXTRA_CA_CERTS: cert },
    /** How requests are answered from now on, with the record of the last ones cleared. */
    answer(next: Answer) {
      state.answer = next
      asked.length = 0
      opened.length = 0
    },
    online(value: boolean) {
      state.online = value
    },
    async close() {
      sockets.forEach((socket) => socket.destroy())
      await Promise.all([secure, proxy].map((server) => new Promise((resolve) => server.close(resolve))))
    },
  }
}

export const missing: Answer = (_, response) => {
  response.writeHead(404).end()
}

/** `body` whole, or from the byte a Range header asks for. */
export function send(asked: Asked, response: ServerResponse, body: Uint8Array) {
  const start = startOf(asked)
  response.writeHead(start ? 206 : 200, {
    "content-length": body.byteLength - start,
    ...(start ? { "content-range": `bytes ${start}-${body.byteLength - 1}/${body.byteLength}` } : {}),
  })
  response.end(body.subarray(start))
}

/** The start of `body` up to byte `until`, promising all of it, with the connection left open. */
export function sendPart(response: ServerResponse, body: Uint8Array, until: number) {
  response.writeHead(200, { "content-length": body.byteLength })
  response.write(body.subarray(0, until))
}

export const startOf = (asked: Asked) => Number(/^bytes=(\d+)-$/.exec(asked.range ?? "")?.[1] ?? 0)

function listening(server: net.Server) {
  return new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve))
}
