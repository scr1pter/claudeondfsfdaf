// The Vector everywhere page's body (U42B), loaded when the page opens: today's panel logic (useEverywherePanel)
// drawn with the Settings parts. It loads today's everywhere module, and so today's sheets, only then.
import { getFilename } from "@vectordevai/core/util/path"
import { COMPUTER_CAPS } from "@vectordevai/schema/everywhere"
import { VxsButton } from "@vectordevai/ui/signature/recipes/button"
import { VxsTextField } from "@vectordevai/ui/signature/recipes/text-field"
import { createStore } from "solid-js/store"
import { createEffect, createResource, For, on, Show } from "solid-js"
import { useEverywherePanel } from "@/components/settings-v2/everywhere"
import {
  CLOSED_LID,
  CONTINUE_NOTE,
  everywhereOffered,
  folderTrustLine,
  HOW_JOBS_RUN,
  JOB_RUNNING,
  OWN_SESSION_LIMITS,
  PAGE_DESCRIPTION,
  PUSH_RULE,
  REPOSITORY_RULE,
  VERSION_NOTE,
} from "@/components/settings-v2/everywhere-model"
import { usePlatform } from "@/context/platform"
import { useFrameContext } from "../../frame/frame-context"
import { SettingsCard, SettingsNote, SettingsPage, SettingsRow, SettingsSection, SettingsSwitch } from "../parts"
import "./everywhere.page.css"

const NUMBERS = [
  { key: "maxUsd", name: "max_usd", label: "usd", min: 0, max: COMPUTER_CAPS.maxUsd.max },
  { key: "minutes", name: "minutes", label: "minutes", min: 1, max: COMPUTER_CAPS.minutes.max },
  { key: "atOnce", name: "at_once", label: "atOnce", min: 1, max: COMPUTER_CAPS.atOnce.max },
  { key: "perDay", name: "per_day", label: "perDay", min: 1, max: COMPUTER_CAPS.perDay.max },
] as const

const CHECKS = [
  { key: "waitForComputer", name: "wait_for_computer", label: "wait", note: undefined },
  { key: "push", name: "push", label: "push", note: PUSH_RULE },
  { key: "stayAwake", name: "stay_awake", label: "awake", note: CLOSED_LID },
] as const

export function EverywhereView() {
  const platform = usePlatform()
  // The plan decides whether anything may be turned on; a web build and a switched-off perk read as not offered.
  const [status] = createResource(
    () => platform.vectorAccount?.codium,
    (read) => read().catch(() => undefined),
  )
  const offered = () => status.state === "ready" && !!platform.remote && everywhereOffered(status.latest)
  return <Panel offered={offered()} />
}

function Panel(props: { offered: boolean }) {
  const ctx = useFrameContext()
  const platform = usePlatform()
  const panel = useEverywherePanel(props)
  const view = panel.view
  const [form, setForm] = createStore({
    max_usd: "",
    minutes: "",
    at_once: "",
    per_day: "",
    model: "",
    wait_for_computer: false,
    push: false,
    stay_awake: false,
  })
  createEffect(
    on(
      () => {
        const current = view()
        return [
          current.maxUsd,
          current.minutes,
          current.atOnce,
          current.perDay,
          current.model,
          current.waitForComputer,
          current.push,
          current.stayAwake,
        ].join("\n")
      },
      () => {
        const current = view()
        setForm({
          max_usd: String(current.maxUsd),
          minutes: String(current.minutes),
          at_once: String(current.atOnce),
          per_day: String(current.perDay),
          model: current.model ?? "",
          wait_for_computer: current.waitForComputer,
          push: current.push,
          stay_awake: current.stayAwake,
        })
      },
    ),
  )
  const [repository, setRepository] = createStore({ name: "" })

  return (
    <SettingsPage
      eyebrow="Vector Codium"
      title={ctx.t("vxs.settings.everywhere.title")}
      subtitle={panel.preferences.legacy() ? PAGE_DESCRIPTION : ctx.t("vxs.settings.everywhere.subtitle")}
    >
      <div data-vxs-everywhere="page">
        <Show
          when={panel.ours()}
          fallback={
            <SettingsNote>
              {ctx.t(`vxs.settings.everywhere.${platform.platform === "desktop" ? "otherServer" : "desktopOnly"}`)}
            </SettingsNote>
          }
        >
          <SettingsSection title="vxs.settings.everywhere.computer">
            <SettingsRow
              title={
                <span role="status" data-part="line" data-problem={panel.line().problem ? "" : undefined}>
                  {panel.line().text}
                </span>
              }
              description={
                <Show when={panel.checks() || panel.preferences.legacy()}>
                  <Show when={panel.checks()}>{(text) => <span data-part="block">{text()}</span>}</Show>
                  <Show when={panel.preferences.legacy()}>
                    <span data-part="block">{VERSION_NOTE}</span>
                  </Show>
                </Show>
              }
            >
              <Show when={panel.writable() && (props.offered || view().written)}>
                <VxsButton
                  kind={view().written ? "ghost" : "primary"}
                  size={24}
                  disabled={panel.saving()}
                  onClick={() => void panel.save({ enabled: !view().written })}
                >
                  {ctx.t(`vxs.settings.everywhere.${view().written ? "stop" : "allow"}`)}
                </VxsButton>
              </Show>
            </SettingsRow>
          </SettingsSection>

          <Show when={panel.settings()}>
            {(rows) => (
              <SettingsSection
                title="vxs.settings.everywhere.run"
                description={panel.preferences.legacy() ? HOW_JOBS_RUN : ctx.t("vxs.settings.everywhere.run.text")}
              >
                <Show
                  when={panel.editable()}
                  fallback={
                    <For each={rows()}>
                      {(row) => (
                        <div data-component="settings-everywhere-setting">
                          <SettingsRow title={row.label} description={row.note}>
                            <span data-part="value">{row.value}</span>
                          </SettingsRow>
                        </div>
                      )}
                    </For>
                  }
                >
                  <form
                    onSubmit={(event) => {
                      event.preventDefault()
                      void panel.save({
                        max_usd: Number(form.max_usd),
                        minutes: Number(form.minutes),
                        at_once: Number(form.at_once),
                        per_day: Number(form.per_day),
                        model: form.model.trim() || undefined,
                        wait_for_computer: form.wait_for_computer,
                        push: form.push,
                        stay_awake: form.stay_awake,
                      })
                    }}
                  >
                    <For each={NUMBERS}>
                      {(field) => (
                        <SettingsRow title={ctx.t(`vxs.settings.everywhere.${field.label}`)}>
                          <VxsTextField
                            aria-label={ctx.t(`vxs.settings.everywhere.${field.label}`)}
                            name={field.name}
                            type="number"
                            min={field.min}
                            max={field.max}
                            step={field.name === "max_usd" ? "any" : undefined}
                            required
                            disabled={panel.saving()}
                            value={form[field.name]}
                            onInput={(event) => setForm(field.name, event.currentTarget.value)}
                          />
                        </SettingsRow>
                      )}
                    </For>
                    <SettingsRow title={ctx.t("vxs.settings.everywhere.model")}>
                      <VxsTextField
                        aria-label={ctx.t("vxs.settings.everywhere.model")}
                        name="model"
                        placeholder={ctx.t("vxs.settings.everywhere.model.default")}
                        disabled={panel.saving()}
                        value={form.model}
                        onInput={(event) => setForm("model", event.currentTarget.value)}
                      />
                    </SettingsRow>
                    <For each={CHECKS}>
                      {(check) => (
                        <SettingsRow title={ctx.t(`vxs.settings.everywhere.${check.label}`)} description={check.note}>
                          {(row) => (
                            <SettingsSwitch
                              {...row}
                              checked={form[check.name]}
                              disabled={panel.saving()}
                              onChange={(value) => setForm(check.name, value)}
                            />
                          )}
                        </SettingsRow>
                      )}
                    </For>
                    <div data-part="buttons">
                      <VxsButton type="submit" disabled={panel.saving()}>
                        {ctx.t("vxs.settings.everywhere.save")}
                      </VxsButton>
                    </div>
                  </form>
                </Show>
              </SettingsSection>
            )}
          </Show>

          <SettingsSection title="vxs.settings.everywhere.repositories" description={REPOSITORY_RULE} body="plain">
            <Show when={panel.editable() && view().projects.length < 64}>
              <div data-part="buttons">
                <VxsButton kind="ghost" disabled={panel.saving()} onClick={() => void panel.pickFolder()}>
                  {ctx.t("vxs.settings.everywhere.choose")}
                </VxsButton>
              </div>
              <Show when={panel.folder()} keyed>
                {(directory) => (
                  <form
                    data-part="allow"
                    onSubmit={(event) => {
                      event.preventDefault()
                      const name = repository.name.trim()
                      if (!name) return
                      void panel
                        .save({ projects: [...view().projects, { directory, repository: name }] })
                        .then((ok) => {
                          if (!ok) return
                          setRepository("name", "")
                          panel.setFolder(undefined)
                        })
                    }}
                  >
                    <span data-part="mono">{directory}</span>
                    <VxsTextField
                      aria-label={ctx.t("vxs.settings.everywhere.repository")}
                      placeholder="owner/repository"
                      required
                      value={repository.name}
                      onInput={(event) => setRepository("name", event.currentTarget.value)}
                    />
                    <VxsButton type="submit" disabled={panel.saving()}>
                      {ctx.t("vxs.settings.everywhere.allowFolder")}
                    </VxsButton>
                  </form>
                )}
              </Show>
            </Show>
            <Show
              when={view().projects.length > 0}
              fallback={<p data-part="empty">{ctx.t("vxs.settings.everywhere.none")}</p>}
            >
              <SettingsCard label={ctx.t("vxs.settings.everywhere.repositories")}>
                <For each={view().projects}>
                  {(item) => {
                    const state = () => folderTrustLine(panel.trustOf(item.directory), getFilename(item.directory))
                    return (
                      <div data-part="item" data-component="settings-everywhere-folder">
                        <p data-part="name">{item.repository}</p>
                        <p data-part="mono">{item.directory}</p>
                        <p data-part="line" data-problem={state().problem ? "" : undefined}>
                          {state().text}
                        </p>
                        <Show when={state().detail}>{(detail) => <p data-part="note">{detail()}</p>}</Show>
                        <div data-part="actions">
                          <Show when={panel.writable()}>
                            <VxsButton
                              kind="ghost"
                              size={24}
                              aria-label={`${ctx.t("vxs.settings.everywhere.remove")}, ${item.repository}`}
                              disabled={panel.saving()}
                              onClick={() =>
                                void panel.save({
                                  projects: view().projects.filter((entry) => entry.directory !== item.directory),
                                })
                              }
                            >
                              {ctx.t("vxs.settings.everywhere.remove")}
                            </VxsButton>
                          </Show>
                          <Show when={state().canTrust}>
                            <VxsButton
                              size={24}
                              disabled={panel.trusting()}
                              onClick={() => panel.approve(item.directory)}
                            >
                              {ctx.t(`vxs.settings.everywhere.${panel.trusting() ? "trusting" : "trust"}`)}
                            </VxsButton>
                          </Show>
                        </div>
                      </div>
                    )
                  }}
                </For>
              </SettingsCard>
            </Show>
          </SettingsSection>

          <SettingsSection
            title="vxs.settings.everywhere.jobs"
            description={OWN_SESSION_LIMITS}
            body="plain"
            actions={
              <>
                <VxsButton
                  kind="ghost"
                  size={24}
                  aria-label={`${ctx.t("vxs.settings.everywhere.refresh")}, ${ctx.t("vxs.settings.everywhere.jobs")}`}
                  disabled={panel.jobs.loading}
                  onClick={() => void panel.readJobs()}
                >
                  {ctx.t("vxs.settings.everywhere.refresh")}
                </VxsButton>
                <Show when={panel.page()}>
                  {(url) => (
                    <VxsButton kind="ghost" size={24} onClick={() => platform.openLink(url())}>
                      {ctx.t("vxs.settings.everywhere.yourJobs")}
                    </VxsButton>
                  )}
                </Show>
              </>
            }
          >
            <p data-part="note">{CONTINUE_NOTE}</p>
            <Show
              when={!panel.jobs.loading}
              fallback={<p data-part="empty">{ctx.t("vxs.settings.everywhere.reading")}</p>}
            >
              <Show when={panel.jobs()} fallback={<p data-part="empty">{ctx.t("vxs.settings.everywhere.unread")}</p>}>
                {(list) => (
                  <Show
                    when={list().length > 0}
                    fallback={<p data-part="empty">{ctx.t("vxs.settings.everywhere.noJobs")}</p>}
                  >
                    <SettingsCard label={ctx.t("vxs.settings.everywhere.jobs")}>
                      <For each={list()}>
                        {(job) => (
                          <div data-part="item" data-component="settings-everywhere-job">
                            <p data-part="name">{job.title}</p>
                            <p data-part="mono">
                              {job.platformName} · {new Date(job.updated).toLocaleString()}
                            </p>
                            <div data-part="actions">
                              <VxsButton
                                kind="ghost"
                                size={24}
                                aria-label={`${ctx.t("vxs.settings.everywhere.open")} ${job.title}`}
                                onClick={() => panel.open(job.id)}
                              >
                                {ctx.t("vxs.settings.everywhere.open")}
                              </VxsButton>
                              <VxsButton
                                kind="ghost"
                                size={24}
                                disabled={panel.running(job) || panel.continuing()}
                                onClick={() => void panel.continueJob(job)}
                              >
                                {ctx.t("vxs.settings.everywhere.continue")}
                              </VxsButton>
                            </div>
                            <Show when={panel.running(job)}>
                              <p data-part="note">{JOB_RUNNING}</p>
                            </Show>
                          </div>
                        )}
                      </For>
                    </SettingsCard>
                  </Show>
                )}
              </Show>
            </Show>
          </SettingsSection>

          <Show when={panel.problem()}>
            <p role="alert" data-part="error">
              {panel.problem()}
            </p>
          </Show>
        </Show>
      </div>
    </SettingsPage>
  )
}
