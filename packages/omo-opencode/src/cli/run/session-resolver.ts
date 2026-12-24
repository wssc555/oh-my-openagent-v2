import pc from "picocolors"
import { PUBLISHED_PACKAGE_NAME } from "../../shared"
import type { OpencodeClient } from "./types"
import { serializeError } from "./events"

const SESSION_CREATE_MAX_RETRIES = 3
const SESSION_CREATE_RETRY_DELAY_MS = 1000

export async function resolveSession(options: {
  client: OpencodeClient
  sessionId?: string
  directory: string
  retryDelayMs?: number
}): Promise<string> {
  const { client, sessionId, directory } = options
  const retryDelayMs = options.retryDelayMs ?? SESSION_CREATE_RETRY_DELAY_MS

  if (sessionId) {
    try {
      await client.session.get({ sessionID: sessionId })
    } catch {
      throw new Error(`Session not found: ${sessionId}`)
    }
    return sessionId
  }

  for (let attempt = 1; attempt <= SESSION_CREATE_MAX_RETRIES; attempt++) {
    try {
      const session = await client.session.create({
        title: `${PUBLISHED_PACKAGE_NAME} run`,
        permissions: [{ action: "question", resource: "*", effect: "deny" }],
        location: { directory },
      })

      if (session.id) {
        return session.id
      }

      console.error(pc.yellow(`Session create attempt ${attempt}/${SESSION_CREATE_MAX_RETRIES}: No session ID returned`))
    } catch (error) {
      console.error(pc.yellow(`Session create attempt ${attempt}/${SESSION_CREATE_MAX_RETRIES} failed:`))
      console.error(pc.dim(`  Error: ${serializeError(error)}`))
    }

    if (attempt < SESSION_CREATE_MAX_RETRIES) {
      const delay = retryDelayMs * attempt
      console.log(pc.dim(`  Retrying in ${delay}ms...`))
      await new Promise((resolve) => setTimeout(resolve, delay))
    }
  }

  throw new Error("Failed to create session after all retries")
}
