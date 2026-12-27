import * as THREE from 'three'
import type { DirectorActor, DirectorObject } from '../../../../../shared/workbench/director'
import { getBodyPreset } from '../../../../../shared/workbench/directorStage/bodyTypes'
import { getTimelineMotionControls } from '../../../../../shared/workbench/directorStage/motion'
import { evaluateDirectorObjectPosition } from '../../../../../shared/workbench/directorMath'

export function createActor(root: THREE.Group, actor: DirectorActor, material: THREE.Material) {
  const p = getBodyPreset(actor.body).proportions
  const joint = (parent: THREE.Group, name: string, x: number, y: number, z = 0) => {
    const group = new THREE.Group()
    group.name = name
    group.position.set(x,y,z)
    parent.add(group)
    return group
  }
  const sphere = new THREE.SphereGeometry(1, 16, 12)
  const dark = new THREE.MeshStandardMaterial({ color: '#34343b' })
  dark.userData.fixedColor = true
  const ball = (parent: THREE.Group, r: number, y = 0, scale = [1,1,1], z = 0, surface = material) => {
    const m = new THREE.Mesh(sphere, surface)
    m.scale.fromArray(scale).multiplyScalar(r)
    m.position.set(0,y,z)
    m.castShadow = m.receiveShadow = true
    m.userData.directorObjectId = root.userData.directorObjectId
    parent.add(m)
    return m
  }
  const bone = (parent: THREE.Group, radius: number, length: number) => ball(parent, radius, -length/2, [1, length * .59/radius, 1])
  const heading = joint(root, 'heading',0,0)
  const body = joint(heading,'body',0,p.thighLength + p.calfLength + p.ankleRadius)
  ball(body,p.pelvisRadius,0,p.pelvisScale)
  const torso = joint(body,'torso',0,0)
  const chest = p.torsoLowerHeight + p.torsoUpperHeight * .74
  ball(torso,p.torsoLowerRadius,p.torsoLowerHeight*.64,[p.torsoLowerScale[0],1.38,p.torsoLowerScale[2]])
  ball(torso,p.torsoUpperRadius,chest*.74,[p.torsoUpperScale[0],1.34,p.torsoUpperScale[2]])
  ball(torso,p.neckRadius,chest+.04,[1,1.5,1])
  const head = joint(torso,'head',0,chest+p.neckHeight*.68)
  ball(head,p.headRadius,p.headRadius*.8,p.headScale)
  for (const sign of [-1,1]) {
    ball(head,p.eyeRadius,p.headRadius*.87, [1,1,.65],p.headRadius*p.headScale[2]*.94,dark).position.x = sign*p.headRadius*.28
    const side = sign === 1 ? 'left' : 'right'
    const arm = joint(torso,side+'Shoulder',sign*p.shoulderWidth*.84,chest*.85)
    ball(arm,p.shoulderRadius)
    bone(arm,p.upperArmRadius,p.upperArmLength)
    const forearm = joint(arm,side+'Elbow',0,-p.upperArmLength)
    ball(forearm,p.elbowRadius,0,undefined,0,dark)
    bone(forearm,p.forearmRadius,p.forearmLength)
    ball(joint(forearm,side+'Hand',0,-p.forearmLength),p.handRadius,-p.handRadius*.45,p.handScale)
    const leg = joint(body,side+'Hip',sign*p.legSpread*.84,0)
    bone(leg,p.thighRadius,p.thighLength)
    const shin = joint(leg,side+'Knee',0,-p.thighLength)
    ball(shin,p.kneeRadius,0,undefined,0,dark)
    bone(shin,p.calfRadius,p.calfLength)
    const foot = joint(shin,side+'Foot',0,-p.calfLength)
    ball(foot,p.footRadius,p.footRadius*p.footScale[1]-p.ankleRadius,p.footScale,p.footLength*.28,dark)
  }
  root.userData.bodyType = actor.body
  const joints = new Map<string,THREE.Group>()
  heading.traverse(node => { if (node instanceof THREE.Group) joints.set(node.name,node) })
  root.userData.pose = (controls: Record<string,number>, angle: number) => {
    heading.rotation.y = angle
    body.position.y = p.thighLength+p.calfLength+p.ankleRadius+(controls['body.offsetY'] ?? 0)
    for (const [name,node] of joints) {
      if (node === heading) continue
      const rad = (key: string) => (controls[name+'.'+key] ?? 0)*Math.PI/180
      node.rotation.set((name.endsWith('Knee') ? 1 : -1)*(rad('pitch')+rad('bend')),rad('yaw')+rad('twist'),rad('roll')-rad('spread'),'XYZ')
    }
  }
}

export function sampleActor(root: THREE.Group, object: DirectorObject, frame: number, fps: number) {
  const actor = object.actor
  if (!actor) return
  const first = object.positionKeys?.[0]?.frame ?? 0
  const last = object.positionKeys?.at(-1)?.frame ?? 0
  const from = evaluateDirectorObjectPosition(object, Math.max(first,Math.min(frame-.5,last-1)))
  const to = evaluateDirectorObjectPosition(object, Math.min(last,Math.max(frame+.5,first+1)))
  const moving = actor.gait !== 'still' && Math.hypot(to[0]-from[0],to[2]-from[2]) > 1e-6
  const action = moving && frame >= first && frame < last ? actor.gait : actor.pose
  const controls = getTimelineMotionControls(action, action === actor.pose && (!moving || frame >= last || frame < first) ? 0 : (frame-first)/fps)
  root.userData.pose({ ...controls, ...actor.joints }, moving ? Math.atan2(to[0]-from[0],to[2]-from[2]) : 0)
}
