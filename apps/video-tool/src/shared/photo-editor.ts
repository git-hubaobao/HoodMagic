export type PhotoLayer = { id: number; name: string; kind: string; visible: boolean; opacity: number; text?: string; bounds?: [number,number,number,number]; size?: number; color?: string; fontFamily?:string }
export type PhotoInfo = { width: number; height: number; layers: PhotoLayer[] }
export type PhotoDocument = PhotoInfo & { id: string; title: string; revision: number; preview?: string }
export type PhotoEdit =
  | { type: 'text'; text: string; fontFamily?:string; x: number; y: number; size: number; color: string }
  | { type: 'editText'; layer: number; text: string }
  | { type: 'layer'; layer: number; name?: string; visible?: boolean; opacity?: number }
  | { type: 'resize'; width: number; height: number }
  | { type: 'crop'; x: number; y: number; width: number; height: number }
  | { type: 'rotate' }
  | { type: 'invert'; layer?: number }
  | { type: 'blur'; radius: number; layer?: number }
  | { type: 'hue'; hue: number; saturation: number }
  | { type: 'stroke'; layer: number; points: [number,number][]; size: number; color: string; opacity?: number; hardness?: number; erase?: boolean }
  | { type: 'newLayer'; name?: string; layer?: number }
  | { type: 'duplicateLayer'; layer: number }
  | { type: 'deleteLayer'; layer: number }
  | { type: 'moveLayer'; layer: number; dx: number; dy: number }
  | { type: 'reorderLayer'; layer: number; target: number; position: 'above' | 'below' }
  | { type: 'flip'; axis: 'horizontal' | 'vertical' }
  | { type: 'brightnessContrast'; brightness: number; contrast: number }
  | { type: 'textStyle'; layer: number; fontFamily?:string; size?: number; color?: string; bold?: boolean; italic?: boolean }
  | { type: 'shape'; kind: 'rect' | 'ellipse' | 'triangle' | 'star'; x: number; y: number; width: number; height: number; color: string }
export type PhotoCreate = { operationId: string; title: string; width?: number; height?: number }
export type PhotoTarget = { id: string; expectedRevision: number }
export type PhotoWrite = PhotoTarget & { operationId: string }
export type PhotoFileImport = PhotoWrite & { mode?: 'place' | 'replace' }
export type PhotoImport = PhotoFileImport & import('./workbench/libraryContracts').LibraryOriginalSelection
export type PhotoChange = PhotoWrite & { edit: PhotoEdit }
export type PhotoFormat = 'png' | 'jpg' | 'psd' | 'pcraft'
export type PhotoVersion = { revision: number; action: string; updatedAt: string }
export const PHOTO_CHANNEL = 'hoodmagic:photo-editor'
export type PhotoSummary = Omit<PhotoDocument,'layers'> & { updatedAt: string; layerCount: number }
export interface PhotoApi {
  fonts(input: Record<string, never>): Promise<string[]>
  catalog(input: { trashed: boolean }): Promise<PhotoSummary[]>
  trash(input: PhotoWrite & { restore: boolean }): Promise<void>
  create(input: PhotoCreate): Promise<PhotoDocument>
  get(id: string): Promise<PhotoDocument>
  preview(input: PhotoTarget): Promise<string>
  versions(id: string): Promise<PhotoVersion[]>
  rename(input: PhotoWrite & { title: string }): Promise<PhotoDocument>
  edit(input: PhotoChange): Promise<PhotoDocument>
  restore(input: PhotoWrite & { revision: number }): Promise<PhotoDocument>
  importLibrary(input: PhotoImport): Promise<PhotoDocument>
  importFile(input: PhotoFileImport): Promise<PhotoDocument | null>
  exportFile(input: PhotoTarget & { format: PhotoFormat }): Promise<boolean>
  library(input: PhotoWrite): Promise<void>
  checkout(id: string): Promise<number | null>
  collect(input: PhotoWrite): Promise<PhotoDocument>
  release(input: PhotoTarget): Promise<void>
}
