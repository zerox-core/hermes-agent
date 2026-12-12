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
