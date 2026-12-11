import { describe, expect, test } from 'vitest'

import { createDefaultLegacyVideoToolSettings, parseLegacyVideoToolDataV1 } from './index'

const firstAt = '2026-07-12T09:00:00.000Z'
const secondAt = '2026-07-12T10:00:00.000Z'

const createLegacyV1Document = () => ({
  version: 1 as const,
  settings: createDefaultLegacyVideoToolSettings(),
  projects: [
    {
      id: 'project-legacy',
      name: 'Legacy project',
      createdAt: firstAt,
      updatedAt: secondAt,
      sortOrder: 0,
    },
  ],
  conversations: [
    {
      id: 'conversation-legacy',
      title: 'Legacy conversation',
      projectId: 'project-legacy',
      createdAt: firstAt,
      updatedAt: secondAt,
      sortOrder: 0,
      lastMessageAt: secondAt,
      taskIds: ['task-legacy'],
    },
  ],
  activeProjectId: 'project-legacy',
  activeConversationId: 'conversation-legacy',
  tasks: [
    {
      id: 'task-legacy',
      conversationId: 'conversation-legacy',
      origin: { kind: 'quick_generate' as const, conversationId: 'conversation-legacy' },
      provider: 'hoodmagic' as const,
      status: 'queued' as const,
      model: 'doubao-seedance-2-0-260128',
      createdAt: firstAt,
      updatedAt: secondAt,
    },
  ],
  assetCache: {
    groups: [{ id: 1, name: 'Legacy assets', isDefault: true, assetCount: 1 }],
    items: [
      {
        id: 'asset-legacy',
        name: 'Reference image',
        assetUrl: 'https://example.com/reference.png',
        assetType: 'Image' as const,
        status: 'Active' as const,
        groupId: 1,
        createdAt: firstAt,
        updatedAt: secondAt,
      },
    ],
    updatedAt: secondAt,
  },
  pendingProjectCleanups: [{ projectId: 'cleanup-owner', requestedAt: secondAt }],
})

const createPublishedLegacyV1Document = () => {
  const { pendingProjectCleanups: _pendingProjectCleanups, ...document } = createLegacyV1Document()
  return document
}

describe('parseLegacyVideoToolDataV1', () => {
  test('accepts and returns a complete legacy V1 document', () => {
    const document = createLegacyV1Document()

    expect(parseLegacyVideoToolDataV1(document)).toBe(document)
  })

  test('accepts the published legacy V1 shape without pending cleanup records', () => {
    const document = createPublishedLegacyV1Document()

    expect(parseLegacyVideoToolDataV1(document)).toBe(document)
  })

  test.each([
    ['a version-only object', () => ({ version: 1 })],
    [
      'missing settings',
      () => {
        const { settings: _settings, ...document } = createLegacyV1Document()
        return document
      },
    ],
    ['non-object settings', () => ({ ...createLegacyV1Document(), settings: [] })],
    [
      'malformed nested provider settings',
      () => {
        const document = createLegacyV1Document()
        return {
          ...document,
          settings: {
            ...document.settings,
            providers: {
              ...document.settings.providers,
              hoodmagic: { ...document.settings.providers.hoodmagic, models: {} },
            },
          },
        }
      },
    ],
    ['projects with the wrong container type', () => ({ ...createLegacyV1Document(), projects: {} })],
    [
      'a malformed project record',
      () => {
        const document = createLegacyV1Document()
        return {
          ...document,
          projects: [{ ...document.projects[0], sortOrder: 'first' }],
        }
      },
    ],
    [
      'a malformed conversation record',
      () => {
        const document = createLegacyV1Document()
        return {
          ...document,
          conversations: [{ ...document.conversations[0], taskIds: [42] }],
        }
      },
    ],
    ['tasks with the wrong container type', () => ({ ...createLegacyV1Document(), tasks: null })],
    [
      'a malformed task record',
      () => {
        const document = createLegacyV1Document()
        return {
          ...document,
          tasks: [{ ...document.tasks[0], status: 'waiting' }],
        }
      },
    ],
    ['an incomplete asset cache', () => ({ ...createLegacyV1Document(), assetCache: { groups: [] } })],
    [
      'a malformed asset record',
      () => {
        const document = createLegacyV1Document()
        return {
          ...document,
          assetCache: {
            ...document.assetCache,
            items: [{ ...document.assetCache.items[0], assetType: 'Document' }],
          },
        }
      },
    ],
    [
      'null pending cleanup records',
      () => ({
        ...createLegacyV1Document(),
        pendingProjectCleanups: null,
      }),
    ],
    [
      'pending cleanup records with a non-array container',
      () => ({
        ...createLegacyV1Document(),
        pendingProjectCleanups: {},
      }),
    ],
    [
      'malformed present pending cleanup records',
      () => ({
        ...createLegacyV1Document(),
        pendingProjectCleanups: [{ projectId: 'cleanup-owner', requestedAt: 42 }],
      }),
    ],
    ['a non-string active identifier', () => ({ ...createLegacyV1Document(), activeProjectId: 42 })],
  ])('rejects %s instead of sanitizing it', (_label, createInvalidDocument) => {
    expect(() => parseLegacyVideoToolDataV1(createInvalidDocument())).toThrow()
  })
})
