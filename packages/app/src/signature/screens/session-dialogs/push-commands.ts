// Push to GitHub… and Push to GitLab… in the ⌘K palette, for the open session. The menu has the board's GitHub row;
// GitLab, which no board draws a row for, is here, and only in the desktop app, which does the pushing, and for a
// session on this computer.
import type { useSessionActions } from "@/components/session/session-actions"
import { useCommand } from "@/context/command"
import { useLanguage } from "@/context/language"

export function usePushCommands(actions: () => ReturnType<typeof useSessionActions>) {
  const command = useCommand()
  const language = useLanguage()
  const api = (window as Window & { api?: { github?: unknown; gitlab?: unknown } }).api
  command.register("vxs-session-push", () => [
    {
      id: "vxs.session.push.github",
      title: language.t("vxs.dialogs.push.menu"),
      description: language.t("vxs.dialogs.push.menu.description"),
      category: language.t("command.category.session"),
      disabled: !api?.github || !actions().canPush(),
      shell: true,
      onSelect: () => void actions().pushToGitHub(),
    },
    {
      id: "vxs.session.push.gitlab",
      title: language.t("vxs.dialogs.push.menuGitlab"),
      description: language.t("vxs.dialogs.push.menu.description"),
      category: language.t("command.category.session"),
      disabled: !api?.gitlab || !actions().canPush(),
      shell: true,
      onSelect: () => void actions().pushToGitLab(),
    },
  ])
}
