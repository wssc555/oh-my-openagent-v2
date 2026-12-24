/**
 * Compatibility barrel for the `shared` directory.
 *
 * The V2 port split the former single `shared` barrel into direct modules
 * (`data-path.ts`, `jsonc-parser.ts`, `plugin-identity.ts`, ...). Upstream
 * code still imports a set of members through the bare `shared` specifier,
 * so this barrel re-exports exactly those members from their real homes.
 * Fork code should import directly from the split modules.
 */
export { getOpenCodeCacheDir } from "./data-path"
export { parseJsonc, parseJsoncSafe, type JsoncParseResult } from "./jsonc-parser"
export { PUBLISHED_PACKAGE_NAME, PLUGIN_NAME, LEGACY_PLUGIN_NAME, ACCEPTED_PACKAGE_NAMES } from "./plugin-identity"
export { PluginEntry, getPluginEntryName, isPluginTupleEntry, withPluginEntryName } from "./plugin-entry-shape"
export { getMessageDir } from "./opencode-message-dir"
export { getOpenCodeConfigDir, getOpenCodeConfigPaths } from "./opencode-config-dir"
export {
  getPluginSandboxDir,
  hasOtherLivePluginSandboxLease,
  isPluginSandboxSymlink,
  markPluginSandboxStale,
  removePluginSandbox,
} from "./opencode-plugin-sandbox"
export { isRecord } from "./record-type-guard"
export { isSqliteBackend } from "./opencode-storage-detection"
export { log } from "./logger"
export { normalizeSDKResponse } from "./normalize-sdk-response"
