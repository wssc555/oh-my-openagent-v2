import type { PluginInput } from "../../../shared/opencode-context"
import { log } from "../../../shared/logger"
import { ignoreToastError } from "./ignore-toast-error"

/** V2 server clients expose no TUI RPC; probe the legacy shape without assuming it exists. */
type TuiToastClient = {
  tui?: {
    showToast?: (input: Record<string, unknown>) => Promise<unknown>
  }
}

export async function showUpdateAvailableToast(
  ctx: PluginInput,
  latestVersion: string,
  getToastMessage: (isUpdate: boolean, latestVersion?: string) => string,
): Promise<void> {
  const clientWithTui = ctx.client as unknown as TuiToastClient
  const tui = clientWithTui.tui
  if (!tui || typeof tui.showToast !== "function") {
    log(`[auto-update-checker] TUI toast unavailable; update available v${latestVersion}`)
    return
  }
  await tui
    .showToast({
      body: {
        title: `OhMyOpenCode ${latestVersion}`,
        message: getToastMessage(true, latestVersion),
        variant: "info" as const,
        duration: 8000,
      },
    })
    .catch(ignoreToastError)
  log(`[auto-update-checker] Update available toast shown: v${latestVersion}`)
}

export async function showAutoUpdatedToast(ctx: PluginInput, oldVersion: string, newVersion: string): Promise<void> {
  const clientWithTui = ctx.client as unknown as TuiToastClient
  const tui = clientWithTui.tui
  if (!tui || typeof tui.showToast !== "function") {
    log(`[auto-update-checker] TUI toast unavailable; auto-updated to v${newVersion}`)
    return
  }
  await tui
    .showToast({
      body: {
        title: "OhMyOpenCode Updated!",
        message: `v${oldVersion} → v${newVersion}\nRestart OpenCode to apply.`,
        variant: "success" as const,
        duration: 8000,
      },
    })
    .catch(ignoreToastError)
  log(`[auto-update-checker] Auto-updated toast shown: v${oldVersion} → v${newVersion}`)
}
