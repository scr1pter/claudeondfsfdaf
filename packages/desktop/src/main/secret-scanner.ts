import { createHash } from "node:crypto"
import { isUtf8 } from "node:buffer"
import { open, readFile, stat } from "node:fs/promises"
import { join } from "node:path"

const MAX_FILE_SIZE = 2 * 1024 * 1024
const PATTERNS = [
  { kind: "private key", pattern: /-----BEGIN (?:EC |OPENSSH |PGP |RSA )?PRIVATE KEY-----/g },
  { kind: "AWS access key", pattern: /\bAKIA[A-Z0-9]{16}\b/g },
  { kind: "GitHub token", pattern: /\b(?:gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,})\b/g },
  { kind: "GitLab token", pattern: /\bglpat-[A-Za-z0-9_-]{16,}\b/g },
  { kind: "Slack token", pattern: /\bxox[baprs]-[A-Za-z0-9-]{16,}\b/g },
  { kind: "Stripe secret", pattern: /\bsk_(?:live|test)_[A-Za-z0-9]{16,}\b/g },
  { kind: "provider API key", pattern: /\bsk-[A-Za-z0-9_-]{20,}\b/g },
  { kind: "npm token", pattern: /\bnpm_[A-Za-z0-9]{30,}\b/g },
  { kind: "Netlify token", pattern: /\bnfp_[A-Za-z0-9]{20,}\b/g },
  { kind: "Supabase token", pattern: /\b(?:sbp_[A-Za-z0-9]{20,}|sb_secret_[A-Za-z0-9_-]{8,})\b/g },
  { kind: "JWT", pattern: /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/g },
] as const

export type SecretFinding = {
  file: string
  line: number
  kind: string
}

// Scan the exact text about to be uploaded, so a later filesystem read cannot replace checked bytes.
export function scanSecretContent(content: string, file: string): SecretFinding[] {
  return matches(content).map((item) => ({ file, line: item.line, kind: item.kind }))
}

// The keys themselves, to look each of them up elsewhere. Never for a message or a log.
export function secretsIn(content: string) {
  return [...new Map(matches(content).map((item) => [item.fingerprint, { kind: item.kind, text: item.text }])).values()]
}

export async function scanChangedSecrets(sourcePath: string, isolatedPath: string, files: string[]) {
  const findings = (
    await Promise.all(
      files.map(async (file) => {
        const isolated = await readText(join(isolatedPath, file))
        if (isolated.incomplete) return [{ file, line: 0, kind: isolated.incomplete }]
        if (!isolated.content) return []
        // What is a file there can be a folder of the agent's: then nothing was there under this name.
        const source = await readText(join(sourcePath, file), ["ENOENT", "ENOTDIR"])
        if (source.incomplete) return [{ file, line: 0, kind: source.incomplete }]
        const existing = new Set(source.content ? matches(source.content).map((item) => item.fingerprint) : [])
        return matches(isolated.content)
          .filter((item) => !existing.has(item.fingerprint))
          .map((item): SecretFinding => ({ file, line: item.line, kind: item.kind }))
      }),
    )
  ).flat()
  return findings.toSorted((a, b) => a.file.localeCompare(b.file) || a.line - b.line)
}

async function readText(file: string, absent = ["ENOENT"]) {
  const result = await stat(file).then(
    (info) => ({ info }),
    (error: NodeJS.ErrnoException) => ({ error }),
  )
  if ("error" in result) {
    if (absent.includes(result.error.code ?? "")) return {}
    return { incomplete: "secret scan incomplete: file metadata could not be read" }
  }
  if (!result.info.isFile()) return {}
  if (result.info.size > MAX_FILE_SIZE) {
    const prefix = await readPrefix(file).catch(() => undefined)
    if (!prefix) return { incomplete: "secret scan incomplete: file could not be read" }
    if (prefix.includes(0) || !isUtf8(prefix)) return {}
    return { incomplete: `secret scan incomplete: file exceeds ${MAX_FILE_SIZE / (1024 * 1024)} MB` }
  }
  const content = await readFile(file).catch(() => undefined)
  if (!content) return { incomplete: "secret scan incomplete: file could not be read" }
  if (content.includes(0)) return {}
  return { content: content.toString("utf8") }
}

async function readPrefix(file: string) {
  const handle = await open(file, "r")
  const buffer = Buffer.alloc(8 * 1024)
  return handle
    .read(buffer, 0, buffer.length, 0)
    .then((result) => result.buffer.subarray(0, result.bytesRead))
    .finally(() => handle.close())
}

function matches(content: string) {
  return content.split(/\r?\n/).flatMap((line, index) => {
    return PATTERNS.flatMap(({ kind, pattern }) =>
      Array.from(line.matchAll(pattern))
        .filter((match) => kind !== "JWT" || !isPublicClientJwt(match[0]))
        .map((match) => ({
          kind,
          line: index + 1,
          text: match[0],
          fingerprint: createHash("sha256").update(`${kind}:${match[0]}`).digest("hex"),
        })),
    )
  })
}

// A Supabase anon key is a JWT that belongs in the client bundle by design, so
// every Supabase app has one in its code. The `service_role` key has the same
// shape and is the leak actually worth blocking, so only the anonymous browser
// role is excused.
function isPublicClientJwt(token: string) {
  const payload = (() => {
    try {
      return JSON.parse(Buffer.from(token.split(".")[1] ?? "", "base64url").toString("utf8")) as {
        iss?: unknown
        ref?: unknown
        role?: unknown
      }
    } catch {
      return undefined
    }
  })()
  // Supabase's anonymous browser key is intentionally public. `authenticated`
  // is a user session and must never receive the same exemption. Requiring the
  // Supabase issuer and project reference also prevents an unrelated JWT from
  // bypassing the scanner merely by claiming a public-looking role.
  return (
    payload?.iss === "supabase" && payload.role === "anon" && typeof payload.ref === "string" && payload.ref.length > 0
  )
}
