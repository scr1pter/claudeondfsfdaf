// Settings > Account (U38B): the Settings-Account board over today's Account page. Who is signed in, the Vector Codium
// plan and billing, the bug reports this computer sent, and deleting the account. Every decision is today's: the models
// (settings-v2/account-model.ts), the plan list's rules (codium-billing.ts) and billing in the desktop's own window
// (codium-purchase.tsx). The desktop holds the account token; this page only ever sees shares, states and public prices.
import { ModelPlanStatus } from "@vectordevai/core/model-plan-status"
import { CodiumPlan } from "@vectordevai/schema/codium-plan"
import { VxsIcon } from "@vectordevai/ui/signature/icon"
import { VxsButton } from "@vectordevai/ui/signature/recipes/button"
import { createMemo, createSignal, createUniqueId, For, Match, onCleanup, onMount, Show, Switch } from "solid-js"
import { billingProgress, offerAction, offerPrice, planUnknown } from "@/components/codium-billing"
import { createCodiumBilling, type CodiumBilling } from "@/components/codium-purchase"
import {
  accountIdentity,
  codiumSummary,
  deletionStep,
  FOUNDING_LOCK,
  sameEmail,
} from "@/components/settings-v2/account-model"
import { usePlatform } from "@/context/platform"
import { reportCheckNote, reportStatusLabel, shortCommit, type ReportStatuses } from "@/support-reports"
import { accountChip, codiumChanged, newestRead, onCodiumChange, type VectorAccountStatus } from "@/vector-account"
import { useFrameContext } from "../../frame/frame-context"
import { defineSettingsPage } from "../../registry/settings-pages"
import { signatureSample } from "../../data/sample"
import { SettingsPage, SettingsSection } from "../parts"
import { Organization } from "./organization"
import { settingsEntry } from "../search-index"
import "./account.page.css"

/** "Dec 1": a renewal is at most a month away and a report at most 180 days old, so the board leaves the year out. */
const day = (time: number) => new Date(time).toLocaleDateString("en-US", { month: "short", day: "numeric" })

/** The day a plan changes: with its year only when that is twelve months away or more. */
const date = (time: number) =>
  time < new Date().setFullYear(new Date().getFullYear() + 1) ? day(time) : ModelPlanStatus.formatDate(time)

/** The meter's colour, as the board draws it: amber under a fifth of the month left, red with none. */
const tone = (left: number) => (left <= 0 ? "empty" : left < 0.2 ? "low" : "ok")

/** A billing request's progress and how it ended, in the board's status line. */
function BillingStatus(props: { billing: CodiumBilling; plan?: string }) {
  return (
    <>
      <Show when={props.billing.active()}>
        {(request) => (
          <p role="status" data-part="status">
            <span>{billingProgress(request(), props.plan)}</span>
          </p>
        )}
      </Show>
      <Show when={props.billing.notice()}>
        {(notice) => (
          <p role={notice().kind === "error" ? "alert" : "status"} data-part="status" data-kind={notice().kind}>
            <Show when={notice().kind === "done"}>
              <span data-part="dot" aria-hidden="true" />
            </Show>
            <span>{notice().text}</span>
          </p>
        )}
      </Show>
    </>
  )
}

/** The monthly plans, by name and public price. Mounted only while open, so each opening reads them, as today. */
function Plans(props: { id: string; status?: ModelPlanStatus.Status; billing: CodiumBilling }) {
  const ctx = useFrameContext()
  const platform = usePlatform()
  // Undefined while loading; null when vectordev.ai could not be read.
  const [offers, setOffers] = createSignal<ModelPlanStatus.Offers | null>()
  const listed = newestRead()
  const readOffers = () => {
    const read = platform.vectorAccount?.offers
    if (!read) return setOffers(null)
    const newest = listed()
    void read()
      .catch(() => undefined)
      .then((value) => {
        if (newest()) setOffers(value ?? null)
      })
  }
  onMount(() => {
    onCleanup(onCodiumChange(readOffers))
    readOffers()
  })
  // The plan can change while the list is open, after an upgrade for one.
  const action = (offer: ModelPlanStatus.Offer) =>
    planUnknown(props.status) ? undefined : offerAction(offer, props.status?.plan, date)
  const label = (offer: ModelPlanStatus.Offer, current: string) => {
    const scheduled = props.status?.plan?.scheduled
    return scheduled?.id === offer.id
      ? ctx.t("vxs.settings.account.plans.starts", { date: day(scheduled.at) })
      : current
  }

  return (
    <div id={props.id} data-part="plans" role="group" aria-labelledby={`${props.id}-title`}>
      <h3 id={`${props.id}-title`}>{ctx.t("vxs.settings.account.plans")}</h3>
      <p data-part="intro">{ctx.t("vxs.settings.account.plans.text")}</p>
      <Switch>
        <Match when={offers() === undefined}>
          <p role="status" data-part="quiet">
            {ctx.t("vxs.settings.account.plans.loading")}
          </p>
        </Match>
        <Match when={offers() === null}>
          <p role="alert" data-part="error">
            {ctx.t("vxs.settings.account.plans.error")}
          </p>
        </Match>
        <Match when={offers()}>
          {(current) => (
            <>
              <Show when={!current().enabled}>
                <p data-part="closed">{ctx.t("vxs.settings.account.plans.closed")}</p>
              </Show>
              <ul>
                <For each={current().plans}>
                  {(offer) => (
                    <li data-offer={offer.id}>
                      <div data-part="offer">
                        <div>
                          <span data-part="name">{offer.name}</span>
                          <span data-part="dot-sep"> · </span>
                          <span data-part="price">{offerPrice(offer)}</span>
                        </div>
                        <Show when={action(offer)?.detail}>{(detail) => <div data-part="detail">{detail()}</div>}</Show>
                      </div>
                      <div data-part="pick">
                        <Show when={action(offer)}>
                          {(entry) => (
                            <Show
                              when={!entry().current}
                              fallback={<span data-part="current">{label(offer, entry().label)}</span>}
                            >
                              <VxsButton
                                size={24}
                                disabled={!entry().request || props.billing.busy()}
                                aria-label={`${entry().label}, ${offer.name}`}
                                onClick={() => {
                                  const request = entry().request
                                  if (request) void props.billing.run(request)
                                }}
                              >
                                {entry().label}
                              </VxsButton>
                            </Show>
                          )}
                        </Show>
                      </div>
                    </li>
                  )}
                </For>
              </ul>
              <Show when={planUnknown(props.status)}>
                {(unknown) => (
                  <p role={unknown().kind === "error" ? "alert" : "status"} data-part="quiet">
                    {unknown().text}
                  </p>
                )}
              </Show>
            </>
          )}
        </Match>
      </Switch>
    </div>
  )
}

function AccountPage() {
  const ctx = useFrameContext()
  const platform = usePlatform()
  const [account, setAccount] = createSignal<VectorAccountStatus>({ authenticated: false, pending: false })
  // Until the desktop answers, the page offers neither Sign in nor Sign out.
  const [loaded, setLoaded] = createSignal(false)
  const [codium, setCodium] = createSignal<ModelPlanStatus.Status>()
  const [busy, setBusy] = createSignal(false)
  // The board draws the plans open; Change plan closes and opens them.
  const [plansOpen, setPlansOpen] = createSignal(true)
  // Deleting: the confirmation step the person opened, what they typed, and how the last attempt went.
  const [deleting, setDeleting] = createSignal(false)
  const [typed, setTyped] = createSignal("")
  const [deletion, setDeletion] = createSignal<{ busy?: boolean; error?: string; deleted?: boolean }>({})
  const [reports, setReports] = createSignal<ReportStatuses>()
  const billing = createCodiumBilling({ date })
  const ids = { plans: createUniqueId(), confirm: createUniqueId(), email: createUniqueId() }

  const chip = createMemo(() => accountChip(account()))
  const identity = createMemo(() => accountIdentity(account()))
  const summary = createMemo(() => codiumSummary(codium()))
  const plan = createMemo(() => {
    const current = summary()
    return current.kind === "plan" ? current : undefined
  })
  const failure = createMemo(() => {
    const current = summary()
    return current.kind === "error" ? current.text : undefined
  })
  const planName = (name: string) =>
    name === CodiumPlan.FREE ? name : ctx.t("vxs.sidebar.account.plan", { plan: name })
  // The plan and the Founding pill beside the name, by the sidebar's own rule and from the read the tiles show. In a
  // development build the boards' sample account stands for both, as it does in the sidebar.
  const heading = createMemo(() => {
    const sample = signatureSample().account
    const live = accountChip(account(), codium())
    return {
      plan: sample ? sample.plan : live.plan,
      founding: sample ? sample.founding === true : live.founding !== undefined,
    }
  })
  const step = createMemo(() => deletionStep(deleting(), account().deletion))
  const typedMatches = createMemo(() => sameEmail(typed(), account().email))
  const reportNote = createMemo(() => {
    const current = reports()
    return current ? reportCheckNote(current.checked) : undefined
  })
  const sellsPlans = createMemo(() => summary().kind === "plan" || summary().kind === "coming-soon")
  // A later read of the plan that fails leaves an open list where it was, saying why it offers nothing.
  const listOpen = createMemo<boolean>(
    (open) =>
      plansOpen() && Boolean(platform.vectorAccount?.offers) && (sellsPlans() || (open && summary().kind === "error")),
    false,
  )

  // Reads overlap after a purchase or an account change; an older answer never replaces a newer one.
  const codiumRead = newestRead()
  const refreshCodium = async () => {
    const read = platform.vectorAccount?.codium
    if (!read) return
    const newest = codiumRead()
    const next = await read().catch(() => ({
      signedIn: true,
      enabled: false,
      access: false,
      purchased: { bought: false },
      empty: false,
      low: false,
      error: ctx.t("vxs.settings.account.codium.error"),
    }))
    if (newest()) setCodium(next)
  }

  onMount(() => {
    void platform.reports
      ?.status()
      .then(setReports)
      .catch(() => undefined)
  })

  onMount(() => {
    const vectorAccount = platform.vectorAccount
    if (!vectorAccount) return
    onCleanup(
      vectorAccount.onChange((next) => {
        // Another account, or none, has nothing of the last one's to delete. A profile refresh keeps the step.
        if (next.email !== account().email) {
          setDeleting(false)
          setTyped("")
          // Signing in again, after a deletion or as someone else, starts the page afresh.
          if (next.authenticated) setDeletion({})
        }
        setAccount(next)
        setLoaded(true)
        // Signing in or out changes whose plan this shows.
        void refreshCodium()
      }),
    )
    void vectorAccount
      .status()
      .then(setAccount)
      .catch(() =>
        setAccount({ authenticated: false, pending: false, error: ctx.t("vxs.settings.account.error.load") }),
      )
      .finally(() => setLoaded(true))
    // A billing request, a purchase's later reads and Refresh elsewhere all say the plan may have changed.
    onCleanup(onCodiumChange(() => void refreshCodium()))
    void refreshCodium()
  })

  let profile: HTMLElement | undefined
  const act = async (action: "start" | "cancel" | "logout") => {
    const vectorAccount = platform.vectorAccount
    if (!vectorAccount || busy()) return
    setBusy(true)
    await vectorAccount[action]()
      .then(setAccount)
      .catch(() => setAccount((value) => ({ ...value, error: ctx.t("vxs.settings.account.error.action") })))
      .finally(() => setBusy(false))
    // The button that was pressed is gone or was held: the one in its place takes the focus, unless the person has moved on.
    if (document.activeElement === document.body || profile?.contains(document.activeElement))
      profile?.querySelector("button")?.focus()
  }

  // The desktop's own account token never deletes the account: it is stored on this machine and carries the email to
  // type. So deletion asks for a fresh sign-in in the browser, and the desktop deletes with what that sign-in gives.
  const confirmDeletion = async () => {
    const vectorAccount = platform.vectorAccount
    if (!vectorAccount?.confirmDeletion || !typedMatches()) return
    setDeletion({})
    await vectorAccount
      .confirmDeletion()
      .then(setAccount)
      .catch(() => setDeletion({ error: ctx.t("vxs.settings.account.delete.error.start") }))
  }
  let opener: HTMLButtonElement | undefined
  const keepAccount = () => {
    opener?.focus()
    setDeleting(false)
    setTyped("")
    setDeletion({})
    void platform.vectorAccount
      ?.cancelDeletion?.()
      .then(setAccount)
      .catch(() => undefined)
  }
  const deleteAccount = async () => {
    const remove = platform.vectorAccount?.deleteAccount
    if (!remove || deletion().busy) return
    setDeletion({ busy: true })
    const result = await remove(typed()).catch(() => ({
      deleted: false as const,
      message: ctx.t("vxs.settings.account.delete.error"),
    }))
    if (result.deleted) {
      setDeleting(false)
      setTyped("")
      setDeletion({ deleted: true })
      return
    }
    setDeletion({ error: result.message })
  }

  // A failed step of deleting, or a confirmation the browser sign-in could not give, shows where the person is looking.
  const DeletionError = () => (
    <Show when={deletion().error ?? account().error}>
      {(error) => (
        <p role="alert" data-part="error">
          {error()}
        </p>
      )}
    </Show>
  )
  const EmailField = () => (
    <>
      <label for={ids.email}>
        {account().email
          ? ctx.t("vxs.settings.account.delete.type", { email: account().email! })
          : ctx.t("vxs.settings.account.delete.typeUnnamed")}
      </label>
      <input
        id={ids.email}
        type="email"
        autocomplete="off"
        spellcheck={false}
        placeholder={ctx.t("vxs.settings.account.delete.placeholder")}
        value={typed()}
        onInput={(event) => setTyped(event.currentTarget.value)}
      />
    </>
  )
  const Keep = (props: { disabled?: boolean }) => (
    <VxsButton kind="ghost" disabled={props.disabled} onClick={keepAccount}>
      {ctx.t("vxs.settings.account.delete.keep")}
    </VxsButton>
  )

  return (
    <SettingsPage title={ctx.t("vxs.settings.page.account")} subtitle={ctx.t("vxs.settings.account.subtitle")}>
      <div data-vxs-account="page" data-component="settings-account">
        <section ref={profile} data-part="profile" aria-label={ctx.t("vxs.settings.account.profile")}>
          <Show when={account().authenticated} fallback={<span data-part="avatar" data-empty aria-hidden="true" />}>
            <Show
              when={chip().photo}
              fallback={
                <span data-part="avatar" aria-hidden="true">
                  {chip().initial.toUpperCase()}
                </span>
              }
            >
              {(photo) => <img data-part="avatar" src={photo()} alt="" decoding="async" draggable={false} />}
            </Show>
          </Show>
          <div data-part="who">
            <Show
              when={account().authenticated}
              fallback={
                <Show
                  when={platform.vectorAccount}
                  fallback={<p role="status">{ctx.t("vxs.settings.account.desktop")}</p>}
                >
                  <Show when={loaded()} fallback={<p role="status">{ctx.t("vxs.settings.account.checking")}</p>}>
                    <Show
                      when={deletion().deleted}
                      fallback={
                        <>
                          <h2>{ctx.t("vxs.settings.account.signedOut")}</h2>
                          <p>{ctx.t("vxs.settings.account.signedOut.text")}</p>
                        </>
                      }
                    >
                      <h2>{ctx.t("vxs.settings.account.deleted")}</h2>
                      <p role="status">{ctx.t("vxs.settings.account.deleted.text")}</p>
                    </Show>
                  </Show>
                </Show>
              }
            >
              <div data-part="line">
                <h2 title={identity().title}>
                  <span data-part="name">{identity().title}</span>
                  <Show when={heading().plan}>
                    {(name) => (
                      <>
                        <span data-part="dot-sep"> · </span>
                        <span data-part="plan">{planName(name())}</span>
                      </>
                    )}
                  </Show>
                </h2>
                <Show when={heading().founding}>
                  <span data-part="founding">{ctx.t("vxs.settings.account.founding")}</span>
                </Show>
              </div>
              <p>{identity().detail ?? ctx.t("vxs.settings.account.signedIn")}</p>
            </Show>
            <Show when={account().pending}>
              <p role="status" data-part="pending">
                {ctx.t("vxs.settings.account.pending")}
              </p>
            </Show>
            <Show when={step() === "closed" && account().error}>
              {(error) => (
                <p role="alert" data-part="error">
                  {error()}
                </p>
              )}
            </Show>
          </div>
          <Show when={loaded()}>
            <div>
              <Switch>
                <Match when={account().pending}>
                  <VxsButton kind="ghost" disabled={busy()} onClick={() => void act("cancel")}>
                    {ctx.t("vxs.settings.account.cancelSignIn")}
                  </VxsButton>
                </Match>
                <Match when={account().authenticated}>
                  <VxsButton disabled={busy()} onClick={() => void act("logout")}>
                    {ctx.t("vxs.settings.account.signOut")}
                  </VxsButton>
                </Match>
                <Match when={true}>
                  <VxsButton kind="primary" disabled={busy()} onClick={() => void act("start")}>
                    {ctx.t("vxs.settings.account.signIn")}
                  </VxsButton>
                </Match>
              </Switch>
            </div>
          </Show>
        </section>

        <Show when={account().authenticated && platform.vectorAccount?.codium}>
          <SettingsSection
            title="vxs.settings.account.codium"
            description={ctx.t("vxs.settings.account.codium.text")}
            actions={
              <Show when={summary().kind === "coming-soon"}>
                <span data-part="soon">{ctx.t("vxs.settings.account.codium.soon")}</span>
              </Show>
            }
          >
            <div data-part="codium" data-component="settings-account-codium">
              <Switch>
                <Match when={summary().kind === "loading"}>
                  <p role="status" data-part="text">
                    {ctx.t("vxs.settings.account.codium.loading")}
                  </p>
                </Match>
                <Match when={summary().kind === "coming-soon"}>
                  <p data-part="text">{ctx.t("vxs.settings.account.codium.soon.text")}</p>
                </Match>
                <Match when={failure()}>
                  {(text) => (
                    <p role="alert" data-part="error">
                      {text()}
                    </p>
                  )}
                </Match>
                <Match when={plan()}>
                  {(current) => (
                    <>
                      <dl>
                        <div>
                          <dt>{ctx.t("vxs.settings.account.plan")}</dt>
                          <dd>{planName(current().plan)}</dd>
                        </div>
                        <Show when={current().usage}>
                          {(usage) => (
                            <div>
                              <dt>{ctx.t("vxs.settings.account.month")}</dt>
                              <dd>{usage()}</dd>
                              <Show when={current().left !== undefined}>
                                <span
                                  data-part="meter"
                                  role="meter"
                                  aria-label={ctx.t("vxs.settings.account.month.meter")}
                                  aria-valuemin="0"
                                  aria-valuemax="100"
                                  aria-valuenow={Math.round((current().left ?? 0) * 100)}
                                  data-tone={tone(current().left ?? 0)}
                                >
                                  <span style={{ width: `${Math.round((current().left ?? 0) * 100)}%` }} />
                                </span>
                              </Show>
                            </div>
                          )}
                        </Show>
                        <Show when={codium()?.plan}>
                          {(held) => (
                            <div>
                              <dt>
                                {ctx.t(
                                  held().cancelAtPeriodEnd
                                    ? "vxs.settings.account.ends"
                                    : "vxs.settings.account.renews",
                                )}
                              </dt>
                              <dd>{day(held().renewsAt)}</dd>
                            </div>
                          )}
                        </Show>
                        <Show when={current().founding}>
                          {(member) => (
                            <div
                              data-component="settings-account-founding"
                              title={ctx.t("vxs.settings.account.member.listing")}
                            >
                              <dt>{ctx.t("vxs.settings.account.member")}</dt>
                              <dd>{ctx.t("vxs.settings.account.member.number", { number: member().number })}</dd>
                              <p>{FOUNDING_LOCK}</p>
                            </div>
                          )}
                        </Show>
                      </dl>
                      <Show when={codium()?.plan?.scheduled}>
                        {(scheduled) => (
                          <div data-part="scheduled" data-component="settings-account-scheduled">
                            <p role="status">
                              {ctx.t("vxs.settings.account.scheduled", {
                                name: scheduled().name,
                                date: day(scheduled().at),
                              })}
                            </p>
                            <VxsButton
                              size={24}
                              disabled={billing.busy()}
                              onClick={() => void billing.run({ kind: "keep" })}
                            >
                              {ctx.t("vxs.settings.account.keep")}
                            </VxsButton>
                          </div>
                        )}
                      </Show>
                      <Show when={current().notice}>
                        {(notice) => (
                          <p
                            role={notice().kind === "empty" ? "alert" : "status"}
                            data-part="notice"
                            data-kind={notice().kind}
                          >
                            <span data-part="mark" aria-hidden="true">
                              <svg width="10" height="10" viewBox="0 0 12 12">
                                <rect
                                  x="2"
                                  y="2"
                                  width="8"
                                  height="8"
                                  rx="1.5"
                                  transform="rotate(45 6 6)"
                                  fill="currentColor"
                                />
                              </svg>
                            </span>
                            <span>{notice().text}</span>
                          </p>
                        )}
                      </Show>
                      <Show when={current().payment}>
                        {(payment) => (
                          <div data-part="pay">
                            <VxsButton
                              kind="primary"
                              disabled={billing.busy()}
                              onClick={() =>
                                void (payment() === "update-card"
                                  ? billing.run({ kind: "portal", flow: "payment_method_update" })
                                  : // The portal's home ends as closed, though the payment may have gone through there.
                                    billing.run({ kind: "portal" }, { paying: true }))
                              }
                            >
                              {ctx.t(
                                payment() === "update-card"
                                  ? "vxs.settings.account.updateCard"
                                  : "vxs.settings.account.confirmPayment",
                              )}
                            </VxsButton>
                          </div>
                        )}
                      </Show>
                    </>
                  )}
                </Match>
              </Switch>

              <div data-part="actions">
                <VxsButton onClick={() => ctx.bridge.open.settings("usage")}>
                  <svg
                    width="12"
                    height="12"
                    viewBox="0 0 20 20"
                    fill="none"
                    stroke="currentColor"
                    stroke-width="1.5"
                    stroke-linecap="round"
                    stroke-linejoin="round"
                    aria-hidden="true"
                  >
                    <path d="M2 10V18H18V10M2 10V2H18V10M2 10H18M5 6H9M5 14H9" />
                  </svg>
                  {ctx.t("vxs.settings.account.usage")}
                </VxsButton>
                <Show when={sellsPlans()}>
                  <VxsButton
                    aria-expanded={listOpen()}
                    aria-controls={listOpen() ? ids.plans : undefined}
                    data-open={listOpen() ? "" : undefined}
                    onClick={() =>
                      platform.vectorAccount?.offers
                        ? setPlansOpen((value) => !value)
                        : platform.openLink(codium()?.plan ? ModelPlanStatus.MANAGE_URL : ModelPlanStatus.PURCHASE_URL)
                    }
                  >
                    {ctx.t(codium()?.plan ? "vxs.settings.account.change" : "vxs.settings.account.seePlans")}
                  </VxsButton>
                </Show>
                <Show when={codium()?.plan && !codium()?.plan?.cancelAtPeriodEnd && summary().kind === "plan"}>
                  <VxsButton
                    kind="ghost"
                    title={ctx.t("vxs.settings.account.cancel.title")}
                    disabled={billing.busy()}
                    onClick={() => void billing.run({ kind: "portal", flow: "cancel" })}
                  >
                    {ctx.t("vxs.settings.account.cancel")}
                  </VxsButton>
                </Show>
                <Show when={plan()?.billing}>
                  <VxsButton
                    kind="ghost"
                    title={ctx.t("vxs.settings.account.manage.title")}
                    disabled={billing.busy()}
                    onClick={() => void billing.run({ kind: "portal" })}
                  >
                    <VxsIcon name="external" size={12} />
                    {ctx.t("vxs.settings.account.manage")}
                  </VxsButton>
                </Show>
                <Show when={summary().kind !== "coming-soon"}>
                  <VxsButton kind="ghost" title={ctx.t("vxs.settings.account.refresh.title")} onClick={codiumChanged}>
                    <svg
                      width="12"
                      height="12"
                      viewBox="0 0 20 20"
                      fill="none"
                      stroke="currentColor"
                      stroke-width="1.5"
                      stroke-linecap="round"
                      stroke-linejoin="round"
                      aria-hidden="true"
                    >
                      <path d="M5.83333 4.16406L2.5 7.4974L5.83333 10.8307M3.33333 7.4974H17.9167V15.4141H10" />
                    </svg>
                    {ctx.t("vxs.settings.account.refresh")}
                  </VxsButton>
                </Show>
              </div>
              <BillingStatus billing={billing} plan={codium()?.plan?.id} />
              <Show when={listOpen()}>
                <Plans id={ids.plans} status={codium()} billing={billing} />
              </Show>
            </div>
          </SettingsSection>
        </Show>

        <Show when={reports()?.reports.length}>
          <SettingsSection
            title="vxs.settings.account.reports"
            description={ctx.t("vxs.settings.account.reports.text")}
            body="plain"
          >
            <ul data-part="reports" data-component="settings-account-reports">
              <For each={reports()?.reports ?? []}>
                {(report) => (
                  <li>
                    <div data-part="what">
                      <span data-part="title">{report.title || ctx.t("vxs.settings.account.reports.untitled")}</span>
                      <span data-part="sent">
                        {ctx.t("vxs.settings.account.reports.sent", { date: day(report.sentAt) })}
                      </span>
                    </div>
                    <span data-part="state" data-status={report.status === "fixed" ? "fixed" : "open"}>
                      <Show when={report.status === "fixed"} fallback={<span data-part="ring" aria-hidden="true" />}>
                        <svg width="10" height="10" viewBox="0 0 12 12" aria-hidden="true">
                          <circle cx="6" cy="6" r="4.75" fill="none" stroke="currentColor" stroke-width="1.5" />
                          <path
                            d="M3.9 6.1l1.4 1.4 2.8-2.9"
                            fill="none"
                            stroke="currentColor"
                            stroke-width="1.5"
                            stroke-linecap="round"
                            stroke-linejoin="round"
                          />
                        </svg>
                      </Show>
                      {report.status === "fixed" && report.fixedIn
                        ? ctx.t("vxs.settings.account.reports.fixed", { version: report.fixedIn })
                        : report.status === "fixing"
                          ? ctx.t("vxs.settings.account.reports.looking")
                          : reportStatusLabel(report)}
                    </span>
                    <Show
                      when={report.status === "fixed" && shortCommit(report.commit)}
                      fallback={<span aria-hidden="true" />}
                    >
                      {(commit) => (
                        <span
                          data-part="commit"
                          role="img"
                          aria-label={ctx.t("vxs.settings.account.reports.commit", { commit: commit() })}
                          title={ctx.t("vxs.settings.account.reports.commit", { commit: commit() })}
                        >
                          {commit()}
                        </span>
                      )}
                    </Show>
                  </li>
                )}
              </For>
            </ul>
            <Show when={reportNote()}>
              {(note) => (
                <p role="status" data-part="quiet">
                  {note()}
                </p>
              )}
            </Show>
          </SettingsSection>
        </Show>

        <Show when={account().authenticated}>
          <SettingsSection title="vxs.settings.account.delete" description={ctx.t("vxs.settings.account.delete.text")}>
            <div data-part="delete" data-component="settings-account-delete">
              <VxsButton
                ref={(element: HTMLButtonElement) => (opener = element)}
                kind="ghost"
                data-tone="danger"
                aria-expanded={step() !== "closed"}
                aria-controls={step() === "closed" ? undefined : ids.confirm}
                disabled={deletion().busy}
                onClick={() => (step() === "closed" ? setDeleting(true) : keepAccount())}
              >
                {ctx.t("vxs.settings.account.delete.open")}
              </VxsButton>
              <Show when={step() !== "closed"}>
                <div
                  id={ids.confirm}
                  data-part="confirm"
                  role="group"
                  aria-label={ctx.t("vxs.settings.account.delete.group")}
                >
                  <Switch>
                    <Match when={step() === "type"}>
                      <p>{ctx.t("vxs.settings.account.delete.warning")}</p>
                      <EmailField />
                      <p data-part="then">{ctx.t("vxs.settings.account.delete.then")}</p>
                      <DeletionError />
                      <div data-part="buttons">
                        <VxsButton kind="danger" disabled={!typedMatches()} onClick={() => void confirmDeletion()}>
                          {ctx.t("vxs.settings.account.delete.signIn")}
                        </VxsButton>
                        <Keep />
                        <VxsButton
                          kind="ghost"
                          title={ctx.t("vxs.settings.account.delete.web.title")}
                          onClick={() => platform.openLink(ModelPlanStatus.MANAGE_URL)}
                        >
                          <VxsIcon name="external" size={12} />
                          {ctx.t("vxs.settings.account.delete.web")}
                        </VxsButton>
                      </div>
                    </Match>
                    <Match when={step() === "confirming"}>
                      <p role="status">{ctx.t("vxs.settings.account.delete.waiting")}</p>
                      <DeletionError />
                      <div data-part="buttons">
                        <VxsButton onClick={() => void confirmDeletion()}>
                          {ctx.t("vxs.settings.account.delete.again")}
                        </VxsButton>
                        <Keep />
                      </div>
                    </Match>
                    <Match when={step() === "confirmed"}>
                      <p>{ctx.t("vxs.settings.account.delete.confirmed", { email: account().email ?? "" })}</p>
                      <Show when={!typedMatches()}>
                        <EmailField />
                      </Show>
                      <DeletionError />
                      <div data-part="buttons">
                        <VxsButton
                          kind="danger"
                          disabled={deletion().busy || !typedMatches()}
                          onClick={() => void deleteAccount()}
                        >
                          {ctx.t(
                            deletion().busy ? "vxs.settings.account.delete.busy" : "vxs.settings.account.delete.now",
                          )}
                        </VxsButton>
                        <Keep disabled={deletion().busy} />
                      </div>
                    </Match>
                  </Switch>
                </div>
              </Show>
            </div>
          </SettingsSection>
        </Show>
        <Organization />
      </div>
    </SettingsPage>
  )
}

export default defineSettingsPage({
  ...settingsEntry("account"),
  component: AccountPage,
  search: [
    {
      section: "vxs.settings.page.account",
      keywords: ["sign in", "sign out", "log in", "log out", "login", "logout", "email", "profile"],
    },
    { section: "vxs.settings.account.codium", keywords: ["plan", "billing", "invoices", "subscription", "usage"] },
    { section: "vxs.settings.account.reports", keywords: ["bug", "report"] },
    { section: "vxs.settings.account.delete", keywords: ["delete", "remove"] },
    { section: "vxs.settings.account.organization", keywords: ["settings from", "company"] },
  ],
})
