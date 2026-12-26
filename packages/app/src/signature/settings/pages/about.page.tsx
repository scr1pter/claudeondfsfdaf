// Settings › Updates & about (Settings-More page=updates). The updater, its words, the restart rule and what Vector
// Local holds back are today's (settings-v2/about.tsx, updater-presentation.ts, updater-action.ts, features/local).
import { VxsIcon } from "@vectordevai/ui/signature/icon"
import { VxsButton } from "@vectordevai/ui/signature/recipes/button"
import { VxsDialog } from "@vectordevai/ui/signature/recipes/dialog"
import { Dialog } from "@kobalte/core/dialog"
import { useDialog } from "@vectordevai/ui/context/dialog"
import { createMemo, createResource, createSignal, For, Show } from "solid-js"
import { updaterPresentation } from "@/components/settings-v2/updater-presentation"
import {
  createUpdateRestart,
  navigationUpdate,
  updaterAction,
  useUpdateAction,
  useUpdaterAction,
} from "@/components/updater-action"
import { DialogAllowSource } from "@/features/local/allow-dialog"
import { OFF_STATE, offInLocal, type OffItem } from "@/features/local/local-model"
import { useLocalStatus } from "@/features/local/use-local"
import { signatureSample } from "../../data/sample"
import { usePlatform } from "@/context/platform"
import { useFrameContext } from "../../frame/frame-context"
import { defineSettingsPage } from "../../registry/settings-pages"
import { SettingsPage, SettingsSection } from "../parts"
import { settingsEntry } from "../search-index"
import "./about.page.css"

/** The sources whose traffic this page starts. */
const SOURCES = ["updates", "release-notes"]

function AboutPage() {
  const ctx = useFrameContext()
  const platform = usePlatform()
  const dialog = useDialog()
  const updater = useUpdaterAction()
  const shell = useUpdateAction()
  const local = useLocalStatus()
  const [open, setOpen] = createSignal(false)
  const [asked, setAsked] = createSignal<string>()
  // Read only once the person opens them: the file is large, and page files load at start.
  const [notices] = createResource(
    () => open() || undefined,
    () => import("../../../../../../THIRD_PARTY_NOTICES.md?raw").then((module) => module.default),
    // With a first value `latest` never holds the page back while the file loads.
    { initialValue: "" },
  )
  const sample = signatureSample().updater
  const state = () => sample?.state ?? platform.updater?.state()
  const version = () => sample?.version ?? platform.version
  const update = createMemo(() => updaterPresentation(state(), version()))
  const percent = () => {
    const current = state()
    return current?.status === "downloading" ? current.percent : undefined
  }
  const restart = createUpdateRestart({
    update: () => navigationUpdate(state()),
    install: () => void updater.install(),
    runningAgents: () => shell?.runningAgents() ?? 0,
  })
  const act = () => (state()?.status === "ready" ? void restart.start() : void updater.run())
  const off = createMemo(() => {
    const status = local.status()
    if (!status?.policy.enabled) return []
    return offInLocal(status).filter((item) => SOURCES.includes(item.source.id))
  })
  const allow = (item: OffItem) => {
    const client = local.client()
    const status = local.status()
    if (!client || !status) return
    void dialog.push(() => (
      <DialogAllowSource source={item.source} status={status} client={client} onDone={() => local.refresh()} />
    ))
  }
  const link = (path: string) => platform.openLink(`https://vectordev.ai${path}`)

  return (
    <SettingsPage title={ctx.t("vxs.settings.about.title")} subtitle={ctx.t("vxs.settings.about.subtitle")}>
      <section data-vxs-about="update" data-section="vxs.settings.about.update" aria-label={update().title}>
        <div data-part="head">
          <h2 tabIndex={-1}>
            <span data-part="dot" data-state={state()?.status ?? "web"} aria-hidden="true" />
            {update().title}
          </h2>
          <p role="status">{update().description}</p>
          <Show when={percent() !== undefined}>
            <div
              data-part="progress"
              role="progressbar"
              aria-label={ctx.t("vxs.settings.about.progress")}
              aria-valuemin="0"
              aria-valuemax="100"
              aria-valuenow={percent()}
            >
              <span style={{ width: `${percent()}%` }} />
            </div>
          </Show>
        </div>
        <div data-part="actions">
          <Show when={update().action}>
            {(label) => (
              <VxsButton
                kind={state()?.status === "ready" ? "primary" : "secondary"}
                disabled={!updaterAction(state()).run}
                onClick={act}
              >
                <Show when={state()?.status === "ready"}>
                  <svg
                    width="14"
                    height="14"
                    viewBox="0 0 20 20"
                    fill="none"
                    stroke="currentColor"
                    stroke-width="1.75"
                    stroke-linecap="round"
                    stroke-linejoin="round"
                    aria-hidden="true"
                  >
                    <path d="M13.9583 10.6257L10 14.584L6.04167 10.6257M10 2.08398V13.959M16.25 17.9173H3.75" />
                  </svg>
                </Show>
                {label()}
              </VxsButton>
            )}
          </Show>
          <VxsButton kind="ghost" onClick={() => link("/download")}>
            {ctx.t("vxs.settings.about.installers")}
          </VxsButton>
          <VxsButton kind="ghost" onClick={() => link("/docs/changelog")}>
            {ctx.t("vxs.settings.about.notes")}
          </VxsButton>
        </div>
        <For each={off()}>
          {(item) => (
            <div data-part="local">
              <div data-part="words">
                <div data-part="line">
                  <span data-part="name">{item.name}</span>
                  <span data-part="state">
                    {item.state === "asks" ? ctx.t("vxs.settings.about.local.asks") : OFF_STATE[item.state]}
                  </span>
                </div>
                <div data-part="why">{item.source.why}</div>
                <Show when={item.allowed}>
                  {(entry) => (
                    <div data-part="why">{ctx.t("vxs.settings.about.local.reason", { reason: entry().reason })}</div>
                  )}
                </Show>
                <Show when={asked() === item.source.id}>
                  <div data-part="why">{item.why}</div>
                  <Show when={item.source.note}>{(note) => <div data-part="why">{note()}</div>}</Show>
                </Show>
              </div>
              <VxsButton
                kind="ghost"
                size={24}
                aria-expanded={asked() === item.source.id}
                onClick={() => setAsked(asked() === item.source.id ? undefined : item.source.id)}
              >
                {ctx.t("vxs.settings.about.local.why")}
              </VxsButton>
              <Show when={item.allowable && item.state !== "allowed" && local.client()}>
                <VxsButton
                  kind="ghost"
                  size={24}
                  aria-label={ctx.t("vxs.settings.about.local.allowLabel", { name: item.name })}
                  onClick={() => allow(item)}
                >
                  {ctx.t("vxs.settings.about.local.allow")}
                </VxsButton>
              </Show>
            </div>
          )}
        </For>
      </section>

      <section data-vxs-about="plain">
        <h2>{ctx.t("vxs.settings.about.version", { version: version() || "Development" })}</h2>
        <p>{ctx.t("vxs.settings.about.version.text")}</p>
      </section>

      <SettingsSection title="vxs.settings.about.license" description={ctx.t("vxs.settings.about.license.text")}>
        <div data-vxs-about="links">
          <VxsButton kind="ghost" size={24} onClick={() => link("/legal/license")}>
            {ctx.t("vxs.settings.about.license.terms")}
          </VxsButton>
          <VxsButton kind="ghost" size={24} onClick={() => link("/legal/terms")}>
            {ctx.t("vxs.settings.about.license.service")}
          </VxsButton>
          {/* The board draws two links; today's page has this third one, and nothing of it may be lost. */}
          <VxsButton kind="ghost" size={24} onClick={() => link("/legal/privacy")}>
            {ctx.t("vxs.settings.about.license.privacy")}
          </VxsButton>
        </div>
      </SettingsSection>

      <SettingsSection title="vxs.settings.about.third" description={ctx.t("vxs.settings.about.third.text")}>
        <div data-vxs-about="notices">
          <VxsButton kind="ghost" size={24} aria-expanded={open()} onClick={() => setOpen(!open())}>
            <span data-part="chevron" aria-hidden="true">
              <VxsIcon name="chevron-right" size={12} />
            </span>
            {ctx.t("vxs.settings.about.third.read")}
          </VxsButton>
          <Show when={open()}>
            <div data-part="panel">
              <pre tabIndex={0}>{notices.latest}</pre>
              <VxsButton kind="ghost" size={24} onClick={() => link("/legal/third-party")}>
                {ctx.t("vxs.settings.about.third.complete")}
              </VxsButton>
            </div>
          </Show>
        </div>
      </SettingsSection>

      <VxsDialog open={restart.confirming()} onOpenChange={restart.setConfirming} width={440}>
        <div data-vxs-about="restart">
          <Dialog.Title data-part="title">
            {ctx.t("vxs.settings.about.restart.title", { version: navigationUpdate(state())?.version ?? "" })}
          </Dialog.Title>
          <Dialog.Description data-part="text">
            {restart.stopping() === 1
              ? ctx.t("vxs.settings.about.restart.one")
              : ctx.t("vxs.settings.about.restart.many", { count: restart.stopping() })}
          </Dialog.Description>
          <div data-part="actions">
            <VxsButton kind="ghost" onClick={() => restart.setConfirming(false)}>
              {ctx.t("vxs.settings.about.restart.later")}
            </VxsButton>
            <VxsButton
              kind="primary"
              onClick={() => {
                restart.setConfirming(false)
                void updater.install()
              }}
            >
              {ctx.t("vxs.settings.about.restart.now")}
            </VxsButton>
          </div>
        </div>
      </VxsDialog>
    </SettingsPage>
  )
}

export default defineSettingsPage({
  ...settingsEntry("about"),
  component: AboutPage,
  search: [
    {
      section: "vxs.settings.about.update",
      keywords: ["update", "upgrade", "version", "restart", "release", "changelog", "installers"],
    },
    { section: "vxs.settings.about.license", keywords: ["license", "terms"] },
    { section: "vxs.settings.about.third", keywords: ["third-party", "notices", "open source"] },
  ],
})
