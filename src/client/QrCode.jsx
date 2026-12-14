import { h } from './lib/react.js'
import { qrFor } from './qr/index.js'

export function QrCode({ url, label }) {
  const qr = qrFor(url)
  if (!qr) return null
  return (
    <div className="dlan-qr" title={label}>
      <svg
        viewBox={'-4 -4 ' + (qr.size + 8) + ' ' + (qr.size + 8)}
        role="img"
        aria-label={label}
        shapeRendering="crispEdges"
      >
        <rect x="-4" y="-4" width={String(qr.size + 8)} height={String(qr.size + 8)} fill="#ffffff" />
        <path d={qr.path} fill="#000000" />
      </svg>
    </div>
  )
}
