import { createContext, type RefObject } from 'react'

export const CreativeMention = createContext<{
  prompt: RefObject<HTMLTextAreaElement | null>
  trigger: RefObject<HTMLButtonElement | null>
} | null>(null)
