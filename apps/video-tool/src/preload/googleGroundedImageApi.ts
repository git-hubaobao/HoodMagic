import type { IpcRenderer } from 'electron'
import { GOOGLE_GROUNDED_IMAGE_CHANNELS as channels, type GoogleGroundedImageApi } from '../shared/ipc/googleGroundedImages'
export const createGoogleGroundedImageApi=(ipc:Pick<IpcRenderer,'invoke'>):GoogleGroundedImageApi=>({
 listGoogleGroundedImageModels:()=>ipc.invoke(channels.models),
 prepareGoogleGroundedImage:input=>ipc.invoke(channels.prepare,input),
 generateGoogleGroundedImage:input=>ipc.invoke(channels.generate,input),
 acknowledgeGoogleGroundedImage:input=>ipc.invoke(channels.displayed,input),
 saveGoogleGroundedImage:input=>ipc.invoke(channels.save,input),
 releaseGoogleGroundedImage:input=>ipc.invoke(channels.release,input),
 openGoogleGroundedImageSource:input=>ipc.invoke(channels.open,input),
})
