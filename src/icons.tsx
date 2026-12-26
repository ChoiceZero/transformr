import { h } from 'preact'
import type { IconNode } from 'lucide'

export const Icon = ({ node, size = 16 }: { node: IconNode; size?: number }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"
    stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
    {node.map(([tag, attributes]) => h(tag, attributes as Record<string, string>))}
  </svg>
)
