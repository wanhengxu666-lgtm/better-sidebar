# Git 源代码管理、只读多泳道提交图谱与本会话 AI 改动

验证本地安全 Git 工作流（暂存、本地提交草稿、本地提交）、只读多泳道提交图谱详情展开，以及 `PostToolUse` Hook 追踪。

## 子功能

- `git-status-and-diff`：变更分组展示 `src/app.ts` 与 `draft.txt`。
- `git-graph-readonly`：展示多分支泳道与 `v0.1.0`，点击历史提交展开改动文件抽屉（且后台刷新不消失）。
- `git-stage-draft-commit`：全部暂存、生成本地结构化提交草稿、执行本地提交并经 API 核验 HEAD 推进。
- `session-ai-edits`：驱动真实 `PostToolUse` Hook 后在 `本会话 AI 改动` 视角展示实时记录。

## 用户入口（用户视角）

顶栏 `打开 Git 工作台`；按钮 `暂存全部更改`、`生成提交信息`、`本地提交`；视角切换 `本会话 AI 改动`；图谱区点击任意提交行。

## 使用 control-bsb 驱动

```powershell
# 打开 Git 工作台并展开历史提交详情
node $BSB browser click --run-id <id> --role button --name "打开 Git 工作台"
node $BSB browser wait  --run-id <id> --text "Merge branch feat/chinese-doc"
node $BSB browser click --run-id <id> --text "docs: 新增中文说明文档"
node $BSB browser wait  --run-id <id> --text "共 1 个改动文件"
node $BSB browser snapshot   --run-id <id> --path "git-workbench/graph-and-detail.aria.txt"
node $BSB browser screenshot --run-id <id> --path "git-workbench/graph-and-detail.png"

# 全部暂存、生成本地草稿、本地提交并经第二视角核验
node $BSB browser click --run-id <id> --role button --name "暂存全部更改"
node $BSB browser wait  --run-id <id> --text "本地提交 (2)"
node $BSB browser click --run-id <id> --role button --name "生成提交信息"
node $BSB browser wait  --run-id <id> --text "已生成本地结构化提交草稿"
node $BSB browser click --run-id <id> --role button --name "本地提交"
node $BSB browser wait  --run-id <id> --text "工作区干净"
node $BSB api --run-id <id> --method GET --path "/api/git/status?workspace=<encodedWorkspaceDir>"

# 驱动真实 PostToolUse Hook 并核验本会话 AI 改动视角
node $BSB hook-test --run-id <id> --file "src/app.ts"
node $BSB browser click --run-id <id> --role button --name "本会话 AI 改动"
node $BSB browser wait  --run-id <id> --text "实时钩子"
node $BSB browser screenshot --run-id <id> --path "git-workbench/ai-edits.png"
```

## 注意事项

- 分支筛选严格只读，验证时应确认工作区当前分支未发生切换。
- `生成提交信息` 默认走零配置本地草稿，未配置 API Key 时不发起外部网络请求。
- `本会话 AI 改动` 依赖 `launch` 自动注入的 `ANTIGRAVITY_CONVERSATION_ID`；切换该视角会即时拉取 `/api/session/ai-edits`。
