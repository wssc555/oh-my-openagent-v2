import * as z from "zod"

import { OmoFallbackModelObjectSchema, OmoReasoningEffortSchema, normalizeLegacyModelFields } from "./fallback-models"
import { OmoReasoningSchema } from "./model-ref"

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

export const OmoAgentModelEntrySchema = z.union([z.string(), OmoFallbackModelObjectSchema])

const OmoAgentPermissionEffectSchema = z.enum(["allow", "deny", "ask"])

const OmoAgentPermissionRuleSchema = z.object({
  action: z.string(),
  resource: z.string(),
  effect: OmoAgentPermissionEffectSchema,
})

/** V1 per-agent permission map: `{ tool: effect | { resource: effect } }`.
 * Open-record shape consumed by the opencode plugin (`v2/permissions.ts`
 * converts to V2 rules). The OpenCode-harness zod counterpart with fixed keys
 * lives in `packages/omo-opencode/src/config/schema/internal/permission.ts`
 * — keep accepted tool keys in sync when adding new ones. */
export const OmoAgentLegacyPermissionSchema = z.record(
  z.string(),
  z.union([
    OmoAgentPermissionEffectSchema,
    z.record(z.string(), OmoAgentPermissionEffectSchema),
  ]),
)

/** V2 per-agent permission rules array. */
export const OmoAgentPermissionsSchema = z.array(OmoAgentPermissionRuleSchema)

const OmoAgentDefInputSchema = z.object({
  description: z.string().optional(),
  prompt: z.string().optional(),
  model: z.string().optional(),
  models: z.array(OmoAgentModelEntrySchema).optional(),
  models_distribution: z.enum(["sequential", "round_robin"]).optional(),
  /** V1 per-agent permission map (opencode harness). */
  permission: OmoAgentLegacyPermissionSchema.optional(),
  /** V2 per-agent permission rules array (opencode harness; `{ permissions: [...] }` also accepted). */
  permissions: OmoAgentPermissionsSchema.optional(),
  reasoning: OmoReasoningSchema.optional(),
  /** @deprecated Use reasoning. */
  variant: z.string().optional(),
  /** @deprecated Use reasoning. */
  reasoningEffort: OmoReasoningEffortSchema.optional(),
  tools: z.record(z.string(), z.boolean()).optional(),
  execution_mode: z.enum(["in-process", "process"]).optional(),
  background: z.boolean().optional(),
  max_depth: z.number().int().nonnegative().optional(),
  allowed_subagents: z.array(z.string()).optional(),
  disallowed_tools: z.array(z.string()).optional(),
  max_turns: z.number().int().nonnegative().optional(),
  temperature: z.number().min(0).max(2).optional(),
  disable: z.boolean().optional(),
  prompt_append: z.string().optional(),
}).strict()

export const OmoAgentDefSchema = z.preprocess(
  (value) => (isRecord(value) ? normalizeLegacyModelFields(value) : value),
  OmoAgentDefInputSchema,
)

export const OmoAgentsConfigSchema = z.record(z.string(), OmoAgentDefSchema)

export type OmoAgentModelEntry = z.infer<typeof OmoAgentModelEntrySchema>
export type OmoAgentDef = z.infer<typeof OmoAgentDefSchema>
export type OmoAgentsConfig = z.infer<typeof OmoAgentsConfigSchema>
