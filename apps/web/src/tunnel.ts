import * as T from 'three'
import type { Fixtures } from './harbor'
import { pos } from './road-frame'
import { STAGE_LENGTH, stageAt } from './course'

export function tunnelDepth(s: number) {
  if (s < 0) return -1
  const stage = stageAt(s)
  const local = s % STAGE_LENGTH
  return stage === 0
    ? Math.min(local - 2048, 2816 - local)
    : stage === 6
      ? Math.min(local - 1280, 2560 - local)
      : -1
}
export const seaTime = { value: 0 }
const sea = new T.ShaderMaterial({
  side: T.DoubleSide,
  uniforms: { t: seaTime },
  vertexShader: `varying vec2 v;varying float dist;
 void main(){v=uv;vec4 view=modelViewMatrix*vec4(position,1.);dist=-view.z;gl_Position=projectionMatrix*view;}`,
  fragmentShader: `varying vec2 v; varying float dist; uniform float t;
 float hash(vec2 i){return fract(sin(dot(i,vec2(127.1,311.7)))*4325.37);}
 float fish(vec2 p){
   float body=length(p*vec2(1.,3.5))-1.;
   float tail=max(abs(p.x+1.06)-.25,abs(p.y)-(-p.x-.69)*.64);
   float fin=max(abs(p.x+.18+p.y*.56)-.18,abs(p.y-.25)-.17);
   return 1.-smoothstep(-.03,.04,min(body,min(tail,fin)));
 }
 void main(){
   float h=sin(v.y*3.141593);
   float x=v.x, y=h*10.;
   float beam=x*.39+h*3.3+t*.25;
   float rays=pow(max(0.,sin(beam+.6*sin(beam*1.6+t*.27))),5.)+.45*pow(abs(sin(3.7*beam+.8*sin(beam))),13.);
   float water=sin(x*1.63+t+sin(y*4.2))+sin(y*7.1+t*.9+sin(x*.74-t))+sin(y*10.+x*.68);
   vec3 col=mix(vec3(.003,.027,.082),vec3(.005,.45,.54),pow(max(h,0.),1.8));
   col+=vec3(.12,.55,.6)*(rays*.34+smoothstep(.64,1.,h)*(.17+.28*smoothstep(1.1,2.8,water)))*h;
   col+=vec3(.05,.39,.45)*pow(max(0.,1.-abs(water)*.67),8.)*h*.33;
   vec2 p=vec2(x*(v.y<.5?1.:-1.)-t*1.2, y+.15*sin(x*.9+t));
   vec2 tile=floor(p/vec2(6.,2.));
   vec2 q=mod(p,vec2(6.,2.))-vec2(3.,1.);
   float r=hash(tile);
   q.y+=.27*sin(10.*r+t*1.2)+.17*sin(t*3.+q.x*2.)*smoothstep(.4,1.4,-q.x);
   col*=1.-.82*step(.47,r)*fish(q/(.35+r*.9))*smoothstep(.08,.29,h)*(1.-smoothstep(.83,.96,h));
   vec2 b=vec2(x*1.4,y*1.6-t*.54);
   float dust=hash(floor(b));
   col+=vec3(.4,.97,1.)*(1.-smoothstep(.01,.058,length(fract(b)-.5)))*step(.8,dust)*.51;
   float seam=abs(fract(x/16.+.5)-.5);
   col*=.62+.38*smoothstep(.0,.06,seam);
   col+=vec3(.0,.6,.84)*exp(-seam*57.)*.7;
   col=mix(col,vec3(.012,.117,.195),smoothstep(20.,180.,dist));
   gl_FragColor=vec4(col,1.);
   #include <colorspace_fragment>
 }`,
})
// Each curved shell follows the road's grade and heading at four metre intervals.
export function tunnel(group: T.Group, b: Fixtures, lit: Fixtures, start: number, end: number) {
  const positions: number[] = [],
    uv: number[] = [],
    indices: number[] = []
  const steps = 24
  function arc(s: number, i: number, r: number) {
    const a = (i * Math.PI) / steps
    return pos(s, -r * Math.cos(a), 0.15 + Math.sin(a) * r * 0.86)
  }
  for (let s = start; s <= end; s += 4) {
    for (let i = 0; i <= steps; i++) {
      const p = arc(s, i, 11.45),
        a = positions.length / 3
      positions.push(p.x, p.y, p.z)
      uv.push(s % STAGE_LENGTH, i / steps)
      if (i < steps && s < end) indices.push(a, a + 1, a + steps + 1, a + 1, a + steps + 2, a + steps + 1)
      if (s < end && s % 16 === 0 && i < steps) {
        b.beam(arc(s, i, 11.23), arc(s, i + 1, 11.23), 0.37, 0x29404c, 0.54)
        if (i === 3 || i === 20 || i === 10 || i === 13)
          lit.beam(arc(s, i, 10.99), arc(s, i + 1, 10.99), 0.12, 0x70edff, 0.2)
      }
    }
    if (s === end) break
    for (const k of [-1, 1]) {
      b.run(pos(s, k * 10.24, 0.42), pos(s + 4, k * 10.24, 0.42), 0.46, 1.06, 0x263a46)
      lit.run(pos(s, k * 9.98, 0.87), pos(s + 4, k * 9.98, 0.87), 0.085, 0.075, 0x0addee)
      lit.run(pos(s, k * 9.98, 0.23), pos(s + 3.6, k * 9.98, 0.23), 0.08, 0.095, 0xff6819)
      const i = k < 0 ? 9 : 15
      b.run(arc(s, i, 11), arc(s + 4, i, 11), 0.45, 0.33, 0x192630)
      lit.run(arc(s, i, 10.76), arc(s + 3.86, i, 10.76), 0.19, 0.09, 0x7beeff)
      if (s % 32 === 0) {
        for (const y of [-1, 1])
          lit.beam(pos(s, k * 10.55, 2.6 + 0.53 * y), pos(s + 1.3, k * 10.55, 2.6), 0.17, 0xff9e16)
      }
    }
  }
  const geometry = new T.BufferGeometry()
  geometry.setAttribute('position', new T.Float32BufferAttribute(positions, 3))
  geometry.setAttribute('uv', new T.Float32BufferAttribute(uv, 2))
  geometry.setIndex(indices)
  group.add(new T.Mesh(geometry, sea))
}
