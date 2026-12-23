// The launcher's "Together" box: which group, where a new group works, and who may message whom.
import { createSignal, Show } from "solid-js"
import { collaborationLinkKey, type CollaborationShape } from "@/pages/layout-collaboration"
import type { TeamTopology } from "@/pages/layout-new"
import { useFrameContext } from "../../../frame/frame-context"
import { groupName, memberName } from "./model"
import { Choices, Keyed, NeedsGlyph } from "./parts"

const NEW = "new"

export function LauncherGroup() {
  const ctx = useFrameContext()
  const form = () => ctx.bridge.launcher
  const roster = () =>
    form()
      .roster()
      .map((member) => ({ id: member.id, name: memberName(member.name) ?? ctx.t("vxs.launcher.pairing.other") }))
  const solo = () => roster().length < 2
  // Coordinator and Custom are pressed with nobody to message yet: say why they stay off. Kept, they would store a
  // group in which nobody may message anybody.
  const [asked, setAsked] = createSignal(false)
  const joined = () =>
    form()
      .groups()
      .find((group) => group.id === form().group.get())
  const coordinator = () => roster().find((member) => member.id === form().coordinator.get()) ?? roster()[0]

  const pair = (shape: CollaborationShape) => {
    if (solo() && shape !== "all") {
      setAsked(true)
      return
    }
    setAsked(false)
    form().pairing.set(shape)
    if (shape === "coordinator" && !form().coordinator.get()) form().coordinator.set(roster()[0]?.id)
    // Seeded all-to-all, so unchecking one pair edits what the group does now instead of muting it.
    if (shape === "custom" && !form().links.get().length)
      form().links.set(
        roster().flatMap((from) =>
          roster()
            .filter((to) => to.id !== from.id)
            .map((to) => collaborationLinkKey(from.id, to.id)),
        ),
      )
  }
  const allow = (key: string, on: boolean) => {
    const rest = form()
      .links.get()
      .filter((item) => item !== key)
    form().links.set(on ? [...rest, key] : rest)
  }
  const about = () => {
    if (asked() && solo()) return ctx.t("vxs.launcher.pairing.solo")
    if (form().pairing.get() === "coordinator")
      return ctx.t("vxs.launcher.pairing.coordinatorAbout", { name: coordinator()?.name ?? "" })
    if (form().pairing.get() === "custom") return ctx.t("vxs.launcher.pairing.customAbout")
    return ctx.t("vxs.launcher.pairing.allAbout")
  }

  return (
    <div data-part="group">
      <Choices
        look="chips"
        label={ctx.t("vxs.launcher.group")}
        value={form().group.get() ?? NEW}
        items={[
          { id: NEW, label: ctx.t("vxs.launcher.group.new") },
          ...form()
            .groups()
            .map((group) => ({
              id: group.id,
              label: ctx.t("vxs.launcher.group.join", {
                name: groupName(group.name) ?? ctx.t("vxs.launcher.group.unnamed"),
              }),
              title:
                group.memberIds.length === 1
                  ? ctx.t("vxs.launcher.group.one")
                  : ctx.t("vxs.launcher.group.many", { count: group.memberIds.length }),
            })),
        ]}
        onChange={(id) => {
          setAsked(false)
          form().group.set(id === NEW ? undefined : id)
        }}
      />
      <Show when={!form().groups().length}>
        <p data-part="note">{ctx.t("vxs.launcher.group.first")}</p>
      </Show>
      <Show
        when={!joined()}
        fallback={
          <p data-part="note">
            {ctx.t(joined()?.topology === "shared-main" ? "vxs.launcher.group.joinsMain" : "vxs.launcher.group.joins")}
          </p>
        }
      >
        <div>
          <div data-part="setting">
            <span>{ctx.t("vxs.launcher.where")}</span>
            <Choices<TeamTopology>
              look="segments"
              fill
              label={ctx.t("vxs.launcher.where")}
              value={form().sharing.get()}
              items={[
                { id: "collaborative", label: ctx.t("vxs.launcher.where.branch") },
                { id: "shared-main", label: ctx.t("vxs.launcher.where.repository") },
              ]}
              onChange={(value) => form().sharing.set(value)}
            />
          </div>
          <div data-part="setting-about">
            <Show
              when={form().sharing.get() === "shared-main"}
              fallback={<span>{ctx.t("vxs.launcher.where.branchAbout")}</span>}
            >
              <span data-part="needs" aria-hidden="true">
                <NeedsGlyph size={10} />
              </span>
              <span>{ctx.t("vxs.launcher.where.repositoryAbout")}</span>
            </Show>
          </div>
        </div>
      </Show>
      <div>
        <div data-part="setting">
          <span>{ctx.t("vxs.launcher.pairing")}</span>
          <Choices<CollaborationShape>
            look="segments"
            fill
            label={ctx.t("vxs.launcher.pairing")}
            value={form().pairing.get()}
            items={[
              { id: "all", label: ctx.t("vxs.launcher.pairing.all") },
              { id: "coordinator", label: ctx.t("vxs.launcher.pairing.coordinator"), off: solo() },
              { id: "custom", label: ctx.t("vxs.launcher.pairing.custom"), off: solo() },
            ]}
            onChange={pair}
          />
        </div>
        <div data-part="setting-about" role="status">
          <span>{about()}</span>
        </div>
        <Show when={!solo() && form().pairing.get() === "coordinator"}>
          <div data-part="members">
            <Choices
              look="chips"
              label={ctx.t("vxs.launcher.pairing.coordinator")}
              value={coordinator()?.id}
              items={roster().map((member) => ({ id: member.id, label: member.name }))}
              onChange={(id) => form().coordinator.set(id)}
            />
          </div>
        </Show>
        <Show when={!solo() && form().pairing.get() === "custom"}>
          <div data-part="pairs">
            <table>
              <thead>
                <tr>
                  <th scope="col">{ctx.t("vxs.launcher.pairing.row")}</th>
                  <Keyed each={roster()}>
                    {(to) => (
                      <th scope="col" title={to().name}>
                        <span>{to().name}</span>
                      </th>
                    )}
                  </Keyed>
                </tr>
              </thead>
              <tbody>
                <Keyed each={roster()}>
                  {(from) => (
                    <tr>
                      <th scope="row" title={from().name}>
                        <span>{from().name}</span>
                      </th>
                      <Keyed each={roster()}>
                        {(to) => (
                          <td>
                            <Show when={from().id !== to().id} fallback="—">
                              <label>
                                <input
                                  type="checkbox"
                                  aria-label={ctx.t("vxs.launcher.pairing.cell", { from: from().name, to: to().name })}
                                  checked={form().links.get().includes(collaborationLinkKey(from().id, to().id))}
                                  onChange={(event) =>
                                    allow(collaborationLinkKey(from().id, to().id), event.currentTarget.checked)
                                  }
                                />
                              </label>
                            </Show>
                          </td>
                        )}
                      </Keyed>
                    </tr>
                  )}
                </Keyed>
              </tbody>
            </table>
          </div>
        </Show>
      </div>
    </div>
  )
}
