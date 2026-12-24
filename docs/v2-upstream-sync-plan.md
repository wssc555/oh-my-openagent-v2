# Upstream Sync Plan — migrate oh-my-openagent 5.1.188 into omo-v2 (V2 line)

> **Task:** migrate the current `oh-my-openagent` code (`G:\AiSpace\oh-my-openagent-v2`, branch `dev`, `83f759f4eb`, v5.1.188) into this fork (`G:\AiSpace\omo-v2`, branch `port/v2`) as **V2-plugin code**, per https://opencode.ai/docs/migrate-v1/ and the fork's established port (`docs/v2-api-mapping.md`, `docs/v2-migration-audit.md`).
> **Baseline:** fork base `d1317056e` (v5.1.4) is shared history (merge-base verified). Fork adds 18 port commits; upstream adds 28,881 commits since base.

## 1. Measured delta (evidence)

| Measurement | Value |
|---|---|
| Upstream commits since base | 28,881 (mostly `YeonGyu-Kim`, bots, contributors) |
| Upstream-changed paths since base | 15,665 (8,963 added / 6,381 modified / 311 deleted / 10 renames) |
| Fork-changed paths since base | 2,617 (51 added / 2,494 deleted / 71 modified / 1 rename) |
| Remaining tree diff fork→upstream | 16,329 files, +2,067,245 / −231,412 lines |
| True conflict pairs | **1,794**: 1,563 fork-deleted ∩ upstream-modified (D-M), 64 M-M content conflicts, 2 M-D, 164 D-D (both deleted — no conflict) |
| Upstream-new workspace packages since base | 11: `account-core`, `device-service-core`, `thread-address-core`, `omo-computer-{carriers,engine,hand,prelude,protocol,sdk,tool}`, `senpi-desktop-sdk` (+ `oh-my-openagent-wrapper` package.json) |

Upstream reality check: upstream's `src/opencode-v2/` is a **stub** (registers the plugin id and shows a "not active on OpenCode 2" notice; full plugin still V1-only upstream). The real V2 port is this fork's `packages/omo-opencode/src/v2/` (authored, reduced surface: glob/grep + 3 orchestration tools, 4 hook domains, 10 agents, skills, MCP, config-migration, permission policy). Therefore "current code in V2 form" = keep the fork-authored v2 line as the vehicle; transport everything else from upstream; port upstream's feature deltas for the covered surface into the v2 modules.

## 2. Wave M — mechanical upstream transport (worktree `port/v2-upstream-51188`)

1. `git merge source/dev` (3-way off shared base).
2. Scripted conflict policy:
   - **1,563 D-M** (upstream modified files this fork deleted as V1-line): keep the fork's deletion (`git rm`). These deltas are the Phase P backlog; source history retains them.
   - **64 M-M**: manual. AGENTS.md shells → keep fork port-note versions. Real code → merge both sides deliberately:
     - `package.json`, `packages/omo-opencode/package.json`: fork dep policy wins (`@opencode-ai/*` stays removed; `@opencode/*` stays pinned `2.0.20`); adopt upstream's other changes (11 new workspaces, version bumps of unrelated deps, new deps needed by upstream code).
     - `bun.lock`: regenerate with `bun install` after package.json resolution.
     - `script/build-nodes.ts`, `script/patch-node-require-shim.ts`, `test-setup.ts`: fork's V2 retarget wins, fold in upstream's non-V1 changes.
     - `packages/tmux-core/src/tmux-utils/pane-command.ts` + `pane-auth-*.test.ts`: fork's Wave-1 `OPENCODE_PASSWORD` fix wins, fold upstream's other edits.
     - `packages/memory-core/src/fs/resilient.ts`, `omo-config-core/schema/agent.ts`, `config/schema/internal/permission.ts`, `cli/doctor/checks/model-resolution-*.ts`, `cli/install-native/plan.ts`, `features/native-edition-nudge/tui.ts`, `plugin/consensus-removal.test.ts`, `team-core/team-layout-tmux/layout*.ts`, `omo-native/doctor-migration.*`: three-way review each.
   - **2 M-D** (fork modified, upstream deleted: `agents/sisyphus/AGENTS.md`, `openclaw/gateway-url-validation.test.ts`): accept upstream deletion (fork emptied/flagged both in O5 audit).
3. Reconcile: workspaces list = upstream's (adopt the 11 new packages — senpi stack needs `thread-address-core`; harness-neutral TS), bun install, `bun.lock` regenerated.
4. Gate check: `bun run typecheck`, `bun run gate:v1-imports` (fork's import surface must stay 0 `@opencode-ai/*`), targeted tests.

## 3. Wave P — feature delta port into the V2 line (area by area)

For each area the v2 surface covers, port upstream's 5.1.4→5.1.188 deltas (files under fork-deleted paths are read from the `source/dev` tree, not restored as V1 files):

1. **Orchestration** ← upstream `features/background-agent` (41 files) + `tools/background-task`, `tools/delegate-task` (63 files) → `v2/orchestration.ts` + `delegate-core` transport.
2. **Agents** ← upstream `agents/*` deltas (sisyphus 15, sisyphus-junior 11, atlas hooks 23) → `v2/agents.ts`.
3. **Tools** ← upstream `tools/{grep,glob-related}` + shared helpers → `v2/tools.ts`.
4. **Skills** ← `skills-loader-core` (110 files) + `features/opencode-skill-loader` → `v2/skills.ts`.
5. **Retained dirs** (file-level, mostly clean): `features/{btw-side,tui-sidebar,background-agent}`, `hooks/{auto-update-checker,native-edition-nudge}`, `cli/{doctor,run,config-manager,install-native}`, `config/`, `shared/`, `plugin-config/`, `config-migration/`.
6. **Entries** ← upstream `opencode-v2/{server-entry,tui-entry,startup-notice}` → align `v2/tui-entry.ts` / notice strings with upstream wording.
7. **Root/plugin AGENTS.md** refresh to describe post-sync reality.

Each area: read upstream delta → map to V2 API per `docs/v2-api-mapping.md` → edit v2 modules / retained dirs → co-located test or updated assertion → run scoped test.

## 4. Verification gates (per root AGENTS.md)

- `bun run typecheck` (tsgo) and `bun run gate:v1-imports` / deps gates.
- Scoped `bun test` per touched package; repo `bun run test:fast` partition where feasible.
- QA evidence per change family → `.omo/evidence/<YYYYMMDD>-<slug>/` (local, never committed).
- `bun run build` smoke: `dist/v2` bundle builds and exports resolve.
- Final: merge commit into `port/v2` (merge commits only — repo PR policy), PR/push as best effort (GitHub was unreachable during assessment).

## 4b. Wave M execution record (2026-12-24)

Merge commit `497a957ac1` (`Merge remote-tracking branch 'source/dev' into port/v2-upstream-51188`, parents `ddc9008c9` + `83f759f4eb`), then these corrections as working-tree changes:

- **Blanket D-M kept** (1,563 upstream-modified fork-deleted paths stay deleted). A first-pass closure restore pulled the whole upstream V1 web back in (1,025 src files, 96 `@opencode-ai` importers); it was **reset**. Final policy: fork-era closure (242 files) + upstream's current versions where the file's imports resolve inside the closure (203 upgraded) + these documented exceptions:
  - 5 files kept fork-era (upstream versions import outside the closure): `cli/doctor/checks/model-resolution.ts`, `config-migration/migration-plans.ts(+test)`, `config/validate.ts` — later upgraded after restoring `config/prune-plugin-view.ts` (harness-neutral, `omo-config-core` only), `features/tui-sidebar/roster-resolver.ts` stays fork-era (Wave P backlog).
  - Cross-package consumers (omo-native compile files, omo-senpi tests, memory-core audit) require `cli/service-auth/*` + `cli/account-keys/*` (harness-neutral, account-core only): restored + their tests.
  - `script/sdk-parity/*` (upstream CI audit infra, wired into other script tests) requires `cli/cli-program.ts`: its 210-file closure restored; the 14 `@opencode-ai` importers inside it are being ported to V2 (context-type swap + Service-backed defaults).
- New fork compat modules: `shared/opencode-context.ts` (minimal `PluginInput` replacement), `shared/index.ts` (compat barrel re-exporting the 22 upstream-barrel members from their split homes), `shared/{opencode-message-dir,opencode-storage-detection,record-type-guard}.ts` restored (barrel members).
- V2 API ports done in-tree: tmux pane auth rebased onto upstream's file-based `pane-auth.ts` channel (Wave-1 O1 preserved: `OPENCODE_PASSWORD` first, legacy fallback, no `OPENCODE_SERVER_USERNAME`), `team-core` layout via `withPaneAuth`, `cli/run/server-connection.ts` defaults on `Service.ensure`/`createClient` (gap G6 documented), `live-server-route.ts` on `createClient`, `cli/run/completion.ts` todos via `omc.todos` metadata + `session.active()` status, `omo-native` doctor `terminalConfigLines` emitting `DiagnosticFinding`s, `config/validate.ts` upgraded (warnings/unreadable fields) with `prune-plugin-view.ts` restored.
- Known degradations (documented in code): `omo run` spawn is `Service.ensure`-based (no per-port spawn, gap G6); V1 TUI toast probes degrade to log-only when the V2 server client has no `tui` surface; session retry status has no V2 signal (mapped to busy-conservative).
- Landing: branch merged into `port/v2` (merge commit, repo policy) and pushed (`ddc9008c94..35f590abfb port/v2 -> origin/port/v2`). Test status: pane-auth 11 pass, team layout 23 pass, senpi account 69 pass, tmux-core 107 pass, delegate-core 14 pass, utils 523/1 (Windows symlink EPERM class), model-core 607/1 (the snapshot-backed test fails on upstream's own dev too — upstream-inherited), rules-engine/agents-md-core failures are symlink-EPERM security tests. Follow-up audit: `docs/v2-upstream-wave-p-audit.md`.

## 5. Non-goals / preserved decisions

- Fork's `@opencode/*` pin stays `2.0.20` (port + parity evidence basis; upstream moved to `2.6.7` — flagged for owner as follow-up).
- Dropped-package decisions stand except upstream-NEW packages (adopted, see Wave M).
- Upstream feature areas the v2 line never covered (team-mode wiring, monitor, goal/ralph-loop→goal, runtime-fallback, rules-injector, hashline tools, look-at, session tools) are **not** re-expanded in this pass; they remain documented backlog in §3 note + `docs/v2-migration-audit.md` tradition — expanding them is a product decision, not a mechanical migration step.
