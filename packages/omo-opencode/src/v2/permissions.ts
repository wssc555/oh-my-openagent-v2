import { isPlainRecord } from "@oh-my-opencode/utils"

/**
 * [OMC] V2 permission helpers (audit O6a/O6b).
 *
 * V2 `Agent.Info.permissions` is an ordered array of `{ action, resource,
 * effect }` rules. The official migration renames a few V1 action names:
 *
 *   bash / write / patch / apply_patch / task
 *      → shell / edit / edit / edit / subagent
 *
 * V1 per-agent `permission` maps and the user config `agents.<name>.permission`
 * override are converted through the same table so built-in and user rules
 * speak the V2 action vocabulary.
 */

export type PermissionEffect = "allow" | "deny" | "ask"

export interface PermissionRule {
  readonly action: string
  readonly resource: string
  readonly effect: PermissionEffect
}

export const V1_TO_V2_PERMISSION_ACTION: Readonly<Record<string, string>> = {
  bash: "shell",
  task: "subagent",
  write: "edit",
  patch: "edit",
  apply_patch: "edit",
}

export function normalizePermissionAction(action: string): string {
  return V1_TO_V2_PERMISSION_ACTION[action] ?? action
}

function isPermissionEffect(value: unknown): value is PermissionEffect {
  return value === "allow" || value === "deny" || value === "ask"
}

/** Converts a V1 `permission` map (`{ tool: effect | { resource: effect } }`) to V2 rules. */
export function permissionMapToRules(permission: Record<string, unknown>): PermissionRule[] {
  const rules: PermissionRule[] = []
  for (const [rawAction, value] of Object.entries(permission)) {
    const action = normalizePermissionAction(rawAction)
    if (isPermissionEffect(value)) {
      rules.push({ action, resource: "*", effect: value })
      continue
    }
    if (isPlainRecord(value)) {
      for (const [resource, nested] of Object.entries(value)) {
        if (isPermissionEffect(nested)) {
          rules.push({ action, resource, effect: nested })
        }
      }
    }
  }
  return rules
}

/**
 * Accepts either the V1 map shape, the V2 `{ permissions: [...] }` shape, or a
 * bare V2 rule array. Returns `undefined` when the input carries no usable rules.
 */
export function normalizePermissionRules(raw: unknown): PermissionRule[] | undefined {
  if (Array.isArray(raw)) {
    const rules = raw.filter(
      (entry): entry is PermissionRule =>
        isPlainRecord(entry) &&
        typeof entry.action === "string" &&
        typeof entry.resource === "string" &&
        isPermissionEffect(entry.effect),
    )
    return rules.length > 0
      ? rules.map(({ action, resource, effect }) => ({ action, resource, effect }))
      : undefined
  }
  if (!isPlainRecord(raw)) return undefined
  if (Array.isArray(raw.permissions)) {
    return normalizePermissionRules(raw.permissions)
  }
  const rules = permissionMapToRules(raw)
  return rules.length > 0 ? rules : undefined
}

/**
 * Merges override rules on top of base rules with V1 deepMerge semantics
 * (user rules win): base rules for an overridden action/resource are dropped
 * and the override rules are appended.
 *
 * PROBE-GATED caveat: the V2 host's rule-evaluation ORDER is unknown (first
 * match vs specificity), so exact-over-wildcard precedence inside the merged
 * array is only approximated here. To stay conservative we place user `deny`
 * rules FIRST, so a first-match host still honors an explicit user deny even
 * when a base `allow` for a narrower action exists. If the runtime probe
 * (audit O6a acceptance) proves a specificity-based evaluator, this ordering
 * can be relaxed.
 */
export function mergePermissionRules(
  base: readonly PermissionRule[],
  overrides: readonly PermissionRule[],
): PermissionRule[] {
  if (overrides.length === 0) return [...base]
  const overrideDenies = overrides.filter((override) => override.effect === "deny")
  const overrideRest = overrides.filter((override) => override.effect !== "deny")
  const filteredBase = base.filter(
    (rule) =>
      !overrides.some(
        (override) =>
          override.action === rule.action &&
          (override.resource === "*" || override.resource === rule.resource),
      ),
  )
  return [...overrideDenies, ...filteredBase, ...overrideRest]
}
