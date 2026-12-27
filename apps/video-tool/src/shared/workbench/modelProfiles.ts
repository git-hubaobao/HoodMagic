// Outline coordinates are independent of the dimensions set by the artist.
const arc = (steps:number, point:(radians:number)=>number[]) =>
  Array.from({length:steps+1},(_,i)=>point(i*Math.PI/steps).map(v=>Number(v.toFixed(4))))

export const archProfile = [
  [-1,0],[-.72,0],...arc(20,t=>[-.72*Math.cos(t),.55+.31*Math.sin(t)]),
  [.72,0],[1,0],...arc(20,t=>[Math.cos(t),.55+.45*Math.sin(t)])
]
export const vaseProfile = [
  [.56,0],[.59,.03],[.59,.055],[.54,.07],[.62,.12],[.78,.21],[.9,.30],[.97,.39],
  [1,.47],[.98,.54],[.9,.61],[.76,.67],[.58,.72],[.45,.77],[.38,.83],[.36,.89],
  [.37,.93],[.41,.96],[.48,.98],[.48,1]
]
export const railSection = Array.from({length:12},(_,i)=>
  [.095*Math.cos(i*Math.PI/6),.095*Math.sin(i*Math.PI/6)].map(v=>Number(v.toFixed(4))))
export const curvedRail = arc(26,t=>[-Math.cos(t),.14+.76*Math.sin(t),.4*Math.sin(2*t)])
