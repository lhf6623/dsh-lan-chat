# 局域网聊天（dsh-lan-chat）

一台电脑装一次，全组用浏览器聊天、传文件；在明确授权下，还能远程控制这台电脑（macOS 多显示器 MVP）。

- 服务器：一台常开的电脑装 DeepSeek Harness + 本插件，插件在 `0.0.0.0:47110` 起一个 Hub；
  同时用 `端口+1` 的 UDP 起一个极简 STUN，帮手机/电脑绕开被路由器拦掉的 mDNS 候选。
- 同事：浏览器打开 `http://服务器IP:47110`，首次填个昵称即可，不用装 DSH、不用登录。
- 聊天记录：只在各自浏览器 IndexedDB 里；服务器只保留内存里的最近消息，重启即清空。
- 图片消息：用「添加」按钮选择、拖进界面，或在输入框粘贴图片/截图；图片先进入输入区预览，可在原输入框继续输入说明文字，点「发送」后才转成 base64 作为普通聊天消息广播。无需对方点接受，直接显示在聊天中，点「下载」才保存成文件（原图上限 8MB）。
- 文件：普通文件仍用「文件」按钮选择或拖进界面，接收方点接受后走 WebRTC DataChannel 直传（Hub 的 STUN 提供真实 IP 候选）；直连失败会自动换一条新连接重试一次，
  仍失败才改用 Hub 内存中转，**不写磁盘**。
- 远程控制（可选）：受控端是 **Hub 所在 macOS 电脑上的显示器**（枚举本机所有在线屏幕，主屏/外接屏可在观看端随时切换，默认主屏），浏览器端零安装。默认关闭；在 DSH 面板开启并设置至少 8 位的控制密码后，访客在聊天页输入正确密码即可直接控制，不需要本机逐次确认；**同一时间只允许一个人控制**，其他人会被拒绝。可随时停止；密码错误次数过多会短暂限速；未设密码时不能连接。如果当前浏览器就开在运行 Hub 的这台电脑上，会被识别为主机并禁止控制自己（避免把正在显示远程画面的屏幕再拍进去，形成镜像循环），界面会提示换一台设备。
- 手机全屏：手机进入远程控制会自动切换为全屏沉浸布局（隐藏页头、画面铺满视口）；可点「全屏/退出全屏」，支持 1×/2× 放大和拖动查看细节、横屏提示、屏幕切换及可收起的文字/快捷按键工具栏。
- 界面：墨蓝房间侧栏、冷雾白画布、信号蓝和本机打包的 Instrument Sans（「直接连线」设计）；加入页和桌面侧栏底部可选 **浅色 / 深色 / 系统**（记住选择、跟随系统外观变化）。手机端收成墨蓝顶栏，所有触控目标至少 44px。DSH 的「局域网聊天服务」入口在左侧栏，打开是整页控制台（跟随宿主浅/深色的 Direct Line 风格），源码全部是 TypeScript/TSX。

设计与取舍见 [docs/SERVER-MODE.md](docs/SERVER-MODE.md)；界面设计、设计变量与所用 SKILL 见 [docs/DESIGN.md](docs/DESIGN.md)；功能/用法/限制见 [docs/DETAIL.md](docs/DETAIL.md)。

## 快速开始

1. 在 **插件** 页安装本插件（或本地目录安装）并重启 DSH，左侧栏 **插件 / 自动化任务 / 代码评审** 之后会出现「局域网聊天服务」。
2. 点左侧栏的「局域网聊天服务」打开整页控制台；右上角「返回会话」或点任意会话即可回到对话。
3. 在状态条右侧点「启动」。
4. 把面板里的 `http://192.168.x.x:47110` 发给同事，或直接打开同一地址。
   访问地址旁边有二维码，手机扫码即可打开。
5. 同事首次进入填昵称；之后直接聊天。
6. 远程控制：在 DSH「局域网聊天服务」页面的「远程控制 · 本机（macOS）」卡片打开「允许远程控制」并设置控制密码；聊天页顶部点「远程控制」→ 输入控制密码后即可直接控制（不需要在这边点确认；同一时间只允许一个人控制）。会话中在画面上方的「屏幕」下拉框可切换主屏/外接屏。首次使用要给 DeepSeek Harness 授予系统设置里的 **屏幕录制** 与 **辅助功能** 权限。

面板里可以：启动/重启服务、改端口、复制/打开访问地址、看在线设备、看最近日志，以及设置控制密码、查看/停止远程会话。

## 开发

```sh
npm install                # React/Vite/Tailwind/Radix 等前端依赖
npm run build              # Vite 构建 web/ 静态页 + esbuild 打包 client.js
npm run typecheck          # 浏览器前端 + DSH 面板（src/client）TypeScript 检查
npm test                   # 自动 build 后跑远程控制 + STUN/RTC + Hub smoke + 管理面 + client 装配自测
node scripts/smoke.mjs     # Hub：启动/停止/重启、加入、聊天、SSE、信令、围栏、不落盘
node scripts/rtc-retry.test.mjs  # 直连失败自动重试（桩 PeerConnection，无需浏览器）
node scripts/attachment-input.test.mjs  # 拖入文件、剪贴板图片与 base64 图片 data URL 的解析校验
node scripts/image-message.test.mjs    # 图片作为 base64 普通消息：尺寸上限、广播、文件名与内存历史预算
node scripts/stun.test.mjs      # Hub 自带 STUN 的 Binding 响应
node scripts/remote-control.test.mjs  # 远程控制会话状态机、授权、输入白名单（假 provider）
node scripts/remote-http.test.mjs     # 远程控制 HTTP：密码校验/限速/单会话/拉帧/输入/断开/超时
node scripts/admin-harness.mjs  # 桩 DSH ctx：/api/lan/service、settings、启停、围栏
node scripts/client-harness.mjs  # 用桩 React 跑一遍 client.js 的槽位/样式/locale 装配
```

`frontend/tsconfig.json` 管浏览器聊天页；`src/client/tsconfig.json` 管 DSH 面板（严格类型检查）。`src/client/tsconfig.build.json` 只用于让 esbuild 以宿主提供的 `h` factory 输出 JSX，React 仍走 external。

结构：

| 文件 | 作用 |
|---|---|
| `index.js` | DSH Host 入口：管理 HubService，注册本机 `/api/lan/*` 管理路由 |
| `src/host/hub-server.js` | 局域网 HTTP 服务：静态聊天页 + `/api/chat/*` + SSE + 信令 |
| `src/host/chat-room.js` | 内存房间：客户端、在线状态、最近消息、信令路由 |
| `src/host/service.js` | Hub 生命周期：启动/停止/重启、状态、日志 |
| `src/host/remote-control.js` | 远程控制内存状态机：密码验证后的 claim、单会话、拉帧长轮询、输入限速、超时撤销 |
| `src/host/remote/` | 被控端 provider：macOS `screencapture` 采集 + Swift/CoreGraphics 键鼠注入；键码白名单 |
| `src/host/store.js` | `$DSH_HOME/lan/` 下的身份与配置（不存聊天/文件内容） |
| `frontend/` | 浏览器聊天页源码：React 19 + TypeScript + Vite + Tailwind CSS 4 + Radix Dialog + lucide-react；组件/hooks/lib/样式按功能拆分（单个手写文件 <500 行） |
| `frontend/src/styles/` | 设计变量、房间侧栏、消息、输入框、文件卡、远程控制的 CSS；说明见 [docs/DESIGN.md](docs/DESIGN.md) |
| `frontend/src/assets/fonts/` | 随页面打包的 Instrument Sans（SIL OFL，许可文件同目录） |
| `frontend/src/lib/rtc/` | WebRTC 文件传输（按共享协议/基类/发送端拆成多个 JS 模块） |
| `src/client/` | DSH 面板源码（React 19 TypeScript/TSX + CSS 模块），`client.js` 由 esbuild 打包成 DSH 模块工厂 |
| `client.js` | 生成的 DSH 浏览器半边（服务管理/远程授权）— 改源码请编辑 `src/client/` |
| `web/` | 构建生成的静态聊天页：`index.html`、`app.js`、`app.css`（不要手改，改 `frontend/src/`） |
| `scripts/build-client.mjs` | 把 `src/client/index.tsx` 打成 `client.js`（React 由 DSH 宿主提供） |

## 开发时怎么热更新

本插件以链接目录（`link:`）装进 profile，所以：

- 改 `index.js` / `src/host/*`（Host 半边）：在 **插件** 页把 `lan-chat` 停用再启用，或重启 DSH。
- 改 `frontend/src/*`：运行 `npm run build:web`（或 `npm run build`），刷新同事浏览器里的聊天页。
- 改 `src/client/*`：运行 `npm run build:client`，刷新 DSH 页面；必要时在插件页停用再启用。「客户端热更」不代表 Host 代码也会重载。
- 改 `web/` 是改构建产物，会被下一次 build 覆盖；源头在 `frontend/` 与 `src/client/`。

安装命令（profile 里已装过一次；重装用）：

```
plugin_manager install_bundle  target: /Users/lhf/Documents/Github/dsh-lan-chat
```

## 当前状态

- Hub + 浏览器文字聊天 + 本地历史 + WebRTC 文件直传 + DSH 服务管理面板，已跑通真实浏览器 E2E。
- 服务器不落聊天/文件内容；文件要求收发双方同时在线。
- 远程控制 MVP：Hub 所在 macOS 电脑的多块显示器都可看、可键鼠控制（观看端「屏幕」下拉切换）；默认关闭 + 开启开关 + 至少 8 位的控制密码（加盐 scrypt 哈希保存；正确密码直接进入单一控制会话，错误次数过多会短暂限速）。画面/输入不落盘；不编码/不加密，仅限可信局域网。其他系统/其他电脑作为被控端、剪贴板/文件互传不在本版。主机的 loopback 或本机网卡浏览器会被拒绝控制自己（`remote-self`），不会创建会话。
- 已用真实 macOS 屏幕/键鼠与真实 Chrome 跑通密码验证、拉帧、控制、刷新恢复、本机停止；真实 DSH 面板的开关/设置密码/停止也已验证。双屏实测：内置 1512×982 与外接 2560×1080 可切屏，画面分别变为 1280×831 与 1280×540，外接屏上的鼠标归一化坐标命中该屏中心，刷新后仍保持所选屏。
- 前端已迁到 React 19 + TypeScript + Vite + Tailwind CSS 4 + Radix Dialog；浏览器端与 DSH 面板的手写源码均按功能拆分，最大手写文件 <500 行。手机 390×844 自动沉浸、横屏 844×390、切屏、1×/2× 放大拖动、刷新恢复均已用无头 Chrome E2E 验证；聊天与 WebRTC 直传/中转文件 E2E 也已回归。
- UI 已按「直接连线」方向重做：墨蓝房间侧栏（桌面）/顶栏（手机）、冷雾白画布、信号蓝、Direct Line 品牌记号；加入页海报、信息流、输入框、文件卡、对话框与远程控制统一到同一套 tokens。外观可选浅色 / 深色 / 系统，偏好保存在本地并跨标签同步。DSH 服务页（左侧栏入口）也有同一套 Direct Line 语言：极简状态条、地址与远程控制并排、服务设置同页、底部在线/日志分段卡；`src/client/` 全部迁到 TS/TSX 并清掉 JSX 入口。可用 UI SKILL 已装在 `~/.dsh/skills/`（frontend-design、ui-ux-pro-max、web-design-guidelines），来源和用法见 [docs/DESIGN.md](docs/DESIGN.md)。
