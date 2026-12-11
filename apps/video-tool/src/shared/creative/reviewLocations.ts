/** A transcript location proven by Main's persisted invocation and event. */
export type CreativeReviewToolLocation = Readonly<{ messageId: string; partId: string }>

export type CreativeReviewLocation = Readonly<{
  id: string
  kind: 'approval' | 'gate' | 'decision'
  turnId: string
  pending: boolean
  toolLocation?: CreativeReviewToolLocation
}>
