import { describe, expect, it, vi } from 'vitest'
import { createRoutedVideoTaskService } from './RoutedVideoTaskService'

describe('retired video transport', () => {
  it('rejects construction before creating a service or making a request', () => {
    const request = vi.fn()
    expect(() => createRoutedVideoTaskService('moyu', { httpClient: { request }, routingDirectory: 'unused' })).toThrow('旧服务已停用')
    expect(request).not.toHaveBeenCalled()
  })
})
