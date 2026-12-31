# 全局搜索与快速跳文件

验证全局文本搜索（命中与空态）及 `Alt+P` 快速打开中文文件。

## 子功能

- `search-open`：顶栏按钮或 `Ctrl+Shift+F` 打开全局搜索。
- `search-hit`：检索 `VERIFICATION_NEEDLE_2026` 命中 `docs/notes.md`（`git-grep` 引擎）。
- `search-empty`：检索不存在词显示 `未找到匹配结果`。
- `quick-open`：`Alt+P` 筛选并回车打开 `中文说明.md`。

## 用户入口（用户视角）

顶栏 `打开全局搜索` / `Ctrl+Shift+F`；快捷键 `Alt+P` 唤起快速打开弹窗。

## 使用 control-bsb 驱动

```powershell
# 全局搜索命中与采证
node $BSB browser click --run-id <id> --role button --name "打开全局搜索"
node $BSB browser fill  --run-id <id> --role textbox --name "全局搜索关键词" --value "VERIFICATION_NEEDLE_2026"
node $BSB browser click --run-id <id> --role button --name "执行搜索"
node $BSB browser wait  --run-id <id> --text "docs/notes.md"
node $BSB browser snapshot   --run-id <id> --path "global-search/hit.aria.txt"
node $BSB browser screenshot --run-id <id> --path "global-search/hit.png"

# 空结果状态
node $BSB browser fill  --run-id <id> --role textbox --name "全局搜索关键词" --value "NO_SUCH_TOKEN_XYZ_999"
node $BSB browser click --run-id <id> --role button --name "执行搜索"
node $BSB browser wait  --run-id <id> --text "未找到匹配结果"

# Alt+P 快速打开中文文件
node $BSB browser press --run-id <id> --key "Alt+p"
node $BSB browser wait  --run-id <id> --role textbox --name "快速打开文件搜索框"
node $BSB browser fill  --run-id <id> --role textbox --name "快速打开文件搜索框" --value "中文"
node $BSB browser wait  --run-id <id> --text "中文说明.md"
node $BSB browser press --run-id <id> --key "Enter"
node $BSB browser wait  --run-id <id> --role tab --name "中文说明.md"
```

## 注意事项

- 种子仓库默认走 `git-grep`；搜索未跟踪文件或勾选包含忽略文件时切换为 `node` 引擎。
- 快速打开有 100ms 防抖，输入后必须先 `browser wait` 候选渲染再按 `Enter`。
