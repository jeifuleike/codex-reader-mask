# Linear + AI 产品经理控制面板与云端单飞队列接入指南

本文档用于说明如何在**任意新电脑**上快速接入本仓库的「**AI 产品经理（Linear MCP）+ Linear 可视化看板 + 云服务器 OpenHands 单飞队列**」控制面板，以及首次部署时的完整配置步骤。

> 云服务器 OpenHands 容器部署与 GitHub 门禁（`CI` / `AI Review` / `Auto Merge` / 高危变更守卫）见 [GIT_AUTOMATION.md](GIT_AUTOMATION.md)，工程红线见根目录 [AGENTS.md](../AGENTS.md)。

---

## 1. 整体架构（4 层解耦）

```text
[你（决策与审批）]
   │  提需求方向 / 浏览看板进度 / 放行高危 PR
   ▼
[本地 AI 产品经理（Antigravity + 官方 Linear 插件）]
   │  读源码 → 规划 Roadmap & Milestones → 拆原子 Issue（含文件边界与 Blocked by 依赖）
   │  按需巡检进度、诊断失败原因、把确认好的任务移入 Todo 发车
   ▼
[Linear（免费版全功能：可视化驾驶舱 + 单一真相源）]
   │  状态列：Backlog → Todo → In Progress → In Review → Done
   │  原生 GitHub 双向同步：开 PR 自动 In Review，合并 PR 自动 Done
   ▼
[云服务器执行工厂（OpenHands + 本地单飞队列 + PR Webhook）]
   │  每 2 分钟轮询 Linear Todo + PR 合并后即时唤醒，严格一次只跑 1 个无阻塞任务
   ▼
[GitHub 云端门禁（CI + AI Review + High-Risk Guard + Auto Merge）]
   └─ 低危全绿自动 Squash 合并并推进下一棒；命中高危自动暂停等待人工确认
```

---

## 2. 换一台新电脑：3 分钟接入控制面板

无需重新配置云服务器，也不需要拷贝任何密钥到本机电脑：

### 2.1 查看进度与审批（零安装）
- **看产品规划与实时进度**：浏览器或手机 App 登录 Linear，打开 `Codex Reader Mask` 项目看板（`Board` 看流水线列，`Roadmap` / `Milestones` 看版本完成度）。
- **审批高危 PR**：GitHub 网页端或 GitHub Mobile App 查看带 `needs-human` 标签的 PR，确认无误后直接点 **Squash and merge** 或添加 `human-approved` 标签放行。

### 2.2 接入本地 AI 产品经理（推荐）
1. 克隆仓库并安装依赖：
   ```bash
   git clone https://github.com/<你的用户名>/codex-reader-mask.git
   cd codex-reader-mask
   pnpm install
   ```
2. 在 Antigravity（或任意支持 Linear MCP 的 AI 客户端）中打开本仓库。
3. 在插件市场安装官方 **Linear 插件**（`antigravity-plugins-partners/plugin/linear`），按提示完成 OAuth 登录授权。
4. 授权完成后，即可直接用自然语言指挥 AI 管理整个开发队列：
   - **提新想法**：“设计一下 xxx 功能，评估优先级和拆单方案（先不建单）。”
   - **批量排期**：“按这个方案建进 Linear 的 `Backlog`，串好 `Blocked by` 依赖。”
   - **发车执行**：“把 `v3.2` 推进 `Todo` 开始自动开发。”
   - **进度巡检 / 排障**：“汇报下当前 Linear 看板和 PR 进度；如果有 `needs-human` 卡住，帮我查下原因。”

---

## 3. 首次初始化 Linear 工作区（免费版全功能）

Linear **Free Plan** 已完整支持 Personal API Key、Webhooks 与 GitHub 双向同步，无需付费：

1. **创建工作区与 Team**：
   - 登录 [linear.app](https://linear.app) 创建 Team（例如 Key 设为 `P`）及 Project（`Codex Reader Mask`）。
   - 保持默认 5 列工作流：`Backlog` → `Todo` → `In Progress` → `In Review` → `Done`。
   - 新建控制标签 `needs-human`（**仅用于运行时高危/失败熔断，切勿预先贴在排队的 `Backlog` / `Todo` 任务上**）。
2. **开启原生 GitHub 双向同步**：
   - 打开 `Settings → Integrations → GitHub`，授权并勾选 `codex-reader-mask` 仓库。
   - 在 Team 的 `Workflows` 确认自动流转已开启：
     - PR opened → `In Review`
     - PR merged → `Done`
3. **生成云服务器专用的 Personal API Key**：
   - 打开 `Settings → API → Your API keys → Open preferences`（或直达 `https://linear.app/<workspace>/settings/account/security`）→ **Personal API keys → New API key**。
   - > 注意：不要误点 Team 下的 `Access and permissions`（那是企业版成员角色权限管理页面，Personal API Key 在个人偏好设置中免费开放）。
   - 将生成的 `lin_api_...` 仅保存在云服务器的私有 `.env` 中，**严禁提交到 Git 仓库**。

---

## 4. 云服务器本地单飞队列规格（不修改 `.github/`）

为了规避默认 `GITHUB_TOKEN` 合并 PR 无法链式触发下游 Actions 的限制，且不触碰仓库高危目录 `.github/`，队列调度放在云服务器本地运行（OpenHands 控制台继续仅绑定 `127.0.0.1:3000`，不暴露公网）：

### 4.1 调度组件
- **定时轮询**：`openhands-linear-queue.timer` 每 2 分钟触发 `/opt/openhands/linear-queue.py`。
- **独占锁**：使用 `flock`（`/opt/openhands/linear-queue.lock`）防止重入并发，单次最多启动 `1` 个 OpenHands 任务。
- **PR 合并即时唤醒**：本地 PR Webhook 收到 `pull_request.closed && merged == true` 且分支匹配 `openhands/<issue-id-lower>` 时，调用 `linear-merge-handler.py`：
  1. 等待 30 秒让 Linear-GitHub 原生同步先完成；
  2. 若对应 Linear Issue 仍未变为 `Done`，则通过 GraphQL 补调置为 `Done`；
  3. 立即触发下一轮 `linear-queue.py` 放行下一个任务。

### 4.2 全局单飞守卫（任一条件命中即冻结队列）
1. Linear 目标 Project 中存在状态为 `In Progress` 或 `In Review` 的 Issue；
2. Linear 目标 Project 中存在未完成且带有 `needs-human` 标签的 Issue；
3. GitHub 仓库中存在任意同仓 `open` PR。

### 4.3 串行放行与分支/PR 契约
全部守卫通过时：
1. 查询目标 Project 下状态为 `Todo` 的 Issue；
2. 过滤掉 `inverseRelations` 中存在 `type == "blocks"` 且前置阻塞 Issue 状态非 `completed` 的任务；
3. 按正文首行 `Order: NN` 升序选取第 1 条（如 `P-2`）；
4. 调用 GraphQL 将其状态改为 `In Progress`；
5. 启动 OpenHands 前强制同步最新主干并切分支：
   ```bash
   git fetch origin
   git checkout -B openhands/<issue-id-lower> origin/main
   ```
6. 要求 OpenHands 遵守 `AGENTS.md`、提交前通过 `pnpm run check`，PR 标题带 `[<ISSUE-ID>]`，PR 正文必须包含 `Closes <ISSUE-ID>`。

### 4.4 失败熔断
当 OpenHands 会话进入 `error`，或会话结束超过 10 分钟仍未创建对应 open PR 时：
- 自动在对应 Linear Issue 下评论报错摘要；
- 为该 Issue 添加 `needs-human` 标签并保持 `In Progress`（不自动回退 `Todo`），队列原地冻结等待人工介入。

---

## 5. 推荐 Issue 编写模板（提高一次通过率）

```markdown
Order: 01

## 目标
一句话说明本任务唯一职责。

## 改动范围（严格限制）
- 允许修改：<精确文件路径列表>
- 禁止修改：`package.json`、`wxt.config.ts`、`entrypoints/*.content.*`、`.github/`、`AGENTS.md`

## 具体需求
1. ...
2. ...

## 验收标准
1. 功能行为与边界条件明确可测；
2. 补充/更新 Vitest 单元测试；
3. 运行 `pnpm run check` 全部通过。

## PR 要求
- 严格遵守 `AGENTS.md` 规范；
- PR 正文必须包含 `Closes <ISSUE-ID>`；
- 在 `CHANGELOG.md` 的 `[未发布]` 下追加对应中文变更条目。
```
