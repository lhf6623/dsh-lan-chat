# dsh-lan

DeepSeek Harness 的局域网协作插件：同网段发现、聊天、传文件、截图、看屏幕。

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
| `src/host/store.js` | `$DSH_HOME/lan/` 下的身份与设置 |
| `client.js` | 浏览器半边（React，单文件，无构建） |

## 状态

M1（发现 + 在线状态 + 文字聊天 + 面板）骨架；M2 文件与截图、M3 屏幕、M4 远程控制在 PLAN.md 里排期。
