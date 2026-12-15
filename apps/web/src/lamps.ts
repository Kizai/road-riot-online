import * as T from 'three'
import { stageAt, STAGE_LENGTH } from './course'
import { bend, height, yaw } from './road-frame'
import { tunnelDepth } from './tunnel'

// Rain, heavy cloud, twilight, snow and night. Match the sky's stage transition.
const levels = [0.72, 0.63, 0, 0.1, 0.2, 0.78, 0.9, 1]
export function lowLight(s: number) {
  const gate = Math.round(s / STAGE_LENGTH) * STAGE_LENGTH
  return Math.max(
    T.MathUtils.lerp(
      levels[stageAt(gate - 1)],
      levels[stageAt(gate + 1)],
      T.MathUtils.smoothstep(s, gate - 240, gate + 240),
    ),
    T.MathUtils.smoothstep(tunnelDepth(s), -14, 5),
  )
}

// All lamps use one dynamic buffer and one additive pass. Road ribbons follow
// the grade, while lens halos face the viewer and respect the depth buffer.
export function roadLamps(scene: T.Scene) {
  const capacity = 4096
  const vertices = new T.InterleavedBuffer(new Float32Array(capacity * 8), 8).setUsage(T.DynamicDrawUsage)
  const g = new T.BufferGeometry()
  g.setAttribute('position', new T.InterleavedBufferAttribute(vertices, 3, 0))
  g.setAttribute('uv', new T.InterleavedBufferAttribute(vertices, 2, 3))
  g.setAttribute('profile', new T.InterleavedBufferAttribute(vertices, 3, 5))
  const indices = new T.BufferAttribute(new Uint16Array(capacity * 3), 1).setUsage(T.DynamicDrawUsage)
  g.setIndex(indices)
  const material = new T.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    side: T.DoubleSide,
    blending: T.AdditiveBlending,
    toneMapped: false,
    vertexShader: `
    attribute vec3 profile;
    varying vec2 v;
    varying vec2 lamp;
    void main(){
      v=uv; lamp=profile.xy;
      vec4 p=modelViewMatrix*vec4(position,1.);
      p.xy+=v*profile.z;
      gl_Position=projectionMatrix*p;
    }
  `,
    fragmentShader: `
    varying vec2 v;
    varying vec2 lamp;
    void main(){
      bool red=lamp.y<0.;
      vec3 color=red?vec3(1.,.049,.017):vec3(.86,.93,1.);
      float power;
      if(abs(lamp.y)>.5){
        float d=length(v);
        float hot=exp(-d*d*66.);
        float streak=exp(-abs(v.y)*32.-abs(v.x)*4.);
        power=(.76*exp(-d*4.)+hot+.57*streak)*(1.-smoothstep(.7,1.,d));
        color=mix(color,red?vec3(1.,.32,.072):vec3(1.,1.,.92),hot);
      }else{
        float x=abs(v.x);
        float reach=smoothstep(0.,.12,v.y)*(1.-smoothstep(.23,1.,v.y));
        float sides=exp(-12.*pow(abs(x-.28),2.));
        power=reach*(.4+.6*sides)*(1.-smoothstep(.38,.98,x));
        color*=red?vec3(1.,.28,.24):vec3(.75,.87,1.);
      }
      gl_FragColor=vec4(color,clamp(lamp.x*power,0.,1.));
    }
  `,
  })
  material.forceSinglePass = true
  const mesh = new T.Mesh(g, material)
  mesh.frustumCulled = false
  mesh.renderOrder = 1
  scene.add(mesh)
  let count = 0,
    offset = 0
  const point = new T.Vector3()
  function vertex(
    x: number,
    y: number,
    z: number,
    u: number,
    v: number,
    gain: number,
    mode: number,
    r: number,
  ) {
    const a = vertices.array,
      i = count++ * 8
    a[i] = x
    a[i + 1] = y
    a[i + 2] = z
    a[i + 3] = u
    a[i + 4] = v
    a[i + 5] = gain
    a[i + 6] = mode
    a[i + 7] = r
  }
  function connect() {
    const i = count - 4
    indices.setXYZ(offset, i, i + 1, i + 2)
    indices.setXYZ(offset + 3, i + 2, i + 1, i + 3)
    offset += 6
  }
  function glow(
    object: T.Object3D,
    x: number,
    y: number,
    z: number,
    radius: number,
    gain: number,
    red = false,
  ) {
    if (gain < 0.01 || count + 4 > capacity) return
    const p = point.set(x, y, z).applyQuaternion(object.quaternion).add(object.position)
    for (let j = 0; j < 4; j++)
      vertex(p.x, p.y, p.z, j % 2 ? 1 : -1, j < 2 ? -1 : 1, gain, red ? -1 : 1, radius)
    connect()
  }
  function beam(s: number, x: number, run: number, width: number, gain: number, red = false, steer = 0) {
    if (gain < 0.005) return
    const segments = Math.ceil(Math.abs(run) / 2.8)
    if (count + 2 * (segments + 1) > capacity) return
    for (let j = 0; j <= segments; j++) {
      const u = j / segments,
        d = s + run * u,
        axis = yaw(d)
      const w = width * (0.26 + 0.74 * u),
        y = height(d) + 0.045
      const left = x + steer * u - w,
        right = left + 2 * w
      const cx = bend(d),
        cos = Math.cos(axis),
        sin = Math.sin(axis)
      vertex(cx + left * cos, y, -d - left * sin, -1, u, gain, red ? -0.25 : 0.25, 0)
      vertex(cx + right * cos, y, -d - right * sin, 1, u, gain, red ? -0.25 : 0.25, 0)
      if (j) connect()
    }
  }
  return {
    begin() {
      count = offset = 0
    },
    glow,
    beam,
    finish() {
      mesh.visible = offset > 0
      if (!mesh.visible) return
      g.setDrawRange(0, offset)
      vertices.clearUpdateRanges()
      vertices.addUpdateRange(0, count * 8)
      indices.clearUpdateRanges()
      indices.addUpdateRange(0, offset)
      vertices.needsUpdate = indices.needsUpdate = true
    },
  }
}
