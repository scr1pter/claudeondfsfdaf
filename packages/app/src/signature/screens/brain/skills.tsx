// Skills: how Vector learns them, the drafts that wait for the user, the ones in use and what was put away or shared.
import { createMemo, createSignal, For, Index, Match, onMount, Show, Switch, type JSX } from "solid-js"
import { VxsMenuItem, VxsMenuSeparator } from "@vectordevai/ui/signature/recipes/menu"
import type { MemoryEntry, MemorySettings, MemorySkill, VectorClient } from "@vectordevai/sdk/v2/client"
import { errorMessage } from "@/components/settings-v2/memory"
import { holdLabel } from "@/components/settings-v2/memory-model"
import { reloadWhenIdle } from "@/components/settings-v2/memory-skills"
import {
  BADGE_TITLES,
  badges,
  fared,
  LEARNING,
  PENDING_DAYS,
  sections,
  shareable,
  sharePath,
  SKILLS,
  undoable,
  versionLabel,
  weight,
  why,
} from "@/components/settings-v2/memory-skills-model"
import { SettingsRow } from "../../settings/parts"
import { useBrain } from "./brain"
import { days, shortDate, typographic } from "./format"
import {
  Action,
  Caption,
  Choice,
  Confirm,
  Diamond,
  escape,
  Gate,
  Meter,
  More,
  Tag,
  Unseen,
  useReturn,
  Words,
} from "./parts"
import { createOnce, useHandOver } from "./read"

type SkillEntry = MemoryEntry & { skill: MemorySkill }
type Change = Omit<Parameters<VectorClient["memory"]["skills"]["update"]>[0], "memoryID">
const LEARNING_DONE = {
  review: "vxs.brain.skills.learning.review",
  auto: "vxs.brain.skills.learning.auto",
  off: "vxs.brain.skills.learning.off",
} as const
const DRAFTER_DONE = {
  off: "vxs.brain.skills.drafter.off",
  "local-only": "vxs.brain.skills.drafter.local",
  always: "vxs.brain.skills.drafter.always",
} as const

export default function SkillsTab() {
  const brain = useBrain()
  const t = brain.t
  const list = brain.read((client) =>
    brain.directory() ? client.memory.skills.list({ filter: "all" }, { throwOnError: false }) : undefined,
  )
  const groups = createMemo(() => {
    const all = sections((list.value?.skills ?? []).filter((entry) => entry.skill))
    // A skill that was shared is listed with what was put away once it is no longer in use; both keep their file.
    return all as { review: SkillEntry[]; inUse: SkillEntry[]; archived: SkillEntry[] }
  })
  const learning = () => brain.settings()?.skills ?? "review"
  const drafter = () => brain.settings()?.skillDrafter ?? "local-only"

  return (
    <>
      <SettingsRow title={t("vxs.brain.skills.learning")} description={t(LEARNING_DONE[learning()])}>
        <Choice<MemorySettings["skills"]>
          label={t("vxs.brain.skills.learning")}
          value={learning()}
          options={LEARNING}
          menuWidth={300}
          disabled={brain.settingsState() !== "ready"}
          onChange={(skills) => void brain.configure({ skills }, t(LEARNING_DONE[skills]))}
        />
      </SettingsRow>
      <SettingsRow title={t("vxs.brain.skills.drafter")} description={t(DRAFTER_DONE[drafter()])}>
        <Choice<MemorySettings["skillDrafter"]>
          label={t("vxs.brain.skills.drafter")}
          value={drafter()}
          options={[
            { value: "off", label: t("vxs.brain.skills.drafter.option.off") },
            { value: "local-only", label: t("vxs.brain.skills.drafter.option.local") },
            {
              value: "always",
              label: t("vxs.brain.skills.drafter.option.always"),
              note: t("vxs.brain.skills.drafter.option.always.note"),
            },
          ]}
          menuWidth={300}
          disabled={brain.settingsState() !== "ready"}
          onChange={(skillDrafter) => void brain.configure({ skillDrafter }, t(DRAFTER_DONE[skillDrafter]))}
        />
      </SettingsRow>
      <p data-brain="note">{typographic(SKILLS.shares)}</p>

      <Show
        when={brain.directory()}
        fallback={
          <p data-brain="quiet" data-first="">
            {t("vxs.brain.skills.repository")}
          </p>
        }
      >
        <Caption title="vxs.brain.section.skills.review" />
        <Gate state={list.state()} has={!!list.value} retry={list.retry}>
          <Show when={groups().review.length > 0} fallback={<p data-brain="quiet">{t("vxs.brain.skills.none")}</p>}>
            <div data-brain="stack">
              <For each={groups().review}>{(entry) => <Draft entry={entry} />}</For>
            </div>
          </Show>
          <Caption title="vxs.brain.section.skills.used" />
          <Show when={groups().inUse.length > 0} fallback={<p data-brain="quiet">{t("vxs.brain.skills.unused")}</p>}>
            <div data-brain="list">
              <For each={groups().inUse}>{(entry) => <SkillRow entry={entry} />}</For>
            </div>
          </Show>
          <Show when={groups().archived.length > 0}>
            <Caption title="vxs.brain.section.skills.archived" />
            <div data-brain="list">
              <For each={groups().archived}>{(entry) => <SkillRow entry={entry} />}</For>
            </div>
          </Show>
        </Gate>
      </Show>
    </>
  )
}

function useSkill(entry: () => SkillEntry) {
  const brain = useBrain()
  const once = createOnce(brain.settled)
  return {
    update: (change: Change, done: string) =>
      once(() => brain.act((client) => client.memory.skills.update({ ...change, memoryID: entry().id }), done)),
    forget: () =>
      once(() =>
        brain.act((client) => client.memory.skills.forget({ memoryID: entry().id }), brain.t("vxs.brain.forgotten")),
      ),
  }
}

function Draft(props: { entry: SkillEntry }) {
  const brain = useBrain()
  const t = brain.t
  const skill = useSkill(() => props.entry)
  const [editing, setEditing] = createSignal(false)
  let root: HTMLElement | undefined
  useHandOver(() => root)
  const detail = brain.read((client) => client.memory.skills.get({ memoryID: props.entry.id }, { throwOnError: false }))
  const runs = createMemo(() => (detail.value?.evidence ?? []).filter((item) => item.type === "run"))
  const left = () => PENDING_DAYS - days(props.entry.createdAt)
  return (
    <article
      ref={(element) => (root = element)}
      data-brain="draft"
      aria-label={t("vxs.brain.skills.draft.label", { name: props.entry.skill.name })}
    >
      <div data-part="head">
        <Diamond />
        <span data-part="name" title={props.entry.skill.description}>
          {props.entry.skill.name}
        </span>
        <Tag>{t("vxs.brain.skills.draft")}</Tag>
        <Show when={props.entry.private}>
          <Tag>{t("vxs.brain.private")}</Tag>
        </Show>
        <span data-part="end" title={t("vxs.brain.skills.draft.expires.title", { days: PENDING_DAYS })}>
          {left() > 0
            ? t(left() === 1 ? "vxs.brain.skills.draft.expires.one" : "vxs.brain.skills.draft.expires", {
                days: left(),
              })
            : t("vxs.brain.skills.draft.expires.now")}
        </span>
      </div>
      <p data-part="line">
        <Words
          text={why({
            check: props.entry.skill.checks[0],
            sessions: new Set(runs().flatMap((item) => (item.sessionID ? [item.sessionID] : []))).size,
            lastAt: runs().at(-1)?.createdAt ?? props.entry.updatedAt,
          })}
        />
      </p>
      <Show when={props.entry.hold}>
        <p data-part="line">{typographic(holdLabel(props.entry.hold, "agent"))}</p>
      </Show>
      <Show when={props.entry.skill.instructionLikeFailure}>
        <p data-part="line">{t("vxs.brain.skills.instruction", { reason: SKILLS.instructionLike })}</p>
      </Show>
      <Show when={props.entry.skill.failure}>
        {(failure) => (
          <>
            <p data-part="line">{t("vxs.brain.skills.failure")}</p>
            <pre data-part="steps">{failure()}</pre>
          </>
        )}
      </Show>
      <Show when={!editing()} fallback={<SkillEditor entry={props.entry} onClose={() => setEditing(false)} />}>
        <pre data-part="steps">{props.entry.skill.procedure}</pre>
        <p data-part="line" data-check="">
          <Show when={props.entry.skill.checks[0]}>
            {(check) => (
              <>
                <Words text={t("vxs.brain.skills.check", { check: check() })} />{" "}
              </>
            )}
          </Show>
          {t("vxs.brain.skills.commands")}
        </p>
        <div data-part="buttons">
          <Action size={28} kind="ghost" onClick={() => setEditing(true)}>
            {t("vxs.brain.edit")}
          </Action>
          <Action
            size={28}
            kind="ghost"
            onClick={() => void skill.update({ action: "reject" }, t("vxs.brain.skills.rejected"))}
          >
            {t("vxs.brain.reject")}
          </Action>
          <Action
            size={28}
            kind="primary"
            onClick={() => void skill.update({ action: "approve" }, t("vxs.brain.skills.approved"))}
          >
            {t("vxs.brain.approve")}
          </Action>
        </div>
      </Show>
    </article>
  )
}

type Opened = "edit" | "steps" | "versions" | "share" | "forget"

function SkillRow(props: { entry: SkillEntry }) {
  const brain = useBrain()
  const t = brain.t
  const skill = useSkill(() => props.entry)
  const [open, setOpen] = createSignal<Opened>()
  const active = () => props.entry.status === "active"
  const info = () => props.entry.skill
  // Just approved: nothing to count or weigh yet, so the row says whose word it goes by.
  const fresh = () => active() && info().approvedBy === "user" && info().uses.loads === 0 && !props.entry.lastUsedAt
  const meta = () => {
    if (!active())
      return [
        t("vxs.brain.skills.archivedOn", { date: shortDate(props.entry.updatedAt) }),
        ...(info().sharedPath ? [t("vxs.brain.skills.kept")] : []),
      ].join(" · ")
    const uses = info().uses
    if (fresh()) return `${t("vxs.brain.skills.approved.you")} · ${t("vxs.brain.skills.unloaded")}`
    return [
      t(uses.loads === 1 ? "vxs.brain.skills.loads.one" : "vxs.brain.skills.loads", { count: uses.loads }),
      t(
        info().fading
          ? uses.passes === 1
            ? "vxs.brain.skills.passes.after.one"
            : "vxs.brain.skills.passes.after"
          : uses.passes === 1
            ? "vxs.brain.skills.passes.one"
            : "vxs.brain.skills.passes",
        { count: uses.passes },
      ),
      ...(uses.reverts > 0 ? [t("vxs.brain.skills.reverts", { count: uses.reverts })] : []),
      !props.entry.lastUsedAt
        ? t("vxs.brain.skills.unloaded")
        : days(props.entry.lastUsedAt) === 0
          ? t("vxs.brain.skills.used.today")
          : t("vxs.brain.skills.used", { days: days(props.entry.lastUsedAt) }),
    ].join(" · ")
  }
  const close = () => setOpen(undefined)
  let root: HTMLElement | undefined
  useHandOver(() => root)

  return (
    <article ref={(element) => (root = element)} data-brain="item" aria-label={info().name}>
      <div data-brain="row" data-height="52">
        <div data-part="text">
          <div data-part="line">
            <span data-part="mono" title={info().description}>
              {info().name}
            </span>
            <Show
              when={active()}
              fallback={<Tag>{t(info().sharedPath ? "vxs.brain.skills.shared" : "vxs.brain.archived")}</Tag>}
            >
              <Tag>{t("vxs.brain.skills.version", { version: info().version })}</Tag>
              <Show when={info().sharedPath}>
                <Tag>{t("vxs.brain.skills.shared")}</Tag>
              </Show>
              <For each={badges(info(), props.entry)}>
                {(badge) => (
                  <Tag dot="needs" title={typographic(BADGE_TITLES[badge] ?? "")}>
                    {badge}
                    <Show when={BADGE_TITLES[badge]}>{(text) => <Unseen>{typographic(text())}</Unseen>}</Show>
                  </Tag>
                )}
              </For>
            </Show>
          </div>
          <div data-part="meta" title={fared(info().uses)}>
            {meta()}
          </div>
        </div>
        <Show when={active() && !fresh()}>
          <Meter
            width={56}
            value={weight(info().proven)}
            tone={info().fading ? "needs" : "accent"}
            label={t(info().fading ? "vxs.brain.skills.weight.rarely" : "vxs.brain.skills.weight.often", {
              weight: (weight(info().proven) / 100).toString(),
            })}
          />
        </Show>
        <More label={t("vxs.brain.more", { name: info().name })} title={t("vxs.brain.skills.more.title")}>
          <VxsMenuItem onSelect={() => setOpen("steps")}>{t("vxs.brain.skills.body")}</VxsMenuItem>
          <Show when={active()}>
            <VxsMenuItem onSelect={() => setOpen("edit")}>{t("vxs.brain.edit")}</VxsMenuItem>
            <VxsMenuItem onSelect={() => setOpen("versions")}>{t("vxs.brain.skills.versions")}</VxsMenuItem>
            <Show when={undoable(props.entry)}>
              <VxsMenuItem onSelect={() => void skill.update({ action: "undo" }, t("vxs.brain.skills.undone"))}>
                {t("vxs.brain.skills.undo")}
              </VxsMenuItem>
            </Show>
            <VxsMenuItem onSelect={() => void skill.update({ action: "archive" }, t("vxs.brain.archived.done"))}>
              {t("vxs.brain.archive")}
            </VxsMenuItem>
            <Show when={shareable(props.entry)}>
              <VxsMenuItem onSelect={() => setOpen("share")}>{t("vxs.brain.skills.share")}</VxsMenuItem>
            </Show>
          </Show>
          <Show when={!active()}>
            <VxsMenuItem onSelect={() => void skill.update({ action: "restore" }, t("vxs.brain.restored"))}>
              {t("vxs.brain.restore")}
            </VxsMenuItem>
          </Show>
          <VxsMenuSeparator />
          <VxsMenuItem danger onSelect={() => setOpen("forget")}>
            {t("vxs.brain.forget.open")}
          </VxsMenuItem>
        </More>
      </div>
      <Switch>
        <Match when={open() === "edit"}>
          <Under>
            <SkillEditor entry={props.entry} onClose={close} />
          </Under>
        </Match>
        <Match when={open() === "steps"}>
          <Under>
            <Body entry={props.entry} onClose={close} />
          </Under>
        </Match>
        <Match when={open() === "versions"}>
          <Under>
            <Versions entry={props.entry} onClose={close} />
          </Under>
        </Match>
        <Match when={open() === "share"}>
          <Under>
            <Share entry={props.entry} onClose={close} />
          </Under>
        </Match>
        <Match when={open() === "forget"}>
          <Under>
            <Confirm
              label={t("vxs.brain.skills.forget.label", { name: info().name })}
              confirm={t("vxs.brain.forget")}
              onConfirm={async () => {
                if (await skill.forget()) close()
              }}
              onCancel={close}
            >
              {t("vxs.brain.skills.forget.question")}
            </Confirm>
          </Under>
        </Match>
      </Switch>
    </article>
  )
}

function Under(props: { children: JSX.Element }) {
  return <div data-brain="under">{props.children}</div>
}

/** What a skill holds, to read without changing it, and how its loads went. */
function Body(props: { entry: SkillEntry; onClose: () => void }) {
  const t = useBrain().t
  const info = () => props.entry.skill
  let root: HTMLDivElement | undefined
  useReturn(() => root)
  return (
    <div
      ref={(element) => (root = element)}
      role="group"
      aria-label={t("vxs.brain.skills.body")}
      onKeyDown={(event) => escape(event, props.onClose)}
    >
      <p>{info().description}</p>
      <p>{fared(info().uses)}</p>
      <pre data-brain="pre">{info().procedure}</pre>
      <Show when={info().checks.length > 0}>
        <p>{t("vxs.brain.skills.checks", { checks: info().checks.join(", ") })}</p>
      </Show>
      <Show when={info().commands.length > 0}>
        <p>{t("vxs.brain.skills.runs", { commands: info().commands.join(", ") })}</p>
      </Show>
      <Show when={info().failure}>
        {(failure) => (
          <>
            <p>{t("vxs.brain.skills.failure")}</p>
            <pre data-brain="pre">{failure()}</pre>
          </>
        )}
      </Show>
      <Action
        kind="ghost"
        data-focus=""
        ref={(element: HTMLButtonElement) => queueMicrotask(() => element.focus())}
        onClick={props.onClose}
      >
        {t("vxs.brain.close")}
      </Action>
    </div>
  )
}

function SkillEditor(props: { entry: SkillEntry; onClose: () => void }) {
  const brain = useBrain()
  const t = brain.t
  const skill = useSkill(() => props.entry)
  const [description, setDescription] = createSignal(props.entry.skill.description)
  const [procedure, setProcedure] = createSignal(props.entry.skill.procedure)
  let root: HTMLDivElement | undefined
  useReturn(() => root)
  return (
    <div
      ref={(element) => (root = element)}
      data-brain="editor"
      data-part="editor"
      onKeyDown={(event) => escape(event, props.onClose)}
    >
      <label>
        <span>{t("vxs.brain.skills.description")}</span>
        <textarea
          ref={(element) => onMount(() => element.focus())}
          data-focus=""
          rows={2}
          maxlength={200}
          value={description()}
          onInput={(event) => setDescription(event.currentTarget.value)}
        />
      </label>
      <label>
        <span>{t("vxs.brain.skills.steps")}</span>
        <textarea
          rows={6}
          data-mono=""
          maxlength={4000}
          value={procedure()}
          onInput={(event) => setProcedure(event.currentTarget.value)}
        />
      </label>
      <Show when={props.entry.skill.commands.length > 0}>
        <p data-brain="note">{t("vxs.brain.skills.runs", { commands: props.entry.skill.commands.join(", ") })}</p>
      </Show>
      <Show when={props.entry.skill.failure}>
        <p data-brain="note">{t("vxs.brain.skills.failure")}</p>
        <pre data-brain="pre">{props.entry.skill.failure}</pre>
      </Show>
      <div data-brain="buttons">
        <Action
          kind="primary"
          disabled={!description().trim() || !procedure().trim()}
          onClick={async () => {
            if (await skill.update({ description: description(), procedure: procedure() }, t("vxs.brain.skills.saved")))
              props.onClose()
          }}
        >
          {t("vxs.brain.save")}
        </Action>
        <Action kind="ghost" onClick={props.onClose}>
          {t("vxs.brain.cancel")}
        </Action>
      </div>
    </div>
  )
}

function Versions(props: { entry: SkillEntry; onClose: () => void }) {
  const brain = useBrain()
  const t = brain.t
  const skill = useSkill(() => props.entry)
  const detail = brain.read((client) => client.memory.skills.get({ memoryID: props.entry.id }, { throwOnError: false }))
  return (
    <Gate state={detail.state()} has={!!detail.value} retry={detail.retry}>
      <ul data-brain="versions" aria-label={t("vxs.brain.skills.versions")}>
        <Index each={detail.value?.versions ?? []}>
          {(item) => (
            <li>
              <span>{versionLabel(item(), props.entry.skill.version)}</span>
              <Show when={item().version !== props.entry.skill.version}>
                <Action
                  kind="ghost"
                  aria-label={t("vxs.brain.skills.version.restore", { version: item().version })}
                  onClick={() =>
                    void skill.update(
                      { action: "rollback", version: item().version },
                      t("vxs.brain.skills.version.restored", { version: item().version }),
                    )
                  }
                >
                  {t("vxs.brain.restore")}
                </Action>
              </Show>
            </li>
          )}
        </Index>
      </ul>
      <Action kind="ghost" onClick={props.onClose}>
        {t("vxs.brain.close")}
      </Action>
    </Gate>
  )
}

// The file as the engine will write it, or the refusal it would give, before the write. The directory reloads for the
// new settings once none of its sessions is busy.
function Share(props: { entry: SkillEntry; onClose: () => void }) {
  const brain = useBrain()
  const t = brain.t
  const [force, setForce] = createSignal(false)
  const [refusal, setRefusal] = createSignal("")
  const once = createOnce(brain.settled)
  const file = brain.read((client) =>
    client.memory.skills.sharePreview({ memoryID: props.entry.id }, { throwOnError: false }).then((result) => {
      if (result.error) setRefusal(errorMessage(result.error))
      return result
    }),
  )
  return (
    <div
      data-brain="share"
      role="group"
      aria-label={t("vxs.brain.skills.share.label", { name: props.entry.skill.name })}
    >
      <p>
        <Words text={t("vxs.brain.skills.share.text", { path: sharePath(props.entry.skill.name) })} />{" "}
        {typographic(SKILLS.share)}
      </p>
      <Show
        when={file.value}
        fallback={<p role={refusal() ? "alert" : "status"}>{refusal() || t("vxs.brain.skills.share.reading")}</p>}
      >
        <pre data-brain="pre">{file.value?.text}</pre>
      </Show>
      <Show when={file.value?.exists}>
        <label data-part="check">
          <input type="checkbox" checked={force()} onChange={(event) => setForce(event.currentTarget.checked)} />
          {t("vxs.brain.skills.share.replace")}
        </label>
      </Show>
      <div data-brain="buttons">
        <Action
          kind="primary"
          disabled={!file.value || (file.value.exists && !force())}
          onClick={async () => {
            const client = brain.client()
            const shared = await once(() =>
              brain.act(
                (current) => current.memory.skills.share({ memoryID: props.entry.id, force: force() }),
                t("vxs.brain.skills.share.done", {
                  path: sharePath(props.entry.skill.name),
                  next: typographic(SKILLS.shared),
                }),
                true,
              ),
            )
            if (!shared) return
            if (client) void reloadWhenIdle(client)
            props.onClose()
          }}
        >
          {t("vxs.brain.skills.share.write")}
        </Action>
        <Action kind="ghost" onClick={props.onClose}>
          {t("vxs.brain.cancel")}
        </Action>
      </div>
    </div>
  )
}
