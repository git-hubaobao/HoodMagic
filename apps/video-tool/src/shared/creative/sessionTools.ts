/** A navigable root established by Main, not by the assistant's answer. */
export type CreativeSessionToolKind = 'canvas' | 'storyboard' | 'director' | 'animation' | 'video-editing' | 'photocraft'
export type CreativeSessionTool = Readonly<{
  kind: CreativeSessionToolKind
  id: string
  title: string
  operationId: string
  receiptId: string
  turnId?: string
  confirmedOrder?: number
  target: import('./contracts').CreativeTarget
}>
