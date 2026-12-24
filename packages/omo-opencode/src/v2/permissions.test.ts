import { describe, expect, it } from "bun:test"
import {
  mergePermissionRules,
  normalizePermissionAction,
  normalizePermissionRules,
  permissionMapToRules,
} from "./permissions"

describe("V2 permission helpers (O6a/O6b)", () => {
  it("renames V1 action names to the official V2 names", () => {
    expect(normalizePermissionAction("bash")).toBe("shell")
    expect(normalizePermissionAction("task")).toBe("subagent")
    expect(normalizePermissionAction("write")).toBe("edit")
    expect(normalizePermissionAction("patch")).toBe("edit")
    expect(normalizePermissionAction("apply_patch")).toBe("edit")
    expect(normalizePermissionAction("read")).toBe("read")
    expect(normalizePermissionAction("question")).toBe("question")
  })

  it("converts a V1 permission map (including per-resource bash maps)", () => {
    const rules = permissionMapToRules({
      bash: { "git *": "allow", "rm *": "deny" },
      task: "deny",
      write: "ask",
    })
    expect(rules).toEqual([
      { action: "shell", resource: "git *", effect: "allow" },
      { action: "shell", resource: "rm *", effect: "deny" },
      { action: "subagent", resource: "*", effect: "deny" },
      { action: "edit", resource: "*", effect: "ask" },
    ])
  })

  it("accepts V2 `{ permissions: [...] }` arrays as well as V1 maps", () => {
    expect(
      normalizePermissionRules({
        permissions: [{ action: "edit", resource: "*", effect: "deny" }],
      }),
    ).toEqual([{ action: "edit", resource: "*", effect: "deny" }])
    expect(normalizePermissionRules({ read: "allow" })).toEqual([{ action: "read", resource: "*", effect: "allow" }])
    expect(normalizePermissionRules(undefined)).toBeUndefined()
  })

  it("merges user overrides on top of built-in rules (user wins)", () => {
    const base = [
      { action: "edit", resource: "*", effect: "deny" as const },
      { action: "subagent", resource: "*", effect: "deny" as const },
    ]
    const merged = mergePermissionRules(base, [{ action: "edit", resource: "*", effect: "allow" }])
    expect(merged).toEqual([
      { action: "subagent", resource: "*", effect: "deny" },
      { action: "edit", resource: "*", effect: "allow" },
    ])
  })

  it("never drops a built-in wildcard rule because of a specific-action override", () => {
    // multimodal-looker shape: deny(*) + allow(read)
    const base = [
      { action: "*", resource: "*", effect: "deny" as const },
      { action: "read", resource: "*", effect: "allow" as const },
    ]
    const merged = mergePermissionRules(base, [{ action: "read", resource: "*", effect: "deny" }])
    // user deny(read) replaces the built-in allow(read) and, being a user
    // deny, is placed FIRST so a first-match host honors it; the wildcard
    // deny survives (V1 deepMerge: only matching keys change)
    expect(merged).toEqual([
      { action: "read", resource: "*", effect: "deny" },
      { action: "*", resource: "*", effect: "deny" },
    ])
  })

  it("places user deny rules ahead of base rules (probe-gated conservative order)", () => {
    // PROBE-GATED: the host's rule-evaluation order is unknown. A user's
    // explicit wildcard deny is placed before a narrower base allow so a
    // first-match evaluator honors the deny; a specificity evaluator would
    // honor it anyway. If the runtime probe proves specificity-based
    // evaluation, this ordering can be relaxed.
    const base = [{ action: "read", resource: "*", effect: "allow" as const }]
    const merged = mergePermissionRules(base, [{ action: "*", resource: "*", effect: "deny" }])
    expect(merged).toEqual([
      { action: "*", resource: "*", effect: "deny" },
      { action: "read", resource: "*", effect: "allow" },
    ])
  })

  it("keeps base rules when the user denies a different action via wildcard (filter branch)", () => {
    // action-wildcard override never matches a specific base rule in the
    // filter predicate — the base deny survives and is re-ordered after the
    // user deny.
    const base = [{ action: "edit", resource: "*", effect: "deny" as const }]
    const merged = mergePermissionRules(base, [{ action: "*", resource: "*", effect: "deny" }])
    expect(merged).toEqual([
      { action: "*", resource: "*", effect: "deny" },
      { action: "edit", resource: "*", effect: "deny" },
    ])
  })

  it("treats an empty permission map as no override", () => {
    expect(normalizePermissionRules({})).toBeUndefined()
    expect(normalizePermissionRules({ permissions: [] })).toBeUndefined()
  })
})
