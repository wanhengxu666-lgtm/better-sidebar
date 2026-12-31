# 多格式富预览（Markdown / HTML 沙箱 / JSONL / 大文件分页）

验证 4 类专用预览器的自动分发、渲染结果与分页控制。

## 子功能

- `preview-markdown`：`README.md` 实时分屏、KaTeX 公式、懒加载 Mermaid 图表与目录大纲。
- `preview-html-sandbox`：`demo.html` 不透明源隔离 `iframe` 沙箱预览。
- `preview-jsonl`：`events.jsonl` 3 条结构化折叠卡片。
- `preview-large-file`：`logs/large.log`（> 1 MiB）只读分页与翻页。

## 用户入口（用户视角）

在文件树依次单击 `README.md`、`demo.html`、`events.jsonl`、`logs/large.log`，并点击分页条 `下一页`。

## 使用 control-bsb 驱动

```powershell
# Markdown（KaTeX / Mermaid / 大纲）
node $BSB browser click --run-id <id> --role treeitem --name "README.md"
node $BSB browser wait  --run-id <id> --text "目录大纲"
node $BSB browser screenshot --run-id <id> --path "rich-previews/markdown.png"

# HTML 沙箱隔离
node $BSB browser click --run-id <id> --role treeitem --name "demo.html"
node $BSB browser wait  --run-id <id> --text "沙箱隔离"

# JSONL 结构化卡片
node $BSB browser click --run-id <id> --role treeitem --name "events.jsonl"
node $BSB browser wait  --run-id <id> --text "结构化卡片 (3)"

# 大文件分页与翻页
node $BSB browser click --run-id <id> --role treeitem --name "logs"
node $BSB browser wait  --run-id <id> --role treeitem --name "logs/large.log"
node $BSB browser click --run-id <id> --role treeitem --name "logs/large.log"
node $BSB browser wait  --run-id <id> --text "大文件只读分页预览"
node $BSB browser click --run-id <id> --role button --name "下一页"
node $BSB browser wait  --run-id <id> --text "65,536 B"
node $BSB browser snapshot   --run-id <id> --path "rich-previews/large-file.aria.txt"
node $BSB browser screenshot --run-id <id> --path "rich-previews/large-file.png"
```

## 注意事项

- Mermaid 首次动态加载 `chunk-mermaid` 需 0.5~1.5s，截屏前确认不再显示 `渲染 Mermaid 图表中…`。
- HTML 沙箱刻意保持不透明源，不得跨源探测 `iframe.contentDocument`。
- 默认大文件阈值为 `1024 KiB`，若在设置中调高将按普通文本打开 `logs/large.log`。
