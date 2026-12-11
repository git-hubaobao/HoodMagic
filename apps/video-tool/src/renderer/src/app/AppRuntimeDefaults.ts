import type { VideoToolSessionState } from './AppRuntimeDomain'

export const emptySession = (): VideoToolSessionState => ({
  projects: [],
  conversations: [],
  folders: [],
  workspaceItems: [],
})
