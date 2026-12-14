# dsh-lan-chat（局域网聊天）：方案

> 一句话：一台常开的电脑装 DeepSeek Harness + 本插件做 Hub，同事用浏览器打开地址就能聊天、传文件；
> 聊天记录只存在各自浏览器，文件走 WebRTC 直传，服务器不落内容。

状态：**Hub 服务端模式、远程控制（macOS 多显示器）、React 前端与「直接连线」界面重设计均已落地**。原 P2P 版本（每台机器都装插件）已放弃——同事不会为了聊天去装 DSH。
详细接口/存储/安全设计见 [docs/SERVER-MODE.md](docs/SERVER-MODE.md)；视觉方向、设计变量与 UI SKILL 来源见 [docs/DESIGN.md](docs/DESIGN.md)。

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

远程控制也不走浏览器采集：被控端由 Hub 的 Host 进程用系统能力采集画面、注入键鼠，所以 LAN HTTP 下也能用；浏览器只是观看/发送输入。

## 2. 架构

```
同事浏览器 / 手机
  │ HTTP + SSE（/api/chat/*）
  ▼
HubServer（插件 Host 半边，0.0.0.0:47110）
  ├─ /                 静态聊天页（frontend React 构建到 web/）
  ├─ /api/chat/*       加入、状态、发消息、SSE、WebRTC 信令
  ├─ /api/chat/remote/* 远程控制：申请/状态、拉看屏幕帧、键鼠输入、断开
  ├─ 内存中只留最新屏幕帧；输入事件不落盘、不记日志
  └─ 不写聊天/文件内容到磁盘

服务器机 DSH（127.0.0.1）
  └─ /api/lan/*        管理面：状态、启动、停止、重启、配置、日志
```

- 不用 UDP 发现，不用 P2P 节点协议；同事只需要能访问 Hub。
- 不用 WebSocket：聊天/信令走 SSE + POST，足够且好调试。
- 文件走 WebRTC DataChannel；Hub 只转发 SDP/ICE/文件报价。
- 浏览器前端：React 19 + TypeScript + Vite + Tailwind CSS 4 + Radix Dialog + lucide-react；`web/` 是构建产物（`app.js`/`app.css`），源码按组件、hooks、lib 与样式分文件。
- 界面语言「直接连线（Direct Line）」：300px 墨蓝房间侧栏（手机为顶栏/抽屉）+ 冷雾白聊天画布 + 唯一信号蓝 + 本机打包 Instrument Sans；加入页和侧栏有「浅色 / 深色 / 系统」三档主题选择（`data-theme` + localStorage）；组件全部为 TS/TSX，设计系统与 SKILL 来源记在 `docs/DESIGN.md`。
- DSH 面板：`src/client/` 源码全部为 React 19 TypeScript/TSX；esbuild 打包成根 `client.js` 的 DSH 模块工厂，React 由宿主提供。`tsconfig.json` 做严格类型检查，`tsconfig.build.json` 只给 esbuild 指定经典 `h` JSX 输出。

## 3. 存储（核心约束）

| 数据 | 服务器 | 浏览器 |
|---|---|---|
| 聊天消息 | 只在内存，最近 200 条，重启即清空 | IndexedDB 持久化，按 id 去重 |
| 文件内容 | 不经过/不保存（WebRTC 直传） | 接收方直接保存到本机；IndexedDB 只存元数据 |
| 在线状态 | 内存 | 无 |
| 配置 | `$DSH_HOME/lan/settings.json` | 昵称存 localStorage |
| 日志 | 内存最近 200 条，不含正文 | 无 |
| 屏幕画面 / 键鼠输入 | 仅当前远程会话的内存：最新 JPEG 一帧 + 输入队列；结束即丢弃，不写盘 | 只用于 canvas 显示/发送事件，不持久化 |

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
│   ├── remote-control.js  # 远程控制内存会话状态机（默认关闭/密码授权后 claim/单会话/超时）
│   ├── remote/            # macOS 屏幕采集 + Swift 键鼠注入 + 键码白名单
│   └── service.js         # 启动/停止/重启、状态、日志
├── client.js              # 生成物：DSH 浏览器半边（esbuild 打包自 src/client）
├── src/client/            # DSH 面板源码（TS/TSX：LanApp、ServicePanel、RemoteControlCard、QR；CSS 分片）
│   ├── tsconfig.json      # 严格 TypeScript 检查
│   ├── tsconfig.build.json # esbuild classic h JSX 输出配置
│   └── types.ts           # 服务/远程控制状态类型
├── frontend/              # 浏览器前端源码（React/TS/Vite/Tailwind/Radix）
│   ├── index.html
│   └── src/{components,hooks,lib,styles}/
├── web/                   # 生成物：Vite 构建的聊天页（index.html/app.js/app.css）
├── locale/{en,zh}.json
├── docs/{DETAIL.md,SERVER-MODE.md,DESIGN.md}
├── docs/screenshots/     # 界面回归截图（加入页、聊天、深/浅色、手机、远程）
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
| M5 | 远程控制 MVP：Hub 所在 macOS 电脑，多显示器可切换 | 本机开关 + 授权 → 看到画面并键鼠控制 → 随时停止；未授权无画面无输入（M12 改为控制密码，取消逐次批准） | ✅ 已完成（验证见下） |
| M6 | 远程控制多显示器：枚举主屏/外接屏，观看端切换并正确映射键鼠 | 双屏真实画面分辨率不同、切屏后坐标命中目标屏、刷新恢复所选屏 | ✅ 已完成 |
| M7 | 前端框架化 + 手机沉浸全屏 | React/TS/Vite/Tailwind/Radix 重构；手写源文件 <500 行；手机自动全屏、横屏、1×/2× 放大拖动、工具浮层；聊天/文件/远程 E2E 回归 | ✅ 已完成 |
| M8 | 界面重设计「直接连线」+ 设计 SKILL | Direct Line 记号、加入页/聊天/远程统一 tokens；390×844 触控目标 ≥44、无横向溢出；安装并实测 UI SKILL（配色已由 M10 更新） | ✅ 已完成 |
| M9 | DSH 内嵌面板 TypeScript 重写 + 同一套 UI 重设计 | src/client 全部 .ts/.tsx（严格 typecheck）；品牌头/状态 hero、权限双列、地址+客户端两栏；真实 DSH 页面截图；npm test + client harness 回归（配色已由 M10 更新） | ✅ 已完成 |
| M10 | 墨蓝 + 信号蓝配色与三档主题切换 | 主界面/DSH 面板/远程统一新色；加入页与侧栏可选浅色 / 深色 / 系统并持久化；暗色 token 用 `data-theme`；类型检查、完整测试与 20 项主题浏览器 E2E 通过 | ✅ 已完成 |
| M11 | 主机浏览器不能控制自己 | 用 socket 对端地址判断 loopback / 本机网卡地址；status 返回 `host`，POST request 返回 403 `remote-self`；界面显示主机提示且不提供任何可提交表单；另一台设备用密码→拉帧的回归不受影响 | ✅ 已完成 |
| M12 | 控制密码授权 + 同一时间只允许一个人控制 | DSH 面板设置至少 8 位的控制密码（加盐 scrypt 哈希，不存明文、不回显）；访客输入正确密码直接控制、错误则拒绝且限速；同一时刻只允许一个会话，第二人即使密码正确也 409 `remote-busy`；断开后可换人接管 | ✅ 已完成 |

## 6. 风险与对策

| 风险 | 对策 |
|---|---|
| 服务器机休眠/DSH 退出 | 面板状态提示；用常开机；后续独立 daemon |
| IP 变化 | 面板显示所有网卡地址；路由器 DHCP 保留；后续 mDNS/二维码 |
| 企业 WiFi AP 隔离/禁 UDP | Hub 模式只需访问服务器；Hub 自带 STUN 绕开被拦的 mDNS；P2P 再失败会换新连接重试一次，仍失败改用 Hub 内存中转（不落盘） |
| 端口暴露 | 只暴露聊天页 + `/api/chat/*`；Host/Origin 校验；限速；可选口令 |
| 文件直传要求双方在线 | UI 明确提示；不做离线/断点续传（v1） |
| 浏览器兼容 | 原生 SSE/fetch 兼容面广；WebRTC 失败自动转内存中转；大文件依赖 File System Access API |
| DSH 升级 | 只用 `ctx.webServer` / `ctx.connection` / `ctx.effect` / `ctx.locale` / `ctx.slots` |
| 远程控制被滥用/误操作 | 默认关闭；本机面板单独开关 + 控制密码（至少 8 位、加盐 scrypt 哈希；连续输错 5 次限速 60 秒）；主机自己的浏览器被识别后直接禁止控制自己（避免镜像循环）；同一时刻仅一个会话，第二人不能接管；本机随时停止；观看端离开立即撤销，断网/关页 4 秒宽限后撤销，空闲 45 秒自动撤销；输入白名单/限速；停止时释放按键 |
| 远程控制权限/平台 | 仅 macOS，多显示器可切换（默认主屏）；未支持系统明确拒绝；屏幕录制/辅助功能未授权在面板显示；不宣称跨平台 |
| 远程控制传输未加密 | 仅限可信局域网；与聊天同用 HTTP，不暴露 DSH GUI、不上传外网；HTTPS 另立里程碑 |

## 7. 验证

```sh
npm test                 # smoke + 管理面装配 + client 装配 + 远程控制测试
node scripts/remote-control.test.mjs  # 远程控制状态机（假 provider）
node scripts/remote-http.test.mjs     # 远程控制 HTTP 密码校验/限速/单会话/拉帧/输入/撤销
node scripts/smoke.mjs   # Hub：启动/停止/重启、加入、聊天、SSE、信令、围栏、不落盘
node scripts/admin-harness.mjs  # /api/lan 管理面
```

页面侧：启动 Hub，浏览器打开 `http://<本机IP>:<port>`，两台浏览器互发消息/文件；
DSH 面板：启动/停止/重启、复制地址、看在线设备/日志；改端口后按提示重启。

已用真实 Chrome（LAN HTTP，两个隔离 profile）跑通：加入、双向文字、在线数、文件直传、Blob 下载 SHA-256 校验、
拒绝/取消、刷新后本地历史、Hub 停止→重启后自动重连。DSH 面板也已在真实页面验证启停和在线数刷新。

远程控制：`remote-control.test.mjs` 9 项（含并发 claim 只能有一个成功）、`remote-http.test.mjs` 16 项（含密码正确/错误/未设/限速、第二人 409、断开可接管、主机 loopback / 本机网卡地址被拒）、admin-harness 集成断言与完整 `npm test` 全绿。
真实 macOS provider 已验证权限 true/true、主屏 JPEG（1280×831）与外接屏 JPEG（1280×540）拉帧、切屏后旧屏帧丢弃、真实主机光标命中目标屏、文字/按键注入请求与停止后释放。
双屏 Chrome E2E：主屏 1280×831 ↔ 外接屏 1280×540，外接屏中心坐标命中 (231.5, -540.5)，刷新恢复所选屏；单一控制会话内可切屏。
真实 Chrome（无头，连接真实 Hub）：输入控制密码→直接出帧→鼠标/文字/按键→断开→重新输入密码→刷新恢复→本机停止；另验错误密码拒绝、第二人 409、断线宽限恢复全部通过；
DSH 管理面：打开远程开关→设置控制密码（只回传 `passwordSet`，不存明文）→访客输入密码直接控制→管理面「停止远程控制」结束会话；短密码 400、错误密码 403、短时错误 5 次 429。

UI 重设计（Direct Line）：`npm run typecheck`（frontend + src/client）与完整 `npm test` 通过；20 项无头 Chrome E2E 全过；390×844 / 1280×900 无横向溢出，390 宽度下所有可见交互控件（含在线成员抽屉关闭）≥44px；Instrument Sans 本地加载成功。说明见 `docs/DESIGN.md`，截图见 `docs/screenshots/`。

DSH 面板：`src/client` 全量迁到 TS/TSX（15 个旧 .js/.jsx 全迁为 .ts/.tsx，连同类型与密码表单 hook 共 19 个 .ts/.tsx、无 .js/.jsx），严格类型检查通过；`client.js` 仍走宿主 external React + classic h；重新打开真实 DSH 的「局域网聊天服务」标签验证了墨蓝品牌头、状态 hero、远程授权双列卡、设置表单与地址/在线客户端两栏；client-harness 校验 `.dlan-brand-mark`、`.dlan-card-status`、`.dlan-columns`、`.dlan-perm-grid` 样式与旧 DOM 契约。

主题与配色（M10）：`npm run typecheck` 与完整 `npm test` 通过，旧 20 项浏览器 E2E 零回归；新增 20 项主题 E2E 覆盖加入页/侧栏三档选择、明暗即时切换、系统外观实时跟随、刷新保留、显式浅色压过系统深色、`theme-color`/`color-scheme` 更新、手机 44px 主题按钮与 390px 无横向溢出。浅/深色 token 的关键文字配对按 WCAG AA 4.5:1 计算（正文 14.5/17.0，次级文字 5.1/8.2，主按钮文字 6.0/7.6）；全部固定绿橙已换为墨蓝 #102433 与信号蓝 #235bd3（深色亮蓝 #75aefb）。截图已更新为 `docs/screenshots/chat-desktop-light.png`、`chat-desktop-dark.png`、`chat-mobile.png`、`join-desktop.png`、`join-mobile.png`、`remote-desktop.png`、`remote-mobile.png`。

## 8. 已确认的决定

1. 不再要求同事装 DSH；Hub + 浏览器是主模式。
2. 聊天/文件不落服务器盘；聊天本地 IndexedDB，文件 WebRTC 直传。
3. DSH 面板只做服务管理，不显示聊天正文。
4. 远程控制 MVP：受控端是 Hub 所在 macOS 电脑上的所有在线显示器，默认主屏，观看端可切换；浏览器端零安装。默认关闭、单独开关；主机设置控制密码，输入正确密码即可控制；同一时间只允许一个人控制；任何时刻可停止。其他电脑/系统需以后另装被控端 agent。
5. 不做账号体系；同网段知道地址即可加入，后续可选访问口令。
6. 前端统一到 React 19 + TypeScript + Vite + Tailwind CSS 4 + Radix Dialog；`web/` 与 `client.js` 是构建产物。手机远程控制进入会话自动沉浸全屏，提供 1×/2× 放大拖动与可收起工具栏（不牺牲切屏/输入）。
7. UI 走「直接连线（Direct Line）」：克制、单一强调色、清晰层级；拒绝模板感的玻璃/渐变/统一圆角堆叠。现有 `frontend-design`、`ui-ux-pro-max`、`web-design-guidelines` 三份用户级 SKILL 已作为设计和审查输入，详细边界见 `docs/DESIGN.md`。
8. `frontend/` 与 DSH 面板均用 TypeScript；DSH 面板的 `src/client/` 不许再落 `.js/.jsx` 新文件，客户端源码改完用 `npm run typecheck` + `npm run build:client`，React 始终由 DSH 宿主模块表提供。