import { h } from './lib/react'

// Two nodes joined by a direct line — the same mark used by the main chat page.
export function BrandMark({ size = 24 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 28 28" fill="none" aria-hidden="true" focusable="false">
      <circle cx="5.5" cy="14" r="3.25" fill="currentColor" />
      <circle cx="22.5" cy="14" r="3.25" fill="currentColor" />
      <path d="M8.75 14h10.5" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" />
      <path d="M14 4.25v3.4M14 20.35v3.4" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" opacity=".45" />
    </svg>
  )
}
