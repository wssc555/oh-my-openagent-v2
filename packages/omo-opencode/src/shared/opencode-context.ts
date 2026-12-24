import type { OpenCodeClient } from "@opencode/client"

/**
 * Minimal context contract the V2 port passes to feature/hook/tool factories.
 *
 * Structural replacement for the removed V1 `PluginInput` shim: under the
 * V2 plugin API the host exposes the
 * working directory through `Context.location` and the HTTP client through
 * `v2/client.ts` `createClient()`; feature factories receive both explicitly.
 *
 * Consumer-visible fields (measured across the ported feature surface):
 * `ctx.directory`, `ctx.client`, `PluginInput["client"]`.
 */
export type PluginInput = {
  readonly directory: string
  readonly client: OpenCodeClient
  readonly serverUrl?: string
}
