# UI 设计：直接连线（Direct Line）

这页不是后台仪表盘，也不是一个营销落地页。它是一个在同网段里把同事直接接在一起的工具：
打开就说话，准备好就传文件；需要时再请求看着或操作那台电脑。

视觉方向围绕一个词：**直接**。深松绿的「房间侧栏」像一块立在桌边的房间门牌；
暖白画布留给内容；唯一的柿橙色信号只落在主操作、连接标记和「自己」的消息上。

## 从哪里来

- 起点是 Anthropic 的 `frontend-design` 指导：先写设计计划，再用两份常见 AI 模板清单自查，
  最后才写代码。它提醒我们避开奶油色衬线＋陶土色、近黑＋荧光绿、统一圆角卡片、
  页眉小字＋分隔点等默认做法。
- 再用 UI UX Pro Max 的检索数据校准：把产品词从 `local network team chat utility`
  改成 `productivity collaboration workspace tool` 后，它给出了 App Shell、Flat Design、
  单一强调色和 Plus Jakarta Sans 的建议。我们采用 App Shell 和单强调色的思路，
  但没有照搬它的 teal 调色板、落地页 CTA 结构和字体。
- 最后用 Vercel Labs 的 `web-design-guidelines` 做实现审查，补了跳到消息输入框的链接、
  icon-only 按钮的 `aria-label`、表单错误关联、明确的焦点替换、44px 手机触控目标和禁掉手机加入时自动弹键盘。

## 颜色

| 角色 | 浅色 | 深色 |
|---|---|---|
| 画布 | `#f2f2ea` | `#0d1512` |
| 表面 | `#fbfcf8` | `#15211d` |
| 正文 | `#16271f` | `#f2f0e6` |
| 次级文字 | `#54665c` | `#a7b8ae` |
| 房间侧栏 | `#173c31` | `#0a1b15` |
| 信号/主操作 | `#c2451c` | `#ff7b52` |
| 自己的消息 | `#1d4b3c` | `#ff7b52` |

全部定义在 `frontend/src/styles/base.css` 的 `:root` 和 `@media (prefers-color-scheme: dark)`。
浅色正文、次级文字、主按钮文字、侧栏文字与强调色均按 WCAG AA 4.5:1 验证；亮橙填充在深色下配深色文字。

## 字体

- `Instrument Sans`：拉丁与数字，两枚本地字形（400 / 700）；跟页面一起打包，不走外网字体。
  来源与许可见 `frontend/src/assets/fonts/InstrumentSans-OFL.txt`（SIL OFL 1.1）。
- 中文走系统无衬线：`PingFang SC` → `Hiragino Sans GB` → `Microsoft YaHei` → `Noto Sans SC`。
- 房间名 26px/1.18，登录页大字 `clamp(60px, 7.4vw, 110px)`；正文 15px、行高 1.62；没有全大写眉毛字。

## 布局与记忆点

- **桌面 ≥861px**：300px 深松绿房间侧栏（房间名、连接状态、远程控制、本人与清空操作、在线成员）；
  右侧暖白聊天画布。输入框是一张不会遮住消息的浮动纸条（focus-within 显示一圈柿橙）。
- **手机 ≤860px**：侧栏收成一条深色顶栏；在线、远程、改昵称、清空保留 44px 图标按钮并都有可读名称。
  在线成员变成从右侧出现的深色抽屉。
- **加入页**：左边是深绿海报（大字「就在身边。」），虚线网络把一个个点连到橙色节点；右边是留昵称的表单。
  手机上收成深绿标题区和下方表单。
- **品牌记号**：两个节点 + 一条直线，`frontend/src/components/BrandMark.tsx`；它也出现在空聊天状态。
  它解释了产品：不绕远、不经过外网，同一网段直接连上。
- **圆角不统一**：输入框 14、气泡 18、输入纸条 22、对话框 22、头像 11；按钮不做成一片药丸。
- 没有背景渐变、玻璃卡片和散落动效。动效只用于 hover/active/焦点和用户触发的展开，全局尊重 `prefers-reduced-motion`。

## DSH 内嵌面板

`src/client/` 的「局域网聊天服务」面板也换成同一套语言，而不是只改浏览器聊天页：

- 顶部是**深松绿品牌头**：同一枚 Direct Line 记号、房间服务名、运行状态 + 在线数，右侧是「服务/设置」分段 tab。
- 服务页第一块是暗绿 **状态 hero**：大号「运行中」、地址摘要、运行时长和启动/停止/重启；禁用态的主操作会退成中性色，不再像可点的亮按钮。
- 远程授权卡里，系统权限变成**两张可换行的权限 tile**，待批准请求、进行中会话各自分组；真正有会话时卡片边框用橙色强调并保留红色警示。
- 访问地址和在线客户端在 600px 以上容器并排（1.15fr / 0.85fr），窄时自动叠成一列；客户端头像用名字首字，不再只有名字 + IP + 时间三列。设置页输入框、开关、保存按钮和日志都换成新的间距和圆角层级。
- 颜色优先沿用 DSH 的 `--dsw-alias-*` tokens 来兼容宿主浅/深主题；只有品牌头、状态 hero、信号橙 `#c2451c` 和少量状态色是局部固定值。
- `src/client/` 原来 15 个 `.js/.jsx` 模块全部迁成 `.ts/.tsx`（含 `useLanController.ts`、`model.ts`、`api.ts`、QR encoder）；连同新增的 `BrandMark.tsx`、`types.ts`、`env.d.ts` 共 18 个 `.ts/.tsx`。`src/client/tsconfig.json` 做严格类型检查；`src/client/tsconfig.build.json` 只给 esbuild 指定 `h` 的 classic JSX 输出（React 仍由 DSH 宿主提供）。新增 `src/client/types.ts` 定义服务、远程会话、权限和表单状态。

## 界面约定

- 新组件写 TS/TSX：浏览器端源码在 `frontend/src/components/`，DSH 面板在 `src/client/*.tsx`；两边都不能新增 `.js/.jsx`。
- 不手改 `web/` 与根 `client.js`：运行 `npm run build`（`build:web` + `build:client`）。`npm run typecheck` 会同时检查 `frontend/` 与 `src/client/`。
- 改颜色先改 token，不在组件里写 hex；浏览器端图标只用 `lucide-react`，DSH 面板只用内联 SVG 以免给宿主模块表增加依赖；用户的文本一律允许 `overflow-wrap:anywhere`。
- 触屏上可点区域至少 44×44px；桌面输入框的自动聚焦只在 `pointer: fine` 且宽度 >860px 时发生。
- 保留旧 E2E 依赖的 id（`gate-form`、`btn-remote`、`remote-dialog`、`text-input` 等）和数据属性。

## 已安装的 UI SKILL

这些是用户级技能，位于 `~/.dsh/skills/`，不随仓库提交：

- `frontend-design`（已有）— Anthropic 官方；来源 <https://github.com/anthropics/skills/tree/main/skills/frontend-design>。
  给方向、字体、留白和克制做判断。
- `ui-ux-pro-max`（本轮安装）— `nextlevelbuilder/ui-ux-pro-max-skill` commit `dc79809`，MIT，约 3.9MB；
  内置 194 条产品调色建议、风格/字体/UX 规则和只依赖 Python 标准库的本地检索脚本。
  用法：在技能目录里 `python3 scripts/search.py "productivity collaboration workspace tool" --design-system -p "LAN Chat" --density 7 --motion 2 --variance 5`。
- `web-design-guidelines`（本轮安装）— `vercel-labs/agent-skills` commit `18e8440`，MIT；
  自带固定版本的 Web 界面规则，审查时不用联网拉规则。

也看过但不安装的：`oil-ui`（方向对比流程较重）、`unslop-anything`（以审计/改造 AI 观感为主，
脚本和规则集偏重）、`ui-craft`（26 个技能、40MB，超出当前需要）、
`apple-design-skill`（Apple HIG 平台 reviewers）——对这个小工具不是最直接的收益。

## 画面

| 聊天 · 桌面（浅色） | 聊天 · 桌面（深色） |
|---|---|
| ![桌面浅色](screenshots/chat-desktop-light.png) | ![桌面深色](screenshots/chat-desktop-dark.png) |

| 聊天 · 手机 | 加入页 · 桌面 |
|---|---|
| ![手机聊天](screenshots/chat-mobile.png) | ![桌面加入页](screenshots/join-desktop.png) |

| 加入页 · 手机 | 远程控制 · 手机沉浸 |
|---|---|
| ![手机加入页](screenshots/join-mobile.png) | ![手机远程控制](screenshots/remote-mobile.png) |

![DSH 内嵌服务面板](screenshots/dsh-panel-service.png)

## 已验证

- `npm run typecheck`（frontend + src/client 两套 tsconfig）与 `npm test`（含 Vite 构建、client 装配、远程控制与 Hub 测试）通过。
- 20 项 React 浏览器 E2E 通过：加入、消息、改名、清空、远程授权/切屏/1×2×/拖动/刷新恢复/native fullscreen stub。
- 390×844 和 1280×900 下无横向溢出；390 宽度的所有可见交互控件（含在线成员抽屉关闭）≥44px；字体已加载。
- DSH 面板：`src/client/` 18 个 .ts/.tsx 文件严格类型检查通过，client bundle 不再 require `react/jsx-runtime`（React 由宿主提供）；重载真实 DSH 页面后，深松绿品牌头、状态 hero、远程权限 tile、地址/客户端两栏和设置表单均正常渲染。
- 截图里的测试数据来自 tmp Hub 的假 provider；“远程控制”画面是测试帧，不是真实桌面。
