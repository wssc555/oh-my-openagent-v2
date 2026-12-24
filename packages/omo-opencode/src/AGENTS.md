# src/ — omo-opencode V2 插件源码

**基线：** `oh-my-openagent@5.1.4` fork `fazulfi/omo-v2`（2026-12-18 快照）。
本目录是 **OpenCode V2 插件**（`@opencode/plugin@2.0.20` + `@opencode/client@2.0.20`）的源码；
V1 线的 `src/index.ts`、`plugin-interface.ts`、`create-managers.ts`、`src/features/*`、`src/hooks/*`、`src/tools/*` 等文件**已全部删除**（可追溯至 git 历史）。

## STOP. QA IS MANDATORY. EVERY SINGLE TIME YOU CHANGE ANYTHING HERE.

> 本目录下任何改动都会直接进入 OpenCode。改 hook / tool / agent / feature / schema / MCP / CLI / installer 后**必须跑对应 QA 并把证据写入 `.omo/evidence/<YYYYMMDD>-<short-slug>/`**（证据留在本地，不提交；PR 正文写四问摘要 + `sha256sum`）。
> **没有证据文件 = 没有 QA = 不许 commit / push。**
> 对应技能：OpenCode `.agents/skills/opencode-qa/`、Codex `.agents/skills/codex-qa/`、Senpi `.agents/skills/senpi-qa/`。隔离用临时 XDG，禁止污染真实 `~/.local/share/opencode/opencode.db`、`~/.codex`、`~/.senpi`。

## ENTRY POINTS

| 入口 | 路径 | 说明 |
| --- | --- | --- |
| 服务端插件 | `v2/index.ts` 默认导出 | `Plugin.define({ id: "oh-my-openagent", setup(ctx) })`；注册 tools / agents / orchestration / mcp / skills / config-migration，逐个 try/catch 隔离，cleanup 逆序执行 |
| TUI 插件 | `v2/tui-entry.ts`（package `./tui`） | 固定 SlotMap 的终端 UI 绑定 |
| workspace alias | package.json `./config-migration`、`./binary-downloader` | 供 `omo-codex` 消费的 TOOLING 边（过渡态 I2） |

## 分区地图（237 个 `.ts` 文件，按可达性归类）

| 分区 | 数量 | 路径 |
| --- | --- | --- |
| RUNTIME（进入 OpenCode 插件 bundle） | 125 | `v2/`（11 个源 + `tui/`）、`config/`、`plugin-config/omo-config-chain.ts`、`shared/`、`features/{background-agent,btw-side,native-edition-nudge,tui-sidebar}`、`hooks/{auto-update-checker,native-edition-nudge}`、`cli/{doctor,install-native,native-edition-hint}`、`mcp/types.ts` |
| TOOLING（workspace alias → omo-codex / 二进制下载） | 24 | `config-migration/`（17）+ `shared/{binary-downloader,bun-file-shim,bun-spawn-shim*,process-stream-reader,zip-*}` |
| BOTH | 1 | `shared/bun-spawn-shim.ts`（含已知 Windows hang 测试） |
| 测试 | 80+ | 同目录 `*.test.ts`，不进入生产 bundle |
| test-only 源 | 6 | `v2/*-fixture-entry.ts` ×5 + `v2/config-migration.ts`（主 setup 已于 Wave 2 接入，仍被 task14 fixture 复用） |

> 说明：`shared` 与 `features/{background-agent,btw-side,native-edition-nudge,tui-sidebar}`、`hooks/{auto-update-checker,native-edition-nudge}` 的部分实现是 Core 包的薄适配层（`team-core` / `tmux-core` / `skills-loader-core` / `mcp-client-core` / `claude-code-compat-core` / `omo-config-core` 等）。
> 仅剩 `AGENTS.md` 的空壳目录（`agents/`、`tools/`、`plugin-handlers/`、`hooks/{…}` 等）已改写为一行迁移指针，实际实现见对应 Core 包。

## V2 插件约定（不要回退）

- `v2/tools.ts` 的四个 hook（`tool.execute.before/after`、`session.compaction`、`shell.create.before`）保持**幂等、不注入提示词、不触发新事件**，防止死循环（见 ROADMAP）。
- 域注册通过 `ctx.tool/agent/mcp/skill.transform`；域 hook 通过 `ctx.tool/session/shell/permission.hook`；服务端交互只用 `@opencode/client` + `Service.*`，**禁止 `@opencode-ai/*` 导入**。
- 配置迁移 `v2/config-migration.ts` 仅做 **dry-run 报告 + 机械改名**，绝不写用户配置文件（`omo.config` RPC：`report` / `preview`）。
- 权限规则 action 使用 V2 官方名（`subagent` / `edit` / `shell` 等），用户配置 `agents.<name>.permission` 在 `v2/agents.ts` 注册期合并（用户优先）。
- 认证环境变量只认 `OPENCODE_PASSWORD`（兼容回退 `OPENCODE_SERVER_PASSWORD`），用户名固定 `opencode`，不再读取/转发 `OPENCODE_SERVER_USERNAME`。

## 正确性校验

```bash
bun run typecheck
bun test
bun run gate:v1-imports
bun run gate:any
```
