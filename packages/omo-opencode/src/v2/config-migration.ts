import { existsSync, readFileSync } from "node:fs"
import { homedir } from "node:os"
import { join } from "node:path"
import type { Plugin } from "@opencode/plugin"
import { z } from "zod"

/**
 * [OMC] v2 config/installer migration dry-run (task 14c).
 *
 * Ports the V1 config-manipulation/installer flow (`src/cli/config-manager/*`:
 * `addPluginToOpenCodeConfig` writes the `plugin` array; `ensureTuiPluginEntry`
 * writes the terminal config) to the V2 field layout, as a DRY-RUN only.
 *
 * V1 → V2 field/file renames (source of truth: docs/v2-config-normalization.md
 * + the installed 2.0.20 `@opencode/schema` `dist/config.d.ts`):
 *
 *   - `plugin`            → `plugins`        (rename)
 *   - `provider`          → `providers`      (rename)
 *   - `mcp` (flat map)    → `mcp.servers`    (nested restructure)
 *   - `enabled_providers` → `experimental.policies` (semantic; V2 auto-normalizes)
 *   - `model` (string)    → `{providerID, model}`   (semantic; V2 auto-splits)
 *   - `tui.json`          → `cli.json`       (file rename)
 *
 * This module NEVER writes to a config file; it only produces a rename report
 * (and a best-effort in-memory migration of the mechanical renames). The user's
 * production config is untouched.
 */

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

type PluginContext = Parameters<Parameters<typeof Plugin.define>[0]["setup"]>[0]

export type ConfigFieldChangeKind = "rename" | "nested-restructure" | "semantic" | "ignored" | "warning"

/**
 * The 19 V1→V2 config mapping groups covered by the dry-run report
 * (docs/v2-migration-audit.md Appendix B).
 */
export const CONFIG_MIGRATION_GROUPS = [
  "plugin",
  "provider",
  "mcp",
  "enabled_providers",
  "model",
  "permissions",
  "agents",
  "compaction",
  "skills",
  "commands",
  "references",
  "models",
  "snapshot",
  "attachment",
  "autoupdate",
  "small_model",
  "lsp",
  "ignored",
  "warnings",
] as const

export type ConfigMigrationGroup = (typeof CONFIG_MIGRATION_GROUPS)[number]

export type ConfigFieldChange = {
  readonly group: ConfigMigrationGroup
  readonly field: string
  readonly kind: ConfigFieldChangeKind
  readonly to?: string
  readonly note: string
}

export type ConfigMigrationDryRun = {
  readonly changes: ConfigFieldChange[]
  readonly migrated: Record<string, unknown>
}

export type TuiConfigRename = {
  readonly from: string
  readonly to: string
  readonly present: boolean
  readonly note: string
}

// ---------------------------------------------------------------------------
// Field migration (dry-run)
// ---------------------------------------------------------------------------

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

function hasOwn(target: Record<string, unknown>, key: string): boolean {
  return Object.prototype.hasOwnProperty.call(target, key)
}

function toSnakeCase(key: string): string {
  return key.replace(/([a-z0-9])([A-Z])/g, "$1_$2").replace(/([A-Z]+)([A-Z][a-z])/g, "$1_$2").toLowerCase()
}

/** V1→V2 permission action renames (official migrate-v1 table). */
const PERMISSION_ACTION_RENAMES: Readonly<Record<string, string>> = {
  bash: "shell",
  task: "subagent",
  write: "edit",
  patch: "edit",
  apply_patch: "edit",
}

/** Top-level V1 fields V2 silently ignores (reported as `ignored`, no action needed). */
const SILENTLY_IGNORED_FIELDS = ["shell", "default_agent", "watcher", "formatter", "instructions"] as const

/** Top-level V1 fields V2 ignores with a warning (reported as `warning`). */
const WARNING_IGNORED_FIELDS = [
  "logLevel",
  "server",
  "subagent_depth",
  "provider_whitelist",
  "provider_blocklist",
] as const

function migrateProviderFields(
  providers: Record<string, unknown>,
  push: (
    group: ConfigMigrationGroup,
    field: string,
    kind: ConfigFieldChangeKind,
    to: string | undefined,
    note: string,
  ) => void,
): void {
  for (const [id, raw] of Object.entries(providers)) {
    if (!isPlainObject(raw)) continue
    if (hasOwn(raw, "npm")) {
      push(
        "provider",
        `providers.${id}.npm`,
        "semantic",
        `providers.${id}.package`,
        "V2 renames `npm` → `package` (with an `aisdk:` prefix for AI SDK providers)",
      )
    }
    if (hasOwn(raw, "api")) {
      push(
        "provider",
        `providers.${id}.api`,
        "semantic",
        `providers.${id}.settings.baseURL`,
        "V2 moves the base URL to `settings.baseURL`",
      )
    }
    if (isPlainObject(raw.options)) {
      push(
        "provider",
        `providers.${id}.options`,
        "semantic",
        `providers.${id}.settings|headers|body`,
        "V2 splits provider options into `settings`, `headers` and `body` by role",
      )
      if (hasOwn(raw.options, "setCacheKey")) {
        push(
          "provider",
          `providers.${id}.options.setCacheKey`,
          "semantic",
          `providers.${id}.compatibility.supportsPromptCacheKey`,
          "V2 maps `setCacheKey` to `compatibility.supportsPromptCacheKey`",
        )
      }
    }
  }
}

function migrateMcpFields(
  servers: Record<string, unknown>,
  push: (
    group: ConfigMigrationGroup,
    field: string,
    kind: ConfigFieldChangeKind,
    to: string | undefined,
    note: string,
  ) => void,
): void {
  for (const [name, raw] of Object.entries(servers)) {
    if (!isPlainObject(raw)) continue
    if (hasOwn(raw, "enabled")) {
      push(
        "mcp",
        `mcp.servers.${name}.enabled`,
        "semantic",
        `mcp.servers.${name}.disabled`,
        "V2 replaces `enabled` with `disabled` (boolean inverted)",
      )
    }
    if (hasOwn(raw, "timeout")) {
      push(
        "mcp",
        `mcp.servers.${name}.timeout`,
        "semantic",
        `mcp.servers.${name}.timeout.catalog|execution`,
        "V2 separates catalog and execution timeouts",
      )
    }
    if (isPlainObject(raw.oauth)) {
      for (const key of Object.keys(raw.oauth)) {
        if (/[A-Z]/.test(key)) {
          push(
            "mcp",
            `mcp.servers.${name}.oauth.${key}`,
            "semantic",
            `mcp.servers.${name}.oauth.${toSnakeCase(key)}`,
            "V2 OAuth fields use snake_case",
          )
        }
      }
    }
  }
}

function migratePermissionFields(
  config: Record<string, unknown>,
  push: (
    group: ConfigMigrationGroup,
    field: string,
    kind: ConfigFieldChangeKind,
    to: string | undefined,
    note: string,
  ) => void,
): void {
  if (!hasOwn(config, "permission") && !hasOwn(config, "tools")) return
  push(
    "permissions",
    "permission",
    "semantic",
    "permissions",
    "V2 converts the V1 `permission` map + `tools` into an ordered `permissions` array (bash→shell, task→subagent, write/patch→edit; external_directory defaults to allow)",
  )
  if (isPlainObject(config.permission)) {
    for (const key of Object.keys(config.permission)) {
      const renamed = PERMISSION_ACTION_RENAMES[key]
      if (renamed !== undefined) {
        push(
          "permissions",
          `permission.${key}`,
          "semantic",
          `permissions[action=${renamed}]`,
          `V2 renames permission action \`${key}\` → \`${renamed}\``,
        )
      }
    }
  }
  if (hasOwn(config, "tools")) {
    push(
      "permissions",
      "tools",
      "semantic",
      "permissions",
      "V2 folds the V1 `tools` allow-map into the ordered `permissions` array",
    )
  }
}

function migrateAgentFields(
  config: Record<string, unknown>,
  push: (
    group: ConfigMigrationGroup,
    field: string,
    kind: ConfigFieldChangeKind,
    to: string | undefined,
    note: string,
  ) => void,
): void {
  const legacyMaps = ["agent", "mode"].filter((key) => hasOwn(config, key))
  const agentsMap = isPlainObject(config.agents) ? config.agents : undefined
  if (legacyMaps.length === 0 && agentsMap === undefined) return

  push(
    "agents",
    legacyMaps[0] ?? "agents",
    "semantic",
    "agents",
    "V1 `agent`/`mode` map → V2 `agents`; prompt→system, disable→disabled, variant/maxSteps→steps, model ref `provider/model#variant`; `request.body` is no longer sent",
  )

  const definitions: Array<[string, Record<string, unknown>]> = []
  for (const mapKey of ["agent", "mode"]) {
    const map = config[mapKey]
    if (!isPlainObject(map)) continue
    for (const [name, def] of Object.entries(map)) {
      if (isPlainObject(def)) definitions.push([name, def])
    }
  }
  if (agentsMap !== undefined) {
    for (const [name, def] of Object.entries(agentsMap)) {
      if (isPlainObject(def)) definitions.push([name, def])
    }
  }

  const subFieldMappings: ReadonlyArray<readonly [string, string | undefined, string]> = [
    ["prompt", "system", "V2 renames `prompt` → `system`"],
    ["disable", "disabled", "V2 renames `disable` → `disabled`"],
    ["variant", "model#variant", "V2 encodes variants in the model reference `provider/model#variant`"],
    ["maxSteps", "steps", "V2 renames `maxSteps` → `steps`"],
    ["request.body", undefined, "V2 no longer sends `request.body`"],
  ]

  const seen = new Set<string>()
  for (const [name, def] of definitions) {
    for (const [field, to, note] of subFieldMappings) {
      const present = field.includes(".") ? isPlainObject(def.request) && hasOwn(def.request, "body") : hasOwn(def, field)
      if (!present) continue
      const key = `agents.${name}.${field}`
      if (seen.has(key)) continue
      seen.add(key)
      push("agents", key, "semantic", to === undefined ? undefined : `agents.${name}.${to}`, note)
    }
    if (hasOwn(def, "name") && !seen.has(`agents.${name}.name`)) {
      seen.add(`agents.${name}.name`)
      push("warnings", `agents.${name}.name`, "warning", undefined, "V2 ignores the agent `name` field; the map key is the agent id")
    }
  }
}

function migrateCompactionFields(
  config: Record<string, unknown>,
  push: (
    group: ConfigMigrationGroup,
    field: string,
    kind: ConfigFieldChangeKind,
    to: string | undefined,
    note: string,
  ) => void,
): void {
  if (!hasOwn(config, "compaction") || !isPlainObject(config.compaction)) return
  const compaction = config.compaction
  push(
    "compaction",
    "compaction",
    "semantic",
    "keep",
    "V2 maps preserve_recent_tokens/reserved → keep.tokens/keep.buffer (percentages supported); tail_turns and prune are ignored",
  )
  if (hasOwn(compaction, "preserve_recent_tokens")) {
    push("compaction", "compaction.preserve_recent_tokens", "semantic", "compaction.keep.tokens", "V2 rename")
  }
  if (hasOwn(compaction, "reserved")) {
    push("compaction", "compaction.reserved", "semantic", "compaction.keep.buffer", "V2 rename")
  }
  for (const ignored of ["tail_turns", "prune"]) {
    if (hasOwn(compaction, ignored)) {
      push("warnings", `compaction.${ignored}`, "warning", undefined, `V2 ignores compaction.${ignored}`)
    }
  }
}

function migrateModelFields(
  config: Record<string, unknown>,
  push: (
    group: ConfigMigrationGroup,
    field: string,
    kind: ConfigFieldChangeKind,
    to: string | undefined,
    note: string,
  ) => void,
): void {
  if (!hasOwn(config, "models") || !isPlainObject(config.models)) return
  push(
    "models",
    "models",
    "semantic",
    "models",
    "V2 model shape: id→modelID, tool_call→capabilities.tools, modalities→capabilities.input/output, cache_read/write→cache.read/write, options→settings, status:deprecated→disabled, variants object→array",
  )
  const subFields: ReadonlyArray<readonly [string, string, string]> = [
    ["id", "modelID", "V2 renames `id` → `modelID`"],
    ["tool_call", "capabilities.tools", "V2 moves tool-call support to `capabilities.tools`"],
    ["modalities", "capabilities.input|output", "V2 moves modalities to `capabilities.input`/`capabilities.output`"],
    ["cache_read", "cache.read", "V2 moves cache read config to `cache.read`"],
    ["cache_write", "cache.write", "V2 moves cache write config to `cache.write`"],
    ["options", "settings", "V2 renames model `options` → `settings`"],
    ["variants", "variants", "V2 expects variants as an array instead of an object"],
    ["status", "disabled", "V2 replaces `status: deprecated` with `disabled: true`"],
  ]
  const seen = new Set<string>()
  for (const [name, raw] of Object.entries(config.models)) {
    if (!isPlainObject(raw)) continue
    for (const [field, to, note] of subFields) {
      if (!hasOwn(raw, field)) continue
      if (field === "status" && raw.status !== "deprecated") continue
      if (seen.has(field)) continue
      seen.add(field)
      push("models", `models.${name}.${field}`, "semantic", `models.${name}.${to}`, note)
    }
  }
}

/**
 * Produce an in-memory V1→V2 config migration. Mechanical renames are applied
 * to the returned `migrated` object; semantic changes (handled by V2 itself,
 * in-memory, at boot) and ignored/warning fields are recorded in the report
 * only. Never writes to disk.
 */
export function migrateConfigFields(config: Record<string, unknown>): ConfigMigrationDryRun {
  const changes: ConfigFieldChange[] = []
  const migrated: Record<string, unknown> = { ...config }

  const push = (
    group: ConfigMigrationGroup,
    field: string,
    kind: ConfigFieldChangeKind,
    to: string | undefined,
    note: string,
  ): void => {
    changes.push({
      group,
      field,
      kind,
      ...(to !== undefined ? { to } : {}),
      note,
    })
  }

  // Applies a mechanical V1→V2 top-level rename to `migrated`. When the V2 key
  // already exists next to the V1 key (officially allowed top-level mixed
  // format), V2 wins at boot: the V1 key is dropped with a warning instead of
  // silently overwriting the V2 value. A null/empty V2 value does NOT count as
  // a real conflict; the V1 value is applied instead.
  //
  // Note: `kind: "warning"` marks the entry kind; the `warnings` GROUP is a
  // separate concept (fields V2 ignores outright). The two do not overlap.
  const renameTopLevelField = (
    group: ConfigMigrationGroup,
    from: string,
    to: string,
    note: string,
  ): void => {
    if (!hasOwn(migrated, from)) return
    const existingV2 = migrated[to]
    const conflict = existingV2 !== null && existingV2 !== "" && existingV2 !== undefined
    if (conflict) {
      delete migrated[from]
      push(group, from, "warning", to, `${note}: both V1 and V2 keys are present; V2 wins, so the V1 value was dropped without overwriting (review the config)`)
      return
    }
    migrated[to] = migrated[from]
    delete migrated[from]
    push(group, from, "rename", to, note)
  }

  // --- mechanical renames (applied to `migrated`) -------------------------

  renameTopLevelField("plugin", "plugin", "plugins", "V1 installer writes the `plugin` array; V2 reads `plugins`")
  renameTopLevelField("provider", "provider", "providers", "V1 `provider` map → V2 `providers` map")

  if (hasOwn(migrated, "mcp") && isPlainObject(migrated.mcp)) {
    const mcp = migrated.mcp
    if (!hasOwn(mcp, "servers")) {
      migrated.mcp = { servers: mcp }
      push("mcp", "mcp", "nested-restructure", "mcp.servers", "V1 flat `mcp` map → V2 `{ servers: { … } }`")
    }
  }

  renameTopLevelField("commands", "command", "commands", "V1 `command` map → V2 `commands`")
  renameTopLevelField("references", "reference", "references", "V1 `reference` map → V2 `references`")
  renameTopLevelField("snapshot", "snapshot", "snapshots", "V1 `snapshot` → V2 `snapshots`")
  renameTopLevelField("attachment", "attachment", "media", "V1 `attachment` → V2 `media`")
  renameTopLevelField("autoupdate", "autoupdate", "update", "V1 `autoupdate` → V2 `update`")

  // --- semantic / report-only groups --------------------------------------

  if (isPlainObject(migrated.providers)) {
    migrateProviderFields(migrated.providers, push)
  }

  if (isPlainObject(migrated.mcp)) {
    const servers = migrated.mcp.servers
    if (isPlainObject(servers)) {
      migrateMcpFields(servers, push)
    }
  }

  if (hasOwn(migrated, "enabled_providers")) {
    push(
      "enabled_providers",
      "enabled_providers",
      "semantic",
      "experimental.policies",
      "V2 normalizes the allowlist into `experimental.policies` in-memory (not rewritten here)",
    )
  }

  if (typeof migrated.model === "string") {
    push(
      "model",
      "model",
      "semantic",
      "model{providerID,model}",
      "V2 splits the `provider/model` string into `{ providerID, model }` in-memory",
    )
  }

  migratePermissionFields(config, push)
  migrateAgentFields(config, push)
  migrateCompactionFields(config, push)

  if (hasOwn(migrated, "skills") && isPlainObject(migrated.skills)) {
    push("skills", "skills", "semantic", "skills[]", "V1 `skills: { paths, urls }` → V2 `skills` array")
  }

  if (isPlainObject(migrated.commands)) {
    for (const [name, command] of Object.entries(migrated.commands)) {
      if (isPlainObject(command) && hasOwn(command, "subtask")) {
        push("commands", `commands.${name}.subtask`, "semantic", `commands.${name}.subagent`, "V2 renames `subtask` → `subagent`")
      }
    }
  }

  migrateModelFields(migrated, push)

  if (hasOwn(migrated, "small_model")) {
    push(
      "small_model",
      "small_model",
      "semantic",
      "agents.title.model",
      "V2 folds `small_model` into `agents.title.model`",
    )
  }

  if (hasOwn(migrated, "lsp")) {
    push("lsp", "lsp", "semantic", "lsp", "V2 keeps the `lsp` field for normalization but does not run LSP servers")
  }

  // --- ignored / warning groups -------------------------------------------

  for (const field of SILENTLY_IGNORED_FIELDS) {
    if (hasOwn(migrated, field)) {
      push("ignored", field, "ignored", undefined, "V1 field silently ignored by V2 normalization; no migration required")
    }
  }

  for (const field of WARNING_IGNORED_FIELDS) {
    if (hasOwn(migrated, field)) {
      push("warnings", field, "warning", undefined, "V2 ignores this V1 field; review and remove it from the config")
    }
  }

  if (isPlainObject(migrated.experimental) && Object.keys(migrated.experimental).length > 0) {
    push(
      "warnings",
      "experimental",
      "warning",
      undefined,
      "V2 ignores legacy experimental flags; review the experimental block",
    )
  }

  return { changes, migrated }
}

// ---------------------------------------------------------------------------
// Terminal-config file rename (dry-run)
// ---------------------------------------------------------------------------

export function planTuiConfigRename(configDir: string): TuiConfigRename {
  const from = join(configDir, "tui.json")
  return {
    from: "tui.json",
    to: "cli.json",
    present: existsSync(from),
    note: "V1 installer writes `tui.json`; the V2 terminal config is `cli.json`",
  }
}

// ---------------------------------------------------------------------------
// Orchestration
// ---------------------------------------------------------------------------

export type ConfigMigrationDryRunOptions = {
  /** Config directory to inspect. Defaults to `OPENCODE_CONFIG_DIR` then `~/.config/opencode`. */
  readonly configDir?: string
}

export type ConfigMigrationDryRunResult = {
  readonly configDir: string
  readonly configPath: string
  readonly configReadError?: string
  readonly changes: ConfigFieldChange[]
  readonly tuiRename: TuiConfigRename
}

export function runConfigMigrationDryRun(options: ConfigMigrationDryRunOptions = {}): ConfigMigrationDryRunResult {
  const configDir =
    options.configDir ?? process.env.OPENCODE_CONFIG_DIR ?? join(homedir(), ".config", "opencode")
  const configPath = join(configDir, "opencode.json")

  let changes: ConfigFieldChange[] = []
  let configReadError: string | undefined

  if (!existsSync(configPath)) {
    configReadError = `config not found at ${configPath}`
  } else {
    try {
      const raw = JSON.parse(readFileSync(configPath, "utf8")) as unknown
      if (isPlainObject(raw)) {
        changes = migrateConfigFields(raw).changes
      } else {
        configReadError = `config is not a JSON object at ${configPath}`
      }
    } catch (error) {
      configReadError = error instanceof Error ? error.message : String(error)
    }
  }

  const tuiRename = planTuiConfigRename(configDir)

  return { configDir, configPath, ...(configReadError !== undefined ? { configReadError } : {}), changes, tuiRename }
}

const changeSchema = z.object({
  group: z.string(),
  field: z.string(),
  kind: z.string(),
  to: z.string().optional(),
  note: z.string(),
})

const omoConfigRpc = {
  id: "omo.config",
  methods: {
    report: {
      input: z.object({}),
      output: z.object({
        configDir: z.string(),
        configPath: z.string(),
        configReadError: z.string().optional(),
        groups: z.array(z.string()),
        changes: z.array(changeSchema),
        tuiRename: z.object({ from: z.string(), to: z.string(), present: z.boolean(), note: z.string() }),
      }),
    },
    preview: {
      input: z.object({ config: z.record(z.string(), z.unknown()) }),
      output: z.object({ groups: z.array(z.string()), changes: z.array(changeSchema) }),
    },
  },
  events: {},
}

function serializeChange(change: ConfigFieldChange) {
  return {
    group: change.group,
    field: change.field,
    kind: change.kind,
    ...(change.to !== undefined ? { to: change.to } : {}),
    note: change.note,
  }
}

export async function registerConfigMigrationDryRun(
  ctx: PluginContext,
  options: ConfigMigrationDryRunOptions = {},
): Promise<() => Promise<void>> {
  const result = runConfigMigrationDryRun(options)

  // Emit the report to stdout so it is captured in the server log (the V2
  // server context has no `log` domain (see shared-context gotcha).
  // eslint-disable-next-line no-console
  console.log(
    `[omo.config] dry-run ${result.configPath}: ` +
      `${result.changes.length} field change(s), tui rename ${result.tuiRename.from}→${result.tuiRename.to}` +
      ` (present=${result.tuiRename.present})`,
  )
  for (const change of result.changes) {
    // The dry-run RPC prints its human-readable report to the server console.
    // eslint-disable-next-line no-console
    console.log(
      `[omo.config]   [${change.group}] ${change.field} → ${change.to ?? "(semantic)"} [${change.kind}] ${change.note}`,
    )
  }

  const rpc = await ctx.rpc.register(
    omoConfigRpc,
    {
      report: async () => ({
        configDir: result.configDir,
        configPath: result.configPath,
        ...(result.configReadError !== undefined ? { configReadError: result.configReadError } : {}),
        groups: [...CONFIG_MIGRATION_GROUPS],
        changes: result.changes.map(serializeChange),
        tuiRename: {
          from: result.tuiRename.from,
          to: result.tuiRename.to,
          present: result.tuiRename.present,
          note: result.tuiRename.note,
        },
      }),
      preview: async (input) => ({
        groups: [...CONFIG_MIGRATION_GROUPS],
        changes: migrateConfigFields(input.config).changes.map(serializeChange),
      }),
    },
  )

  return async () => {
    await rpc.dispose()
  }
}
