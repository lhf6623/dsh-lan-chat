# 局域网聊天（dsh-lan-chat）

一台电脑装一次，全组用浏览器聊天、传文件。

- 服务器：一台常开的电脑装 DeepSeek Harness + 本插件，插件在 `0.0.0.0:47110` 起一个 Hub。
- 同事：浏览器打开 `http://服务器IP:47110`，首次填个昵称即可，不用装 DSH、不用登录。
- 聊天记录：只在各自浏览器 IndexedDB 里；服务器只保留内存里的最近消息，重启即清空。
- 文件：优先 WebRTC DataChannel 直传；直连被网络挡住时自动改用 Hub 内存中转，**不写磁盘**。

设计与取舍见 [docs/SERVER-MODE.md](docs/SERVER-MODE.md)；功能/用法/限制见 [docs/DETAIL.md](docs/DETAIL.md)。

## 快速开始

1. 在 **插件** 页安装本插件（或本地目录安装），重启后顶部出现「局域网聊天服务」标签。
2. 点开 **对话 / 轨迹 / 统计** 后面的「局域网聊天服务」标签。
3. 在 **服务** 里点「启动服务」。
4. 把面板里的 `http://192.168.x.x:47110` 发给同事，或直接打开同一地址。
   访问地址旁边有二维码，手机扫码即可打开。
5. 同事首次进入填昵称；之后直接聊天。

面板里可以：启动/停止/重启服务、改端口、复制/打开访问地址、看在线设备、看最近日志。

## 开发

```sh
npm test                   # smoke + 管理面装配 + client 装配自测
node scripts/smoke.mjs     # Hub：启动/停止/重启、加入、聊天、SSE、信令、围栏、不落盘
node scripts/admin-harness.mjs  # 桩 DSH ctx：/api/lan/service、settings、启停、围栏
node scripts/client-harness.mjs  # 用桩 React 跑一遍 client.js 的槽位/样式/locale 装配
```

结构：

| 文件 | 作用 |
|---|---|
| `index.js` | DSH Host 入口：管理 HubService，注册本机 `/api/lan/*` 管理路由 |
| `src/host/hub-server.js` | 局域网 HTTP 服务：静态聊天页 + `/api/chat/*` + SSE + 信令 |
| `src/host/chat-room.js` | 内存房间：客户端、在线状态、最近消息、信令路由 |
| `src/host/service.js` | Hub 生命周期：启动/停止/重启、状态、日志 |
| `src/host/store.js` | `$DSH_HOME/lan/` 下的身份与配置（不存聊天/文件内容） |
| `client.js` | DSH 浏览器半边：服务管理面板 |
| `web/` | 同事浏览器打开的聊天页（原生 JS/ES modules，无构建） |

## 开发时怎么热更新

本插件以链接目录（`link:`）装进 profile，所以：

- 改 `index.js` / `src/host/*`（Host 半边）：在 **插件** 页把 `lan-chat` 停用再启用，或重启 DSH。
- 改 `client.js`（DSH 面板）：刷新页面；若在跑 `pnpm run dev:web`，会直接热更。
- 改 `web/`（同事聊天页）：直接刷新浏览器即可；Hub 每次请求都读磁盘。

安装命令（profile 里已装过一次；重装用）：

```
plugin_manager install_bundle  target: /Users/lhf/Documents/Github/dsh-lan-chat
```

## 当前状态

- Hub + 浏览器文字聊天 + 本地历史 + WebRTC 文件直传 + DSH 服务管理面板，已跑通真实浏览器 E2E。
- 服务器不落聊天/文件内容；文件要求收发双方同时在线。
- 屏幕共享/远程控制不在本版本；浏览器采集屏幕需要 HTTPS。
