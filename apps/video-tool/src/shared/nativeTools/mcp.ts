/** Product DTOs for the local, explicitly enabled MCP endpoint. No saved credential is projected. */
export type NativeMcpClientBinding = Readonly<{
  clientId: string
  projectId: string
  sessionId: string
  revision: number
}>
export type NativeMcpClient = NativeMcpClientBinding & Readonly<{
  name: string
  revoked: boolean
  connectedSessions: number
}>
export type NativeMcpStatus = Readonly<{
  enabled: boolean
  listening: boolean
  revision: number
  port: number
  endpoint?: string
  error?: 'bind_failed'
  protocolVersion: '2025-11-25'
  authentication: 'hoodmagic-local-token'
  clients: readonly NativeMcpClient[]
}>
export type NativeMcpMutation =
  | Readonly<{ type: 'localMcpConfigure'; operationId: string; expectedRevision: number; enabled: boolean; port: number }>
  | Readonly<{ type: 'localMcpCreateClient'; operationId: string; name: string; projectId: string }>
  | Readonly<{ type: 'localMcpRevokeClient'; operationId: string; id: string; expectedRevision: number }>
export type NativeMcpRequest = NativeMcpMutation
  | Readonly<{ type: 'localMcpStatus' }>
  | Readonly<{ type: 'localMcpInspect'; request: NativeMcpMutation }>
export type NativeMcpClientCreated = Readonly<{ client: NativeMcpClient; token: string; endpoint?: string }>
