# omo-v2 — Oh My OpenCode, ported to OpenCode V2

> **Fork of [code-yeongyu/oh-my-openagent](https://github.com/code-yeongyu/oh-my-openagent)** — base `d1317056` (tag `v5.1.4`), **synced to upstream `83f759f4eb` (v5.1.188)** with the V2 port preserved on top (2026-12-24).
> Licensed under the [Sustainable Use License 1.0](./LICENSE.md) — maintained as an internal-use port for [zrouter](https://zrouter.dev) tooling.
> Upstream README, history, and all notices are preserved in the upstream repository and in this fork's git history (see [THIRD-PARTY-NOTICES.md](./THIRD-PARTY-NOTICES.md) and [docs/provenance.md](./docs/provenance.md)).

This repository ports the **OMC plugin** (`packages/omo-opencode`) from the OpenCode V1 plugin
contract (`@opencode-ai/plugin` 1.18.x) to the **official OpenCode V2 plugin API**:

- `@opencode/plugin@2.0.20` (exact, pinned — `Plugin.define`, `ctx.*` domains, TUI Context)
- `@opencode/client@2.0.20` (exact, pinned — `OpenCode.make`, `Service`)
- `@opencode/cli@2.0.20` (exact, pinned — the host used for all verification)

The fork's plugin runtime is **V2-only**: the V1-line plugin source (2,493 files) was removed after
the port was complete (task 18), and the 2026-12-24 upstream sync kept those deletions (1,563
upstream-modified V1-line paths stayed deleted). Harness-neutral modules that current code and the
audit tooling consume (`cli/service-auth`, `cli/account-keys`, the `cli/cli-program` closure for
`script/sdk-parity`, shared helpers, delegate-task category data) were restored from upstream at
their current versions — none import `@opencode-ai/*`. The upstream V1 implementation remains
available at the upstream repository and in this fork's git history.

## Status

| Area | State |
| --- | --- |
| Plugin server entry (`Plugin.define` + RPC `omo.*`) | Ported, runtime-verified |
| Tools (glob/grep) + hooks | Ported, runtime-verified |
| Client migration (`@opencode-ai/sdk` → `@opencode/client`) | Ported, runtime-verified |
| Agents (10 OMC agents + subagent dispatch) | Ported, runtime-verified |
| Orchestration (background tasks, continuation, todos) | Ported, runtime-verified |
| MCP injection + skills resolution + config migration | Ported, runtime-verified |
| TUI binding layer (sidebar, btw-side, native nudge) | Ported (real-terminal render = post-cutover observation item) |
| Static gates (zero `@opencode-ai/*`, strict TS, pinned deps) | Green |
| Upstream sync v5.1.4 → v5.1.188 (28,881 commits, 15,665 paths) | Transported — merge `497a957ac1` + fix `9988f5a485`, gates + typecheck + build green — [docs/v2-upstream-sync-plan.md](./docs/v2-upstream-sync-plan.md) |
| Core packages + retained plugin dirs at upstream's current state | Yes (203 retained files upgraded where closure-safe) |
| Runtime parity matrix | 19 PASS + 5 PASS* (documented limitations) — [docs/parity-matrix.md](./docs/parity-matrix.md) |
| Wave P backlog (config-migration fields, orchestration per-fix audit, I3 prompt builders) | Documented — [docs/v2-upstream-wave-p-audit.md](./docs/v2-upstream-wave-p-audit.md) |

See [docs/parity-matrix.md](./docs/parity-matrix.md) for the full per-feature matrix with evidence.

## Architecture

The port lives in `packages/omo-opencode/src/v2/`:

| Module | Responsibility |
| --- | --- |
| `index.ts` | `Plugin.define({ id: "oh-my-openagent", setup(ctx) })` — server entry; wires all domains, composite cleanup |
| `tui-entry.ts` | TUI half (`id: "oh-my-openagent:tui"`) — resolved via package exports `./tui` (Host Entrypoints) |
| `tools.ts` | `glob` / `grep` tools (native reimplementation) + 4 hooks (`ctx.tool/session/shell.hook`) + `omo.tools` RPC |
| `client.ts` / `client-events.ts` | `OpenCode.make` / `Service.discover-ensure-stop` + V1→V2 event-name mapping |
| `agents.ts` | 10 OMC agent definitions (`system` field, `mode`, permissions) + `omo.agents` RPC (list/get/dispatch) |
| `orchestration.ts` | Background task manager (spawn/collect/cancel) + todo continuation + `omo.orch` RPC |
| `mcp.ts` / `skills.ts` | MCP server injection (`ctx.mcp.transform`) + skills-location fallback + `omo.mcp` / `omo.skill` RPC |
| `config-migration.ts` | Config migration dry-run: 19-group V1→V2 field mapping report (`omo.config` RPC, `report`/`preview`) — never writes config files |
| `tui/` | TUI binding layer: `btw.ts`, `sidebar.ts` (slot `sidebar.content`), `session.ts`, `render.ts`, `native-nudge.ts` |

Supporting modules kept in place (clean of `@opencode-ai/*`): `src/config-migration/`
(exported to `omo-senpi` via package exports), `src/shared/` (plus the `shared/index.ts`
compatibility barrel re-exporting upstream-imported members), `src/cli/doctor`,
`src/features/tui-sidebar`, and the restored harness-neutral closures listed in
[docs/v2-upstream-sync-plan.md](./docs/v2-upstream-sync-plan.md).

## Installation (local)

This fork is **not published to npm** — the plugin is installed **locally** from this repository
and loaded by the OpenCode V2 host directly from the built `dist/` artifacts.

Requirements: [Bun](https://bun.sh) 1.3.x, an OpenCode V2 host (`@opencode/cli@2.0.20` line is the
verified baseline).

### 1. Clone and build

```bash
git clone <this-repo> omo-v2
cd omo-v2
bun install
bun run build          # emits dist/index.js, dist/tui-entry.js, dist/oh-my-opencode.schema.json
```

### 2. Register the plugin in the OpenCode V2 config

Point the V2 `plugins` array at the **absolute path of this repository root** (the host resolves
the server entry from `exports["."]/import` → `dist/index.js`, and the TUI entry from
`exports["./tui"]` → `dist/tui-entry.js`):

```json
{
  "plugins": ["C:/absolute/path/to/omo-v2"]
}
```

Config file locations (first match wins, later layers merge):

| Platform | Path |
| --- | --- |
| Windows | `%USERPROFILE%\.config\opencode\opencode.json` |
| Linux / macOS | `~/.config/opencode/opencode.json` |
| Custom | `OPENCODE_CONFIG_DIR` (layered on top of the global config) |

Never point `plugins` at `dist/` or a single file — the entry must be the package root so both
exports resolve.

### 3. (Optional) Server authentication

If you run `opencode serve` with a password, the plugin's client and tmux panes read the V2 auth
env var — set it in the same shell as the host:

```bash
OPENCODE_PASSWORD=secret opencode serve
```

The legacy `OPENCODE_SERVER_PASSWORD` is accepted as a fallback; the username is fixed to
`opencode` (V2 dropped `OPENCODE_SERVER_USERNAME` — it is neither read nor forwarded).

### 4. Update

The plugin loads from `dist/` at host startup, so updating is a rebuild + host restart:

```bash
git pull
bun install
bun run build
# restart the running opencode process (TUI or serve)
```

### Notes

- Do **not** install via `bun add -g omo-ai` / `npm i -g omo-ai` or `get.omo.dev` — those install
  the upstream native product, not this V2 plugin port.
- If both the legacy `tui.json` and V2 `cli.json` exist, V2 uses `cli.json`; `omo doctor` reports
  the shape (see [docs/v2-migration-audit.md](./docs/v2-migration-audit.md) Wave 3).

Companion stack used with this port (not vendored here):

- **DCP** — `@tarquinen/opencode-dcp@3.2.0` (dual V1/V2 adapter, loads natively on V2)
- **tokenscope** — upstream PR #50 (`feat/opencode-v2-support`, 2.0.0) build; npm `@latest` resolves
  the V1-only 1.8.1, so reference a local build with a root `index.js` wrapper

## Verification

```bash
bun run check:copy        # copy gate: no em dashes in product copy, suppression reasons
bun run gate:v1-imports   # zero @opencode-ai/* imports across packages/
bun run gate:deps         # @opencode/* pinned at exactly 2.0.20, no @opencode-ai/*
bun run gate:any          # no `: any` on the port surface
bun run typecheck         # bun check root + script + all packages (0 errors after the 5.1.188 sync)
bun test --timeout 20000  # suite (see docs/parity-matrix.md for known pre-existing exceptions)
```

Known pre-existing (out of migration scope, documented in the sync plan and task-18 evidence):
Windows symlink-EPERM test failures (omo-config-core, rules-engine, agents-md-core, omo-native
doctor fixtures, utils, omo-senpi guards), the upstream-inherited `model-core` snapshot-backed test
(fails on upstream dev too), and 475 `: any` matches in non-port packages (vendored upstreams).

## Documentation

| Doc | Contents |
| --- | --- |
| [docs/provenance.md](./docs/provenance.md) | Upstream commit/tag, SUL-1.0 verdict, toolchain pins |
| [docs/v2-api-mapping.md](./docs/v2-api-mapping.md) | Exhaustive V1→V2 API inventory (137-row mapping, gap table, TUI verdict) |
| [docs/parity-matrix.md](./docs/parity-matrix.md) | Runtime parity matrix, per-feature evidence |
| [docs/cutover-runbook.md](./docs/cutover-runbook.md) | Cutover rehearsal, offline rollback drill, runbook |
| [docs/v2-isolation.md](./docs/v2-isolation.md) | Isolated V2 test harness (env vars, proof) |
| [docs/v2-config-normalization.md](./docs/v2-config-normalization.md) | V1 config → V2 in-memory normalization (no rewrite) |
| [docs/mcp-router-v2-addendum.md](./docs/mcp-router-v2-addendum.md) | MCP Router compatibility verification |
| [docs/v2-migration-audit.md](./docs/v2-migration-audit.md) | V2 migration audit + wave plan (auth env, config mapping, permissions) |
| [docs/v2-upstream-sync-plan.md](./docs/v2-upstream-sync-plan.md) | 5.1.188 upstream sync: measured delta, conflict policy, Wave M execution record |
| [docs/v2-upstream-wave-p-audit.md](./docs/v2-upstream-wave-p-audit.md) | Upstream-delta verdicts per v2-covered area + ordered Wave P backlog |

## License

[Sustainable Use License 1.0](./LICENSE.md) — internal business use. This fork does not modify,
remove, or obscure any licensing notices; see [THIRD-PARTY-NOTICES.md](./THIRD-PARTY-NOTICES.md)
for redistributed components. Do not redistribute commercially.
