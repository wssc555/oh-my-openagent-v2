# Wave P audit — upstream 5.1.4 → 5.1.188 deltas vs the V2 surface

> Follow-up to `docs/v2-upstream-sync-plan.md` (Wave M, merge `497a957ac1` + fix `9988f5a485`).
> Method per `docs/v2-migration-audit.md` §1: official migrate-v1 rules, static scan, reachability, per-area verdicts.

## 1. Verdict summary

| Area | Upstream delta since v5.1.4 | Verdict |
|---|---|---|
| Core packages (`skills-loader-core` 110 f, `model-core` 81, `utils` 134, `team-core` 74, `rules-engine` 53, `memory-core` 967, senpi/codex stacks) | feature + vendor work | **PORTED via transport** — packages are at upstream's current state; v2 consumers typecheck against them |
| Retained plugin dirs (`config/`, `shared/` subset, `cli/{doctor,run,config-manager,install-native}`, `features/{btw-side,tui-sidebar,background-agent}`, `hooks/{auto-update-checker,native-edition-nudge}`) | 203 files | **PORTED via upgrade pass** — upstream's current versions folded in where imports resolve inside the V2 closure |
| `tools/{grep,glob}` | 7 files, mostly formatting + minor cli tweaks | **PORTED** (helpers transported; `v2/tools.ts` descriptions already match upstream's current text) |
| `cli/service-auth`, `cli/account-keys` (+tests) | account flows | **RESTORED** (harness-neutral, consumed cross-package) |
| `opencode-v2/` entries (stub) | 4 files | **KEPT AS-IS** — upstream's "not active on OpenCode 2" compat stubs; the fork's `src/v2/` is the real port and stays the wired entry |
| `v2/config-migration.ts` report | new config fields: `models_distribution`, `prompt_append`, `dynamic_context_pruning`, upstream schema additions | **BACKLOG (small)** — extend the dry-run report groups (extends audit Wave-2 O2); config/schema itself already current |
| `v2/orchestration.ts` vs upstream `features/background-agent` (41 f) + `tools/{delegate-task,background-task}` (63 f) | behavioral fixes: runtime-fallback ownership of `session.error`, `task.allowedProviders` enforced at final dispatch, sync-continuation descendant slots, resumed-task freshness, terminal history on resumed-prompt failure | **BACKLOG** — split: (a) fixes to features the v2 line does not carry (runtime-fallback, sync-continuation, allowedProviders dispatch) are out of the ported surface by design; (b) registry-semantics fixes (resumed-task freshness, terminal history) need a per-fix verification pass against `v2/orchestration.ts`, which already records fail-closed terminal states from the O-audit work |
| `v2/agents.ts` vs upstream `agents/*` (79 f: dynamic prompt builders, gpt-5.x/hephaestus variants, kimi/frontier guards) | dynamic prompt builder architecture | **BACKLOG (I3)** — the O-audit's own deferred item (3 agent PRs: sisyphus, hephaestus, atlas) plus upstream's new model-variant builders |
| TUI (`v2/tui/*`, btw/sidebar) | upstream TUI reworks | **PARTIAL** — retained dirs current; `v2/tui` consumers aligned (native-nudge title/state re-export); full TUI render parity remains the cutover-runbook observation item |

## 2. Wave P backlog, ordered

1. **config-migration report extension** (small): map the new upstream config fields (§1 row 6) into `v2/config-migration.ts` groups; add fixtures. Extends Wave-2 O2.
2. **Orchestration per-fix verification** (medium): for each upstream behavioral fix in `features/background-agent` since `d1317056e` (see `git log d1317056e..source/dev --oneline -- packages/omo-opencode/src/features/background-agent`), decide applies/not-applicable against `v2/orchestration.ts` and port the applies-cases with co-located tests.
3. **I3 agent prompt builders** (large, 3 PRs): restore upstream's dynamic builders (`agents/dynamic-agent-*`, `hephaestus/gpt-5-x`, kimi/frontier guards) behind `ctx.agent.transform` registration, replacing the reduced-identity prompts.
4. **Feature re-expansion decision** (owner call): team-mode wiring, monitor, goal, runtime-fallback, rules-injector, hashline tools, look-at, session tools — upstream-current code is available in-tree only via git (`source/dev`); expanding the v2 surface is a product decision per the sync plan §5.

## 3. Evidence rules

Every Wave P item lands per root `AGENTS.md`: scoped `bun test` + gates + `.omo/evidence/<date>-<slug>/` artifacts + QA four-question block in the PR body.
