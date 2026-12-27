import {createContext} from 'react'
export const DeskPicker = createContext<(kind:'model'|'library'|'panorama')=>void>(()=>{})
export const DeskWriter = createContext<(format:'png'|'webm'|'mp4',bytes:Uint8Array)=>Promise<boolean>>(async()=>false)
