export type ParallelSessionScopeInput = {
  workspaceId: string
  workspaceName: string
  isolatedPath: string
  sourcePath: string
  /** The folder that was open, where that is one inside `sourcePath`. */
  openedPath?: string
  parentSessionId?: string
  engineParentSessionId?: string
  provider?: string
  model?: string
  agent?: string
}

function validSessionParent(value?: string) {
  return value?.startsWith("ses") ? value : undefined
}

/** The conversation a workspace's agent works for. A coordinated run's agent names the run before it. */
export function parallelSessionParent(input: { parentSessionId?: string; engineParentSessionId?: string }) {
  return validSessionParent(input.engineParentSessionId) ?? validSessionParent(input.parentSessionId)
}

export function parallelSessionCreateRequest(input: ParallelSessionScopeInput) {
  const parentID = parallelSessionParent(input)
  const query = new URLSearchParams({ directory: input.isolatedPath })
  return {
    path: `/session?${query.toString()}`,
    body: {
      // Parallel workspaces are complete sessions, not child/subagent
      // sessions. The task relationship stays in Vector metadata so each
      // workspace keeps the normal agent surface. They run on the V2 engine,
      // which has no subagents yet, so no judge or researcher runs in one.
      title: input.workspaceName,
      model:
        input.provider && input.model && !input.provider.startsWith("Current ")
          ? { providerID: input.provider, id: input.model }
          : undefined,
      metadata: {
        vector: {
          kind: "parallel-agent",
          workspaceId: input.workspaceId,
          sourcePath: input.sourcePath,
          openedPath: input.openedPath,
          parentSessionId: parentID,
        },
      },
    },
  }
}
