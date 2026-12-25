// Settings › Vector everywhere (U42B): the jobs this computer takes from a chat or an issue. No board draws it; the
// sizes are the Hands page's. Everything it reads and does is today's (settings-v2/everywhere.tsx `useEverywhere`).
// While the plan does not offer Vector everywhere the settings are read-only, as today.
import { getFilename } from "@vectordevai/core/util/path"
import { COMPUTER_CAPS } from "@vectordevai/schema/everywhere"
import { VxsButton } from "@vectordevai/ui/signature/recipes/button"
import { VxsTextField } from "@vectordevai/ui/signature/recipes/text-field"
import { createSignal, For, Show } from "solid-js"
import { createStore } from "solid-js/store"
import { useEverywhere } from "@/components/settings-v2/everywhere"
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
import { oneClick, oneKey } from "@/utils/one-press"
import { useFrameContext } from "../../frame/frame-context"
import {
  SettingsCard,
  SettingsCardRow,
  SettingsNote,
  SettingsPage,
  SettingsRow,
  SettingsSection,
  SettingsStatus,
  SettingsSwitch,
} from "../parts"
import { keepFocusWhile } from "./give-focus-back"
import { usePlanStatus } from "./plan-status"
import "./everywhere.css"

export default function EverywherePage() {
  const ctx = useFrameContext()
  const platform = usePlatform()
  const plan = usePlanStatus()
  const offered = () => Boolean(platform.remote) && everywhereOffered(plan())
  const jobs = useEverywhere({
    get offered() {
      return offered()
    },
    settled: true,
  })
  keepFocusWhile(jobs.saving)
  const status = () => {
    if (jobs.view().state === "loading") return undefined
    if (jobs.line().problem) return "needs" as const
    return jobs.view().enabled ? ("ready" as const) : ("off" as const)
  }
  return (
    <SettingsPage
      eyebrow={ctx.t("vxs.settings.everywhere.eyebrow")}
      title={ctx.t("vxs.settings.everywhere.title")}
      subtitle={jobs.preferences.legacy() ? PAGE_DESCRIPTION : ctx.t("vxs.settings.everywhere.subtitle")}
    >
      <div data-vxs-everywhere="">
        <Show
          when={jobs.ours()}
          fallback={
            <div data-part="elsewhere">
              <SettingsNote kind="box">
                {ctx.t(
                  platform.platform === "desktop" ? "vxs.settings.everywhere.other" : "vxs.settings.everywhere.desktop",
                )}
              </SettingsNote>
            </div>
          }
        >
          <SettingsSection label={ctx.t("vxs.settings.everywhere.here")}>
            <SettingsRow
              title={ctx.t("vxs.settings.everywhere.take")}
              description={<span role="status">{jobs.line().text}</span>}
            >
              {(row) => (
                <>
                  <Show when={status()}>
                    {(tone) => (
                      <SettingsStatus tone={tone()}>{ctx.t(`vxs.settings.everywhere.${tone()}`)}</SettingsStatus>
                    )}
                  </Show>
                  <Show when={jobs.writable() && (offered() || jobs.view().written)}>
                    <SettingsSwitch
                      {...row}
                      checked={jobs.view().written}
                      disabled={jobs.saving()}
                      onChange={(enabled) => void jobs.save({ enabled })}
                    />
                  </Show>
                </>
              )}
            </SettingsRow>
            <Show when={jobs.checks()}>
              {(text) => <SettingsRow title={ctx.t("vxs.settings.everywhere.commands")} description={text()} />}
            </Show>
            <Show when={jobs.preferences.legacy()}>
              <SettingsRow title={ctx.t("vxs.settings.everywhere.version")} description={VERSION_NOTE} />
            </Show>
            <Show when={jobs.problem()} keyed>
              {(problem) => (
                // The button that failed can be far down the page.
                <p
                  ref={(line) => queueMicrotask(() => line.scrollIntoView({ block: "nearest" }))}
                  data-part="problem"
                  role="alert"
                >
                  {problem}
                </p>
              )}
            </Show>
          </SettingsSection>
          <Show when={jobs.settings()}>
            {(rows) => (
              <Show
                when={jobs.editable()}
                fallback={
                  <SettingsSection
                    title="vxs.settings.everywhere.how"
                    description={jobs.preferences.legacy() ? HOW_JOBS_RUN : ctx.t("vxs.settings.everywhere.how.text")}
                  >
                    <For each={rows()}>
                      {(row) => (
                        <SettingsRow title={row.label} description={row.note}>
                          <span data-part="value">{row.value}</span>
                        </SettingsRow>
                      )}
                    </For>
                  </SettingsSection>
                }
              >
                <JobSettings jobs={jobs} />
              </Show>
            )}
          </Show>
          <Folders jobs={jobs} />
          <Jobs jobs={jobs} />
        </Show>
      </div>
    </SettingsPage>
  )
}

type Everywhere = ReturnType<typeof useEverywhere>

const NUMBERS = [
  { name: "max_usd", label: "US dollars per job", field: "maxUsd", min: 0, max: COMPUTER_CAPS.maxUsd.max, step: "any" },
  { name: "minutes", label: "Minutes per job", field: "minutes", min: 1, max: COMPUTER_CAPS.minutes.max, step: "1" },
  { name: "at_once", label: "Jobs at once", field: "atOnce", min: 1, max: COMPUTER_CAPS.atOnce.max, step: "1" },
  { name: "per_day", label: "Jobs a day", field: "perDay", min: 1, max: COMPUTER_CAPS.perDay.max, step: "1" },
] as const
const SWITCHES = [
  { field: "waitForComputer", label: "Wait for my computer", note: undefined },
  { field: "push", label: "Push the branch and open a draft pull request", note: PUSH_RULE },
  { field: "stayAwake", label: "Stay awake to take jobs while plugged in", note: CLOSED_LID },
] as const

/** The settings as one form with one Save: the desktop checks the whole block together. */
function JobSettings(props: { jobs: Everywhere }) {
  const ctx = useFrameContext()
  const [picked, setPicked] = createStore<Partial<Record<(typeof SWITCHES)[number]["field"], boolean>>>({})
  const on = (field: (typeof SWITCHES)[number]["field"]) => picked[field] ?? props.jobs.view()[field]
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault()
        const data = new FormData(event.currentTarget)
        void props.jobs
          .save({
            max_usd: Number(data.get("max_usd")),
            minutes: Number(data.get("minutes")),
            at_once: Number(data.get("at_once")),
            per_day: Number(data.get("per_day")),
            model: String(data.get("model") ?? "").trim() || undefined,
            wait_for_computer: on("waitForComputer"),
            push: on("push"),
            stay_awake: on("stayAwake"),
          })
          .then((saved) => {
            if (saved) setPicked({ waitForComputer: undefined, push: undefined, stayAwake: undefined })
          })
      }}
    >
      <SettingsSection
        title="vxs.settings.everywhere.how"
        description={ctx.t("vxs.settings.everywhere.how.text")}
        actions={
          <VxsButton type="submit" size={24} disabled={props.jobs.saving()}>
            {ctx.t("vxs.settings.everywhere.save")}
          </VxsButton>
        }
      >
        <For each={NUMBERS}>
          {(item) => (
            <SettingsRow title={item.label}>
              <VxsTextField
                aria-label={item.label}
                name={item.name}
                type="number"
                min={item.min}
                max={item.max}
                step={item.step}
                required
                disabled={props.jobs.saving()}
                value={props.jobs.view()[item.field]}
              />
            </SettingsRow>
          )}
        </For>
        <SettingsRow title="Model">
          <VxsTextField
            aria-label="Model"
            name="model"
            class="vxs-everywhere-model"
            autocomplete="off"
            spellcheck={false}
            placeholder={ctx.t("vxs.settings.everywhere.model.placeholder")}
            disabled={props.jobs.saving()}
            value={props.jobs.view().model ?? ""}
          />
        </SettingsRow>
        <For each={SWITCHES}>
          {(item) => (
            <SettingsRow title={item.label} description={item.note}>
              {(row) => (
                <SettingsSwitch
                  {...row}
                  checked={on(item.field)}
                  disabled={props.jobs.saving()}
                  onChange={(next) => setPicked(item.field, next)}
                />
              )}
            </SettingsRow>
          )}
        </For>
      </SettingsSection>
    </form>
  )
}

function Folders(props: { jobs: Everywhere }) {
  const ctx = useFrameContext()
  const choosable = () => props.jobs.editable() && props.jobs.view().projects.length < 64
  return (
    <SettingsSection
      title="vxs.settings.everywhere.folders"
      description={REPOSITORY_RULE}
      body="plain"
      actions={
        choosable() ? (
          <VxsButton kind="ghost" size={24} disabled={props.jobs.saving()} onClick={() => void props.jobs.pickFolder()}>
            {ctx.t("vxs.settings.everywhere.folders.choose")}
          </VxsButton>
        ) : undefined
      }
    >
      <Show when={choosable() && props.jobs.folder()} keyed>
        {(directory) => {
          // Made with the form, so the next folder starts with an empty name.
          const [repository, setRepository] = createSignal("")
          return (
            <form
              data-part="folder"
              onSubmit={(event) => {
                event.preventDefault()
                void props.jobs
                  .save({
                    projects: [...props.jobs.view().projects, { directory, repository: repository().trim() }],
                  })
                  .then((saved) => {
                    if (saved) props.jobs.setFolder(undefined)
                  })
              }}
            >
              <p data-part="path">{directory}</p>
              <VxsTextField
                aria-label={ctx.t("vxs.settings.everywhere.folders.repository")}
                name="repository"
                required
                autocomplete="off"
                spellcheck={false}
                placeholder="owner/repository"
                value={repository()}
                disabled={props.jobs.saving()}
                onInput={(event) => setRepository(event.currentTarget.value)}
              />
              <VxsButton type="button" kind="ghost" size={24} onClick={() => props.jobs.setFolder(undefined)}>
                {ctx.t("vxs.settings.everywhere.folders.cancel")}
              </VxsButton>
              <VxsButton type="submit" size={24} disabled={props.jobs.saving()}>
                {ctx.t("vxs.settings.everywhere.folders.allow")}
              </VxsButton>
            </form>
          )
        }}
      </Show>
      <Show
        when={props.jobs.view().projects.length > 0}
        fallback={<SettingsNote>{ctx.t("vxs.settings.everywhere.folders.none")}</SettingsNote>}
      >
        <SettingsCard label={ctx.t("vxs.settings.everywhere.folders")}>
          <For each={props.jobs.view().projects}>
            {(item) => {
              const trust = () => folderTrustLine(props.jobs.trustOf(item.directory), getFilename(item.directory))
              return (
                <SettingsCardRow
                  glyph="branch"
                  title={item.repository}
                  description={
                    <>
                      <span data-part="path">{item.directory}</span>
                      <span data-part="trust" data-problem={trust().problem ? "" : undefined}>
                        {trust().text}
                      </span>
                      <Show when={trust().detail}>{(detail) => <span data-part="trust">{detail()}</span>}</Show>
                    </>
                  }
                >
                  <Show when={trust().canTrust}>
                    <VxsButton
                      size={24}
                      aria-label={ctx.t("vxs.settings.everywhere.folders.trust.aria", { repository: item.repository })}
                      disabled={props.jobs.trusting()}
                      onClick={() => props.jobs.approve(item.directory)}
                    >
                      {ctx.t(
                        props.jobs.trusting()
                          ? "vxs.settings.everywhere.folders.trusting"
                          : "vxs.settings.everywhere.folders.trust",
                      )}
                    </VxsButton>
                  </Show>
                  <Show when={props.jobs.writable()}>
                    <VxsButton
                      kind="ghost"
                      size={24}
                      aria-label={ctx.t("vxs.settings.everywhere.folders.remove.aria", { repository: item.repository })}
                      disabled={props.jobs.saving()}
                      onKeyDown={oneKey}
                      onClick={oneClick(
                        () =>
                          void props.jobs.save({
                            projects: props.jobs.view().projects.filter((entry) => entry.directory !== item.directory),
                          }),
                      )}
                    >
                      {ctx.t("vxs.settings.everywhere.folders.remove")}
                    </VxsButton>
                  </Show>
                </SettingsCardRow>
              )
            }}
          </For>
        </SettingsCard>
      </Show>
    </SettingsSection>
  )
}

function Jobs(props: { jobs: Everywhere }) {
  const ctx = useFrameContext()
  const platform = usePlatform()
  // Read once it has settled: `jobs()` while it loads would suspend the page.
  const list = () => (props.jobs.jobs.state === "ready" ? props.jobs.jobs() : undefined)
  return (
    <SettingsSection
      title="vxs.settings.everywhere.jobs"
      body="plain"
      actions={
        <>
          <Show when={props.jobs.page()}>
            {(url) => (
              <VxsButton kind="ghost" size={24} onClick={() => platform.openLink(url())}>
                {ctx.t("vxs.settings.everywhere.jobs.site")}
              </VxsButton>
            )}
          </Show>
          <VxsButton
            kind="ghost"
            size={24}
            disabled={props.jobs.jobs.loading}
            onClick={() => void props.jobs.readJobs()}
          >
            {ctx.t("vxs.settings.everywhere.jobs.refresh")}
          </VxsButton>
        </>
      }
    >
      <Show
        when={list()?.length}
        fallback={
          <SettingsNote live>
            {ctx.t(
              props.jobs.jobs.loading
                ? "vxs.settings.everywhere.jobs.reading"
                : list()
                  ? "vxs.settings.everywhere.jobs.none"
                  : "vxs.settings.everywhere.jobs.unreadable",
            )}
          </SettingsNote>
        }
      >
        <SettingsCard label={ctx.t("vxs.settings.everywhere.jobs")}>
          <For each={list()}>
            {(job) => (
              <SettingsCardRow
                glyph="session"
                title={job.title}
                description={
                  <>
                    {`${job.platformName} · ${new Date(job.updated).toLocaleString()}`}
                    <Show when={props.jobs.running(job)}>
                      <br />
                      {JOB_RUNNING}
                    </Show>
                  </>
                }
              >
                <VxsButton
                  kind="ghost"
                  size={24}
                  aria-label={ctx.t("vxs.settings.everywhere.jobs.continue.aria", { title: job.title })}
                  disabled={props.jobs.running(job) || props.jobs.continuing()}
                  onClick={() => void props.jobs.continueJob(job)}
                >
                  {ctx.t("vxs.settings.everywhere.jobs.continue")}
                </VxsButton>
                <VxsButton
                  size={24}
                  aria-label={ctx.t("vxs.settings.everywhere.jobs.open.aria", { title: job.title })}
                  onClick={() => props.jobs.open(job.id)}
                >
                  {ctx.t("vxs.settings.everywhere.jobs.open")}
                </VxsButton>
              </SettingsCardRow>
            )}
          </For>
        </SettingsCard>
      </Show>
      <SettingsNote>{CONTINUE_NOTE}</SettingsNote>
      <SettingsNote>{OWN_SESSION_LIMITS}</SettingsNote>
    </SettingsSection>
  )
}
