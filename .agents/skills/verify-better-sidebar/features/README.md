# Better Sidebar 功能验证地图

执行规范、脚本路径 `$BSB` 与隔离/清理要求见 [SKILL.md](../SKILL.md)。种子仓库基线由 `control-bsb.mjs` 的 `initSeedWorkspace()` 自动生成：分支 `main` + 已合并 `feat/chinese-doc` + 标签 `v0.1.0`（4 提交），含 `README.md`、`src/app.ts`（未暂存修改）、`draft.txt`（未跟踪）、`demo.html`、`events.jsonl`、`docs/notes.md`（含 `VERIFICATION_NEEDLE_2026`）、`中文说明.md` 与 `logs/large.log`（约 1.1 MiB）。

## 功能列表

- [工作区切换、开始页与状态持久化](./workspace-and-shell.md)
- [文件树浏览与 CodeMirror 6 编辑保存](./file-explorer-and-editor.md)
- [多格式富预览（Markdown / HTML 沙箱 / JSONL / 大文件分页）](./rich-previews.md)
- [全局搜索与快速跳文件](./global-search-and-quick-open.md)
- [Git 源代码管理、只读多泳道提交图谱与本会话 AI 改动](./git-workbench-and-graph.md)

## 替代环境差异与未验证宿主项

独立回环 Sidecar（`BSB_STANDALONE=1`）+ 无头 Chrome 无法覆盖以下 Antigravity 桌面端专属能力，须在真实中文版桌面端人工复核并在报告中标明“未验证”：

1. **宿主自动推送工作区**：`window.sidecar.getWorkspaceUris()` / `onWorkspaceChange()` 自动同步（独立模式下需通过顶栏「切换工作区」打开种子目录）。
2. **宿主主题动态切换**：`postMessage({ type: 'theme-change' })` 注入 20 个 CSS 变量（独立模式使用默认暗色回退）。
3. **宿主 UI 桥接**：`ui.addArtifactComment()`（独立模式降级为剪贴板）、`agent.sendMessage()`、`ui.toggleAuxPane()`、`ui.setTabTitle()`。
4. **桌面端首次启用审批流**：左侧边栏「插件」→「已安装」中启用 `Better Sidebar` 并确认 `sidecar_sdk` 正常拉起。
