export * as ZdrCopy from "./copy"

import type { RouteRefusal } from "../review/privacy"

// The words a zero data retention refusal is shown with: the server's 400, the transport's error and the composer's
// banner use message(), and the model picker's rows and the settings tab's provider rows use short(). `why` follows
// "zero data retention is on, and", so it reads on from there; `fix` says what to do next. The Record type makes every
// refusal in review/privacy.ts have all three. Review notes keep their own wording (review/format.ts). Plain words
// only, with no config keys, since the person reading may never have opened a config file.
//
// A placeholder in `why` is filled from what the caller knows, and a neutral phrase stands in for what it does not:
// - {provider}: the provider's name as the person sees it;
// - {detail}: what is missing, such as a variable that is not set;
// - {actual} and {attested}: the project a request goes to, and the one the agreement covers.

export type Context = { provider?: string; detail?: string; actual?: string; attested?: string }

const SETTINGS = "Settings › Zero data retention"
const PICK = "Pick a model marked Ready."
const ADD = `Add it in ${SETTINGS}, or pick a model marked Ready.`
const RETRY = "Try again, or pick a model marked Ready."
const WITHOUT = "Ask without it, or pick a model marked Ready."

/** The refusals an agreement can lift: the settings tab and `vector zdr status` offer to add one for them. */
export const AGREEMENT: ReadonlySet<RouteRefusal> = new Set<RouteRefusal>([
  "unattested-provider",
  "unattested-openrouter",
  "unattested-network-server",
  "account-unpinned",
  "account-mismatch",
])

export const COPY: Record<RouteRefusal, { why: string; fix: string; short: string }> = {
  "free-model": { why: "free models may keep or train on what they are sent.", fix: PICK, short: "Free model" },
  "router-or-preset": {
    why: "routers and presets may answer with another model.",
    fix: PICK,
    short: "Router or preset",
  },
  "fallback-models": {
    why: "the request could go to a different model or endpoint from the one you picked.",
    fix: "Remove the fallback models from your provider settings, or pick a model marked Ready.",
    short: "Fallback models",
  },
  plugins: {
    why: "the request turns on a plugin, such as web search, that sends it to another service.",
    fix: PICK,
    short: "Uses plugins",
  },
  "unattested-provider": {
    why: "Vector has no record that your agreement with {provider} covers zero data retention.",
    fix: ADD,
    short: "Needs your agreement",
  },
  "unattested-openrouter": {
    why: "Vector has no record that your agreement with OpenRouter covers zero data retention.",
    fix: ADD,
    short: "Needs your agreement",
  },
  "unattested-network-server": {
    why: "{provider} is on a server on your network that you haven't added.",
    fix: `Add the server in ${SETTINGS}, or pick a model marked Ready.`,
    short: "Needs your agreement",
  },
  "retention-required-model": {
    why: "this model requires 30-day data retention.",
    fix: PICK,
    short: "Requires retention",
  },
  "codium-unaccepted": {
    why: "Vector Codium isn't a zero data retention route yet.",
    fix: PICK,
    short: "Vector Codium",
  },
  batch: {
    why: "the request is a batch request or uses stored files, which the provider keeps after the request.",
    fix: PICK,
    short: "Batch or stored files",
  },
  "unreadable-body": {
    why: "Vector couldn't read the request it would send.",
    fix: RETRY,
    short: "Unreadable request",
  },
  "unattributed-request": {
    why: "Vector couldn't tell which conversation or review the request belongs to.",
    fix: RETRY,
    short: "Unattributed request",
  },
  "unknown-destination": {
    why: "Vector can't tell where {provider} sends its requests.",
    fix: PICK,
    short: "Unknown destination",
  },
  "server-tool": {
    why: "the request uses a tool that runs on the provider's servers, or a file stored there.",
    fix: WITHOUT,
    short: "Provider-side tool",
  },
  "provider-options": {
    why: "the request sets provider options that may change what the provider keeps.",
    fix: "Remove the provider options from your provider settings, or pick a model marked Ready.",
    short: "Provider options",
  },
  "extended-cache-unattested": {
    why: "OpenAI keeps this model's prompt cache for up to 24 hours, and your agreement doesn't say it covers that.",
    fix: `If it does, remove your OpenAI agreement in ${SETTINGS} and add it again with the 24-hour prompt cache box ticked, or pick a model marked Ready.`,
    short: "24-hour prompt cache",
  },
  "grounding-tool": {
    why: "the request turns on a Google tool, such as Search grounding, that may keep what it is sent.",
    fix: WITHOUT,
    short: "Google grounding tool",
  },
  "durable-cache": {
    why: "the request uses a stored prompt cache, which the provider keeps after the request.",
    fix: PICK,
    short: "Stored prompt cache",
  },
  "anthropic-non-zdr-feature": {
    why: "the request uses an Anthropic feature that zero data retention doesn't cover, such as the MCP connector, code execution, files or message threads.",
    fix: WITHOUT,
    short: "Feature not covered",
  },
  "attestation-unverified": {
    why: "your agreement asks Vector to check the account itself, and Vector can't check accounts yet.",
    fix: "Remove the account check from that agreement.",
    short: "Account check unavailable",
  },
  "destination-unresolved": {
    why: "Vector can't tell which server {provider} would send this to ({detail}).",
    fix: "Set it, then try again.",
    short: "Destination not set",
  },
  "forwarding-provider": {
    why: "this provider sends requests through its own code, so Vector can't see where they go.",
    fix: PICK,
    short: "Forwards requests",
  },
  "subscription-sign-in": {
    why: "{provider} is signed in with a subscription, and subscriptions don't offer zero data retention.",
    fix: "Use an API key covered by a zero data retention agreement.",
    short: "Subscription sign-in",
  },
  gateway: {
    why: "{provider} is a gateway that passes your request to another company Vector can't see.",
    fix: "Use the provider directly and add your agreement with it.",
    short: "Gateway",
  },
  "unchecked-request": {
    why: "Vector can't check this kind of request to {provider} yet.",
    fix: PICK,
    short: "Not checked yet",
  },
  "account-unpinned": {
    why: "your agreement with {provider} names no project, so Vector can't check the request goes to the covered one.",
    fix: `Add the project in ${SETTINGS}.`,
    short: "Needs a project",
  },
  "account-mismatch": {
    why: "this request goes to {actual}, but your agreement covers {attested}.",
    fix: `Fix the project in your provider settings or in ${SETTINGS}.`,
    short: "Different project",
  },
  "web-access-off": {
    why: "this request asks the provider to search or fetch the web, and web access is off.",
    fix: `Turn on “Let the agent use the web” in ${SETTINGS}, or ask without it.`,
    short: "Web access off",
  },
}

// What stands in for a placeholder the caller cannot fill.
const UNKNOWN: Required<Context> = {
  provider: "this provider",
  detail: "a setting it needs isn't set",
  actual: "another project",
  attested: "a different one",
}
const PLACEHOLDER = /\{(provider|detail|actual|attested)\}/g

/**
 * The whole refusal, as the person who asked sees it: "Not sent: zero data retention is on, and {why} Nothing left this
 * computer. {fix}". Each placeholder is filled once, so a value from configuration is shown as written and never read
 * as another placeholder; a value is put on one line, and a blank one counts as unknown.
 */
export function message(refusal: RouteRefusal, context: Context = {}) {
  return `Not sent: zero data retention is on, and ${why(refusal, context)} Nothing left this computer. ${COPY[refusal].fix}`
}

/**
 * Why a model is not offered while zero data retention is on, after "<provider>: " (ProviderUnavailable "not-zdr"):
 * the provider list's notice and the error choosing the model fails with.
 */
export function withheld(refusal: RouteRefusal, context: Context = {}) {
  return `not offered while zero data retention is on, because ${why(refusal, context)} ${COPY[refusal].fix}`
}

/**
 * Why a conversation is not shared while zero data retention is on, or after it has sent under it: a share link stores
 * the conversation on Vector's servers.
 */
export const SHARE =
  "This conversation is under zero data retention, so it can't be shared. Sharing stores it on Vector's servers."

/**
 * Why a remote MCP server is not started, signed in to or called while zero data retention is on, or in a conversation
 * that started under it, and the agent may not use the web: the server would see every tool call the agent makes to it,
 * and it is not a model provider.
 */
export function remoteMcp(name: string, hold: "on" | "started" = "on") {
  const held =
    hold === "on"
      ? "is off: zero data retention is on"
      : "is off in this conversation: it started under zero data retention"
  return `Remote MCP server ${oneLine(name) ?? "this server"} ${held} and web access is off. Turn on “Let the agent use the web” in ${SETTINGS}.`
}

/**
 * Why zero data retention keeps a person's words from a service that is no model route, so no agreement covers it: it is
 * on, the conversation started under it, or nothing has said yet that it is off. Whoever cannot tell holds.
 */
export type Hold = "on" | "started" | "unknown"

const OUTSIDE = {
  "cloud-computer": {
    name: "Running on your cloud computer",
    sends: "it sends your prompt to vectordev.ai",
    instead: "",
  },
  "help-assistant": {
    name: "The help assistant",
    sends: "it sends your question to vectordev.ai",
    instead: " The Vector docs answer most questions without it.",
  },
  "bug-report": { name: "Sending a bug report", sends: "it sends what you write to vectordev.ai", instead: "" },
  // The browser version only: the desktop app writes speech out on this computer.
  dictation: {
    name: "Dictation",
    sends: "your browser may send what you say to its maker's speech service",
    instead: " The desktop app writes it out on your computer.",
  },
}

/** What is off, why, and what to use instead, for a service zero data retention holds. */
export function outside(service: keyof typeof OUTSIDE, hold: Hold) {
  const item = OUTSIDE[service]
  if (hold === "started")
    return `${item.name} is off in this conversation, because it started under zero data retention and ${item.sends}.${item.instead}`
  if (hold === "unknown")
    return `Vector can't tell whether zero data retention is on. ${item.name} stays off until it can, because ${item.sends}.${item.instead}`
  return `${item.name} is off while zero data retention is on, because ${item.sends}.${item.instead}`
}

/** A word or two for a model picker row or a provider row, such as "Free model" or "Needs your agreement". */
export function short(refusal: RouteRefusal) {
  return COPY[refusal].short
}

/**
 * Why zero data retention refuses, as `message` puts it after "zero data retention is on, and": the settings tab's
 * model rows show it beside `COPY[refusal].fix`.
 */
export function why(refusal: RouteRefusal, context: Context = {}) {
  return COPY[refusal].why.replace(PLACEHOLDER, (_, key: keyof Context) => oneLine(context[key]) ?? UNKNOWN[key])
}

function oneLine(value: string | undefined) {
  return value?.replace(/[\s\u0000-\u001f\u007f-\u009f]+/g, " ").trim() || undefined
}
