# oh-my-opencode 系统设计文档

> 文档基线：`oh-my-opencode@5.1.4`，fork 快照 `d1317056`（上游 `v5.1.4`），V2-only 端口。
> 覆盖范围：整个 monorepo —— Core 层、MCP 层、Skills、三个 harness adapter、Rust desktop 栈、构建分发与 QA 体系。
> 本文描述**当前代码事实**，并显式标注过渡态；未实现的设计不作为现状陈述。
> 相关文档：[ROADMAP](../ROADMAP.md)（方向）、[README](../README.md)（快速上手）、[parity-matrix](parity-matrix.md)（运行时证据）、[v2-api-mapping](v2-api-mapping.md)（V1→V2 映射）、[omo-json](reference/omo-json.md)（统一配置）。

---

## 1. 系统定位

### 1.1 一句话

oh-my-opencode（OMO）是一个 **面向 agent 的 harness 框架**：把规则、技能、工具、编排、多 agent 团队等能力，以最小推理成本注入到不同 AI 编程宿主（harness）中，让人类只做任务发起，agent 完成长时任务闭环。

### 1.2 设计原则（源自 `ROADMAP.md`）

| 原则 | 含义 |
| --- | --- |
| Agent 优先 | 结构若让 agent 更省力，即使对人类不直观也保留；反之删除。 |
| 表达层级 | Skill（静态知识，零运行成本）→ MCP（进程边界外部工具）→ Tool（一方运行时能力）→ Hook（注入 agent 循环）。层级不是教条，以循环效果为准。 |
| 不做大一统接口 | 不为不稳定接口做过度抽象；未确定部分用 markdown 描述而非接口定义。适配层是薄胶水。 |
| 行为保持 | 分层重构是纯搬运：复制到 Core → 原位置改 re-export → 测试通过 → 删除重复。 |
| 安全默认 | 注入幂等、写入原子、隔离 fail-closed、证据落盘。 |

### 1.3 当前阶段

- **V2 移植已完成**：`packages/omo-opencode/src/v2/` 为唯一 OpenCode 实现；V1 线源码（2,493 文件）已删除，保留在 git 历史。
- **分层重构进行中**：19 个 Core 包已抽出，adapter shim 保留稳定 import 锚点；详见 §12「过渡态」。
- **多 harness 已落地**：OpenCode、Codex、Senpi（Pi）；Claude Code / Amp / Droid 等仅探索。

---

## 2. 总体架构

### 2.1 分层视图

```mermaid
flowchart TB
    subgraph HOST["宿主层（外部）"]
        OC["OpenCode V2<br/>@opencode/plugin 2.0.20"]
        CX["Codex app-server / CLI"]
        SP["Pi / Senpi"]
        WEB["Web 终端 / 分发站"]
    end

    subgraph ADAPTER["Adapters（harness 专用胶水）"]
        AOC["omo-opencode<br/>server + TUI entry"]
        ACX["omo-codex<br/>plugin components + installer"]
        ASP["omo-senpi + senpi-task<br/>Pi extensions"]
        ANA["omo-native（omo-ai CLI）"]
    end

    subgraph CORE["Core（纯 TS，harness 中性）"]
        C1["配置 / 规则 / 技能<br/>omo-config-core · rules-engine<br/>agents-md-core · skills-loader-core"]
        C2["模型 / 委派 / 团队 / 状态<br/>model-core · delegate-core<br/>team-core · boulder-state · memory-core"]
        C3["工具基础设施<br/>utils · hashline-core · tmux-core<br/>claude-code-compat-core · telemetry-core"]
        C4["协议 / LSP<br/>mcp-stdio-core · mcp-client-core · lsp-core<br/>comment-checker-core · prompts-core · isolation-core · openclaw-core"]
    end

    subgraph MCPLAYER["MCP 层（stdio 进程边界）"]
        M1["lsp-tools-mcp"]
        M2["lsp-daemon"]
        M3["git-bash-mcp"]
        M4["ast-grep-mcp"]
    end

    subgraph SKILLS["Skills（静态 SKILL.md）"]
        S1["shared-skills"]
    end

    subgraph DESKTOP["Desktop 栈"]
        D1["Rust crates<br/>core → safety → session → backends → engine"]
        D2["TS senpi-desktop-*<br/>protocol · engine · service · tool · prelude"]
    end

    subgraph PLATFORM["Platform / 分发（叶子）"]
        P1["oh-my-opencode-* 启动器"]
        P2["get-worker（R2/D1 分发）"]
        P3["web（Next.js 营销站）"]
    end

    OC --> AOC
    CX --> ACX
    SP --> ASP
    AOC --> CORE
    ACX --> CORE
    ASP --> CORE
    ANA --> ASP
    ADAPTER --> MCPLAYER
    ADAPTER --> SKILLS
    ADAPTER --> D2
    D2 <-->|"JSON-RPC 2.0 / NDJSON"| D1
    MCPLAYER --> CORE
    PLATFORM -.-> ADAPTER
```

### 2.2 依赖规则与例外

目标依赖 DAG 向下：**Adapters → Core / MCP / Skills**；Platform 与 Web 为叶子，不被导入。

源码中存在的两条已记录例外：

| 边 | 性质 |
| --- | --- |
| `@oh-my-opencode/omo-senpi → @oh-my-opencode/senpi-task` | 有意的同层 adapter-support（`senpi-task` 是被 `omo-senpi` 消费的适配支撑）。 |
| `@oh-my-opencode/omo-opencode → @oh-my-opencode/omo-codex` | 过渡态适配边，用于 Codex 安装器/分发集成。 |

### 2.3 进程与信任边界

| 边界 | 机制 |
| --- | --- |
| Host ↔ Adapter | host 插件 API：`ctx.*` 域（OpenCode）、hook JSON over stdin/stdout（Codex）、`SenpiExtensionAPI`（Pi）。 |
| Adapter ↔ MCP | stdio JSON-RPC 2.0，独立进程；LSP 经常驻 daemon + unix socket / Windows named pipe 复用。 |
| Adapter ↔ Desktop engine | 独立 Rust 二进制，`--stdio` NDJSON 双向通信，协议版本 1、ABI `senpi-desktop/1`。 |
| 文件系统写入 | 原子写（`.tmp` + `rename`）+ 备份 + 符号链接检查。 |
| QA 宿主 | 隔离 `CODEX_HOME` / `SENPI_CODING_AGENT_DIR` / XDG 目录，真实宿主目录 shasum 前后比对。 |

---

## 3. Core 层设计

### 3.1 包清单

下表列出 21 个纯 TS 包：`ROADMAP.md` 记录的 19 个已抽取 Core 包，加上服务于 Senpi 路径的 `memory-core` 与 `isolation-core`（两者同为 harness 中性的纯 TS 实现）。

| 包 | 单一职责 | 关键 API | 主要消费者 |
| --- | --- | --- | --- |
| `utils` | 通用底座：原子写、JSONC、进程树、命令执行、git worktree、ast-grep、prompt-async-gate、迁移 | `atomicWrite` / `writeFileAtomically`、`deepMerge`、`parseJsonc`、`configMerge` | 几乎所有 Core 与三个 adapter |
| `omo-config-core` | `omo.json(c)` schema + 分层加载 + 注释保留写入 | `OmoConfigSchema`、`loadOmoConfig`、`updateOmoConfig`、`resolveOmoConfigView`、`mergeOmoConfigRecords` | omo-opencode / omo-senpi / senpi-task |
| `model-core` | 模型 ID 归一化、能力探测、fallback 链、运行时错误分类（零依赖） | `resolveModel*`、`parseModelString`、`transformModelForProvider`、`capabilities` | delegate-core、skills-loader-core、各 adapter |
| `rules-engine` | 多来源规则发现 / frontmatter 解析 / 去重 / 注入 | `findRuleFiles`、`findAgentsMdUp`、`parseRuleFrontmatter`、`shouldApplyRule`、`createEngine`、`safeRealpathSync` | agents-md-core、omo-opencode |
| `agents-md-core` | AGENTS.md 目录上下文解析与按 session 注入 | `resolveFilePath`、`formatAgentsMdContextBlock`、`getSessionCache` | omo-opencode |
| `skills-loader-core` | 多作用域 skill 发现、合并、匹配、内置 skill | `load*Skills`、`SCOPE_PRIORITY`、`matchSkillByName`、`getSkillByName` | omo-opencode |
| `claude-code-compat-core` | 读取 Claude Code 的 agent / command / mcp / plugin 配置并转换 | plugin / mcp / command / agent loader、`transformer`、`scope-filter` | skills-loader-core、mcp-client-core |
| `comment-checker-core` | 评论检查器二进制解析、缓存、stdin 投递 | `runCommentChecker`、`resolveCommentCheckerBinary` | omo-opencode、omo-senpi |
| `hashline-core` | 行哈希编辑格式：XXHash32、校验、去重叠、统一 diff | `toHashlineContent`、`applyHashlineEdits`、`dedupeEdits`、`generateUnifiedDiff` | omo-opencode |
| `prompts-core` | atlas / prometheus / ultrawork prompt 变体加载与解析 | `resolveVariant`、`loadPrompt`、`atlasPromptVariants` | omo-opencode、omo-senpi |
| `tmux-core` | tmux session / pane / window 创建、健康、清理 | `create*`、`spawn*`、stale-session sweep、cmux detect | team-core、openclaw-core |
| `team-core` | 多 agent 团队：注册表、邮箱、任务表、运行态状态机、worktree + tmux 布局 | `TeamSpec`、`RuntimeState`、`transitionRuntimeState`、`sendMessage`、`pollAndBuildInjection` | omo-opencode、omo-senpi、senpi-task |
| `openclaw-core` | OpenClaw 网关唤醒与 reply-listener 生命周期 | `wakeOpenClaw`、`startReplyListener`、`stopReplyListener` | omo-opencode |
| `boulder-state` | Prometheus plan 的多工作 / 检查清单持久化 | `BoulderState`、`writeBoulderState`、`parsePlanChecklist`、`reconcileStaleWorks` | omo-opencode、omo-senpi |
| `memory-core` | journal、facts 队列、compile、recall、reflection、soul/sync | `TranscriptJournal`、`FactsQueue`、`compileMemoryBlock`、`planRecallQueries` | isolation-core |
| `isolation-core` | FS 隔离后端（reflink / overlay / btrfs / zfs / copy）+ git 增量合并 | `backend`、`ensure`、`runGit`、`merge/*` | senpi-task |
| `telemetry-core` | PostHog 事件 / DAU，env 开关 + 去重 | `createTelemetryClient`、`getDailyActiveCaptureState`、`TelemetryTransport` | omo-opencode、omo-senpi |
| `delegate-core` | 委派任务的模型解析与失败重试指导 | `resolveModelForDelegateTask`、`buildRetryGuidance`、`DelegateFallbackEntry` | omo-opencode、omo-senpi、senpi-task |
| `mcp-stdio-core` | 中立 JSON-RPC-over-stdio 服务端骨架与消息边界 | `runJsonRpcStdioServer`、`readStdioJsonRpcMessages`、parent watchdog | lsp-core、四个 MCP server |
| `mcp-client-core` | 出站 MCP 客户端管理（stdio / HTTP + OAuth） | `SkillMcpManager`、`createStdioClient`、`createHttpClient`、`McpOAuthProvider` | omo-opencode |
| `lsp-core` | LSP 客户端 / 进程 / JSON-RPC / 工作区编辑，桥接为 MCP | `LspManager`、`JsonRpcConnection`、`handleLspMcpRequest`、`runMcpStdioServer` | lsp-daemon、lsp-tools-mcp、omo-senpi |

### 3.2 依赖分层

```
L0（零 Core 依赖）
  model-core, omo-config-core, prompts-core, hashline-core,
  boulder-state, memory-core, mcp-stdio-core
L1
  utils→omo-config-core; delegate-core→model-core;
  rules-engine→utils; comment-checker-core / telemetry-core / tmux-core→utils;
  isolation-core→memory-core; lsp-core→mcp-stdio-core
L2
  agents-md-core→rules-engine;
  claude-code-compat-core→model-core+utils;
  team-core / openclaw-core→tmux-core+utils;
  mcp-client-core→claude-code-compat-core+utils
L3
  skills-loader-core→claude-code-compat-core+model-core+utils
```

当前无环。`omo-opencode` 消费除 `memory-core` / `isolation-core` / `mcp-stdio-core` 外的几乎所有 Core；`omo-senpi` 次之；`senpi-task` 走 team / isolation / delegate。

### 3.3 关键抽象

#### omo-config-core：统一配置

```mermaid
flowchart LR
    A["resolveOmoConfigPaths<br/>cwd 向上 farthest-first（深度≤256）<br/>+ 用户 omo.jsonc"] --> B["逐层 legacy 名规范化<br/>+ diagnostics"]
    B --> C["mergeOmoConfigRecords<br/>深合并 + isUnsafeObjectKey 防原型污染"]
    C --> D["resolveOmoConfigView<br/>harness: opencode / native / codex<br/>+ profile"]
    D --> E["baseView / [opencode] block<br/>/ profile / 已解析模型 / protectedUserView"]
    F["updateOmoConfig"] --> G["jsonc-parser modify + applyEdits<br/>保留注释"]
    G --> H[".bak.&lt;ts&gt; 备份 → .tmp（uuid）<br/>→ lstat 符号链接检查 → renameSync 原子替换"]
```

要点：`OmoConfigSchema` 由 Zod 组装，`OmoDisabledSkillsSchema` 是字符串数组 deny-list（各层 union 合并、从不替换）；`senpi` 在 schema 层归一化为 `native`。写入侧文件系统可注入，便于测试。

#### rules-engine：规则发现与注入

- 多来源按 `SOURCE_PRIORITY` 扫描（用户 / 项目 / 插件），frontmatter 解析 + `shouldApplyRule` 条件匹配。
- 内容哈希 + `realPath` 双重去重；`createRuleScanCache` / `createAgentsMdCache` 缓存。
- 安全边界：`safeRealpathSync` 归一符号链接、`seenRealPaths` 防环、`maxDepth/maxFiles` 与 `excludedDirs` 限额、`DEFAULT_AUTO_DISABLED_SOURCES` 默认禁用部分来源。
- 注入区分 static / dynamic，按 `promptMaxRuleChars` / `ResultChars` 截断；agents-md-core 按 session 缓存，只注入一次。

#### 状态与协作

| 抽象 | 状态模型 |
| --- | --- |
| `team-core` | Zod `RuntimeState` + `ALLOWED_RUNTIME_TRANSITIONS`，`withLock` + `atomicWrite` 写 `state.json`；邮箱含 reservation / lease / consumed-ledger / backpressure；任务表支持 claims 与高水位。 |
| `boulder-state` | `works` map + `stale_since` 降级；markdown 检查清单中 `[~]` 表示阻塞。 |
| `memory-core` | 带锁 + fsync + cursor 的 `TranscriptJournal`；版本化 facts 队列双 watermark；compile 投影渲染；AND 语义 recall planner。 |
| `telemetry-core` | day-claim + `posthog-activity.json` 防 reload 重复计 DAU；env 开关与 property allowlist。 |

#### 进程与协议

- `mcp-stdio-core`：最小中立层，line / framed 两种消息模式、不完整缓冲、parent watchdog。
- `mcp-client-core`：MCP SDK `StdioClientTransport`（干净 env）+ `StreamableHTTPClientTransport`（DCR / PKCE / refresh OAuth）。
- `lsp-core`：自建 Content-Length 帧 `JsonRpcConnection`；`spawnProcess` 强制 stdio 管道并校验 cwd；`LspManager` 限制常驻客户端与重生预算；工作区编辑走 plan → simulate → fingerprint → commit。

---

## 4. OpenCode V2 Adapter

### 4.1 入口与生命周期

根包 `package.json` 的 `exports` 决定 host 解析：`"."` → `dist/index.js`（server），`"./tui"` → `dist/tui-entry.js`（TUI），`"./schema.json"` → `dist/oh-my-opencode.schema.json`。`packages/omo-opencode/package.json` 自身仅向工作区暴露 `./config-migration` 与 `./binary-downloader` 两个源码别名。

```mermaid
flowchart LR
    A["Host.resolve()<br/>Entrypoints { server, tui, rpc }"] --> B["dist/index.js<br/>Plugin.define({ id: 'oh-my-openagent' })"]
    B --> C["setup(ctx)<br/>bootstrap 先行"]
    C --> D1["tools + hooks（主 feature，fail-fast）"]
    C --> D2["agents"]
    C --> D3["orchestration"]
    C --> D4["mcp + skills"]
    C --> D5["config 视图"]
    D1 --> E["agents / orchestration / mcp / skills<br/>各自 try/catch 隔离"]
    D2 --> E
    D3 --> E
    D4 --> E
    D5 --> E
    E --> F["返回 cleanup<br/>cleanups.reverse() 逆序释放"]
```

TUI 侧 `Plugin.define({ id: "oh-my-openagent:tui" })` 独立装配 keymap / ui / data / storage / renderer 五个 slot，与 server 半通过文件镜像与事件协作。

### 4.2 模块与 RPC 命名空间

| 模块（`src/v2/`） | 职责 | 对外接口 / ctx 域 |
| --- | --- | --- |
| `index.ts` | server 主入口，装配与清理 | bootstrap RPC id `"omo"`（方法 `status`）；`ctx.rpc.register` |
| `tui-entry.ts` / `tui.ts` | TUI 入口与 slot 装配 | `registerTui(ctx)`；keymap / ui / data / storage / renderer |
| `tools.ts` | `glob` / `grep` 原生实现 + 4 个 hook | `omo.tools`(list / invoke / hooks)；`ctx.tool.transform/hook/list`、`ctx.session.hook`、`ctx.shell.hook` |
| `agents.ts` | 10 个 OMC agent 定义与注册 | `omo.agents`(list / get / dispatch)；`ctx.agent.transform/list`、`ctx.session.create` |
| `orchestration.ts` | 后台任务 + todo continuation | `omo.orch`(spawn / collect / cancel / list / todoWrite / todoRead / activity)；`ctx.tool.transform`、`subscribeEvents` |
| `mcp.ts` | 内置 MCP 注入（websearch / context7 / grep_app / lsp） | `omo.mcp.list`；`ctx.mcp.transform/list` |
| `skills.ts` | `~/.config/opencode/skills` 回退扫描注入 | `omo.skill.list`；`ctx.skill.transform/list` |
| `config-migration.ts` | V1→V2 字段重命名 dry-run（当前未接入主 `setup`，仅 fixture 使用） | `omo.config`(report / preview) |
| `client.ts` / `client-events.ts` | `@opencode/client` 客户端；`Service` discover / ensure / stop；V1→V2 事件名映射 | `createClient` / `subscribeEvents`；无 ctx 注册 |
| `tui/{btw,native-nudge,sidebar,render,session}.ts` | 侧会话 `/btw`、`/native` 提示、`sidebar.content` slot、`ViewNode`→JSX 桥 | keymap.layer、ui.dialog、ui.slot、storage.memory、data.on |
| `*-fixture-entry.ts` ×4 | 隔离测试夹具插件 | `omo.agent-test` / `omo-orch-test` / `omo-task14-test` / `omo-tui-test` |

### 4.3 四个 hook 与防重复

`tools.ts` 挂载：

| 事件 | 行为 |
| --- | --- |
| `execute.before` | 剥离模型误加的 `mcp_` 前缀 |
| `execute.after` | 记录活动 |
| `session.compaction` | 记录活动 |
| `shell.create.before`（注册名 `ctx.shell.hook("create.before")`） | 剥离 `\0` |

四者均只做 `recordActivity`（100 条环形缓冲）与幂等字符串清洗，**不注入提示词、不触发新事件**，因此不会自激形成死循环。其他幂等手段：`skills.ts` 用 `existing Set` 跳过重复 skill；`agents.ts` 用 `editor.update` upsert；`mcp.ts` 用 `editor.set` 覆盖。

这一点是刻意的设计取舍：`ROADMAP.md` 明确指出 OpenCode 的 `session.prompt` 在持久化接受前返回，多个 hook 观察同一 idle/error 边会重复注入同一消息，导致重复工作、死循环与状态损坏。OMO 因此把注入收敛为幂等改写，而将复杂编排放在自建状态机中。

### 4.4 Agent 与 dispatch

10 个 OMC agent 以 `system` 字段（静态 prompt）+ `mode` + `permissions` 定义，经 `ctx.agent.transform` 注册。派发链路：

```
omo.agents.dispatch → ctx.agent.list 校验 → ctx.session.create({ agent, title }) → 返回 sessionID
```

当前缺口：sisyphus / hephaestus / atlas 三个 primary agent 仅为 reduced identity port，缺少动态 prompt builder（parity gap G-A1）。

### 4.5 后台任务编排

```mermaid
stateDiagram-v2
    [*] --> pending: spawn
    pending --> running: launchBackgroundTask<br/>bg_&lt;uuid8&gt;
    running --> completed: session.execution.succeeded
    running --> error: session.execution.failed
    running --> cancelled: cancel（session.interrupt）
    running --> interrupt: session.execution.interrupted
    completed --> [*]
    error --> [*]
    cancelled --> [*]
    interrupt --> [*]
```

- `spawn`：`session.create` + `session.prompt` 以 `delivery:"steer"` 投递。
- `collect`：`message.list` + `extractAssistantText` 提取结果。
- `cancel`：`session.interrupt`。
- `startEventLoop`：经 `subscribeEvents` 监听 `session.execution.succeeded / failed / interrupted` 驱动终态。
- 注册表：`globalThis.__omoV2BackgroundTaskRegistry`，active / completed 双 Map，completed 上限 100，prompt 脱敏为 `[redacted]`。
- todo：V2 无原生 `session.todo`，改以元数据键 `omc.todos` 经 `session.get/update` 读写 `TodoInfo[]`。
- 已知风险：工具上下文无 session id，`parentSessionId` 传空串，`cancelAll` 按空 parent 过滤可能漏取消。

### 4.6 配置链

`plugin-config/omo-config-chain.ts::loadOmoOpenCodeConfigChain(directory, env)` 被 `config/validate.ts` 消费：调用 `loadOmoConfig` 分层加载 → `mergeOmoConfigRecords` → `resolveOmoConfigView({ harness: "opencode", profile })`，产出 baseView、`[opencode]` block、profile、已解析模型 views 与 `protectedUserView`。OpenCode edition 仍读自己的 `oh-my-openagent.json` 链，与 Senpi 使用的 `omo.json` 当前零交互；迁移到统一 `omo.json` 是下一阶段工作。

---

## 5. Codex Adapter

### 5.1 组件模型

`packages/omo-codex/src/index.ts` 只导出 `./telemetry` 与 `./install`；运行时分发实体是 `plugin/` 下的 Codex 插件命名空间 `omo`（marketplace `sisyphuslabs`，品牌色 `#7C3AED`）。

每个组件是独立 workspace，带 `hooks/hooks.json` + `dist/cli.js`，通过 CLI 子命令 `hook <event>` 响应宿主。宿主生命周期事件：`SessionStart / UserPromptSubmit / PreToolUse / PostToolUse / PostCompact / Stop / SubagentStop`。

| 组件 | hook 事件（`hooks/hooks.json` 实测） |
| --- | --- |
| `bootstrap` | SessionStart；配置供应器，不在 workspaces，单独构建 |
| `rules` | SessionStart / UserPromptSubmit / PostToolUse / PostCompact |
| `telemetry` | SessionStart |
| `ultrawork` | UserPromptSubmit |
| `ulw-loop` | UserPromptSubmit / PostToolUse / PreToolUse / Stop |
| `git-bash` | PreToolUse / PostCompact |
| `lsp` | PostToolUse / PostCompact |
| `comment-checker` / `teammode` | PostToolUse |
| `ulw-execute-continuation` | Stop |
| `lazycodex-executor-verify` | SubagentStop |
| `lcx` | 纯 skills 载体，无代码 |

### 5.2 安装与分发

```
build:codex-install → script/build-codex-install.ts
  → scripts/install-dist/install-local.mjs（带 omo-codex-install 源码摘要标记）

build:codex-plugin → plugin/package.json build 链
  → sync-version → hook-status → bundled MCP runtimes
  → materialize-shared-upstreams → sync-skills → build-components
```

`src/install/install-codex.ts` 把插件缓存到 `~/.codex/plugins/cache/sisyphuslabs/omo/<ver>/`；`codex-config-toml.ts` 以事务式 `updateCodexConfig()` 原子改写 `config.toml`（plugins / plugin_hooks / multi_agent、marketplace、插件、hook 信任、agent TOML、reasoning）。`marketplace.json` 与 `plugin/.codex-plugin/plugin.json` 是分发清单。

### 5.3 与 Core 的关系

复用：`omo-config-core`（`harness:"codex"`）、`rules-engine`、`comment-checker-core`、`lsp-core`、`telemetry-core`、`team-core`、`delegate-core`、`omo-opencode` 的 config-migration、`shared-skills`。

**没有共享 hook 抽象**：Codex 侧是 per-component `codex-hook.ts` + CLI + `hooks.json` + `config.toml` 变更。这正是「不做大一统接口」原则的体现。

---

## 6. Senpi Adapter 与 senpi-task

### 6.1 组件模型

`packages/omo-senpi/src/index.ts` 只导出 `./install`；运行时入口是 `plugin/package.json` 的 `pi.extensions = ["./extensions/omo.js"]`，源码入口 `src/extension/index.ts` → `composeOmoSenpiExtension(components)`。

组件接口 `OmoSenpiComponent { name; register(pi, ctx) }`（`src/extension/types.ts`），由 `component-list.ts` 按固定顺序注册。`compose.ts` 先校验必需的 host 能力，再防御式注册；缺任一能力则整体禁用。统一注册 200ms `IdleInjectionCoordinator` 合批注入与 deferred-startup 调度，shutdown 时 retire。

25 个组件：`config-startup, model-profile, bundled-skills, skill-commands, native-badge, onboarding, init-deep-advisor, telemetry, ultrawork, skill-pointers, ulw-execute-continuation, ulw-loop, todo-fanout-reminder, git-master, fallback-architect, ast-grep, builtin-mcps, lsp, x-search, computer-use, comment-checker, task, thread, memory, config-watch`。Senpi 端**故意不设** `rules` 组件，因为宿主自带规则。

### 6.2 senpi-task

`task` 组件经 `config-resolution/index.ts::loadSenpiOmoConfig()` 读取统一配置（`loadOmoConfig({harness:"senpi"}) + resolveModelReferences`），注册 4 个 task 工具 + 6 个 lead 团队工具。底层状态机：7 状态（pending / running / completed / error / cancelled / interrupted / lost）+ JSONL store + `in-process` / `rpc` / `host-session` 三种 runner + 团队邮箱 + DAG。隔离后端来自 `isolation-core`，模型与重试来自 `delegate-core`。

### 6.3 构建链

```
build:senpi-plugin → build:lsp-daemon + build:ast-grep-mcp + build:senpi-plugin:stage
  → materialize-frontend
  → stage-lsp-daemon / stage-ast-grep-mcp / stage-x-search
  → build-extension.mjs
      → omo.js / task / member / supervisor / advisor / computer-use（6 个 bundle）
  → build-daemon-launch-spec（engine 唯一 argv 源）
  → sync-skills → embed-directive --check → build-install
```

所有产物 gitignored，仅源码入库。

---

## 7. MCP 与 Skills 层

| 包 | 职责 | 进程边界 / 协议 | 消费方 |
| --- | --- | --- | --- |
| `lsp-tools-mcp` | LSP 工具 MCP：`lsp.status / diagnostics / goto_definition / find_references / symbols / prepare_rename / rename / install_decision` | 独立 stdio 进程，经 daemon 代理 | OpenCode 内置 Tier-1 MCP、Codex LSP、Senpi |
| `lsp-daemon` | 每用户共享 LSP daemon（unix socket / named pipe）+ stdio MCP 代理 + tool client | 常驻 daemon；`OMO_LSP_DAEMON_DIR` 或 `OMO_LSP_DAEMON_CLI/VERSION` | 三套适配层共用 |
| `git-bash-mcp` | Git Bash 命令执行 MCP | stdio，`runMcpStdioServer` | Codex、OpenCode |
| `ast-grep-mcp` | AST 搜索 / 改写 MCP | stdio | Senpi、Codex |
| `shared-skills` | 跨 harness 的 SKILL.md 静态资产 + `skill-source-filter` | 无进程（Markdown / ESM） | OMO 与 Codex 共用，构建复制到 `dist/skills` |

---

## 8. Desktop / Computer-use 栈

### 8.1 分层

```mermaid
flowchart LR
    A["TS senpi-desktop-protocol<br/>engine-schema.generated.ts<br/>PROTOCOL_VERSION=1 · ABI=senpi-desktop/1<br/>35 methods · 3 notifications"] --> B["TS senpi-desktop-engine<br/>定位二进制 · ABI 握手<br/>checksum 下载 · Gatekeeper 隔离检查"]
    B --> C["TS senpi-desktop-service<br/>spawn --stdio · NDJSON 双向通信"]
    C --> D["TS senpi-desktop-tool<br/>computer 工具定义 · permission parser · /computer"]
    C --> E["Rust engine 二进制<br/>JSON-RPC 2.0 over NDJSON"]
    E --> F["senpi-desktop-core<br/>类型 / 帧 / 键 / AX 注册表 / backend traits<br/>+ 冻结 JSON-RPC 契约"]
    F --> G["senpi-desktop-safety"]
    G --> H["senpi-desktop-session<br/>单线程 · mutate() 唯一变更点<br/>截图预算 · 审计"]
    H --> I["backends<br/>fake / macos / x11 / atspi / wayland / win32"]
```

`engine-schema.generated.ts` 由 `scripts/generate-engine-schema.ts` 从 `crates/senpi-desktop-core/schema/engine.schema.json` 生成，保证 Rust↔TS 契约一致。`crates/desktop/` 不在 workspace members，仅存放文档。

### 8.2 平台选择与端点

- 编译期：`[target.'cfg(target_os="…")'.dependencies]` 裁剪 backend。
- 运行期：`SENPI_DESKTOP_BACKEND`（如 `fake:<scenario>`）+ `BackendFactory`；`stop_path.rs` 按 OS 选 CGEventTap / GlobalShortcuts / Xi2 / win32 监听器。
- 端点：Unix `$XDG_RUNTIME_DIR/senpi-desktop/<uid>.sock`（0700）；Windows `\\.\pipe\senpi-desktop-<user>`。

### 8.3 Safety gate

固定顺序 fail-closed：

1. 挂起检查
2. 有效且心跳新鲜的 stop path（含 `allow_host_relay_only`）
3. 锁屏
4. 输入权限
5. 坐标帧新鲜度

错误码：`Suspended` / `StopPathUnavailable`（`NoGlobalListener` / `HeartbeatStale` / `HostRelayNotAllowed` / `SkylightCanaryFailed`）/ `ScreenLocked` / `PermissionDenied` / `InvalidCoordinateFrame`。锁屏状态 `Unknown` 按未锁处理但上报；心跳用注入时钟保证可测。TS 侧：`read_only` run 且纯只读 chain 判为 `read`，其余（含畸形）判为 `exec`，`"always"` 权限仅覆盖当前 tier。

---

## 9. 构建、分发与平台

`script/build.ts` 先 `materializeOnce()`（`OMO_SKIP_MATERIALIZE=1` 可跳过），再按 `script/build-nodes.ts` 的 14 个 BUILD_NODES 拓扑并行调度（`availableParallelism` 并发、POSIX detached、Windows `taskkill /T`、首错 abort）：

- 4 个 MCP 独立构建 → codex-plugin（依赖 git-bash-mcp / lsp-tools-mcp / lsp-daemon）→ senpi-plugin（依赖 ast-grep-mcp / lsp-daemon / codex-plugin）
- index → shared-skills-assets、node-require-shim；declarations / codex-install / schema / omo-schema 无依赖
- declarations / codex-install / schema / omo-schema

`BUILD_PROFILES["omo-native"] = ["lsp-daemon", "ast-grep-mcp"]`，这两个 dist 被内嵌进二进制。Rust pinned deps 由 `script/check-cargo-pinned-deps.mjs` 守护；`bun run test:desktop` 跑该检查 + 5 个 TS 包测试。

其他分发实体：

| 包 | 角色 |
| --- | --- |
| `omo-native` | `omo-ai` CLI（bin `omo`），固定 `@code-yeongyu/senpi` 并注入 `SENPI_BRAND`，状态统一在 `~/.omo/agent`。当前有 7 个已知 `tsgo` 错误（senpi engine，port 范围外）。 |
| `get-worker` | Cloudflare Worker：R2 releases + D1 + Analytics Engine，负责 channel 解析、二进制/校验和分发与下载统计。 |
| `web` | Next.js 16 营销站，独立叶子。 |

---

## 10. 一致性与安全设计

| 关注点 | 机制 |
| --- | --- |
| 重复注入 | 幂等字符串清洗、`existing Set` 去重、`editor.update` upsert / `editor.set` 覆盖、200ms 合批注入。 |
| 写入损坏 | `.tmp` + `renameSync` 原子替换；`.bak.<timestamp>` 备份；`lstatSync` 拒绝符号链接；`isUnsafeObjectKey` 防原型污染。 |
| 循环与爆炸 | 内容哈希 + realPath 双重去重防规则环；`maxDepth/maxFiles` 限额；`promptMaxRuleChars` 截断；后台任务 completed 上限 100。 |
| 凭据与隐私 | 后台任务 prompt 脱敏为 `[redacted]`；telemetry property allowlist + env 开关 + DAU day-claim；QA 日志中 secret-bearing 内容必须脱敏后再写证据。 |
| 宿主污染 | Codex QA 用隔离 `CODEX_HOME` 且比对本机 `~/.codex/config.toml` shasum；Senpi QA driver 自建并忽略调用方 `SENPI_CODING_AGENT_DIR`；OpenCode QA 用隔离 XDG 目录并比对 `session` 表行数。 |
| Desktop 输入安全 | 见 §8.3 fail-closed gate。 |

---

## 11. 验证与 QA 体系

### 11.1 静态门禁

```bash
bun run gate:v1-imports   # packages/ 内零 @opencode-ai/* 导入
bun run gate:deps         # @opencode/* 精确锁定 2.0.20，无 @opencode-ai/*
bun run gate:any          # port surface 无 : any
bun run typecheck         # tsgo --noEmit（root + script + 所有 packages）
bun test --timeout 20000  # 全量测试（已知例外见 README）
```

### 11.2 强制真实宿主 QA

项目规则：**任何触及 OpenCode / Codex / Senpi 的改动都必须跑对应 QA skill 并把证据写盘，否则不得提交或推送**。「类型检查通过」与「`bun test` 全绿」都不算 QA。

| 宿主 | Skill | 核心手段 |
| --- | --- | --- |
| OpenCode | `opencode-qa` | CLI `opencode run --format json`、server + SSE hook probe、tmux TUI smoke、DB session 计数前后比对 |
| Codex | `codex-qa` | 真实 `codex app-server` 断言 `hook/started` / `hook/completed`；`hook-unit-probe.sh`；`install-verify.sh`；tmux TUI smoke；各脚本带 `--self-test` |
| Senpi | `senpi-qa` | 真实 `senpi` 二进制 drivers，记录 `realSenpiUntouched` 与隔离 agent-dir；缺 binary 报 `SKIP` 不等于通过 |

单元门：`bun run test:codex`、`tsgo --noEmit -p packages/omo-senpi/tsconfig.json` + `bun run test:senpi`。

### 11.3 证据约定

- 本地目录：`.omo/evidence/<YYYYMMDD>-<short-slug>/`；Senpi 真实 QA 例外：`.omo/evidence/omo-senpi-adapter/<slug>/`，路径**只能**由 `.agents/skills/senpi-qa/scripts/resolve-evidence-dir.mjs` 解析。
- 每份证据必须写清：WHAT WAS TESTED / WHAT WAS OBSERVED / WHY IT IS ENOUGH / WHAT WAS OMITTED，并附 `sha256sum`。
- `.omo/evidence/` 已 gitignore；证据文件进 commit 会导致 PR 被拒（`script/tracked-evidence-paths-audit.test.ts`）。PR 正文只放脱敏摘录与校验和。

---

## 12. 当前状态与过渡态

| 项 | 状态 |
| --- | --- |
| V2 server / tools / hooks / client / agents / orchestration / MCP / skills / config | 已移植并运行时验证（19 PASS + 5 PASS*，见 parity-matrix） |
| TUI 绑定层 | 已移植；真实终端渲染属 cutover 后观察项 |
| Core 抽取 | 19 包已抽出；`packages/omo-opencode/src/` 保留 adapter shim 作为稳定 import 锚点 |
| `omo.json` 统一配置 | 已在 Senpi `task` 组件生产使用；OpenCode 仍用 `oh-my-openagent.json` 链，两者零交互 |
| `omo-opencode → omo-codex` 边 | 过渡态，安装/分发集成尚未解耦 |
| `config-migration.ts` | 已实现但未接入主 `setup`，生产不生效 |
| Desktop 栈 | PR-0：契约冻结、脚手架与原生构建管线就位；backend 与 host 面后续补齐 |
| Pi Engine DI 抽象 | 延期，待 adapter 迁移完成 |
| 已知缺口 | 3 个 primary agent 缺动态 prompt builder；orchestration `parentSessionId` 传空串；`omo-native` 7 个 tsgo 错误；Windows `bun-spawn-shim.test.ts` hang；非 port 包 475 处 `: any` |

---

## 13. 附录

### 13.1 目录地图

```
G:/AiSpace/omo-v2/
├── packages/
│   ├── omo-opencode/src/v2/     # OpenCode V2 adapter（server + TUI + fixture）
│   ├── omo-codex/               # Codex plugin components + installer
│   ├── omo-senpi/ + senpi-task/ # Pi/Senpi extension + task 状态机
│   ├── omo-native/              # omo-ai CLI 分发
│   ├── <name>-core/ × 19        # harness 中性纯 TS 逻辑
│   ├── lsp-* / git-bash-mcp / ast-grep-mcp / shared-skills
│   ├── senpi-desktop-* × 5      # Desktop TS 侧
│   ├── get-worker / web         # 分发 Worker 与营销站
│   └── oh-my-opencode-*         # 平台启动器包
├── crates/                      # Rust desktop workspace（10 members）
├── script/ + scripts/           # 构建、schema、QA 与门禁脚本
├── .agents/skills/              # opencode-qa / codex-qa / senpi-qa
├── docs/                        # 本文档所在
└── .omo/evidence/               # 本地 QA 证据（gitignored）
```

### 13.2 术语

| 术语 | 含义 |
| --- | --- |
| harness | AI 编程宿主（OpenCode / Codex / Pi·Senpi），提供 agent 循环与插件 API。 |
| Core | 不依赖任何 harness 的纯 TS 逻辑层。 |
| Adapter | 把 Core 能力包装成特定宿主 API 的薄胶水。 |
| Skill | 静态 `SKILL.md`，由 agent 按需读取，无运行成本。 |
| Hook | 注入宿主 agent 生命周期的机制；OMO 侧强调幂等与不回灌。 |
| ULW | ultrawork，长时任务工作流的统称。 |
| BTW | 临时侧会话，不污染主 session。 |
| Gate | 顺序 fail-closed 的安全判定链。 |

### 13.3 延伸阅读

- 架构方向与非目标：[`ROADMAP.md`](../ROADMAP.md)
- 分层重构细节：[`docs/reference/shared-core-multi-pr.md`](reference/shared-core-multi-pr.md)、[`docs/reference/re-export-shim-inventory.md`](reference/re-export-shim-inventory.md)
- V2 API 与运行时证据：[`docs/v2-api-mapping.md`](v2-api-mapping.md)、[`docs/parity-matrix.md`](parity-matrix.md)、[`docs/v2-isolation.md`](v2-isolation.md)
- 配置：[`docs/reference/configuration.md`](reference/configuration.md)、[`docs/reference/omo-json.md`](reference/omo-json.md)
- 编排与团队：[`docs/guide/orchestration.md`](guide/orchestration.md)、[`docs/guide/team-mode.md`](guide/team-mode.md)、[`docs/guide/senpi-task.md`](guide/senpi-task.md)
- Desktop：[`docs/reference/computer.md`](reference/computer.md)、[`docs/guide/computer-use.md`](guide/computer-use.md)
- 发布与证据：[`docs/reference/release-process.md`](reference/release-process.md)、[`docs/reference/github-attachment-upload.md`](reference/github-attachment-upload.md)
