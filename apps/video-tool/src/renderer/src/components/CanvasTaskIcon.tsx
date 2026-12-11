import { createLucideIcon } from 'lucide-react'

/** A canvas frame containing one source node branching to two output nodes. */
export const CanvasTaskIcon = createLucideIcon('CanvasTask', [
  ['rect', { x: '1.5', y: '2', width: '21', height: '20', rx: '2', key: 'canvas' }],
  ['rect', { x: '5', y: '10', width: '4', height: '4', rx: '0.75', key: 'source' }],
  ['rect', { x: '15', y: '5', width: '4', height: '4', rx: '0.75', key: 'output-top' }],
  ['rect', { x: '15', y: '15', width: '4', height: '4', rx: '0.75', key: 'output-bottom' }],
  ['path', { d: 'M9 12h3V7h3m-3 5v5h3', key: 'branches' }],
])
