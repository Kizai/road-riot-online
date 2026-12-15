import * as T from 'three'
import { bay, detailMaterial } from './scenery-detail'
import { COURSE_LENGTH, STAGE_LENGTH, LOCATIONS, routeCode, stageAt } from './course'
import { tunnel, tunnelDepth, seaTime } from './tunnel'
import { landscape } from './landmarks'
import { roadPatches, seasonalRoad, seasons } from './seasons'

import { bend, height, pitch, yaw, pos } from './road-frame'
export { bend, height, pitch, yaw, pos } from './road-frame'
let seed = 951
function random() {
  seed = (Math.imul(1664525, seed) + 1013904223) >>> 0
  return seed / 4294967296
}
const SECTION_LENGTH = 256
const sunDir = new T.Vector3(-0.24, 0.153, -1).normalize()
function skyMaterial() {
  return new T.ShaderMaterial({
    side: T.BackSide,
    depthWrite: false,
    uniforms: { sun: { value: sunDir } },
    vertexShader: `
      varying vec3 ray;
      void main(){
        ray=position;
        gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);
      }`,
    fragmentShader: `
      varying vec3 ray;
      uniform vec3 sun;
      float hash(vec2 p){
        vec3 p3=fract(vec3(p.xyx)*.1031);
        p3+=dot(p3,p3.yzx+33.33);
        return fract((p3.x+p3.y)*p3.z);
      }
      float noise(vec2 p){
        vec2 f=fract(p), i=floor(p);
        f=f*f*(3.-2.*f);
        return mix(mix(hash(i),hash(i+vec2(1,0)),f.x),
          mix(hash(i+vec2(0,1)),hash(i+vec2(1,1)),f.x),f.y);
      }
      float cloud(vec2 p){
        float f=0.,a=.52;
        for(int i=0;i<6;i++){
          f+=a*noise(p);
          a*=.51;
          p=mat2(1.83,1.1,-1.1,1.83)*p+43.5;
        }
        return f;
      }
      void main(){
        vec3 r=normalize(ray);
        float h=max(r.y,.0),f=max(dot(r,sun),0.);
        vec3 sky=mix(vec3(.94,.64,.45),vec3(.075,.156,.24),1.-exp(-h*3.7));
        float glow=pow(f,12.);
        sky+=glow*vec3(1.1,.48,.17);
        vec2 uv=r.xz/(h+.047)*1.06+vec2(.04,.4);
        float a=cloud(uv*vec2(.84,1.2));
        vec3 base=mix(vec3(.47,.38,.34),vec3(.055,.08,.125),smoothstep(.26,.87,a));
        base+=vec3(1.,.54,.27)*glow*(1.-smoothstep(.42,.67,a))*.79;
        sky=mix(sky,base,smoothstep(.34,.66,a)*smoothstep(.056,.235,h));
        sky+=vec3(1.,.51,.18)*pow(f,180.)*1.9;
        sky+=vec3(1.,.86,.64)*(1.-smoothstep(.013,.016,length(r-sun)))*16.;
        sky=mix(vec3(.63,.55,.49),sky,smoothstep(-.045,.075,r.y));
        gl_FragColor=vec4(sky,1.);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  })
}

// A single repeating road surface. Lane paint, repaired seams, aggregate and
// uneven wheel wear are baked once. The roughness channel is independent.
function asphalt(climate: ReturnType<typeof seasons>) {
  const size = 1024,
    c = document.createElement('canvas')
  c.width = c.height = size
  const ctx = c.getContext('2d')!
  const pixels = ctx.createImageData(size, size),
    rough = new Uint8Array(size * size)
  const fields = [8, 32, 128].map((n) => ({ n, values: Float32Array.from({ length: n * n }, random) }))
  const sample = (field: (typeof fields)[number], x: number, y: number) => {
    const { n, values } = field
    x *= n / size
    y *= n / size
    const a = Math.floor(x),
      b = Math.floor(y),
      u = x - a,
      v = y - b
    const m = (b % n) * n,
      k = ((b + 1) % n) * n,
      right = (a + 1) % n
    return (
      (values[m + a] * (1 - u) + values[m + right] * u) * (1 - v) +
      (values[k + a] * (1 - u) + values[k + right] * u) * v
    )
  }
  for (let y = 0; y < size; y++)
    for (let x = 0; x < size; x++) {
      const i = y * size + x
      const broad = sample(fields[0], x, y),
        fine = sample(fields[1], x, y),
        dust = sample(fields[2], x, y)
      const u = (x / size) * 20 - 10,
        wear = Math.abs((Math.abs(u) % 2) - 1),
        track = Math.exp(-wear * wear * 5)
      const grit = random() - 0.5
      let t = 31 + 15 * broad + fine * 11 + dust * 10 + grit * 32 - track * 6
      const yellow = Math.abs(Math.abs(u) - 0.155) < 0.068
      const white = Math.abs(Math.abs(u) - 8) < 0.082 || (Math.abs(Math.abs(u) - 4) < 0.08 && y % 512 < 182)
      const fresh = (white || yellow) && grit + dust * 0.4 + broad * 0.35 > -0.05
      if (fresh) t += 136 + grit * 65
      const offset = i * 4
      pixels.data[offset] = t + 2
      pixels.data[offset + 1] = t + (fresh && yellow ? -43 : 3)
      pixels.data[offset + 2] = fresh && yellow ? t * 0.25 : t + 6
      pixels.data[offset + 3] = 255
      rough[i] = T.MathUtils.clamp(
        79 + grit * 64 + fine * 58 + broad * 80 - track * 24 - (broad + fine > 1.23 ? 60 : 0),
        50,
        220,
      )
    }
  ctx.putImageData(pixels, 0, 0)
  ctx.strokeStyle = 'rgba(16,17,19,.44)'
  for (let i = 0; i < 9; i++) {
    ctx.lineWidth = 1 + random() * 2
    let x = random() * size,
      y = random() * size
    ctx.beginPath()
    ctx.moveTo(x, y)
    for (let j = 0; j < 25; j++) {
      x += random() * 19 - 9
      y += random() * 18
      ctx.lineTo(x, y)
    }
    ctx.stroke()
  }
  const map = new T.CanvasTexture(c)
  map.colorSpace = T.SRGBColorSpace
  const rm = new T.DataTexture(rough, size, size, T.RedFormat)
  rm.flipY = true
  rm.generateMipmaps = true
  rm.minFilter = T.LinearMipmapLinearFilter
  rm.magFilter = T.LinearFilter
  for (const tex of [map, rm]) {
    tex.wrapT = tex.wrapS = T.RepeatWrapping
    tex.anisotropy = 4
    tex.needsUpdate = true
  }
  const material = new T.MeshStandardMaterial({
    map,
    roughness: 1,
    metalness: 0.05,
    bumpMap: rm,
    bumpScale: 0.014,
    roughnessMap: rm,
  })
  seasonalRoad(material, climate)
  return material
}

function ribbon(from: number, to: number, left: number, right: number, h: number, material: T.Material) {
  const p: number[] = [],
    uv = [],
    idx = []
  for (let s = from, i = 0; s <= to; s += 2, i += 2) {
    for (const x of [left, right]) p.push(...pos(s, x, h).toArray())
    uv.push(0, s / 20, 1, s / 20)
    if (s < to) idx.push(i, i + 1, i + 2, i + 1, i + 3, i + 2)
  }
  if (material === concrete) {
    // Close the outside and both ends of the quay down to the seabed. Keep
    // the duplicated corners separate from the flat upper surface normals.
    const skirt = (a: number, b: number) => {
      const i = p.length / 3
      const end = (n: number) => p.push(p[n * 3], p[n * 3 + 1], p[n * 3 + 2], p[n * 3], -16, p[n * 3 + 2])
      end(a)
      end(b)
      uv.push(0, 0, 0, 1, 1, 0, 1, 1)
      idx.push(i, i + 2, i + 1, i + 1, i + 2, i + 3)
    }
    const last = to - from
    for (let i = 0; i < last; i += 2) {
      skirt(i, i + 2)
      skirt(i + 3, i + 1)
    }
    skirt(1, 0)
    skirt(last, last + 1)
  }
  const g = new T.BufferGeometry()
  g.setAttribute('position', new T.Float32BufferAttribute(p, 3))
  g.setAttribute('uv', new T.Float32BufferAttribute(uv, 2))
  g.setIndex(idx)
  g.computeVertexNormals()
  if (material !== concrete) roadPatches(g, from, to, left, right)
  const mesh = new T.Mesh(g, material)
  mesh.receiveShadow = true
  return mesh
}
const unit = new T.BoxGeometry()
const drum = new T.CylinderGeometry(0.5, 0.5, 1, 8)
const galvanized = new T.MeshStandardMaterial({ roughness: 0.49, metalness: 0.42 })
const concrete = new T.MeshStandardMaterial({ color: 0x625f57, roughness: 0.88 })

const iron = detailMaterial()
const light = new T.MeshBasicMaterial({ color: new T.Color(3.8, 2.25, 1.12) })
const up = new T.Vector3(0, 1, 0)

export class Fixtures {
  constructor(private shape: T.BufferGeometry = unit) {}
  // Local coordinates are useful for machinery sharing a single level base.
  // Bake the frame into the instance matrices before upload.
  local(anchor: T.Vector3, heading: number, draw: () => void) {
    const first = this.matrices.length
    draw()
    const origin = new T.Matrix4().makeRotationY(heading).setPosition(anchor)
    for (let i = first; i < this.matrices.length; i++) this.matrices[i].premultiply(origin)
  }
  // Align a barrier segment to the actual endpoints on the outside of the bend.
  run(from: T.Vector3, to: T.Vector3, width: number, depth: number, color: number) {
    const span = from.clone().sub(to)
    this.box(
      (from.x + to.x) / 2,
      (from.y + to.y) / 2,
      (from.z + to.z) / 2,
      width,
      depth,
      span.length() + 0.008,
      color,
      Math.atan2(span.x, span.z),
      -Math.atan2(span.y, Math.hypot(span.x, span.z)),
    )
  }
  matrices: T.Matrix4[] = []
  colors: T.Color[] = []
  box(x: number, y: number, z: number, w: number, h: number, d: number, col: number, angle = 0, tilt = 0) {
    this.matrices.push(
      new T.Matrix4().compose(
        new T.Vector3(x, y, z),
        new T.Quaternion().setFromEuler(new T.Euler(tilt, angle, 0, 'YXZ')),
        new T.Vector3(w, h, d),
      ),
    )
    this.colors.push(new T.Color(col))
  }
  beam(a: T.Vector3, b: T.Vector3, w: number, col: number, d = w) {
    const axis = b.clone().sub(a)
    this.matrices.push(
      new T.Matrix4().compose(
        a.clone().lerp(b, 0.5),
        new T.Quaternion().setFromUnitVectors(up, axis.clone().normalize()),
        new T.Vector3(w, axis.length(), d),
      ),
    )
    this.colors.push(new T.Color(col))
  }
  addTo(group: T.Group, material: T.Material = iron) {
    if (!this.matrices.length) return
    const mesh = new T.InstancedMesh(this.shape, material, this.matrices.length)
    // Pack the structural silhouette first. Distant sections draw only this
    // prefix of the same instance buffer. In particular, lights keep their poles.
    let coarse = 0,
      fine = this.matrices.length
    const size = new T.Vector3()
    this.matrices.forEach((m, i) => {
      size.setFromMatrixScale(m)
      const longest = Math.max(size.x, size.y, size.z)
      const visible =
        material === light || longest > 6 || (longest > 1.42 && Math.min(size.x, size.y, size.z) > 0.118)
      const j = visible ? coarse++ : --fine
      mesh.setMatrixAt(j, m)
      mesh.setColorAt(j, this.colors[i])
    })
    // The shadow map spans only 34 metres. Skip sub-pixel trim in its
    // separate draw, restoring the full detail count for the color pass.
    let colorCount = 0
    mesh.onBeforeShadow = () => {
      colorCount = mesh.count
      mesh.count = coarse
    }
    mesh.onAfterShadow = () => {
      mesh.count = colorCount
    }
    mesh.userData.coarse = coarse
    mesh.castShadow = material === iron || material === galvanized
    mesh.receiveShadow = true
    mesh.computeBoundingSphere()
    group.add(mesh)
  }
}

// Ship-to-shore gantry. The lower carriage, suspended cab and service
// stairways share the gantry frame. None of the legs rest on container tops.
function crane(b: Fixtures, lit: Fixtures, s: number) {
  const red = 0xb24d2c,
    primer = 0x91311b,
    metal = 0x393b3f,
    rail = 0xc49047
  const at = (x: number, y: number, z: number) => new T.Vector3(x, y, z)
  const foot = pos(s, 48, -2.45),
    heading = yaw(s)
  const trolley = -12 + Math.sin(s * 0.12) * 4
  b.local(foot, heading, () => {
    for (const k of [-1, 1]) {
      for (const a of [-1, 1]) {
        const z = k * 5
        b.box(9 * a, -0.63, z, 3.65, 1.71, 8.2, 0x545057)
        b.box(9 * a, 0.55, z, 2.45, 1.14, 7.7, metal)
        b.box(9 * a, 1.31, z, 2.05, 0.59, 6.62, primer)
        b.beam(at(9 * a, 1.6, z), at(5 * a, 29, 4 * k), 1.34, red, 1.87)
        b.beam(at(8.4 * a, 6, z), at(0, 20, 4 * k), 0.54, primer)
        b.beam(at(8.4 * a, 7, z), at(8.4 * a, 7, -0.2 * k), 0.77, red)
      }
      b.box(0, 20, 4 * k, 13.6, 1, 0.89, primer)
      b.box(0, 27.8, 4 * k, 13.7, 0.79, 1.37, metal)
      b.box(4.75, 29, 4 * k, 61.5, 1.34, 1.22, red)
      b.box(4.75, 28.32, 4 * k, 61.5, 0.18, 1.32, primer)
      b.beam(at(3, 29, 4 * k), at(3, 46, 4 * k), 1.25, primer)
      for (const i of [-25, -13, 18, 34]) b.beam(at(3, 46, 4 * k), at(i, 29.4, 4 * k), 0.126, metal)
      b.box(4.75, 31.29, 4 * k, 61.5, 0.135, 0.11, rail)
      for (let i = -25; i < 36; i += 4) b.box(i, 30.52, 4 * k, 0.08, 1.56, 0.08, rail)
      for (const j of [-1.75, 1.75])
        b.beam(at(trolley + j, 28, 2 * k), at(trolley + j, 17, 1.76 * k), 0.07, metal)
      b.box(trolley, 16.74, k * 1.92, 6.38, 0.53, 0.54, rail)
      b.box(24, 32.3, 4.06 * k, 8.9, 0.99, 0.05, 0x3e4549)
      // Zig-zag stair runs, landings and protective handrails.
      for (let j = 0; j < 4; j++) {
        const y = 7 + j * 5.18,
          x = 9.73 - j * 0.72
        const start = at(x, y, k * 3.98),
          end = at(x - 0.73, y + 5.18, 0)
        b.beam(start, end, 0.88, 0x64676a, 0.19)
        b.beam(start.clone().add(at(0, 0.97, 0)), end.clone().add(at(0, 0.97, 0)), 0.065, rail)
        b.box(x, y, k * 4, 1.73, 0.23, 1.7, primer)
      }
    }
    b.box(3, 46, 0, 1.6, 1.3, 10, red)
    b.box(24, 32.1, 0, 10.3, 4.86, 8, 0xb9ae9c)
    b.box(24, 34.57, 0, 10.73, 0.19, 8.5, 0x665c54)
    b.box(26, 35.26, 0, 3, 1.43, 3, metal)
    b.box(trolley, 28.14, 0, 6.2, 1.16, 9.34, metal)
    b.box(trolley, 26.48, 3.2, 2.8, 2.6, 2.23, 0xe1d2bb)
    b.box(trolley, 26.58, 3.2, 2.9, 1.34, 2.32, 0x25323b)
    b.box(trolley, 16.86, 0, 6, 0.56, 4.09, metal)
    for (let i = -25; i < 36; i += 3.75) b.box(i, 29, 0, 0.35, 0.55, 8, primer)
  })
  lit.local(foot, heading, () => {
    for (const k of [-1, 1]) {
      lit.box(3, 46.9, 4 * k, 0.34, 0.53, 0.34, 0xff2305)
      lit.box(-25, 29.8, 4 * k, 0.26, 0.29, 0.26, 0xff5336)
      lit.box(trolley, 27.54, 4 * k, 1.27, 0.16, 0.44, 0xffc376)
    }
  })
}

// Cargo ship hull sections taper both above and below the loaded waterline.
const hullSkin = new T.MeshStandardMaterial({ vertexColors: true, roughness: 0.64, metalness: 0.19 })
function freighter(group: T.Group, b: Fixtures, lit: Fixtures, s: number, x: number, heading: number) {
  const origin = new T.Vector3(bend(s) + x, -14, -s)
  const verts: number[] = [],
    colors: number[] = [],
    triangles: number[] = []
  const sections = [
    [-62, 0],
    [-54, 7.8],
    [-37, 10.6],
    [36, 10.6],
    [51, 8.5],
    [57, 6.9],
  ]
  const skin = (y: number, h: number, low: number, high: number, color: number) => {
    const tint = new T.Color(color)
    for (const k of [-1, 1])
      for (let i = 0; i < sections.length; i++) {
        const [z, w] = sections[i],
          n = verts.length / 3
        verts.push(k * w * low, y, z, k * w * high, y + h, z)
        colors.push(tint.r * 0.55, tint.g * 0.55, tint.b * 0.55, tint.r, tint.g, tint.b)
        if (i > 0) {
          if (k > 0) triangles.push(n - 2, n - 1, n, n, n - 1, n + 1)
          else triangles.push(n - 2, n, n - 1, n, n + 1, n - 1)
        }
      }
  }
  skin(-1, 2.68, 0.83, 0.94, 0xa04228)
  skin(1.68, 5.7, 0.94, 1, 0x22323e)
  skin(7.38, 0.44, 1, 1, 0xdbd2be)
  for (let j = 1; j < sections.length; j++) {
    const [z, w] = sections[j],
      [z0, w0] = sections[j - 1]
    const n = verts.length / 3
    verts.push(-w0, 7.82, z0, -w, 7.82, z, w0, 7.82, z0, w, 7.82, z)
    for (let i = 0; i < 4; i++) colors.push(0.1, 0.086, 0.068)
    triangles.push(n, n + 1, n + 2, n + 2, n + 1, n + 3)
  }
  const g = new T.BufferGeometry()
  g.setAttribute('position', new T.Float32BufferAttribute(verts, 3))
  g.setAttribute('color', new T.Float32BufferAttribute(colors, 3))
  g.setIndex(triangles)
  g.computeVertexNormals()
  const hull = new T.Mesh(g, hullSkin)
  hull.position.copy(origin)
  hull.rotation.y = heading
  group.add(hull)
  b.local(origin, heading, () => {
    b.box(0, 3.78, 57, 13.8, 8, 0.22, 0x2c3741)
    b.box(0, 12, 39, 14, 9, 12, 0xb2b3aa)
    b.box(0, 17, 39, 21, 2.8, 9, 0xe3d6ba)
    b.box(0, 17.33, 39, 21.25, 1.03, 9.13, 0x283540)
    b.box(0, 18.5, 39, 21.66, 0.34, 9.44, 0x927971)
    b.box(0, 23, 40, 0.59, 10, 0.59, 0xe7e5dd)
    b.box(0, 25, 40, 6.78, 0.24, 0.34, 0x707481)
    b.box(0, 13, 49, 6, 11, 5, 0x8c311d)
    b.box(0, 19, 49, 6.06, 1.7, 5.04, 0x24292d)
    for (const y of [11, 14]) b.box(0, y, 39, 15.4, 0.41, 12.89, 0x443e3a)
    const palette = [0x3c5657, 0x9c4936, 0x385675, 0x776e64, 0xa46542]
    for (let j = 0; j < 6; j++)
      for (let i = 0; i < 5; i++) {
        const count = 1 + Math.floor(random() * 3)
        for (let h = 0; h < count; h++)
          b.box(
            (i - 2) * 2.65,
            9.09 + h * 2.53,
            -36 + j * 12.33,
            2.55,
            2.53,
            12,
            palette[Math.floor(random() * palette.length)],
          )
      }
  })
  lit.local(origin, heading, () => {
    lit.box(0, 28.11, 40, 0.49, 0.59, 0.45, 0xff3308)
    for (let i = -4; i <= 4; i++) lit.box(i * 2.32, 17.23, 34.3, 1.4, 0.53, 0.18, 0xffc881)
  })
}

// The middle of the route leaves the freight terminal and crosses a bay.
// Cables terminate on the same centreline samples as the deck and the rails.
function bridge(b: Fixtures, lit: Fixtures, s: number) {
  const steel = 0x764a3b,
    inset = 0x513f3a,
    flange = 0xc7764c
  const center = pos(s, 0),
    a = yaw(s)
  b.local(center, a, () => {
    for (const k of [-1, 1]) {
      const x = 11.28 * k
      b.box(x, 12.3, 0, 2.31, 72, 3.13, steel)
      b.box(x, -4.73, 0, 4.38, 5.12, 6.45, 0x54525a)
      b.box(x, 1.1, 0, 2.69, 6.8, 4.11, 0x685d56)
      b.box(x, 48.32, 0, 2.49, 0.78, 3.29, inset)
      for (const j of [-1, 1]) {
        b.box(x, 25.92, j * 1.58, 1.63, 43.83, 0.046, inset)
        for (const sign of [-1, 1]) b.box(x + sign * 0.93, 25.92, j * 1.64, 0.126, 43.88, 0.18, flange)
        for (let h = 6; h < 45; h += 4) b.box(x, h, j * 1.62, 1.89, 0.15, 0.18, steel)
        b.beam(new T.Vector3(10.64 * k, 8, j * 0.47), new T.Vector3(7.07 * k, 12.91, j * 0.47), 0.83, steel)
        b.beam(new T.Vector3(10.64 * k, 37, j * 0.47), new T.Vector3(8.18 * k, 40, j * 0.47), 0.62, steel)
      }
      for (const y of [12.1, 13.95, 39.24, 40.87]) b.box(5.74 * k, y, 0, 11.45, 0.17, 2.18, flange)
    }
    for (const y of [13, 40]) {
      b.box(0, y, 0, 20.91, 1.63, 1.66, steel)
      for (let j = -9; j <= 9; j += 1.5) b.box(j, y, 0, 0.09, 1.61, 1.91, inset)
    }
  })
  lit.local(center, a, () => {
    for (const k of [-1, 1]) {
      lit.box(11.28 * k, 49.02, 0, 0.48, 0.73, 0.48, 0xff2406)
      lit.box(9.21 * k, 11.96, 0, 1.08, 0.17, 0.78, 0xffac54)
    }
  })
  for (const k of [-1, 1])
    for (let j = -7; j <= 7; j++) {
      if (!j) continue
      const land = s + j * 16
      const high = pos(s, 11.28 * k, 28 + Math.abs(j) * 2.69)
      const low = pos(land, 10.69 * k, 0.57)
      b.beam(high, low, 0.132, 0xbababc)
      b.beam(low, low.clone().lerp(high, 0.053), 0.32, inset)
      b.beam(low.clone().lerp(high, 0.053), low.clone().lerp(high, 0.064), 0.35, flange)
      b.box(low.x, low.y - 0.59, low.z, 0.81, 1.47, 1.74, 0x747274, yaw(land))
    }
}

function roadside(b: Fixtures, poles: Fixtures, lit: Fixtures, s: number, k: number, stage: number) {
  const angle = yaw(s)
  const edge = (d: number, x: number, h: number) => pos(s + d, x * k, h)
  const strip = (x: number, h: number, w: number, thickness: number, c: number) =>
    b.run(edge(0, x, h), edge(4, x, h), w, thickness, c)
  if (stage >= 2 && stage <= 4) {
    const post = edge(0, 10.16, 0)
    const pine = stage === 3
    const color = stage === 2 ? 0x8e5841 : pine ? 0x674e36 : 0x83735b
    strip(10.26, 0.13, 0.53, 0.34, color)
    strip(10.165, 0.67, 0.18, 0.24, pine ? 0x835d39 : 0x989992)
    if (pine) strip(10.183, 0.945, 0.16, 0.143, color)
    b.box(post.x, post.y + 0.485, post.z, 0.251, 1.12, 0.281, color, angle)
    if (s % 12 === 0) {
      const lens = edge(0, 10.16, 1.07)
      lit.box(lens.x, lens.y, lens.z, 0.17, 0.127, 0.24, 0xffbd61, angle)
    }
    return
  }
  strip(10.22, 0.217, 0.48, 0.55, stage === 1 ? 0xd3d1bc : stage === 6 ? 0x53657a : 0xa3a19a)
  if (stage === 7) {
    lit.run(edge(0, 10.04, 0.834), edge(4, 10.04, 0.834), 0.063, 0.081, k < 0 ? 0x23cdff : 0xf82384)
  }
  strip(10.04, 0.066, 0.236, 0.164, 0x706b66)
  strip(10.147, 0.719, 0.122, 0.185, 0x788185)
  strip(10.126, 0.804, 0.144, 0.044, 0x949799)
  strip(10.185, 0.976, 0.087, 0.069, 0x868789)
  const post = edge(0, 10.18, 0)
  b.box(post.x, post.y + 0.728, post.z, 0.122, 0.535, 0.135, 0x454950, angle)
  b.box(post.x, post.y + 0.506, post.z, 0.237, 0.058, 0.265, 0x686a67, angle)
  if (s % 12 === 0) {
    const marker = edge(0, 10.056, 0.745)
    b.box(marker.x, marker.y, marker.z, 0.139, 0.209, 0.263, 0x373638, angle)
    const lens = edge(0, 9.978, 0.745)
    lit.box(lens.x, lens.y, lens.z, 0.031, 0.117, 0.214, k > 0 ? 0xce4a14 : 0xffbb66, angle)
  }
  if (s % 40 === 0 && (stage !== 1 || k < 0)) {
    const foot = edge(0, 10.33, 0),
      top = edge(0, 10.33, 8.23)
    const elbow = edge(0, 9.58, 9.15),
      end = edge(0, 7.84, 9.48)
    poles.beam(foot, top, 0.185, 0x545352)
    poles.beam(top, elbow, 0.141, 0x49494c)
    poles.beam(elbow, end, 0.117, 0x56565c)
    poles.beam(foot, edge(0, 10.33, 1.36), 0.284, 0x46464c)
    poles.beam(edge(0, 10.33, 1.21), edge(0, 10.33, 1.32), 0.291, 0xaf7c32)
    b.box(end.x, end.y, end.z, 1.24, 0.15, 0.434, 0x33383b, angle)
    b.box(end.x, end.y + 0.108, end.z, 0.88, 0.093, 0.316, 0x58574f, angle)
    lit.box(end.x, end.y - 0.096, end.z, 1.07, 0.061, 0.321, stage === 7 ? 0x49cdff : 0xffdcaa, angle)
  }
}

function freightYard(b: Fixtures, poles: Fixtures, lit: Fixtures, s: number) {
  const palette = [0x324d5b, 0x984630, 0x883928, 0x335153, 0x426779, 0x8c8879, 0xb06d3d]
  const slab = pos(s + 8, 20.8, -2.5 + 7 * Math.abs(pitch(s + 8)))
  const a = yaw(s + 8)
  b.local(slab, a, () => {
    // One level slab under each stack, independent of gradients in the quay.
    b.box(0, -0.64, 0, 12.55, 1.28, 13.15, 0x6b6761)
    for (let col = 0; col < 4; col++) {
      const stack = Math.floor(random() * 5)
      const x = (col - 1.5) * 3.03
      for (let i = 0; i < stack; i++) {
        const y = (i + 0.5) * 2.53
        b.box(x, y, 0, 2.55, 2.53, 12, palette[Math.floor(random() * palette.length)])
        if (col === 0) {
          b.box(x - 1.286, y + 1.18, 0, 0.048, 0.147, 12.03, 0x61554a)
          for (const side of [-1, 1]) b.box(x - 1.284, y, 5.95 * side, 0.063, 2.49, 0.137, 0x555453)
        }
      }
    }
  })
  // Recessed utility channel beside the cargo stacks.
  for (const [offset, h] of [
    [12.04, -1.45],
    [12.64, -1.62],
  ]) {
    poles.beam(pos(s, offset, h), pos(s + 16, offset, h), 0.45, 0x6c6760)
  }
  for (let i = 0; i < 16; i += 8) {
    const p = pos(s + i, 12.31, -2.245)
    b.box(p.x, p.y, p.z, 1.32, 1.04, 0.3, 0x655951, yaw(s + i))
  }
  if (s % 96 === 0) {
    // Port floodlight mast set back from the traffic lanes.
    const post = pos(s, 31, -2.65)
    poles.beam(post, pos(s, 31, 15.8), 0.46, 0x686861)
    b.local(post, a, () => {
      b.box(0, 18.32, 0, 1.92, 0.27, 4.45, 0x434043)
      for (const z of [-1.55, 0, 1.55]) b.box(0, 18.85, z, 1.09, 1.06, 1.32, 0x3f4143)
    })
    lit.local(post, a, () => {
      for (const z of [-1.55, 0, 1.55]) lit.box(-0.56, 18.85, z, 0.09, 0.79, 1.06, 0xffd59b)
    })
  }
}

function silos(b: Fixtures, poles: Fixtures, lit: Fixtures, s: number) {
  const origin = pos(s, 44, -2.14),
    a = yaw(s)
  const h = 12 + random() * 8
  b.local(origin, a, () => {
    b.box(0, -1.84, 0, 27, 3.72, 42, 0x625952)
    b.box(5, h / 2, 0, 12, h, 38, 0x617176)
    b.box(5, h, 0, 14, 0.5, 40, 0x3a4147)
    for (let j = 0; j < 5; j++) b.box(-1, h - 2.43 - j * 1.55, 0, 0.12, 0.77, 35, 0x2f424f)
    b.box(-6, h + 0.41, 0, 2, 0.78, 35, 0x6c4c39)
    for (const side of [-1, 1]) b.box(-6 + side, h + 1.45, 0, 0.11, 0.12, 35, 0xb09047)
    for (let i = -16; i <= 16; i += 4) b.box(-6, h + 1, i, 2.13, 1.02, 0.12, 0x705647)
  })
  poles.local(origin, a, () => {
    for (const z of [-14, -4.7, 4.7, 14]) {
      poles.box(-6, h / 2, z, 8.63, h, 8.63, 0x888584)
      for (const t of [0.04, 0.35, 0.68, 0.98]) poles.box(-6, h * t, z, 8.89, 0.24, 8.89, 0x4f5451)
      poles.box(-5.97, h * 0.5 + 1, z + 3.22, 0.37, h + 2, 0.37, 0xb07c36)
    }
    poles.box(6, h + 8, 7, 2.3, 19, 2.3, 0x69625f)
    for (const y of [17, 14, 11]) poles.box(6, h + y, 7, 2.34, 1.18, 2.34, 0x944933)
  })
  lit.local(origin, a, () => lit.box(6, h + 17.74, 7, 0.38, 0.65, 0.38, 0xfe2707))
}

// Shoreline architecture is anchored to the world rather than the view, so
// nearby roofs cross the mountain silhouettes as the chase camera moves.
function waterfront(b: Fixtures, lit: Fixtures, s: number, side: number) {
  const anchor = new T.Vector3(side * (225 + 32 * Math.sin(s / 300)), -14, -s)
  const heading = side * 0.07
  const stone = [0x71675f, 0x535f65, 0x62575c, 0x566570, 0x796f69]
  b.local(anchor, heading, () => {
    b.box(0, -1.89, 0, 118, 9, 277, 0x484743)
    for (let i = 0; i < 15; i++) {
      const x = (random() - 0.5) * 73,
        z = i * 16.1 - 115
      const h = (10 + random() ** 1.7 * 45) * (1 - (0.45 * Math.abs(z)) / 120)
      const w = 11 + random() * 11
      b.box(x, h * 0.5 + 2.6, z, w, h, 13.8, stone[i % stone.length])
      b.box(x, h + 3.56, z, w * 0.66, 2.14, 9.8, 0x414346)
      if (i % 3 === 0) b.box(x, h + 5.9, z, 0.42, 6.32, 0.44, 0x454441)
      if (h > 21) {
        const top = anchor.clone().add(new T.Vector3(x, h + 4.8, z).applyAxisAngle(up, heading))
        lit.box(top.x, top.y, top.z, 0.49, 0.63, 0.49, 0xf42c0e)
      }
    }
  })
}

function section(start: number, mat: T.Material) {
  // Keep the same buildings and stacks irrespective of section loading order.
  seed = (13509 + Math.imul(start / 256, 24533)) >>> 0
  const group = new T.Group(),
    b = new Fixtures(),
    poles = new Fixtures(drum),
    lit = new Fixtures()
  const end = start + SECTION_LENGTH,
    stage = stageAt(start)
  const local = start % STAGE_LENGTH
  const overBay = local >= 1024 && local < 1792
  group.name = LOCATIONS[stage] + ' / ' + start
  group.add(ribbon(start, end, -10.3, 10.3, 0, mat))
  if (tunnelDepth(start + 128) > 0) {
    tunnel(group, b, lit, start, end)
    b.addTo(group)
    lit.addTo(group, light)
    return group
  }
  if (stage === 0 && !overBay) group.add(ribbon(start, end, 10.26, 84, -2.6, concrete))
  for (let s = start; s < end; s += 4) {
    for (const k of [-1, 1]) roadside(b, poles, lit, s, k, stage)
    if (((stage === 0 && !overBay) || stage === 7) && s % 16 === 0) freightYard(b, poles, lit, s)
  }
  if (stage === 0) {
    if (overBay) bridge(b, lit, start + 128)
    else if (local >= 2304 && local < 3072) {
      for (let s = start + 32; s < end; s += 64) silos(b, poles, lit, s)
    } else for (let s = start + 48; s < end; s += 128) crane(b, lit, s)
    if (start % 512 === 0) freighter(group, b, lit, start + 134, -118, -0.24)
    if (local === 1280) freighter(group, b, lit, start + 147, 105, 1.06)
    if (overBay || start % 768 === 0) waterfront(b, lit, start + 128, 1)
    if (start % 512 === 0) waterfront(b, lit, start + 128, -1)
  } else {
    landscape({ group, start, end, stage, pos, yaw, random, b, poles, lit })
    if (stage === 6 && start % 512 === 0) freighter(group, b, lit, start + 127, -121, 0.42)
    if (stage === 7) {
      crane(b, lit, start + 77)
      if (start % 512 === 0) waterfront(b, lit, start + 128, -1)
    }
  }
  if (start === COURSE_LENGTH) {
    for (const x of [-10, 10]) {
      const p = pos(COURSE_LENGTH, x)
      b.box(p.x, p.y + 4, p.z, 0.6, 8, 0.6, 0x37383a)
    }
    for (let row = 0; row < 3; row++)
      for (let i = -16; i < 16; i++) {
        const p = pos(COURSE_LENGTH, (i + 0.5) * 0.65)
        b.box(
          p.x,
          p.y + 7 + row * 0.65,
          p.z,
          0.655,
          0.655,
          0.55,
          (i + row) % 2 === 0 ? 0xf3ebd8 : 0x18191c,
          yaw(COURSE_LENGTH),
        )
      }
  }
  b.addTo(group)
  poles.addTo(group, galvanized)
  lit.addTo(group, light)
  return group
}

export function harbor(scene: T.Scene, renderer: T.WebGLRenderer) {
  // Generate sunset and clouds once. The highest PMREM level serves the
  // background as well as the filtered levels for the wet road and bike.
  const env = new T.Scene()
  const capture = new T.Mesh(new T.SphereGeometry(1900, 32, 24), skyMaterial())
  env.add(capture)
  const generator = new T.PMREMGenerator(renderer)
  const size = window.innerWidth < 850 ? 256 : 512
  const target = generator.fromScene(env, 0, 0.1, 2500, { size })
  scene.environment = target.texture
  scene.environmentIntensity = 0.76
  generator.dispose()
  capture.geometry.dispose()
  capture.material.dispose()
  const climate = seasons(scene, renderer)
  const skyTint = new T.Color()
  const background = new T.ShaderMaterial({
    side: T.BackSide,
    depthWrite: false,
    uniforms: {
      skyAtlas: { value: target.texture },
      skyTint: { value: skyTint },
      climate: { value: climate.weights },
    },
    defines: {
      ENVMAP_TYPE_CUBE_UV: 1,
      CUBEUV_TEXEL_WIDTH: 1 / target.width,
      CUBEUV_TEXEL_HEIGHT: 1 / target.height,
      CUBEUV_MAX_MIP: Math.log2(size).toFixed(1),
    },
    vertexShader: `
      varying vec3 ray;
      void main(){
        ray = position;
        gl_Position = projectionMatrix * vec4(mat3(viewMatrix)*position,1.);
        gl_Position.z = gl_Position.w;
      }`,
    fragmentShader: `
      varying vec3 ray;
      uniform sampler2D skyAtlas;
      uniform vec3 skyTint;
      uniform vec4 climate;
      #include <common>
      #include <cube_uv_reflection_fragment>
      void main(){
        vec3 color=bilinearCubeUV(skyAtlas,ray,CUBEUV_MAX_MIP);
        float air=smoothstep(.012,.48,normalize(ray).y);
        float haze=dot(color,vec3(.24,.62,.14));
        vec3 rainSky=mix(vec3(.94,.96,1.12),vec3(.47,.74,.98),air)*haze;
        color=mix(color,rainSky,climate.x*.52+climate.w*.84);
        color=mix(color,vec3(.12,.38,.74)+color*.4,climate.y*air*.7);
        color*=skyTint;
        gl_FragColor = vec4(color,1.);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  })
  const sky = new T.Mesh(new T.BoxGeometry(2, 2, 2), background)
  sky.frustumCulled = false
  sky.renderOrder = 100
  scene.add(sky)
  const fog = new T.FogExp2(0xb3a292, 0.004)
  scene.fog = fog
  const sun = new T.DirectionalLight(0xffddaf, 3.8)
  sun.castShadow = true
  sun.shadow.mapSize.set(1024, 1024)
  Object.assign(sun.shadow.camera, { left: -17, right: 17, top: 16, bottom: -16, near: 1, far: 147 })
  sun.shadow.camera.updateProjectionMatrix()
  sun.shadow.normalBias = 0.033
  sun.shadow.bias = -0.00035
  const ambient = new T.HemisphereLight(0xdeeaff, 0x877a75, 0.97)
  scene.add(sun, sun.target, ambient)
  const drawBay = bay(scene, sunDir, climate.weights)
  const mat = asphalt(climate)

  // Tint the already filtered environment instead of regenerating a PMREM
  // while racing. Blend the fog, sky, road surface and lighting together.
  const weather = [
    // sky, haze, sunlight, skylight, irradiance, fog density, reflection, dry road, neon
    [0xe4edff, 0x9cabb4, 0xffe2c3, 0xd5e9ff, 3.28, 0.0051, 0.81, 0, 0],
    [0xb9d8ff, 0x92b0bf, 0xffe9d4, 0xc9edff, 3.55, 0.0046, 0.87, 0, 0],
    [0xffdfbb, 0xd6a779, 0xffdc9a, 0xffefce, 4.7, 0.0041, 0.84, 1, 0],
    [0xcdeefd, 0x9db3a8, 0xfff4c9, 0xd2f4ff, 4.1, 0.0046, 0.74, 0.91, 0],
    [0xffd99f, 0xbda17a, 0xffce8c, 0xffe1af, 4.3, 0.0042, 0.79, 0.55, 0],
    [0xffb694, 0xb48771, 0xffb580, 0xe3c9ac, 3.35, 0.0051, 0.68, 0.28, 0],
    [0x94b4e6, 0x9aacc7, 0xd7ebff, 0xc8e4ff, 2.78, 0.0056, 0.53, 0.04, 0],
    [0x253059, 0x354060, 0xb2c9ff, 0xadbfff, 1.93, 0.0054, 0.35, 0, 1],
  ].map(([sky, mist, key, fill, power, density, reflection, dry, neon]) => ({
    sky: new T.Color(sky),
    mist: new T.Color(mist),
    key: new T.Color(key),
    fill: new T.Color(fill),
    power,
    density,
    reflection,
    dry,
    neon,
  }))
  const deep = new T.Color(0x07334b),
    cool = new T.Color(0x64cafc)
  function illuminate(s: number) {
    const gate = Math.round(s / STAGE_LENGTH) * STAGE_LENGTH
    const a = weather[stageAt(gate - 1)],
      b = weather[stageAt(gate + 1)]
    const u = T.MathUtils.smoothstep(s, gate - 240, gate + 240)
    const { lerp } = T.MathUtils
    skyTint.lerpColors(a.sky, b.sky, u)
    fog.color.lerpColors(a.mist, b.mist, u)
    fog.density = lerp(a.density, b.density, u)
    sun.color.lerpColors(a.key, b.key, u)
    sun.intensity = lerp(a.power, b.power, u)
    ambient.color.lerpColors(a.fill, b.fill, u)
    scene.environmentIntensity = lerp(a.reflection, b.reflection, u)
    const depth = T.MathUtils.smoothstep(tunnelDepth(s), -1, 19)
    mat.userData.weather.set(lerp(a.dry, b.dry, u), lerp(a.neon, b.neon, u) * (1 - depth))
    fog.color.lerp(deep, depth)
    fog.density = lerp(fog.density, 0.011, depth)
    sun.color.lerp(cool, depth)
    sun.intensity = lerp(sun.intensity, 1.8, depth)
    ambient.color.lerp(cool, depth)
    scene.environmentIntensity = lerp(scene.environmentIntensity, 0.32, depth)
  }

  // The seven-section ring covers the forward and rear cameras as well as
  // a full extra section of travel. Only an actual jump or spawn can require
  // synchronous construction of several visible sections.
  const parts = new Map<number, T.Group>()
  const radius = 3
  const prepare = (index: number) => {
    const part = section(index * SECTION_LENGTH, mat)
    part.visible = false
    part.traverse((object) => {
      object.updateMatrix()
      object.matrixAutoUpdate = false
    })
    scene.add(part)
    parts.set(index, part)
  }
  const release = (index: number, part: T.Group) => {
    scene.remove(part)
    part.traverse((object) => {
      // Instances share geometry and materials, but own the matrix/color
      // buffers. Ribbons, hulls and ground have private geometry.
      if (object instanceof T.InstancedMesh) object.dispose()
      else if (object instanceof T.Mesh) object.geometry.dispose()
    })
    part.clear()
    parts.delete(index)
  }
  let center = 0,
    queued = false
  function prefetch() {
    if (queued || parts.size >= 2 * radius + 1) return
    queued = true
    const buildOne = () => {
      queued = false
      for (const offset of [1, -1, 2, -2, 3, -3]) {
        if (!parts.has(center + offset)) {
          prepare(center + offset)
          prefetch()
          break
        }
      }
    }
    if (typeof window.requestIdleCallback === 'function')
      window.requestIdleCallback(buildOne, { timeout: 400 })
    else window.setTimeout(buildOne, 24)
  }

  const direction = new T.Vector3()
  let builtFor = routeCode
  return (s: number, camera: T.Camera, stopped: number | null = null) => {
    if (builtFor !== routeCode) {
      for (const [index, part] of parts) release(index, part)
      builtFor = routeCode
    }
    const time = performance.now() * 0.001
    seaTime.value = time
    climate.update(s, time)
    illuminate(s)
    if (stopped !== null) {
      const phase = 0.5 + 0.5 * Math.sin(stopped * 8)
      sun.intensity = 3.25
      sun.color.setRGB(0.38 + 0.9 * phase, 0.42, 0.5 + 1.3 * (1 - phase))
      ambient.color.setRGB(0.27 + 0.6 * phase, 0.34, 0.54 + 0.8 * (1 - phase))
      fog.color.setHex(0x2a3746)
      fog.density = 0.024
      scene.environmentIntensity = 0.4
    }
    drawBay(camera, skyTint)
    const view = camera.getWorldDirection(direction).z > 0 ? -1 : 1
    center = Math.floor(s / SECTION_LENGTH)
    for (const [index, part] of parts) {
      if (Math.abs(index - center) > radius) release(index, part)
      else part.visible = false
    }
    for (let index = center - 2; index <= center + 2; index++) {
      const distance = ((index + 0.5) * SECTION_LENGTH - s) * view
      if (distance <= -192 || distance >= 575) continue
      if (!parts.has(index)) prepare(index)
      const part = parts.get(index)!
      part.visible = true
      for (const piece of part.children) {
        if (piece instanceof T.InstancedMesh) {
          piece.castShadow = piece.material !== light && Math.abs(distance) < 206
          piece.count = distance > 275 ? piece.userData.coarse : piece.instanceMatrix.count
          piece.userData.spin?.(time)
        }
      }
    }
    prefetch()
    const v = s + 7
    sun.target.position.set(bend(v), height(v), -v)
    sun.position.copy(sun.target.position).addScaledVector(sunDir, 72)
  }
}
