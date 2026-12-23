// Run a saved workflow (Workflows board, surface=workflow): the list, the form with its checked plan, and what the
// person is told once it runs. Checking and starting are today's (features/background-tasks/saved-workflow.ts).
import { VxsButton } from "@vectordevai/ui/signature/recipes/button"
import { VxsDialogBody, VxsDialogFooter } from "@vectordevai/ui/signature/recipes/dialog"
import { createEffect, createSignal, createUniqueId, For, Match, on, onCleanup, Show, Switch } from "solid-js"
import { useLanguage } from "@/context/language"
import { backgroundTasksPane } from "@/features/background-tasks/background-tasks-state"
import { createSavedWorkflow, type SavedWorkflowProps } from "@/features/background-tasks/saved-workflow"
import { inputFields, workflowFailure, type Issue, type Saved } from "@/features/background-tasks/workflow-model"
import { showToast } from "@/utils/toast"
import { CloseButton, LabelledField, SessionDialog } from "../../session-dialogs/frame"
import { boardOrder, isPlaybook, stageDetail, stageLine } from "./model"
import { Problems, Warnings } from "./notes"
import { useModelName } from "./model-name"
import { useOwnPanel } from "./own-panel"
import { PlanCard } from "./plan"
import { showStartedToast } from "./started-toast"

const issueLine = (issue: Issue) => (issue.path ? `${issue.path}: ${issue.message}` : issue.message)

export function WorkflowDialog(props: SavedWorkflowProps) {
  const language = useLanguage()
  const modelName = useModelName()
  const id = createUniqueId()
  const form = createSavedWorkflow(
    props,
    {
      started: (title) =>
        showStartedToast(
          {
            title: language.t("vxs.workflows.saved.started", { title }),
            text: language.t("vxs.workflows.saved.started.text"),
            action: language.t("vxs.workflows.saved.started.show"),
          },
          backgroundTasksPane.open,
        ),
      composed: () =>
        showToast({
          title: language.t("vxs.workflows.saved.composed"),
          description: language.t("vxs.workflows.saved.composed.text"),
        }),
      missed: (reason) =>
        showToast({
          variant: "error",
          title: language.t("vxs.workflows.saved.missed"),
          description: reason ?? language.t("vxs.workflows.missed.busy"),
        }),
    },
    useOwnPanel(),
  )
  let view: HTMLDivElement | undefined
  const working = () => form.state.checking || form.state.starting
  const focus = (selector: string) => view?.querySelector<HTMLElement>(selector)?.focus()

  // Run takes the place of Check plan. It waits as long as a double click may take, so that the second press of one
  // does not start a plan nobody has read.
  const [fresh, setFresh] = createSignal(false)
  createEffect(() => {
    setFresh(!!form.state.plan)
    const timer = setTimeout(() => setFresh(false), 500)
    onCleanup(() => clearTimeout(timer))
  })

  // What is on show: nothing while the list loads, then the failure, the list, or a workflow's form by its name.
  const shown = () => {
    if (form.list.loading) return
    return form.list.error ? { failed: true } : { name: form.selected()?.name }
  }
  createEffect(
    on(shown, (now, before) => {
      if (!now) return
      setTimeout(() => {
        // The list arrived after the dialog opened: a person who has moved on keeps their place.
        if (!before && !idle()) return
        if (now.failed) return focus("[data-part='error-row'] button")
        if (now.name) return focus("input, button[type='submit']")
        focus(
          before?.name ? `[data-workflow-name="${CSS.escape(before.name)}"]` : "[data-workflow-name]:not(:disabled)",
        )
      })
    }),
  )
  const idle = () => {
    const active = document.activeElement
    return !active || active === document.body || active.matches("[data-vxs-session-dialog]")
  }

  const step = (event: KeyboardEvent) => {
    if (event.altKey || event.metaKey || event.ctrlKey || event.shiftKey) return
    const rows = [...(view?.querySelectorAll<HTMLElement>("[data-workflow-name]:not(:disabled)") ?? [])]
    const at = rows.findIndex((row) => row === document.activeElement)
    const next = {
      ArrowDown: rows[(at + 1) % rows.length],
      ArrowUp: rows[at <= 0 ? rows.length - 1 : at - 1],
      Home: rows[0],
      End: rows.at(-1),
    }[event.key]
    if (!next) return
    event.preventDefault()
    next.focus()
  }

  const line = (item: Saved) => (issue: Issue) => {
    const blank = inputFields(item).some((field) => field.name === issue.path && field.required)
    return blank && !form.values[issue.path]?.trim()
      ? `${issue.path}: ${language.t("vxs.workflows.saved.missing")}`
      : issueLine(issue)
  }
  const submit = () => {
    if (form.state.checking) return language.t("vxs.workflows.checking")
    if (form.state.starting) return language.t("vxs.workflows.starting")
    if (!form.state.plan) return language.t("vxs.workflows.saved.check")
    return language.t(props.busy() ? "vxs.workflows.saved.ask" : "vxs.workflows.saved.run")
  }

  return (
    <SessionDialog
      name="workflow"
      width={560}
      maxHeight="88%"
      title={language.t("vxs.workflows.saved.title")}
      description={language.t("vxs.workflows.saved.description")}
      closeLabel={language.t("vxs.workflows.saved.close")}
      closeTitle={language.t("vxs.workflows.close.title")}
      ready={!form.list.loading}
    >
      <div ref={view} data-part="view" data-component="workflow-dialog">
        <Switch>
          <Match when={form.list.loading}>
            <VxsDialogBody>
              <p role="status" data-part="note">
                {language.t("vxs.workflows.saved.loading")}
              </p>
            </VxsDialogBody>
          </Match>
          <Match when={form.list.error}>
            <VxsDialogBody>
              <div data-part="error-row">
                <p role="alert" data-part="error">
                  {workflowFailure(form.list.error).message}
                </p>
                <VxsButton size={24} onClick={() => void form.refetch()}>
                  {language.t("vxs.dialogs.retry")}
                </VxsButton>
              </div>
            </VxsDialogBody>
          </Match>
          <Match when={form.selected()}>
            {(item) => (
              <form
                data-part="form"
                aria-busy={working()}
                onSubmit={(event) => {
                  event.preventDefault()
                  if (working() || fresh()) return
                  void (form.state.plan ? form.run() : form.check())
                }}
              >
                <VxsDialogBody>
                  <div data-part="workflow-title">{item().title}</div>
                  <div data-part="workflow-name">{item().name}</div>
                  <For
                    each={inputFields(item())}
                    fallback={<p data-part="no-inputs">{language.t("vxs.workflows.saved.noInputs")}</p>}
                  >
                    {(field, index) => (
                      <div data-part="input">
                        <LabelledField
                          id={`${id}-${index()}`}
                          label={
                            field.required
                              ? language.t("vxs.workflows.saved.required", { name: field.name })
                              : field.name
                          }
                          placeholder={field.placeholder}
                          spellcheck={false}
                          value={form.values[field.name] ?? ""}
                          // Not disabled: the field a person is in keeps the focus while the plan is checked.
                          readOnly={working()}
                          aria-required={field.required}
                          aria-invalid={form.state.issues.some((issue) => issue.path === field.name)}
                          aria-describedby={field.description ? `${id}-${index()}-about` : undefined}
                          onValue={(value) => form.change(field.name, value)}
                        />
                        <Show when={field.description}>
                          <p id={`${id}-${index()}-about`} data-part="note">
                            {field.description}
                          </p>
                        </Show>
                      </div>
                    )}
                  </For>
                  <Problems lines={form.state.issues.map(line(item()))} />
                  <Problems lines={form.state.error ? [form.state.error] : []} />
                  <Show when={form.state.plan}>
                    {(plan) => (
                      <PlanCard
                        title={plan().title}
                        plan={plan()}
                        line={(stage) => stageLine(stage, language.t)}
                        detail={(stage) => stageDetail(stage, language.t, modelName.full)}
                      />
                    )}
                  </Show>
                  <Warnings lines={form.state.warnings.map(issueLine)} />
                </VxsDialogBody>
                <VxsDialogFooter>
                  <Show when={!props.name || (form.list() ?? []).length > 1}>
                    <CloseButton disabled={working()} onClick={form.back}>
                      {language.t("vxs.workflows.saved.back")}
                    </CloseButton>
                  </Show>
                  <VxsButton type="submit" kind="primary" disabled={working() || fresh()}>
                    {submit()}
                  </VxsButton>
                </VxsDialogFooter>
              </form>
            )}
          </Match>
          <Match when={form.list()}>
            {(list) => (
              <VxsDialogBody>
                <Show when={form.picked()}>
                  {(name) => (
                    <p role="status" data-part="note">
                      {language.t("vxs.workflows.saved.unknown", { name: name() })}
                    </p>
                  )}
                </Show>
                <Show
                  when={list().length > 0}
                  fallback={<p data-part="note">{language.t("vxs.workflows.saved.empty")}</p>}
                >
                  <ul aria-label={language.t("vxs.workflows.saved.list")} data-part="saved" onKeyDown={step}>
                    <For each={boardOrder(list())}>
                      {(item) => (
                        <li>
                          <button
                            type="button"
                            data-component="vxs-workflow-row"
                            data-focus-ring="inset"
                            data-workflow-name={item.name}
                            disabled={!!item.issues?.length}
                            onClick={() => form.pick(item)}
                          >
                            <span data-part="row-title">
                              <span>{item.title}</span>
                              <Show when={isPlaybook(item)}>
                                <span data-part="playbook" title={language.t("vxs.workflows.saved.playbook.title")}>
                                  {language.t("vxs.workflows.saved.playbook")}
                                </span>
                              </Show>
                            </span>
                            <span data-part="row-text">
                              {`${item.name} · ${language.t(item.source === "repository" ? "vxs.workflows.saved.repository" : "vxs.workflows.saved.config")}`}
                            </span>
                            <Show when={item.description}>
                              <span data-part="row-text">{item.description}</span>
                            </Show>
                            <For each={item.issues}>
                              {(issue) => <span data-part="row-issue">{issueLine(issue)}</span>}
                            </For>
                          </button>
                        </li>
                      )}
                    </For>
                  </ul>
                </Show>
                <p data-part="more">{language.t("vxs.workflows.saved.more")}</p>
              </VxsDialogBody>
            )}
          </Match>
        </Switch>
      </div>
    </SessionDialog>
  )
}
