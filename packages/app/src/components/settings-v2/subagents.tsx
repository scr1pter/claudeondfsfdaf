import "@/features/background-tasks/background-tasks.css"
import { For, Show } from "solid-js"
import { ConnectedTools } from "@/features/connect/connected-tools"
import type { Config } from "@vectordevai/sdk/v2/client"
import { Button } from "@vectordevai/ui/button"
import { useDialog } from "@vectordevai/ui/context/dialog"
import { Dialog } from "@vectordevai/ui/dialog"
import { Switch } from "@vectordevai/ui/v2/switch-v2"
import { SelectV2 } from "@vectordevai/ui/v2/select-v2"
import { GENERAL_SUBAGENT_ID } from "@vectordevai/session-ui/subagent-identity"
import { SUBAGENT_IDENTITIES, SubagentAvatar } from "@/features/agents/identities"
import { useLanguage } from "@/context/language"
import { useServerSync } from "@/context/server-sync"
import { SettingsPlaybooks } from "./playbooks"
import { SPECIALIST_IDS, stopWorkDescription } from "./subagent-switches"
import { LEGACY_FACTS, subagentFacts } from "./subagent-facts"
import { SUBAGENT_LIMIT_FIELDS } from "./subagent-limits"
import { useAgentSwitches, type StopWorkQuestion } from "./use-agent-switches"
import { useSubagentLimits } from "./use-subagent-limits"
import { CEILING_FIELDS } from "./workflow-settings-model"
import { useRunningWork } from "./use-running-work"
import { FIXED_TEXT, MODE_OPTIONS, useWorkflowForm } from "./use-workflow-form"
import { SettingsVectorScopeV2 } from "./vectorscope"
import { useVectorScopeAccess } from "./use-vectorscope"

// Vector hands work to two kinds of subagent, and this page explains both.
// Subagents are the engine's general-purpose `general` agent, which the main
// agent starts on its own for independent, substantial parts of a task, in
// parallel; small or tightly coupled work it does itself. Subagent specialists
// are every other agent, each with one focus; user-defined agents count as
// specialists too.
// The page has a switch for General subagents, one for each specialist that
// ships with Vector and one for all of those specialists at once. Each writes
// `agent.<id>.disable` to the connected engine's global config, saved
// together when flipped in quick succession (subagent-switches.ts). The page
// reads that config from server sync, so it waits for the saved value instead
// of showing the default, and it asks first when a change would stop running
// sessions. Agents the user defined have no switch: they live in the
// user's own config. No directory store is needed, so the page works where
// none exists.

const LEGEND = [
  { status: "running", label: "Running" },
  { status: "waiting", label: "Waiting on you" },
  { status: "done", label: "Done" },
  { status: "failed", label: "Failed" },
  { status: "pending", label: "Not started" },
] as const

// Saving a switch reloads the engine's state: each folder reloads once its
// turns and subagents end, and the reload stops its background commands, so
// the page asks first whenever something is working.
function DialogStopRunningWork(props: StopWorkQuestion) {
  const dialog = useDialog()
  return (
    <Dialog title={props.title} description={stopWorkDescription(props.work)} fit>
      <div class="flex flex-col gap-4 pl-6 pr-2.5 pb-3">
        <div class="flex justify-end gap-2">
          <Button variant="ghost" size="large" onClick={() => dialog.close()}>
            Cancel
          </Button>
          <Button
            variant="primary"
            size="large"
            onClick={() => {
              dialog.close()
              props.onConfirm()
            }}
          >
            {props.confirm}
          </Button>
        </div>
      </div>
    </Dialog>
  )
}

export function SettingsSubagentsV2(props: { directory?: string }) {
  const serverSync = useServerSync()
  const language = useLanguage()
  const dialog = useDialog()
  // 1.99.113 engines: delegation on ordinary work, the limits and workflows (I30). The limits and workflow settings
  // are the owner's: only the owner may change the global config, and a guest is refused the owner-only saved
  // workflows route, which tells the two apart.
  const work = useRunningWork()
  const { capabilities, owner, currentWork, saveConfig } = work
  const scope = useVectorScopeAccess(work)
  const specialists = SPECIALIST_IDS.flatMap((id) => SUBAGENT_IDENTITIES[id] ?? [])

  const { loaded, saver, anySpecialist, flip, confirmSave } = useAgentSwitches({
    currentWork,
    // The question opens over Settings (push, not show): show would close Settings, and this page and its saver with it.
    ask: (question) => void dialog.push(() => <DialogStopRunningWork {...question} />),
  })
  const ownerSettings = () => capabilities().subagentLimits && owner() === true
  const unknown = () => (
    <span class="settings-v2-row-description">
      {serverSync().globalConfigFailed()
        ? "Could not read this setting. Reopen Settings to try again."
        : language.t("common.loading")}
    </span>
  )

  return (
    <section class="settings-v2-page">
      <div class="settings-v2-page-hero">
        <div>
          <p class="settings-v2-page-kicker">Subagents</p>
          <h2 class="settings-v2-page-title">Subagents and subagent specialists</h2>
          <p class="settings-v2-page-subtitle">
            Vector's agent can hand independent parts of a task to other agents and keep working. There are two kinds,
            and you will see both in the chat and in Background tasks.
          </p>
        </div>
      </div>

      <div class="settings-v2-card settings-v2-card--wide">
        <div class="settings-v2-card-head" style={{ "grid-template-columns": "1fr" }}>
          <div class="settings-v2-card-copy">
            <h3 class="settings-v2-card-title">Subagents</h3>
            <p class="settings-v2-card-description">
              General-purpose agents that Vector's agent starts on its own for independent, substantial parts of a task,
              all running at the same time. Small or tightly coupled work it does itself.
            </p>
          </div>
        </div>
        <div class="settings-v2-card-body">
          <div class="settings-v2-row-modern">
            <div class="settings-v2-row-copy">
              <div class="settings-v2-row-title">General subagents</div>
              <div class="settings-v2-row-description">
                Vector's agent hands independent, substantial parts of a task to general-purpose subagents that run in
                parallel. Turn this off to keep that work in the main agent; subagent specialists still work. A change
                stops background commands and lets work in progress finish with the current setting, so Vector asks
                first when something is running.
              </div>
            </div>
            <div class="settings-v2-row-control settings-v2-row-control--compact">
              <Show when={loaded()} fallback={unknown()}>
                <Switch
                  checked={saver.enabled(GENERAL_SUBAGENT_ID)}
                  onChange={(next) =>
                    flip([GENERAL_SUBAGENT_ID], next, `Turn general subagents ${next ? "on" : "off"}?`)
                  }
                  hideLabel
                >
                  General subagents
                </Switch>
              </Show>
            </div>
          </div>
          <div class="settings-v2-row-modern">
            <div class="settings-v2-row-copy">
              <div class="settings-v2-row-title">Subagent specialists</div>
              <div class="settings-v2-row-description">
                Named agents with one focus each, such as Review and Security. Turn this off to keep all of their work
                in the main agent, or turn them off one at a time under Subagent specialists below. Build, Plan, general
                subagents and agents you define yourself are not changed, and Vector's own helpers, such as a
                Vectorscope review, keep working. As with General subagents, Vector asks first when something is
                running.
              </div>
            </div>
            <div class="settings-v2-row-control settings-v2-row-control--compact">
              <Show when={loaded()} fallback={unknown()}>
                <Switch
                  checked={anySpecialist()}
                  onChange={(next) =>
                    flip(SPECIALIST_IDS, next, `Turn all subagent specialists ${next ? "on" : "off"}?`)
                  }
                  hideLabel
                >
                  Subagent specialists
                </Switch>
              </Show>
            </div>
          </div>
          <div class="settings-v2-row-modern settings-v2-row-modern--stacked">
            <div class="settings-v2-row-copy">
              <div class="settings-v2-row-title">In the terminal</div>
              <div class="settings-v2-row-description">
                The terminal reads its own config file. To turn subagents off there, set agent.general.disable to true
                in ~/.config/vector/vector.json {"(%USERPROFILE%\\.config\\vector\\vector.json on Windows)"}, or the
                specialist's own name for a subagent specialist, for example agent.review.disable. It takes effect the
                next time you start Vector in the terminal. The same settings in a repository's vector.json turn them
                off for that repository everywhere, whatever these switches say.
              </div>
            </div>
          </div>
          <For
            each={
              capabilities().workDelegation
                ? subagentFacts(serverSync().globalConfig(), owner() === false)
                : LEGACY_FACTS
            }
          >
            {(fact) => (
              <div class="settings-v2-row-modern settings-v2-row-modern--stacked">
                <div class="settings-v2-row-copy">
                  <div class="settings-v2-row-title">{fact.title}</div>
                  <div class="settings-v2-row-description">{fact.description}</div>
                </div>
              </div>
            )}
          </For>
          <Show when={!capabilities().workDelegation}>
            <div class="settings-v2-row-modern settings-v2-row-modern--stacked" data-component="subagents-update">
              <div class="settings-v2-row-copy">
                <div class="settings-v2-row-title">Update this engine</div>
                <div class="settings-v2-row-description">
                  This engine predates 1.99.113. Updated, it hands parts of ordinary work to subagents, caps how many
                  run at once and their spend, and runs workflows.
                </div>
              </div>
            </div>
          </Show>
          <div class="settings-v2-row-modern settings-v2-row-modern--stacked">
            <div class="settings-v2-row-copy">
              <div class="settings-v2-row-title">How Background tasks marks them</div>
              <div class="settings-v2-row-description">
                Each agent is one mark: a square for a subagent, a dot for a subagent specialist. Its colour says where
                it is.
              </div>
              <ul class="vector-bg-tasks-legend" aria-label="Status colours">
                <For each={LEGEND}>
                  {(item) => (
                    <li class="vector-bg-tasks-legend-item">
                      <span class="vector-bg-tasks-square" data-status={item.status} aria-hidden="true" />
                      <span
                        class="vector-bg-tasks-square"
                        data-status={item.status}
                        data-kind="specialist"
                        aria-hidden="true"
                      />
                      {item.label}
                    </li>
                  )}
                </For>
              </ul>
            </div>
          </div>
        </div>
      </div>

      <Show when={ownerSettings() && serverSync().globalConfig()}>
        {(config) => (
          <>
            <SubagentLimitsCard config={config()} confirm={confirmSave} save={saveConfig} />
            <WorkflowsCard config={config()} confirm={confirmSave} save={saveConfig} />
            <Show when={scope.offered()}>
              <SettingsVectorScopeV2 config={config()} confirm={confirmSave} save={scope.save} />
            </Show>
          </>
        )}
      </Show>

      <div class="settings-v2-card settings-v2-card--wide">
        <div class="settings-v2-card-head" style={{ "grid-template-columns": "1fr" }}>
          <div class="settings-v2-card-copy">
            <h3 class="settings-v2-card-title">Subagent specialists</h3>
            <p class="settings-v2-card-description">
              Named agents with one focus each and the permissions to match. Vector calls one when part of a task fits
              its focus. To ask for one yourself, type @ and its name in the composer.
            </p>
          </div>
        </div>
        <div class="settings-v2-card-body">
          <For each={specialists}>
            {(identity) => (
              <div
                class="settings-v2-row-modern settings-v2-specialist"
                data-off={loaded() && !saver.enabled(identity.id) ? "" : undefined}
              >
                <SubagentAvatar id={identity.id} size={30} />
                <div class="settings-v2-row-copy">
                  <div class="settings-v2-pet-name">
                    {identity.name}
                    <span class="settings-v2-pet-species">{identity.summary}</span>
                    <Show when={identity.readOnly}>
                      <span class="settings-v2-pet-badge">read-only</span>
                    </Show>
                    <span class="settings-v2-pet-id">{identity.id}</span>
                  </div>
                  <div class="settings-v2-row-description">{identity.detail}</div>
                </div>
                <div class="settings-v2-row-control settings-v2-row-control--compact">
                  <Show when={loaded()}>
                    <Switch
                      checked={saver.enabled(identity.id)}
                      onChange={(next) =>
                        flip([identity.id], next, `Turn the ${identity.name} specialist ${next ? "on" : "off"}?`)
                      }
                      hideLabel
                    >
                      {`${identity.name} specialist`}
                    </Switch>
                  </Show>
                </div>
              </div>
            )}
          </For>
          <p class="settings-v2-row-description">
            Explore, Review, Security and Judge can read your repository and run checks, but cannot edit it. In Plan
            mode, Vector uses only Explore, Review and Security, and with Judge off it skips the LLM-as-a-judge check. A
            specialist you turn off leaves the @ list and Vector stops calling it, but Vectorscope still reviews with
            Review and Security. Specialists keep working when General subagents is off. Agents you define yourself
            count as subagent specialists too, and these switches leave them alone.
          </p>
        </div>
      </div>
      <Show when={capabilities().connections}>
        <ConnectedTools
          directory={props.directory}
          config={serverSync().globalConfig()}
          confirm={confirmSave}
          save={(patch) =>
            serverSync()
              .updateConfig(patch)
              .then(() => undefined)
          }
        />
      </Show>
    </section>
  )
}

type CardProps = {
  config: Config & { locked?: readonly string[] }
  /** Asks first when running work would stop, then applies. */
  confirm: (title: string, apply: () => void) => void
  save: (patch: Config) => Promise<void>
}

// Settings → Agents → Limits (5.B.11): `budget.subagents` running, per_request and usd in the global config.
function SubagentLimitsCard(props: CardProps) {
  const { draft, setDraft, error, saving, save, reset } = useSubagentLimits(props)
  return (
    <div class="settings-v2-card settings-v2-card--wide" data-component="subagent-limits">
      <div class="settings-v2-card-head" style={{ "grid-template-columns": "1fr" }}>
        <div class="settings-v2-card-copy">
          <h3 class="settings-v2-card-title">Limits</h3>
          <p class="settings-v2-card-description">
            How many subagents run at once in a conversation, how many one request may start, and what they may spend
            together. A repository may only lower the counts, and never sets the spend ceiling. Saving reloads the
            engine, so Vector asks first when something is running.
          </p>
        </div>
      </div>
      <div class="settings-v2-card-body">
        <For each={SUBAGENT_LIMIT_FIELDS}>
          {(field) => (
            <label class="settings-v2-field">
              <span class="settings-v2-field-label">{field.label}</span>
              <input
                class="settings-v2-textarea"
                inputmode={field.key === "usd" ? "decimal" : "numeric"}
                placeholder={field.placeholder}
                disabled={saving()}
                value={draft[field.key]}
                onInput={(event) => setDraft(field.key, event.currentTarget.value)}
              />
              <span class="settings-v2-row-description">{field.description}</span>
            </label>
          )}
        </For>
        <Show when={error()}>
          <p class="settings-v2-error" role="alert">
            {error()}
          </p>
        </Show>
        <div class="flex justify-end gap-2">
          <Button variant="ghost" size="normal" disabled={saving()} onClick={reset}>
            Reset to defaults
          </Button>
          <Button variant="primary" size="normal" disabled={saving()} onClick={save}>
            Save limits
          </Button>
        </div>
      </div>
    </div>
  )
}

// Settings → Agents → Workflows (5.I.4): on or off, ask or allow, and the ceilings of one run (`budget.workflow`).
function WorkflowsCard(props: CardProps) {
  const { settings, fixed, draft, setDraft, error, saving, toggle, pickMode, save, reset } = useWorkflowForm(props)
  return (
    <div class="settings-v2-card settings-v2-card--wide" data-component="workflow-settings">
      <div class="settings-v2-card-head" style={{ "grid-template-columns": "1fr" }}>
        <div class="settings-v2-card-copy">
          <h3 class="settings-v2-card-title">Workflows</h3>
          <p class="settings-v2-card-description">
            A workflow runs many subagents in stages from a declarative plan, which Vector shows you before anything
            runs. A plan past these limits, one that follows web or MCP content, or one an agent's program asked for,
            asks every time, whatever you choose here.
          </p>
        </div>
      </div>
      <div class="settings-v2-card-body">
        <div class="settings-v2-row-modern">
          <div class="settings-v2-row-copy">
            <div class="settings-v2-row-title">Workflows</div>
            <div class="settings-v2-row-description">
              Let the agent run workflows, and let you start saved ones with /workflow. Off removes the workflow tool.
              <Show when={fixed()}>{(by) => <> {FIXED_TEXT[by()]}</>}</Show>
            </div>
          </div>
          <div class="settings-v2-row-control settings-v2-row-control--compact">
            <Switch checked={settings().enabled} disabled={saving() || !!fixed()} onChange={toggle} hideLabel>
              Workflows
            </Switch>
          </div>
        </div>
        <Show when={settings().enabled}>
          <div class="settings-v2-row-modern">
            <div class="settings-v2-row-copy">
              <div class="settings-v2-row-title">Before a run</div>
              <div class="settings-v2-row-description">Whether a plan within these limits waits for your approval.</div>
            </div>
            <div class="settings-v2-row-control">
              <SelectV2
                appearance="inline"
                options={[...MODE_OPTIONS]}
                current={MODE_OPTIONS.find((option) => option.value === settings().mode) ?? MODE_OPTIONS[0]}
                value={(option) => option.value}
                label={(option) => option.label}
                disabled={!!fixed()}
                onSelect={(option) => option && pickMode(option.value)}
              />
            </div>
          </div>
        </Show>
        <For each={CEILING_FIELDS}>
          {(field) => (
            <label class="settings-v2-field">
              <span class="settings-v2-field-label">{field.label}</span>
              <input
                class="settings-v2-textarea"
                inputmode={field.integer ? "numeric" : "decimal"}
                placeholder={field.placeholder}
                disabled={saving()}
                value={draft[field.key] ?? ""}
                onInput={(event) => setDraft(field.key, event.currentTarget.value)}
              />
            </label>
          )}
        </For>
        <Show when={error()}>
          <p class="settings-v2-error" role="alert">
            {error()}
          </p>
        </Show>
        <div class="flex justify-end gap-2">
          <Button variant="ghost" size="normal" disabled={saving()} onClick={reset}>
            Reset to defaults
          </Button>
          <Button variant="primary" size="normal" disabled={saving()} onClick={save}>
            Save workflow limits
          </Button>
        </div>
        <SettingsPlaybooks />
      </div>
    </div>
  )
}
