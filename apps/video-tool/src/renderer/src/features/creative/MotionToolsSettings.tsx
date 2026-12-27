import { Download, RefreshCw, X } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import type { AnimationApi, MotionToolsStatus } from '../../../../shared/animation/contracts'

export function MotionToolsSettings({api,language}:{api:AnimationApi; language:'zh'|'en'}) {
  const c=(zh:string,en:string)=>language==='zh'?zh:en
  const [state,setState]=useState<MotionToolsStatus>()
  const [error,setError]=useState(false)
  const [pending,setPending]=useState(false)
  const generation=useRef(0)
  const phase=state?.phase
  const cancel=phase==='checking'||phase==='downloading'
  const cancelling=phase==='cancelling'||(pending&&cancel&&!error)
  const busy=cancel||cancelling||phase==='extracting'

  useEffect(()=>{
    let timer:ReturnType<typeof setTimeout>
    const check=async()=>{
      const key=++generation.current
      try {
        const result=await api.motionTools()
        if (key!==generation.current) return
        setState(result)
        setError(false)
        if (['checking','downloading','extracting','cancelling'].includes(result.phase)) timer=setTimeout(check,850)
      } catch { if (key===generation.current) setError(true) }
    }
    if (!pending) void check()
    return ()=>{generation.current++;clearTimeout(timer)}
  },[api,pending])

  async function run() {
    if (pending) return
    generation.current++
    setPending(true)
    try {
      setState(await (error?api.motionTools():cancel?api.cancelBlenderInstall():api.installBlender()))
      setError(false)
    } catch { setError(true) }
    finally { setPending(false) }
  }
  const failures={
    network:c('无法获取安装包，请检查网络后重试','Download unavailable. Check the connection and retry.'),
    disk:c('无法写入，请检查磁盘空间和目录权限','Check free disk space and folder permissions.'),
    integrity:c('文件校验失败，已停止安装','Checksum mismatch. Installation stopped.'),
    runtime:c('Blender 启动验证失败','Blender startup check failed'),
  }
  const status=error?c('无法读取工具状态','Tool status unavailable')
    :cancelling?c('正在取消安装…','Cancelling installation…')
    :phase==='failed'?failures[state?.failure??'network']
    :phase==='checking'?c('正在检查最新稳定版…','Checking the latest stable release…')
    :phase==='downloading'?c('正在下载 ','Downloading ')+state?.target+(state?.progress===undefined?'':' · '+state.progress+'%')
    :phase==='extracting'?c('正在解压并验证…','Extracting and verifying…')
    :phase==='cancelled'?c('已取消安装','Installation cancelled')
    :phase==='ready'&&state?.target===state?.blender?c('已是最新版本','Up to date')
    :state?.blender?(state.managed?c('已安装','Installed'):c('系统已安装','System installation'))
    :state?c('可选 · 最新稳定版','Optional · Latest stable release'):c('正在检测…','Checking…')
  const Icon=(cancel||cancelling)&&!error?X:error||state?.blender||phase==='failed'?RefreshCw:Download
  return <section className="motion-tools">
    <h3>{c('扩展工具','Extension tools')}</h3>
    <div className="extension-heading">
      <div>Python <small>{c('随应用安装','Included with HoodMagic')}</small></div>
      <span>{state?.python||(!state?'…':c('未检测到','Unavailable'))}</span>
    </div>
    <div className="extension-heading">
      <div>Blender {state?.blender}<div role="status" data-failed={error||phase==='failed'}>{status}</div></div>
      <button type="button" className="secondary-button" onClick={()=>void run()} disabled={pending||(!error&&(!state||phase==='extracting'||cancelling))}>
        <Icon size={16} aria-hidden="true"/>
        {error?c('重新检测','Retry check'):cancelling?c('取消中','Cancelling'):cancel?c('取消安装','Cancel installation'):busy?c('安装中','Installing')
          :phase==='failed'?c('重试安装','Retry installation'):state?.blender?c('检查并更新','Check and update'):c('安装 Blender','Install Blender')}
      </button>
    </div>
  </section>
}
