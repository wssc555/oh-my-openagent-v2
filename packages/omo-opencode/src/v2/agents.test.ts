import { afterEach, describe, expect, it } from "bun:test"
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { registerAgents } from "./agents"

type CapturedAgent = {
  name?: unknown
  description?: string
  mode?: string
  system?: string
  hidden?: boolean
  permissions?: Array<{ action: string; resource: string; effect: string }>
}

function createFakeContext(directory: string) {
  const updated = new Map<string, CapturedAgent>()
  let defaultAgent: string | undefined
  const ctx = {
    location: { directory },
    agent: {
      transform: async (callback: (editor: unknown) => void) => {
        callback({
          update: (id: string, fn: (agent: CapturedAgent) => void) => {
            const agent: CapturedAgent = {}
            fn(agent)
            updated.set(id, agent)
          },
          get: () => undefined,
          default: (id: string) => {
            defaultAgent = id
          },
        })
        return { dispose: async () => {} }
      },
      list: async () => ({ data: [] }),
    },
    rpc: {
      register: async () => ({ dispose: async () => {} }),
    },
  }
  return { ctx, updated, defaultAgent: () => defaultAgent }
}

const originalHome = process.env.HOME
const originalUserProfile = process.env.USERPROFILE
const roots: string[] = []

afterEach(() => {
  if (originalHome === undefined) delete process.env.HOME
  else process.env.HOME = originalHome
  if (originalUserProfile === undefined) delete process.env.USERPROFILE
  else process.env.USERPROFILE = originalUserProfile
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true })
})

describe("registerAgents V2 permissions (O6a/O6b)", () => {
  it("transcribes agent rules with V2 action names (no legacy task/write/apply_patch)", async () => {
    const { ctx, updated } = createFakeContext(tmpdir())
    await registerAgents(ctx as never, { directory: tmpdir() })

    const oracle = updated.get("oracle")
    expect(oracle?.permissions).toEqual([
      { action: "edit", resource: "*", effect: "deny" },
      { action: "subagent", resource: "*", effect: "deny" },
    ])
    const junior = updated.get("sisyphus-junior")
    expect(junior?.permissions).toEqual([
      { action: "subagent", resource: "*", effect: "deny" },
      { action: "call_omo_agent", resource: "*", effect: "allow" },
    ])
    for (const agent of updated.values()) {
      for (const rule of agent.permissions ?? []) {
        expect(["write", "apply_patch", "task", "patch"]).not.toContain(rule.action)
      }
    }
  })

  it("merges user `agents.<name>.permission` overrides from the OMO config chain", async () => {
    const root = mkdtempSync(join(tmpdir(), "omo-agents-perm-"))
    roots.push(root)
    process.env.HOME = root
    process.env.USERPROFILE = root
    mkdirSync(join(root, ".omo"), { recursive: true })
    writeFileSync(
      join(root, ".omo", "omo.json"),
      JSON.stringify({
        agents: {
          oracle: { permission: { edit: "allow", bash: "allow" } },
          metis: { permissions: [{ action: "edit", resource: "*", effect: "allow" }] },
        },
      }),
    )

    const { ctx, updated } = createFakeContext(root)
    await registerAgents(ctx as never, { directory: root })

    const oracleRules = updated.get("oracle")?.permissions ?? []
    expect(oracleRules).toContainEqual({ action: "edit", resource: "*", effect: "allow" })
    expect(oracleRules).toContainEqual({ action: "shell", resource: "*", effect: "allow" })
    expect(oracleRules).not.toContainEqual({ action: "edit", resource: "*", effect: "deny" })
    // untouched built-in deny remains
    expect(oracleRules).toContainEqual({ action: "subagent", resource: "*", effect: "deny" })

    expect(updated.get("metis")?.permissions).toContainEqual({ action: "edit", resource: "*", effect: "allow" })
    expect(updated.get("metis")?.permissions).not.toContainEqual({ action: "edit", resource: "*", effect: "deny" })
  })
})
