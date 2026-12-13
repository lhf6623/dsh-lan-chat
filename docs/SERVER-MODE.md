# 服务端模式（Hub + 浏览器）设计

> 目标：一台常开机器装 DSH + 本插件，同事用浏览器打开地址就能聊天、传文件；聊天记录和文件不落服务器盘。

## 1. 总体架构

```
同事浏览器 / 手机
  │  HTTP + SSE（同源 /api/chat/*）
  ▼
HubServer（插件 Host 半边，0.0.0.0:<port>）
  ├─ /                 静态聊天页（web/，无构建）
  ├─ /api/chat/*       加入、状态、发消息、SSE、WebRTC 信令
  └─ 不写任何聊天/文件内容到磁盘

服务器机上的 DSH（只本机 127.0.0.1）
  └─ /api/lan/*        管理面：状态、启动、停止、重启、配置、日志
```

## 2. 存储策略（核心约束）

### 聊天消息
- 服务器：**只放内存**，环形缓冲最近 200 条，仅用于重连补发和刚加入的客户端看最近上下文；进程重启即清空。
- 浏览器：IndexedDB 保存本机聊天记录（按消息 id 去重），刷新/重启服务器后仍能看到自己的历史。
- 新加入/换设备：只能看到加入之后的消息 + 服务器内存里最近 200 条；**不做跨设备同步**。
- 服务器日志：不记录消息正文，只记录连接数、启停、错误。

### 文件
- 优先走 **WebRTC DataChannel 浏览器直传**：文件字节不经过 Hub，Hub 只转发 SDP/ICE/文件报价信令。
- 直连失败（常见于手机/企业 WiFi/AP 隔离）时自动改用 **Hub 内存中转**：文件只放在 Hub 内存，不写磁盘，有单文件、总内存和 TTL 上限；也可以用 `?relay=1` 强制中转。
- 发送方和接收方都必须在线，且发送方页面要一直开着直到传完。
- 接收方保存到本机（File System Access API 或浏览器下载）；浏览器 IndexedDB 只存文件元数据（名字、大小、方向、时间、状态），不存文件字节。
- 注意：局域网 `http://IP` 下 Chrome 不提供 File System Access API，接收端只能先收进内存再 Blob 下载；默认上限 64MB，可在设置里调大但会吃内存。
- 如果 WebRTC 因网络策略失败：自动改用 Hub 内存中转（不落盘），因此接受方需要能访问 Hub；服务器会短暂经手文件字节。

### 不落盘检查
- `$DSH_HOME/lan/` 只允许出现 `identity.json`、`settings.json`、可选日志；不允许 `messages.json`、`inbox/`、`uploads/` 等。
- 自测脚本会在临时 `DSH_HOME` 下跑完聊天/信令，并断言没有内容文件。

## 3. 数据模型

```js
client  = { id, name, ip, joinedAt, lastSeen }
message = { id, seq, at, kind: 'text', from: { id, name }, text }
signal  = { id, from, to, data }   // 只在内存里路由，不保存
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

### 管理面（DSH 同源 `/api/lan/*`，只允许本机）
| 方法 | 路径 | 说明 |
|---|---|---|
| GET | `/api/lan/service` | `{ ok, service }`：running/port/urls/clients/logs |
| POST | `/api/lan/service` | `{ action: 'start'|'stop'|'restart' }` |
| GET | `/api/lan/settings` | 公开配置 |
| POST | `/api/lan/settings` | `{ port, autoStart, roomName, maxClients }` |
| GET | `/api/lan/events` | SSE：service 状态和日志 |

## 5. 安全边界
- 管理面只在 DSH webServer 的同源路由上，靠 loopback fence；**不暴露到 LAN**。
- LAN 面只暴露静态页 + `/api/chat/*`；不暴露 DSH 的 `/api`、文件、终端、会话。
- 校验 Host（只接受 IP、localhost、`*.local`）和 Origin（同源）；拒绝 `Sec-Fetch-Site: cross-site`。
- 消息长度上限 4000 字符；信号 64KB；客户端数上限 100；每客户端限速。
- 静态文件白名单；`textContent` 渲染；CSP `default-src 'self'`。
- cookie：`HttpOnly`、`SameSite=Lax`、`Path=/`；名字只存内存。
- 不记录消息正文和文件名到日志。

## 6. WebRTC 文件传输流程
1. 发送方选文件 → 向目标（单人/所有在线）发 `file-offer`。
2. 接收方点“接收” → 发 `file-accept`；若支持 File System Access API，先在用户手势里选保存位置。
3. 发送方建 `RTCPeerConnection`（`iceServers: []`，局域网直连），建 DataChannel；offer/answer/ICE 走 Hub 信令。
4. DataChannel open 后，发送方按 32KB 分片发；`bufferedAmount` 高时等待 `bufferedamountlow`。
5. 接收方写入磁盘或 Blob；完成后发 `file-complete`。
6. 任一方取消/断线 → 关闭 PC，发 `file-cancel`。

限制：接收方必须在线；发送方页面必须开着；不支持断点续传；大文件在无 File System Access API 的浏览器上受内存限制。

## 7. DSH 配置面板
- 顶部会话 View 标签：对话 / 轨迹 / 统计 之后的「局域网聊天服务」标签；不再注册右下角悬浮胶囊。
- “服务”页：运行状态、端口、访问地址（复制/打开）、启动/停止/重启、在线客户端、最近日志。
 - “服务”页的访问地址带二维码，方便手机扫码；另有复制/打开按钮。
- “设置”页：端口、房间名、自动启动、最大客户端数；改端口后提示重启。
- 不显示聊天内容。

## 8. 里程碑
| 阶段 | 内容 | 验收 | 状态 |
|---|---|---|---|
| M1 | Hub + 浏览器文字聊天 + 本地 IndexedDB + 管理面板启停 | 两台浏览器能聊天；服务器重启后本地历史还在；`$DSH_HOME/lan` 无内容文件 | ✅ |
| M2 | WebRTC 文件直传（单人/群发在线） | 两台浏览器传文件，进度/完成/拒绝/取消正常 | ✅ |
| M3 | 群发文件、重连、日志、文档 | 多人同时接收；断线重连；使用说明 | ✅（口令待做） |

## 9. 已知限制
- 服务器机必须常开且 DSH 运行；后续可加独立 `bin/hub.mjs`。
- 浏览器直传依赖 WebRTC；企业网络禁 UDP 时可能失败，需要 TURN 或后续内存中转。
- **实测（Chrome，`http://192.168.x.x`）**：`RTCPeerConnection` / `RTCDataChannel` / `EventSource` / `IndexedDB` 可用；
  但 `crypto.randomUUID`、`crypto.subtle`、`showSaveFilePicker`、`navigator.clipboard` 不可用。
  所以文件接收端通常只能 Blob 下载，默认上限 64MB；客户端 ID 需要 fallback，不做哈希。
- 摄像头/屏幕采集需要 HTTPS；v1 不做。
- 无账号体系；同网段知道地址即可加入（后续可选口令）。
