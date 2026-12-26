// Backup: where Brain Vault keeps this computer's memory, its versions, and the vault's recovery code and end. The
// desktop's main process encrypts and holds the key; this only asks it, and shows what it answered.
import { createMemo, createResource, createSignal, For, onCleanup, onMount, Show, type JSX } from "solid-js"
import {
  bytes,
  GITHUB_COPY,
  lastLine,
  readOnlyLine,
  RECOVERY_COPY,
  repoValid,
  RESTORE_COPY,
  restoreLine,
  STARTING_COPY,
  usageLine,
  vectorCopy,
  vectorOffer,
} from "@/components/settings-v2/memory-backup-model"
import type { VaultPlatform, VaultResult, VaultStatus, VaultVersions } from "@/context/platform"
import { setVaultCode, vaultCode } from "@/features/memory/vault-code"
import { onCodiumChange } from "@/vector-account"
import { SettingsRow, SettingsSegmented, SettingsSwitch } from "../../settings/parts"
import { useBrain } from "./brain"
import { days, shortDate, typographic } from "./format"
import { Action, Confirm, Head, Meter, Unseen } from "./parts"
import { holdFocus, useHandOver } from "./read"

type Listing = Extract<VaultVersions, { ok: true }>

export default function BackupTab() {
  const brain = useBrain()
  return (
    <Show
      when={brain.vault()}
      fallback={
        <p data-brain="quiet" data-first="">
          {brain.t("vxs.brain.backup.desktop")}
        </p>
      }
    >
      {(vault) => <Backup vault={vault()} />}
    </Show>
  )
}

function Backup(props: { vault: VaultPlatform }) {
  const brain = useBrain()
  const t = brain.t
  const [status, setStatus] = createSignal<VaultStatus>()
  const [versions, setVersions] = createSignal<VaultVersions>()
  const [repo, setRepo] = createSignal("")
  const [busy, setBusy] = createSignal(false)
  const [asking, setAsking] = createSignal<"code" | "delete">()
  const [now, setNow] = createSignal(Date.now())
  // With a first value the page stays in place, and keeps its focus, while the plan is read.
  const [plan, { refetch }] = createResource(() => brain.plan(), { initialValue: undefined })
  const offer = () => vectorOffer(plan.latest)
  const listing = createMemo(() => {
    const found = versions()
    return found?.ok ? found : undefined
  })

  // A change of place, a restore or a delete makes an answer on its way out of date.
  const turn = { last: 0, reading: false }
  const load = async () => {
    const mine = ++turn.last
    turn.reading = true
    const next = await props.vault.versions().catch(() => undefined)
    if (mine !== turn.last) return
    turn.reading = false
    if (!next) return brain.fail(t("vxs.brain.backup.failed"))
    // A version never changes, so one already listed keeps its row, and the focus in it.
    const listed = new Map(listing()?.snapshots.map((item) => [item.id, item]))
    setVersions(next.ok ? { ...next, snapshots: next.snapshots.map((item) => listed.get(item.id) ?? item) } : next)
    setStatus(next.status)
  }
  /** Drops a list still on its way. A change that then fails leaves the place as it was, so `back` reads it again. */
  const drop = () => {
    const lost = turn.reading
    turn.last++
    turn.reading = false
    return {
      back: (done: boolean | undefined) => {
        if (!done && lost) void load()
        return done
      },
    }
  }
  const placed = (current: VaultStatus | undefined) =>
    !!current && (current.backend === "vector" ? !!offer() || current.hasVault : !!current.githubRepo)
  // Until Brain Vault starts, the desktop answers a stand-in marked `starting`, which must not replace a real answer
  // that came first. The versions are read once, with the first real answer.
  const accept = (next: VaultStatus) => {
    const held = status()
    if (next.starting && held && !held.starting) return
    const first = !next.starting && (!held || held.starting)
    if (first) setRepo(next.githubRepo ?? "")
    setStatus(next)
    if (first && next.hasVault && placed(next)) void load()
  }
  onMount(() => {
    void props.vault.status().then(accept, () => brain.fail(t("vxs.brain.backup.failed")))
    onCleanup(props.vault.onChange(accept))
    const clock = setInterval(() => setNow(Date.now()), 30_000)
    onCleanup(() => clearInterval(clock))
  })
  onCleanup(onCodiumChange(() => void refetch()))

  // What the page shows by itself is only read out: the place, the versions listed below. `aloud` says it to everyone.
  const act = async <T extends VaultResult>(work: () => Promise<T>, after?: (result: T) => void, aloud?: boolean) => {
    if (busy()) return undefined
    const back = holdFocus()
    setBusy(true)
    // A call that throws carries the bridge's own error, which was never written for the person.
    const result = await work().catch(() => undefined)
    setBusy(false)
    back()
    if (!result) {
      brain.fail(t("vxs.brain.backup.failed"))
      return undefined
    }
    setStatus(result.status)
    if (result.message && result.ok) brain.say(result.message, !aloud)
    if (!result.ok) brain.fail(result.message)
    after?.(result)
    return result.ok
  }
  // The same two objects every time: a new one would draw its button again under the focus.
  const vector = { value: "vector" as const, label: t("vxs.brain.backup.vector") }
  const github = { value: "github" as const, label: t("vxs.brain.backup.github") }
  // Vector's place stays offered once it was there, so a try of the other one can be taken back.
  const vectorSeen = createMemo((seen: boolean) => seen || !!offer() || status()?.backend === "vector", false)
  const places = () => (vectorSeen() ? [vector, github] : [github])
  const configure = (input: Parameters<VaultPlatform["configure"]>[0]) => {
    if (busy()) return
    const dropped = input.enabled === undefined ? drop() : undefined
    return act(
      () => props.vault.configure(input),
      (result) => {
        if (!result.ok || input.enabled !== undefined) return
        setVersions(undefined)
        // Another computer's vault may be there already: its versions are how this one gets its memory back.
        if (placed(result.status)) void load()
      },
    ).then((done) => (dropped ? dropped.back(done) : done))
  }
  const saveRepo = () => {
    const value = repo().trim()
    if (value === (status()?.githubRepo ?? "")) return
    if (!repoValid(value)) return brain.fail(t("vxs.brain.backup.repository.bad"))
    void configure({ backend: "github", githubRepo: value })
  }
  const backup = () =>
    act(
      () => props.vault.backup(),
      (result) => {
        if (result.code) setVaultCode(result.code)
        // A refused first backup may mean that a vault is there already, so what it holds shows then too.
        if (result.ok || (!result.status.hasVault && placed(result.status))) void load()
      },
    )
  const restore = (version: string, key: string) => {
    if (busy()) return Promise.resolve(undefined)
    const dropped = drop()
    return act(
      () =>
        props.vault
          .restore({ version, ...(key ? { code: key } : {}) })
          .then((result) => ({ ...result, message: typographic(restoreLine(result)) })),
      (result) => {
        if (!result.ok) return
        void load()
        brain.refresh()
      },
      true,
    ).then(dropped.back)
  }

  return (
    <Show
      when={status()?.starting ? undefined : status()}
      fallback={
        <p data-brain="quiet" data-first="" role="status">
          {status()?.starting ? STARTING_COPY : t("vxs.brain.backup.reading")}
        </p>
      }
    >
      {(current) => (
        <>
          <Head title="vxs.brain.section.backup" text={t("vxs.brain.backup.text")} />
          <div data-brain="rows">
            <SettingsRow
              title={t("vxs.brain.backup.where")}
              description={
                current().backend === "vector"
                  ? t("vxs.brain.backup.where.vector")
                  : current().githubRepo
                    ? t("vxs.brain.backup.where.github.set", { repository: current().githubRepo ?? "" })
                    : t("vxs.brain.backup.where.github")
              }
            >
              <SettingsSegmented<"vector" | "github">
                label={t("vxs.brain.backup.where")}
                value={current().backend}
                disabled={busy()}
                options={places()}
                onChange={(backend) => void configure({ backend })}
              />
            </SettingsRow>
            <Show when={current().backend === "github"}>
              <SettingsRow title={t("vxs.brain.backup.repository")} description={GITHUB_COPY}>
                {(row) => (
                  <input
                    data-brain="field"
                    data-mono=""
                    type="text"
                    autocomplete="off"
                    spellcheck={false}
                    placeholder={t("vxs.brain.backup.repository.example")}
                    {...row}
                    disabled={busy()}
                    value={repo()}
                    onInput={(event) => setRepo(event.currentTarget.value)}
                    onChange={saveRepo}
                  />
                )}
              </SettingsRow>
            </Show>
            <SettingsRow title={t("vxs.brain.backup.nightly")} description={nightly(current(), now(), t)}>
              {(row) => (
                <SettingsSwitch
                  {...row}
                  checked={current().enabled}
                  disabled={busy()}
                  onChange={(enabled) => void configure({ enabled })}
                />
              )}
            </SettingsRow>
            <Show when={current().backend === "vector" ? listing()?.usage : undefined}>
              {(usage) => {
                const used = () =>
                  Math.min(100, Math.round((usage().usedBytes / Math.max(1, usage().quotaBytes)) * 100))
                return (
                  <SettingsRow
                    title={<span title={usageLine(listing())}>{t("vxs.brain.backup.used", { percent: used() })}</span>}
                    description={
                      <span title={vectorCopy(offer())}>
                        {plan.latest?.plan
                          ? t("vxs.brain.backup.included", { plan: planName(plan.latest.plan.name) })
                          : vectorCopy(offer())}
                        <Unseen>
                          {[usageLine(listing()), plan.latest?.plan ? vectorCopy(offer()) : undefined]
                            .filter(Boolean)
                            .join(" ")}
                        </Unseen>
                      </span>
                    }
                  >
                    <Meter label={t("vxs.brain.backup.meter")} value={used()} width={200} />
                  </SettingsRow>
                )
              }}
            </Show>
          </div>
          <Show when={!current().secure}>
            <Warning>{t("vxs.brain.backup.insecure")}</Warning>
          </Show>
          <Show when={current().warning}>
            <Warning>{current().warning}</Warning>
          </Show>
          <Show when={current().error}>
            <Warning>{t("vxs.brain.backup.last.failed", { error: current().error ?? "" })}</Warning>
          </Show>
          <Show when={readOnlyLine(listing(), now())}>{(line) => <Warning>{line()}</Warning>}</Show>

          <Show when={vaultCode()}>
            {(value) => (
              <section data-brain="panel" aria-label={t("vxs.brain.backup.code.label")}>
                <h2>{t("vxs.brain.backup.code.label")}</h2>
                <p data-part="code">{value()}</p>
                <p>{RECOVERY_COPY}</p>
                <div data-brain="buttons">
                  <Action
                    onClick={() =>
                      void navigator.clipboard.writeText(value()).then(
                        () => brain.say(t("vxs.brain.backup.code.copied")),
                        () => brain.fail(t("vxs.brain.backup.code.uncopied")),
                      )
                    }
                  >
                    {t("vxs.brain.copy")}
                  </Action>
                  <Action kind="ghost" onClick={() => setVaultCode(undefined)}>
                    {t("vxs.brain.backup.code.saved")}
                  </Action>
                </div>
              </section>
            )}
          </Show>

          <div data-brain="part">
            <Head
              title="vxs.brain.section.versions"
              text={
                current().running || !current().hasVault
                  ? lastLine(current(), now())
                  : t("vxs.brain.backup.versions.text")
              }
              actions={
                <>
                  <Show when={!current().hasVault && placed(current())}>
                    <Action kind="ghost" disabled={busy()} onClick={() => void load()}>
                      {t(versions() ? "vxs.brain.backup.versions.refresh" : "vxs.brain.backup.versions.show")}
                    </Action>
                  </Show>
                  <Action
                    disabled={busy() || !current().secure || !placed(current()) || !!current().running}
                    onClick={() => void backup()}
                  >
                    {t("vxs.brain.backup.now")}
                  </Action>
                </>
              }
            />
            <Show when={versions()?.ok === false}>
              <div data-brain="failed" role="alert">
                <p>{(versions() as Extract<VaultVersions, { ok: false }>).message}</p>
                <Action onClick={() => void load()}>{t("vxs.brain.retry")}</Action>
              </div>
            </Show>
            <Show when={listing()}>
              {(found) => (
                <Show
                  when={found().snapshots.length > 0}
                  fallback={<p data-brain="quiet">{t("vxs.brain.backup.versions.none")}</p>}
                >
                  <div data-brain="list">
                    <For each={found().snapshots}>
                      {(snapshot, index) => (
                        <Version
                          snapshot={snapshot}
                          mine={found().mine}
                          latest={index() === 0}
                          now={now()}
                          busy={busy()}
                          restore={(key) => restore(snapshot.id, key)}
                          forget={() =>
                            act(
                              () => props.vault.forget(snapshot.id),
                              (result) => {
                                if (result.ok) void load()
                              },
                            )
                          }
                        />
                      )}
                    </For>
                  </div>
                </Show>
              )}
            </Show>
            <p data-brain="note" data-small="">
              {t("vxs.brain.backup.documents")}
            </p>
          </div>

          <div data-brain="part">
            <Head title="vxs.brain.section.code" text={t("vxs.brain.backup.code.text")} />
            <div data-brain="ends">
              <Action
                disabled={!current().hasVault}
                aria-expanded={asking() === "code"}
                onClick={() => setAsking(asking() === "code" ? undefined : "code")}
              >
                {t("vxs.brain.backup.code.new")}
              </Action>
              <Action
                kind="remove"
                title={t("vxs.brain.backup.delete.title")}
                disabled={!(current().hasVault || listing()) || busy()}
                onClick={() => setAsking("delete")}
              >
                {t("vxs.brain.backup.delete")}
              </Action>
            </div>
            <Show when={asking() === "code"}>
              <p data-brain="answer" role="status">
                {t("vxs.brain.backup.code.why")}
              </p>
            </Show>
            <Show when={asking() === "delete"}>
              <Confirm
                label={t("vxs.brain.backup.delete.label")}
                confirm={t("vxs.brain.backup.delete.confirm")}
                busy={busy()}
                onConfirm={() => {
                  if (busy()) return undefined
                  const dropped = drop()
                  return act(
                    () => props.vault.remove(),
                    (result) => {
                      if (!result.ok) return
                      setVaultCode(undefined)
                      setAsking(undefined)
                      setVersions(undefined)
                    },
                  ).then(dropped.back)
                }}
                onCancel={() => setAsking(undefined)}
              >
                {t("vxs.brain.backup.delete.question")}
              </Confirm>
            </Show>
          </div>
        </>
      )}
    </Show>
  )
}

function Warning(props: { children: JSX.Element }) {
  return (
    <p data-brain="warning" role="status">
      {props.children}
    </p>
  )
}

function Version(props: {
  snapshot: Listing["snapshots"][number]
  mine: boolean
  latest: boolean
  now: number
  busy: boolean
  restore: (code: string) => Promise<boolean | undefined>
  forget: () => Promise<boolean | undefined>
}) {
  const brain = useBrain()
  const t = brain.t
  const [open, setOpen] = createSignal<"restore" | "forget">()
  const [key, setKey] = createSignal("")
  const label = () => moment(props.snapshot.createdAt, props.now, t)
  let opener: HTMLButtonElement | undefined
  let root: HTMLElement | undefined
  useHandOver(() => root)
  const close = () => {
    setOpen(undefined)
    setKey("")
    opener?.focus()
  }
  const size = () => (props.snapshot.bytes ? bytes(props.snapshot.bytes) : undefined)
  return (
    <article ref={(element) => (root = element)} data-brain="item" aria-label={label()}>
      <div data-brain="row" data-height="48">
        <div data-part="text">
          <div data-part="title">{label()}</div>
          <div data-part="meta" title={size()}>
            {t(props.mine ? "vxs.brain.backup.from.here" : "vxs.brain.backup.from.other")}
            <Show when={props.latest}> · {t("vxs.brain.backup.latest")}</Show>
            <Show when={size()}>{(value) => <Unseen>· {value()}</Unseen>}</Show>
          </div>
        </div>
        <Action
          ref={(element: HTMLButtonElement) => (opener = element)}
          kind="ghost"
          aria-label={t("vxs.brain.backup.restore.label", { version: label() })}
          aria-expanded={!!open()}
          disabled={props.busy}
          onClick={() => setOpen(open() ? undefined : "restore")}
        >
          {t("vxs.brain.restore")}
        </Action>
      </div>
      <Show when={open() === "restore"}>
        <div data-brain="under" role="group" aria-label={t("vxs.brain.backup.restore.label", { version: label() })}>
          <p>{RESTORE_COPY}</p>
          <Show when={size()}>{(value) => <p>{t("vxs.brain.backup.size", { size: value() })}</p>}</Show>
          <Show when={!props.mine}>
            <p>{t("vxs.brain.backup.other")}</p>
            <input
              data-brain="field"
              type="password"
              autocomplete="off"
              placeholder={t("vxs.brain.backup.code.field")}
              aria-label={t("vxs.brain.backup.code.field")}
              value={key()}
              onInput={(event) => setKey(event.currentTarget.value)}
            />
          </Show>
          <div data-brain="buttons">
            <Action
              kind="primary"
              disabled={props.busy || (!props.mine && !key().trim())}
              onClick={async () => {
                // A refused code stays in the box, to be corrected.
                if (await props.restore(key().trim())) close()
              }}
            >
              {t("vxs.brain.backup.restore.confirm")}
            </Action>
            <Action kind="ghost" onClick={close}>
              {t("vxs.brain.cancel")}
            </Action>
            <Action kind="remove" onClick={() => setOpen("forget")}>
              {t("vxs.brain.backup.forget")}
            </Action>
          </div>
        </div>
      </Show>
      <Show when={open() === "forget"}>
        <div data-brain="under">
          <Confirm
            label={t("vxs.brain.backup.forget.label", { version: label() })}
            confirm={t("vxs.brain.backup.forget.confirm")}
            busy={props.busy}
            onConfirm={async () => {
              if (await props.forget()) close()
            }}
            onCancel={close}
          >
            {t("vxs.brain.backup.forget.question")}
          </Confirm>
        </div>
      </Show>
    </article>
  )
}

type T = ReturnType<typeof useBrain>["t"]

function clock(at: number) {
  const date = new Date(at)
  return `${date.getHours()}:${date.getMinutes().toString().padStart(2, "0")}`
}

function calendarDays(at: number, now: number) {
  const day = (value: number) => new Date(value).setHours(0, 0, 0, 0)
  return Math.round((day(now) - day(at)) / 86_400_000)
}

/** When a version was made: "Tonight 2:00" for this night's, then yesterday's, then the date. */
function moment(at: number, now: number, t: T) {
  const time = clock(at)
  if (calendarDays(at, now) === 0)
    return t(new Date(at).getHours() < 6 ? "vxs.brain.backup.at.tonight" : "vxs.brain.backup.at.today", { time })
  if (calendarDays(at, now) === 1) return t("vxs.brain.backup.at.yesterday", { time })
  return `${shortDate(at)} ${time}`
}

function nightly(status: VaultStatus, now: number, t: T) {
  if (!status.enabled) return t("vxs.brain.backup.nightly.off")
  if (!status.hasVault) return t("vxs.brain.backup.nightly.first")
  if (status.nextAt === undefined) return t("vxs.brain.backup.text")
  if (status.nextAt <= now + 60_000) return t("vxs.brain.backup.nightly.soon")
  if (days(now, status.nextAt) === 0) return t("vxs.brain.backup.nightly.next", { time: clock(status.nextAt) })
  return t("vxs.brain.backup.nightly.later", { date: shortDate(status.nextAt), time: clock(status.nextAt) })
}

/** The account answers "Max" or "Codium Max"; the page always says the second. */
function planName(name: string) {
  return /codium/i.test(name) ? name : `Codium ${name}`
}
