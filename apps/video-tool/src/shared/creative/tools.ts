export type CreativeObjectKind = 'task' | 'workflow' | 'canvas_node' | 'chat_message' | 'storyboard' | 'director_scene' | 'director_export' | 'library_entry' | 'library_folder' | 'asset' | 'template' | 'generation_run' | 'image_task' | 'video_task' | 'animation' | 'edit_project' | 'photocraft'
export type CreativeObjectRef = Readonly<{ kind: CreativeObjectKind; id: string; revision?: number; parentId?: string }>
/** Supplied by Main after resolving the runtime invocation, never from model arguments. */
export type CreativeToolScope = Readonly<{ projectId: string; sessionId: string; workItemId?: string; operationId: string }>
export type CreativeToolDescriptor = Readonly<{
  name: string; description: string; inputSchema: Readonly<Record<string, unknown>>; outputSchema: Readonly<Record<string, unknown>>
  access: 'read' | 'write'; mayCharge: boolean; mayUpload: boolean; cancellable: boolean
  idempotency: 'read' | 'operation_receipt'; capability: string
  capabilityId?: string; contractVersion?: string; schemaHash?: string; module?: string; nativeEntry?: string
}>
export type CreativeToolReceipt = Readonly<{
  operationId: string; tool: string; projectId: string; sessionId: string; workItemId?: string
  phase: 'completed' | 'accepted' | 'waiting' | 'outcome_unknown' | 'cancelled'
  targets: readonly CreativeObjectRef[]; artifacts: readonly CreativeObjectRef[]
  readVersions: readonly CreativeObjectRef[]; warnings: readonly string[]; nextActions: readonly string[]
  result: unknown
  effect?: import('../nativeTools/contracts').NativeEffect
  execution?: import('../nativeTools/contracts').NativeExecution
  delivery?: import('../nativeTools/contracts').NativeDelivery
  diagnostics?: readonly import('../nativeTools/contracts').NativeDiagnostic[]
  contractVersion?: string
}>
export type CreativeToolCapability = Readonly<{ capability: string; tool: string; status: 'implemented' | 'unsupported'; reason?: string }>
