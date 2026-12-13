# Linear + AI 产品经理控制面板与云端单飞队列接入指南

本文档用于说明如何在**任意新电脑**上快速接入本仓库的「**AI 产品经理（Linear MCP）+ Linear 可视化看板 + 云服务器 OpenHands 单飞队列**」控制面板，并给出首次部署 Linear 工作区的配置步骤。

> **范围说明**：第 4 节的队列脚本（`linear-queue.py`、`linear-merge-handler.py`）与 systemd unit **不在本仓库内**，需要你按第 4.5 节自行实现；本文只约定它们的接口契约、文件路径与调度行为，不随仓库分发可运行代码。

> 云服务器 OpenHands 容器部署与 GitHub 门禁（`CI` / `AI Review` / `Auto Merge` / 高危变更守卫）见 [GIT_AUTOMATION.md](GIT_AUTOMATION.md)，工程红线见根目录 [AGENTS.md](../AGENTS.md)。

---

## 1. 整体架构（4 层解耦）

```text
[你（决策与审批）]
   │  提需求方向 / 浏览看板进度 / 放行高危 PR
   ▼
[本地 AI 产品经理（示例：Antigravity + Linear MCP，可替换为任意 MCP 客户端）]
   │  读源码 → 规划 Roadmap & Milestones → 拆原子 Issue（含文件边界与 Blocked by 依赖）
   │  按需巡检进度、诊断失败原因、把确认好的任务移入 Todo 发车
   ▼
[Linear（免费版全功能：可视化驾驶舱 + 单一真相源）]
   │  状态列：Backlog → Todo → In Progress → In Review → Done
   │  原生 GitHub 双向同步：可手动映射 PR opened → In Review、PR merged → Done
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
2. 在任意支持 **Linear MCP** 的 AI 客户端（示例：Antigravity；也可换成官方 MCP 入口或其它兼容客户端）中打开本仓库。
3. 在该客户端的插件 / MCP 市场安装 **Linear 集成**（示例：`antigravity-plugins-partners/plugin/linear` 这一具体路径仅作示例，未必在你的客户端中存在；请以 Linear 官方 MCP 文档 https://linear.app/docs/mcp 为准），按提示完成 OAuth 登录授权。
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
   - GitHub 集成的**默认**行为只有「PR opened → `In Progress`、PR merged → `Done`」；`In Review` **不会**自动出现，需在 Team 的 `Workflows` / GitHub 集成设置里**手动映射**：
     - PR opened → `In Review`（可选；若启用，第 4.3 步由队列置上的 `In Progress` 会在 PR 打开时被覆盖为 `In Review`，属预期行为，4.2 守卫两者都会冻结队列）
     - PR merged → `Done`（默认即可，也可在此确认）
   - 若保持默认映射，看板通常只会看到 `In Progress → Done`，属正常表现，不要预期 `In Review` 列会自动填充。
3. **生成云服务器专用的 Personal API Key**：
   - 打开 `Settings → API → Your API keys → Open preferences`（或直达 `https://linear.app/<workspace>/settings/account/security`）→ **Personal API keys → New API key**。
   - > 注意：不要误点 Team 下的 `Access and permissions`（那是企业版成员角色权限管理页面，Personal API Key 在个人偏好设置中免费开放）。
   - 将生成的 `lin_api_...` 以 `LINEAR_API_KEY` 写入云服务器 **`/opt/openhands/.env`**（位于仓库克隆目录之外），`chmod 600` 后仅 root / 当前用户可读，**严禁提交到 Git 仓库**。
   - > 切勿在仓库目录内创建含密钥的 `.env`：仓库 `.gitignore` 只忽略 `deploy/openhands/.env`，根目录或其它路径下的 `.env` 不会被忽略，存在误提交风险。
   - **最小权限**：Personal API Key 继承创建者在该工作区的权限，无法只授予单个 Team 或 Project。请用**专用的自动化账号**（或独立的 Linear 工作区）创建 Key，仅把它加入需要被队列驱动的 Team，避免复用你个人的全量管理账号；GitHub 侧同样只给该账号仓库级最小权限。
   - **泄露处置（必须轮换 / 吊销）**：一旦怀疑 Key 泄露（误提交、日志打印、截图外泄等），立即到 `Settings → API → Your API keys` **Revoke** 旧 Key，再生成新 Key 并更新 `/opt/openhands/.env`。队列每轮 tick 都会重新读取 `.env`，无需重启 timer；Webhook 接收端常驻进程需 `sudo systemctl restart` 才能加载新 Key。最后检查 Linear `Settings → Audit` 与 GitHub 审计日志确认无异常调用。**吊销后旧 Key 立即失效，不要只做“替换”而不吊销。**

---

## 4. 云服务器本地单飞队列规格（不修改 `.github/`）

为了规避默认 `GITHUB_TOKEN` 合并 PR 无法链式触发下游 Actions 的限制，且不触碰仓库高危目录 `.github/`，队列调度放在云服务器本地运行（OpenHands 控制台继续仅绑定 `127.0.0.1:3000`，不暴露公网）：

### 4.1 调度组件（脚本需自行实现）

队列脚本与 systemd unit **不由本仓库分发**（避免在仓库内放置特权常驻服务代码）。你需要在自己的云服务器上实现以下三个组件，并把它们放在 `/opt/openhands`（与 OpenHands 部署目录同级，位于仓库克隆目录之外）。各组件必须满足的契约在 4.5 节。

- **定时轮询**：`openhands-linear-queue.timer` 每 2 分钟触发 `/opt/openhands/linear-queue.py`。
- **独占锁**：使用 `flock`（`/opt/openhands/linear-queue.lock`）防止重入并发，单次最多启动 `1` 个 OpenHands 任务。
  - `flock` 由内核持有，**进程退出（含崩溃 / 被 kill / 服务器重启）时锁自动释放**，因此不会出现“锁文件残留导致永久卡死”；锁文件本身可以长期存在，无需也不要在运行时手动删除。
  - 使用 `flock -n`（非阻塞）：拿不到锁说明上一轮仍在执行，本轮直接 `exit 0` 跳过即可，不要排队堆积。
  - 锁只保证“同一时刻只有一个 tick”，**不保证任务完成**：若进程在“已置 `In Progress`、尚未创建会话”之间崩溃，锁会释放但 Issue 仍停在 `In Progress`。这种半成品状态由 4.4 的恢复流程负责收敛，不能只依赖锁。
- **PR 合并即时唤醒**：本地 PR Webhook 收到 `pull_request.closed && merged == true` 且分支名匹配 **唯一规范规则** `^openhands/([A-Za-z][A-Za-z0-9]*-\d+)$`（**大小写不敏感**，即 `re.fullmatch(..., re.IGNORECASE)`；捕获组统一 `.upper()` 归一化为 Issue ID）时，调用 `linear-merge-handler.py`：
  1. 等待 30 秒让 Linear-GitHub 原生同步先完成；
  2. 若对应 Linear Issue 仍未变为 `Done`，则通过 GraphQL 补调置为 `Done`；
  3. 立即触发下一轮 `linear-queue.py` 放行下一个任务。

> **分支名与 Issue 关联采用唯一规范规则**：只认 `^openhands/([A-Za-z][A-Za-z0-9]*-\d+)$`（大小写不敏感），捕获组 `.upper()` 归一化为 Issue ID。这样无论 Team 的 **Branch format** 设为 `P-2` 还是 `p-2`，队列与 Webhook 都用同一套逻辑解析，不会因为大小写配置差异漏关联。Linear 原生自动关联仍要求分支名与其 Branch format 字面一致（大小写敏感），所以**建分支时按 Team 设置原样输出**（默认大写）；`[<ISSUE-ID>]` PR 标题兜底匹配同样大小写不敏感（见 4.3 第 6 点）。

### 4.2 全局单飞守卫（任一条件命中即冻结队列）
1. Linear 目标 Project 中存在状态为 `In Progress` 或 `In Review` 的 Issue；
2. Linear 目标 Project 中存在未处于终态（`completed` / `canceled` / `duplicate`）且带有 `needs-human` 标签的 Issue；
3. GitHub 仓库中存在任意同仓 `open` PR。

### 4.3 串行放行与分支/PR 契约
全部守卫通过时：
1. 查询目标 Project 下状态为 `Todo` 的 Issue；
2. 过滤掉 `inverseRelations` 中存在 `type == "blocks"` 且前置阻塞 Issue 状态**未处于终态**的任务。终态判定请使用 `!['completed', 'canceled', 'duplicate'].includes(blocker.status.type)`：`canceled` / `duplicate` 同样是终态，若只把 `completed` 视为解除，被取消的前置任务会让后续 Issue 永久冻结队列；
3. 按正文首行 `Order: NN` 升序选取第 1 条（如 `P-2`）；
4. 调用 GraphQL 将其状态改为 `In Progress`；
5. 启动 OpenHands 前强制同步最新主干并切分支（示例使用 Team 默认的大写 Issue ID；若 Branch format 为 lowercase 则原样用小写）：
   ```bash
   git fetch origin
   git checkout -B openhands/P-2 origin/main
   ```
   > `-B` 是**有意强制重置**：`openhands/<ISSUE-ID>` 分支归队列所有，每轮都必须从最新 `origin/main` 重新开始，避免复用上次残留提交。**禁止**在这些分支上做未合并的人工开发；若检测到该分支已存在且本地有未推送提交，脚本应先 `git branch -D` 或记录警告后再重置，不能静默覆盖人工工作。若你希望保留每次运行的痕迹，可改用唯一分支名 `openhands/<ISSUE-ID>-<run-id>`，此时 Linear 原生关联会失效，必须依赖 PR 标题 `[<ISSUE-ID>]` 兜底。
6. 要求 OpenHands 遵守 `AGENTS.md`、提交前通过 `pnpm run check`，PR 标题以 `[<ISSUE-ID>]` 开头（如 `[P-2] docs: ...`，**大小写不敏感匹配** `^\[[A-Za-z][A-Za-z0-9]*-\d+\]`，用于兜底关联），PR 正文必须包含 `Closes <ISSUE-ID>`。

### 4.4 崩溃恢复、幂等与失败熔断

队列必须容忍“状态已改、会话未建”或“会话已建、状态未同步”的中间态，避免 4.2 守卫把队列永久冻结。

**幂等运行标记**：每次放行前先原子写入 `/opt/openhands/queue-state.json`（先写临时文件再 `os.replace`），字段至少包含 `issue_uuid`、`issue_id`、`branch`、`started_at`、`session_id`（创建会话后回填）、`phase`（`claimed` → `session_created`）。每轮 tick 在检查 4.2 守卫**之前**先做一次 reconcile：

1. 读取标记；若 `phase == "claimed"` 且距 `started_at` 未超过宽限期（建议 10 分钟），视为“上一轮正在启动”，本轮直接 `return`，**不要**因为看到 `In Progress` 就判定永久冻结。
2. 若 `phase == "claimed"` 且已超过宽限期，说明崩溃发生在“改状态后、建会话前”：脚本可安全地**重试创建会话**（幂等，使用同一 Issue ID 与分支，不重复改状态），成功后回填 `session_id` 并置 `session_created`；重试仍失败则进入下方熔断。
3. 若 `phase == "session_created"`，用 OpenHands API 查询该会话是否仍存活：存活则继续等待；已结束且无 PR 则进入熔断；会话丢失则按第 2 条重试一次。
4. 未找到标记但发现 `In Progress` / `In Review` 的 Issue：视为外部或人工操作，按 4.2 正常冻结，不做自动回退，避免抢占人工正在处理的任务。

**失败熔断**（会话进入 `error`，或会话结束超过 10 分钟仍未创建对应 open PR）：
- 自动在对应 Linear Issue 下评论报错摘要（包含 `issue_id`、分支、会话 ID 与失败阶段）；
- 为该 Issue 添加 `needs-human` 标签并保持 `In Progress`（不自动回退 `Todo`），队列原地冻结等待人工介入；
- 熔断后**不要自动重试**，否则会在同一坏任务上反复烧钱。

**人工恢复路径**（解冻队列的唯一方式）：
1. 查看 Issue 评论 / 会话日志定位原因，必要时在 OpenHands 控制台手动续跑或本地修复；
2. 确认无残留会话与半成品分支后，删除 `needs-human` 标签，并把 Issue 回退到 `Todo`（或保留 `In Progress` 并手动绑定新会话）；
3. 删除 `/opt/openhands/queue-state.json`（或将其 `phase` 重置），下一轮 tick 会自动重新领取；若你选择继续原会话，则回填 `session_id` 并置 `session_created` 后不要再重置状态。
4. 若 Issue 已完成，直接把状态置 `Done` 并移除 `needs-human` 与标记文件即可。

### 4.5 最小可运行参考实现（需自行落地到 `/opt/openhands`）

以下片段仅为**接口契约的最小示意**，帮助你把上面的规格落地；它们不存在于本仓库，请自行创建并按需完善（例如补全 GraphQL 查询、错误重试与日志）。所有密钥统一从 `/opt/openhands/.env` 读取，不要写进代码或仓库。

除 `LINEAR_API_KEY` / `GITHUB_WEBHOOK_SECRET` 外，`.env` 还需提供 `LINEAR_PROJECT_ID`、`LINEAR_IN_PROGRESS_STATE_ID`、`LINEAR_DONE_STATE_ID`（均为 Linear 的 UUID，可在 Project / Workflow 设置或 GraphQL 查询中获取）。**`issue_id` 与 `issue_uuid` 是两个不同字段**：`issue_id` 是可读标识（如 `P-2`，用于分支名、PR 标题、日志），`issue_uuid` 是 GraphQL mutation 所需的 UUID。

**① `linear-queue.py` 主循环骨架**（含守卫、`issue_id` 定义、GraphQL `errors` 处理与幂等标记）：

```python
#!/usr/bin/env python3
import json, os, re, subprocess, time, urllib.request

LINEAR_API_KEY = os.environ["LINEAR_API_KEY"]          # 原样放入 Authorization，勿加 "Bearer "
LINEAR_PROJECT_ID = os.environ["LINEAR_PROJECT_ID"]
OPENHANDS_API = "http://127.0.0.1:3000/api/conversations"
STATE_PATH = "/opt/openhands/queue-state.json"
GRACE_SECONDS = 600
TERMINAL = {"completed", "canceled", "duplicate"}
BRANCH_RE = re.compile(r"^openhands/([A-Za-z][A-Za-z0-9]*-\d+)$", re.IGNORECASE)


class GraphQLError(RuntimeError):
    pass


def graphql(query: str, variables: dict) -> dict:
    req = urllib.request.Request(
        "https://api.linear.app/graphql",
        data=json.dumps({"query": query, "variables": variables}).encode(),
        headers={"Authorization": LINEAR_API_KEY, "Content-Type": "application/json"},
    )
    with urllib.request.urlopen(req, timeout=30) as resp:
        payload = json.load(resp)
    if payload.get("errors"):
        # 必须显式失败：否则错误会被当成正常数据，导致错误的状态流转
        raise GraphQLError(json.dumps(payload["errors"], ensure_ascii=False))
    return payload["data"]


def issue_id_from_branch(branch: str | None) -> str | None:
    match = BRANCH_RE.fullmatch(branch or "")
    return match.group(1).upper() if match else None


def load_state() -> dict:
    try:
        with open(STATE_PATH, encoding="utf-8") as fh:
            return json.load(fh)
    except FileNotFoundError:
        return {}


def save_state(state: dict) -> None:
    tmp = f"{STATE_PATH}.tmp"
    with open(tmp, "w", encoding="utf-8") as fh:
        json.dump(state, fh)
    os.replace(tmp, STATE_PATH)  # 原子替换，避免半截 JSON


def reconcile(state: dict) -> bool:
    """返回 False 表示本轮应直接退出；True 表示可以继续领取新任务。"""
    if not state:
        return True
    phase = state.get("phase")
    if phase == "claimed":
        if time.time() - state.get("started_at", 0) < GRACE_SECONDS:
            return False  # 上一轮仍在启动，避免把 In Progress 误判为永久冻结
        # 崩溃发生在“改状态后、建会话前”：幂等重试创建会话，不重复改状态
        try:
            session_id = create_openhands_session(state["issue_id"], state["branch"])
        except Exception as exc:  # 重试仍失败则熔断，不无限重试
            trip_breaker(state, f"session create retry failed: {exc}")
            return False
        state.update(phase="session_created", session_id=session_id)
        save_state(state)
        return False
    if phase == "session_created":
        status = openhands_session_status(state["session_id"])
        if status in {"starting", "running", "waiting"}:
            return False
        if status == "error":
            trip_breaker(state, "OpenHands session error")
            return False
        if not has_open_pr(state["branch"]):
            trip_breaker(state, f"session ended without PR (status={status})")
            return False
        # 会话已结束且已有 open PR：清标记，交给 4.2 守卫自然冻结到 PR 合并
        os.remove(STATE_PATH)
        return False
    return True


def has_open_pr(branch: str) -> bool:
    result = subprocess.run(
        ["gh", "pr", "list", "--state", "open", "--head", branch, "--json", "number"],
        check=True, capture_output=True, text=True,
    )
    return json.loads(result.stdout or "[]") != []


def openhands_session_status(session_id: str) -> str:
    with urllib.request.urlopen(f"{OPENHANDS_API}/{session_id}", timeout=30) as resp:
        return json.load(resp).get("status", "unknown")


def trip_breaker(state: dict, reason: str) -> None:
    # 在 Issue 下评论、加 needs-human 标签并保持 In Progress，等待人工按 4.4 恢复
    graphql(
        """mutation($issueId: String!, $body: String!) {
             commentCreate(input: {issueId: $issueId, body: $body}) { success }
           }""",
        {"issueId": state["issue_uuid"],
         "body": f"Queue halted: {reason}; issue={state['issue_id']}; branch={state['branch']}; "
                 f"session={state.get('session_id')}; phase={state.get('phase')}"},
    )
    graphql(
        """mutation($issueId: String!, $labelId: String!) {
             issueAddLabel(id: $issueId, labelId: $labelId) { success }
           }""",
        {"issueId": state["issue_uuid"], "labelId": os.environ["LINEAR_NEEDS_HUMAN_LABEL_ID"]},
    )


def queue_frozen() -> bool:
    data = graphql(
        """query($projectId: ID!) {
             project(id: $projectId) { issues(first: 100) { nodes {
               state { type }
               labels(first: 20) { nodes { name } }
             } } }
           }""",
        {"projectId": LINEAR_PROJECT_ID},
    )
    for issue in data["project"]["issues"]["nodes"]:
        if issue["state"]["type"] == "started":
            return True
        labels = {label["name"] for label in issue["labels"]["nodes"]}
        if "needs-human" in labels and issue["state"]["type"] not in TERMINAL:
            return True
    open_prs = subprocess.run(
        ["gh", "pr", "list", "--state", "open", "--json", "number"],
        check=True, capture_output=True, text=True,
    )
    return json.loads(open_prs.stdout or "[]") != []


def claim_next_issue() -> tuple[str, str] | None:
    data = graphql(
        """query($projectId: ID!) {
             project(id: $projectId) { issues(first: 100) { nodes {
               id identifier description state { type }
               inverseRelations(first: 20) { nodes {
                 type
                 issue { state { type } }
               } }
             } } }
           }""",
        {"projectId": LINEAR_PROJECT_ID},
    )
    candidates = []
    for issue in data["project"]["issues"]["nodes"]:
        if issue["state"]["type"] != "unstarted":
            continue
        blockers = [rel["issue"]["state"]["type"] for rel in issue["inverseRelations"]["nodes"]
                    if rel["type"] == "blocks"]
        if any(status not in TERMINAL for status in blockers):
            continue
        order = (issue["description"] or "").splitlines()[:1]
        candidates.append((order[0] if order else "", issue))
    if not candidates:
        return None
    _, issue = sorted(candidates, key=lambda item: item[0])[0]
    return issue["id"], issue["identifier"]


def create_openhands_session(issue_id: str, branch: str) -> str:
    # 请求体按你的 OpenHands 部署实际字段填写；必须返回会话 ID
    raise NotImplementedError


def main() -> None:
    state = load_state()
    if not reconcile(state):
        return
    if queue_frozen():
        return  # 4.2 任一守卫命中：冻结队列
    claimed = claim_next_issue()
    if claimed is None:
        return
    issue_uuid, issue_id = claimed
    branch = f"openhands/{issue_id}"
    state = {"issue_uuid": issue_uuid, "issue_id": issue_id, "branch": branch,
             "phase": "claimed", "started_at": time.time()}
    save_state(state)  # 先落标记，再改状态，保证崩溃后可 reconcile
    graphql(
        """mutation($id: String!, $stateId: String!) {
             issueUpdate(id: $id, input: {stateId: $stateId}) { success }
           }""",
        {"id": issue_uuid, "stateId": os.environ["LINEAR_IN_PROGRESS_STATE_ID"]},
    )
    subprocess.run(["git", "fetch", "origin"], check=True)
    subprocess.run(["git", "checkout", "-B", branch, "origin/main"], check=True)
    state.update(phase="session_created", session_id=create_openhands_session(issue_id, branch))
    save_state(state)


if __name__ == "__main__":
    main()
```

**② `openhands-linear-queue.timer` + `openhands-linear-queue.service`**（`flock` 独占 + 最小权限加固）：

```ini
# /etc/systemd/system/openhands-linear-queue.service
[Unit]
Description=OpenHands Linear single-flight queue tick
After=network-online.target
Wants=network-online.target

[Service]
Type=oneshot
# 必须用拥有 /opt/openhands、仓库 workspace 与 docker 权限的账号运行，
# 不要用 root；创建方式见下方安装步骤
User=openhands
Group=openhands
WorkingDirectory=/opt/openhands/workspace
EnvironmentFile=/opt/openhands/.env
# 会话需要调用本机 OpenHands 与 docker，故保留默认网络；其余按最小权限收紧
NoNewPrivileges=true
PrivateTmp=true
ProtectSystem=strict
ProtectHome=true
ProtectKernelTunables=true
ProtectKernelModules=true
ProtectControlGroups=true
RestrictSUIDSGID=true
LockPersonality=true
ReadWritePaths=/opt/openhands/workspace /opt/openhands
ExecStart=/usr/bin/flock -n /opt/openhands/linear-queue.lock /usr/bin/env python3 /opt/openhands/linear-queue.py

# /etc/systemd/system/openhands-linear-queue.timer
[Unit]
Description=Run OpenHands Linear queue every 2 minutes

[Timer]
OnBootSec=2min
OnUnitActiveSec=2min
Unit=openhands-linear-queue.service

[Install]
WantedBy=timers.target
```

> 只有 **timer** 需要 `[Install]`（由 `systemctl enable` 写入 `timers.target.wants`）；`oneshot` service 由 timer 触发，不需要也不应 `systemctl enable openhands-linear-queue.service`。`flock -n` 在上一轮未结束时立即退出，配合 timer 不会堆积。

安装步骤（含运行用户与目录权限）：

```bash
# 1) 创建专用运行账号（若已存在可跳过），加入 docker 组以便驱动 OpenHands 容器
sudo useradd --system --create-home --shell /usr/sbin/nologin openhands || true
sudo usermod -aG docker openhands

# 2) 目录与密钥归属：仓库工作区与 .env 均归运行账号所有，且 .env 仅该账号可读
sudo mkdir -p /opt/openhands/workspace
sudo chown -R openhands:openhands /opt/openhands/workspace /opt/openhands/.env
sudo chmod 600 /opt/openhands/.env

# 3) 安装并启用 timer（不要 enable service）
sudo cp openhands-linear-queue.service openhands-linear-queue.timer /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable --now openhands-linear-queue.timer
systemctl list-timers openhands-linear-queue.timer   # 确认 next 时间
journalctl -u openhands-linear-queue.service -n 50   # 排查权限/路径错误
```

> 若 `openhands` 账号与 OpenHands 容器内 `SANDBOX_USER_ID` 不一致，会出现 workspace 文件属主冲突；请让二者对齐（或把 `SANDBOX_USER_ID` 设为该账号的 `id -u`）。

**③ `linear-merge-handler.py` + 本地 PR Webhook 接收端**（必须鉴权）：

- GitHub Webhook 指向你的接收端（例如 `http://127.0.0.1:9090/github-webhook`，**只监听 `127.0.0.1` 或内网网卡，不要暴露公网**）；在 GitHub 仓库 `Settings → Webhooks` 中把 **Secret** 设为随机值，与 `/opt/openhands/.env` 里的 `GITHUB_WEBHOOK_SECRET` 一致。
- 接收端在解析前必须校验 `X-Hub-Signature-256`（对**原始请求体**计算 `sha256=` + HMAC-SHA256，使用 `hmac.compare_digest` 做常量时间比较），校验失败直接返回 `401`，不得触发任何队列操作。
- 校验通过且 `pull_request.closed && merged == true` 时，按 4.1 的 30 秒等待 → 补调 `Done` → 触发下一轮 `linear-queue.py`。
- **Secret 轮换**：在 GitHub Webhook 设置里重新生成 Secret，同步更新 `/opt/openhands/.env` 并 `sudo systemctl restart` 接收端；轮换期间旧 Secret 立即失效，避免长期复用。

参考实现（标准库，无第三方依赖；含常量时间 HMAC 校验、原始 body、`401` 与分支解析）：

```python
#!/usr/bin/env python3
# /opt/openhands/linear-merge-handler.py
import hashlib, hmac, json, os, re, subprocess, time
import urllib.request
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

WEBHOOK_SECRET = os.environ["GITHUB_WEBHOOK_SECRET"].encode()
LINEAR_API_KEY = os.environ["LINEAR_API_KEY"]
BRANCH_RE = re.compile(r"^openhands/([A-Za-z][A-Za-z0-9]*-\d+)$", re.IGNORECASE)


def verify_signature(raw_body: bytes, header: str | None) -> bool:
    if not header or not header.startswith("sha256="):
        return False
    expected = hmac.new(WEBHOOK_SECRET, raw_body, hashlib.sha256).hexdigest()
    return hmac.compare_digest(f"sha256={expected}", header)


def linear_issue_uuid(identifier: str) -> str:
    query = "query($id: String!) { issue(id: $id) { id } }"
    req = urllib.request.Request(
        "https://api.linear.app/graphql",
        data=json.dumps({"query": query, "variables": {"id": identifier}}).encode(),
        headers={"Authorization": LINEAR_API_KEY, "Content-Type": "application/json"},
    )
    with urllib.request.urlopen(req, timeout=30) as resp:
        payload = json.load(resp)
    if payload.get("errors"):
        raise RuntimeError(payload["errors"])
    return payload["data"]["issue"]["id"]


def mark_done(issue_id: str) -> None:
    query = """mutation($id: String!, $stateId: String!) {
        issueUpdate(id: $id, input: {stateId: $stateId}) { success }
    }"""
    req = urllib.request.Request(
        "https://api.linear.app/graphql",
        data=json.dumps({"query": query, "variables": {
            "id": linear_issue_uuid(issue_id),
            "stateId": os.environ["LINEAR_DONE_STATE_ID"]}}).encode(),
        headers={"Authorization": LINEAR_API_KEY, "Content-Type": "application/json"},
    )
    with urllib.request.urlopen(req, timeout=30) as resp:
        payload = json.load(resp)
    if payload.get("errors"):
        raise RuntimeError(payload["errors"])


class Handler(BaseHTTPRequestHandler):
    def do_POST(self) -> None:
        if self.path != "/github-webhook":
            self.send_response(404)
            self.end_headers()
            return
        raw = self.rfile.read(int(self.headers.get("Content-Length", "0")))
        if not verify_signature(raw, self.headers.get("X-Hub-Signature-256")):
            self.send_response(401)  # 鉴权失败：不解析、不触发任何队列操作
            self.end_headers()
            self.wfile.write(b"invalid signature")
            return
        event = self.headers.get("X-GitHub-Event")
        payload = json.loads(raw)
        pr = payload.get("pull_request") or {}
        branch = (pr.get("head") or {}).get("ref")
        match = BRANCH_RE.fullmatch(branch or "")
        if event == "pull_request" and payload.get("action") == "closed" and pr.get("merged") and match:
            self.send_response(202)
            self.end_headers()
            time.sleep(30)  # 等 Linear-GitHub 原生同步
            issue_id = match.group(1).upper()
            try:
                mark_done(issue_id)
            finally:
                subprocess.run(["/usr/bin/flock", "-n", "/opt/openhands/linear-queue.lock",
                                "/usr/bin/env", "python3", "/opt/openhands/linear-queue.py"],
                               check=False)
            return
        self.send_response(204)
        self.end_headers()

    def log_message(self, *args) -> None:  # 避免把签名头/路径写入访问日志
        pass


if __name__ == "__main__":
    # 只监听回环地址，杜绝公网直接访问
    ThreadingHTTPServer(("127.0.0.1", 9090), Handler).serve_forever()
```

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
