import { createContext, useContext, type ReactNode } from 'react'
import type { WorkflowDocument } from '@hoodmagic/video-core'
import type { PromptTemplateOpenRequest } from '../../views/promptTemplateLibraryOperations'

export type CanvasTemplateTextContextValue = Readonly<{ readWorkflow(): WorkflowDocument; open?: ((request: PromptTemplateOpenRequest) => void) | undefined }>
const Context = createContext<CanvasTemplateTextContextValue | undefined>(undefined)
export function CanvasTemplateTextProvider({ value, children }: Readonly<{ value: CanvasTemplateTextContextValue; children: ReactNode }>) { return <Context.Provider value={value}>{children}</Context.Provider> }
export const useCanvasTemplateTextContext = () => useContext(Context)
