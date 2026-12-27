export type LegacyMigrationRequest = {
  type: 'legacyMigration'
  action: 'browse' | 'inspect' | 'destination' | 'copy' | 'progress' | 'cancel' | 'rollback' | 'extract' | 'extractTool' | 'extractDisputedText' | 'open' | 'close'
  token?: string
}
export type LegacyCheck = {
  boards: number
  histories: number
  originals: number
  bytes: number
  pending: number
  annotations: string[]
  issues: string[]
  preview: string[]
  phase: 'blocked' | 'ready' | 'prepared' | 'published' | 'original'
  destination?: string
  canExtract?: boolean
  textOnly?: boolean
  partialDocuments?: number
  extracted?: number
  archiveDocuments?: number
  unavailableCopy?: boolean
}
export type LegacyToolSummary = {
  kind: 'storyboard' | 'director' | 'editing' | 'animation'
  count: number
  records: { title: string; revision: number; units: number; token?: string; suffix?: string }[]
  unreadable?: boolean
}
export type LegacyView = {
  disputed?: { token:string; label:string; issue:string; messages:number; hasDraft:boolean }[]
  extractedDisputedText?: string
  extractedTool?: string
  sourceTools?: LegacyToolSummary[]
  choices?: { token: string; label: string; kind: 'project' | 'history' | 'board' }[]
  retained?: { count: number; reason: string }[]
  check?: LegacyCheck
  progress?: { phase: 'reading' | 'writing' | 'verifying'; bytes: number; total?: number }
  error?: string
  cancelled?: boolean
}
