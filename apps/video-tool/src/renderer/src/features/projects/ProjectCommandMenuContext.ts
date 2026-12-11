import { createContext, type RefObject } from 'react'

/** Keeps injected commands tied to the visible menu trigger rather than a hidden item. */
export const ProjectCommandMenuContext = createContext<
  | Readonly<{
      opener: RefObject<HTMLButtonElement | null>
      select(): void
    }>
  | undefined
>(undefined)
