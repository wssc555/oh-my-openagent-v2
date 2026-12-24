/// <reference types="bun-types" />

import { describe, expect, test } from "bun:test"
import type { ProviderInfo } from "@opencode/client"

import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"

type ConnectedProvidersCacheModule = typeof import("./connected-providers-cache")

async function importFreshConnectedProvidersCacheModule(): Promise<ConnectedProvidersCacheModule> {
  return await import(
    new URL(
      `./connected-providers-cache.ts?real-connected-providers-cache-test=${Date.now()}-${Math.random()}`,
      import.meta.url,
    ).href
  )
}

function createTestCacheContext(
  createConnectedProvidersCacheStore: ConnectedProvidersCacheModule["createConnectedProvidersCacheStore"],
) {
  const fakeUserCacheRoot = mkdtempSync(join(tmpdir(), "connected-providers-user-cache-"))
  const testCacheDir = join(fakeUserCacheRoot, "oh-my-opencode")
  const testCacheStore = createConnectedProvidersCacheStore(() => testCacheDir)

  return {
    fakeUserCacheRoot,
    testCacheDir,
    testCacheStore,
  }
}

function cleanupTestCacheContext(fakeUserCacheRoot: string): void {
  if (existsSync(fakeUserCacheRoot)) {
    rmSync(fakeUserCacheRoot, { recursive: true, force: true })
  }
}

function provider(id: string, activation: ProviderInfo["activation"] = "enabled"): ProviderInfo {
  return {
    id,
    name: id,
    activation,
    package: "test",
  }
}

function providerList(data: ProviderInfo[]) {
  return { data }
}

describe("updateConnectedProvidersCache", () => {
  test("extracts connected providers from a V2 provider.list response", async () => {
    const { createConnectedProvidersCacheStore } = await importFreshConnectedProvidersCacheModule()
    const { testCacheStore, fakeUserCacheRoot } = createTestCacheContext(createConnectedProvidersCacheStore)

    try {
      //#given
      const mockClient = {
        provider: {
          list: async () =>
            providerList([
              provider("openai", "enabled"),
              provider("anthropic", "auto"),
              provider("disabled-provider", "disabled"),
            ]),
        },
      }

      //#when
      await testCacheStore.updateConnectedProvidersCache(mockClient)

      //#then
      expect(testCacheStore.readConnectedProvidersCache()).toEqual(["openai", "anthropic"])
      const cache = testCacheStore.readProviderModelsCache()
      expect(cache).not.toBeNull()
      expect(cache!.connected).toEqual(["openai", "anthropic"])
      expect(cache!.models).toEqual({})
    } finally {
      cleanupTestCacheContext(fakeUserCacheRoot)
    }
  })

  test("preserves last-good providers when a refresh returns a narrower partial list", async () => {
    const { createConnectedProvidersCacheStore } = await importFreshConnectedProvidersCacheModule()
    const { testCacheStore, fakeUserCacheRoot } = createTestCacheContext(createConnectedProvidersCacheStore)

    try {
      //#given - a previous complete provider snapshot includes the Sisyphus fallback provider
      await testCacheStore.updateConnectedProvidersCache({
        provider: {
          list: async () => providerList([provider("google", "enabled"), provider("anthropic", "enabled")]),
        },
      })

      //#when - a transient cold-start refresh only reports one connected provider
      await testCacheStore.updateConnectedProvidersCache({
        provider: {
          list: async () => providerList([provider("google", "enabled")]),
        },
      })

      //#then - the partial refresh does not poison the model gate cache
      expect(testCacheStore.readConnectedProvidersCache()).toEqual(["google", "anthropic"])
      expect(testCacheStore.readProviderModelsCache()).toMatchObject({
        connected: ["google", "anthropic"],
        models: {},
      })
    } finally {
      cleanupTestCacheContext(fakeUserCacheRoot)
    }
  })

  test("removes stale providers when a complete refresh marks them disabled", async () => {
    const { createConnectedProvidersCacheStore } = await importFreshConnectedProvidersCacheModule()
    const { testCacheStore, fakeUserCacheRoot } = createTestCacheContext(createConnectedProvidersCacheStore)

    try {
      //#given - a previous complete provider snapshot includes two connected providers
      await testCacheStore.updateConnectedProvidersCache({
        provider: {
          list: async () => providerList([provider("google", "enabled"), provider("anthropic", "enabled")]),
        },
      })

      //#when - a later full provider list reports anthropic as disabled
      await testCacheStore.updateConnectedProvidersCache({
        provider: {
          list: async () => providerList([provider("google", "enabled"), provider("anthropic", "disabled")]),
        },
      })

      //#then - disconnected providers are not kept eligible for model fallback
      expect(testCacheStore.readConnectedProvidersCache()).toEqual(["google"])
      expect(testCacheStore.readProviderModelsCache()).toMatchObject({
        connected: ["google"],
        models: {},
      })
    } finally {
      cleanupTestCacheContext(fakeUserCacheRoot)
    }
  })

  test("clears connected providers when a complete refresh reports all disabled", async () => {
    const { createConnectedProvidersCacheStore } = await importFreshConnectedProvidersCacheModule()
    const { testCacheStore, fakeUserCacheRoot } = createTestCacheContext(createConnectedProvidersCacheStore)

    try {
      //#given - a previous complete provider snapshot includes connected providers
      await testCacheStore.updateConnectedProvidersCache({
        provider: {
          list: async () => providerList([provider("google", "enabled"), provider("anthropic", "enabled")]),
        },
      })

      //#when - a full provider list confirms neither provider is connected
      await testCacheStore.updateConnectedProvidersCache({
        provider: {
          list: async () => providerList([provider("google", "disabled"), provider("anthropic", "disabled")]),
        },
      })

      //#then - all disconnected providers are evicted from fallback reachability
      expect(testCacheStore.readConnectedProvidersCache()).toEqual([])
      expect(testCacheStore.readProviderModelsCache()).toMatchObject({
        connected: [],
        models: {},
      })
    } finally {
      cleanupTestCacheContext(fakeUserCacheRoot)
    }
  })

  test("writes empty models when compiling a fresh V2 provider list", async () => {
    const { createConnectedProvidersCacheStore } = await importFreshConnectedProvidersCacheModule()
    const { testCacheStore, fakeUserCacheRoot } = createTestCacheContext(createConnectedProvidersCacheStore)

    try {
      //#given
      const mockClient = {
        provider: {
          list: async () => providerList([provider("empty-provider", "enabled")]),
        },
      }

      //#when
      await testCacheStore.updateConnectedProvidersCache(mockClient)

      //#then
      const cache = testCacheStore.readProviderModelsCache()
      expect(cache).not.toBeNull()
      expect(cache!.models).toEqual({})
    } finally {
      cleanupTestCacheContext(fakeUserCacheRoot)
    }
  })

  test("drops cached models for providers that are no longer connected", async () => {
    const { createConnectedProvidersCacheStore } = await importFreshConnectedProvidersCacheModule()
    const { testCacheStore, fakeUserCacheRoot } = createTestCacheContext(createConnectedProvidersCacheStore)

    try {
      //#given - a previous provider snapshot includes model metadata for two connected providers
      testCacheStore.writeProviderModelsCache({
        models: {
          openai: [{ id: "gpt-5.5", name: "GPT-5.5" }],
          anthropic: [{ id: "claude-opus-4-7", name: "Claude Opus 4.7" }],
        },
        connected: ["openai", "anthropic"],
      })

      //#when - a later refresh reports anthropic as disabled
      await testCacheStore.updateConnectedProvidersCache({
        provider: {
          list: async () => providerList([provider("openai", "enabled"), provider("anthropic", "disabled")]),
        },
      })

      //#then - old models are not retained for the disconnected provider
      expect(testCacheStore.readProviderModelsCache()).toMatchObject({
        connected: ["openai"],
        models: {
          openai: [{ id: "gpt-5.5", name: "GPT-5.5" }],
        },
      })
    } finally {
      cleanupTestCacheContext(fakeUserCacheRoot)
    }
  })

  test("writes empty models when the provider list is empty", async () => {
    const { createConnectedProvidersCacheStore } = await importFreshConnectedProvidersCacheModule()
    const { testCacheStore, fakeUserCacheRoot } = createTestCacheContext(createConnectedProvidersCacheStore)

    try {
      //#given
      const mockClient = {
        provider: {
          list: async () => providerList([]),
        },
      }

      //#when
      await testCacheStore.updateConnectedProvidersCache(mockClient)

      //#then
      const cache = testCacheStore.readProviderModelsCache()
      expect(cache).not.toBeNull()
      expect(cache!.models).toEqual({})
      expect(cache!.connected).toEqual([])
    } finally {
      cleanupTestCacheContext(fakeUserCacheRoot)
    }
  })

  test("does nothing when client.provider.list is not available", async () => {
    const { createConnectedProvidersCacheStore } = await importFreshConnectedProvidersCacheModule()
    const { testCacheStore, fakeUserCacheRoot } = createTestCacheContext(createConnectedProvidersCacheStore)

    try {
      //#given
      const mockClient = {}

      //#when
      await testCacheStore.updateConnectedProvidersCache(mockClient)

      //#then
      const cache = testCacheStore.readProviderModelsCache()
      expect(cache).toBeNull()
    } finally {
      cleanupTestCacheContext(fakeUserCacheRoot)
    }
  })

  test("does not remove unrelated files in the cache directory", async () => {
    const { createConnectedProvidersCacheStore } = await importFreshConnectedProvidersCacheModule()
    const { testCacheStore, fakeUserCacheRoot } = createTestCacheContext(createConnectedProvidersCacheStore)

    //#given
    const realCacheDir = join(fakeUserCacheRoot, "oh-my-opencode")
    const sentinelPath = join(realCacheDir, "connected-providers-cache.test-sentinel.json")
    mkdirSync(realCacheDir, { recursive: true })
    writeFileSync(sentinelPath, JSON.stringify({ keep: true }))

    const mockClient = {
      provider: {
        list: async () => providerList([provider("openai", "enabled")]),
      },
    }

    try {
      //#when
      await testCacheStore.updateConnectedProvidersCache(mockClient)

      //#then
      expect(testCacheStore.readConnectedProvidersCache()).toEqual(["openai"])
      expect(existsSync(sentinelPath)).toBe(true)
      expect(readFileSync(sentinelPath, "utf-8")).toBe(JSON.stringify({ keep: true }))
    } finally {
      if (existsSync(sentinelPath)) {
        rmSync(sentinelPath, { force: true })
      }
      cleanupTestCacheContext(fakeUserCacheRoot)
    }
  })

  test("findProviderModelMetadata returns rich cached metadata", async () => {
    const { createConnectedProvidersCacheStore, findProviderModelMetadata } =
      await importFreshConnectedProvidersCacheModule()
    const { testCacheStore, fakeUserCacheRoot } = createTestCacheContext(createConnectedProvidersCacheStore)

    try {
      //#given
      testCacheStore.writeProviderModelsCache({
        models: {
          openai: [
            {
              id: "gpt-5.4",
              name: "GPT-5.4",
              temperature: false,
              variants: {
                low: {},
                high: {},
              },
              limit: { output: 128000 },
            },
          ],
        },
        connected: ["openai"],
      })
      const cache = testCacheStore.readProviderModelsCache()

      //#when
      const result = findProviderModelMetadata("openai", "gpt-5.4", cache)

      //#then
      expect(result).toEqual({
        id: "gpt-5.4",
        name: "GPT-5.4",
        temperature: false,
        variants: {
          low: {},
          high: {},
        },
        limit: { output: 128000 },
      })
    } finally {
      cleanupTestCacheContext(fakeUserCacheRoot)
    }
  })

  test("carries forward cached model metadata for connected providers across refreshes", async () => {
    const { createConnectedProvidersCacheStore, findProviderModelMetadata } =
      await importFreshConnectedProvidersCacheModule()
    const { testCacheStore, fakeUserCacheRoot } = createTestCacheContext(createConnectedProvidersCacheStore)

    try {
      //#given - existing metadata and a V2 provider list that carries no models
      testCacheStore.writeProviderModelsCache({
        models: {
          openai: [{ id: "o3-mini", name: "o3-mini" }],
        },
        connected: ["openai"],
      })

      //#when
      await testCacheStore.updateConnectedProvidersCache({
        provider: {
          list: async () => providerList([provider("openai", "enabled")]),
        },
      })
      const cache = testCacheStore.readProviderModelsCache()

      //#then
      expect(cache?.models.openai).toEqual([{ id: "o3-mini", name: "o3-mini" }])
      expect(findProviderModelMetadata("openai", "o3-mini", cache)).toEqual({
        id: "o3-mini",
        name: "o3-mini",
      })
    } finally {
      cleanupTestCacheContext(fakeUserCacheRoot)
    }
  })
})
