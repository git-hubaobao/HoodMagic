import { createContext, type ReactNode, type RefObject, useContext } from 'react'

export type PopoverBoundaryRef = RefObject<HTMLElement | null>

const PopoverBoundaryContext = createContext<PopoverBoundaryRef | null>(null)

/** React ownership survives body portals. A null boundary explicitly restores viewport geometry. */
export function PopoverBoundaryProvider({
  boundaryRef,
  children,
}: Readonly<{ boundaryRef: PopoverBoundaryRef | null; children: ReactNode }>) {
  return <PopoverBoundaryContext value={boundaryRef}>{children}</PopoverBoundaryContext>
}

export const usePopoverBoundary = (): PopoverBoundaryRef | null => useContext(PopoverBoundaryContext)
