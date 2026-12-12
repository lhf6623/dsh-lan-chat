# dsh-lan — 局域网协作插件：方案

> 一句话：给 DeepSeek Harness 装一个"局域网"面板，同网段里都装了本插件的同事 DSH 会互相发现，
> 然后聊天、传文件、发截图、看/控对方屏幕，全程不经过外网。

状态：**M1 已实现并装进 profile**（发现 + 在线状态 + 聊天 + 悬浮面板）。
**远程桌面经需求方确认暂不做**，协议里只保留 `screen-*` 事件名占位；下一步是 M2（文件 + 截图）。

---

## 1. 为什么做成 DSH 插件（而不是一个网页）

纯浏览器方案有三个迈不过去的坎：

| 能力 | 纯网页 | DSH 插件 |
|---|---|---|
| 监听端口、UDP 广播发现 | 浏览器不能监听端口，必须另起服务端 | **Host 半边就是 Node 进程**，`node:http` / `node:dgram` 直接开 |
| 截屏、远程看屏幕 | `getDisplayMedia` 要求 HTTPS 安全上下文；局域网 `http://192.168.x.x` 直接被禁 | 调系统命令（macOS `screencapture`、Windows PowerShell、Linux `grim`），无安全上下文限制，还能截 DSH 窗口以外的整个桌面 |
| 注入键鼠（远程控制） | 浏览器无此能力 | Host 可调 `cliclick` / `osascript` / PowerShell `SendInput` / `xdotool` |
| 发本机文件 | 只能用户手动选文件 | 可直接读写任意路径，可存"接收箱"并让系统打开 |

另外做成插件后，UI 直接长在 DSH 里：复用主题变量、明暗切换、国际化、设置页，同事不用为这个再开一个网页。

**前提假设（重要）**：参与聊天的每台机器都开着 DSH 并装了这个插件。只要有一方没有 DSH，就退化成
"给浏览器看的一个普通网页"（M5 再说，见 §8）。

---

## 2. 预研结论（已在当前安装的 DSH 0.2.2-rc.5 上核实）

1. **插件双半边**：`package.json` 里 `dsh.bundle.patch` 插 Host 行，`dsh.client` 声明浏览器半边；
   Client 半边是 `window.__ModuleLoader__.load({ id, factory })` 形式，`require('react')` 由宿主提供，无需打包 React。
2. **UI ↔ Host 通道**：Host 用 `ctx.webServer.register({ kind: 'exact'|'prefix', path, handler })` 注册同源 HTTP 路由，
   用 `registerUpgrade({ path, handler })` 注册 WebSocket 升级路由；Client 直接 `fetch` / `EventSource` / `WebSocket` 打同源路径。
   已安装的第三方插件 `dsh-better-sidebar`（HTTP + 3 条 WS）、`dsh-thrum`（SSE `/api/thrum-events`）都在用这套，不是野路子。
3. **安全围栏**：这些路由没自带鉴权，要靠 `ctx.connection.requestRejection(req)`（或自己校验 Origin/Host）挡住跨站请求；
   `dsh-better-sidebar` 的 `fence()` 就是这个写法。本插件照抄。
4. **同事间通道**：Host 半边可以另开一个监听在 `0.0.0.0:<port>` 的 HTTP 服务（和 GUI 端口无关），
   用于节点间直连；UDP 广播负责互相发现。
5. **不强依赖额外 npm 包**：`node:http` + `node:dgram` + `node:crypto` + 内置 `fetch` 足够，首版零运行时依赖，
   安装/升级不用联网装依赖，也不碰 pnpm lock。

## 3. 总体架构

```
        ┌─────────────────── 同事 A 的 DSH ───────────────────┐
        │  Client 半边（浏览器）  LAN 面板 / 截图预览 / 远程画面 │
        │        │ fetch · EventSource（同源 /api/lan/*）      │
        │  Host 半边（Node）  LanNode                          │
        │    ├─ 本机 API 路由：/api/lan/{state,events,send,..} │
        │    ├─ 局域网监听：0.0.0.0:47110（HTTP + SSE + 二进制）│
        │    └─ 发现：UDP 广播 47111，每 3s announce           │
        └───────────────┬─────────────────────────────────────┘
                        │  HTTP/1.1（聊天 JSON、文件二进制分块、截图/画面 JPEG）
        ┌───────────────┴─────────────────────────────────────┐
        │ 同事 B 的 DSH（同一个插件，同样结构）                  │
        └─────────────────────────────────────────────────────┘
```

- **不用 WebRTC**：WebRTC 的收益是穿透 NAT，而你们在同一网段，它带来的信令、SDP、证书、安全上下文、
  打包体积全是负担。局域网千兆下，HTTP + SSE + 分块 POST 传 1GB 文件也够用。
- **不用 DSH 的 `@Remote`/typert 机制**：那是给宿主业务服务用的，插件作者侧用它还要生成 schema；
  同日源 HTTP 路由更简单、可调试（curl 就能测）。
- **截图/远程画面走"拉帧"而不是"推流"**：目标机按请求方需要的 fps/质量反复 `screencapture` 成 JPEG，
  通过 SSE 或分块 POST 送回；局域网里 1280 宽、8–15fps 的 JPEG（约 80–200KB/帧）完全够看，实现只有几十行。

## 4. 目录结构

```
dsh-lan/
├── package.json           # bundle + dsh.client 声明
├── cordis.patch.yml       # 插入 Host 行（含默认 config）
├── index.js               # Host 入口：apply(ctx, config)
├── src/host/
│   ├── constants.js       # 协议版本、默认端口、事件名
│   ├── store.js           # $DSH_HOME/lan 下的 identity/settings/history
│   ├── discovery.js       # UDP 广播发现
│   ├── node.js            # LanNode：监听、peer 管理、收发消息、SSE
│   ├── files.js           # M2：文件收发（分块、校验、落盘）
│   └── screen.js          # M3：截屏 / 帧流 / （M4）键鼠注入
├── client.js              # Client 半边（React，单文件，无构建）
├── locale/{en,zh}.json    # 显示名与 UI 文案
├── icon.svg
├── docs/DETAIL.md         # 插件详情页
├── scripts/smoke.mjs      # 双节点自测（无需浏览器）
└── PLAN.md
```

首版刻意**不引入 TypeScript/vite 构建**：thrum 那种 TS + uno + vite 流水线适合复杂 UI，
本插件 M1 只有一个小面板，单文件 JS 更好调；等 UI 长到需要组件库再迁移。

## 5. 网络协议 v1

### 5.1 发现（UDP，端口 47111）

每 3 秒向 `255.255.255.255:47111` 发一个 JSON：

```json
{ "t": "lan-announce", "v": 1, "id": "<uuid>", "name": "lfh 的 MacBook", "port": 47110, "proto": 1 }
```

收到后按 `id` 记 peer，**不直接信任广播内容**：立刻 `GET http://<来源IP>:<port>/v1/info` 复核，
拿到对方 `id/name/proto` 才标 `online`。12 秒没收到广播标 `offline`（保留记录，便于重连）。
广播被公司 AP 隔离/VLAN 挡掉时，支持「手动添加：IP:端口」作为兜底（M1 就做）。

### 5.2 节点间 HTTP（端口 47110）

| 方法 | 路径 | 说明 |
|---|---|---|
| GET | `/v1/info` | `{ v, proto, id, name, features }`，探活与复核身份 |
| POST | `/v1/handshake` | `{ from: {id,name}, nonce, token? }` → `{ ok, to: {...} }`；配了 roomSecret 时校验 HMAC-SHA256 |
| POST | `/v1/message` | 单条事件（聊天/文件报价/屏幕请求/控制指令），JSON，≤ 256KB |
| GET | `/v1/events` | SSE 长连接，服务端推送事件（也可按 `?since=<seq>` 回放最近 500 条） |
| POST | `/v1/file/:tid/chunk?offset=N` | `application/octet-stream` 二进制分块（M2） |
| GET | `/v1/file/:tid` | 下载已完整收到的文件（M2） |

事件统一带 `{ seq, id, from, at, kind, ... }`，`kind`：
`text` / `image` / `file-offer` / `file-accept` / `file-done` / `screen-offer` / `screen-frame` / `screen-stop` /
`control`（M4）/ `system`。

### 5.3 本机 UI 通道（同源，走 DSH 自己的 webServer）

| 方法 | 路径 | 说明 |
|---|---|---|
| GET | `/api/lan/state` | `{ self, settings, peers, messages }` 首屏快照 |
| GET | `/api/lan/events` | SSE：`message` / `peers` / `error` |
| POST | `/api/lan/send` | `{ to?: peerId, text }`，不传 `to` 即广播 |
| POST | `/api/lan/settings` | 改显示名 / 监听端口 / 房间口令 / 手动添加 peer |
| POST | `/api/lan/screenshot` | 截当前屏幕并广播（M3） |
| POST | `/api/lan/screen` | `{ peerId, action: 'request'|'stop', fps, quality }`（M3） |
| POST | `/api/lan/file` | 上传待发文件（M2） |

## 6. 界面

- 入口：右下角一个悬浮胶囊按钮（`shell.overlay` 槽，`position: fixed`），未读数用主题色小圆点提示。
  理由：`sidebar.footer.action` / `main` 面板的 props 契约要试装后确认，悬浮层自包含、风险最低；
  等 M1 装好确认了再决定是否挪到侧栏或做成独立页。
- 面板：360×520，卡片式，头部（自己名字 + 在线人数）、peer 列表（在线点 + 头像首字）、消息流、输入框。
- 全部颜色用 `--dsw-alias-*` 主题变量，跟随明暗；文案走 `ctx.locale`。

## 7. 安全与隐私

- 监听端口默认只对本网段；接口全部要过 `fence()`（拒绝跨站 Origin），防止网页里的脚本打本机 API。
- 节点间默认**不加密**（局域网内），可配 `roomSecret` 做 HMAC 握手，防止陌生人混进聊天室；
  真要加密就上 HTTPS 自签证书（M5，可选）。
- 文件名/路径一律白名单清洗，接收目录固定 `$DSH_HOME/lan/inbox/<日期>/`，禁止 `../`。
- 单文件上限、单条消息上限、并发连接数都有默认值，可在设置里改。
- **屏幕/远程控制必须对方点同意**：请求进来先在对方面板弹"XX 想看你屏幕 [同意]/[拒绝]"，一次性授权，可随时停止；
  远程控制默认关闭，且要求单独开关 + 每次授权。`screencapture` 在 macOS 上还需要系统设置里授予
  「屏幕录制」权限（否则截到的是壁纸），这条要写进用户文档。

## 8. 里程碑

| 阶段 | 内容 | 验收方式 | 状态 |
|---|---|---|---|
| **M1** | 发现、在线状态、文字聊天、面板 UI、手动添加 peer、设置持久化 | `npm test` 全过；装进 profile 后面板能收发 | ✅ 已完成 |
| **M2**（下一步） | 文件发送（选择/拖拽、分块、进度、校验、接收箱）、粘贴/一键截图发送 | 两台机各 100MB 文件互传，进度与校验通过 | 待做 |
| M3 | 一键截屏广播、请求看对方屏幕（同意后 JPEG 帧流） | 同网段两台机看到实时画面 | ⏸ 暂停（需求方：暂时不做） |
| M4 | 远程控制（键鼠注入，默认关闭、逐次授权） | 控制端点击/输入在目标机生效 | ⏸ 暂停（同上） |
| M5 | 可选：HTTPS 自签 + 没装 DSH 的同事用浏览器网页加入 | 手机浏览器加入聊天室并能收图 | 待定 |

> 说明：`screen-*` / `control` 事件名先留在 `src/host/constants.js` 里作为协议占位，真正实现时不必再改协议版本号；
> 但当前版本不会发出这些事件，UI 也没有对应入口。

## 9. 风险与对策

| 风险 | 对策 |
|---|---|
| 公司 WiFi/交换机开了 AP 隔离，机器之间互相不通 | 手动添加 IP:端口；或指定一台当 hub（M5 的 relay 模式）；文档里写明 |
| Windows 防火墙首次监听弹窗被拒 | 文档给出放行命令；端口可用设置改；失败时面板明确报错 |
| macOS「屏幕录制」未授权，截屏只有壁纸 | 面板里做权限自检 + 一键跳系统设置 |
| 多人同名/冒名 | 显示名 + peerId 后缀；可选房间口令；UI 显示对方 IP |
| 端口被占（47110/47111 冲突） | 监听失败自动退到随机端口并广播真实端口；发现端口冲突时只降级为手动添加 |
| 广播风暴/他人伪造大量 announce | 只信 `id` 去重、限速（每 peer 5s 内最多一次处理）、peer 上限 200 |
| DSH 升级导致插件 API 变化 | 只用 `ctx.webServer` / `ctx.connection` / `ctx.effect` 这几个稳定面；`engines.dsh` 标注版本范围 |

## 10. 装好之后怎么验

本机（已经装好）：

```sh
curl -s http://127.0.0.1:47110/v1/info          # 局域网节点：返回本机 id/名字/端口
curl -s http://127.0.0.1:59933/api/lan/state    # 面板首屏数据（loopback 调试可用）
npm test                                        # 双节点 + client 装配自测
```

页面侧：刷新一次 DSH Web GUI，右下角应出现「局域网 · N 在线」的胶囊；点开是面板。
两台机之间：都装本插件、都开着 DSH，几秒内互相出现在「同事」里，然后互发消息；
若列表为空，在设置里手动填对方 `IP:47110`。

## 11. 已确认的决定

1. **远程桌面：暂不做**（M3/M4 暂停）。协议留占位，UI 不留入口。
2. **UI 入口：右下角悬浮面板**，不动宿主三栏布局。
3. **已经装进 desktop profile**，验证方式见 §11。
4. **房间口令：默认不校验**（同事之间直接用）；面板「设置」里可随时设一个，设了之后对端也要填同一个。
