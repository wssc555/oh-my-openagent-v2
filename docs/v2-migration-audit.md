# V2 迁移审计与迁移方案

> **基线**：`oh-my-opencode@5.1.4` fork `fazulfi/omo-v2`，工作树快照 2026-12-18。
> **对照规范**：[opencode.ai/docs/migrate-v1](https://opencode.ai/docs/migrate-v1/)、[插件迁移指南](https://opencode.ai/docs/build/plugins/migrate-v1)（`@opencode/plugin` + `@opencode/client` **2.0.20**）。
> **对照文档**：[system-design](system-design.md)（当前代码事实）、[v2-api-mapping](v2-api-mapping.md)（任务 5 映射）、[parity-matrix](parity-matrix.md)（运行时证据 24/24 PASS）。
> 本文回答两个问题：**代码还有哪些没按 V2 规范迁移**，以及**每一项怎么迁**。

---

## 1. 审计方法

1. **规范源**：官方 migrate-v1 两篇文档逐条提取为对照项（配置字段、权限、agents、MCP、compaction、skills、commands、providers/models、TUI 客户端配置、plugin API、server 认证）。
2. **静态扫描**：全仓 `@opencode-ai/*` 导入（gate:v1-imports 复核）、V1 认证变量、`tui.json`/`cli.json` 引用、`oh-my-openagent.json` 配置链引用、`parentSessionId` 等已知缺口定位。
3. **可达性分析**：从 4 个生产根（`src/v2/index.ts`、`src/v2/tui-entry.ts`、workspace alias `./config-migration`、`./binary-downloader`）反向遍历 `packages/omo-opencode/src` 全部 237 个 TS 文件的 import 图，区分 RUNTIME / TOOLING / test-only / dead 四类。脚本与完整清单见 `.omo/tmp-reachability.mjs` / `.omo/tmp-reachability.json`（本地 gitignored）。

## 2. 总体结论

**OpenCode V2 插件主体已合规**：`Plugin.define({id})` + `setup(ctx)`、域注册（`ctx.tool/agent/mcp/skill.transform`）、域 hook（`tool.execute.*`、`session.compaction`、`shell.create.before`）、`@opencode/client` + `Service.*`、TUI 固定 SlotMap、95 个事件名映射均符合 V2 API（parity-matrix 行 1–25 运行时证明；`@opencode-ai/*` 导入为 0）。

**剩余缺口 6 项（O1–O6）**，其中 1 项高严重度（V2 认证环境变量未支持，按官方文档配置的用户会 401）、3 项中（config-migration 覆盖面、orchestration parentSessionId、权限子系统 V2 对齐）、2 项低；另有 5 项内部过渡态（I1–I5）已在 system-design §12 记录，本文并入同一迁移计划。

## 3. 官方规范对照矩阵

### 3.1 插件 API（plugins/migrate-v1）

| 官方要求 | 项目现状 | 结论 |
| --- | --- | --- |
| `export default Plugin.define({ id, setup(ctx) })`，稳定 id | `v2/index.ts:34` `Plugin.define({ id: "oh-my-openagent" })`，TUI 侧 `oh-my-openagent:tui` | ✅ |
| 域化 hook：`ctx.tool.hook` / `ctx.session.hook` / `ctx.shell.hook` | `v2/tools.ts:429-449`（execute.before/after、compaction、shell create.before） | ✅ |
| `ctx.tool.transform(editor => editor.add(...))` 同步、无一次性副作用 | `v2/tools.ts:403`、`v2/orchestration.ts:656`（注册表全局 Map 属运行态，非 transform 副作用） | ✅ |
| `ctx.event.subscribe({ signal })` + setup 返回 cleanup | `v2/client-events.ts` 经 `subscribeEvents`；`v2/index.ts:70` 逆序 cleanup | ✅ |
| V1 hook（`chat.params`/`chat.headers`/`command.execute.before`/`experimental.*`） | V1 线已删，v2/ 无残留引用 | ✅ 无需迁移 |
| `ctx.catalog` → `ctx.provider`/`ctx.model` 拆分 | 未使用 catalog | ✅ 不适用 |
| `ctx.options` / `ctx.storage` | 未使用（插件 options 目前为空） | ✅ 不适用 |

### 3.2 Server API 与认证（migrate-v1 §七）

| 官方要求 | 项目现状 | 结论 |
| --- | --- | --- |
| 客户端用 `@opencode/client` | `v2/client.ts` `OpenCode.make` + `Service.discover/ensure/stop` | ✅ |
| **`OPENCODE_PASSWORD` 设密码；`OPENCODE_SERVER_USERNAME` 不再支持（用户名固定 `opencode`）** | `v2/client.ts:82-87` 只读 `OPENCODE_SERVER_PASSWORD`，仍读 `OPENCODE_SERVER_USERNAME`；未读 `OPENCODE_PASSWORD`。`tmux-core/src/tmux-utils/pane-command.ts:25-38` 同样只认 `OPENCODE_SERVER_PASSWORD` 并转发已废弃的 USERNAME | ❌ **O1** |

### 3.3 配置规范化（migrate-v1 §三）

| 官方要求 | 项目现状 | 结论 |
| --- | --- | --- |
| V1 字段由 V2 **in-memory 归一化**，不改写文件（`docs/v2-config-normalization.md` 已运行时证明 sha256 前后一致） | 无需迁移代码 | ✅ |
| 字段重命名 dry-run 报告（可选辅助） | `v2/config-migration.ts` 覆盖 6 组（plugin→plugins、provider→providers、mcp 平铺→mcp.servers、enabled_providers→policies、model 拆分、tui.json→cli.json），**缺 ~13 组**（见附录 B）；`registerConfigMigrationDryRun`（:233）**未接入 `v2/index.ts` setup**，生产不可达（可达性分析：仅 task14 fixture 引用） | ⚠️ **O2** |
| V1/V2 混合格式规则（顶层共存、agents/providers 内整体单一格式） | 由宿主处理，OMO 不干预 | ✅ |

### 3.4 文件式定义与终端客户端配置

| 官方要求 | 项目现状 | 结论 |
| --- | --- | --- |
| `tui.json(c)` → 全局 `cli.json`，V2 首启自动迁移 | OMO 安装器**不再写** tui.json（V1 写代码已删）；但 `omo-native/bin/lib/doctor-migration.js:32` 诊断口径仍按 V1（`TUI_CONFIG_FILES = ["tui.json","tui.jsonc"]`、读 `config.plugin` V1 数组），不识别 `cli.json` / `plugins` V2 格式 | ⚠️ **O3**（只读诊断滞后，无写入污染） |
| `.opencode/agents|commands|skills|plugins` 目录发现 | 宿主处理；OMO skills 注入经 `ctx.skill.transform`，路径回退扫描与规范无冲突 | ✅ |

### 3.5 运行时行为缺口

| 现象 | 证据 | 结论 |
| --- | --- | --- |
| 后台任务 `parentSessionId` 传空串，`cancelAll` 按 parent 过滤漏取消 | `v2/orchestration.ts:672,780`（注释：V2 execute 契约无 session id） | ❌ **O4** |

### 3.6 权限子系统（per-agent permission 规则）

V1「装插件后无需权限确认弹框」的实现机制（git 历史取证 `d6096afe2^`）：**不存在**全局免弹框 hook（V1 `permission.ask` 仅 monitor 门控反向使用）；效果来自每个 OMC agent 自带的 V1 格式 `permission` map（`{tool: "allow"\|"deny"\|"ask"}`，经 `shared/permission-compat` 构造）+ 用户配置 `agents.<name>.permission` 经 `deepMerge` 并入。

| V1 机制 | V2 现状 | 结论 |
| --- | --- | --- |
| per-agent `permission` map → V2 `Agent.Info.permissions` 数组 | `v2/agents.ts:51-73` `PermissionRule {action, resource, effect}` + `allow()/deny()` 助手；10 个 agent 规则逐条忠实转录（question allow、只读 deny、multimodal-looker `deny(*)+allow(read)`、sisyphus-junior `deny(task)+allow(call_omo_agent)`） | ✅ 形状符合 V2 |
| **V1 action 名**（`task`/`write`/`apply_patch`） | 官方迁移表改名 `task`→`subagent`、`write`/`patch`→`edit`；v2 规则仍用 V1 名。`edit` 恰好在 deny 列表内故只读限制大概率仍生效，但 `deny("task")` 在 V2 host 以 canonical action `subagent` 评估时可能失配（`PermissionEvaluation.action: string` 是开放字符串，类型层不能证明运行时匹配） | ⚠️ **O6a** |
| 用户配置 `agents.<name>.permission` 覆盖（V1 `deepMerge` 进 agent config） | `AgentPermissionSchema`（V1 形状：`edit/bash/webfetch/task/...` map，`config/schema/internal/permission.ts`）仍被 schema 校验，但 **v2/agents.ts 不读任何配置**，覆盖链完全断裂 | ❌ **O6b** |
| V2 原生运行时放行：`ctx.permission.hook("evaluate", ...)`（2.0.20 `promise/permission.d.ts` 已确认存在） | 未挂载；若目标是 OMC agent 运行时动态免弹框，这是规范途径 | ⚠️ **O6c** |

## 4. 内部过渡态（并入同一计划）

| # | 项 | 现状证据 |
| --- | --- | --- |
| I1 | OpenCode 侧仍用 `oh-my-openagent.json` 链（`plugin-config/omo-config-chain.ts` RUNTIME 可达），统一 `omo.json` 零交互 | system-design §4.6/§12 |
| I2 | `omo-opencode → omo-codex` 过渡边：`./config-migration`（17 文件）+ `./binary-downloader`（7 文件）共 24 个 TOOLING 文件被 omo-codex 消费 | 可达性分析 |
| I3 | sisyphus / hephaestus / atlas 三个 primary agent 为 reduced identity port，缺动态 prompt builder（parity gap G-A1） | system-design §4.4 |
| I4 | 非 port 包 475 处 `: any`（task-18 已 justify）；omo-native 7 个 tsgo 错误；Windows `bun-spawn-shim.test.ts` hang | system-design §12 |
| I5 | TUI 真实终端渲染待 cutover 观察；hook firing / model-backed 路径待真实会话复证 | parity-matrix Limitasi 1–5 |

范围外（明确不做）：Desktop 栈 PR-0 后续、Pi Engine DI 抽象、Codex/Senpi 适配器内部（不消费 OpenCode API，V2 规范不适用）。

---

## 5. 缺口清单（迁移对象）

| 编号 | 严重度 | 缺口 | 关键证据 |
| --- | --- | --- | --- |
| **O1** | **高** | V2 认证环境变量未支持：未读 `OPENCODE_PASSWORD`；仍读已废弃的 `OPENCODE_SERVER_USERNAME` | `v2/client.ts:69-87`；`packages/tmux-core/src/tmux-utils/pane-command.ts:25-38`；测试 `pane-auth-env.test.ts` / `pane-auth-cmux.test.ts` |
| **O2** | 中 | config-migration 覆盖面 6/19 组；RPC 未接入主 setup | `v2/config-migration.ts`；`v2/index.ts`（未 import）；可达性分析（task14-fixture-only） |
| **O3** | 低 | doctor 诊断口径停留在 V1（tui.json / `config.plugin`），不识别 cli.json / `plugins` 对象格式 | `packages/omo-native/bin/lib/doctor-migration.js:31-32,253-267` |
| **O4** | 中 | `parentSessionId: ""` 导致后台任务取消/列表按 parent 维度失效 | `v2/orchestration.ts:62-78,166-168,672,780` |
| **O5** | 低 | 迁移残留：1 个死文件 + 孤儿测试 + 空壳 AGENTS.md + src/AGENTS.md 整体描述已删除的 V1 架构 | `testing/module-mock-lifecycle.ts`（唯一 dead）；`plugin/consensus-removal.test.ts`、`openclaw/gateway-url-validation.test.ts`、`features/{opengateway-provider,team-mode}` 孤儿测试；`agents/` `tools/` `plugin-handlers/` 等仅剩 AGENTS.md 的空壳目录 |
| **O6** | 中 | 权限子系统 V2 对齐缺口：**O6a** per-agent 规则仍用 V1 action 名（`task`/`write`/`apply_patch`），官方已改名 `subagent`/`edit`，`deny("task")` 在 V2 host 可能失配（oracle/explore/librarian 禁委派、sisyphus-junior 禁 task 的限制可能失效）；**O6b** 用户配置 `agents.<name>.permission` 校验后无消费者（V1 经 deepMerge 生效，v2 断裂），且 schema 本身仍是 V1 形状；**O6c** V2 原生 `ctx.permission.hook("evaluate")` 未挂载 | `v2/agents.ts:51-73,1157-1243`；`config/schema/internal/permission.ts`（无 v2 消费者）；`node_modules/@opencode/plugin/dist/promise/permission.d.ts`（evaluate hook 存在） |

## 6. 迁移方案

> 总原则：小步、每波独立可验证、每波按根 AGENTS.md 强制跑对应 QA 并写证据到 `.omo/evidence/<YYYYMMDD>-<slug>/`。改动均不触碰 dist 语义之外的生产配置文件（与官方「V2 in-memory 归一化、不改写文件」立场一致）。

### Wave 1 — V2 认证环境变量修正（O1，高）

**目标**：用户按官方文档 `OPENCODE_PASSWORD=secret opencode serve` 后，OMO 自身 client 与 tmux pane 均能通过认证。

**改动**：
1. `v2/client.ts::basicAuthHeaderFromEnv`：`password = process.env.OPENCODE_PASSWORD ?? process.env.OPENCODE_SERVER_PASSWORD`（旧名保留为兼容回退）；username 删除 env 读取，固定 `DEFAULT_SERVICE_USERNAME`（确认其值 = `"opencode"`）。
2. `tmux-core/src/tmux-utils/pane-command.ts::buildPaneAuthEnvironmentArgs`：同优先级读 `OPENCODE_PASSWORD ?? OPENCODE_SERVER_PASSWORD`；删除 `OPENCODE_SERVER_USERNAME` 转发。
3. 同步更新 `pane-auth-env.test.ts`、`pane-auth-cmux.test.ts`：新增「仅设 OPENCODE_PASSWORD」用例；断言不再出现 SERVER_USERNAME。

**验收 / QA**：`bun test packages/tmux-core`；opencode-qa SSE probe 在 `OPENCODE_PASSWORD` 隔离沙箱下，`omo` RPC status 200、无 401（parity 行 7 的 auth fail-closed 路径复测）。**回滚**：单 commit revert。

### Wave 2 — config-migration 完整化 + 接入 setup（O2，中）

**目标**：`omo.config` RPC 生产可用，报告覆盖官方全部字段映射；保持 dry-run 不写文件。

**改动**：
1. 按**附录 B** 全表扩展 `migrateConfigFields` 的 `changes` 报告（permissions/agents/compaction/skills/commands/references/providers/models/snapshot/media/autoupdate/small_model/OAuth snake_case/被忽略字段告警）；机械 rename 照旧进 `migrated`，semantic 只进报告。
2. `v2/index.ts` setup 末尾 `try { cleanups.push(await registerConfigMigrationDryRun(ctx)) } catch ...`（与其余 register 同款隔离）。RPC id `omo.config`，方法 `report` / `preview`。
3. fixture `task14-fixture-entry.ts` 保留，改为复用同一注册函数（避免双实现）。

**验收 / QA**：task14 fixture RPC 输出含全部 19 组映射；真实 host（隔离 XDG）`opencode api rpc.call rpcID=omo.config method=report` 退出 0 且不改写用户配置（sha256 前后一致，复用 v2-config-normalization 流程）。**回滚**：不接线即可（单 commit revert）。

### Wave 3 — doctor 诊断口径 V2 化（O3，低）

**目标**：`omo doctor` 正确报告 V2 安装形态。

**改动**（`omo-native/bin/lib/doctor-migration.js` + 测试）：
1. `TUI_CONFIG_FILES` 检测逻辑补充：`cli.json` 存在 → 报 V2 形态；仅有 tui.json → 提示「V2 首启自动迁移为 cli.json」（复用 `runConfigMigrationDryRun().tui` 的口径）。
2. 插件注册检测同时识别 `plugins`（字符串或 `{package,options}` 对象）与旧 `plugin` 数组；`isPluginEntryFor` 按 V2 条目形状解析。
3. `doctor-migration.test.ts` 新增 V2 fixture：`cli.json` + `plugins` 对象数组用例。

**验收**：`bun test packages/omo-native/test/doctor-migration.test.ts`；`omo doctor` 在 V1/V2 两种 fixture 下输出正确分类。**回滚**：单 commit revert。

### Wave 4 — 迁移残留清理 + 文档对齐（O5，低）

**目标**：src/ 只剩活代码 + 有效测试；文档描述与 237 文件真实分区一致。

**改动**：
1. 删除 `testing/module-mock-lifecycle.ts`（可达性证明 dead，先 `grep -r "module-mock-lifecycle"` 终验零引用）。
2. 孤儿测试逐个验证后归位或删除：`plugin/consensus-removal.test.ts`、`openclaw/gateway-url-validation.test.ts`、`features/opengateway-provider/*.test.ts`、`features/team-mode/team-layout-tmux/live-tmux-smoke.test.ts` —— 先 `bun test` 确认当前通过且其 import 全部指向 Core 包；通过者移入对应 Core 包测试目录或保留原地并在文件头注明被测对象归属。
3. 空壳目录处理：`agents/`、`tools/`、`plugin-handlers/`、`hooks/{anthropic-context-window-limit-recovery,atlas,claude-code-hooks,comment-checker,compaction-context-injector}` 等仅剩 AGENTS.md 的目录——AGENTS.md 改写为一行迁移指针（「已迁至 `@oh-my-opencode/team-core`」等）或随目录删除（git 历史可溯）。
4. **重写 `src/AGENTS.md`**：删除 V1 七步初始化描述（其引用的 `index.ts`/`plugin-interface.ts`/`create-managers.ts` 等文件已不存在），改为 RUNTIME（125）/ TOOLING（24）/ 测试（80+6）/ 分区地图 + QA 强制要求保留。

**验收**：`bun run typecheck` + `bun test` 全绿；`bun run gate:v1-imports`、`gate:any` 保持 PASS。**回滚**：单 commit revert。

### Wave 5 — 运行时缺口与长期项（O4、I3、I1、I2）

**O4 parentSessionId**（中，优先）：
- 方案 A（推荐）：setup 期经 `ctx.session.hook("prompt", ...)` 维护「活跃 session 栈」（`globalThis` 注册表同款模式），tool execute 内 `parentSessionId` 取栈顶而非空串；prompt hook 只读 session id，不注入内容，无自激风险。
- 方案 B：`subscribeEvents` 监听 session 事件建立 session↔tool 调用关联（复杂度高，作备选）。
- 验收：真实 server 会话 spawn 2 个后台任务 → `omo.orch cancel` 全部进入 cancelled；空 parent 过滤路径单测覆盖。

**I3 动态 prompt builder**（分三个 PR，每 agent 一个）：从 git 历史 V1 线恢复 sisyphus / hephaestus / atlas 的 prompt builder，接入 `v2/agents.ts` 注册期计算（`ctx.agent.transform` editor.update upsert 已支持）。验收：与 V1 快照 diff prompt 结构一致 + parity-matrix 行 9/10 复测。

**I1 omo.json 统一**（依赖 ROADMAP 排期，单列）：`config/validate.ts` 改为先 `loadOmoConfig({harness:"opencode"})` 读 `omo.json(c)`，`oh-my-openagent.json` 链降级为兼容读 + 一次性迁移提示；schema 生成同步。这是唯一需要写用户配置语义的项，单独评审。

**I2 解耦 omo-codex 边**：将 `config-migration/*` 与 `shared/{binary-downloader,bun-file-shim,zip-*}` 下沉为 `omo-install-core`（或并入 omo-codex），删除两条 workspace alias。前置依赖：Wave 4 完成后体积已最小化。

### Wave 6 — 权限子系统 V2 对齐（O6，中）

**目标**：OMC agent 的权限限制在 V2 host 下真实生效；用户配置覆盖恢复；免弹框效果按 V2 规范达成。

**改动**：
1. **O6a action 名规范化**（`v2/agents.ts`）：`deny()/allow()` 调用点按官方改名表更新——`task`→`subagent`、`write`/`apply_patch`→`edit`（`edit` 已在列，去重即可）；`question`/`call_omo_agent`/`lsp_*`/`read`/`*` 保持（`question` 为 V2 保留 action，`call_omo_agent`/`lsp_*` 为 OMO 自有工具名）。先做一次真机探测确认 V2 host 的 action 词表：dispatch oracle 后令其写文件（期望直接 deny 不弹框）、令其 `subagent` 委派（期望被拒）。
2. **O6b 接通用户配置覆盖**：`registerAgents(ctx)` 增加可选配置输入——经 `plugin-config/omo-config-chain.ts` 读取 `oh-my-openagent.json` 的 `agents.<name>.permission`（V1 map 形状），转换为 V2 规则数组（复用 O6a 的改名表）后 merge 到内置规则之上（用户规则优先，与 V1 deepMerge 语义一致）。`AgentPermissionSchema` 增加双格式兼容：接受 V1 map 或 V2 `permissions` 数组（官方混格式规则：agents 条目内部整体单一格式）。
3. **O6c（可选，按产品决策）**：若目标含「OMC agent 运行时动态免弹框」，在 setup 挂 `ctx.permission.hook("evaluate", ...)`，仅对 OMC 自有工具名（`call_omo_agent`/`lsp_*`/OMC 注册的 tool）置 `effect = "allow"`，其余 action 不触碰（fail-open 范围最小化）。

**验收 / QA**：单测覆盖改名后规则形状；真实 host（隔离 XDG）：oracle 尝试 edit → 直接拒绝无弹框；sisyphus-junior 尝试 subagent → 被拒；配置 `agents.oracle.permission` 覆盖 → RPC `omo.agents get oracle` 反映合并结果；SSE permission 事件 probe 确认无意外 `permission.asked`。**回滚**：单 commit revert；O6c 独立 commit 可单独摘除。

### 实施顺序与依赖

```
Wave 1 ─┐
Wave 3 ─┼─ 互不依赖，可并行（各 ~半天 + QA）
Wave 4 ─┘
Wave 2 ── 依赖 Wave 4 第 4 步后的干净 src（非硬依赖，建议后行）
Wave 5 ── O4 独立；I3 独立；I1/I2 排期单列
Wave 6 ── O6a 真机探测先行（探测结论同时校准 Wave 2 附录 B 的 permissions 映射）；O6b 依赖 O6a 词表；O6c 独立可后置
```

## 7. 明确保持不动（防误改清单）

- `v2/tools.ts` 四 hook 的幂等设计（不注入提示词、不触发新事件）——ROADMAP 明确的防死循环取舍，勿「补全」成注入式 hook。
- `oh-my-opencode.schema.json` 生成链与 `$schema` 引用（OMO 自有配置，非 opencode.json，V2 字段规范不适用）。
- parity-matrix 已 PASS 的 19 项运行时行为（改动需重跑对应行证据）。
- `.omo/evidence/` gitignore 约定与证据四问格式。

## 附录 A — 可达性统计（omo-opencode/src，237 个 TS 文件）

| 分区 | 数量 | 说明 |
| --- | --- | --- |
| RUNTIME（OpenCode dist） | 125 | `v2/` 11 源文件 + `config/` `plugin-config/omo-config-chain` `shared/` `features/{background-agent,btw-side,native-edition-nudge,tui-sidebar}` `hooks/{auto-update-checker,native-edition-nudge}` `cli/{doctor,install-native,native-edition-hint}` `mcp/types.ts` |
| TOOLING（workspace alias → omo-codex / 二进制下载） | 24 | `config-migration/` ×17 + `shared/{binary-downloader,bun-file-shim,bun-spawn-shim*,process-stream-reader,zip-*}` |
| BOTH | 1 | `shared/bun-spawn-shim.ts`（含已知 Windows hang 测试） |
| 测试 | 80 | `*.test.ts`，0 个进入生产 bundle |
| test-only 源码 | 6 | 5 个 `*-fixture-entry.ts` + **`v2/config-migration.ts`（O2 证据）** |
| dead | 1 | `testing/module-mock-lifecycle.ts` |

## 附录 B — 官方 V1→V2 配置映射全表（O2 补全参考）

来源：opencode.ai/docs/migrate-v1。✅=已覆盖，➕=Wave 2 需补。

| 组 | V1 | V2 | 状态 |
| --- | --- | --- | --- |
| 插件 | `plugin`（含 tuple） | `plugins`（对象 `{package,options}`） | ✅ |
| Provider | `provider` | `providers`；`npm`→`package`（+`aisdk:` 前缀）、`api`→`settings.baseURL`、`options` 按 role 拆 `settings/headers/body`、`options.setCacheKey`→`compatibility.supportsPromptCacheKey` | ✅ / ➕ 子字段 |
| MCP | `mcp` 平铺 | `mcp.servers`；`enabled`→`disabled`；`timeout`→`timeout.catalog/execution`；OAuth camelCase→snake_case | ✅ / ➕ 子字段 |
| enabled_providers | 数组 | `experimental.policies` | ✅ |
| model | 字符串 | `{providerID, model}` | ✅ |
| Permissions | `permission` 对象 + `tools` | 有序 `permissions` 数组；`bash`→`shell`、`task`→`subagent`、`write/patch`→`edit`；`external_directory` 默认放行。**注意**：插件侧 per-agent 规则的 action 名同样受改名表约束（见 O6a），运行时动态放行的规范途径是 `ctx.permission.hook("evaluate")` | ➕ |
| Agents | `agent`/`mode` map；`prompt`/`disable`/`variant`/`maxSteps` | `agents`；`system`/`disabled`/模型引用 `provider/model#variant`/`steps`；`request.body` 不再下发 | ➕ |
| Compaction | `preserve_recent_tokens`/`reserved`/`tail_turns`/`prune` | `keep.tokens`/`buffer`（支持百分比）；tail_turns、prune 告警忽略 | ➕ |
| Skills | `skills: {paths,urls}` | `skills: [...]` | ➕ |
| Commands | `command`；`subtask` | `commands`；`subagent` | ➕ |
| References | `reference` | `references` | ➕ |
| Models | `id`/`tool_call`/`modalities`/`cache_read,write`/`options`/`status:deprecated` | `modelID`/`capabilities.tools,input,output`/`cache.read,write`/`settings`/`disabled`；variants 对象→数组 | ➕ |
| 快照/媒体 | `snapshot`/`attachment` | `snapshots`/`media` | ➕ |
| 杂项 | `autoupdate`→`update`；`small_model`→`agents.title.model`；`lsp` 保留但不跑 | 归一化说明进报告 | ➕ |
| TUI | `tui.json(c)` | `cli.json`（V2 首启自动迁移） | ✅（dry-run 已报） |
| 静默忽略组 | `shell`/`model`/`default_agent`/`watcher`/`formatter`/`instructions` 等 | 无需迁移，报告标注 | ➕ |
| 告警忽略组 | `logLevel`/`server`/顶层 `subagent_depth`/`compaction.tail_turns,prune`/agent `name`/experimental 5 项/provider 白黑名单等 | 报告输出告警 | ➕ |
