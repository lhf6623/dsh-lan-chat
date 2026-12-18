# 服务端模式（Hub + 浏览器）设计

> 目标：一台常开机器装 DSH + 本插件，同事用浏览器打开地址就能聊天、传文件；主机启用控制密码后，输入该密码即可远程控制这台电脑；聊天记录、文件和画面不落服务器盘。

## 1. 总体架构

```
同事浏览器 / 手机
  │  HTTP + SSE（同源 /api/chat/*）
  ▼
HubServer（插件 Host 半边，0.0.0.0:<port>）
  ├─ /                 静态聊天页（frontend/ 的 React/TS 源码经 Vite 构建到 web/）
  ├─ /api/chat/*       加入、状态、发消息、SSE、WebRTC 信令
  ├─ /api/chat/remote/* 远程控制：状态/密码验证/多屏切换/画面拉帧/键鼠输入/断开
  ├─ UDP <port+1>      极简 STUN（仅 Binding 响应，帮两端拿真实 IP 候选）
  └─ 不写任何聊天/文件内容到磁盘

服务器机上的 DSH（只本机 127.0.0.1）
  └─ /api/lan/*        管理面：状态、启动、停止、重启、配置、日志
```

## 2. 存储策略（核心约束）

### 聊天消息
- 服务器：**只放内存**，环形缓冲最近 200 条，总字符预算 24M（图片消息是 base64 文本，体积大时会淘汰更早的消息），仅用于重连补发和刚加入的客户端看最近上下文；进程重启即清空。
- 浏览器：IndexedDB 保存本机聊天记录（按消息 id 去重），刷新/重启服务器后仍能看到自己的历史。
- 新加入/换设备：只能看到加入之后的消息 + 服务器内存里最近 200 条；**不做跨设备同步**。
- 服务器日志：不记录消息正文，只记录连接数、启停、错误。

### 图片消息
- 图片（PNG / JPEG / GIF / WebP / BMP / AVIF / SVG，原图上限 8MB）在浏览器里转成 base64 data URL，先放进输入区的待发送预览；点发送后作为普通聊天文本经 `/api/chat/send` 广播，可带一段随第一张图片发送的 `caption` 说明文字。不使用文件报价/接收确认/WebRTC，也不要求发送方和接收方同时在线（可随 Hub 内存历史补发）。
- 图片消息文本随普通消息写入各自浏览器的 IndexedDB，刷新后仍能显示；界面上点「下载」才把 data URL 另存成独立文件。接受图片无需确认，但图片最多 8MB。
- 服务器对合法图片 data URL 放宽单条消息长度（`MAX_MESSAGE_BODY_BYTES`），普通文本仍是 4000 字符；非合法 base64 或非白名单 MIME 不享受大消息额度。

### 文件（普通文件）
- 优先走 **WebRTC DataChannel 浏览器直传**：文件字节不经过 Hub，Hub 只转发 SDP/ICE/文件报价信令。
- 直连失败（常见于手机/企业 WiFi/AP 隔离）时自动改用 **Hub 内存中转**：文件只放在 Hub 内存，不写磁盘，有单文件、总内存和 TTL 上限；也可以用 `?relay=1` 强制中转。
- 发送方和接收方都必须在线，且发送方页面要一直开着直到传完。
- 接收方保存到本机（File System Access API 或浏览器下载）；浏览器 IndexedDB 只存文件元数据（名字、大小、方向、时间、状态），不存普通文件字节（图片消息作为文本消息单独保存，见上）。
- 注意：局域网 `http://IP` 下 Chrome 不提供 File System Access API，接收端只能先收进内存再 Blob 下载；默认上限 64MB，可在设置里调大但会吃内存。
- 如果 WebRTC 因网络策略失败：自动改用 Hub 内存中转（不落盘），因此接受方需要能访问 Hub；服务器会短暂经手文件字节。

### 远程画面和输入
- 只有 Hub 所在 macOS 电脑可被控（MVP）。Host 通过 Swift 助手枚举所有在线显示器（主屏/外接屏、名称、点尺寸、主屏标记）；当前会话选定其中一个 displayId（默认主屏）。Host 调 `screencapture -D <编号>` 取指定屏，缩成宽约 1280 的 JPEG，Hub 内存里只保留最新一帧；结束会话即清空。
- 键鼠事件只在内存输入队列中短暂经过，立即交给本机注入助手；不写盘、不写聊天历史、不记正文日志。
- 远程画面和输入都不持久化，也不进 IndexedDB。

### 不落盘检查
- `$DSH_HOME/lan/` 只允许出现 `identity.json`、`settings.json`、可选日志；不允许 `messages.json`、`inbox/`、`uploads/` 等。
- 自测脚本会在临时 `DSH_HOME` 下跑完聊天/信令，并断言没有内容文件。

## 3. 数据模型

```js
client  = { id, name, ip, joinedAt, lastSeen }
message = { id, seq, at, kind: 'text', from: { id, name }, text, imageName? }  // 图片消息的 text 是 base64 data URL
signal  = { id, from, to, data }   // 只在内存里路由，不保存
remoteSession = { id, clientId, clientName, control: true, startedAt, lastSeenAt, displayId, displayLabel, seq, frame }  // 密码验证通过后直接领取；同一时刻仅一个
display = { id, label, width, height, pixelWidth, pixelHeight, primary }  // 枚举自本机 NSScreen；nativeId 只留在 Host 内
// 远程画面/输入只在内存；管理面状态不含 cookie、帧数据或输入内容。
```

文件信令 `data.type`：
- `file-offer`：`{ transferId, name, size, mime }`
- `file-accept` / `file-reject` / `file-cancel` / `file-complete`
- `webrtc-offer` / `webrtc-answer` / `webrtc-ice`：`{ transferId, sdp | candidate }`

## 4. Hub HTTP API

### 聊天面（局域网，同源）
| 方法 | 路径 | 说明 |
|---|---|---|
| GET | `/` `/app.js` `/app.css` | 静态页面；白名单，禁止目录穿越 |
| GET | `/healthz` | `{ ok, name }` |
| GET | `/api/chat/state` | `{ ok, self, room, clients, messages }`；无 cookie 时 `self:null` |
| POST | `/api/chat/join` | `{ name }`，设置 `lan_client` cookie，返回快照 |
| POST | `/api/chat/send` | `{ text }`，返回 `{ ok, message }` |
| GET | `/api/chat/events` | SSE：`ready` / `message` / `presence` / `signal` / `room` / `error`；`ready` 里含 `limits.maxFileBytes` |
| POST | `/api/chat/signal` | `{ to, data }`，转给目标客户端；不保存 |
| GET | `/api/chat/remote/status` | 自己的远程控制状态：`{ enabled, host, passwordSet, busy, session, displays }`（按当前 client cookie；只返回自己的 session；`busy` 表示已有人控制） |
| POST | `/api/chat/remote/request` | `{ password }`；密码正确直接创建控制会话并返回 `{ session }`；未设 403 `remote-password-unset`、错误 403 `remote-password-wrong`、主机自身 403 `remote-self`、已有他人 409 `remote-busy`、连续失败 429 `remote-password-rate-limited` |
| POST | `/api/chat/remote/leave` | 断开自己的控制会话 |
| POST | `/api/chat/remote/display` | `{ displayId }`，切换当前控制会话的显示器；返回新 session 与 displays；非法 id 400 |
| GET | `/api/chat/remote/screen?after=<seq>` | 长轮询下一张 JPEG（最多约 15 秒；有新帧 200，无新帧 204，响应头 `x-frame-display` 为屏 id）；无会话 403 |
| POST | `/api/chat/remote/input` | `{ events: [...] }` 白名单键鼠/文字事件；只有当前控制会话可用 |

### 管理面（DSH 同源 `/api/lan/*`，只允许本机）
| 方法 | 路径 | 说明 |
|---|---|---|
| GET | `/api/lan/service` | `{ ok, service }`：running/port/urls/clients/logs |
| POST | `/api/lan/service` | `{ action: 'start'|'stop'|'restart' }` |
| GET | `/api/lan/settings` | 公开配置 |
| POST | `/api/lan/settings` | `{ port, autoStart, roomName, maxClients, remoteControl, remotePassword? }`（可只传要改的字段）；`remotePassword` 只写，至少 8 位，响应 `settings.remotePasswordSet`；不回显密码或哈希 |
| GET | `/api/lan/events` | SSE：service 状态和日志（`service.remote` 为远程控制状态） |
| GET | `/api/lan/remote` | `{ ok, remote }`：enabled/supported/platform/passwordSet/active/sessions/displays/permissions/error |
| POST | `/api/lan/remote` | `{ action:'stop' }`（旧 approve/deny 待批准接口已移除） |

## 5. 安全边界
- 管理面只在 DSH webServer 的同源路由上，靠 loopback fence；**不暴露到 LAN**。
- LAN 面只暴露静态页 + `/api/chat/*`；不暴露 DSH 的 `/api`、文件、终端、会话。
- 校验 Host（只接受 IP、localhost、`*.local`）和 Origin（同源）；拒绝 `Sec-Fetch-Site: cross-site`。
- 消息长度上限 4000 字符；信号 64KB；客户端数上限 100；每客户端限速。
- 静态文件白名单；`textContent` 渲染；CSP `default-src 'self'`。
- cookie：`HttpOnly`、`SameSite=Lax`、`Path=/`；名字只存内存。
- 不记录消息正文和文件名到日志。
- 远程控制：`remoteControl` 默认 false；控制密码至少 8 位，随机盐 + `scrypt` 派生值存入 `settings.json`（不回显、不写明文）；公开状态只带 `passwordSet`。密码验证用 `timingSafeEqual`；同一来源地址 60 秒内累计 5 次错误后短暂返回 429。正确密码直接 `claim` 一个控制会话（没有待批准流程）；同一时刻只允许一个会话，第二人即使密码正确也 409 `remote-busy`。只有会话所属 client cookie 可通过；输入按白名单逐项解析并限速 2000 事件/秒；关闭开关、本机停止、观看端离开都会立刻撤销并释放按键；拉帧连接中止后 4 秒宽限内没有新的 `/screen` 或 `/status` 请求（页面刷新会重新拉帧）则撤销；空闲 45 秒也会撤销。
- 远程控制与聊天同用局域网 HTTP，**没有传输加密**；只适合可信局域网。不要跨不可信网络/公网转发；HTTPS 仍是后续事项。

## 6. WebRTC 文件传输流程
1. 发送方选文件 → 向目标（单人/所有在线）发 `file-offer`。
2. 接收方点“接收” → 发 `file-accept`；若支持 File System Access API，先在用户手势里选保存位置。
3. 发送方建 `RTCPeerConnection`（`iceServers: []`，局域网直连），建 DataChannel；offer/answer/ICE 走 Hub 信令。
4. DataChannel open 后，发送方按 32KB 分片发；`bufferedAmount` 高时等待 `bufferedamountlow`。
5. 接收方写入磁盘或 Blob；完成后发 `file-complete`。
6. 任一方取消/断线 → 关闭 PC，发 `file-cancel`。

**直连重试**：第 3 步建连失败（ICE 失败、通道关闭或 12 秒内没连上）时，发送方不会直接转中转，
而是丢弃这条 PeerConnection、用同一份文件重新建一条（等价于手动再发一次），并把 `attempt` +1
写进新的 `webrtc-offer`；接收方收到更高 `attempt` 的 offer 时重建自己的连接。
接收方先发现失败时会发 `p2p-retry` 通知发送方立即重试。只有重试仍失败才转内存中转。
重试仍失败后，同一对设备 5 分钟内的后续文件直接走中转，避免每次都要先等一轮直连失败。

限制：接收方必须在线；发送方页面必须开着；不支持断点续传；大文件在无 File System Access API 的浏览器上受内存限制。
直连只自动重试一次，重试仍失败就走内存中转（服务器会短暂经手文件字节）。

## 7. 远程控制流程（macOS MVP）
1. 管理员在 DSH 面板打开「远程控制 · 本机（macOS）」→「允许远程控制」，并在同一卡片设置至少 8 位的控制密码（只写；面板只显示已设置/未设置）。这个开关默认关闭。
2. 已进入聊天页的浏览器点「远程控制」→ 读取状态：主机自己的浏览器直接显示「当前浏览器就在主机上」；已有人在控制则显示占用；未设置密码则提示去 DSH 设置。其余情况出现控制密码输入框。
3. 访客输入控制密码 → Hub 校验（`scrypt` + 常数时间比较，失败次数限速）→ 正确就直接 `claim` 随机控制会话；同一时刻只允许一个会话，第二个观看者即使密码也正确会得到 409 `remote-busy`。无需本机再点确认。
4. 观看端按 `after=seq` 长轮询画面；Host 采集会话当前 displayId 对应的显示器（默认主屏，`screencapture -D`）、缩放为约 1280 宽 JPEG（质量 45，约 2–4 fps），内存只留最新帧。观看端通过 `POST /api/chat/remote/display` 切屏：Host 清掉旧屏帧继续采新屏，切换前在途的旧屏帧丢弃；旧帧响应带 `x-frame-display` 供前端二次校验。
5. 观看端把 pointer/wheel/key/text 事件按白名单提交；鼠标/滚轮坐标按当前显示器的 CG 坐标范围（bounds）映射；Hub 限速后交给持久 Swift 助手，用 CoreGraphics 的 `CGEvent` 注入。停止/切换屏幕时释放仍按下的键鼠。
6. 管理员点停止、关闭开关、观看端点断开 → 会话立即撤销；页面刷新导致拉帧长轮询中止时留 4 秒宽限，新页面重新拉帧或查状态即可保留同一会话，宽限内没有新请求才撤销；45 秒没有拉帧或输入也会空闲撤销。控制者断开后，排队之外的其他观看者可重新检查状态并输入密码接管。
7. 首次需要在系统设置里给 DeepSeek Harness 授权「屏幕录制」与「辅助功能」；面板显示两项权限与最近错误。Swift 助手按源码哈希编译到系统临时目录，不写用户数据目录。

边界：macOS 可枚举并切换多块显示器（每会话同一时刻显示一块；默认主屏），不做跨屏拼接/镜像；逐帧 JPEG，不是视频编码；不传音频、不做剪贴板/文件互传；不提供浏览器采集屏幕。其他系统/其他电脑作为被控端需要另外的轻量 agent，本期不做。

## 8. DSH 配置面板
- 左侧栏入口：**插件 / 自动化任务 / 代码评审** 之后的「局域网聊天服务」（`sidebar.panellist`, `order: 20`）；同一个 id 注册 `main` keyed slot 成整页面板。已移除会话顶部 View 标签与右下角悬浮胶囊。
- 整页在 `main` 中自行滚动：页头（Direct Line 标记 / 实时 / 返回会话）；服务和设置合并在同一页，不再有顶部的「服务 / 设置」分段 tab。`ctx.layout.selectPanel(null)` 或点击会话返回对话。
- 页面最上方是极简状态条（动态横线表示运行状态）+ 重启（未运行时为启动）；下面一行是访问地址（复制/打开）与远程控制卡并排；紧接着是服务设置；页面最底部是在线客户端与最近日志（同一张活动卡，用分段器切换，人数/日志多时内部滚动）。
- 访问地址带二维码，方便手机扫码；另有复制/打开按钮。
- 「远程控制 · 本机（macOS）」卡片：允许远程控制开关、控制密码设置（已设置/未设置 + 密码框 + 保存反馈）、屏幕录制/辅助功能权限状态、进行中会话（含所在屏幕名称）与停止按钮。
- 同页的“服务设置”：房间名、端口、最大客户端数、自动启动；改端口后提示重启。
- 不显示聊天内容。

## 9. 里程碑
| 阶段 | 内容 | 验收 | 状态 |
|---|---|---|---|
| M1 | Hub + 浏览器文字聊天 + 本地 IndexedDB + 管理面板启停 | 两台浏览器能聊天；服务器重启后本地历史还在；`$DSH_HOME/lan` 无内容文件 | ✅ |
| M2 | WebRTC 文件直传（单人/群发在线） | 两台浏览器传文件，进度/完成/拒绝/取消正常 | ✅ |
| M3 | 群发文件、重连、日志、文档 | 多人同时接收；断线重连；使用说明 | ✅（口令待做） |
| M4 | 文件直连修复：Hub 自带 STUN、自动重试一次、内存中转兜底 | 手机↔电脑文件可传，P2P 失败可回退；不落盘 | ✅ |
| M5 | 远程控制 MVP：Hub 所在 macOS，键鼠控制 | 主机设置控制密码后，输入正确密码直接控制；同一时刻仅一个会话；可随时停止；画面/输入不落盘（M12 改为密码授权，取消逐次批准） | ✅ |
| M6 | 多显示器切换（枚举 NSScreen，按屏采集/映射坐标） | 双屏真实 1280×831↔1280×540 切屏；外接屏鼠标命中中心；刷新保持屏选择；控制会话可切屏 | ✅ |
| M12 | 控制密码授权 + 单一控制者 | 加盐 scrypt 哈希、只写；错误密码拒绝并限速；正确密码直接控制；第二人 409 `remote-busy`；无待批准流程 | ✅ |

## 10. 已知限制
- 服务器机必须常开且 DSH 运行；后续可加独立 `bin/hub.mjs`。
- 浏览器直传依赖 WebRTC；企业网络禁 UDP 时可能失败，会自动重试一次并回退 Hub 内存中转（不落盘）。
- **实测（Chrome，`http://192.168.x.x`）**：`RTCPeerConnection` / `RTCDataChannel` / `EventSource` / `IndexedDB` 可用；
  但 `crypto.randomUUID`、`crypto.subtle`、`showSaveFilePicker`、`navigator.clipboard` 不可用。
  所以文件接收端通常只能 Blob 下载，默认上限 64MB；客户端 ID 需要 fallback，不做哈希。
- 浏览器摄像头/屏幕采集仍不做（LAN HTTP 下被禁）；远程画面由 Host 采集，不依赖浏览器安全上下文。
- 远程控制只支持 macOS（可切换多显示器，默认主屏）且明文局域网 HTTP；未授权/未安装 Xcode Command Line Tools 时注入不可用，面板会显示权限状态与错误。
- 无账号体系；同网段知道地址即可加入（后续可选口令）。
快照（`join` / `state` / SSE `ready`）都带 `ice.stunPort`：浏览器用它拼出
`stun:<页面主机名>:<stunPort>` 传给 `RTCPeerConnection`。STUN 端口默认是聊天端口+1，
被占用时用随机端口；服务停止时一起关闭。
