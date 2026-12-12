# 私人记忆面板测试版

基于 Hermes 定制分支 dev-zerox 的 5f84e59f6d。对应 ZeroXCore 测试分支 codex/fullstack-memory-privacy 的 a97f7d2a。改动范围为 apps/assistant，不改原生学习、系统提示词、云端插件、Android 或另一个 Electron 客户端。

## 行为

- 本机记忆只读当前 Hermes 档案的 USER.md 和 MEMORY.md。面板打开才读取，正文默认折叠。档案内的会话仍遵循 Hermes 自己的记忆规则。项目笔记不承担会话或 Bot 隔离。
- 项目笔记按本机目录匹配唯一的已注册项目，写入 memories/projects/<项目 ID>.md。可以先摘录当前对话最后一条已完成的助手回复，修改后再按保存。未导入或覆盖旧的按组名生成的文件，不自动收集其他 Agent 活动。
- 跨端收藏仅打开时加载，保存与归档均要求服务端确认。失败时可在当前页面重试，切换页面或档案会丢弃临时草稿。启动时不读收藏，不上传摘要，不重放旧队列，也不因本地过期而归档 Hub 记录。
- 预览版使用独立应用标识 core.zerox.hermes.assistant.dev 和构建时指定的空目录。仅支持 http://127.0.0.1:18800 的测试 Hub，地址变更不继承旧令牌。Hub 需要独立数据库、测试身份、HUB_ISOLATED_DEV=1。不要使用线上令牌。未启动测试 Hub 时只使用本机页。
- 本版本只验收单人桌面端。业务 Bot 和群聊需要独立 Hermes 档案、历史、权限及 Hub 身份，不得直接复用私人档案。没有为现有 Bot 自动调整权限或分配档案。

## 构建和验证

在 apps/assistant 使用 pwsh -NoProfile -File ./Build-PrivatePreview.ps1 -PythonExe <已安装的Hermes虚拟环境解释器> -PreviewHome <独立空目录>。产物依赖本机源码和虚拟环境，不能作为便携安装包分发。独立网关连接测试需在相同构建环境运行 cargo test --locked --lib --features private-preview preview_gateway_ticket -- --ignored，该测试会启动对应网关。

本轮验证包括前端构建、15 项前端测试、2 项本地存储测试、隔离 Gateway 健康检查与临时票据、Windows 测试窗口启动。Edge 界面验收使用模拟原生桥和独立 SQLite 的 Hub 测试路由，验证收藏回读和归档。未对真实模型、已绑定 Bot 或线上 Hub 发起业务请求。

## 并行开发注意事项

与当前并行改动三方检查时存在五处文件冲突，未自动合入。合并时优先保留 MemoryPanel 的按需加载、项目 ID 作用域和人工确认。

- src-tauri/src/local_workspace.rs 需要核对另一路 USER.md 写入的授权和存储格式。
- src/App.tsx、src/components/Modals.tsx 和 src/store/useAssistantStore.ts 需要保留另一条线的项目设置与本机桥接入口，同时去掉自动同步、旧队列重试和项目摘要外发。避免重复注册写入入口。
- src/components/ChatView.tsx 中的项目共享行为必须和实际会话上下文逻辑一致。独立窗口不能自动拼入其他窗口的对话。合并后重跑测试。

## Bot 档案

“我的记忆”中的“Bot 档案”展示 gateway_state.json 上次报告的渠道，按所属档案分组。未报告不代表未配置。档案名称来自本机目录，渠道只传递已知标签和上次连接状态，界面不读取聊天内容。

- 同一 Hermes 档案内的多个渠道共用原生记忆。普通 profiles 子目录能区分原生记忆，仍可能回退读取根档案的 auth.json。
- 新建操作在当前数据目录旁的同名 -bot-homes 目录下创建带标记的空目录。它不创建账号，不复制配置，不开通渠道，不修改运行中的 Bot。
- “核验”在独立解释器中检查候选 HERMES_HOME 与 Hermes 默认根目录的解析结果、主档案登录回退路径和常用存储路径的链接。仅检查受控环境内的目录与登录来源，不保证已运行的其他进程使用相同环境。文件权限、系统账号、工具、共享检索插件和 Hub 身份仍需单独隔离。
- 交付预览包通过 WebView2 原生界面创建并核验两套试用目录。未迁移在用的飞书 Bot，也未连接外部渠道。

## 工作动态

助手侧栏的“工作动态”只检查本次勾选且已在当前档案登记的本机项目。面板关闭即丢弃本次选择和摘要。取消会丢弃当前结果并停止后续项目，正在执行的单个项目读取可能仍在收尾。添加项目会保存到该档案的现有项目列表。无 Hub 消息、模型请求或记忆写入。

- 近 24 小时和近 7 天统计当前 HEAD 可达的近期提交，上限显示为 100+。暂存、冲突和估计未暂存反映当前状态。估计值基于大小和时间戳，不读源码、不执行过滤器，不统计未跟踪文件。独立本机 Git 仓库以外的 Git 数据可能不可用，包括链接工作树、网络目录、对象池和外部 Git 目录。
- 可选的 Codex 活动只读 CODEX_HOME 下的 state_5.sqlite，按工作目录精确匹配未归档会话，返回更新时间和数量。没有读取标题、对话、日志或任务执行结果。该索引版本不匹配时标为不可用，Git 摘要独立显示。会话更新数量不能用于判断 Agent 是否在运行、已完成或已发布。
- 桌面辅助脚本内嵌进应用，Git 部分取自 ZeroXCore a97f7d2a 的 tools/hermes_workspace_digest.py。调整了索引冲突计数、时间范围、输入输出字段，移除了未跟踪文件遍历。验证入口为 pnpm test 和 py -3 -B src-tauri/tests/test_workspace_digest.py。
