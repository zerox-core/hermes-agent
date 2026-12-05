# Hermes 桌面端前端落地 — 交接给 agy

> 交接时间：2026-12-05 21:00
> 交接方：lead
> 接收方：agy
> 目标：把 2026-12-03 定稿的 mock 原型真正落地成生产界面。**当前实现视觉效果严重跑偏，需要重构挂载方式。**

---

## 0. 一句话现状

代码能跑、能编译、能连后端，但**界面不是原型的样子**——顶栏重复渲染、上游布局与 HermesLayoutShell 双层叠加，导致视觉错乱。这不是调样式能解决的，是**挂载架构的问题**。

---

## 1. 仓库与分支状态

```bash
cd F:\hermes\hermes-agent
git rev-parse --abbrev-ref HEAD    # dev-zerox
git log --oneline -3
# 83427af2c6  fix(desktop): close the never[]/encryptString/SSE-loop class
# 8a5bc05747  merge: absorb upstream main (ca3b15dea2) into dev-zerox
# ca3b15dea2  Merge pull request #6 from zerox-core/codex/hermes-assistant-ui
```

**关键状态**：`83427af2c6` **尚未推送到远端**（远端领先关系：本地领先 1 个提交）。接手后第一件事建议先 push。

### 远端配置已被改动（重要）

**原状**：`origin`（zerox-core，你的）+ `upstream`（NousResearch，官方）
**现在**：**只有 `origin`**，`upstream` 已移除

原因：户主明确要求「仓库以后不要默认指向上游官方仓库，需要时再选择性更新」。同时修掉了一个老问题——`origin` 的 fetch refspec 曾被配置成追官方 tag `refs/tags/v0.23.1`，导致每次 `git fetch` 都报 `fatal: couldn't find remote ref`。

**如需要官方代码时**：
```bash
git remote add upstream https://github.com/NousResearch/hermes-agent.git
git fetch upstream main
# 然后按需 cherry-pick 单个提交，不要整体 merge
```

**不要擅自把 upstream 加回来。**

### 工作区（未提交，属于户主）

```
M  apps/desktop/DESIGN.md
M  apps/desktop/src/app/chat/index.tsx
M  apps/desktop/src/app/hermes-layout/usage-source.ts   ← lead 改的（修类型）
M  apps/desktop/src/components/chat/intro.tsx
M  apps/desktop/src/styles.css
M  apps/desktop/src/themes/presets.ts
?? apps/desktop/public/ds-assets/horizons-grove.webp
?? apps/desktop/public/ds-assets/horizons-space.webp
?? apps/desktop/src/themes/horizons.ts
```

- 除 `usage-source.ts` 外都是**户主自己的主题/视觉改动**，不要覆盖、不要回滚
- `usage-source.ts` 是 lead 修的类型 bug（`HubTokenUsageSource.getDay/getRecentDays` 缺参数，不满足 `TokenUsageSource` 接口）
- 另外有备份：`F:\hermes\.backup-uncommitted-20261205-190509.patch`

---

## 2. 原型在哪（先看这个再动手）

```
分支：codex/hermes-desktop-frontend-prototype
HEAD：c5ef2f8a27233cb73d4ae4d6be4bee084b5e001a
文件：apps/desktop/docs/frontend-design-prototype/index.html  （91KB 单文件）
      apps/desktop/docs/frontend-design-prototype/README.md
```

**该文件不在 main 上，只在那个分支。** 拉取方式：
```bash
git fetch origin codex/hermes-desktop-frontend-prototype
git show c5ef2f8a:apps/desktop/docs/frontend-design-prototype/index.html > /tmp/proto.html
# 直接用浏览器打开 /tmp/proto.html 看设计稿
```

### 原型 README 原文（设计约束）

> - 风格：暖象牙加陶土橙、无背景图、苹果式圆角组件。
> - 布局：顶栏双端切换、左侧项目分组会话、中间聊天、右侧助手侧栏/工作台切换、Token 热力图只在新空白会话出现。
> - 像素马已移除，等 Johnson 自己设计。

### 原型关键 DOM 结构

```html
<div class="app" id="app" data-endpoint="cloud" data-theme="space">
  <header class="titlebar">        <!-- 顶栏：双端切换 + 模型chip + 任务中心 + 主题点 -->
  <aside class="sidebar">          <!-- 左侧 258px -->
    <nav class="projects">         <!-- 按项目分组的会话 -->
  <main class="chat">              <!-- 中间弹性 -->
    <section class="usage">        <!-- Token 热力图（仅新空白会话） -->
  <aside class="inspector">        <!-- 右侧 296px，助手/工作台 -->
  <nav class="dock">               <!-- 底部快捷入口 -->
```

### 原型关键 CSS（记住这三个数）

```css
.workbench { display:grid; grid-template-columns:258px 1fr 296px; min-height:600px }
.app.no-inspector .workbench { grid-template-columns:258px 1fr 0 }
```

原型有两套主题：`data-theme="space"`（深色）和 `data-theme="forest"`（浅色）。CSS 变量前缀 `--c-*`：

```css
/* 浅色 */
--c-bg:#faf9f5; --c-surface:#ffffff; --c-ink:#1f1e1d; --c-ink2:#73716a;
--c-line:#e8e5db; --c-clay:#c75f3d; --c-clay-soft:#f4e4da;
--c-track:#edeade; --c-bubble:#f0eee6;
/* 深色 */
--c-bg:#262624; --c-surface:#2f2f2d; --c-ink:#f2f0e9; --c-ink2:#a8a49b;
--c-line:rgba(242,240,233,.1); --c-clay:#e08a67; --c-clay-soft:#463128;
--c-track:#3b3b39; --c-bubble:#353533;
```

---

## 3. 现有实现（已存在，但接法错了）

### 模块清单 `apps/desktop/src/app/hermes-layout/`

| 文件 | 行数 | 作用 |
|---|---|---|
| `HermesLayoutShell.tsx` | 94 | 外壳（topbar + workbench 两个区块） |
| `TopBar.tsx` | 240 | 顶栏（EndpointSwitch / ConnectionStatus / ModelSelector） |
| `SessionSidebar.tsx` | 159 | 左侧项目分组会话 + `＋ 新会话` 按钮 |
| `RightPanel.tsx` | 162 | 右侧助手/工作台 |
| `TaskCenter.tsx` | 123 | 任务中心 |
| `TokenHeatmap.tsx` | 93 | Token 热力图 |
| `TokenUsagePanel.tsx` | 114 | Token 用量面板 |
| `ChatSurface.tsx` | 95 | 聊天区 |
| `theme.css` | 710 | 全部样式，`--hl-*` 变量 |
| `layout-store.ts` | 222 | nanostores 状态 |
| `session-state.ts` | 174 | 会话状态映射 |
| `usage-source.ts` | 278 | Token 用量数据源 |
| `register.ts` | 88 | **问题所在**：把顶栏件注册进上游 titleBar 槽位 |
| `workspace-mount.tsx` | 240 | **问题所在**：包在上游 ChatView 外面 |

### theme.css 的变量（和原型对得上，这点是对的）

```css
--hl-bg: #faf9f5;  --hl-surface: #ffffff;  --hl-side: #f5f2ea;
--hl-ink: #1f1e1d; --hl-ink-2: #73716a;    --hl-line: #e8e5db;
--hl-clay: #c75f3d; --hl-clay-soft: #f4e4da;
--hl-radius: 22px; --hl-radius-sm: 14px;
```
**这些就是原型的 `--c-*` 值，已经是对的。**

---

## 4. 问题诊断（核心，接手必读）

### 问题 1：顶栏渲染了两份

**现象**：界面顶部有两排「本地 / 云端 / 本地待命」。

**成因**：同一个组件被画了两次——
- `register.ts` 把 `EndpointSwitch` / `ConnectionStatus` 注册进上游的 `titleBar.center` / `titleBar.right` 槽位（见 register.ts 第 54/60/66 行）
- `HermesLayoutShell` 自己的 `TopBar` 里**又画了一遍**

### 问题 2：上游布局与 HermesLayoutShell 双层叠加（根因）

**关键代码** `apps/desktop/src/app/contrib/surfaces.tsx`：

```tsx
// Hermes §1 收尾：把上游聊天包进 HermesLayoutShell（壳只做布局，
// 不接管 transcript/路由；上游侧栏与右栏仍在，见 workspace-mount.tsx）。
const chatView = (
  <HermesLayoutWorkspace>
    <ChatView gateway={gateway} />
  </HermesLayoutWorkspace>
)
```

**注释自己写明了：「上游侧栏与右栏仍在」**——也就是说：

```
上游原本:  [上游侧栏] [ 上游ChatView ] [上游右栏]
现在变成:  [ HermesLayoutShell [ 上游侧栏 [ChatView] 上游右栏 ] ]
```

两层布局互相挤压，网格 `258px 1fr 296px` 撑不开，所以中间「＋ 新会话」被拉宽、整体比例错乱。

### 问题 3（次要）：视觉细节

- `NEW SESSION` 用英文大写 + 下划线，原型没有
- 左侧顶部「会话/机器人」标签不符原型（原型左栏直接是项目分组）
- 橙色调几乎看不见，大面积灰白

---

## 5. 两条修法（需户主拍板，不要自行决定）

### 方案 A：让 HermesLayoutShell 真正接管（符合原型，推荐）

不再"包一层"，而是**替换**上游的三个区域：
- 上游 sidebar → `SessionSidebar`
- 上游 titlebar → `TopBar`（并移除 register.ts 里的重复注册）
- 上游 right-panel → `RightPanel`

**改法方向**：用上游的 contrib registry 声明式替换整块区域，而不是嵌套包裹。需要先读 `apps/desktop/src/app/contrib/` 的槽位机制。

**工作量**：中等偏大，但这是设计稿本意。

### 方案 B：快速止血（不推荐作为终态）

先删 `register.ts` 里 titleBar 的重复注册，消灭双顶栏。改动小，但上游侧栏/右栏仍在，**还是不像原型**。

> ⚠️ **户主尚未拍板选 A 还是 B。接手后必须先问。**

---

## 6. 环境（已配好，别再重装）

为跑起来已经踩了一串坑并修好，**这些都已就绪，不要重复操作**：

| 项 | 状态 |
|---|---|
| Node.js | **26.12.1**（`C:\Program Files\nodejs`，原 24.14.1 已升级） |
| pnpm | **12.15.0**（仓库 `pm/lock.json` 钉死的精确版本，不能用别的） |
| 依赖 | `pnpm install --frozen-lockfile` 已完成，electron **44.10.2** |
| electron 二进制 | 已手动跑 `node node_modules/electron/install.js` 下载 |

### ⚠️ 陷阱：`ELECTRON_RUN_AS_NODE` 环境变量

**踩过的坑**：设过 `$env:ELECTRON_RUN_AS_NODE="1"` 测试后再启动，会导致 Electron 以纯 Node 模式运行，报一堆假错误：
```
SyntaxError: The requested module 'electron' does not provide an export named 'BrowserWindow'
```
**这不是代码 bug**。启动 Electron 前务必确认：
```powershell
Remove-Item Env:\ELECTRON_RUN_AS_NODE -ErrorAction SilentlyContinue
```

### ⚠️ 陷阱：引擎版本检查

`package.json` 要求 `node >=26` + `pnpm ^12`，而 `pm/lock.json` 又钉死 `pnpm 12.15.0`。版本不对会直接被 `preinstall` 拒绝。

---

## 7. 如何跑起来（已验证可用）

### 启动开发模式

```powershell
cd F:\hermes\hermes-agent\apps\desktop

# 1) 起 Vite（后台）
pnpm exec vite --host 127.0.0.1 --port 5174

# 2) 等就绪（约 60-90 秒首次预打包）
#    验证：Invoke-WebRequest http://127.0.0.1:5174/ 返回 200

# 3) 编译 electron 主进程
pnpm exec tsc --build tsconfig.electron.json
node scripts/bundle-electron-main.mjs --dev

# 4) 启动（必须在 apps/desktop 目录下，且清掉 ELECTRON_RUN_AS_NODE）
Remove-Item Env:\ELECTRON_RUN_AS_NODE -ErrorAction SilentlyContinue
$env:HERMES_DESKTOP_DEV_SERVER="http://127.0.0.1:5174"
$env:XCURSOR_SIZE="24"
.\node_modules\electron\dist\electron.exe .
```

### 截图/调试技巧

Electron 窗口可能被其他窗口遮挡，普通截屏抓不到。用 `PrintWindow` 抓单窗口：
```powershell
Add-Type -AssemblyName System.Drawing
Add-Type -TypeDefinition @'
using System; using System.Drawing; using System.Runtime.InteropServices;
public class WCap {
  [DllImport("user32.dll")] public static extern bool PrintWindow(IntPtr h, IntPtr d, uint f);
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr h, out RECT r);
  [StructLayout(LayoutKind.Sequential)] public struct RECT { public int L,T,R,B; }
  public static void Cap(IntPtr h, string p){ RECT r; GetWindowRect(h, out r);
    Bitmap b=new Bitmap(r.R-r.L,r.B-r.T);
    using(Graphics g=Graphics.FromImage(b)){IntPtr d=g.GetHdc(); PrintWindow(h,d,2); g.ReleaseHdc(d);}
    b.Save(p, System.Drawing.Imaging.ImageFormat.Png); b.Dispose(); }
}
'@ -ReferencedAssemblies System.Drawing
$p = Get-Process -Name electron | Where-Object { $_.MainWindowTitle -eq 'Hermes' } | Select-Object -First 1
[WCap]::Cap($p.MainWindowHandle, "F:\temp\shot.png")
```

### 后端网关

桌面端启动时会通过 `hermes gateway ensure --json` 自动拉起网关。日志在 `F:\hermes\logs\desktop.log`。

**注意**：改过 `.py` 源码会触发 `uv sync` 依赖同步，期间网关是 `draining` 状态、桌面端显示 CONNECTING 转圈，需等它跑完（几十分钟）。此时**不要反复重启**，看日志等 `[backend] Hermes gateway is ready` 即可。

---

## 8. 当前运行状态

交接时正在运行：
- Vite 开发服务器：PID 28324（端口 5174）
- Electron：PID 16592（窗口标题 `Hermes`，另有 3 个子进程）
- 网关：`state: "ready"`，endpoint `http://127.0.0.1:64273`

**界面已能正常渲染**（截图显示：左侧会话栏、中间 HERMES AGENT 大字、右侧助手栏、Token 热力图、底部「后端就绪」、模型 GPT-6-luna、右上「已连接·云端 Hub」）。

问题是**布局错乱**，不是跑不起来。

---

## 9. 验证基线（改动后必须保持）

```bash
cd apps/desktop
pnpm exec tsc -p . --noEmit                    # 期望 0 错误
pnpm exec tsc -p tsconfig.electron.json --noEmit  # 期望 0 错误
pnpm exec vitest run electron/hub-config-sync.test.ts \
  electron/hub-config-pending-queue.test.ts \
  electron/dual-end-switch.test.ts \
  src/app/hermes-layout/ 2>&1
```

上次验证结果（全部通过）：
- 渲染器 typecheck：0 错误
- electron typecheck：0 错误
- electron 配置同步/双端/记忆测试：94/94
- ui 设置页测试：34/34

---

## 10. 已修的问题（别重复修）

`83427af2c6` 这个提交修了一批类型错误，**已在代码里**：

| 文件 | 问题 |
|---|---|
| `hub-config-sync-ipc.ts` | `handle` 用 `...args: never[]`，Electron 实际是 `any[]` |
| `hub-config-sync-ipc.ts` | `encryptString(Buffer)`，实际吃 `string` |
| `dual-end-switch-ipc.ts` | 同上两个问题 |
| `hub-memory-sync-ipc.ts` | 同上 |
| `hub-config-sync.ts` | `putGlobal/putOverride` 同步抛错、SSE 循环无退避导致空转 |
| `usage-source.ts` | `HubTokenUsageSource.getDay/getRecentDays` 缺参数（**这个还在工作区未提交**） |

---

## 11. 需要户主拍板的事

1. **方案 A 还是 B**（见 §5）—— 这是最关键的，决定改动规模
2. **户主的 horizons 主题是否要生效**（工作区有 `themes/horizons.ts` + 两个 `.webp`，但界面上没看到效果，可能没接进主题列表）
3. **是否要构建正式 exe**（`pnpm run dist`，约 10-20 分钟；当前只有开发模式）

---

## 12. 回传格式

```
分支：commit / 是否已 push
方案：A 还是 B
改了哪些文件：
typecheck：渲染器 / electron 各自结果
vitest：结果
视觉：截图（PrintWindow 抓的）
遗留问题：
```

---

## 13. 一句话

**代码是好的，能跑能连；坏的是挂载方式——HermesLayoutShell 被套在上游布局外面，和上游 sidebar/titlebar/right-panel 并存，造成双顶栏和网格挤压。要么按方案 A 让它真正接管，要么先按方案 B 去重止血。动手前先问户主选哪个。**
