// Drag-and-drop / clipboard image extraction helpers (no browser required).
import assert from 'node:assert/strict'
import {
  filesFromTransfer, hasFileDrag, imageExtensionForMime, imageFilesFromTransfer,
  imageMimeFor, isImageAttachment, isImageFile, isMessageImageFile, isMessageImageMime,
  looksLikeImageDataUrl, parseImageDataUrl,
} from '../frontend/src/lib/attachments.js'

let passed = 0
async function check(label, fn) {
  try {
    await fn()
    passed += 1
    console.log('  ✓ ' + label)
  } catch (error) {
    console.error('  ✗ ' + label + ': ' + (error?.stack ?? error))
    process.exitCode = 1
  }
}

function file(name, type, size = 4) {
  return { name, type, size, lastModified: 123 }
}
function transfer({ types = [], files = [], items = [] } = {}) {
  return { types, files, items }
}

console.log('lan-chat attachment input helpers')

await check('drag over a file exposes Files in types', () => {
  assert.equal(hasFileDrag(transfer({ types: ['Files'] })), true)
})

await check('file item without files yet still counts as a file drag', () => {
  const item = { kind: 'file', getAsFile: () => null }
  assert.equal(hasFileDrag(transfer({ types: ['text/plain'], items: [item] })), true)
})

await check('text drags are left to the browser', () => {
  assert.equal(hasFileDrag(transfer({ types: ['text/plain', 'text/html'] })), false)
  assert.equal(hasFileDrag(transfer({ items: [{ kind: 'string' }] })), false)
  assert.equal(hasFileDrag(null), false)
})

await check('dropped files are taken from dataTransfer.files', () => {
  const a = file('a.txt', 'text/plain', 10)
  const b = file('b.png', 'image/png', 20)
  assert.deepEqual(filesFromTransfer(transfer({ files: [a, b], types: ['Files'] })), [a, b])
})

await check('files fall back to DataTransferItem.getAsFile and dedupe', () => {
  const a = file('一.png', 'image/png', 12)
  const duplicate = file('一.png', 'image/png', 12)
  const items = [
    { kind: 'string', getAsFile: () => { throw new Error('must not read string items') } },
    { kind: 'file', getAsFile: () => a },
    { kind: 'file', getAsFile: () => duplicate },
  ]
  assert.deepEqual(filesFromTransfer(transfer({ items })), [a])
})

await check('malformed items do not break file extraction', () => {
  const a = file('a.txt', 'text/plain', 1)
  const items = [{ get kind() { throw new Error('bad getter') } }]
  assert.deepEqual(filesFromTransfer(transfer({ files: [a], items })), [a])
  assert.deepEqual(filesFromTransfer(null), [])
})

await check('images are recognised by MIME type or generic MIME + extension', () => {
  assert.equal(isImageAttachment(file('screen.png', 'image/png')), true)
  assert.equal(isImageAttachment(file('截图.PNG', 'application/octet-stream')), true)
  assert.equal(isImageAttachment(file('notes.txt', 'text/plain')), false)
  assert.equal(isImageAttachment(file('archive.zip', 'application/zip')), false)
  assert.equal(isImageAttachment(null), false)
})

await check('clipboard image filtering keeps images and skips non-images', () => {
  const img = file('image.png', 'image/png', 42)
  const pdf = file('doc.pdf', 'application/pdf', 99)
  assert.deepEqual(imageFilesFromTransfer(transfer({ files: [pdf, img], types: ['Files'] })), [img])
})

await check('same image exposed via files and items is only extracted once', () => {
  const img = file('image.png', 'image/png', 42)
  const items = [{ kind: 'file', getAsFile: () => file('image.png', 'image/png', 42) }]
  assert.deepEqual(imageFilesFromTransfer(transfer({ files: [img], items })), [img])
})

await check('clipboard text without files is not intercepted', () => {
  const data = transfer({ types: ['text/plain'], items: [{ kind: 'string', getAsFile: () => null }] })
  assert.deepEqual(imageFilesFromTransfer(data), [])
})

await check('image MIME is resolved for message images, ignoring ordinary file types', () => {
  assert.equal(imageMimeFor('截图.PNG', 'application/octet-stream'), 'image/png')
  assert.equal(imageMimeFor('photo.jpeg', ''), 'image/jpeg')
  assert.equal(imageMimeFor('anim.svg', 'image/svg+xml; charset=utf-8'), 'image/svg+xml')
  assert.equal(imageMimeFor('notes.txt', 'text/plain'), '')
  assert.equal(imageMimeFor('archive.exe', 'application/octet-stream'), '')
  assert.equal(isImageFile('a.webp', 'application/octet-stream'), true)
  assert.equal(isImageFile('a.txt', 'text/plain'), false)
  assert.equal(imageMimeFor('a.JPG', ''), 'image/jpeg')
  assert.equal(imageExtensionForMime('image/webp'), 'webp')
})

await check('supported message images are detected separately from unsupported image files', () => {
  assert.equal(isMessageImageFile(file('photo.png', 'image/png')), true)
  assert.equal(isMessageImageFile(file('photo.bin', 'application/octet-stream')), false)
  assert.equal(isMessageImageFile(file('photo.jpg', 'application/octet-stream')), true)
  assert.equal(isMessageImageFile(file('photo.heic', 'image/heic')), false)
  assert.equal(isMessageImageMime('image/jpeg'), true)
  assert.equal(isMessageImageMime('text/html'), false)
})

await check('valid base64 image data URLs parse with MIME, payload and byte size', () => {
  const bytes = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10, 7, 8, 9])
  const dataUrl = 'data:image/png;base64,' + bytes.toString('base64')
  const parsed = parseImageDataUrl(dataUrl)
  assert.equal(parsed.mime, 'image/png')
  assert.equal(parsed.base64, bytes.toString('base64'))
  assert.equal(parsed.bytes, bytes.length)
  assert.equal(parseImageDataUrl('data:image/jpeg;base64,WA==').bytes, 1)
  assert.equal(parseImageDataUrl('data:image/gif;base64,WAAB').bytes, 3)
})

await check('only well-formed image base64 data URLs are recognised', () => {
  const png = 'data:image/png;base64,' + Buffer.from([1, 2, 3, 4]).toString('base64')
  assert.equal(parseImageDataUrl(png) !== null, true)
  assert.equal(parseImageDataUrl('data:text/plain;base64,aGVsbG8='), null)
  assert.equal(parseImageDataUrl('data:image/heic;base64,aGVsbG8='), null)
  assert.equal(parseImageDataUrl(png.replace(';base64', ';utf8')), null)
  assert.equal(parseImageDataUrl(png + ' not-base64'), null)
  assert.equal(parseImageDataUrl('data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=').mime, 'image/svg+xml')
  assert.equal(parseImageDataUrl('data:image/png;base64,AAAAA'), null)
  assert.equal(parseImageDataUrl('hello'), null)
  assert.equal(parseImageDataUrl(null), null)
})

await check('truncated legacy image data URLs are identified as image placeholders, not plain text', () => {
  const full = 'data:image/png;base64,' + Buffer.from([137, 80, 78, 71, 13, 10, 26, 10, 1, 2, 3, 4]).toString('base64')
  const truncated = full.slice(0, 28)
  assert.equal(parseImageDataUrl(truncated), null)
  assert.equal(looksLikeImageDataUrl(truncated).mime, 'image/png')
  assert.equal(looksLikeImageDataUrl(full).mime, 'image/png')
  assert.equal(looksLikeImageDataUrl('data:image/png;base64'), null)
  assert.equal(looksLikeImageDataUrl('data:image/heic;base64,AAAA'), null)
  assert.equal(looksLikeImageDataUrl('data:text/plain;base64,aGVsbG8='), null)
  assert.equal(looksLikeImageDataUrl('normal text'), null)
})

if (!process.exitCode) console.log('\n' + passed + ' checks passed')
