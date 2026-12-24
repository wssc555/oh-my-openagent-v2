import { describe, expect, it } from "bun:test"
import { basicAuthHeaderFromEnv, resolveServerPasswordFromEnv } from "./client"

function decode(header: { authorization: string } | undefined): string | undefined {
  if (header === undefined) return undefined
  const [scheme, token] = header.authorization.split(" ")
  expect(scheme).toBe("Basic")
  return Buffer.from(token ?? "", "base64").toString("utf8")
}

describe("v2 server auth env (V2: OPENCODE_PASSWORD, fixed username)", () => {
  it("reads OPENCODE_PASSWORD and pins the username to opencode", () => {
    const header = basicAuthHeaderFromEnv({
      OPENCODE_PASSWORD: "secret",
      OPENCODE_SERVER_USERNAME: "someone-else",
    } as NodeJS.ProcessEnv)
    expect(decode(header)).toBe("opencode:secret")
  })

  it("prefers OPENCODE_PASSWORD over the legacy OPENCODE_SERVER_PASSWORD", () => {
    expect(
      resolveServerPasswordFromEnv({
        OPENCODE_PASSWORD: "v2",
        OPENCODE_SERVER_PASSWORD: "v1",
      } as NodeJS.ProcessEnv),
    ).toBe("v2")
    expect(
      decode(
        basicAuthHeaderFromEnv({
          OPENCODE_PASSWORD: "v2",
          OPENCODE_SERVER_PASSWORD: "v1",
        } as NodeJS.ProcessEnv),
      ),
    ).toBe("opencode:v2")
  })

  it("falls back to legacy OPENCODE_SERVER_PASSWORD but keeps username opencode", () => {
    const header = basicAuthHeaderFromEnv({
      OPENCODE_SERVER_PASSWORD: "legacy",
      OPENCODE_SERVER_USERNAME: "ignored",
    } as NodeJS.ProcessEnv)
    expect(decode(header)).toBe("opencode:legacy")
  })

  it("returns undefined when no password is configured", () => {
    expect(basicAuthHeaderFromEnv({} as NodeJS.ProcessEnv)).toBeUndefined()
  })
})
