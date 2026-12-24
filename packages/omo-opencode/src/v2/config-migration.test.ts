import { describe, expect, it } from "bun:test"
import { CONFIG_MIGRATION_GROUPS, migrateConfigFields } from "./config-migration"

const FULL_V1_CONFIG: Record<string, unknown> = {
  plugin: ["oh-my-agent"],
  provider: {
    openai: {
      npm: "@ai-sdk/openai",
      api: "https://api.openai.com/v1",
      options: { setCacheKey: true },
    },
  },
  mcp: {
    docs: {
      enabled: true,
      timeout: 5000,
      oauth: { clientId: "id", redirectUri: "https://example.test/cb" },
    },
  },
  enabled_providers: ["openai"],
  model: "openai/gpt-5",
  permission: { bash: "allow", task: "deny", write: "ask" },
  tools: { bash: true },
  agent: {
    oracle: {
      prompt: "read-only",
      disable: false,
      variant: "high",
      maxSteps: 5,
      request: { body: { temperature: 0.2 } },
    },
  },
  compaction: { preserve_recent_tokens: 1000, reserved: 200, tail_turns: 2, prune: true },
  skills: { paths: ["/opt/skills"], urls: ["https://example.test/skills"] },
  command: { review: { subtask: true } },
  reference: { docs: { path: "/docs" } },
  models: {
    tiny: {
      id: "tiny",
      tool_call: true,
      modalities: ["text"],
      cache_read: true,
      cache_write: false,
      options: { temperature: 0 },
      status: "deprecated",
      variants: { fast: {} },
    },
  },
  snapshot: true,
  attachment: true,
  autoupdate: true,
  small_model: "openai/mini",
  lsp: true,
  shell: "/bin/sh",
  logLevel: "debug",
  experimental: { legacyFlag: true },
}

describe("config migration dry-run (V1→V2, 19 groups)", () => {
  it("reports all 19 mapping groups for a config that exercises every group", () => {
    const { changes } = migrateConfigFields(FULL_V1_CONFIG)
    const reportedGroups = new Set(changes.map((change) => change.group))
    expect([...reportedGroups].sort()).toEqual([...CONFIG_MIGRATION_GROUPS].sort())
    expect(CONFIG_MIGRATION_GROUPS).toHaveLength(19)
  })

  it("applies only mechanical renames to the in-memory migrated object", () => {
    const { migrated } = migrateConfigFields(FULL_V1_CONFIG)
    expect(migrated.plugins).toEqual(["oh-my-agent"])
    expect(migrated.providers).toBeDefined()
    expect(migrated.mcp).toEqual({
      servers: {
        docs: {
          enabled: true,
          timeout: 5000,
          oauth: { clientId: "id", redirectUri: "https://example.test/cb" },
        },
      },
    })
    expect(migrated.commands).toEqual({ review: { subtask: true } })
    expect(migrated.references).toEqual({ docs: { path: "/docs" } })
    expect(migrated.snapshots).toBe(true)
    expect(migrated.media).toBe(true)
    expect(migrated.update).toBe(true)
    for (const oldKey of ["plugin", "provider", "command", "reference", "snapshot", "attachment", "autoupdate"]) {
      expect(Object.prototype.hasOwnProperty.call(migrated, oldKey)).toBe(false)
    }
    // Semantic-only fields are left untouched for V2's in-memory normalization.
    expect(migrated.permission).toEqual(FULL_V1_CONFIG.permission)
    expect(migrated.models).toEqual(FULL_V1_CONFIG.models)
    expect(migrated.compaction).toEqual(FULL_V1_CONFIG.compaction)
  })

  it("captures sub-field mappings (permissions, agents, provider, mcp oauth, models, compaction)", () => {
    const { changes } = migrateConfigFields(FULL_V1_CONFIG)
    const fields = changes.map((change) => change.field)
    expect(fields).toEqual(
      expect.arrayContaining([
        "permission.bash",
        "permission.task",
        "permission.write",
        "agents.oracle.prompt",
        "agents.oracle.disable",
        "agents.oracle.variant",
        "agents.oracle.maxSteps",
        "agents.oracle.request.body",
        "providers.openai.npm",
        "providers.openai.api",
        "providers.openai.options",
        "providers.openai.options.setCacheKey",
        "mcp.servers.docs.enabled",
        "mcp.servers.docs.timeout",
        "mcp.servers.docs.oauth.clientId",
        "mcp.servers.docs.oauth.redirectUri",
        "models.tiny.id",
        "models.tiny.tool_call",
        "models.tiny.status",
        "compaction.preserve_recent_tokens",
        "compaction.reserved",
      ]),
    )
    const byField = new Map(changes.map((change) => [change.field, change]))
    expect(byField.get("permission.bash")?.to).toContain("shell")
    expect(byField.get("permission.task")?.to).toContain("subagent")
    expect(byField.get("permission.write")?.to).toContain("edit")
    expect(byField.get("mcp.servers.docs.oauth.clientId")?.to).toContain("client_id")
    expect(byField.get("compaction")?.to).toBe("keep")
  })

  it("reports warning entries for ignored fields but leaves them out of migrated changes", () => {
    const { changes } = migrateConfigFields(FULL_V1_CONFIG)
    const warnings = changes.filter((change) => change.group === "warnings")
    expect(warnings.map((change) => change.field)).toEqual(
      expect.arrayContaining(["compaction.tail_turns", "compaction.prune", "logLevel", "experimental"]),
    )
    const ignored = changes.filter((change) => change.group === "ignored")
    expect(ignored.map((change) => change.field)).toContain("shell")
  })

  it("does not mutate the caller's config object", () => {
    const input = { plugin: ["a"], command: { x: {} } }
    const snapshot = structuredClone(input)
    migrateConfigFields(input)
    expect(input).toEqual(snapshot)
  })

  it("keeps the V2 value and warns when V1 and V2 keys coexist", () => {
    const { changes, migrated } = migrateConfigFields({
      plugin: ["v1-plugin"],
      plugins: ["v2-plugin"],
      snapshot: "v1",
      snapshots: "v2",
      attachment: "v1-media",
      media: null,
    })
    // V2 wins: the V1 key is dropped, the V2 value untouched.
    expect(migrated.plugins).toEqual(["v2-plugin"])
    expect(migrated.snapshots).toBe("v2")
    expect(Object.prototype.hasOwnProperty.call(migrated, "plugin")).toBe(false)
    expect(Object.prototype.hasOwnProperty.call(migrated, "snapshot")).toBe(false)
    const conflicts = changes.filter((change) => change.kind === "warning")
    expect(conflicts.map((change) => change.field)).toEqual(["plugin", "snapshot"])
    for (const conflict of conflicts) {
      expect(conflict.note).toContain("V2 wins")
    }
    // a null/empty V2 value is not a real conflict: the V1 value applies
    expect(migrated.media).toBe("v1-media")
    expect(changes.find((change) => change.field === "attachment")?.kind).toBe("rename")
  })
})
