import type { Plugin } from './index.mjs'
export type Status = {
  id: string; status: string; version?: string; diagnostic?: string
  name?: string; description?: string; permissions?: string[]; nodes?: string[]; canRollback?: boolean
}
export function pluginSummary(plugin: Plugin): {
  id: string; name: string; description: string; version: string; permissions: string[]; nodes: string[]
}
export type Receipt = { operationId: string; id: string; action: string; status: string; digest: string; date: string }
export function registry(directory: string): { plugins: Plugin[]; statuses: Status[]; audit: Receipt[] }
export function registry(directory: string, action: string, input: string): Receipt
export function pack(path: string): string
export function unpack(blob: string): Plugin
export function readFile(path: string): string
