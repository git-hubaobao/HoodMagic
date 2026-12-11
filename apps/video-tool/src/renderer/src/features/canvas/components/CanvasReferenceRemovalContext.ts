import { createContext, useContext } from 'react'
export const CanvasReferenceRemovalContext = createContext<((edgeId: string) => void) | undefined>(undefined)
export const useCanvasReferenceRemoval = () => useContext(CanvasReferenceRemovalContext)
