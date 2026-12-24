import type { PluginInput } from "../../../shared/opencode-context"
import {
  delayToNextLoadingSpinnerFrame,
  LOADING_SPINNER_FRAME_MS,
  loadingSpinnerFrame,
} from "@oh-my-opencode/utils/loading-spinner"
import { log } from "../../../shared/logger"
import { ignoreToastError } from "./ignore-toast-error"

/** V2 server clients expose no TUI RPC; probe the legacy shape without assuming it exists. */
type TuiToastClient = {
  tui?: {
    showToast?: (input: Record<string, unknown>) => Promise<unknown>
  }
}

export async function showSpinnerToast(ctx: PluginInput, version: string, message: string): Promise<void> {
  const clientWithTui = ctx.client as unknown as TuiToastClient
  const tui = clientWithTui.tui
  if (!tui || typeof tui.showToast !== "function") {
    log(`[auto-update-checker] TUI toast unavailable; spinner toast skipped for v${version}`)
    return
  }

  let elapsedClock = performance.now()
  const deadline = elapsedClock + 5_000

  while (elapsedClock < deadline) {
    const toast = tui
      .showToast({
        body: {
          title: `${loadingSpinnerFrame(Date.now())} OhMyOpenCode ${version}`,
          message,
          variant: "info" as const,
          duration: Math.min(LOADING_SPINNER_FRAME_MS, Math.ceil(deadline - elapsedClock)) + 50,
        },
      })
      .catch(ignoreToastError)

    // Repaint on the shared epoch frame boundary like every other spinner surface (#12901), never past the
    // monotonic five-second window, and never overlapping a toast request still in flight.
    const delay = Math.max(
      0,
      Math.min(delayToNextLoadingSpinnerFrame(Date.now()), Math.ceil(deadline - performance.now())),
    )
    await Promise.all([toast, new Promise<void>((resolve) => setTimeout(resolve, delay))])
    elapsedClock = performance.now()
  }
}
