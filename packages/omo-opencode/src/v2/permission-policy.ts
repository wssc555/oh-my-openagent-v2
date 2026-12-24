import { Plugin } from "@opencode/plugin"
import { OMC_AGENT_IDS } from "./agents"

/**
 * [OMC] V2 native runtime permission policy (audit O6c).
 *
 * Mounts `ctx.permission.hook("evaluate", ...)` with the minimal fail-open
 * surface:
 *
 *   - OMC-EXCLUSIVE actions (`call_omo_agent`, `background_*`) are upgraded to
 *     `allow` — the host has no built-in rule for them.
 *   - Host-SHARED actions (`glob`, `grep`, `lsp_*`) are upgraded to `allow`
 *     ONLY for OMC agents; other agents keep the host's own decision.
 *   - An explicit `deny` is NEVER overridden (user/host deny wins, matching
 *     the "user rules take priority" contract); only unset/`ask`/`allow`
 *     evaluations are touched.
 */

type PluginContext = Parameters<Parameters<typeof Plugin.define>[0]["setup"]>[0]

/** Actions only OMC registers — safe to auto-allow regardless of agent. */
export const OMC_EXCLUSIVE_ACTIONS: ReadonlySet<string> = new Set([
  "call_omo_agent",
  "background_task",
  "background_output",
  "background_cancel",
])

/** Actions the host also registers — auto-allow restricted to OMC agents. */
export const OMC_SHARED_ACTIONS: ReadonlySet<string> = new Set(["glob", "grep"])

export function isOmoOwnedAction(action: string): boolean {
  return OMC_EXCLUSIVE_ACTIONS.has(action) || OMC_SHARED_ACTIONS.has(action) || action.startsWith("lsp_")
}

export interface PermissionEvaluationLike {
  readonly action: string
  readonly agent?: string
  effect: string
}

/** Decides whether the evaluate hook may upgrade this evaluation to `allow`. */
export function shouldAutoAllow(evaluation: PermissionEvaluationLike): boolean {
  if (evaluation.effect === "deny") return false
  if (!isOmoOwnedAction(evaluation.action)) return false
  if (OMC_EXCLUSIVE_ACTIONS.has(evaluation.action)) return true
  // Host-shared actions (glob/grep/lsp_*): OMC agents only.
  const agent = evaluation.agent
  return agent !== undefined && OMC_AGENT_IDS.has(agent)
}

export async function registerPermissionPolicy(ctx: PluginContext): Promise<() => Promise<void>> {
  const registration = await ctx.permission.hook("evaluate", (evaluation) => {
    if (shouldAutoAllow(evaluation)) {
      evaluation.effect = "allow"
    }
  })
  return async () => {
    await registration.dispose()
  }
}
