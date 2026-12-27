import { createContext, useContext } from 'react'
import { desktopDefaults } from '@hoodmagic/storage'

export const AgentSendKey = createContext(desktopDefaults.agentSendKey)

type Key = Readonly<{
  key: string; keyCode: number; shiftKey: boolean; ctrlKey?: boolean; altKey?: boolean; metaKey?: boolean
  defaultPrevented?: boolean; nativeEvent: {isComposing: boolean; keyCode?: number}
}>

export function agentKeyName(event: Pick<Key, 'key' | 'ctrlKey' | 'altKey' | 'metaKey' | 'shiftKey'> & { code?: string }) {
  const key = event.key === 'Enter' ? 'Enter' : /^Digit[0-9]$/.test(event.code ?? '') ? event.code!.slice(-1) : event.key.toUpperCase()
  return [event.ctrlKey || event.metaKey ? 'Ctrl' : '', event.altKey ? 'Alt' : '', event.shiftKey ? 'Shift' : '', key].filter(Boolean).join('+')
}

export function creativeEnterSends(event: Key, composing: boolean, shortcut = desktopDefaults.agentSendKey) {
  if (composing || event.defaultPrevented || event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229 || event.keyCode === 229) return false
  const pressed = agentKeyName(event)
  return shortcut === 'EnterOrCtrlEnter' ? pressed === 'Enter' || pressed === 'Ctrl+Enter' : pressed === shortcut
}

export function useAgentSendKey(zh: boolean) {
  const shortcut = useContext(AgentSendKey)
  const label = shortcut === 'EnterOrCtrlEnter' ? (zh ? 'Enter 或 Ctrl+Enter' : 'Enter or Ctrl+Enter') : shortcut
  const newline = ['EnterOrCtrlEnter','Enter'].includes(shortcut) ? 'Shift+Enter' : 'Enter'
  const hint = zh ? `${label} 发送，${newline} 换行` : `${label} to send, ${newline} for a new line`
  return {shortcut, label, hint}
}
