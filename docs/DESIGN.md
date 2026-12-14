# UI 设计：直接连线（Direct Line）

这页不是后台仪表盘，也不是一个营销落地页。它是一个在同网段里把同事直接接在一起的工具：
打开就说话，准备好就传文件；需要时再请求看着或操作那台电脑。

视觉方向围绕一个词：**直接**。墨蓝的「房间侧栏」像一块立在桌边的房间门牌；
冷雾白画布留给内容；唯一的信号蓝只落在主操作、连接标记和「自己」的消息上，
像一条接通的线路，而不是一个会抢走注意力的暖色感叹号。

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
| 画布 | `#edf0f3` | `#0b1218` |
| 表面 | `#fbfcfe` | `#121d26` |
| 正文 | `#10202c` | `#eef4f9` |
| 次级文字 | `#536878` | `#99adbe` |
| 房间侧栏 | `#102433` | `#081723` |
| 信号/主操作 | `#235bd3` | `#75aefb` |
| 自己的消息 | `#1d4b80` | `#75aefb` |

全部定义在 `frontend/src/styles/base.css` 的 `:root` 和 `:root[data-theme="dark"]`。
浅色正文、次级文字、主按钮文字、侧栏文字与强调色均按 WCAG AA 4.5:1 验证（正文 14.5 / 17.0，
次级文字 5.1 / 8.2，主按钮文字 6.0 / 7.6）；深色高亮蓝配深墨文字，不再用橙色填充。
DSH 面板的固定品牌色同步为墨蓝 `#102433` 与信号蓝 `#235bd3`（暗底按钮用 `#75aefb` + `#061b33`），
其他颜色继续走宿主的 `--dsw-alias-*` tokens。

## 主题切换

- 加入页底部和桌面侧栏底部的「外观」是三档选择：**浅色 / 深色 / 系统**。手机端在在线成员抽屉底部。
- 偏好写入 `localStorage['lan-chat:theme']`；`storage` 事件让同源的其他标签页立即同步。
- `frontend/src/lib/theme.ts` 把偏好解析为 `<html data-theme="light|dark">`，同时维护
  `data-theme-preference`、`color-scheme` 与 `<meta name="theme-color">`；选「系统」时监听
  `prefers-color-scheme` 的变化。`frontend/src/hooks/useThemePreference.ts` 负责 React 状态。
- 明暗 token 不再挂在 `@media (prefers-color-scheme: dark)` 上，而是由 `data-theme` 决定；
  `frontend/src/main.tsx` 在挂载 React 前就从本地存储应用主题，刷新不会闪回浅色。
- DSH 内嵌面板继续跟随宿主浅/深主题；它自己的品牌墨蓝和信号蓝保持固定。

## 主机自控防护

- Hub 用 socket 的**对端地址**判断是否就在主机上：`127.0.0.0/8`、`::1`，或等于本机任意一块网卡的地址。
  `Host` / `Origin` 头不参与这个判断。
- 主机浏览器打开远程控制时，`/api/chat/remote/status` 返回 `host: true`；界面在「当前浏览器就在主机上」处停下，
  隐藏申请按钮，不进入等待，也不会创建会话。
- 服务端在 `/api/chat/remote/request` 再做一次拒绝（403 `remote-self`），不会创建会话；另一台设备输入正确控制密码后的拉帧照常。
- 原因：如果主机浏览器查看本机屏幕，远程画面会捕获到正在显示它的同一个页面，形成无限镜像循环。

![主机浏览器禁止控制自己](screenshots/remote-host-blocked.png)

## 控制密码与单控制者

- 主机在 DSH「局域网聊天服务 → 服务 → 远程控制 · 本机」设置控制密码（至少 8 位）。输入框是 `type=password` +
  `autocomplete=new-password`，只写不回显；设置成功只显示「已设置」。
- 服务端用随机盐 + `scrypt` 派生值保存；公开设置只带 `remotePasswordSet`，远程状态只带 `passwordSet`，
  不返回哈希或明文。管理员保存沿用原有 loopback fence。
- 访客点「远程控制」→ 输入控制密码 → 正确就**直接**创建控制会话，没有待批准和等待；错误显示行内错误。
  同一来源地址 60 秒内累计 5 次错误后暂时返回 429；正确密码也会等限速结束。
- 同一时间只允许一个控制会话：第二个观看者即使知道密码也会收到 409 `remote-busy`，界面显示
  「已经有其他人在控制这台电脑」并且不显示密码框；控制者断开后可重新检查、输入密码接管。
- 旧的「待批准 / 允许控制 / 仅观看 / 拒绝」流程已移除；密码建立的会话固定带控制权限，主机仍可随时停止。
  主机浏览器的自控拦截在所有密码校验之前生效，不能靠输入密码绕过。

| 输入控制密码 | 已被别人占用 |
|---|---|
| ![输入控制密码](screenshots/remote-password-input.png) | ![占用状态](screenshots/remote-busy.png) |

## 字体

- `Instrument Sans`：拉丁与数字，两枚本地字形（400 / 700）；跟页面一起打包，不走外网字体。
  来源与许可见 `frontend/src/assets/fonts/InstrumentSans-OFL.txt`（SIL OFL 1.1）。
- 中文走系统无衬线：`PingFang SC` → `Hiragino Sans GB` → `Microsoft YaHei` → `Noto Sans SC`。
- 房间名 26px/1.18，登录页大字 `clamp(60px, 7.4vw, 110px)`；正文 15px、行高 1.62；没有全大写眉毛字。

## 布局与记忆点

- **桌面 ≥861px**：300px 墨蓝房间侧栏（房间名、连接状态、远程控制、本人与清空操作、在线成员、外观）；
  右侧冷雾白聊天画布。输入框是一张不会遮住消息的浮动纸条（focus-within 显示一圈信号蓝）。
- **手机 ≤860px**：侧栏收成一条墨蓝顶栏；在线、远程、改昵称、清空保留 44px 图标按钮并都有可读名称。
  在线成员和「外观」变成从右侧出现的墨蓝抽屉。
- **加入页**：左边是墨蓝海报（大字「就在身边。」），虚线网络把一个个点连到信号蓝节点；右边是留昵称的表单。
  手机上方是墨蓝标题区、下方表单和主题选择。
- **品牌记号**：两个节点 + 一条直线，`frontend/src/components/BrandMark.tsx`；它也出现在空聊天状态。
  它解释了产品：不绕远、不经过外网，同一网段直接连上。
- **圆角不统一**：输入框 14、气泡 18、输入纸条 22、对话框 22、头像 11；按钮不做成一片药丸。
- 没有背景渐变、玻璃卡片和散落动效。动效只用于 hover/active/焦点和用户触发的展开，全局尊重 `prefers-reduced-motion`。

## DSH 内嵌面板

`src/client/` 的「局域网聊天服务」面板也换成同一套语言，而不是只改浏览器聊天页：

- 顶部是**墨蓝品牌头**：同一枚 Direct Line 记号、房间服务名、运行状态 + 在线数，右侧是「服务/设置」分段 tab。
- 服务页第一块是墨蓝 **状态 hero**：大号「运行中」、地址摘要、运行时长和启动/停止/重启；禁用态的主操作会退成中性色，不再像可点的亮按钮。
- 远程控制卡里，控制密码设置区（已设置/未设置、密码输入、保存反馈）和两张可换行的系统权限 tile 分组；进行中会话单列，真正有会话时卡片边框用信号蓝强调并保留红色警示。
- 访问地址和在线客户端在 600px 以上容器并排（1.15fr / 0.85fr），窄时自动叠成一列；客户端头像用名字首字，不再只有名字 + IP + 时间三列。设置页输入框、开关、保存按钮和日志都换成新的间距和圆角层级。
- 颜色优先沿用 DSH 的 `--dsw-alias-*` tokens 来兼容宿主浅/深主题；只有品牌头、状态 hero、信号蓝 `#235bd3`、暗底按钮 `#75aefb` 和少量状态色是局部固定值。
- `src/client/` 原来 15 个 `.js/.jsx` 模块全部迁成 `.ts/.tsx`（含 `useLanController.ts`、`model.ts`、`api.ts`、QR encoder）；连同新增的 `BrandMark.tsx`、`useRemotePassword.ts`、`types.ts`、`env.d.ts` 共 19 个 `.ts/.tsx`。`src/client/tsconfig.json` 做严格类型检查；`src/client/tsconfig.build.json` 只给 esbuild 指定 `h` 的 classic JSX 输出（React 仍由 DSH 宿主提供）。新增 `src/client/types.ts` 定义服务、远程会话、权限和表单状态。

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

## 已验证

- `npm run typecheck`（frontend + src/client 两套 tsconfig）与 `npm test`（含 Vite 构建、client 装配、远程控制与 Hub 测试）通过。
- 20 项 React 浏览器 E2E 回归通过（已改为密码表单）：加入、消息、改名、清空、密码控制/切屏/1×2×/拖动/刷新恢复/native fullscreen stub。
- 控制密码 E2E（9 项）：密码框可输入；手机 390px 表单不溢出且输入框/按钮 ≥44px、字号 16px；错误密码被拒且不建会话；正确密码直接进入控制画面；第二个人被 409 拒绝；
  第二人界面显示占用且没有密码框；原控制者停止后重新检查可接管；未设密码时不能提交；无控制台错误。
- 服务端测试：`remote-control.test.mjs` 9 项（含并发 `claim` 只有一个成功）、`remote-http.test.mjs` 16 项
  （含缺密码 400、错密码 403、5 次失败 429、重连宽限与主机地址判断）、admin-harness 验证保存的 settings 不含明文密码。
- 新增 20 项主题 E2E：加入页/侧栏三档选择、明暗即时切换、系统外观实时跟随、刷新保留、显式浅色压过系统深色、
  `theme-color`/`color-scheme` 更新、手机主题按钮均 ≥44px、390×844 与 1280×900 无横向溢出。
- 主机自控防护 E2E（5 项）：本机浏览器打开远程控制只显示主机提示，不提供密码或申请表单、无画布；
  直接 POST 也返回 403 `remote-self` 且无会话；重新检查后仍为主机提示；关闭后无残留会话。
- 390×844 和 1280×900 下无横向溢出；390 宽度的所有可见交互控件（含在线成员抽屉关闭）≥44px；字体已加载。
- DSH 面板：`src/client/` 19 个 .ts/.tsx 文件严格类型检查通过，client bundle 不再 require `react/jsx-runtime`（React 由宿主提供）；重新打开真实 DSH 的「局域网聊天服务」标签后，墨蓝品牌头、状态 hero、远程权限 tile、地址/客户端两栏和设置表单均正常渲染。
- 截图里的测试数据来自 tmp Hub 的假 provider；“远程控制”画面是测试帧，不是真实桌面。