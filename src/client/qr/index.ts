import { QR_SIZE, qrMatrix } from './encoder'

type QrValue = { size: number; path: string } | null
const qrCache = new Map<string, QrValue>()

export function qrFor(text: string): QrValue {
  if (qrCache.has(text)) return qrCache.get(text) ?? null
  const matrix = qrMatrix(text)
  let value: QrValue = null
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
