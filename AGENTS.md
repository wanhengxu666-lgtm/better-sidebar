# Better Sidebar — Agent 关键判断护栏

> 机械化的分层边界、安全守卫、CSS 变量与无障碍约束均由 `npm run check` 自动拦截；本文件只保留检查器无法替代的产品与语义判断。

- **后台刷新保留用户焦点**：订阅 `fsRevision`/`gitRevision` 刷新数据时，不得重置用户已选条目、已打开的详情抽屉或未提交草稿（反例：曾因 `useEffect([..., revision])` 叠加 `.git/index.lock` 通知导致提交详情抽屉点开即消失）。
- **宿主交互与中文产品契约**：所有界面文案使用简体中文并贴合中文版 Antigravity 桌面端术语；不抢占宿主全局快捷键（`Ctrl+Shift+B`、`Ctrl+P`、`Ctrl+W`、`Ctrl+Tab`、`Ctrl+D`）；文件删除默认移入回收站，丢弃更改或永久删除需经 `requestConfirm()`。
- **质量门禁与端到端验证**：提交前跑 `npm run check`，本机部署跑 `npm run deploy:local`；真实浏览器与持久化端到端验证见 [verify-better-sidebar](.agents/skills/verify-better-sidebar/SKILL.md)。
