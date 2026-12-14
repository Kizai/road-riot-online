import * as T from 'three'
import { Cue, type Frame } from './state'
import { pos, pitch, yaw } from './road-frame'
import { powers } from './course'

type Show = <A extends T.Object3D>(key: string, make: () => A) => A
const quad = new T.PlaneGeometry(2, 2)
const dome = new T.SphereGeometry(1, 28, 18)
const arc = new T.RingGeometry(0.53, 1, 32, 1, -1.22, 2.44)
// RingGeometry normally maps a square texture. Use angle and radius for a tapered stroke.
for (let i = 0; i < 66; i++) arc.getAttribute('uv').setXY(i, (i % 33) / 32, i < 33 ? 0 : 1)
const gearColors = [0xffad32, 0xff6c2c, 0x34dfff, 0xdaff77, 0xbb8aff]
const vertex = `varying vec2 v; varying float rim;
void main(){
  v=uv;vec4 view=modelViewMatrix*vec4(position,1.);
  rim=1.-abs(dot(normalize(normalMatrix*normal),normalize(view.xyz)));
  gl_Position=projectionMatrix*view;
}`
const common = `varying vec2 v; varying float rim;uniform float life,clock;uniform vec3 tint;
float sq(float x){return x*x;}
float line(float x,float k){return 1./(1.+sq(x*k));}
void main(){
  vec2 p=2.*v-1.;float r=length(p),a=atan(p.y,p.x);
  vec3 col=tint;float alpha=0.;
`
const fragments = {
  guard: `
  vec2 grid=v*vec2(22.,12.);
  vec2 d=vec2(1.,1.732);
  vec2 q=mod(grid,d)-d*.5, z=mod(grid+d*.5,d)-d*.5;
  vec2 h=abs(dot(q,q)<dot(z,z)?q:z);
  float edge=max(h.x,dot(h,vec2(.5,.866)));
  float scan=line(fract(v.y-clock*.56)-.5,30.);
  alpha=(.027+pow(rim,2.25)*.92+.36*scan+smoothstep(.449,.5,edge)*(.18+.42*rim))*(.85+.15*sin(6.*clock));
  col=mix(tint,vec3(.91,1.,1.),pow(rim,4.));
  alpha+=.55*life;
 `,
  jet: `
  float x=abs(p.x),y=v.y;
  float flow=sin(32.*x+24.*y-clock*48.)*.023;
  float lane=line(x-.28-.44*y+flow,23.)+.63*line(x-.39-.58*y-flow,44.);
  alpha=lane*pow(1.-y,.67)+.66*line(x-.23,6.)*(1.-y);
  col=mix(vec3(1.,.93,.71),tint,smoothstep(.05,.56,y));
 `,
  spark: `
  float band=(a+3.142)*4.46;
  float rnd=fract(sin(floor(band)*76.53)*1475.7);
  float tip=(.29+.66*rnd)*(.56+.44*life);
  float streak=line(fract(band)-.5,13.+22.*r)*smoothstep(tip*.14,tip*.76,r)*(1.-smoothstep(tip*.72,tip,r));
  float halo=line(r-(.16+.66*life),54.)*.52;
  alpha=(1.-life)*(1.9*streak+halo+line(r,6.)*2.1+line(p.y,52.)*max(0.,1.-r)*.63);
  col=mix(vec3(1.),tint,smoothstep(.08,.39,r));
 `,
  slash: `
  float end=smoothstep(0.,.29,v.x)*(1.-smoothstep(.7,1.,v.x));
  alpha=end*(line(v.y-.84,16.)+.45*line(v.y-.52,22.)+.35*v.y)*sin(life*3.14159);
 `,
  restore: `
  vec2 xy=vec2(p.x*3.2,p.y*2.7-life*2.1);
  vec2 cell=abs(fract(xy)-.5);
  float plus=step(min(cell.x,cell.y),.067)*step(max(cell.x,cell.y),.239);
  alpha=plus*(1.-smoothstep(.18,.98,r))*sin(life*3.14159)*1.7;
 `,
  field: `
  float rad=length(p);
  float stripes=line(abs(p.y)-.62,28.)*(.36+.64*step(.48,fract((p.x+abs(p.y)*.34)*5.)));
  float warn=.72+.28*sin(clock*12.);
  alpha=(.28+stripes+line(rad-.82,26.)+.37*line(fract(rad-clock*.72)-.25,15.))*warn*(1.-smoothstep(.86,1.,rad));
 `,
  wash: `
  alpha=(line(r,.86)*.73+line(r-.42,7.)*.5)*max(0.,1.-r);
 `,
}
type Kind = keyof typeof fragments

function effect(kind: Kind) {
  const material = new T.ShaderMaterial({
    uniforms: { life: { value: 0 }, clock: { value: 0 }, tint: { value: new T.Color() } },
    vertexShader: vertex,
    fragmentShader:
      common +
      fragments[kind] +
      `
    gl_FragColor=vec4(col,clamp(alpha,0.,1.));
    #include <colorspace_fragment>
  }`,
    toneMapped: false,
    transparent: true,
    depthWrite: false,
    side: kind === 'guard' ? T.FrontSide : T.DoubleSide,
    blending: T.AdditiveBlending,
  })
  material.forceSinglePass = true
  return new T.Mesh(kind === 'guard' ? dome : kind === 'slash' ? arc : quad, material)
}

function obstacle(power: number) {
  const g = new T.Group()
  const neon = new T.MeshBasicMaterial({ color: powers[power].color, toneMapped: false })
  const metal = new T.MeshStandardMaterial({ color: 0x151b2b, metalness: 0.63, roughness: 0.27 })
  if (power === 7) {
    g.add(new T.Mesh(new T.IcosahedronGeometry(0.41, 1), metal))
    const orbit = new T.TorusGeometry(0.49, 0.039, 5, 24)
    for (const sign of [-1, 1]) {
      const m = new T.Mesh(orbit, neon)
      m.rotation.x = sign * 0.96
      g.add(m)
    }
  } else {
    const ice = power === 8
    const base = new T.Mesh(new T.BoxGeometry(3.1, 0.105, 0.46), metal)
    g.add(base)
    const teeth = new T.InstancedMesh(new T.ConeGeometry(0.17, ice ? 0.69 : 0.46, 4), neon, 9)
    for (let i = 0; i < 9; i++) {
      const m = new T.Matrix4().makeRotationZ(ice ? Math.sin(i) * 0.32 : 0)
      teeth.setMatrixAt(i, m.setPosition(i * 0.35 - 1.4, ice ? 0.34 : 0.26, 0))
    }
    g.add(teeth)
  }
  return g
}
export function createEffects(show: Show, lease: (name: string) => string) {
  const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches
  return (f: Frame, seat: number, cam: T.PerspectiveCamera, time: number) => {
    const me = f.riders[seat]
    function fx(kind: Kind, color: number, s: number, x: number, h: number, life = 0) {
      const m = show(lease('fx-' + kind), () => effect(kind))
      m.position.copy(pos(s, x, h))
      m.material.uniforms.tint.value.set(color)
      m.material.uniforms.clock.value = time
      m.material.uniforms.life.value = life
      m.rotation.set(pitch(s), yaw(s), 0, 'YXZ')
      return m
    }
    for (const h of f.hazards) {
      if (Math.abs(h.s - me.s) > 100) continue
      const prop = show(lease('haz' + h.power), () => obstacle(h.power))
      prop.position.copy(pos(h.s, h.x, h.power === 7 ? 0.67 + 0.09 * Math.sin(6 * time) : 0.08))
      prop.rotation.set(pitch(h.s), yaw(h.s) + (h.power === 7 ? time * 3 : 0), 0, 'YXZ')
      const field = fx('field', powers[h.power].color, h.s, h.x, 0.04)
      field.rotateX(-Math.PI / 2)
      field.scale.set(2.25, 1.64, 1)
    }
    for (const r of f.riders) {
      if (r.mode !== 'ride' || Math.abs(r.s - me.s) > 38) continue
      if (r.shield) {
        const blocked = f.events.some((e) => e.actor === r.id && e.kind === Cue.Block && f.tick - e.tick < 4)
        const screen = fx('guard', 0x25caff, r.s, r.x, r.air + 0.88, blocked ? 1 : 0)
        screen.scale.set(1.12, 1.1, 1.49)
      }
      if (r.boost) {
        const length = 1.1 + Math.min(1, r.v / 60) * 1.44
        const trail = fx('jet', 0xff4f10, r.s - length - 0.51, r.x, r.air + 0.37)
        trail.rotateX(Math.PI / 2)
        trail.scale.set(0.97, length, 1)
      }
      if (r.action && r.phase < 0.76) {
        const kick = r.action === 'kick',
          gear = r.action === 'item'
        const phase = r.phase / 0.76
        const swipe = fx(
          'slash',
          gear ? gearColors[Math.floor(r.kit / 3)] : kick ? 0xff7129 : 0xffd361,
          r.s,
          r.x + r.side * 0.18,
          r.air + (kick ? 0.64 : 1.26),
          phase,
        )
        swipe.rotateZ((r.side < 0 ? Math.PI : 0) + r.side * (0.92 - phase * 2.5))
        swipe.rotateX(-0.67)
        swipe.scale.setScalar((gear ? 1.55 : kick ? 1.23 : 0.97) * (0.7 + 0.3 * Math.sin(phase * Math.PI)))
      }
    }
    let shake = 0
    for (const e of f.events) {
      const hit =
        (e.kind >= Cue.PunchHit && e.kind <= Cue.ItemHit) ||
        (e.kind >= Cue.SpikesHit && e.kind <= Cue.FrostHit) ||
        e.kind === Cue.PulseHit
      const r = f.riders[hit ? e.target : e.actor]
      if (!r || Math.abs(r.rs - me.rs) > 32) continue
      const life = (f.tick - e.tick) / 12
      if (life < 0 || life >= 1) continue
      let color = 0xff7f2e
      if (e.kind === Cue.ItemHit) color = gearColors[Math.floor(f.riders[e.actor].kit / 3)]
      else if (e.kind === Cue.Block || e.kind === Cue.FrostHit || e.kind === Cue.Shield) color = 0x35daff
      else if (e.kind === Cue.PulseHit || e.kind === Cue.Pulse) color = 0xd77bff
      else if (e.kind === Cue.Restore) color = 0x57ffac
      else if (e.kind === Cue.Pickup) color = powers[r.power]?.color || 0xffb64a
      else if (e.kind === Cue.PoliceHit) color = 0xff2346
      else if (!hit && e.kind !== Cue.Down && e.kind !== Cue.Boost && e.kind !== Cue.Bump) continue
      const size = e.kind === Cue.NovaHit ? 3.6 : e.kind === Cue.Down ? 2.2 : hit ? 1.48 : 1.14
      const dx = hit && e.kind <= Cue.ItemHit ? -f.riders[e.actor].side * 0.45 : 0
      if (e.kind === Cue.Restore) {
        const plus = fx('restore', color, r.rs, r.rx, r.air + 1.0 + life * 0.8, life)
        plus.quaternion.copy(cam.quaternion)
        plus.scale.setScalar(2.1)
        continue
      }
      const burst = fx('spark', color, r.rs, r.rx + dx, r.air + (e.kind === Cue.KickHit ? 0.78 : 1.18), life)
      burst.quaternion.copy(cam.quaternion)
      burst.rotateZ(e.tick * 1.4)
      burst.scale.setScalar(size * (0.88 + 0.46 * life))
      if (e.kind === Cue.NovaHit || e.kind === Cue.FrostHit) {
        const wave = fx('field', color, r.s, r.x, 0.12, life)
        wave.rotateX(-Math.PI / 2)
        wave.scale.setScalar(0.45 + 3.7 * life)
      }
      if ((hit || e.kind === Cue.Down || e.kind === Cue.PoliceHit) && (e.actor === seat || e.target === seat))
        shake = Math.max(shake, (1 - life) ** 2)
    }
    if (!reduced && shake) {
      cam.rotateZ(Math.sin(time * 98) * 0.024 * shake)
      cam.translateY(0.112 * shake * Math.sin(time * 83))
    }
    const patrol = f.traffic.find((t) => t.kind === 'police')
    if (patrol && Math.abs(patrol.s - me.s) < 45 && f.riders.some((r) => r.police)) {
      const side = Math.sin(time * 12) > 0 ? 1 : -1
      const color = side > 0 ? 0xff183a : 0x235cff
      const spill = fx('wash', color, patrol.s, patrol.x + side * 1.2, 0.08)
      spill.rotateX(-Math.PI / 2)
      spill.scale.set(3.5, 5.8, 1)
      const lamp = fx('wash', color, patrol.s, patrol.x + side * 0.47, 1.67)
      lamp.quaternion.copy(cam.quaternion)
      lamp.scale.set(1.4, 0.56, 1)
    }
  }
}
