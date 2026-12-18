// Image messages encoded as base64 text (no RTC/file confirmation).
import assert from 'node:assert/strict'
import { ChatRoom } from '../src/host/chat-room.js'
import { HubServer } from '../src/host/hub-server.js'
import { MAX_IMAGE_MESSAGE_BYTES } from '../src/host/constants.js'

let passed = 0
function check(label, fn) {
  try { fn(); passed += 1; console.log('  ✓ ' + label) }
  catch (error) { console.error('  ✗ ' + label + ': ' + (error?.stack ?? error)); process.exitCode = 1 }
}
function base64Image(bytes) { return 'data:image/png;base64,' + Buffer.alloc(bytes, 1).toString('base64') }

console.log('lan-chat image messages')
const room = new ChatRoom({ name: 'image-test', historyLimit: 50 })
room.join({ id: 'a', name: '甲' })
room.join({ id: 'b', name: '乙' })
const delivered = []
room.subscribe('b', (payload) => { if (payload.type === 'message') delivered.push(payload.message) })

const small = 'data:image/png;base64,' + Buffer.from([137, 80, 78, 71, 13, 10, 26, 10, 1, 2, 3, 4]).toString('base64')
const sent = room.sendText('a', small, { imageName: '../../我的 截图.png' })
check('图片以普通消息广播，保留清洗后的文件名', () => {
  assert.equal(sent.kind, 'text')
  assert.equal(sent.text, small)
  assert.equal(delivered.length, 1)
  assert.equal(delivered[0].text, small)
  assert.equal(delivered[0].imageName.includes('/'), false)
  assert.match(delivered[0].imageName, /\.png$/)
})

const captioned = room.sendText('a', small, { imageName: '说明.png', caption: '  第一行\n第二行  ' })
check('图片说明文字随同一条普通消息广播', () => {
  assert.equal(captioned.kind, 'text')
  assert.equal(captioned.text, small)
  assert.equal(captioned.caption, '第一行\n第二行')
  assert.equal(delivered.at(-1).caption, '第一行\n第二行')
  assert.equal(delivered.at(-1).imageName, '说明.png')
})

check('图片说明文字也受 4000 字符上限限制', () => {
  assert.throws(
    () => room.sendText('a', small, { imageName: '说明.png', caption: '字'.repeat(4001) }),
    (error) => error.code === 'message-too-long',
  )
})

check('普通文本不会误带图片说明字段', () => {
  const plain = room.sendText('a', '普通消息', { caption: '不应附带' })
  assert.equal(plain.text, '普通消息')
  assert.equal('caption' in plain, false)
})

check('普通文本仍受 4000 字符上限限制', () => {
  assert.throws(() => room.sendText('a', 'x'.repeat(4001)), (error) => error.code === 'message-too-long')
})

const largeImage = base64Image(4096)
check('合法图片消息可以超过普通文本上限', () => {
  assert.ok(largeImage.length > 4000)
  const message = room.sendText('a', largeImage, { imageName: '大截图.png' })
  assert.equal(message.text, largeImage)
  assert.equal(message.imageName, '大截图.png')
})

check('超过 8MB 原图上限的图片被拒绝', () => {
  const huge = 'data:image/png;base64,' + Buffer.alloc(MAX_IMAGE_MESSAGE_BYTES + 1, 1).toString('base64')
  assert.throws(() => room.sendText('a', huge, { imageName: 'huge.png' }), (error) => error.code === 'image-too-large')
})

check('非图片或不合法的 base64 大消息不能绕过文本上限', () => {
  assert.throws(() => room.sendText('a', 'data:text/plain;base64,' + 'A'.repeat(5000)), (error) => error.code === 'message-too-long')
  assert.throws(() => room.sendText('a', 'data:image/heic;base64,' + 'A'.repeat(5000)), (error) => error.code === 'message-too-long')
  assert.throws(() => room.sendText('a', 'data:image/png;base64,' + 'A'.repeat(3997)), (error) => error.code === 'message-too-long')
})

check('未命名图片会得到基于 MIME 的默认文件名', () => {
  const message = room.sendText('a', small)
  assert.equal(message.imageName, '图片.png')
})
room.close()

const bounded = new ChatRoom({ name: 'bounded', historyLimit: 50, historyCharsLimit: 180 })
bounded.join({ id: 'c', name: '丙' })
const image = base64Image(60)
bounded.sendText('c', 'hello')
bounded.sendText('c', image, { caption: '带说明的图片也会计入历史预算' })
bounded.sendText('c', 'world')
const last = bounded.sendText('c', image)
const snapshot = bounded.snapshot()
check('历史预算淘汰更早消息，保留最新图片', () => {
  const total = snapshot.messages.reduce((sum, message) => sum + message.text.length + (message.caption?.length ?? 0), 0)
  assert.ok(total <= 180, 'history over budget: ' + total)
  assert.equal(snapshot.messages.at(-1).id, last.id)
  assert.ok(snapshot.messages.length < 4)
})
bounded.close()

{
  const hub = new HubServer({ settings: { port: 0, roomName: 'http-image-limit' } })
  const status = await hub.start()
  const base = 'http://127.0.0.1:' + status.port
  try {
    const joined = await fetch(base + '/api/chat/join', {
      method: 'POST', headers: { origin: base, 'content-type': 'application/json' },
      body: JSON.stringify({ name: '发送者' }),
    })
    const cookie = (joined.headers.get('set-cookie') || '').split(';')[0]
    const post = (text, imageName, caption) => fetch(base + '/api/chat/send', {
      method: 'POST', headers: { origin: base, cookie, 'content-type': 'application/json' },
      body: JSON.stringify({ text, imageName, caption }),
    })
    const maxImage = base64Image(MAX_IMAGE_MESSAGE_BYTES)
    const allowed = await post(maxImage, '极限大小.png', '输入框里的说明')
    const allowedBody = await allowed.json()
    check('HTTP 发送接口接受 8MB 原图的 base64 消息', () => {
      assert.equal(allowed.status, 200)
      assert.equal(allowedBody.message.imageName, '极限大小.png')
      assert.equal(allowedBody.message.text.length, maxImage.length)
      assert.equal(allowedBody.message.caption, '输入框里的说明')
    })
    const over = base64Image(MAX_IMAGE_MESSAGE_BYTES + 1)
    const rejected = await post(over, '超大.png')
    const rejectedBody = await rejected.json()
    check('HTTP 发送接口以 413 拒绝超过 8MB 的图片消息', () => {
      assert.equal(rejected.status, 413)
      assert.equal(rejectedBody.error, 'image-too-large')
    })
  } catch (error) {
    console.error('  ✗ HTTP image message check: ' + (error?.stack ?? error))
    process.exitCode = 1
  } finally {
    await hub.stop()
  }
}

if (!process.exitCode) console.log('\n' + passed + ' checks passed')
