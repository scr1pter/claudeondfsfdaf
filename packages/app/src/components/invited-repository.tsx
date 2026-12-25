// The repository of an invitation's link (`vector invite`), in the list of whoever opens the link: the folder the
// engine was started in, which it names itself. Its path belongs to another person's computer, so nobody who gets the
// link could be expected to look for it in the folder dialog.
import { onMount } from "solid-js"
import { useGlobal } from "@/context/global"
import type { ServerConnection } from "@/context/server"

/** Adds the folder once, when the page opens. The repositories already listed keep their order and the last used one. */
export function InvitedRepository(props: { server: ServerConnection.Any }) {
  const { sdk, projects } = useGlobal().ensureServerCtx(props.server)
  onMount(
    () =>
      void sdk.client.path
        .get()
        .then((result) => result.data && projects.open(result.data.directory))
        .catch(() => undefined),
  )
  return null
}
