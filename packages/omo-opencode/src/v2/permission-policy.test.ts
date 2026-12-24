import { describe, expect, it } from "bun:test"
import { OMC_AGENT_IDS } from "./agents"
import {
  OMC_EXCLUSIVE_ACTIONS,
  OMC_SHARED_ACTIONS,
  isOmoOwnedAction,
  registerPermissionPolicy,
  shouldAutoAllow,
} from "./permission-policy"

type Evaluation = { action: string; agent?: string; effect: string }

describe("V2 permission evaluate hook (O6c)", () => {
  it("partitions OMC-owned actions into exclusive and host-shared sets", () => {
    for (const action of ["call_omo_agent", "background_task", "background_output", "background_cancel"]) {
      expect(OMC_EXCLUSIVE_ACTIONS.has(action)).toBe(true)
    }
    expect(OMC_SHARED_ACTIONS.has("glob")).toBe(true)
    expect(OMC_SHARED_ACTIONS.has("grep")).toBe(true)
    expect(isOmoOwnedAction("lsp_diagnostics")).toBe(true)
    expect(isOmoOwnedAction("edit")).toBe(false)
    expect(isOmoOwnedAction("shell")).toBe(false)
    expect(isOmoOwnedAction("subagent")).toBe(false)
  })

  it("OMC_AGENT_IDS covers the full agent inventory (derived, no drift)", () => {
    expect(OMC_AGENT_IDS.has("oracle")).toBe(true)
    expect(OMC_AGENT_IDS.has("sisyphus-junior")).toBe(true)
    expect(OMC_AGENT_IDS.has("build")).toBe(false)
    expect(OMC_AGENT_IDS.size).toBe(10)
  })

  it("auto-allows OMC-exclusive actions regardless of agent", () => {
    expect(shouldAutoAllow({ action: "background_task", effect: "ask" })).toBe(true)
    expect(shouldAutoAllow({ action: "background_task", agent: "build", effect: "ask" })).toBe(true)
    expect(shouldAutoAllow({ action: "call_omo_agent", effect: "ask" })).toBe(true)
  })

  it("auto-allows host-shared actions only for OMC agents", () => {
    expect(shouldAutoAllow({ action: "glob", agent: "oracle", effect: "ask" })).toBe(true)
    expect(shouldAutoAllow({ action: "grep", agent: "sisyphus-junior", effect: "ask" })).toBe(true)
    expect(shouldAutoAllow({ action: "lsp_diagnostics", agent: "explore", effect: "ask" })).toBe(true)
    // non-OMC agent or unknown agent context: host decision stays
    expect(shouldAutoAllow({ action: "glob", agent: "build", effect: "ask" })).toBe(false)
    expect(shouldAutoAllow({ action: "glob", effect: "ask" })).toBe(false)
    expect(shouldAutoAllow({ action: "lsp_symbols", agent: "build", effect: "ask" })).toBe(false)
  })

  it("never overrides an explicit deny", () => {
    expect(shouldAutoAllow({ action: "background_task", effect: "deny" })).toBe(false)
    expect(shouldAutoAllow({ action: "glob", agent: "oracle", effect: "deny" })).toBe(false)
    expect(shouldAutoAllow({ action: "call_omo_agent", effect: "deny" })).toBe(false)
  })

  it("leaves non-OMC actions untouched", () => {
    expect(shouldAutoAllow({ action: "shell", effect: "ask" })).toBe(false)
    expect(shouldAutoAllow({ action: "edit", agent: "oracle", effect: "ask" })).toBe(false)
    expect(shouldAutoAllow({ action: "subagent", effect: "ask" })).toBe(false)
  })

  it("hook allows only qualifying evaluations and cleanup disposes", async () => {
    let callback: ((evaluation: Evaluation) => void) | undefined
    let disposed = false
    const ctx = {
      permission: {
        hook: async (_name: string, cb: (evaluation: Evaluation) => void) => {
          callback = cb
          return { dispose: async () => { disposed = true } }
        },
      },
    } as never

    const dispose = await registerPermissionPolicy(ctx)
    expect(callback).toBeDefined()

    const exclusive = { action: "background_task", effect: "ask" }
    callback?.(exclusive)
    expect(exclusive.effect).toBe("allow")

    const sharedOmc = { action: "glob", agent: "oracle", effect: "ask" }
    callback?.(sharedOmc)
    expect(sharedOmc.effect).toBe("allow")

    const sharedForeign = { action: "glob", agent: "build", effect: "ask" }
    callback?.(sharedForeign)
    expect(sharedForeign.effect).toBe("ask")

    const denied = { action: "background_task", effect: "deny" }
    callback?.(denied)
    expect(denied.effect).toBe("deny")

    const hostOwned = { action: "shell", effect: "ask" }
    callback?.(hostOwned)
    expect(hostOwned.effect).toBe("ask")

    await dispose()
    expect(disposed).toBe(true)
  })
})
