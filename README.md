# dsh-turn-notify

DeepSeek Harness（DSH）插件：一轮任务完成、需要批准或有待回答的问题时，发一条**系统桌面通知**。风格参考 ChatGPT / Codex 桌面端——标题是最后一条助手回复，正文是 `DSH finished a turn.`。

> System desktop notifications for DeepSeek Harness turns: the last assistant reply as the title, "DSH finished a turn." as the body, plus approval and question alerts. Click a notification to jump back to the session.

只发系统通知：没有应用内横幅、没有提示音、没有通知内嵌回复框（原因见[常见问题](#常见问题)）。

## 效果

| 事件 | 标题 | 正文 |
|---|---|---|
| 任务完成 | 最后一条助手回复（压缩空白，截断 100 字符；读不到时用会话标题） | `DSH finished a turn.`（中文界面：DSH 本轮任务已完成。） |
| 任务失败 | 会话标题 | `Turn failed: …` 或 `DSH turn failed.` |
| 需要批准 | `DSH` | `Approval requested: <工具名>: <原因>`（原因截断 200 字符） |
| 提问 / 计划确认 | `DSH` | `Question: <问题>` / `Plan ready for review: <问题>`（问题截断 30 字符） |

- 点击通知：聚焦 DSH 窗口并打开对应会话。
- 默认「总是」提醒；可改为「仅在窗口失焦时」。
- 子代理（subagent）会话不提醒。
- 连续排队执行的任务逐轮提醒，同一轮只提醒一次。

## 环境要求

- DSH `0.3.0-rc.2` 及以上（`engines.dsh`）。
- 已在 Windows 桌面版验证。Web 版走浏览器通知，理论可用，未验证。

## 安装

### 方式一：本地目录（已验证）

1. 把整个插件目录放到本机任意位置（目录里要有 `package.json`）。
2. 打开 DSH 的「插件」页 →「添加插件」，选择该目录。
3. 安装后确认插件行 `dsh-turn-notify` 处于启用状态。

### 方式二：GitHub 仓库

插件管理器的安装地址支持 git 仓库（`github:owner/repo` 或仓库 URL），在「添加插件」里填入即可。如果你的版本界面不接受仓库地址，用方式一。

### 方式三：npm

如果这个包发布到了 npm，在「添加插件」里填包名 `dsh-turn-notify`。

## 使用

打开 **设置 → 通用 → 通知 → 任务完成系统通知**：

- **启用提醒通知**：总开关。
- **提醒时机**：任务完成 / 需要批准 / 提问。
- **触发条件**：总是 / 仅在窗口失焦时。
- **发送测试通知**：立即发一条测试通知。
- **诊断**：最近一次完成信号的处理结果。

配置保存在当前 DSH profile 的设置文档里，随 profile 持久化，修改即时生效。

## 验证

1. 安装后刷新一次 DSH 页面。
2. 在设置里点「发送测试通知」。
3. 让任意会话跑完一轮，按 Win+N 打开通知中心，应能看到 DSH 的通知；点击它会回到对应会话。
4. 看设置里的诊断行：
   - `通知已创建` + `浏览器已确认显示`：通知已交给系统；
   - `已抑制：窗口处于聚焦状态`：触发条件是「仅在窗口失焦时」；
   - `已抑制：该事件未启用` / `已抑制：总开关已关闭`：对应开关没开；
   - `尚未收到显示确认`：通知对象已创建，但系统没有确认显示，先看通知中心。

## 常见问题

### 没有横幅弹出

Windows 开了勿扰模式，或前台是全屏应用时，系统对**所有应用**都只把通知收进通知中心，不弹横幅。按 Win+N 查看；关闭勿扰或退出全屏后横幅恢复。

### 诊断显示「通知已创建」，通知中心里却没有

看诊断里的「标签长度」。Windows 的 Toast 标签上限是 64 字符，平台会在前面拼上页面来源（`n#<origin>#`）；**超长的标签会被系统直接拒收，而且这个失败不会回到页面**。本插件把标签固定在 16 字符以内；二次开发时不要把会话 ID、时间戳拼进标签。

### 窗口在前台时不提醒

触发条件选了「仅在窗口失焦时」，改成「总是」。

### 没有通知内嵌回复框

插件发系统通知只能走渲染进程的 Web Notification API，它只有标题和正文。ChatGPT / Codex 那种「输入框 + Reply」是应用主进程用原生通知接口创建的；DSH 的插件 Host 是独立的 Node 子进程，拿不到 Electron 通知接口，预加载桥也没有通知通道。

### 没有任何页面打开时不提醒

通知由当前打开的 DSH 客户端页面发出。

## 配置

设置里的选项也可以直接在 profile 的 `cordis.patch.yml` 里覆盖该行：

```yaml
- id: turn-notify
  name: dsh-turn-notify
  config:
    enabled: true
    turnComplete: true
    approval: true
    question: true
    condition: always   # 或 unfocused
```

| 字段 | 默认值 | 说明 |
|---|---|---|
| `enabled` | `true` | 总开关 |
| `turnComplete` | `true` | 任务完成时提醒 |
| `approval` | `true` | 工具调用等待批准时提醒 |
| `question` | `true` | 模型提问或请求计划确认时提醒 |
| `condition` | `always` | `always` 总是提醒；`unfocused` 仅在窗口失焦时提醒 |

## 卸载

在「插件」页里移除 `dsh-turn-notify` 这个 bundle。

## 目录结构

```
dsh-turn-notify/
├─ package.json          # 包清单：bundle patch、client 入口、engines.dsh
├─ cordis.patch.yml      # 挂载声明（插入 turn-notify 行）
├─ index.js              # Host 半边：Config schema + 设置文档注册
├─ client.js             # Client 半边：完成信号检测、系统通知、设置行
├─ locale/               # 插件标题与描述（en / zh）
├─ icon.svg              # 插件图标
├─ test/smoke.mjs        # 无浏览器冒烟测试：node test/smoke.mjs
└─ README.md
```

## 实现说明

- 完成信号有两个：会话运行状态由运行变为空闲；本页保留的会话事件流里追加了 `turn/end`。两者同一轮 2 秒内只提醒一次。
- 通知在信号的**同一个回调里同步创建**，不经过定时器或异步等待；标题直接读内存里的会话事件窗口，会话未在本页加载时回退为会话标题。
- 标签固定在 16 字符以内（见常见问题）。
- 诊断记录 `show` / `error` 事件和标签长度。
- 改完代码后：在「插件」页对该行点一次启用（或重启 DSH）重新加载。

## 许可

仓库未附带许可证；公开发布前请按需要添加 `LICENSE`。
