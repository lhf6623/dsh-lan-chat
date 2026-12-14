// Pure-JS QR encoder: byte mode, version 3-M (29x29), fixed mask 0.
// It only draws LAN URLs as SVG and never uses the network or a third-party library.
const QR_SIZE = 29
const QR_DATA_CODEWORDS = 44
const QR_ECC_CODEWORDS = 26
const QR_ALIGNMENT = [6, 22]
const QR_EXP: number[] = new Array(512)
const QR_LOG: number[] = new Array(256)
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

function qrGfMul(a: number, b: number): number {
  if (!a || !b) return 0
  return QR_EXP[QR_LOG[a] + QR_LOG[b]]
}

function qrRsGenerator(degree: number): number[] {
  let poly: number[] = [1]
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

function qrRsEncode(data: number[], degree: number): number[] {
  const gen = qrRsGenerator(degree)
  const result = data.concat(new Array(degree).fill(0))
  for (let i = 0; i < data.length; i += 1) {
    const factor = result[i]
    if (!factor) continue
    for (let j = 0; j < gen.length; j += 1) result[i + j] ^= qrGfMul(gen[j], factor)
  }
  return result.slice(data.length)
}

function qrDataCodewords(bytes: number[]): number[] | null {
  if (bytes.length > QR_DATA_CODEWORDS - 2) return null
  const bits: number[] = []
  const push = (value: number, length: number): void => {
    for (let i = length - 1; i >= 0; i -= 1) bits.push((value >>> i) & 1)
  }
  push(0b0100, 4)
  push(bytes.length, 8)
  for (const byte of bytes) push(byte, 8)
  push(0, Math.min(4, QR_DATA_CODEWORDS * 8 - bits.length))
  while (bits.length % 8) bits.push(0)
  const out: number[] = []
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

function qrSet(matrix: boolean[][], fn: boolean[][], row: number, col: number, value: boolean): void {
  if (row < 0 || col < 0 || row >= QR_SIZE || col >= QR_SIZE) return
  matrix[row][col] = value
  fn[row][col] = true
}

function qrFinder(matrix: boolean[][], fn: boolean[][], row: number, col: number): void {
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

function qrAlignment(matrix: boolean[][], fn: boolean[][], row: number, col: number): void {
  for (let r = -2; r <= 2; r += 1) {
    for (let c = -2; c <= 2; c += 1) {
      qrSet(matrix, fn, row + r, col + c, Math.max(Math.abs(r), Math.abs(c)) !== 1)
    }
  }
}

function qrFormatBits(matrix: boolean[][], fn: boolean[][]): void {
  const data = 0 // ECC level M, mask 0
  let rem = data
  for (let i = 0; i < 10; i += 1) rem = (rem << 1) ^ ((rem >>> 9) * 0x537)
  const bits = ((data << 10) | rem) ^ 0x5412
  const bit = (index: number): boolean => ((bits >>> index) & 1) !== 0
  for (let i = 0; i <= 5; i += 1) qrSet(matrix, fn, i, 8, bit(i))
  qrSet(matrix, fn, 7, 8, bit(6))
  qrSet(matrix, fn, 8, 8, bit(7))
  qrSet(matrix, fn, 8, 7, bit(8))
  for (let i = 9; i < 15; i += 1) qrSet(matrix, fn, 8, 14 - i, bit(i))
  for (let i = 0; i < 8; i += 1) qrSet(matrix, fn, 8, QR_SIZE - 1 - i, bit(i))
  for (let i = 8; i < 15; i += 1) qrSet(matrix, fn, QR_SIZE - 15 + i, 8, bit(i))
  qrSet(matrix, fn, QR_SIZE - 8, 8, true)
}

export function qrMatrix(text: unknown): boolean[][] | null {
  if (typeof TextEncoder !== 'function') return null
  const bytes = Array.from(new TextEncoder().encode(String(text)))
  const data = qrDataCodewords(bytes)
  if (!data) return null
  const codewords = data.concat(qrRsEncode(data, QR_ECC_CODEWORDS))
  const matrix: boolean[][] = Array.from({ length: QR_SIZE }, () => new Array<boolean>(QR_SIZE).fill(false))
  const fn: boolean[][] = Array.from({ length: QR_SIZE }, () => new Array<boolean>(QR_SIZE).fill(false))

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

export { QR_SIZE }
