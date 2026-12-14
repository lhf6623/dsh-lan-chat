import { QR_SIZE, qrMatrix } from './encoder.js'

const qrCache = new Map()

export function qrFor(text) {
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
