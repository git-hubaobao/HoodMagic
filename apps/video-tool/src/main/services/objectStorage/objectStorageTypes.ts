import type {
  ObjectStorageConfig,
  ObjectStorageHeadResult,
  ObjectStorageTestResult,
  ObjectStorageUploadResult,
  TemporaryCredentials,
} from '@hoodmagic/video-core'

export type UploadFileInput = {
  filePath: string
  fileName: string
  mimeType: string
  size: number
  objectKey?: string
  contentHash?: string
  signal?: AbortSignal
}

export type ObjectStorageProvider = {
  uploadFile(input: UploadFileInput, config: ObjectStorageConfig): Promise<ObjectStorageUploadResult>
  headObject(key: string, config: ObjectStorageConfig): Promise<ObjectStorageHeadResult>
  deleteObject(key: string, config: ObjectStorageConfig): Promise<void>
  testConnection(config: ObjectStorageConfig): Promise<ObjectStorageTestResult>
}

export type ObjectStorageRuntimeCredentials = TemporaryCredentials & {
  accessKeyId?: string
  accessKeySecret?: string
  secretId?: string
  secretKey?: string
}
