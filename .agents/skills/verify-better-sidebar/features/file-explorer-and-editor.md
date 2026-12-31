# 文件树浏览与 CodeMirror 6 编辑保存

验证目录懒加载展开、CodeMirror 6 懒加载编辑保存，并通过第二视角核验磁盘落盘。

## 子功能

- `tree-expand`：展开 `src` 目录并展示 Git 着色状态。
- `editor-open`：打开 `src/app.ts`，加载 CodeMirror 6 并展示大小与 `LF`。
- `editor-edit-save`：修改正文并点击 `保存文件`（或 `Ctrl+S`）。
- `disk-verify`：通过 `api GET /api/fs/read` 确认修改已落盘。

## 用户入口（用户视角）

左侧文件树单击文件夹/文件；CodeMirror 正文区输入；工具栏 `保存文件` 或 `Ctrl+S`。

## 使用 control-bsb 驱动

```powershell
# 展开 src 并打开 src/app.ts
node $BSB browser click --run-id <id> --role treeitem --name "src"
node $BSB browser wait  --run-id <id> --role treeitem --name "src/app.ts"
node $BSB browser click --run-id <id> --role treeitem --name "src/app.ts"
node $BSB browser wait  --run-id <id> --text "Better Sidebar Seed"
node $BSB browser screenshot --run-id <id> --path "file-explorer-and-editor/before-edit.png"

# 编辑并保存
node $BSB browser fill  --run-id <id> --role textbox --name "" --value "export const APP_TITLE = \"Verified By Real Edit\";\n"
node $BSB browser click --run-id <id> --role button --name "保存文件"
node $BSB browser wait  --run-id <id> --text "已保存 app.ts"

# 第二视角回读磁盘并采证
node $BSB api --run-id <id> --method GET --path "/api/fs/read?workspace=<encodedWorkspaceDir>&path=src/app.ts"
node $BSB browser snapshot   --run-id <id> --path "file-explorer-and-editor/after-save.aria.txt"
node $BSB browser screenshot --run-id <id> --path "file-explorer-and-editor/after-save.png"
```

## 注意事项

- CodeMirror 6 按需懒加载，首次打开须先 `browser wait --text` 等待正文渲染后再 `fill`。
- 若页面同时存在其他可见文本框（如文件树筛选框），`--role textbox --name ""` 可能命中其他框，应先确认焦点在编辑器内。
- 修改 `src/app.ts` 会改变 Git 工作区内容，如与 Git 用例混跑须注意顺序或改用新 `--run-id`。
