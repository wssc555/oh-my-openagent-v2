import type { PluginInput } from "../../../shared/opencode-context"
import { getConfigLoadErrors, clearConfigLoadErrors } from "../../../shared/config-errors"
import { log } from "../../../shared/logger"
import { ignoreToastError } from "./ignore-toast-error"

/** V2 server clients expose no TUI RPC; probe the legacy shape without assuming it exists. */
type TuiToastClient = {
  tui?: {
    showToast?: (input: Record<string, unknown>) => Promise<unknown>
  }
}

export async function showConfigErrorsIfAny(ctx: PluginInput): Promise<void> {
  const errors = getConfigLoadErrors()
  if (errors.length === 0) return

  const clientWithTui = ctx.client as unknown as TuiToastClient
  const tui = clientWithTui.tui
  if (!tui || typeof tui.showToast !== "function") {
    log("[auto-update-checker] TUI toast unavailable; config load errors suppressed")
    clearConfigLoadErrors()
    return
  }

  const errorMessages = errors
    .map((error: { path: string; error: string }) => `${error.path}: ${error.error}`)
    .join("\n")
  await tui
    .showToast({
      body: {
        title: "Config Load Error",
        message: `Failed to load config:\n${errorMessages}`,
        variant: "error" as const,
        duration: 10000,
      },
    })
    .catch(ignoreToastError)

  log(`[auto-update-checker] Config load errors shown: ${errors.length} error(s)`)
  clearConfigLoadErrors()
}
