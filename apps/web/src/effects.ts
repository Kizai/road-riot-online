import * as T from 'three'
import { flightTicks, Cue, type Frame } from './state'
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
  lock: `
    float sector=abs(fract(a*.63662+.5)-.5);
    float marks=(1.-smoothstep(.19,.2,sector))*line(r-.69,40.);
    float charge=line(r-.81,47.)*step(life,fract(a/6.283+.75));
    alpha=marks+.86*charge+.7*line(r-.7,11.)*step(.28,sector);
    col=mix(tint,vec3(1.),marks*.56);
  `,
  flare: `
    float tail=1.-v.y;
    float sweep=sin(v.y*23.+clock*25.)*.21;
    float flame=line(p.x+sweep*tail,9.)+line(abs(p.x)-tail*.42,16.);
    alpha=flame*smoothstep(0.,.87,v.y)+.27*line(p.x,2.)*v.y;
    col=mix(tint,vec3(1.),v.y*v.y);
  `,
  tether: `
    float band=sin(v.x*3.14159);
    float signal=sin(v.x*21.-clock*16.)*.17+sin(v.x*65.+clock*22.)*.083;
    float y=p.y-signal*band;
    float pulse=line(fract(v.x-clock*1.8)-.5,11.);
    float nodes=line(abs(p.y)-.37,18.)*step(.53,fract(v.x*12.-clock*3.));
    alpha=(line(y,29.)*1.5+.58*line(y,4.)+.36*nodes+pulse*line(y,5.)*1.7)*smoothstep(0.,.12,band);
    col=mix(tint,vec3(1.),line(y,37.));
  `,
  teeth: `
    float c=floor(12.*v.x);
    float streak=fract(v.y*.92-clock*3.+c*.571);
    float scatter=abs(fract(v.x*12.+.15*v.y)-.52);
    alpha=line(scatter,17.)*pow(streak,3.)*(1.-life)*smoothstep(.0,.19,v.y);
    col=mix(tint,vec3(1.,.96,.8),pow(streak,5.));
  `,
  prism: `
    float facet=cos(floor(a*1.91+.5)*.5236-a)*r;
    float rays=line(sin(a*6.+.5),13.);
    alpha=(1.-life)*(.91*line(facet-.35-.56*life,34.)+rays+line(facet-.29-.4*life,50.)*.48)*(1.-smoothstep(.71,1.,r));
    col=mix(tint,vec3(.92,1.,1.),rays);
  `,
  reactor: `
    float edge=.16+.77*sqrt(life);
    float flare=line(p.y,44.)*max(0.,1.-r);
    alpha=(1.-life)*(line(r-edge,34.)*1.7+1.32*line(r-edge*.8,9.)+2.*flare+line(r,4.)*2.);
    col=mix(tint,vec3(1.,.89,.72),line(r-edge,22.)+flare*.4);
  `,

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
    ${['reactor', 'spark', 'lock'].includes(kind) ? 'alpha*=1.-smoothstep(.83,1.,r);' : ''}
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

export function* effectTemplates() {
  for (const kind of Object.keys(fragments) as Kind[]) yield ['fx-' + kind + '-0', effect(kind)] as const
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
// A glowing, faceted arcade comet, aligned with the road's local -Z.
function comet() {
  const group = new T.Group()
  const core = new T.Mesh(
    new T.OctahedronGeometry(0.24),
    new T.MeshBasicMaterial({ color: 0xfff3cb, toneMapped: false }),
  )
  core.scale.z = 2.8
  group.add(core)
  const fins = new T.MeshBasicMaterial({ color: 0xff226c, toneMapped: false })
  const blade = new T.OctahedronGeometry(0.16).scale(0.58, 0.43, 3.35)
  for (const sign of [-1, 1]) {
    const wing = new T.Mesh(blade, fins)
    wing.position.set(sign * 0.245, 0, 0.26)
    wing.rotation.y = sign * 0.39
    group.add(wing)
  }
  return group
}
export function createEffects(show: Show, lease: (name: string) => string) {
  const axis = new T.Vector3(1, 0, 0)
  let tick = -1,
    tickTime = 0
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
        const role = gear ? Math.floor(r.kit / 3) : 0
        swipe.rotateX(role === 1 ? -1.19 : role === 3 ? -0.14 : role === 4 ? 1.03 : -0.67)
        if (role === 2 || role === 4) {
          const arc = fx(
            'tether',
            gearColors[role],
            r.s,
            r.x + r.side * (role === 2 ? 0.97 : 1.46),
            1.13 + 0.2 * Math.sin(phase * Math.PI),
            phase,
          )
          arc.scale.set((role === 2 ? 0.81 : 1.44) * Math.sin(phase * Math.PI), 0.26, 1)
          arc.rotateZ(r.side * (0.4 - phase * 0.77))
        }
        swipe.scale.setScalar((gear ? 1.55 : kick ? 1.23 : 0.97) * (0.7 + 0.3 * Math.sin(phase * Math.PI)))
      }
    }
    function tether(from: number, to: number, color: number, h: number) {
      const a = f.riders[from],
        b = f.riders[to]
      const start = pos(a.s, a.x, a.air + h),
        end = pos(b.s, b.x, b.air + h)
      const m = fx('tether', color, a.s, a.x, h)
      m.position.lerpVectors(start, end, 0.5)
      const span = end.sub(start)
      m.scale.set(span.length() * 0.5, 0.27, 1)
      m.quaternion.setFromUnitVectors(axis, span.normalize())
    }
    if (tick !== f.tick) {
      tick = f.tick
      tickTime = time
    }
    const subTick = Math.min(1, Math.max(0, (time - tickTime) * 30))
    let shake = 0
    for (const e of f.events) {
      if (e.kind === Cue.Chase) {
        const from = f.riders[e.actor],
          to = f.riders[e.target]
        const t = T.MathUtils.clamp((f.tick - e.tick + subTick) / flightTicks, 0, 1)
        const tint = powers[9].color
        if ((e.actor === seat || e.target === seat) && Math.abs(to.s - me.s) < 150) {
          const circle = fx('lock', tint, to.s, to.x, 1.16 + to.air, t)
          circle.quaternion.copy(cam.quaternion)
          circle.scale.setScalar(1.53 + 0.021 * Math.abs(to.s - me.s))
        }
        const s = T.MathUtils.lerp(from.s, to.s, t)
        if (Math.abs(s - me.s) > 145) continue
        const arc = Math.sin(t * Math.PI)
        const x = T.MathUtils.lerp(from.x + 0.64, to.x, t) + arc * 0.47
        const height = 1.1 + arc * 2.1 + T.MathUtils.lerp(from.air, to.air, t)
        const orb = show(lease('comet'), comet)
        orb.position.copy(pos(s, x, height))
        orb.rotation.set(pitch(s) + 0.25 * Math.cos(t * Math.PI), yaw(s), time * 6, 'YXZ')
        const halo = fx('wash', tint, s, x, height)
        halo.quaternion.copy(cam.quaternion)
        halo.scale.setScalar(0.93)
        const trail = fx('flare', tint, s, x, height, t)
        trail.quaternion.copy(orb.quaternion)
        const length = Math.min(2.6, 0.6 + t * 10)
        trail.translateZ(length)
        trail.rotateX(-Math.PI / 2)
        trail.scale.set(0.56, length, 1)
        continue
      }
      if (e.kind === Cue.ChaseHit) {
        const to = f.riders[e.target],
          life = (f.tick - e.tick + subTick) / 12
        if (Math.abs(to.rs - me.rs) < 65) {
          const flash = fx('reactor', 0xff345c, to.rs, to.rx, 1.2, life)
          flash.quaternion.copy(cam.quaternion)
          flash.scale.setScalar(1.65 + life * 2.1)
          const blast = fx('spark', 0xffab35, to.rs, to.rx, 1.23, life)
          blast.quaternion.copy(cam.quaternion)
          blast.scale.setScalar(2.25 + life * 1.55)
          const ripple = fx('field', 0xff456d, to.rs, to.rx, 0.1, life)
          ripple.rotateX(-Math.PI / 2)
          ripple.scale.setScalar(0.6 + 4.5 * life)
        }
        continue
      }
      if (e.kind >= Cue.Duel && e.kind <= Cue.Counter) {
        const source = f.riders[e.actor]
        if (!source || Math.abs(source.s - me.s) > 22) continue
        const active = e.actor === seat || e.target === seat
        if (!active && Math.abs(source.s - me.s) > 9) continue
        const tint = e.kind === Cue.Counter ? 0xff559b : e.kind === Cue.Double ? 0xffbc28 : 0x37e4ff
        if (e.kind !== Cue.Finisher) {
          tether(e.actor, e.target, tint, 0.82)
          if (active) {
            const target = f.riders[e.target]
            const lock = fx('field', tint, target.s, target.x, 0.055)
            lock.rotateX(-Math.PI / 2)
            lock.scale.set(0.83, 1.41, 1)
          }
        } else {
          const target = f.riders[e.target],
            t = (f.tick - e.tick) / 12
          const pulse = fx('reactor', 0xff416c, target.rs, target.rx, 0.85, t)
          pulse.quaternion.copy(cam.quaternion)
          pulse.scale.setScalar(0.6 + t * 2.8)
        }
        continue
      }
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
      if (e.kind === Cue.ItemHit) {
        const role = Math.floor(f.riders[e.actor].kit / 3)
        if (role === 2 || role === 4) tether(e.actor, e.target, color, 1.21)
        if (role === 3 || role === 1) {
          const shock = fx(role === 3 ? 'prism' : 'reactor', color, r.rs, r.rx, 1.13, life)
          shock.quaternion.copy(cam.quaternion)
          shock.scale.setScalar(0.5 + life * 1.44)
        }
      }
      if (e.kind === Cue.SpikesHit) {
        const trails = fx('teeth', 0xff394f, r.rs - 1.4, r.rx, 0.14, life)
        trails.rotateX(Math.PI / 2)
        trails.scale.set(0.57, 1.9, 1)
      } else if (e.kind === Cue.NovaHit || e.kind === Cue.FrostHit) {
        const nova = e.kind === Cue.NovaHit
        const bloom = fx(
          nova ? 'reactor' : 'prism',
          nova ? 0xff5b1b : 0x34ddff,
          r.rs,
          r.rx,
          nova ? 0.45 : 0.65,
          life,
        )
        bloom.quaternion.copy(cam.quaternion)
        bloom.scale.setScalar(nova ? 2.84 : 1.77)
      }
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
