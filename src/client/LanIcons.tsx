// Small inline icon set for the LAN service page. DSH panels avoid adding
// lucide as a host module dependency, so these are hand-drawn SVG strokes.
import { h } from './lib/react'

interface IconProps { size?: number }

function Glyph({ size = 18, children }: { size?: number; children?: unknown }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor"
      strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
      {children as any}
    </svg>
  )
}

/** The sidebar's glyph: a chat bubble carrying the direct-line two-node mark. */
export function SidebarServiceIcon({ size = 18 }: IconProps) {
  return (
    <Glyph size={size}>
      <path d="M4.5 4.75h15A2.25 2.25 0 0 1 21.75 7v8.25a2.25 2.25 0 0 1-2.25 2.25h-4.1L12 20.6l-3.4-3.1H4.5a2.25 2.25 0 0 1-2.25-2.25V7A2.25 2.25 0 0 1 4.5 4.75Z" />
      <circle cx="8.2" cy="11.1" r="1.25" fill="currentColor" stroke="none" />
      <circle cx="15.8" cy="11.1" r="1.25" fill="currentColor" stroke="none" />
      <path d="M9.45 11.1h5.1" />
    </Glyph>
  )
}

export function ArrowLeftIcon({ size = 16 }: IconProps) {
  return (
    <Glyph size={size}>
      <path d="M19 12H5" />
      <path d="m11 18-6-6 6-6" />
    </Glyph>
  )
}

export function ArrowUpRightIcon({ size = 15 }: IconProps) {
  return (
    <Glyph size={size}>
      <path d="M7 17 17 7" />
      <path d="M8 7h9v9" />
    </Glyph>
  )
}

export function CopyIcon({ size = 15 }: IconProps) {
  return (
    <Glyph size={size}>
      <rect x="8.5" y="8.5" width="11" height="11" rx="2.25" />
      <path d="M5.5 15.5A2 2 0 0 1 4 13.75V5.75a2 2 0 0 1 2-2h8A2 2 0 0 1 15.75 5.5" />
    </Glyph>
  )
}

export function CheckIcon({ size = 15 }: IconProps) {
  return (
    <Glyph size={size}>
      <path d="M20 6 9 17l-5-5" />
    </Glyph>
  )
}
