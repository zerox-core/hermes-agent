# Hermes Assistant (`apps/assistant`)

轻量、低占用、通用型个人 AI 助手前端与 Tauri 2 桌面壳，**对现有 `gateway/`、`hermes_cli/`、`apps/desktop/` 与生产 Hub（Android / 飞书 / Web）零破坏**。

## 本地开发
```powershell
cd F:\hermes\hermes-agent\apps\assistant
pnpm install
pnpm dev            # Web 预览 http://127.0.0.1:5175
pnpm typecheck      # TypeScript 严格校验
pnpm test           # Vitest 路由与懒启动单测
pnpm build          # 生产静态构建
```

### Tauri 2 轻壳（Windows WebView2）
```powershell
pnpm add -D @tauri-apps/cli@^2
pnpm tauri:dev
```
