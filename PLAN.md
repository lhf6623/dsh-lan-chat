# dsh-lan-chat（局域网聊天）：方案

> 一句话：一台常开的电脑装 DeepSeek Harness + 本插件做 Hub，同事用浏览器打开地址就能聊天、传文件；
> 聊天记录只存在各自浏览器，文件走 WebRTC 直传，服务器不落内容。

状态：**服务端模式改造中**。原 P2P 版本（每台机器都装插件）已放弃——同事不会为了聊天去装 DSH。
详细接口/存储/安全设计见 [docs/SERVER-MODE.md](docs/SERVER-MODE.md)。

---

## 1. 为什么改成 Hub + 浏览器

原 P2P 方案的前提是“每个同事都装 DSH + 插件”，这对非开发同事不成立。改成：

| 角色 | 需要装什么 | 做什么 |
|---|---|---|
| 服务器机 | DSH + 本插件 | 起 Hub，管理服务；可选自己用浏览器聊天 |
| 同事 | 什么都不装 | 浏览器打开 `http://服务器IP:47110`，填昵称即可 |

这样把安装成本从 N 台机器降到 1 台，手机/平板也能直接用。

**不能做的事**：不要把 DSH GUI（65380）暴露到局域网。那等于把 agent、终端、文件、会话交给同事；
所以 Hub 必须是独立端口上的最小聊天页 + 受限 API。

## 2. 架构

```
同事浏览器 / 手机
  │ HTTP + SSE（/api/chat/*）
  ▼
HubServer（插件 Host 半边，0.0.0.0:47110）
  ├─ /                 静态聊天页（web/，无构建）
  ├─ /api/chat/*       加入、状态、发消息、SSE、WebRTC 信令
  └─ 不写聊天/文件内容到磁盘

服务器机 DSH（127.0.0.1）
  └─ /api/lan/*        管理面：状态、启动、停止、重启、配置、日志
```

- 不用 UDP 发现，不用 P2P 节点协议；同事只需要能访问 Hub。
- 不用 WebSocket：聊天/信令走 SSE + POST，足够且好调试。
- 文件走 WebRTC DataChannel；Hub 只转发 SDP/ICE/文件报价。

## 3. 存储（核心约束）

| 数据 | 服务器 | 浏览器 |
|---|---|---|
| 聊天消息 | 只在内存，最近 200 条，重启即清空 | IndexedDB 持久化，按 id 去重 |
| 文件内容 | 不经过/不保存（WebRTC 直传） | 接收方直接保存到本机；IndexedDB 只存元数据 |
| 在线状态 | 内存 | 无 |
| 配置 | `$DSH_HOME/lan/settings.json` | 昵称存 localStorage |
| 日志 | 内存最近 200 条，不含正文 | 无 |

`$DSH_HOME/lan/` 只允许 `identity.json`、`settings.json`；不出现 `messages.json`、`inbox/`、`uploads/`。

## 4. 目录结构

```
dsh-lan-chat/
├── package.json           # bundle + dsh.client 声明 + files(含 web/)
├── cordis.patch.yml       # 插入 Host 行（port/autoStart/roomName/maxClients/maxFileBytes）
├── index.js               # DSH 适配：HubService 生命周期 + /api/lan/* 管理路由
├── src/host/
│   ├── constants.js       # 端口、消息/信令上限、TTL
│   ├── store.js           # 身份与配置（不存内容）
│   ├── http.js            # JSON/cookie/Host-Origin 围栏/SSE/MIME
│   ├── chat-room.js       # 内存房间：客户端、最近消息、信令路由
│   ├── hub-server.js      # 0.0.0.0 HTTP：静态页 + /api/chat/*
│   └── service.js         # 启动/停止/重启、状态、日志
├── client.js              # DSH 浏览器半边：服务管理面板
├── web/                   # 同事浏览器聊天页（原生 ES modules，无构建）
├── locale/{en,zh}.json
├── docs/{DETAIL.md,SERVER-MODE.md}
├── scripts/smoke.mjs      # Hub 自测（无需浏览器）
└── scripts/client-harness.mjs
```

## 5. 里程碑

| 阶段 | 内容 | 验收 | 状态 |
|---|---|---|---|
| M0 | 方向评估：Hub + 浏览器零安装 | 需求方确认 | ✅ |
| M1 | Hub + 浏览器文字聊天 + IndexedDB + DSH 启停面板 | 两台浏览器能聊天；服务器重启后本地历史还在；`$DSH_HOME/lan` 无内容文件 | ✅ 已完成 |
| M2 | WebRTC 文件直传（单人/群发在线） | 两台浏览器传文件，进度/完成/拒绝/取消正常 | ✅ 已完成 |
| M3 | 群发文件、移动端打磨、可选访问口令 | 多人同时接收；手机可用；口令可后加 | 🟡 部分完成（口令待做） |
| M4 | 可选：HTTPS、二维码、独立 daemon | 不依赖 DSH 常驻 | 待定 |

## 6. 风险与对策

| 风险 | 对策 |
|---|---|
| 服务器机休眠/DSH 退出 | 面板状态提示；用常开机；后续独立 daemon |
| IP 变化 | 面板显示所有网卡地址；路由器 DHCP 保留；后续 mDNS/二维码 |
| 企业 WiFi AP 隔离/禁 UDP | Hub 模式只需访问服务器；P2P 失败自动改用 Hub 内存中转（不落盘） |
| 端口暴露 | 只暴露聊天页 + `/api/chat/*`；Host/Origin 校验；限速；可选口令 |
| 文件直传要求双方在线 | UI 明确提示；不做离线/断点续传（v1） |
| 浏览器兼容 | 原生 SSE/fetch 兼容面广；WebRTC 失败自动转内存中转；大文件依赖 File System Access API |
| DSH 升级 | 只用 `ctx.webServer` / `ctx.connection` / `ctx.effect` / `ctx.locale` / `ctx.slots` |

## 7. 验证

```sh
npm test                 # smoke + 管理面装配 + client 装配
node scripts/smoke.mjs   # Hub：启动/停止/重启、加入、聊天、SSE、信令、围栏、不落盘
node scripts/admin-harness.mjs  # /api/lan 管理面
```

页面侧：启动 Hub，浏览器打开 `http://<本机IP>:<port>`，两台浏览器互发消息/文件；
DSH 面板：启动/停止/重启、复制地址、看在线设备/日志；改端口后按提示重启。

已用真实 Chrome（LAN HTTP，两个隔离 profile）跑通：加入、双向文字、在线数、文件直传、Blob 下载 SHA-256 校验、
拒绝/取消、刷新后本地历史、Hub 停止→重启后自动重连。DSH 面板也已在真实页面验证启停和在线数刷新。

## 8. 已确认的决定

1. 不再要求同事装 DSH；Hub + 浏览器是主模式。
2. 聊天/文件不落服务器盘；聊天本地 IndexedDB，文件 WebRTC 直传。
3. DSH 面板只做服务管理，不显示聊天正文。
4. v1 不做屏幕共享/远程控制；浏览器采集屏幕需要 HTTPS，后续单独立项。
5. 不做账号体系；同网段知道地址即可加入，后续可选访问口令。
