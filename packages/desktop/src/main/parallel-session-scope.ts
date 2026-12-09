export type ParallelSessionScopeInput = {
  workspaceId: string
  workspaceName: string
  isolatedPath: string
  sourcePath: string
  parentSessionId?: string
  engineParentSessionId?: string
  provider?: string
  model?: string
  agent?: string
}

function validSessionParent(value?: string) {
  return value?.startsWith("ses") ? value : undefined
}

export function parallelSessionCreateRequest(input: ParallelSessionScopeInput) {
  const parentID = validSessionParent(input.engineParentSessionId) ?? validSessionParent(input.parentSessionId)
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
          parentSessionId: parentID,
        },
      },
    },
  }
}
