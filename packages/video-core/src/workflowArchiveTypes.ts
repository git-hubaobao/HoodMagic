import type { WorkflowNodeBase } from './shared/types/workflow'

/** Credential-free business data, never provider configuration or an executable object. */
export type WorkflowArchiveJson = null | boolean | number | string | WorkflowArchiveJson[] | { [key: string]: WorkflowArchiveJson }
export type WorkflowArchiveIdentityMap = Readonly<Record<string, Readonly<Record<string, string>>>>
export type WorkflowCompatibilityNode = WorkflowNodeBase & {
  type: 'compatibility'
  data: {
    label: string
    archive: {
      schema: 'hoodmagic-node-archive/1'
      originalType: string
      originalId: string
      nodeVersion: string | number
      namespace: string
      /** Only the node's portable business data belongs here; no process state. */
      payload: { [key: string]: WorkflowArchiveJson }
      identityMap: WorkflowArchiveIdentityMap
      attachments: readonly { kind: 'material' | 'input' | 'snapshot'; id: string }[]
      /** Immutable originals copied into this profile; paths and URLs never live here. */
      files?: readonly { contentId: string; sha256: string; mimeType: string; sizeBytes: number; name: string; missing?: true }[]
    }
    reason: 'unsupported_node' | 'invalid_parameters'
  }
}
