import pc from "picocolors"
import type { RunContext, Todo, ChildSession, SessionStatus } from "./types"
import { normalizeSDKResponse } from "../../shared"
import { TODO_METADATA_KEY } from "../../v2/orchestration"
import { getContinuationState, type ContinuationState } from "./continuation-state"

export async function checkCompletionConditions(ctx: RunContext): Promise<boolean> {
  try {
    const continuationState = await getContinuationState(ctx.directory, ctx.sessionID, ctx.client)

    if (continuationState.hasActiveHookMarker) {
      const reason = continuationState.activeHookMarkerReason ?? "continuation hook is active"
      logWaiting(ctx, reason)
      return false
    }

    if (!continuationState.hasTodoHookMarker && !(await areAllTodosComplete(ctx))) {
      return false
    }

    if (continuationState.hasActiveBackgroundTaskMarker) {
      logWaiting(ctx, continuationState.activeHookMarkerReason ?? "background tasks are active")
      return false
    }

    if (!(await areAllChildrenIdle(ctx))) {
      return false
    }

    if (!areContinuationHooksIdle(ctx, continuationState)) {
      return false
    }

    return true
  } catch (err) {
    console.error(pc.red(`[completion] API error: ${err}`))
    return false
  }
}

function areContinuationHooksIdle(ctx: RunContext, continuationState: ContinuationState): boolean {
  if (continuationState.hasActiveBoulder) {
    logWaiting(ctx, "boulder continuation is active")
    return false
  }

  if (continuationState.hasActiveRalphLoop) {
    logWaiting(ctx, "ralph-loop continuation is active")
    return false
  }

  return true
}

async function areAllTodosComplete(ctx: RunContext): Promise<boolean> {
  // V2 exposes no native session todo endpoint; the plugin persists the
  // todo array under the reserved `omc.todos` session-metadata key.
  const info = await ctx.client.session.get({ sessionID: ctx.sessionID })
  const raw = info.metadata?.[TODO_METADATA_KEY]
  const todos: Todo[] = Array.isArray(raw) ? (raw as unknown as Todo[]) : []

  const incompleteTodos = todos.filter((t) => t.status !== "completed" && t.status !== "cancelled")

  if (incompleteTodos.length > 0) {
    logWaiting(ctx, `${incompleteTodos.length} todos remaining`)
    return false
  }

  return true
}

async function areAllChildrenIdle(ctx: RunContext): Promise<boolean> {
  const allStatuses = await fetchAllStatuses(ctx)
  return areAllDescendantsIdle(ctx, ctx.sessionID, allStatuses)
}

async function fetchAllStatuses(ctx: RunContext): Promise<Record<string, SessionStatus>> {
  // V2 live status: `session.active()` lists only the sessions that are
  // currently running; anything absent is idle. There is no retry signal.
  const activeRes = await ctx.client.session.active()
  const active = normalizeSDKResponse(activeRes, {} as Record<string, { type: "running" }>)
  const statuses: Record<string, SessionStatus> = {}
  for (const sessionID of Object.keys(active)) {
    statuses[sessionID] = { type: "busy" }
  }
  return statuses
}

async function areAllDescendantsIdle(
  ctx: RunContext,
  sessionID: string,
  allStatuses: Record<string, SessionStatus>,
): Promise<boolean> {
  const childrenRes = await ctx.client.session.list({
    parentID: sessionID,
    directory: ctx.directory,
  })
  const children = normalizeSDKResponse(childrenRes.data, [] as ChildSession[])

  for (const child of children) {
    const status = allStatuses[child.id]
    if (status && status.type !== "idle") {
      logWaiting(ctx, `session ${child.id.slice(0, 8)}... is ${status.type}`)
      return false
    }

    const descendantsIdle = await areAllDescendantsIdle(ctx, child.id, allStatuses)
    if (!descendantsIdle) {
      return false
    }
  }

  return true
}

function logWaiting(ctx: RunContext, message: string): void {
  if (!ctx.verbose) {
    return
  }

  console.log(pc.dim(`  Waiting: ${message}`))
}
