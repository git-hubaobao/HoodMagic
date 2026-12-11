import { createContext, useContext, useLayoutEffect } from 'react'
import { SettingsDraftSession } from './SettingsDraftSession'

export const SettingsDraftContext = createContext<SettingsDraftSession | null>(null)
export const useSettingsDraftSession = () => useContext(SettingsDraftContext)
export function useSettingsDraftStatus(key: string, dirty: boolean, busy = false): void {
  const session = useSettingsDraftSession()
  useLayoutEffect(() => {
    session?.setDirty(key, dirty)
    session?.setBusy(key, busy)
  }, [session, key, dirty, busy])
  useLayoutEffect(() => () => { session?.setBusy(key, false) }, [session, key])
}
