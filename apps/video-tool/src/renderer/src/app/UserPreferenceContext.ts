import type { UserPreferencePatch } from '@hoodmagic/storage'
import { createContext, useContext } from 'react'

export type UserPreferenceFeedback = Readonly<{
  onToast(message: string, eventId?: string, kind?: 'info' | 'success'): void
  onError(message: string): void
}>

/** The same controller owns preferences in the main window and a settings session. */
export const UserPreferenceContext = createContext<Readonly<{
  patchSettings(patch: UserPreferencePatch, feedback?: UserPreferenceFeedback): Promise<void>
  failedPreferences: UserPreferencePatch
  retryingPreferences: boolean
  retryPreferences(feedback?: UserPreferenceFeedback): Promise<void>
}> | null>(null)

export const useUserPreferences = () => useContext(UserPreferenceContext)
