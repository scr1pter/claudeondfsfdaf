// The words a card and a row say about an agent, and the search reads.
import { useLanguage } from "@/context/language"
import { usePlatform } from "@/context/platform"
import { externalRuntimeSetup } from "@/features/agents/external-runtimes"
import { costOf, lookOf, statusKeys, titleOf, whereOf, type DashboardAgent, type Where } from "./model"

export function useAgentWords() {
  const { t } = useLanguage()
  const platform = usePlatform()
  // The composer's rule for the same words (composer/where-chips.tsx).
  const mac = platform.os ? platform.os === "macos" : /mac/i.test(navigator.platform)
  const here = () => t(mac ? "vxs.composer.host.mac" : "vxs.composer.host.computer")
  const place = (where: Where) => (where === "cloud" ? t("vxs.agents.where.cloud") : here())
  const kind = (agent: DashboardAgent) =>
    whereOf(agent) === "installed" ? t("vxs.agents.where.installed") : "Vector"
  const runtime = (agent: DashboardAgent) => externalRuntimeSetup(agent.runtime)?.label
  const plural = (key: "changed" | "changed.short", count: number) =>
    t(count === 1 ? `vxs.agents.${key}.one` : `vxs.agents.${key}.other`, { count })

  return {
    t,
    where: (agent: DashboardAgent) => `${place(whereOf(agent))} · ${kind(agent)}`,
    whereFilter: (where: Where) => (where === "installed" ? t("vxs.agents.where.installed") : place(where)),
    changed: (count: number) => plural("changed", count),
    files: (count: number) => plural("changed.short", count),
    open: (agent: DashboardAgent) =>
      t("vxs.agents.open", { title: titleOf(agent), status: t(`vxs.agents.look.${lookOf(agent)}`) }),
    /** What the card has no room for: its name, state, the installed agent, the model, its group and what it cost. */
    tip: (agent: DashboardAgent, group: string | undefined) => {
      const details = [
        agent.name === titleOf(agent) ? undefined : agent.name,
        t(statusKeys[agent.status]),
        runtime(agent),
        agent.model,
        group && t("vxs.agents.group", { name: group }),
        costOf(agent),
      ].filter(Boolean)
      const cloud = agent.status === "needs review" ? "vxs.agents.cloud.tip" : "vxs.agents.watch.tip"
      const action = t(whereOf(agent) === "cloud" ? cloud : "vxs.agents.open.tip")
      return `${action}\n${details.join(" · ")}`
    },
    /** What a search also finds an agent by. */
    search: (agent: DashboardAgent, group: string | undefined) => [
      place(whereOf(agent)),
      kind(agent),
      runtime(agent),
      group && t("vxs.agents.group", { name: group }),
    ],
  }
}
