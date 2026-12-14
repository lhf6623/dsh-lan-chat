// dsh-lan-chat —— Client 半边（浏览器）。
//
// 单文件、无构建：React 由宿主模块表提供。
// 入口只有一处：conversation.view 顶部「对话 / 轨迹 / 统计」之后的插件标签。
// 面板只管理 Hub 服务：GET /api/lan/service、GET/POST /api/lan/settings，
// SSE /api/lan/events；启动/停止/重启走 POST /api/lan/service。
// 不读取、不显示任何聊天正文。
window.__ModuleLoader__.load({
  id: 'dsh-lan-chat',
  factory(require) {
    const React = require('react')
    const h = React.createElement
    const NS = 'dsh-lan-chat'
    const MAX_LOGS = 100
    const SHOWN_LOGS = 40

    // 单文件无构建的 client 无法 import/fetch 包内的 locale JSON（DSH 的 /plugins
    // 只服务 client bundle 和 assets），所以这里保留一份与 locale/*.json 同键的
    // 内联字典作为 ctx.locale 的注册来源；locale JSON 供插件元数据与 i18n 工具使用。
    const ZH = {
      title: '局域网服务',
      launcher: '局域网服务',
      viewTab: '局域网聊天服务',
      open: '打开局域网服务管理面板',
      close: '关闭',
      service: '服务',
      settings: '设置',
      statusRunning: '运行中',
      statusStopped: '已停止',
      statusStarting: '启动中',
      statusStopping: '停止中',
      statusError: '错误',
      statusUnknown: '未知',
      serviceStoppedHint: '服务未运行，点击“启动”开始监听。',
      serviceStartingHint: '正在启动，请稍候…',
      online: '在线',
      port: '端口',
      portUnknown: '端口未知',
      uptime: '运行时长',
      addresses: '访问地址',
      clients: '在线客户端',
      logs: '最近日志',
      liveStatus: '实时',
      offlineStatus: '已断开',
      connectingStatus: '连接中',
      start: '启动',
      stop: '停止',
      restart: '重启',
      starting: '启动中…',
      stopping: '停止中…',
      restarting: '重启中…',
      retry: '重试',
      copy: '复制',
      copied: '已复制',
      copyFailed: '复制失败，请手动选择地址复制。',
      openPage: '打开',
      openChat: '打开聊天页',
      openChatStopped: '服务未运行，无法打开聊天页。',
      openChatBlocked: '浏览器阻止了新窗口，请手动打开访问地址。',
      noAddresses: '还没有可用地址。',
      scanQr: '手机扫码打开',
      noClients: '当前没有在线客户端。',
      noLogs: '暂无日志。',
      loading: '正在读取服务状态…',
      loadFailed: '读取服务状态失败。',
      settingsLoadFailed: '读取设置失败，当前显示服务已知值。',
      requestFailed: '请求失败，请稍后再试。',
      actionFailed: '操作失败',
      save: '保存',
      saving: '保存中…',
      saveFailed: '保存失败。',
      saved: '已保存。',
      restartHint: '端口已修改，需要重启服务后生效。',
      portHint: '默认 47110，范围 1–65535。',
      roomName: '房间名',
      roomNamePlaceholder: '例如：研发部',
      autoStart: 'DSH 启动时自动启动服务',
      autoStartHint: '开启后 DSH 启动时会自动监听。',
      maxClients: '最大客户端数',
      maxClientsHint: '范围 1–100。',
      invalidPort: '端口需为 1–65535 的整数。',
      invalidMaxClients: '最大客户端数需为 1–100 的整数。',
      settingsSection: '服务配置',
      serviceError: '服务错误',
      sseDown: '实时连接已断开，正在自动重试。',
      sseConnecting: '正在连接实时更新…',
      sseLive: '实时更新已连接',
      unnamed: '未命名客户端',
      joined: '加入时间',
      ip: 'IP',
      noChatContent: '此面板只管理服务，不显示聊天内容。',
      remoteTitle: '远程控制 · 本机（macOS）',
      remoteTitlePlatform: '远程控制 · 本机（{platform}）',
      remoteOn: '已开启',
      remoteOff: '已关闭',
      remoteAllowSwitch: '允许远程控制请求',
      remoteIntro: '受控的是运行 Hub 的这台电脑，浏览器端无需安装。每次连接都需要在这里明确批准，可随时停止。仅限可信局域网使用。',
      remoteOffHint: '远程控制已关闭。开启后，新的连接请求会显示在这里等待批准。',
      remoteServiceStoppedHint: '服务未运行，启动服务后才能接收远程控制请求。',
      remoteUnsupported: '当前平台不支持本机远程控制。',
      remoteErrorLabel: '远程控制错误',
      remoteActionFailed: '远程控制操作失败。',
      remoteErrServiceStopped: '服务未运行，请先启动服务。',
      remoteErrNotFound: '该请求已不存在，可能已被处理或过期。',
      remoteErrBusy: '已有远程控制会话，请先停止。',
      remoteErrBadAction: '远程控制请求无效。',
      remotePermissions: '系统权限',
      remotePermScreen: '屏幕录制',
      remotePermAccessibility: '辅助功能',
      remotePermGranted: '已授权',
      remotePermDenied: '未授权',
      remotePermUnchecked: '尚未检查',
      remotePermGrantHint: '请到系统设置中为 DeepSeek Harness 授予此权限。',
      remotePendingTitle: '待批准请求',
      remoteNoPending: '当前没有待批准请求。',
      remotePendingPrompt: '{name} 请求控制这台电脑',
      remoteRequestedAt: '请求时间：{time}',
      remoteScreen: '屏幕：{name}',
      remoteApproveControl: '允许控制',
      remoteApproveView: '仅观看',
      remoteDeny: '拒绝',
      remoteSessions: '进行中的会话',
      remoteNoSessions: '当前没有远程会话。',
      remoteControlling: '正在控制',
      remoteViewing: '仅观看',
      remoteStartedAt: '开始时间：{time}',
      remoteActiveTitle: '远程控制正在进行',
      remoteActiveWarning: '这台电脑的屏幕和输入可能正被对方操作。如非本人授权，请立即停止。',
      remoteStop: '停止远程控制',
      remoteStopping: '正在停止…',
      remoteWorking: '处理中…',
      uptimeDay: '天',
      uptimeHour: '小时',
      uptimeMinute: '分',
      uptimeSecond: '秒',
    }

    const EN = {
      title: 'LAN service',
      launcher: 'LAN service',
      viewTab: 'LAN chat service',
      open: 'Open the LAN service manager',
      close: 'Close',
      service: 'Service',
      settings: 'Settings',
      statusRunning: 'Running',
      statusStopped: 'Stopped',
      statusStarting: 'Starting',
      statusStopping: 'Stopping',
      statusError: 'Error',
      statusUnknown: 'Unknown',
      serviceStoppedHint: 'The service is not running. Choose Start to begin listening.',
      serviceStartingHint: 'Starting; this may take a moment.',
      online: 'online',
      port: 'Port',
      portUnknown: 'Port unknown',
      uptime: 'Uptime',
      addresses: 'Addresses',
      clients: 'Online clients',
      logs: 'Recent logs',
      liveStatus: 'Live',
      offlineStatus: 'Offline',
      connectingStatus: 'Connecting',
      start: 'Start',
      stop: 'Stop',
      restart: 'Restart',
      starting: 'Starting…',
      stopping: 'Stopping…',
      restarting: 'Restarting…',
      retry: 'Retry',
      copy: 'Copy',
      copied: 'Copied',
      copyFailed: 'Copy failed; select the address and copy it manually.',
      openPage: 'Open',
      openChat: 'Open chat page',
      openChatStopped: 'The service is not running, so the chat page cannot open.',
      openChatBlocked: 'The browser blocked the new window; open the address manually.',
      noAddresses: 'No address yet.',
      scanQr: 'Scan to open',
      noClients: 'No clients online.',
      noLogs: 'No logs yet.',
      loading: 'Loading service status…',
      loadFailed: 'Failed to load service status.',
      settingsLoadFailed: 'Failed to load settings; showing values known from the service.',
      requestFailed: 'Request failed. Try again.',
      actionFailed: 'Action failed',
      save: 'Save',
      saving: 'Saving…',
      saveFailed: 'Save failed.',
      saved: 'Saved.',
      restartHint: 'Port changed; restart the service for it to take effect.',
      portHint: 'Default 47110, range 1–65535.',
      roomName: 'Room name',
      roomNamePlaceholder: 'For example: Engineering',
      autoStart: 'Start the service with DSH',
      autoStartHint: 'The service starts listening when DSH starts.',
      maxClients: 'Maximum clients',
      maxClientsHint: 'Range 1–100.',
      invalidPort: 'Port must be an integer from 1 to 65535.',
      invalidMaxClients: 'Maximum clients must be an integer from 1 to 100.',
      settingsSection: 'Service configuration',
      serviceError: 'Service error',
      sseDown: 'Live updates disconnected; retrying automatically.',
      sseConnecting: 'Connecting live updates…',
      sseLive: 'Live updates connected',
      unnamed: 'Unnamed client',
      joined: 'Joined',
      ip: 'IP',
      noChatContent: 'This panel manages the service only and never shows chat content.',
      remoteTitle: 'Remote control · This computer (macOS)',
      remoteTitlePlatform: 'Remote control · This computer ({platform})',
      remoteOn: 'On',
      remoteOff: 'Off',
      remoteAllowSwitch: 'Allow remote control requests',
      remoteIntro: 'This controls the computer running the Hub; the browser needs no install. Every connection must be approved here, and you can stop it at any time. Use only on a trusted LAN.',
      remoteOffHint: 'Remote control is off. When enabled, new connection requests appear here for approval.',
      remoteServiceStoppedHint: 'The service is not running. Start it to receive remote control requests.',
      remoteUnsupported: 'This platform does not support remote control of this computer.',
      remoteErrorLabel: 'Remote control error',
      remoteActionFailed: 'Remote control action failed.',
      remoteErrServiceStopped: 'The service is not running. Start it first.',
      remoteErrNotFound: 'This request no longer exists; it may have been handled or expired.',
      remoteErrBusy: 'A remote control session is already active. Stop it first.',
      remoteErrBadAction: 'That remote control request is not valid.',
      remotePermissions: 'System permissions',
      remotePermScreen: 'Screen Recording',
      remotePermAccessibility: 'Accessibility',
      remotePermGranted: 'Granted',
      remotePermDenied: 'Not granted',
      remotePermUnchecked: 'Not checked yet',
      remotePermGrantHint: 'Grant this permission to DeepSeek Harness in System Settings.',
      remotePendingTitle: 'Pending requests',
      remoteNoPending: 'No pending requests.',
      remotePendingPrompt: '{name} is requesting to control this computer',
      remoteRequestedAt: 'Requested: {time}',
      remoteScreen: 'Screen: {name}',
      remoteApproveControl: 'Allow control',
      remoteApproveView: 'View only',
      remoteDeny: 'Deny',
      remoteSessions: 'Active sessions',
      remoteNoSessions: 'No active sessions.',
      remoteControlling: 'Controlling',
      remoteViewing: 'View only',
      remoteStartedAt: 'Started: {time}',
      remoteActiveTitle: 'Remote control is active',
      remoteActiveWarning: 'Someone may be viewing or operating this computer. If you did not authorize it, stop now.',
      remoteStop: 'Stop remote control',
      remoteStopping: 'Stopping…',
      remoteWorking: 'Working…',
      uptimeDay: 'd',
      uptimeHour: 'h',
      uptimeMinute: 'm',
      uptimeSecond: 's',
    }

    const CSS = `
.dlan-launcher{position:fixed;right:20px;bottom:20px;z-index:60;display:flex;align-items:center;gap:8px;
  height:38px;padding:0 14px;border-radius:19px;border:1px solid var(--dsw-alias-border-l2);
  background:var(--dsw-alias-bg-overlay);color:var(--dsw-alias-label-primary);cursor:pointer;
  font:inherit;font-size:13px;box-shadow:0 6px 20px color-mix(in srgb, var(--dsw-alias-bg-mask-3) 35%, transparent)}
.dlan-launcher:hover{border-color:var(--dsw-alias-border-selected)}
.dlan-launcher-label{white-space:nowrap}
.dlan-panel :focus-visible,.dlan-launcher:focus-visible{outline:2px solid var(--dsw-alias-state-business-primary);outline-offset:2px}
.dlan-dot{width:8px;height:8px;border-radius:50%;background:var(--dsw-alias-state-idle-primary);flex:0 0 auto}
.dlan-dot[data-status="running"]{background:var(--dsw-alias-state-success-primary)}
.dlan-dot[data-status="starting"],.dlan-dot[data-status="stopping"]{background:var(--dsw-alias-state-warn-primary)}
.dlan-dot[data-status="error"]{background:var(--dsw-alias-state-error-primary)}
.dlan-dot-small{width:6px;height:6px}
.dlan-badge{min-width:18px;height:18px;padding:0 5px;border-radius:9px;font-size:11px;line-height:18px;
  text-align:center;background:var(--dsw-alias-button-ghost-active-fill);color:var(--dsw-alias-label-primary)}
.dlan-panel{position:fixed;right:20px;bottom:68px;z-index:61;width:420px;max-width:calc(100vw - 40px);
  height:min(78vh,620px);display:flex;flex-direction:column;border-radius:14px;overflow:hidden;
  border:1px solid var(--dsw-alias-border-l2);background:var(--dsw-alias-bg-layer-1);
  color:var(--dsw-alias-label-primary);box-shadow:0 18px 48px color-mix(in srgb, var(--dsw-alias-bg-mask-3) 55%, transparent);
  font-size:13px}
.dlan-view{display:flex;flex:1 1 auto;min-height:0;height:100%;box-sizing:border-box;overflow:hidden;
  padding:20px 24px calc(var(--dsh-composer-height, 152px) + 20px)}
.dlan-view-inner{display:flex;flex:1 1 auto;min-height:0;width:100%;max-width:980px;margin:0 auto}
.dlan-panel.dlan-panel-embedded{position:static;inset:auto;flex:1 1 auto;width:100%;height:100%;
  max-width:none;max-height:none;border-radius:14px;box-shadow:none;min-height:0}
.dlan-panel-embedded .dlan-head{padding:12px 16px}
.dlan-panel-embedded .dlan-body{padding:14px 16px 18px}
.dlan-head{display:flex;align-items:center;gap:8px;flex-wrap:wrap;padding:10px 12px;border-bottom:1px solid var(--dsw-alias-border-l1);
  background:var(--dsw-alias-bg-layer-2);flex:0 0 auto}
.dlan-head-main{display:flex;flex-direction:column;gap:2px;min-width:0;flex:1 1 120px}
.dlan-title{font-weight:600}
.dlan-head-sub{color:var(--dsw-alias-label-secondary);font-size:12px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.dlan-tabs{display:flex;gap:4px;margin-left:auto;padding:2px;border-radius:8px;background:var(--dsw-alias-bg-layer-1);
  border:1px solid var(--dsw-alias-border-l1)}
.dlan-tab{border:0;background:transparent;color:var(--dsw-alias-label-secondary);font:inherit;font-size:12px;
  padding:4px 10px;border-radius:6px;cursor:pointer}
.dlan-tab:hover{background:var(--dsw-alias-interactive-bg-hover)}
.dlan-tab[data-active="true"]{color:var(--dsw-alias-label-primary);background:var(--dsw-alias-button-ghost-active-fill)}
.dlan-icon-btn{border:0;background:transparent;color:var(--dsw-alias-label-secondary);font-size:18px;line-height:1;
  cursor:pointer;padding:4px 6px;border-radius:6px}
.dlan-icon-btn:hover{color:var(--dsw-alias-label-primary);background:var(--dsw-alias-interactive-bg-hover)}
.dlan-banner{display:flex;align-items:center;gap:8px;padding:7px 12px;border-bottom:1px solid var(--dsw-alias-border-l1);
  background:var(--dsw-alias-interactive-bg-hover-danger);color:var(--dsw-alias-state-error-primary);font-size:12px;flex:0 0 auto}
.dlan-banner span{flex:1 1 auto;min-width:0;overflow-wrap:anywhere}
.dlan-banner-btn{flex:0 0 auto;height:24px;padding:0 9px;border-radius:6px;cursor:pointer;font:inherit;font-size:11px;
  color:var(--dsw-alias-state-error-primary);background:transparent;border:1px solid var(--dsw-alias-border-l2)}
.dlan-banner-btn:hover{background:var(--dsw-alias-interactive-bg-hover)}
.dlan-body{flex:1 1 auto;overflow-y:auto;padding:10px 12px 12px;display:flex;flex-direction:column;gap:10px;min-height:0}
.dlan-card{border:1px solid var(--dsw-alias-border-l1);background:var(--dsw-alias-bg-layer-2);border-radius:10px;padding:10px}
.dlan-card-head{display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:8px;
  font-size:12px;font-weight:600;color:var(--dsw-alias-label-secondary)}
.dlan-status{display:flex;align-items:center;gap:10px;min-width:0}
.dlan-status-text{min-width:0;flex:1 1 auto}
.dlan-status-name{font-weight:600;font-size:14px}
.dlan-sub{color:var(--dsw-alias-label-secondary);font-size:12px;overflow-wrap:anywhere}
.dlan-pill{flex:0 0 auto;font-size:11px;padding:3px 8px;border-radius:10px;background:var(--dsw-alias-bg-overlay);
  color:var(--dsw-alias-label-secondary);white-space:nowrap}
.dlan-actions{display:flex;flex-wrap:wrap;gap:6px;margin-top:10px}
.dlan-btn{height:30px;padding:0 12px;border-radius:8px;cursor:pointer;font:inherit;font-size:12px;
  border:1px solid var(--dsw-alias-border-l2);background:var(--dsw-alias-bg-layer-3);color:var(--dsw-alias-label-primary);
  white-space:nowrap;text-decoration:none;display:inline-flex;align-items:center;justify-content:center}
.dlan-btn:hover{background:var(--dsw-alias-interactive-bg-hover)}
.dlan-btn[disabled]{opacity:.5;cursor:default;pointer-events:none}
.dlan-btn-primary{background:var(--dsw-alias-button-primary-fill);color:var(--dsw-alias-label-on-color);border-color:transparent}
.dlan-btn-primary:hover{background:var(--dsw-alias-button-primary-hover)}
.dlan-btn-danger{color:var(--dsw-alias-state-error-primary)}
.dlan-btn-danger:hover{background:var(--dsw-alias-interactive-bg-hover-danger)}
.dlan-btn-small{height:26px;padding:0 9px;font-size:11px}
.dlan-link-btn{cursor:pointer}
.dlan-addr-list,.dlan-client-list{list-style:none;margin:0;padding:0}
 .dlan-addr-list{display:flex;flex-direction:column;gap:10px}
 .dlan-addr-row{display:flex;align-items:center;gap:12px;min-width:0;padding:8px 0;
   border-top:1px solid var(--dsw-alias-border-l1)}
 .dlan-addr-row:first-child{border-top:0;padding-top:0}
 .dlan-qr{flex:0 0 auto;width:104px;height:104px;padding:6px;box-sizing:border-box;border-radius:8px;
   background:#fff;border:1px solid var(--dsw-alias-border-l1)}
 .dlan-qr svg{display:block;width:100%;height:100%}
 .dlan-addr-main{display:flex;flex:1 1 160px;min-width:0;flex-direction:column;gap:8px}
 .dlan-addr-actions{display:flex;flex-wrap:wrap;gap:6px}
 .dlan-addr-text{min-width:0;font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:11px;
  overflow-wrap:anywhere;word-break:break-all}
.dlan-client{display:grid;grid-template-columns:minmax(0,1fr) auto;gap:2px 8px;padding:7px 0;
  border-top:1px solid var(--dsw-alias-border-l1)}
.dlan-client:first-child{border-top:0;padding-top:0}
.dlan-client-name{font-weight:500;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.dlan-client-ip{grid-column:1;font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:11px;
  color:var(--dsw-alias-label-secondary);overflow-wrap:anywhere}
.dlan-client-time{grid-column:2;grid-row:1 / span 2;align-self:center;font-size:11px;color:var(--dsw-alias-label-caption);white-space:nowrap}
.dlan-logs{display:flex;flex-direction:column;gap:2px;max-height:170px;overflow-y:auto;
  font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:11px;line-height:1.5}
.dlan-log-row{display:flex;gap:6px;min-width:0}
.dlan-log-time{flex:0 0 auto;color:var(--dsw-alias-label-caption)}
.dlan-log-msg{min-width:0;overflow-wrap:anywhere;white-space:pre-wrap;color:var(--dsw-alias-label-secondary)}
.dlan-log-row[data-level="warn"] .dlan-log-msg{color:var(--dsw-alias-state-warn-label)}
.dlan-log-row[data-level="error"] .dlan-log-msg{color:var(--dsw-alias-state-error-primary)}
.dlan-live{display:inline-flex;align-items:center;gap:5px;font-weight:400;font-size:11px;color:var(--dsw-alias-label-secondary)}
.dlan-empty{padding:8px 0;color:var(--dsw-alias-label-secondary);font-size:12px;line-height:1.6}
.dlan-empty-center{margin:auto;max-width:280px;text-align:center}
.dlan-err{color:var(--dsw-alias-state-error-primary);font-size:12px;line-height:1.5;overflow-wrap:anywhere;margin-top:8px}
.dlan-note{font-size:11px;line-height:1.5;color:var(--dsw-alias-label-caption);overflow-wrap:anywhere}
.dlan-warn{color:var(--dsw-alias-state-warn-label)}
.dlan-field{display:flex;flex-direction:column;gap:5px;margin-bottom:10px}
.dlan-field:last-child{margin-bottom:0}
.dlan-field label{font-size:12px;color:var(--dsw-alias-label-secondary)}
.dlan-input{width:100%;box-sizing:border-box;height:32px;padding:0 9px;border-radius:8px;font:inherit;font-size:13px;
  color:var(--dsw-alias-label-primary);background:var(--dsw-alias-bg-base);border:1px solid var(--dsw-alias-border-l2)}
.dlan-input:focus{outline:2px solid var(--dsw-alias-state-business-primary);outline-offset:-1px}
.dlan-hint{font-size:11px;line-height:1.5;color:var(--dsw-alias-label-caption)}
.dlan-switch-row{display:flex;align-items:flex-start;gap:10px;margin-bottom:10px}
.dlan-switch-copy{flex:1 1 auto;min-width:0}
.dlan-switch-copy strong{display:block;font-size:12px;font-weight:500;color:var(--dsw-alias-label-primary)}
.dlan-switch{flex:0 0 auto;position:relative;width:38px;height:22px;padding:0;border-radius:11px;cursor:pointer;
  border:1px solid var(--dsw-alias-border-l2);background:var(--dsw-alias-interactive-bg-active)}
.dlan-switch[aria-checked="true"]{background:var(--dsw-alias-state-success-primary);border-color:transparent}
.dlan-switch[disabled]{opacity:.5;cursor:default;pointer-events:none}
.dlan-switch-knob{position:absolute;top:2px;left:2px;width:16px;height:16px;border-radius:50%;
  background:var(--dsw-alias-switch-thumb);transition:transform .15s ease;
  box-shadow:0 1px 2px color-mix(in srgb, var(--dsw-alias-bg-mask-3) 30%, transparent)}
.dlan-switch[aria-checked="true"] .dlan-switch-knob{transform:translateX(16px)}
.dlan-save-note{font-size:12px;line-height:1.5;color:var(--dsw-alias-state-success-primary);margin-bottom:8px;overflow-wrap:anywhere}
.dlan-save-error{font-size:12px;line-height:1.5;color:var(--dsw-alias-state-error-primary);margin-bottom:8px;overflow-wrap:anywhere}
.dlan-remote .dlan-card-head{margin-bottom:10px}
.dlan-remote-group{margin-top:12px;padding-top:10px;border-top:1px solid var(--dsw-alias-border-l1)}
.dlan-remote-perm{display:flex;align-items:flex-start;justify-content:space-between;gap:10px;padding:6px 0}
.dlan-remote-perm + .dlan-remote-perm{border-top:1px solid var(--dsw-alias-border-l1)}
.dlan-remote-perm-main{min-width:0;display:flex;flex-direction:column;gap:4px}
.dlan-remote-perm-label{font-size:12px;font-weight:500}
.dlan-remote-perm[data-state="granted"] .dlan-pill{color:var(--dsw-alias-state-success-primary)}
.dlan-remote-perm[data-state="denied"] .dlan-pill{color:var(--dsw-alias-state-error-primary)}
.dlan-remote-list{list-style:none;margin:0;padding:0;display:flex;flex-direction:column;gap:8px}
.dlan-remote-request{padding:8px;border-radius:8px;border:1px solid var(--dsw-alias-border-l1);background:var(--dsw-alias-bg-base)}
.dlan-remote-request-text{font-size:12px;line-height:1.5;overflow-wrap:anywhere}
.dlan-remote-request .dlan-actions{margin-top:8px}
.dlan-remote-request .dlan-note{margin-top:4px}
.dlan-remote-alert{padding:8px 10px;border-radius:8px;
  border:1px solid color-mix(in srgb, var(--dsw-alias-state-error-primary) 45%, transparent);
  background:var(--dsw-alias-interactive-bg-hover-danger);color:var(--dsw-alias-state-error-primary);
  font-size:12px;line-height:1.5;margin-bottom:8px}
.dlan-remote-alert strong{display:block;font-weight:600;margin-bottom:2px}
.dlan-remote-session{display:flex;flex-wrap:wrap;align-items:center;gap:4px 8px;padding:8px 0;
  border-top:1px solid var(--dsw-alias-border-l1)}
.dlan-remote-session:first-child{border-top:0;padding-top:0}
.dlan-remote-session-name{font-weight:500;min-width:0;flex:1 1 120px;overflow-wrap:anywhere}
.dlan-remote-session-time{flex:1 1 100%;font-size:11px;color:var(--dsw-alias-label-secondary)}
.dlan-remote-mode[data-mode="control"]{color:var(--dsw-alias-state-error-primary);
  background:var(--dsw-alias-interactive-bg-hover-danger)}
/* 顶栏标签默认会被宿主截到 88px；我们的插件名较长，放开这一格，完整显示。
   只影响 View 标签的文本宽度，不改变按钮/布局。 */
[data-conversation-tabs] [role="tab"] [class*="tabLabel"]{max-width:none}
@media (prefers-reduced-motion:reduce){.dlan-switch-knob{transition:none}}
@media (max-width:520px){
  .dlan-launcher{right:12px;bottom:12px;height:36px;padding:0 12px}
  .dlan-panel{right:12px;bottom:60px;width:calc(100vw - 24px);max-width:calc(100vw - 24px);height:min(80vh,640px);border-radius:12px}
  .dlan-view{padding:12px 12px calc(var(--dsh-composer-height, 152px) + 12px)}
  .dlan-panel-embedded{border-radius:10px}
  .dlan-panel-embedded .dlan-head{padding:10px 12px}
  .dlan-panel-embedded .dlan-body{padding:10px}
  .dlan-qr{width:88px;height:88px;padding:4px}
  .dlan-addr-row{gap:10px}
  .dlan-head{padding:8px 10px}
  .dlan-body{padding:8px}
}
@media (max-height:520px){.dlan-panel{height:calc(100vh - 84px)}}
`

    function installStyles() {
      const existing = document.querySelector('style[data-plugin-css="' + NS + '/panel.css"]')
      if (existing) return () => {}
      const tag = document.createElement('style')
      tag.dataset.plugin = NS
      tag.dataset.pluginCss = NS + '/panel.css'
      tag.textContent = CSS
      document.head.appendChild(tag)
      return () => tag.remove()
    }

    function isZh(active) {
      return String(active || '').toLowerCase().startsWith('zh')
    }

    function readLocale(ctx) {
      try {
        const snapshot = ctx && ctx.locale && typeof ctx.locale.getSnapshot === 'function' ? ctx.locale.getSnapshot() : null
        return String((snapshot && (snapshot.active || snapshot.locale)) || 'zh')
      } catch {
        return 'zh'
      }
    }

    function withDetail(base, error) {
      const detail = error && error.message ? String(error.message) : ''
      return detail && detail !== base ? base + ' (' + detail + ')' : base
    }

    function toNumber(value) {
      if (value === null || value === undefined || value === '') return null
      const number = Number(value)
      return Number.isFinite(number) ? number : null
    }

    function toInt(value) {
      const number = toNumber(value)
      return number == null ? null : Math.trunc(number)
    }

    function timestamp(value) {
      if (typeof value === 'string') {
        const parsed = Date.parse(value)
        return Number.isFinite(parsed) ? parsed : null
      }
      if (typeof value === 'number' && Number.isFinite(value)) {
        return value < 1e11 ? value * 1000 : value
      }
      return null
    }

    function statusFrom(source) {
      const raw = source && (source.status !== undefined ? source.status : source.state !== undefined ? source.state : source.phase)
      if (typeof raw === 'string') {
        const status = raw.trim().toLowerCase()
        if (['running', 'started', 'up', 'listening', 'online', 'active'].indexOf(status) >= 0) return 'running'
        if (['starting', 'booting', 'pending', 'opening'].indexOf(status) >= 0) return 'starting'
        if (['stopping', 'closing', 'shutting-down', 'shutdown'].indexOf(status) >= 0) return 'stopping'
        if (['stopped', 'idle', 'down', 'offline', 'closed', 'disabled'].indexOf(status) >= 0) return 'stopped'
        if (['error', 'failed', 'failure', 'crashed'].indexOf(status) >= 0) return 'error'
      }
      // Host 契约里 running / starting / error 是三个独立字段：error 优先，
      // 其次是 starting（重启中 running 可能仍为 true），最后才是 running。
      if (source && (source.error || source.lastError)) return 'error'
      if (source && source.starting === true) return 'starting'
      if (source && source.running === true) return 'running'
      if (source && source.running === false) return 'stopped'
      return 'unknown'
    }

    function statusKey(status) {
      if (status === 'running') return 'statusRunning'
      if (status === 'stopped') return 'statusStopped'
      if (status === 'starting') return 'statusStarting'
      if (status === 'stopping') return 'statusStopping'
      if (status === 'error') return 'statusError'
      return 'statusUnknown'
    }

    function normalizeUrls(items, fallbackPort) {
      const result = []
      const seen = Object.create(null)
      for (const item of items || []) {
        let url = ''
        let label = ''
        if (typeof item === 'string') {
          url = item
        } else if (item && typeof item === 'object') {
          if (typeof item.url === 'string') url = item.url
          else if (typeof item.href === 'string') url = item.href
          else {
            const host = item.address || item.host || item.ip || item.name
            const port = toInt(item.port) != null ? toInt(item.port) : fallbackPort
            if (host) url = /^https?:\/\//i.test(String(host)) ? String(host) : 'http://' + host + (port != null ? ':' + port : '')
          }
          if (typeof item.label === 'string') label = item.label
          else if (typeof item.name === 'string' && !url) label = item.name
        }
        if (!url) continue
        if (!/^https?:\/\//i.test(url)) url = 'http://' + url
        if (seen[url]) continue
        seen[url] = true
        result.push({ url, label: label || url.replace(/^https?:\/\//i, '') })
      }
      return result
    }

    function normalizeClients(items) {
      const result = []
      const seen = Object.create(null)
      for (let index = 0; index < (items || []).length; index += 1) {
        const item = items[index]
        if (typeof item === 'string') {
          result.push({ id: item, name: item, ip: '', joinedAt: null })
          continue
        }
        if (!item || typeof item !== 'object') continue
        if (item.online === false || item.connected === false) continue
        const id = item.id != null ? item.id : item.clientId != null ? item.clientId : item.peerId != null ? item.peerId : item.name != null ? item.name : 'client-' + index
        if (seen[id]) continue
        seen[id] = true
        const name = item.name != null ? item.name : item.nick != null ? item.nick : item.displayName != null ? item.displayName : item.clientName != null ? item.clientName : ''
        const ip = item.ip != null ? item.ip : item.address != null ? item.address : item.host != null ? item.host : ''
        const joinedAt = item.joinedAt != null ? item.joinedAt : item.joined != null ? item.joined : item.connectedAt != null ? item.connectedAt : item.at != null ? item.at : item.time
        result.push({ id: String(id), name: String(name || ''), ip: String(ip || ''), joinedAt: joinedAt != null ? joinedAt : null })
      }
      return result
    }

    function triState(value) {
      if (value === true || value === 'true') return true
      if (value === false || value === 'false') return false
      return null
    }

    function normalizeRemotePending(items) {
      const result = []
      const seen = Object.create(null)
      if (!Array.isArray(items)) return result
      for (let index = 0; index < items.length; index += 1) {
        const item = items[index]
        if (!item || typeof item !== 'object') continue
        const rawId = item.id != null ? item.id : item.requestId != null ? item.requestId : ''
        const id = rawId === '' ? '' : String(rawId)
        if (!id || seen[id]) continue
        seen[id] = true
        const rawName = item.clientName != null ? item.clientName : item.name != null ? item.name : item.client != null ? item.client : ''
        const at = item.at != null ? item.at : item.requestedAt != null ? item.requestedAt : item.time != null ? item.time : null
        result.push({ id, clientName: rawName == null ? '' : String(rawName), at })
      }
      return result
    }

    function normalizeRemoteSessions(items) {
      const result = []
      if (!Array.isArray(items)) return result
      for (let index = 0; index < items.length; index += 1) {
        const item = items[index]
        if (!item || typeof item !== 'object') continue
        const rawId = item.id != null ? item.id : item.sessionId != null ? item.sessionId : 'session-' + index
        const rawName = item.clientName != null ? item.clientName : item.name != null ? item.name : item.client != null ? item.client : ''
        const startedAt = item.startedAt != null ? item.startedAt : item.started != null ? item.started : item.at != null ? item.at : null
        const lastSeenAt = item.lastSeenAt != null ? item.lastSeenAt : item.lastSeen != null ? item.lastSeen : null
        result.push({
          id: String(rawId),
          clientName: rawName == null ? '' : String(rawName),
          control: item.control === true || item.control === 'true',
          displayId: item.displayId != null ? String(item.displayId) : '',
          displayLabel: item.displayLabel != null ? String(item.displayLabel) : '',
          startedAt,
          lastSeenAt,
        })
      }
      return result
    }

    function normalizeRemoteDisplays(items) {
      const result = []
      if (!Array.isArray(items)) return result
      const seen = Object.create(null)
      for (const item of items) {
        if (!item || typeof item !== 'object') continue
        const id = item.id != null ? String(item.id) : ''
        if (!id || seen[id]) continue
        seen[id] = true
        result.push({
          id,
          label: typeof item.label === 'string' && item.label ? item.label : 'Display ' + id,
          width: Number(item.width) || 0,
          height: Number(item.height) || 0,
          primary: item.primary === true,
        })
      }
      return result
    }

    function normalizeRemote(input, previous) {
      const source = input && typeof input === 'object' && !Array.isArray(input) ? input : null
      const prev = previous && typeof previous === 'object' && !Array.isArray(previous) ? previous : null
      if (!source) return prev
      const prevPermissions = prev && prev.permissions && typeof prev.permissions === 'object' ? prev.permissions : {}
      const rawPermissions = source.permissions && typeof source.permissions === 'object' && !Array.isArray(source.permissions) ? source.permissions : null
      const boolFrom = (key) => {
        if (source[key] !== undefined) return source[key] === true || source[key] === 'true'
        return !!(prev && (prev[key] === true || prev[key] === 'true'))
      }
      let screen = triState(prevPermissions.screen)
      let accessibility = triState(prevPermissions.accessibility)
      if (rawPermissions) {
        if (rawPermissions.screen !== undefined) screen = triState(rawPermissions.screen)
        if (rawPermissions.accessibility !== undefined) accessibility = triState(rawPermissions.accessibility)
      }
      return {
        enabled: boolFrom('enabled'),
        supported: boolFrom('supported'),
        platform: typeof source.platform === 'string' ? source.platform : prev && typeof prev.platform === 'string' ? prev.platform : '',
        active: boolFrom('active'),
        pending: Array.isArray(source.pending) ? normalizeRemotePending(source.pending) : prev && Array.isArray(prev.pending) ? prev.pending : [],
        sessions: Array.isArray(source.sessions) ? normalizeRemoteSessions(source.sessions) : prev && Array.isArray(prev.sessions) ? prev.sessions : [],
        displays: Array.isArray(source.displays) ? normalizeRemoteDisplays(source.displays) : prev && Array.isArray(prev.displays) ? prev.displays : [],
        permissions: { screen, accessibility },
        error: source.error !== undefined ? (source.error == null ? '' : String(source.error)) : prev && prev.error != null ? String(prev.error) : '',
      }
    }

    function interpolate(template, token, value) {
      return String(template == null ? '' : template).split(token).join(String(value == null ? '' : value))
    }

    let LOG_SEQ = 0
    function nextLogId() {
      LOG_SEQ += 1
      return 'dlan-log-' + LOG_SEQ
    }

    function normalizeLog(entry) {
      if (entry == null) return null
      if (typeof entry === 'string') return { id: nextLogId(), at: null, level: 'info', message: entry }
      if (typeof entry !== 'object') return null
      const message = entry.message != null ? entry.message : entry.text != null ? entry.text : entry.msg != null ? entry.msg : entry.line
      if (message == null || message === '') return null
      const at = entry.at != null ? entry.at : entry.time != null ? entry.time : entry.timestamp != null ? entry.timestamp : entry.ts
      const rawLevel = String(entry.level != null ? entry.level : entry.kind != null ? entry.kind : entry.type != null ? entry.type : 'info').toLowerCase()
      const level = rawLevel === 'warning' ? 'warn' : rawLevel === 'err' ? 'error' : rawLevel
      return { id: entry.id != null ? String(entry.id) : nextLogId(), at: at != null ? at : null, level, message: String(message) }
    }

    function normalizeSettings(input) {
      const source = input && typeof input === 'object' ? input : {}
      const port = toInt(source.port)
      const maxClients = toInt(source.maxClients != null ? source.maxClients : source.max)
      return {
        port: port != null ? port : null,
        roomName: typeof source.roomName === 'string' ? source.roomName : typeof source.room === 'string' ? source.room : '',
        autoStart: source.autoStart === true || source.autoStart === 'true',
        maxClients: maxClients != null ? maxClients : null,
        remoteControl: source.remoteControl === true || source.remoteControl === 'true',
      }
    }

    function formFromSettings(input) {
      const source = input && typeof input === 'object' ? input : {}
      return {
        port: source.port != null && source.port !== '' ? String(source.port) : '',
        roomName: typeof source.roomName === 'string' ? source.roomName : '',
        autoStart: source.autoStart === true,
        maxClients: source.maxClients != null && source.maxClients !== '' ? String(source.maxClients) : '',
      }
    }

    function sameForm(left, right) {
      return left.port === right.port && left.roomName === right.roomName && left.autoStart === right.autoStart && left.maxClients === right.maxClients
    }

    function baseService() {
      return {
        status: 'unknown',
        running: false,
        port: null,
        urls: [],
        clients: [],
        logs: [],
        onlineCount: 0,
        uptimeMs: null,
        uptimeAt: 0,
        uptimeText: '',
        roomName: '',
        maxClients: null,
        error: '',
        settings: null,
        remote: null,
        updatedAt: 0,
      }
    }

    function unwrapService(input) {
      if (!input || typeof input !== 'object' || Array.isArray(input)) return null
      if (input.service && typeof input.service === 'object' && !Array.isArray(input.service)) return input.service
      if (input.state && typeof input.state === 'object' && !Array.isArray(input.state)) return input.state
      return input
    }

    function mergeService(previous, input) {
      const base = previous ? Object.assign({}, previous) : baseService()
      const source = unwrapService(input)
      if (!source) return base

      const explicitStatus = source.status !== undefined || source.state !== undefined || source.phase !== undefined || source.running !== undefined || source.starting !== undefined || source.error !== undefined || source.lastError !== undefined
      if (explicitStatus) base.status = statusFrom(source)
      base.running = base.status === 'running' || base.status === 'starting'

      const settingsSource = source.settings && typeof source.settings === 'object' && !Array.isArray(source.settings) ? source.settings : null
      const port = toInt(source.port != null ? source.port : source.listenPort != null ? source.listenPort : source.httpPort != null ? source.httpPort : settingsSource ? settingsSource.port : null)
      if (port != null) base.port = port

      const rawUrls = source.urls != null ? source.urls : source.accessUrls != null ? source.accessUrls : source.addresses != null ? source.addresses : typeof source.url === 'string' ? [source.url] : null
      if (Array.isArray(rawUrls)) base.urls = normalizeUrls(rawUrls, base.port)

      const rawClients = source.clients != null ? source.clients : source.onlineClients != null ? source.onlineClients : source.peers != null ? source.peers : source.connections
      if (Array.isArray(rawClients)) base.clients = normalizeClients(rawClients)

      const rawLogs = source.logs != null ? source.logs : source.recentLogs
      if (Array.isArray(rawLogs)) {
        base.logs = rawLogs.map(normalizeLog).filter(Boolean).slice(-MAX_LOGS)
      }

      const online = toInt(source.onlineCount != null ? source.onlineCount : source.clientCount != null ? source.clientCount : source.online)
      base.onlineCount = online != null ? Math.max(0, online) : base.clients.length

      const room = source.roomName != null ? source.roomName : source.room
      if (typeof room === 'string') base.roomName = room

      const maxClients = toInt(source.maxClients != null ? source.maxClients : source.max != null ? source.max : settingsSource ? settingsSource.maxClients : null)
      if (maxClients != null) base.maxClients = maxClients
      if (settingsSource) base.settings = Object.assign({}, base.settings || {}, settingsSource)
      if (source.remote && typeof source.remote === 'object' && !Array.isArray(source.remote)) {
        base.remote = normalizeRemote(source.remote, base.remote)
      }

      const error = source.error != null ? source.error : source.lastError
      if (error != null && error !== '') base.error = String(error)
      else if (base.status !== 'error') base.error = ''

      if (base.status === 'stopped' || base.status === 'error') {
        base.uptimeMs = null
        base.uptimeText = ''
      } else {
        const startedAt = timestamp(source.startedAt != null ? source.startedAt : source.started_at != null ? source.started_at : source.startTime)
        const uptimeMs = toNumber(source.uptimeMs)
        const uptimeSec = toNumber(source.uptimeSec != null ? source.uptimeSec : typeof source.uptime === 'number' ? source.uptime : null)
        if (startedAt != null) {
          base.uptimeMs = Math.max(0, Date.now() - startedAt)
          base.uptimeAt = Date.now()
        } else if (uptimeMs != null) {
          base.uptimeMs = uptimeMs
          base.uptimeAt = Date.now()
        } else if (uptimeSec != null) {
          base.uptimeMs = uptimeSec * 1000
          base.uptimeAt = Date.now()
        } else if (typeof source.uptime === 'string') {
          base.uptimeText = source.uptime
          base.uptimeMs = null
        }
      }

      base.updatedAt = Date.now()
      return base
    }

    function appendLog(previous, raw) {
      const entry = normalizeLog(raw)
      if (!entry) return previous
      const base = previous ? Object.assign({}, previous) : baseService()
      base.logs = (base.logs || []).concat(entry).slice(-MAX_LOGS)
      return base
    }

    function pickService(payload) {
      if (!payload || typeof payload !== 'object') return null
      if (payload.service && typeof payload.service === 'object' && !Array.isArray(payload.service)) return payload.service
      if (payload.state && typeof payload.state === 'object' && !Array.isArray(payload.state)) return payload.state
      const type = typeof payload.type === 'string' ? payload.type : ''
      if (type === 'service' || type === 'status' || type === 'ready') return payload
      if (payload.running !== undefined || payload.status !== undefined || payload.port !== undefined || payload.urls !== undefined || payload.clients !== undefined) return payload
      return null
    }

    function pickLog(payload) {
      if (!payload || typeof payload !== 'object') return null
      if (payload.log && typeof payload.log === 'object' && !Array.isArray(payload.log)) return payload.log
      if (payload.entry && typeof payload.entry === 'object' && !Array.isArray(payload.entry)) return payload.entry
      if (payload.type === 'log') return payload
      return null
    }

    function formatTime(value, active) {
      const ms = timestamp(value)
      if (ms == null) return ''
      try {
        const date = new Date(ms)
        const now = new Date()
        const sameDay = date.toDateString() === now.toDateString()
        const options = sameDay
          ? { hour: '2-digit', minute: '2-digit', second: '2-digit' }
          : { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }
        return date.toLocaleTimeString(isZh(active) ? 'zh-CN' : 'en-US', options)
      } catch {
        return ''
      }
    }

    function formatUptime(ms, t) {
      const total = Math.max(0, Math.floor(ms / 1000))
      const days = Math.floor(total / 86400)
      const hours = Math.floor((total % 86400) / 3600)
      const minutes = Math.floor((total % 3600) / 60)
      const seconds = total % 60
      if (days > 0) return days + t('uptimeDay') + ' ' + hours + t('uptimeHour')
      if (hours > 0) return hours + t('uptimeHour') + ' ' + minutes + t('uptimeMinute')
      if (minutes > 0) return minutes + t('uptimeMinute') + ' ' + seconds + t('uptimeSecond')
      return seconds + t('uptimeSecond')
    }

    async function requestJson(path, options) {
      const init = Object.assign({ cache: 'no-store', credentials: 'same-origin' }, options || {})
      let timer = null
      if (typeof AbortController === 'function') {
        const controller = new AbortController()
        init.signal = controller.signal
        timer = setTimeout(() => {
          try { controller.abort() } catch { /* 已结束 */ }
        }, 10000)
      }
      try {
        const response = await fetch(path, init)
        const text = await response.text()
        let payload = null
        try { payload = text ? JSON.parse(text) : null } catch { payload = null }
        if (!response.ok) {
          const detail = payload && (payload.error || payload.message) ? String(payload.error || payload.message) : 'HTTP ' + response.status
          const failure = new Error(detail)
          failure.payload = payload
          throw failure
        }
        if (!payload || typeof payload !== 'object') throw new Error('invalid response')
        if (payload.ok === false) {
          const failure = new Error(payload.error || payload.message || 'failed')
          failure.payload = payload
          throw failure
        }
        return payload
      } finally {
        if (timer != null) clearTimeout(timer)
      }
    }

    async function copyText(text) {
      try {
        if (typeof navigator !== 'undefined' && navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
          await navigator.clipboard.writeText(text)
          return true
        }
      } catch { /* 退回复制框 */ }
      try {
        if (typeof document === 'undefined' || !document.body) return false
        const area = document.createElement('textarea')
        area.value = text
        area.setAttribute('readonly', '')
        area.style.position = 'fixed'
        area.style.opacity = '0'
        document.body.appendChild(area)
        area.select()
        const ok = typeof document.execCommand === 'function' && document.execCommand('copy')
        document.body.removeChild(area)
        return !!ok
      } catch {
        return false
      }
    }

    // ---------------------------------------------------------------- 二维码
    // 纯 JS 的 QR 编码器：字节模式、版本 3-M（29×29）、固定 mask 0。
    // 只用于把局域网访问地址画成 SVG，不联网、不依赖第三方库。
    const QR_SIZE = 29
    const QR_DATA_CODEWORDS = 44
    const QR_ECC_CODEWORDS = 26
    const QR_ALIGNMENT = [6, 22]
    const QR_EXP = new Array(512)
    const QR_LOG = new Array(256)
    ;(() => {
      let value = 1
      for (let i = 0; i < 255; i += 1) {
        QR_EXP[i] = value
        QR_LOG[value] = i
        value <<= 1
        if (value & 0x100) value ^= 0x11d
      }
      for (let i = 255; i < 512; i += 1) QR_EXP[i] = QR_EXP[i - 255]
    })()

    function qrGfMul(a, b) {
      if (!a || !b) return 0
      return QR_EXP[QR_LOG[a] + QR_LOG[b]]
    }

    function qrRsGenerator(degree) {
      let poly = [1]
      for (let i = 0; i < degree; i += 1) {
        const next = new Array(poly.length + 1).fill(0)
        for (let j = 0; j < poly.length; j += 1) {
          next[j] ^= poly[j]
          next[j + 1] ^= qrGfMul(poly[j], QR_EXP[i])
        }
        poly = next
      }
      return poly
    }

    function qrRsEncode(data, degree) {
      const gen = qrRsGenerator(degree)
      const result = data.concat(new Array(degree).fill(0))
      for (let i = 0; i < data.length; i += 1) {
        const factor = result[i]
        if (!factor) continue
        for (let j = 0; j < gen.length; j += 1) result[i + j] ^= qrGfMul(gen[j], factor)
      }
      return result.slice(data.length)
    }

    function qrDataCodewords(bytes) {
      if (bytes.length > QR_DATA_CODEWORDS - 2) return null
      const bits = []
      const push = (value, length) => {
        for (let i = length - 1; i >= 0; i -= 1) bits.push((value >>> i) & 1)
      }
      push(0b0100, 4)
      push(bytes.length, 8)
      for (const byte of bytes) push(byte, 8)
      push(0, Math.min(4, QR_DATA_CODEWORDS * 8 - bits.length))
      while (bits.length % 8) bits.push(0)
      const out = []
      for (let i = 0; i < bits.length; i += 8) {
        let byte = 0
        for (let j = 0; j < 8; j += 1) byte = (byte << 1) | bits[i + j]
        out.push(byte)
      }
      const pads = [0xec, 0x11]
      let pad = 0
      while (out.length < QR_DATA_CODEWORDS) {
        out.push(pads[pad])
        pad ^= 1
      }
      return out
    }

    function qrSet(matrix, fn, row, col, value) {
      if (row < 0 || col < 0 || row >= QR_SIZE || col >= QR_SIZE) return
      matrix[row][col] = value
      fn[row][col] = true
    }

    function qrFinder(matrix, fn, row, col) {
      for (let r = -1; r <= 7; r += 1) {
        for (let c = -1; c <= 7; c += 1) {
          const rr = row + r
          const cc = col + c
          if (rr < 0 || cc < 0 || rr >= QR_SIZE || cc >= QR_SIZE) continue
          const dark = r >= 0 && r <= 6 && c >= 0 && c <= 6 && (
            r === 0 || r === 6 || c === 0 || c === 6 || (r >= 2 && r <= 4 && c >= 2 && c <= 4)
          )
          qrSet(matrix, fn, rr, cc, dark)
        }
      }
    }

    function qrAlignment(matrix, fn, row, col) {
      for (let r = -2; r <= 2; r += 1) {
        for (let c = -2; c <= 2; c += 1) {
          qrSet(matrix, fn, row + r, col + c, Math.max(Math.abs(r), Math.abs(c)) !== 1)
        }
      }
    }

    function qrFormatBits(matrix, fn) {
      const data = 0 // ECC level M, mask 0
      let rem = data
      for (let i = 0; i < 10; i += 1) rem = (rem << 1) ^ ((rem >>> 9) * 0x537)
      const bits = ((data << 10) | rem) ^ 0x5412
      const bit = (index) => ((bits >>> index) & 1) !== 0
      for (let i = 0; i <= 5; i += 1) qrSet(matrix, fn, i, 8, bit(i))
      qrSet(matrix, fn, 7, 8, bit(6))
      qrSet(matrix, fn, 8, 8, bit(7))
      qrSet(matrix, fn, 8, 7, bit(8))
      for (let i = 9; i < 15; i += 1) qrSet(matrix, fn, 8, 14 - i, bit(i))
      for (let i = 0; i < 8; i += 1) qrSet(matrix, fn, 8, QR_SIZE - 1 - i, bit(i))
      for (let i = 8; i < 15; i += 1) qrSet(matrix, fn, QR_SIZE - 15 + i, 8, bit(i))
      qrSet(matrix, fn, QR_SIZE - 8, 8, true)
    }

    function qrMatrix(text) {
      if (typeof TextEncoder !== 'function') return null
      const bytes = Array.from(new TextEncoder().encode(String(text)))
      const data = qrDataCodewords(bytes)
      if (!data) return null
      const codewords = data.concat(qrRsEncode(data, QR_ECC_CODEWORDS))
      const matrix = Array.from({ length: QR_SIZE }, () => new Array(QR_SIZE).fill(false))
      const fn = Array.from({ length: QR_SIZE }, () => new Array(QR_SIZE).fill(false))

      qrFinder(matrix, fn, 0, 0)
      qrFinder(matrix, fn, 0, QR_SIZE - 7)
      qrFinder(matrix, fn, QR_SIZE - 7, 0)
      for (let i = 8; i < QR_SIZE - 8; i += 1) {
        qrSet(matrix, fn, 6, i, i % 2 === 0)
        qrSet(matrix, fn, i, 6, i % 2 === 0)
      }
      for (const row of QR_ALIGNMENT) {
        for (const col of QR_ALIGNMENT) {
          if ((row === 6 && col === 6) || (row === 6 && col === QR_SIZE - 7) || (row === QR_SIZE - 7 && col === 6)) continue
          qrAlignment(matrix, fn, row, col)
        }
      }
      qrFormatBits(matrix, fn)
      qrSet(matrix, fn, 4 * 3 + 9, 8, true)

      let bitIndex = 0
      for (let right = QR_SIZE - 1; right >= 1; right -= 2) {
        if (right === 6) right = 5
        for (let vert = 0; vert < QR_SIZE; vert += 1) {
          for (let j = 0; j < 2; j += 1) {
            const col = right - j
            const upward = ((right + 1) & 2) === 0
            const row = upward ? QR_SIZE - 1 - vert : vert
            if (fn[row][col]) continue
            let value = false
            if (bitIndex < codewords.length * 8) {
              value = ((codewords[bitIndex >>> 3] >>> (7 - (bitIndex & 7))) & 1) !== 0
            }
            bitIndex += 1
            matrix[row][col] = value
          }
        }
      }

      for (let row = 0; row < QR_SIZE; row += 1) {
        for (let col = 0; col < QR_SIZE; col += 1) {
          if (!fn[row][col] && (row + col) % 2 === 0) matrix[row][col] = !matrix[row][col]
        }
      }
      qrFormatBits(matrix, fn)
      return matrix
    }

    const qrCache = new Map()
    function qrFor(text) {
      if (qrCache.has(text)) return qrCache.get(text)
      const matrix = qrMatrix(text)
      let value = null
      if (matrix) {
        let path = ''
        for (let row = 0; row < QR_SIZE; row += 1) {
          for (let col = 0; col < QR_SIZE; col += 1) {
            if (matrix[row][col]) path += 'M' + col + ' ' + row + 'h1v1h-1z'
          }
        }
        value = { size: QR_SIZE, path }
      }
      qrCache.set(text, value)
      return value
    }

    function qrElement(url, label) {
      const qr = qrFor(url)
      if (!qr) return null
      return h(
        'div',
        { className: 'dlan-qr', title: label },
        h(
          'svg',
          {
            viewBox: '-4 -4 ' + (qr.size + 8) + ' ' + (qr.size + 8),
            role: 'img',
            'aria-label': label,
            shapeRendering: 'crispEdges',
          },
          h('rect', { x: '-4', y: '-4', width: String(qr.size + 8), height: String(qr.size + 8), fill: '#ffffff' }),
          h('path', { d: qr.path, fill: '#000000' }),
        ),
      )
    }

    function LanApp(props) {
      const { ctx } = props
      const isEmbedded = !!props.embedded
      const idBase = isEmbedded ? 'dlan-view' : 'dlan-panel'
      const panelBodyId = idBase
      const tabServiceId = idBase + '-tab-service'
      const tabSettingsId = idBase + '-tab-settings'
      const [active, setActive] = React.useState(() => readLocale(ctx))
      React.useEffect(() => {
        try {
          if (!ctx.locale || typeof ctx.locale.subscribe !== 'function') return undefined
          const sync = () => setActive(readLocale(ctx))
          return ctx.locale.subscribe(sync)
        } catch {
          return undefined
        }
      }, [ctx])

      const t = React.useCallback((key) => {
        const dict = isZh(active) ? ZH : EN
        return dict[key] != null ? dict[key] : key
      }, [active])
      const tRef = React.useRef(t)
      tRef.current = t

      const [open, setOpen] = React.useState(!!isEmbedded)
      const [tab, setTab] = React.useState('service')
      const [service, setService] = React.useState(null)
      const [settings, setSettings] = React.useState(null)
      const [form, setForm] = React.useState({ port: '', roomName: '', autoStart: false, maxClients: '' })
      const formDirtyRef = React.useRef(false)
      const [loadError, setLoadError] = React.useState('')
      const [settingsError, setSettingsError] = React.useState('')
      const [actionError, setActionError] = React.useState('')
      const [actionPending, setActionPending] = React.useState(null)
      const [sseState, setSseState] = React.useState('connecting')
      const [saving, setSaving] = React.useState(false)
      const [saveNote, setSaveNote] = React.useState('')
      const [saveError, setSaveError] = React.useState('')
      const [copiedUrl, setCopiedUrl] = React.useState('')
      const [remotePendingAction, setRemotePendingAction] = React.useState('')
      const [remoteError, setRemoteError] = React.useState('')
      const [now, setNow] = React.useState(() => Date.now())
      const copyTimerRef = React.useRef(null)
      const bodyRef = React.useRef(null)
      const remotePendingRef = React.useRef('')

      const applySettings = React.useCallback((next) => {
        setSettings(next)
        if (!formDirtyRef.current) {
          setForm((current) => {
            const target = formFromSettings(next)
            return sameForm(current, target) ? current : target
          })
        }
      }, [])

      const applyRemote = React.useCallback((nextRemote) => {
        setService((previous) => {
          if (!previous) return previous
          return Object.assign({}, previous, {
            remote: normalizeRemote(nextRemote, previous.remote),
            updatedAt: Date.now(),
          })
        })
      }, [])

      const refreshService = React.useCallback(async () => {
        try {
          const payload = await requestJson('/api/lan/service')
          const value = payload.service != null ? payload.service : payload.state != null ? payload.state : payload
          if (!value || typeof value !== 'object') throw new Error('empty service')
          setService((previous) => mergeService(previous, value))
          setLoadError('')
        } catch (error) {
          setLoadError(withDetail(tRef.current('loadFailed'), error))
        }
      }, [])

      const loadSettings = React.useCallback(async () => {
        try {
          const payload = await requestJson('/api/lan/settings')
          applySettings(normalizeSettings(payload.settings != null ? payload.settings : payload.config != null ? payload.config : payload))
          setSettingsError('')
        } catch (error) {
          setSettingsError(withDetail(tRef.current('settingsLoadFailed'), error))
        }
      }, [applySettings])

      const handleEvent = React.useCallback((payload) => {
        if (!payload || typeof payload !== 'object') return
        const type = typeof payload.type === 'string' ? payload.type : ''
        const nextService = pickService(payload)
        if (nextService) {
          setService((previous) => mergeService(previous, nextService))
          setLoadError('')
          if (nextService.settings && typeof nextService.settings === 'object') {
            applySettings(normalizeSettings(nextService.settings))
            setSettingsError('')
          }
        }
        if (type === 'remote') {
          const rawRemote = payload.remote && typeof payload.remote === 'object' && !Array.isArray(payload.remote) ? payload.remote : payload
          applyRemote(rawRemote)
        }
        const nextLog = pickLog(payload)
        if (nextLog) setService((previous) => appendLog(previous, nextLog))
        if (type === 'settings' && payload.settings && typeof payload.settings === 'object') {
          applySettings(normalizeSettings(payload.settings))
          setSettingsError('')
          if (typeof payload.settings.remoteControl === 'boolean') applyRemote({ enabled: payload.settings.remoteControl })
        }
        if (type === 'error') setLoadError(String(payload.message || payload.error || tRef.current('requestFailed')))
      }, [applySettings, applyRemote])

      React.useEffect(() => {
        refreshService()
        loadSettings()
      }, [refreshService, loadSettings])

      React.useEffect(() => {
        let source = null
        if (typeof EventSource !== 'function') {
          setSseState('down')
          return undefined
        }
        try {
          source = new EventSource('/api/lan/events')
        } catch {
          setSseState('down')
          return undefined
        }
        source.onopen = () => setSseState('live')
        source.onmessage = (event) => {
          let payload = null
          try { payload = JSON.parse(event.data) } catch { return }
          handleEvent(payload)
        }
        source.onerror = () => setSseState('down')
        return () => {
          try { source.close() } catch { /* 已关闭 */ }
        }
      }, [handleEvent])

      React.useEffect(() => {
        if (sseState !== 'down') return undefined
        const timer = setInterval(() => { refreshService() }, 12000)
        return () => clearInterval(timer)
      }, [sseState, refreshService])

      React.useEffect(() => {
        if (!open) return undefined
        setNow(Date.now())
        if (!service || service.status !== 'running') return undefined
        const timer = setInterval(() => setNow(Date.now()), 1000)
        return () => clearInterval(timer)
      }, [open, service])

      React.useEffect(() => {
        if (!open) return undefined
        refreshService()
        loadSettings()
        return undefined
      }, [open, refreshService, loadSettings])

      React.useEffect(() => {
        if (!open || isEmbedded) return undefined
        const onKeyDown = (event) => {
          if (event.key === 'Escape') setOpen(false)
        }
        document.addEventListener('keydown', onKeyDown)
        return () => document.removeEventListener('keydown', onKeyDown)
      }, [open])

      React.useEffect(() => () => {
        if (copyTimerRef.current != null) clearTimeout(copyTimerRef.current)
      }, [])

      React.useEffect(() => {
        const node = bodyRef.current
        if (node) node.scrollTop = 0
      }, [tab])

      // 设置值首次到达、或服务里带了配置时同步表单；用户改过就不覆盖。
      React.useEffect(() => {
        if (formDirtyRef.current) return
        const source = settings || (service && service.settings) || (service ? {
          port: service.port,
          roomName: service.roomName,
          autoStart: service.settings ? service.settings.autoStart : false,
          maxClients: service.maxClients,
        } : null)
        if (!source) return
        const target = formFromSettings(source)
        setForm((current) => (sameForm(current, target) ? current : target))
      }, [settings, service])

      const status = service ? service.status : 'unknown'
      const statusLabel = t(statusKey(status))
      const onlineCount = service && Number.isFinite(service.onlineCount) ? service.onlineCount : service ? service.clients.length : 0
      const urls = service ? service.urls : []
      const clients = service ? service.clients : []
      const logs = service ? service.logs : []
      const bannerText = loadError || actionError
      const primaryUrl = urls.length > 0 ? urls[0].url : ''
      const fallbackHost = typeof window !== 'undefined' && window.location && window.location.hostname ? window.location.hostname : '127.0.0.1'
      const chatUrl = primaryUrl || (service && service.port != null ? 'http://' + fallbackHost + ':' + service.port : '')
      const canOpenChat = !!(service && status === 'running' && chatUrl)
      const openChatHint = status === 'running' ? t('noAddresses') : t('openChatStopped')
      const remote = service && service.remote && typeof service.remote === 'object'
        ? service.remote
        : {
            enabled: !!(settings && settings.remoteControl === true),
            supported: false,
            platform: '',
            active: false,
            pending: [],
            sessions: [],
            permissions: { screen: null, accessibility: null },
            error: '',
          }
      const remotePendingRequests = Array.isArray(remote.pending) ? remote.pending : []
      const remoteSessionsList = Array.isArray(remote.sessions) ? remote.sessions : []
      const remotePermissions = remote.permissions && typeof remote.permissions === 'object' ? remote.permissions : { screen: null, accessibility: null }
      const remoteHasActiveSession = remote.active === true || remoteSessionsList.length > 0
      let uptimeText = ''
      if (service) {
        if (service.uptimeText) uptimeText = service.uptimeText
        else if (service.uptimeMs != null) {
          const elapsed = Math.max(0, now - (service.uptimeAt || now))
          uptimeText = formatUptime(service.uptimeMs + elapsed, t)
        }
      }

      const toggle = () => {
        setOpen((value) => {
          if (!value) setActionError('')
          return !value
        })
      }

      const updateForm = (patch) => {
        formDirtyRef.current = true
        setSaveNote('')
        setSaveError('')
        setForm((current) => Object.assign({}, current, patch))
      }

      const retryAll = () => {
        setLoadError('')
        setActionError('')
        setSaveError('')
        refreshService()
        loadSettings()
      }

      const runAction = async (action) => {
        if (actionPending) return
        setActionPending(action)
        setActionError('')
        try {
          const payload = await requestJson('/api/lan/service', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ action }),
          })
          if (payload.service && typeof payload.service === 'object') {
            setService((previous) => mergeService(previous, payload.service))
          } else {
            setService((previous) => {
              if (!previous) return previous
              const nextStatus = action === 'stop' ? 'stopped' : 'starting'
              return Object.assign({}, previous, { status: nextStatus, starting: nextStatus === 'starting', running: false, updatedAt: Date.now() })
            })
          }
          setLoadError('')
          await refreshService()
        } catch (error) {
          const failedService = error && error.payload && error.payload.service
          if (failedService && typeof failedService === 'object') setService((previous) => mergeService(previous, failedService))
          else refreshService()
          setActionError(withDetail(tRef.current('actionFailed'), error))
        } finally {
          setActionPending(null)
        }
      }

      const remoteErrorMessage = (error) => {
        const rawCode = error && error.payload && error.payload.error != null ? error.payload.error : error && error.message != null ? error.message : ''
        const code = String(rawCode || '').trim()
        if (code === 'service-stopped') return tRef.current('remoteErrServiceStopped')
        if (code === 'not-found') return tRef.current('remoteErrNotFound')
        if (code === 'remote-busy') return tRef.current('remoteErrBusy')
        if (code === 'bad-action') return tRef.current('remoteErrBadAction')
        return withDetail(tRef.current('remoteActionFailed'), error)
      }

      const runRemoteRequest = async (pendingKey, path, body) => {
        if (remotePendingRef.current) return
        remotePendingRef.current = pendingKey
        setRemotePendingAction(pendingKey)
        setRemoteError('')
        try {
          const payload = await requestJson(path, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify(body),
          })
          const remoteControl = body && typeof body.remoteControl === 'boolean' ? body.remoteControl : null
          let responseRemote = payload.remote && typeof payload.remote === 'object' && !Array.isArray(payload.remote) ? payload.remote : null
          if (responseRemote && remoteControl != null && responseRemote.enabled === undefined) {
            responseRemote = Object.assign({}, responseRemote, { enabled: remoteControl })
          }
          if (responseRemote) applyRemote(responseRemote)
          const responseService = payload.service && typeof payload.service === 'object' && !Array.isArray(payload.service) ? payload.service : null
          if (responseService) {
            setService((previous) => {
              const merged = mergeService(previous, responseService)
              const serviceRemote = responseService.remote && typeof responseService.remote === 'object' ? responseService.remote : null
              if (remoteControl != null && !(serviceRemote && serviceRemote.enabled !== undefined)) {
                merged.remote = normalizeRemote({ enabled: remoteControl }, merged.remote)
              }
              return merged
            })
          } else if (remoteControl != null && !responseRemote) {
            setService((previous) => {
              if (!previous) return previous
              return Object.assign({}, previous, {
                remote: normalizeRemote({ enabled: remoteControl }, previous.remote),
                updatedAt: Date.now(),
              })
            })
          }
          if (payload.settings && typeof payload.settings === 'object' && !Array.isArray(payload.settings)) {
            const nextSettings = normalizeSettings(payload.settings)
            if (remoteControl != null && payload.settings.remoteControl === undefined) nextSettings.remoteControl = remoteControl
            applySettings(nextSettings)
          }
        } catch (error) {
          const failedService = error && error.payload && error.payload.service
          if (failedService && typeof failedService === 'object') setService((previous) => mergeService(previous, failedService))
          const failedRemote = error && error.payload && error.payload.remote
          if (failedRemote && typeof failedRemote === 'object') applyRemote(failedRemote)
          setRemoteError(remoteErrorMessage(error))
        } finally {
          remotePendingRef.current = ''
          setRemotePendingAction('')
        }
      }

      const toggleRemote = () => {
        runRemoteRequest('toggle', '/api/lan/settings', { remoteControl: remote.enabled !== true })
      }

      const respondRemoteRequest = (requestId, control) => {
        runRemoteRequest('approve:' + requestId + ':' + (control ? 'control' : 'view'), '/api/lan/remote', { action: 'approve', requestId, control })
      }

      const denyRemoteRequest = (requestId) => {
        runRemoteRequest('deny:' + requestId, '/api/lan/remote', { action: 'deny', requestId })
      }

      const stopRemote = () => {
        runRemoteRequest('stop', '/api/lan/remote', { action: 'stop' })
      }

      const copyAddress = async (url) => {
        const ok = await copyText(url)
        if (!ok) {
          setActionError(tRef.current('copyFailed'))
          return
        }
        setCopiedUrl(url)
        if (copyTimerRef.current != null) clearTimeout(copyTimerRef.current)
        copyTimerRef.current = setTimeout(() => setCopiedUrl(''), 1600)
      }

      const openChat = () => {
        if (!chatUrl) return
        try {
          window.open(chatUrl, '_blank', 'noopener,noreferrer')
        } catch {
          setActionError(tRef.current('openChatBlocked'))
        }
      }

      const saveSettings = async () => {
        if (saving) return
        const port = Number.parseInt(form.port, 10)
        if (!Number.isInteger(port) || port < 1 || port > 65535) {
          setSaveError(tRef.current('invalidPort'))
          return
        }
        const maxClients = form.maxClients === '' ? 100 : Number.parseInt(form.maxClients, 10)
        if (!Number.isInteger(maxClients) || maxClients < 1 || maxClients > 100) {
          setSaveError(tRef.current('invalidMaxClients'))
          return
        }
        setSaving(true)
        setSaveError('')
        setSaveNote('')
        const body = { port, roomName: String(form.roomName || '').trim(), autoStart: !!form.autoStart, maxClients }
        try {
          const payload = await requestJson('/api/lan/settings', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify(body),
          })
          const raw = payload.settings && typeof payload.settings === 'object' ? payload.settings : payload.config && typeof payload.config === 'object' ? payload.config : {}
          const saved = normalizeSettings(Object.assign({}, settings || {}, body, raw))
          applySettings(saved)
          formDirtyRef.current = false
          setForm(formFromSettings(saved))
          const responseService = payload.service && typeof payload.service === 'object' ? payload.service : null
          if (responseService) setService((previous) => mergeService(previous, responseService))
          const appliedPort = responseService && responseService.port != null ? responseService.port : service && service.port != null ? service.port : null
          const needsRestart = payload.restartRequired === true || (appliedPort != null && saved.port != null && saved.port !== appliedPort)
          setSaveNote(needsRestart ? tRef.current('saved') + ' ' + tRef.current('restartHint') : tRef.current('saved'))
          setSettingsError('')
          refreshService()
        } catch (error) {
          const failedService = error && error.payload && error.payload.service
          if (failedService && typeof failedService === 'object') setService((previous) => mergeService(previous, failedService))
          setSaveError(withDetail(tRef.current('saveFailed'), error))
        } finally {
          setSaving(false)
        }
      }

      const onTabKeyDown = (event) => {
        if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return
        event.preventDefault()
        const next = tab === 'service' ? 'settings' : 'service'
        setTab(next)
        try {
          const node = document.getElementById(idBase + '-tab-' + next)
          if (node && typeof node.focus === 'function') node.focus()
        } catch { /* 无 DOM 时忽略 */ }
      }

      const actionButton = (action, labelKey, busyKey, className, disabled) => h(
        'button',
        {
          type: 'button',
          className: 'dlan-btn ' + (className || ''),
          disabled: !!actionPending || !!disabled,
          'aria-busy': actionPending === action ? 'true' : 'false',
          onClick: () => { runAction(action) },
        },
        actionPending === action ? t(busyKey) : t(labelKey),
      )

      const renderRemoteCard = () => {
        const rawPlatform = typeof remote.platform === 'string' ? remote.platform.trim() : ''
        const platformKey = rawPlatform.toLowerCase()
        const isMac = !rawPlatform || platformKey === 'macos' || platformKey === 'darwin'
        const platformLabel = isMac
          ? 'macOS'
          : platformKey === 'windows' || platformKey === 'win32'
            ? 'Windows'
            : platformKey === 'linux'
              ? 'Linux'
              : rawPlatform
        const titleText = isMac ? t('remoteTitle') : interpolate(t('remoteTitlePlatform'), '{platform}', platformLabel)
        const anyBusy = !!remotePendingAction
        const remoteButton = (pendingKey, labelKey, busyKey, className, onClick) => h(
          'button',
          {
            type: 'button',
            className: 'dlan-btn ' + (className || ''),
            disabled: anyBusy,
            'aria-busy': remotePendingAction === pendingKey ? 'true' : 'false',
            onClick,
          },
          remotePendingAction === pendingKey ? t(busyKey) : t(labelKey),
        )
        const permissionRow = (labelKey, value) => {
          const state = value === true ? 'granted' : value === false ? 'denied' : 'unchecked'
          return h(
            'div',
            { className: 'dlan-remote-perm', 'data-state': state },
            h(
              'div',
              { className: 'dlan-remote-perm-main' },
              h('span', { className: 'dlan-remote-perm-label' }, t(labelKey)),
              value === false ? h('div', { className: 'dlan-note dlan-warn' }, t('remotePermGrantHint')) : null,
            ),
            h('span', { className: 'dlan-pill' }, value === true ? t('remotePermGranted') : value === false ? t('remotePermDenied') : t('remotePermUnchecked')),
          )
        }
        const titleId = idBase + '-remote-title'
        const switchLabelId = idBase + '-remote-switch-label'
        const switchHintId = idBase + '-remote-switch-hint'
        return h(
          'section',
          { className: 'dlan-card dlan-remote', 'aria-labelledby': titleId },
          h(
            'div',
            { className: 'dlan-card-head' },
            h('span', { id: titleId }, titleText),
            h('span', { className: 'dlan-pill' }, remote.enabled ? t('remoteOn') : t('remoteOff')),
          ),
          remoteError ? h('div', { className: 'dlan-err', role: 'alert' }, remoteError) : null,
          remote.error ? h('div', { className: 'dlan-err', role: 'status' }, t('remoteErrorLabel') + ': ' + remote.error) : null,
          h(
            'div',
            { className: 'dlan-switch-row' },
            h(
              'div',
              { className: 'dlan-switch-copy' },
              h('strong', { id: switchLabelId }, t('remoteAllowSwitch')),
              h('div', { id: switchHintId, className: 'dlan-hint' }, t('remoteIntro')),
            ),
            h(
              'button',
              {
                id: idBase + '-remote-switch',
                type: 'button',
                className: 'dlan-switch',
                role: 'switch',
                'aria-checked': remote.enabled ? 'true' : 'false',
                'aria-labelledby': switchLabelId,
                'aria-describedby': switchHintId,
                'aria-busy': remotePendingAction === 'toggle' ? 'true' : 'false',
                disabled: anyBusy,
                onClick: toggleRemote,
              },
              h('span', { className: 'dlan-switch-knob', 'aria-hidden': 'true' }),
            ),
          ),
          remotePendingAction === 'toggle'
            ? h('div', { className: 'dlan-note', role: 'status' }, t('remoteWorking'))
            : null,
          !remote.enabled
            ? h('div', { className: 'dlan-note' }, t('remoteOffHint'))
            : h(
                React.Fragment,
                null,
                status !== 'running' && status !== 'starting'
                  ? h('div', { className: 'dlan-note dlan-warn' }, t('remoteServiceStoppedHint'))
                  : null,
                remote.supported === false && status === 'running'
                  ? h('div', { className: 'dlan-note dlan-warn' }, t('remoteUnsupported'))
                  : null,
                h(
                  'div',
                  { className: 'dlan-remote-group' },
                  h('div', { className: 'dlan-card-head' }, h('span', null, t('remotePermissions'))),
                  permissionRow('remotePermScreen', remotePermissions.screen),
                  permissionRow('remotePermAccessibility', remotePermissions.accessibility),
                ),
                h(
                  'div',
                  { className: 'dlan-remote-group' },
                  h(
                    'div',
                    { className: 'dlan-card-head' },
                    h('span', null, t('remotePendingTitle')),
                    remotePendingRequests.length > 0 ? h('span', { className: 'dlan-pill' }, String(remotePendingRequests.length)) : null,
                  ),
                  remotePendingRequests.length === 0
                    ? h('div', { className: 'dlan-empty' }, t('remoteNoPending'))
                    : h(
                        'ul',
                        { className: 'dlan-remote-list' },
                        remotePendingRequests.map((request) => h(
                          'li',
                          { key: request.id, className: 'dlan-remote-request' },
                          h(
                            'div',
                            { className: 'dlan-remote-request-text' },
                            interpolate(t('remotePendingPrompt'), '{name}', request.clientName || t('unnamed')),
                          ),
                          request.at != null && formatTime(request.at, active)
                            ? h('div', { className: 'dlan-note' }, interpolate(t('remoteRequestedAt'), '{time}', formatTime(request.at, active)))
                            : null,
                          h(
                            'div',
                            { className: 'dlan-actions' },
                            remoteButton('approve:' + request.id + ':control', 'remoteApproveControl', 'remoteWorking', 'dlan-btn-small dlan-btn-primary', () => { respondRemoteRequest(request.id, true) }),
                            remoteButton('approve:' + request.id + ':view', 'remoteApproveView', 'remoteWorking', 'dlan-btn-small', () => { respondRemoteRequest(request.id, false) }),
                            remoteButton('deny:' + request.id, 'remoteDeny', 'remoteWorking', 'dlan-btn-small dlan-btn-danger', () => { denyRemoteRequest(request.id) }),
                          ),
                        )),
                      ),
                ),
                h(
                  'div',
                  { className: 'dlan-remote-group' },
                  h(
                    'div',
                    { className: 'dlan-card-head' },
                    h('span', null, t('remoteSessions')),
                    remoteSessionsList.length > 0 ? h('span', { className: 'dlan-pill' }, String(remoteSessionsList.length)) : null,
                  ),
                  remoteHasActiveSession
                    ? h(
                        React.Fragment,
                        null,
                        h(
                          'div',
                          { className: 'dlan-remote-alert', role: 'alert' },
                          h('strong', null, t('remoteActiveTitle')),
                          h('span', null, t('remoteActiveWarning')),
                        ),
                        remoteSessionsList.length > 0
                          ? h(
                              'ul',
                              { className: 'dlan-remote-list' },
                              remoteSessionsList.map((session, index) => {
                                const startedText = session.startedAt != null ? formatTime(session.startedAt, active) : ''
                                return h(
                                  'li',
                                  { key: session.id + '-' + index, className: 'dlan-remote-session' },
                                  h(
                                    'span',
                                    { className: 'dlan-pill dlan-remote-mode', 'data-mode': session.control ? 'control' : 'view' },
                                    session.control ? t('remoteControlling') : t('remoteViewing'),
                                  ),
                                  h('span', { className: 'dlan-remote-session-name' }, session.clientName || t('unnamed')),
                                  h('span', { className: 'dlan-remote-session-time' }, (session.displayLabel ? interpolate(t('remoteScreen'), '{name}', session.displayLabel) + ' · ' : '') + interpolate(t('remoteStartedAt'), '{time}', startedText || '—')),
                                )
                              }),
                            )
                          : null,
                        h(
                          'div',
                          { className: 'dlan-actions' },
                          remoteButton('stop', 'remoteStop', 'remoteStopping', 'dlan-btn-danger', stopRemote),
                        ),
                      )
                    : h('div', { className: 'dlan-empty' }, t('remoteNoSessions')),
                ),
              ),
        )
      }

      const renderServiceBody = () => {
        if (!service) {
          return h('div', { className: 'dlan-empty dlan-empty-center' }, loadError ? t('loadFailed') : t('loading'))
        }
        const shownLogs = logs.slice(-SHOWN_LOGS)
        return h(
          React.Fragment,
          null,
          h(
            'section',
            { className: 'dlan-card' },
            h(
              'div',
              { className: 'dlan-status' },
              h('span', { className: 'dlan-dot', 'data-status': status, 'aria-hidden': 'true' }),
              h(
                'div',
                { className: 'dlan-status-text' },
                h('div', { className: 'dlan-status-name' }, statusLabel),
                h('div', { className: 'dlan-sub' }, [service.roomName || null, service.port != null ? ':' + service.port : t('portUnknown')].filter(Boolean).join(' · ')),
              ),
              uptimeText ? h('span', { className: 'dlan-pill', title: t('uptime') }, uptimeText) : null,
            ),
            service.error ? h('div', { className: 'dlan-err' }, t('serviceError') + ': ' + service.error) : null,
            status === 'stopped' ? h('div', { className: 'dlan-note' }, t('serviceStoppedHint')) : null,
            status === 'starting' ? h('div', { className: 'dlan-note' }, t('serviceStartingHint')) : null,
            h(
              'div',
              { className: 'dlan-actions' },
              actionButton('start', 'start', 'starting', 'dlan-btn-primary', status === 'running' || status === 'starting' || status === 'stopping'),
              actionButton('stop', 'stop', 'stopping', 'dlan-btn-danger', status !== 'running' && status !== 'starting'),
              actionButton('restart', 'restart', 'restarting', '', status === 'stopped' || status === 'unknown' || status === 'starting' || status === 'stopping'),
            ),
          ),
          sseState === 'down'
            ? h('div', { className: 'dlan-note dlan-warn', role: 'status' }, t('sseDown'))
            : sseState === 'connecting'
              ? h('div', { className: 'dlan-note', role: 'status' }, t('sseConnecting'))
              : null,
          renderRemoteCard(),
          h(
            'section',
            { className: 'dlan-card' },
            h('div', { className: 'dlan-card-head' }, h('span', null, t('addresses'))),
            urls.length === 0
              ? h('div', { className: 'dlan-empty' }, t('noAddresses'))
              : h(
                  'ul',
                  { className: 'dlan-addr-list' },
                  urls.map((entry) => h(
                    'li',
                    { key: entry.url, className: 'dlan-addr-row' },
                    qrElement(entry.url, t('scanQr') + ' ' + entry.url),
                    h(
                      'div',
                      { className: 'dlan-addr-main' },
                      h('span', { className: 'dlan-addr-text', title: entry.url }, entry.url),
                      h(
                        'div',
                        { className: 'dlan-addr-actions' },
                        h(
                          'button',
                          {
                            type: 'button',
                            className: 'dlan-btn dlan-btn-small',
                            onClick: () => { copyAddress(entry.url) },
                            'aria-label': t('copy') + ' ' + entry.url,
                          },
                          copiedUrl === entry.url ? t('copied') : t('copy'),
                        ),
                        h(
                          'a',
                          { className: 'dlan-btn dlan-btn-small dlan-link-btn', href: entry.url, target: '_blank', rel: 'noopener noreferrer', 'aria-label': t('openPage') + ' ' + entry.url },
                          t('openPage'),
                        ),
                      ),
                    ),
                  )),
                ),
          ),
          h(
            'section',
            { className: 'dlan-card' },
            h(
              'div',
              { className: 'dlan-card-head' },
              h('span', null, t('clients')),
              h('span', { className: 'dlan-pill' }, String(clients.length)),
            ),
            clients.length === 0
              ? h('div', { className: 'dlan-empty' }, t('noClients'))
              : h(
                  'ul',
                  { className: 'dlan-client-list' },
                  clients.map((client, index) => h(
                    'li',
                    { key: client.id + '-' + index, className: 'dlan-client' },
                    h('span', { className: 'dlan-client-name', title: client.name || t('unnamed') }, client.name || t('unnamed')),
                    h('span', { className: 'dlan-client-ip' }, client.ip || '—'),
                    h(
                      'span',
                      { className: 'dlan-client-time', title: t('joined') + ': ' + (client.joinedAt != null ? formatTime(client.joinedAt, active) : '—') },
                      client.joinedAt != null ? formatTime(client.joinedAt, active) || '—' : '—',
                    ),
                  )),
                ),
          ),
          h(
            'section',
            { className: 'dlan-card' },
            h(
              'div',
              { className: 'dlan-card-head' },
              h('span', null, t('logs')),
              h(
                'span',
                { className: 'dlan-live', title: sseState === 'live' ? t('sseLive') : sseState === 'down' ? t('sseDown') : t('sseConnecting') },
                h('span', { className: 'dlan-dot dlan-dot-small', 'data-status': sseState === 'live' ? 'running' : sseState === 'down' ? 'error' : 'starting', 'aria-hidden': 'true' }),
                sseState === 'live' ? t('liveStatus') : sseState === 'down' ? t('offlineStatus') : t('connectingStatus'),
              ),
            ),
            shownLogs.length === 0
              ? h('div', { className: 'dlan-empty' }, t('noLogs'))
              : h(
                  'div',
                  { className: 'dlan-logs', role: 'log', 'aria-live': 'polite' },
                  shownLogs.map((entry, index) => h(
                    'div',
                    { key: entry.id + '-' + index, className: 'dlan-log-row', 'data-level': entry.level },
                    entry.at != null && formatTime(entry.at, active) ? h('span', { className: 'dlan-log-time' }, formatTime(entry.at, active)) : null,
                    h('span', { className: 'dlan-log-msg' }, entry.message),
                  )),
                ),
          ),
        )
      }

      const renderSettingsBody = () => h(
        React.Fragment,
        null,
        settingsError ? h('div', { className: 'dlan-note dlan-warn', role: 'status' }, settingsError) : null,
        h(
          'section',
          { className: 'dlan-card' },
          h('div', { className: 'dlan-card-head' }, h('span', null, t('settingsSection'))),
          h(
            'div',
            { className: 'dlan-field' },
            h('label', { htmlFor: 'dlan-setting-port' }, t('port')),
            h('input', {
              id: 'dlan-setting-port',
              className: 'dlan-input',
              type: 'number',
              inputMode: 'numeric',
              min: '1',
              max: '65535',
              value: form.port,
              onChange: (event) => updateForm({ port: event.target.value }),
              'aria-describedby': 'dlan-port-hint',
            }),
            h('div', { id: 'dlan-port-hint', className: 'dlan-hint' }, t('portHint')),
          ),
          h(
            'div',
            { className: 'dlan-field' },
            h('label', { htmlFor: 'dlan-setting-room' }, t('roomName')),
            h('input', {
              id: 'dlan-setting-room',
              className: 'dlan-input',
              type: 'text',
              maxLength: 64,
              value: form.roomName,
              placeholder: t('roomNamePlaceholder'),
              onChange: (event) => updateForm({ roomName: event.target.value }),
            }),
          ),
          h(
            'div',
            { className: 'dlan-switch-row' },
            h(
              'div',
              { className: 'dlan-switch-copy' },
              h('strong', { id: 'dlan-autostart-label' }, t('autoStart')),
              h('div', { id: 'dlan-autostart-hint', className: 'dlan-hint' }, t('autoStartHint')),
            ),
            h(
              'button',
              {
                id: 'dlan-setting-autostart',
                type: 'button',
                className: 'dlan-switch',
                role: 'switch',
                'aria-checked': form.autoStart ? 'true' : 'false',
                'aria-labelledby': 'dlan-autostart-label',
                'aria-describedby': 'dlan-autostart-hint',
                onClick: () => updateForm({ autoStart: !form.autoStart }),
              },
              h('span', { className: 'dlan-switch-knob', 'aria-hidden': 'true' }),
            ),
          ),
          h(
            'div',
            { className: 'dlan-field' },
            h('label', { htmlFor: 'dlan-setting-max' }, t('maxClients')),
            h('input', {
              id: 'dlan-setting-max',
              className: 'dlan-input',
              type: 'number',
              inputMode: 'numeric',
              min: '1',
              max: '100',
              value: form.maxClients,
              onChange: (event) => updateForm({ maxClients: event.target.value }),
              'aria-describedby': 'dlan-max-hint',
            }),
            h('div', { id: 'dlan-max-hint', className: 'dlan-hint' }, t('maxClientsHint')),
          ),
        ),
        h(
          'section',
          { className: 'dlan-card' },
          saveError ? h('div', { className: 'dlan-save-error', role: 'alert' }, saveError) : null,
          saveNote ? h('div', { className: 'dlan-save-note', role: 'status' }, saveNote) : null,
          h(
            'div',
            { className: 'dlan-actions' },
            h(
              'button',
              { type: 'button', className: 'dlan-btn dlan-btn-primary', disabled: saving, 'aria-busy': saving ? 'true' : 'false', onClick: () => { saveSettings() } },
              saving ? t('saving') : t('save'),
            ),
            h(
              'button',
              { type: 'button', className: 'dlan-btn', disabled: !canOpenChat, title: canOpenChat ? '' : openChatHint, onClick: openChat },
              t('openChat'),
            ),
          ),
          !canOpenChat ? h('div', { className: 'dlan-hint' }, openChatHint) : null,
          h('div', { className: 'dlan-hint' }, t('noChatContent')),
        ),
      )

      const launcherTitle = t('launcher') + ' · ' + statusLabel + ' · ' + onlineCount + ' ' + t('online')
      const launcher = isEmbedded ? null : h(
          'button',
          {
            className: 'dlan-launcher',
            type: 'button',
            title: launcherTitle,
            'aria-label': launcherTitle,
            'aria-haspopup': 'dialog',
            'aria-expanded': open ? 'true' : 'false',
            onClick: toggle,
          },
          h('span', { className: 'dlan-dot', 'data-status': status, 'aria-hidden': 'true' }),
          h('span', { className: 'dlan-launcher-label' }, t('launcher')),
          h('span', { className: 'dlan-badge', 'aria-hidden': 'true' }, String(onlineCount)),
        )
      const panel = open || isEmbedded
          ? h(
              'section',
              {
                className: 'dlan-panel' + (isEmbedded ? ' dlan-panel-embedded' : ''),
                role: isEmbedded ? 'region' : 'dialog',
                'aria-label': t('title'),
              },
              h(
                'div',
                { className: 'dlan-head' },
                h(
                  'div',
                  { className: 'dlan-head-main' },
                  h('span', { className: 'dlan-title' }, t('title')),
                  h('span', { className: 'dlan-head-sub' }, statusLabel + ' · ' + onlineCount + ' ' + t('online')),
                ),
                h(
                  'div',
                  { className: 'dlan-tabs', role: 'tablist', 'aria-label': t('title') },
                  h(
                    'button',
                    {
                      id: tabServiceId,
                      type: 'button',
                      className: 'dlan-tab',
                      role: 'tab',
                      'data-active': tab === 'service' ? 'true' : 'false',
                      'aria-selected': tab === 'service' ? 'true' : 'false',
                      'aria-controls': panelBodyId,
                      tabIndex: tab === 'service' ? 0 : -1,
                      onClick: () => setTab('service'),
                      onKeyDown: onTabKeyDown,
                    },
                    t('service'),
                  ),
                  h(
                    'button',
                    {
                      id: tabSettingsId,
                      type: 'button',
                      className: 'dlan-tab',
                      role: 'tab',
                      'data-active': tab === 'settings' ? 'true' : 'false',
                      'aria-selected': tab === 'settings' ? 'true' : 'false',
                      'aria-controls': panelBodyId,
                      tabIndex: tab === 'settings' ? 0 : -1,
                      onClick: () => setTab('settings'),
                      onKeyDown: onTabKeyDown,
                    },
                    t('settings'),
                  ),
                ),
                isEmbedded ? null : h('button', { className: 'dlan-icon-btn', type: 'button', title: t('close'), 'aria-label': t('close'), autoFocus: true, onClick: () => setOpen(false) }, '×'),
              ),
              bannerText
                ? h(
                    'div',
                    { className: 'dlan-banner', role: 'alert' },
                    h('span', null, bannerText),
                    h('button', { type: 'button', className: 'dlan-banner-btn', onClick: retryAll }, t('retry')),
                  )
                : null,
              h(
                'div',
                { className: 'dlan-body', role: 'tabpanel', id: panelBodyId, 'aria-labelledby': idBase + '-tab-' + tab, ref: bodyRef },
                tab === 'service' ? renderServiceBody() : renderSettingsBody(),
              ),
            )
          : null
      if (isEmbedded) {
        return h('div', { className: 'dlan-view' }, h('div', { className: 'dlan-view-inner' }, panel))
      }
      return h(React.Fragment, null, launcher, panel)
    }

    return {
      inject: ['slots', 'locale'],
      apply(ctx) {
        ctx.effect(() => installStyles(), 'lan: styles')
        ctx.effect(() => ctx.locale.register(NS, { zh: ZH, en: EN }), 'lan: locale')
        const tSlot = typeof ctx.locale.bind === 'function' ? ctx.locale.bind(NS) : null
        // 顶栏 View：对话 / 轨迹 / 统计 之后的插件标签。
        // 只注册 conversation.view 槽位即可出现标签；面板内容复用 LanApp 的嵌入式模式。
        ctx.slots.inject('conversation.view', () =>
          ctx.slots.register({
            name: 'conversation.view',
            id: 'lan-service',
            order: 50,
            locale: NS,
            label: () => (tSlot ? tSlot('viewTab') : (isZh(readLocale(ctx)) ? ZH.viewTab : EN.viewTab)),
            inject: () => ({}),
          }, function LanConversationView() {
            return h(LanApp, { ctx, embedded: true })
          }),
        )
      },
    }
  },
})
