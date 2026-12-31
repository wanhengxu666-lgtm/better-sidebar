---
name: verify-better-sidebar
description: "对 Better Sidebar 插件执行隔离的端到端验证并留存可核查证据。用于：(1) 在真实无头 Chrome 中按用户路径验证工作台 UI；(2) 核验带令牌鉴权的 Sidecar REST/WS 接口与持久化副作用；(3) 实测 PostToolUse Hook 落盘行为。"
---

# Better Sidebar 端到端验证

统一使用零依赖脚本 `$BSB = ".agents/skills/verify-better-sidebar/scripts/control-bsb.mjs"`（完整子命令与参数以 `node $BSB --help` 为准）。功能场景与宿主差异见 [features/README.md](./features/README.md)。

## 执行流程

```powershell
$BSB = ".agents/skills/verify-better-sidebar/scripts/control-bsb.mjs"

# 1. 构建并拉起隔离实例（跨多轮工具调用时用后台常驻模式加 --hold，避免 Windows Job Object 提前回收子进程）
npm run build
node $BSB launch --run-id <run-id>            # 单次命令串行用
# node $BSB launch --run-id <run-id> --hold   # 跨轮常驻用

# 2. 只读健康检查（全项 true 且退出码 0 才算就绪）
node $BSB doctor --run-id <run-id>

# 3. 按 features/*.md 驱动用户路径、留存证据（.verify-evidence/<run-id>/）；异常时先查只读诊断
node $BSB browser diag --run-id <run-id>

# 4. 精准回收（按 state.json PID 树停止进程并删 .verify-runs/<run-id>/，保留 .verify-evidence/<run-id>/）
node $BSB cleanup --run-id <run-id>
```

## 运维隔离与证明底线

1. **严格隔离**：仅驱动本次 `launch` 启动的隔离实例（独立端口、临时 `PLUGIN_DATA`、种子 Git 仓库与独立 Chrome Profile）；停止只走 `cleanup`，严禁按进程名强杀 `node`/`chrome`。
2. **真实路径与条件等待**：状态变更走真实 UI 鼠标/键盘事件（优先 `--role` + `--name`）或真实 Hook stdin，异步变化用 `browser wait`，不用固定 `sleep`。
3. **动作 + 终态 + 第二视角**：每条验证保留动作记录与操作后的 ARIA 快照 + PNG 截图；文件保存、设置修改、Git 提交与 Hook 落盘必须经 `browser reload` 或 `api` 命令做独立只读回读核验。
4. **失败如实汇报**：路径受阻或断言不符时运行 `browser diag` 并直接汇报失败，不削弱断言绕过。
