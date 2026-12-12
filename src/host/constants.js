// 协议常量：Host 半边与自测脚本共用。改协议版本必须同步 PLAN.md §5。
export const PROTOCOL_VERSION = 1

/** 同事之间直连的 HTTP 端口（可在 config / 设置里改；被占用会自动退到随机端口）。 */
export const DEFAULT_PORT = 47110

/** UDP 发现端口：同网段的所有 DSH 都听这个端口，必须一致。 */
export const DEFAULT_DISCOVERY_PORT = 47111

/** 广播间隔与 peer 过期时间。 */
export const ANNOUNCE_INTERVAL_MS = 3000
export const PEER_TTL_MS = 12000

/** 单条 JSON 消息上限。 */
export const MAX_MESSAGE_BYTES = 256 * 1024

/** 本机历史保留条数（面板首屏 + 断线重连回放）。 */
export const HISTORY_LIMIT = 500

/** 一个局域网里最多跟踪多少个 peer，防止别人刷广播。 */
export const MAX_PEERS = 200

export const FEATURES = ['text']

/** 事件表；M2/M3/M4 在这里加 kind。 */
export const EVENT_KINDS = ['text', 'system', 'file-offer', 'file-accept', 'file-done', 'screen-offer', 'screen-frame', 'screen-stop', 'control']
