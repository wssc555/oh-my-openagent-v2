import type { PluginInput } from "../../../shared/opencode-context"
import { isModelCacheAvailable } from "../../../shared/model-availability"
import { log } from "../../../shared/logger"
import { ignoreToastError } from "./ignore-toast-error"

/** V2 server clients expose no TUI RPC; probe the legacy shape without assuming it exists. */
type TuiToastClient = {
  tui?: {
    showToast?: (input: Record<string, unknown>) => Promise<unknown>
  }
}

export async function showModelCacheWarningIfNeeded(ctx: PluginInput): Promise<void> {
  if (isModelCacheAvailable()) return
  const clientWithTui = ctx.client as unknown as TuiToastClient
  const tui = clientWithTui.tui
  if (!tui || typeof tui.showToast !== "function") {
    log("[auto-update-checker] TUI toast unavailable; model cache warning skipped")
    return
  }

  await tui
    .showToast({
      body: {
        title: "Model Cache Not Found",
        message:
          "Run 'opencode models --refresh' or restart OpenCode to populate the models cache for optimal agent model selection.",
        variant: "warning" as const,
        duration: 10000,
      },
    })
    .catch(ignoreToastError)

  log("[auto-update-checker] Model cache warning shown")
}
