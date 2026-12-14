// STUN 响应自测：不改网络，只在 127.0.0.1 上发一个 Binding 请求。
import assert from 'node:assert/strict'
import dgram from 'node:dgram'
import { StunServer } from '../src/host/stun.js'

const MAGIC_BYTES = [0x21, 0x12, 0xa4, 0x42]

const server = new StunServer({ host: '127.0.0.1', port: 0 })
const port = await server.start()
assert.ok(port > 0, 'STUN 应绑定到端口')

async function request(transactionId) {
  const socket = dgram.createSocket('udp4')
  await new Promise((resolve, reject) => {
    socket.once('error', reject)
    socket.bind(0, '127.0.0.1', resolve)
  })
  const clientPort = socket.address().port
  const message = Buffer.alloc(20)
  message.writeUInt16BE(0x0001, 0)
  message.writeUInt16BE(0, 2)
  message.writeUInt32BE(0x2112a442, 4)
  Buffer.from(transactionId).copy(message, 8)
  const response = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('STUN 响应超时')), 2000)
    socket.once('message', (data) => {
      clearTimeout(timer)
      resolve(data)
    })
    socket.send(message, port, '127.0.0.1')
  })
  socket.close()
  return { response, clientPort }
}

const transactionId = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]
const { response, clientPort } = await request(transactionId)
assert.equal(response.readUInt16BE(0), 0x0101, '响应类型应为 Binding Success')
assert.equal(response.readUInt32BE(4), 0x2112a442, 'magic cookie 应保留')
assert.deepEqual([...response.subarray(8, 20)], transactionId, '事务 ID 应原样返回')
assert.equal(response.readUInt16BE(20), 0x0020, '应带 XOR-MAPPED-ADDRESS')
assert.equal(response.readUInt16BE(22), 8)
assert.equal(response.readUInt8(25), 0x01, '地址族应为 IPv4')
const mappedPort = response.readUInt16BE(26) ^ 0x2112
assert.equal(mappedPort, clientPort, '返回的端口应等于客户端源端口')
const mappedIp = [0, 1, 2, 3].map((index) => response.readUInt8(28 + index) ^ MAGIC_BYTES[index]).join('.')
assert.equal(mappedIp, '127.0.0.1', '返回的地址应等于客户端源地址')

// 非 STUN 报文不应有响应。
const socket = dgram.createSocket('udp4')
await new Promise((resolve, reject) => {
  socket.once('error', reject)
  socket.bind(0, '127.0.0.1', resolve)
})
let answered = false
socket.on('message', () => {
  answered = true
})
socket.send(Buffer.from('not-a-stun-packet'), port, '127.0.0.1')
await new Promise((resolve) => setTimeout(resolve, 300))
socket.close()
assert.equal(answered, false, '非 STUN 报文不应有响应')

await server.stop()
assert.equal(server.running, false)
console.log('stun: ok')
process.exit(0)
