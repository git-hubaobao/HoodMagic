export const ARK_PORTRAIT_CHANNEL = 'ark-portraits:operation'
export type ArkPortraitMediaKind = 'image' | 'video' | 'audio'
export type ArkPortraitRole = 'reference_image' | 'reference_video' | 'reference_audio'
export type ArkPortraitConnection = Readonly<{
  id: string; name: string; region: 'cn-beijing'; projectName: string; inferenceConnectionId?: string
  credentialsConfigured: boolean; managementVerifiedAt?: string; callbackConfigured: boolean
}>
export type ArkPortraitGroup = Readonly<{ id: string; name: string; connectionId: string; projectName: string; ownership: 'own_management' | 'unknown'; writable: boolean; verifiedAt: string; restriction?: string }>
export type ArkPortraitRegistration = Readonly<{
  registrationId: string; entryId: string; title: string; connectionId: string; groupId: string
  mediaKind: ArkPortraitMediaKind; status: 'submitting' | 'submission_unknown' | 'processing' | 'active' | 'failed' | 'stale'
  remoteAssetId?: string; verifiedAt?: string; errorCode?: string
  executionEligible: boolean; restriction?: string
}>
export type ArkPortraitUploadFailure = Readonly<{ operationId: string; entryId: string; errorCode: string }>
export type ArkPortraitSnapshot = Readonly<{
  connections: readonly ArkPortraitConnection[]; groups: readonly ArkPortraitGroup[]; registrations: readonly ArkPortraitRegistration[]
  uploadFailures?: readonly ArkPortraitUploadFailure[]
  models: readonly { id: string; label: string; providerConnectionId: string }[]
}>
export type ArkPortraitRequest =
  | { operation: 'list'; modelConfigId?: string }
  | { operation: 'saveConnection'; id?: string; name: string; accessKeyId?: string; secretAccessKey?: string; projectName: string; inferenceConnectionId?: string; callbackUrl?: string }
  | { operation: 'syncGroups'; connectionId: string }
  | { operation: 'upload'; operationId: string; connectionId: string; groupId: string; entryIds: readonly string[]; storageConnectionId: string }
  | { operation: 'refresh'; registrationId: string }
  | { operation: 'openAuthorization' }
  | { operation: 'createSession'; connectionId: string }
  | { operation: 'checkSession'; connectionId: string; sessionId: string }
export type ArkPortraitResponse = Readonly<{ snapshot: ArkPortraitSnapshot; session?: { sessionId: string; expiresAt: string; status: 'pending' | 'verified' | 'expired' | 'failed' } }>
export type ArkPortraitApi = Readonly<{ arkPortraitOperation(request: ArkPortraitRequest): Promise<ArkPortraitResponse> }>
