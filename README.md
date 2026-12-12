# 局域网聊天（dsh-lan-chat）

DeepSeek Harness 的局域网插件：同网段自动发现同事、直接聊天。传文件与截图在 M2 的路上。

- 方案与取舍：[PLAN.md](PLAN.md)
- 功能/用法/限制：插件详情页（[docs/DETAIL.md](docs/DETAIL.md)）

## 开发

```sh
npm test                   # 两个都跑
node scripts/smoke.mjs     # 双节点：UDP 发现（含真实广播）→ 在线状态 → 聊天 → 口令拦截
node scripts/client-harness.mjs  # 用桩 React 跑一遍 client.js 的槽位/样式/locale 装配
```

结构：

| 文件 | 作用 |
|---|---|
| `index.js` | Host 入口：装配 LanNode，注册同源 `/api/lan/*` 路由 |
| `src/host/discovery.js` | UDP 广播发现 |
| `src/host/node.js` | 局域网节点：监听端口、peer 管理、消息收发、事件订阅 |
| `src/host/store.js` | `$DSH_HOME/lan/` 下的身份与设置（数据目录故意不随包名改，保住 peerId） |
| `client.js` | 浏览器半边（React，单文件，无构建） |

## 开发时怎么热更新

本插件以链接目录（`link:`）装进 profile，所以：

- 改 `index.js` / `src/host/*`（Host 半边）：DSH 不会自动重载 Node 模块 ——
  在 **插件** 页把 `lan` 停用再启用即可（等价于重启这一行），不需要重启整个 DSH。
- 改 `client.js`（浏览器半边）：刷新页面；若在跑 `pnpm run dev:web`，释放器会直接热更。

安装命令（profile 里已装过一次；重装用）：

```
plugin_manager install_bundle  target: /Users/lhf/Documents/Github/dsh-lan-chat
```

## 状态

M1（发现 + 在线状态 + 文字聊天 + 面板）骨架；M2 文件与截图、M3 屏幕、M4 远程控制在 PLAN.md 里排期。
