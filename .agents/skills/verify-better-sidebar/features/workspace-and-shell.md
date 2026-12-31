# 工作区切换、开始页与状态持久化

验证通过顶栏绑定工作区、打开核心功能标签、刷新恢复服务端持久化布局及快捷键关闭标签。

## 子功能

- `ws-switch`：顶栏下拉框打开种子工作区 `<workspaceDir>`。
- `start-cards`：开始页展示工作区路径与快捷卡片。
- `tab-lifecycle`：打开 `设置` / `Git` 标签并用 `Alt+W` 关闭当前标签。
- `state-persist`：刷新页面后从临时 `PLUGIN_DATA` 自动恢复标签布局。

## 用户入口（用户视角）

顶栏 `切换工作区`、`打开侧边栏设置`、`打开 Git 工作台` 按钮；开始页卡片；快捷键 `Alt+W`。

## 使用 control-bsb 驱动

```powershell
# 打开种子工作区
node $BSB browser click --run-id <id> --role button --name "切换工作区"
node $BSB browser fill  --run-id <id> --role textbox --name "工作区路径" --value "<workspaceDir>"
node $BSB browser click --run-id <id> --role button --name "打开工作区"
node $BSB browser wait  --run-id <id> --role treeitem --name "README.md"

# 打开设置与 Git 标签
node $BSB browser click --run-id <id> --role button --name "打开侧边栏设置"
node $BSB browser click --run-id <id> --role button --name "打开 Git 工作台"
node $BSB browser wait  --run-id <id> --text "只读 Git 提交图谱"

# 第二视角核验状态落盘并刷新恢复
node $BSB api --run-id <id> --method GET --path "/api/state?workspace=<encodedWorkspaceDir>"
node $BSB browser reload --run-id <id>
node $BSB browser wait   --run-id <id> --role tab --name "Git"

# 快捷键关闭当前标签并采证
node $BSB browser press      --run-id <id> --key "Alt+w"
node $BSB browser snapshot   --run-id <id> --path "workspace-and-shell/after-restore.aria.txt"
node $BSB browser screenshot --run-id <id> --path "workspace-and-shell/after-restore.png"
```

## 注意事项

- 状态落盘有 350ms 防抖；执行 `api GET /api/state` 或 `reload` 前须等待上一步 UI 稳定。
- 独立 Chrome 首次必须通过顶栏手动绑定种子目录，绑定后写入 `recent-workspaces.json`，刷新即可自动恢复。
