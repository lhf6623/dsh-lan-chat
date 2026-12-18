// 服务端模式（Hub）协议常量。
// 聊天/文件内容一律不落盘；这里只有尺寸、上限和时间参数。
export const PROTOCOL_VERSION = 2

/** 浏览器访问的默认端口。被占用时自动退到随机端口。 */
export const DEFAULT_PORT = 47110

/** 单条聊天文本上限（字符）。 */
export const MAX_MESSAGE_CHARS = 4000

/** 单条图片消息的原图字节上限；图片以 base64 data URL 作为普通消息发送。 */
export const MAX_IMAGE_MESSAGE_BYTES = 8 * 1024 * 1024

/** 单条图片 data URL 的字符上限（base64 编码膨胀约 4/3，另留前缀余量）。 */
export const MAX_IMAGE_MESSAGE_CHARS = Math.ceil(MAX_IMAGE_MESSAGE_BYTES / 3) * 4 + 64

/** /api/chat/send 的 JSON 请求体上限（给消息 JSON 外壳留余量）。 */
export const MAX_MESSAGE_BODY_BYTES = MAX_IMAGE_MESSAGE_CHARS + 64 * 1024

/** 服务器内存中最近消息的总字符预算；大图片较多时淘汰更早的消息，避免内存无上限增长。 */
export const MAX_HISTORY_CHARS = 24 * 1024 * 1024

/** 单条 WebRTC 信令 JSON 上限（字节）。 */
export const MAX_SIGNAL_BYTES = 64 * 1024

/** 内存里保留的最近消息数，仅用于重连/新加入补发；进程重启即清空。 */
export const HISTORY_LIMIT = 200

/** 同时在线的浏览器客户端上限。 */
export const MAX_CLIENTS = 100

/** 客户端没有 SSE 连接后，仍算在线的宽限期。 */
export const CLIENT_TTL_MS = 60_000

/** 清理离线客户端记录的间隔。 */
export const SWEEP_INTERVAL_MS = 5_000

/** SSE 心跳间隔。 */
export const HEARTBEAT_MS = 20_000

/** WebRTC DataChannel 分片大小。 */
export const FILE_CHUNK_SIZE = 32 * 1024

/** 单次文件传输的默认上限。
 * 局域网 HTTP 下浏览器只能用 Blob 收文件，太大容易吃内存；默认 64MB，可在设置里调。 */
export const DEFAULT_MAX_FILE_BYTES = 64 * 1024 * 1024

/** 服务器内存中转的总预算；只占内存，不写磁盘，超时自动释放。 */
export const MAX_RELAY_BYTES = 256 * 1024 * 1024

/** 内存中转文件的保留时间（从创建/完成起算）。 */
export const RELAY_TTL_MS = 10 * 60 * 1000

/** 单次中转分块上限。 */
export const RELAY_CHUNK_LIMIT = 2 * 1024 * 1024

/** 远程控制：观看端没有拉帧/没有输入多久后自动结束会话。 */
export const REMOTE_IDLE_MS = 45_000

/** 远程控制：两次截屏之间的目标间隔（截屏本身约 0.2–0.4s）。 */
export const REMOTE_CAPTURE_INTERVAL_MS = 120

/** 远程控制：拉帧长轮询的等待上限。 */
export const REMOTE_FRAME_WAIT_MS = 15_000

/** 远程控制：单个观看端每秒最多提交的输入事件数。 */
export const REMOTE_INPUT_RATE_LIMIT = 2_000
