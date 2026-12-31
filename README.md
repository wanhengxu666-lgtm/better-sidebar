# Better Sidebar for Antigravity

面向中文版 **Antigravity 桌面端** 的全能开发侧边栏工作台插件（以 MIT 开源项目 [`omdsh-dev/DSH-better-sidebar`](https://github.com/omdsh-dev/DSH-better-sidebar) 为设计蓝本，基于 Antigravity 官方 **Sidecar UI（`sidecar_sdk`）+ `hooks.json` + `skills/`** 架构原生实现）。

## 核心功能

- **多标签分屏工作台底座**
  - 自动跟随当前 Antigravity 对话的工作区（多文件夹支持顶栏切换，独立全页模式支持最近项目与自定义路径）
  - 拖动标签页至窗格四周边缘即可水平/垂直分屏，拖回中央合并；鼠标中键或 `Alt+W` 关闭内部标签页
  - 可自定义卡片排序的**开始页**、逐项细粒度**侧边栏设置**，状态按工作区自动持久化至本地插件数据目录
  - 色彩与字体跟随 Antigravity 宿主明/暗主题变量，并动态同步侧面板标签标题（`Better Sidebar · 文件名`）
- **文件管理与全格式可编辑预览**
  - **双模式文件树**：默认**合并抽屉模式**，设置中可一键切换为**分栏独立页签模式**
  - Git 状态着色、WebSocket 目录实时监听（自动过滤 `.git/*.lock` 与原子临时文件噪音，断线时无感降级轮询）、隐藏/忽略文件切换、拖拽上传、多选打包 Zip 下载、Windows 回收站安全删除、外部应用「打开方式」
  - 全局文本与文件名搜索（Git 仓库优先 `git grep` 且自动关闭中文路径转义，非 Git 目录走 Node 异步流式搜索）
  - **CodeMirror 6** 懒加载就地编辑（主流语言高亮、Git 左侧行改动标记、保存前磁盘冲突检测、保留原编码 BOM 与 CRLF/LF 换行符）
  - **Markdown 三模式**（源码 / 预览 / 实时分屏，含 GFM、KaTeX 公式、按需懒加载 Mermaid 图表、可折叠目录大纲与独立编辑/预览字号）
  - **HTML 沙箱预览**（默认 `sandbox="allow-scripts"` 且不透明源隔离）、**`.jsonl` 结构化折叠卡片**、**大文件只读分页预览**（默认 > 1 MiB）
  - 「添加到对话」默认通过宿主胶囊挂入 Antigravity 输入框，同时支持「立即发送给 Agent」与「在原生标签打开」
- **Git 源代码管理与只读多泳道提交图谱**
  - 多仓自动发现、Merge / Staged / Changes 分组、内联与双栏 Diff、暂存/取消暂存/放弃更改（二次确认）/本地提交（`Ctrl+Enter`）/初始化仓库（严格不含远程推送与分支切换，推送交由原生「审阅」面板）
  - **提交信息生成**：零配置本地 Conventional Commits 结构化草稿 + 设置中可选填 OpenAI 兼容 API Key 升级为真 AI 生成
  - **本会话 AI 改动视角**：`hooks.json`（`PostToolUse`）实时记录 + `transcript.jsonl` 历史回填双保险
  - **只读多泳道 Git Commit Graph**：分支/Tag 徽章、无破坏性分支筛选、作者筛选、关键词搜索，点击提交直看改动文件清单、历史版本文件内容与 Diff

## 快捷键（与 Antigravity 宿主零冲突）

- `Alt + P`：工作台内快速跳文件
- `Ctrl + Shift + F`：打开工作台全局搜索
- `Ctrl + S`：保存当前编辑器文件
- `Alt + W` / 鼠标中键：关闭当前内部标签页
- `Ctrl + Enter`：在 Git 提交框执行本地提交

> 不抢占 Antigravity 全局快捷键（`Ctrl+Shift+B`、`Ctrl+P`、`Ctrl+W`、`Ctrl+Tab`、`Ctrl+D`）。

## 项目结构

```text
├── src/
│   ├── shared/                 # 平台无关类型、路径工具与提交草稿算法
│   ├── host/                   # Sidecar HTTP/WS 后端、文件系统、只读/安全 Git 与 PostToolUse Hook
│   └── client/                 # React 19 工作台前端、CodeMirror 6、富预览器与插件注册表
├── plugin-assets/              # Antigravity 插件清单（plugin.json / hooks.json / sidecar.json / skills）
├── scripts/                    # 前后端构建、插件打包、本地安全部署与 13 项架构/安全静态不变量检查
├── tests/                      # Vitest 前后端单元测试与真实 HTTP/WS/Git/Hook 集成测试
├── .agents/skills/verify-better-sidebar/  # 零外部依赖无头 Chrome CDP 隔离端到端验证体系
├── .githooks/                  # 本地 Git pre-commit 质量护栏
└── .github/workflows/ci.yml    # GitHub Actions Windows CI 门禁
```

## 开发、校验与本地部署

环境要求：Node.js `>= 22`、Git（需在 `PATH` 中可用）。

```powershell
# 1. 安装依赖
npm install

# 2. 启用仓库自带的本地 pre-commit 护栏（提交前自动跑静态不变量与类型检查）
git config core.hooksPath .githooks

# 3. 高频修改快速单测（仅共享/前端/安全用例，秒级反馈）
npm run test:fast

# 4. 完整质量门禁（本地与 GitHub Actions CI 完全一致）
# 依次执行：13 项架构/安全静态检查 -> 双 tsconfig 类型检查 -> 后端构建 -> 全量单测与集成测试 -> 前端构建 -> 插件组装
npm run check

# 5. 全量校验并安全部署到本机 Antigravity 全局插件目录
# 目标：%USERPROFILE%\.gemini\config\plugins\better-sidebar\
npm run deploy:local

# 跳过集成测试的快速本地热部署
npm run deploy:fast
```

## 隔离端到端验证（Chrome CDP）

仓库内置零外部依赖端到端验证脚本 `.agents/skills/verify-better-sidebar/scripts/control-bsb.mjs`，使用独立端口、一次性 `PLUGIN_DATA`、种子 Git 仓库与独立 Chrome Profile，不污染本机真实数据：

```powershell
# 查看完整子命令与参数说明（launch / doctor / browser / api / hook-test / cleanup）
node .agents/skills/verify-better-sidebar/scripts/control-bsb.mjs --help
```

详细操作规范与功能验证清单见 [.agents/skills/verify-better-sidebar/SKILL.md](.agents/skills/verify-better-sidebar/SKILL.md)。

## 在中文版 Antigravity 桌面端启用

1. 运行 `npm run deploy:local` 完成构建并同步到全局插件目录（`%USERPROFILE%\.gemini\config\plugins\better-sidebar\`）。
2. 打开中文版 Antigravity 桌面端，进入左侧边栏 **「插件」→「已安装」**，找到 **`Better Sidebar`** 并启用（首次部署如未立即出现，可重启一次桌面端）。
3. 启用后可在以下入口打开：
   - **右侧侧面板**（点击 `+` 菜单或「概览」→「插件」选择 `Better Sidebar`，或在对话中使用一键开关胶囊）
   - **左侧边栏**（全宽模式打开 `Better Sidebar`）

## 致谢与协议

- 界面交互与工作台体验参考并致敬 MIT 开源项目 [`omdsh-dev/DSH-better-sidebar`](https://github.com/omdsh-dev/DSH-better-sidebar)。
- 本项目面向 Antigravity Sidecar 架构完整重写实现。
