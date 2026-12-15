import * as THREE from 'three'
import { riderFinish, gridFinish } from './leathers'
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js'

// All dimensions are metres. +Y is up, -Z is the direction of travel.
// A batch holds one geometry per model and detail level. The four surface
// channels carry roughness, metalness, lamp type/intensity, and paint mask.
type Point = [number, number, number]
type Surface = [number, number, number, number?, number?]
type Ring = [number, number, number, number]
const paint: Surface = [0xdcd9d5, 0.25, 0.32, 0, 1]
const jacket: Surface = [0xede7e3, 0.415, 0.05, 0, 1]
const seam: Surface = [0x928787, 0.56, 0.06, 0, 1]
const rubber: Surface = [0x252428, 0.61, 0.03]
const tread: Surface = [0x3b3939, 0.48, 0.04, 0, -1]
const leather: Surface = [0x393639, 0.44, 0.04]
const trim: Surface = [0x1c1e21, 0.41, 0.08]
const steel: Surface = [0xb7bbbf, 0.26, 0.69]
const alloy: Surface = [0x5d5b5b, 0.32, 0.52]
const brass: Surface = [0xae7645, 0.24, 0.59]
const ivory: Surface = [0xe3d9c3, 0.45, 0.08]
const glass: Surface = [0x203344, 0.11, 0.45]
const tail: Surface = [0xe60504, 0.23, 0.12, -1]
const headlamp: Surface = [0xffedd4, 0.17, 0.2, -4]
const amber: Surface = [0xd9751b, 0.31, 0.1, 0.09]
const up = new THREE.Vector3(0, 1, 0)
const down = new THREE.Vector3(0, -1, 0)
const tau = Math.PI * 2
const sides = [-1, 1]
const geometries = new Map<string, THREE.BufferGeometry>()

function surfaceMaterial(color: number, lights: THREE.Vector4) {
  const mat = new THREE.MeshStandardMaterial({ vertexColors: true })
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.roadPaint = { value: new THREE.Color(color).lerp(new THREE.Color(0x66564b), 0.17) }
    shader.uniforms.roadLights = { value: lights }
    // Unposed object coordinates keep the grain fixed on each moving part.
    shader.vertexShader =
      'attribute vec4 surface; varying vec4 vSurface; varying vec3 vRiotPos;\n' +
      shader.vertexShader.replace(
        '#include <color_vertex>',
        '#include <color_vertex>\n vSurface = surface; vRiotPos = position;',
      )
    shader.fragmentShader =
      'varying vec4 vSurface; varying vec3 vRiotPos; uniform vec4 roadLights; uniform vec3 roadPaint;\n' +
      shader.fragmentShader
        .replace(
          '#include <color_fragment>',
          `#include <color_fragment>
        vec3 cell = fract(floor(vRiotPos * 188.) * vec3(.1031,.103,.0973));
        cell += dot(cell, cell.yxz + 33.33);
        float grain = fract((cell.x + cell.y) * cell.z) - 0.5;
        grain *= 1. - smoothstep(.003, .011, length(fwidth(vRiotPos)));
        diffuseColor.rgb *= mix(vec3(1.), roadPaint, clamp(vSurface.w,0.,1.));
        if (vSurface.w < -.5) {
          float lane = abs(vRiotPos.x);
          diffuseColor.rgb *= .52 + .58 * (1. - smoothstep(.034,.082,lane));
        }
        diffuseColor.rgb *= 1. + .37*grain;`,
        )
        .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = vSurface.x * (1. + .34*grain);')
        .replace(
          '#include <normal_fragment_maps>',
          `#include <normal_fragment_maps>
        normal = normalize(normal + vec3(grain, -grain, 0.) * .105);`,
        )
        .replace('#include <metalnessmap_fragment>', 'float metalnessFactor = vSurface.y;')
        .replace(
          '#include <emissivemap_fragment>',
          `
        float k = vSurface.z;
        float lightLevel = k < -3.5 ? roadLights.w : k < -2.5 ? roadLights.z : k < -1.5 ? roadLights.y : k < -.5 ? roadLights.x : k;
        totalEmissiveRadiance += diffuseColor.rgb * lightLevel;`,
        )
        .replace(
          '#include <fog_fragment>',
          `#include <fog_fragment>
        #ifdef USE_FOG
          if (k < -3.5) gl_FragColor.rgb = mix(gl_FragColor.rgb, vec3(1.,.86,.59), .7*smoothstep(0.,2.,roadLights.w)*smoothstep(35.,190.,vFogDepth));
        #endif`,
        )
  }
  mat.customProgramCacheKey = () => 'road-surface-v1'
  return mat
}

class Batch {
  private positions: number[] = []
  private normals: number[] = []
  private colors: number[] = []
  private surfaces: number[] = []
  private indices: number[] = []
  private joints: number[] = []
  private weights: number[] = []
  bone = 0
  detail: boolean
  constructor(detail: boolean) {
    this.detail = detail
  }

  add(g: THREE.BufferGeometry, s: Surface) {
    const offset = this.positions.length / 3
    const pos = g.getAttribute('position')
    const normal = g.getAttribute('normal')
    const tones = g.getAttribute('tone')
    const c = new THREE.Color(s[0])
    for (let i = 0; i < pos.count; i++) {
      this.positions.push(pos.getX(i), pos.getY(i), pos.getZ(i))
      this.normals.push(normal.getX(i), normal.getY(i), normal.getZ(i))
      const tone = tones?.getX(i) ?? 1
      this.colors.push(c.r * tone, c.g * tone, c.b * tone)
      this.surfaces.push(s[1], s[2], s[3] ?? 0, s[4] ?? 0)
      this.joints.push(this.bone, 0, 0, 0)
      this.weights.push(1, 0, 0, 0)
    }
    for (let i = 0; i < (g.index?.count ?? pos.count); i++)
      this.indices.push(offset + (g.index?.getX(i) ?? i))
    g.dispose()
  }

  box(p: Point, size: Point, s: Surface, radius = 0, tilt = 0) {
    const g = radius ? new RoundedBoxGeometry(...size, 1, radius) : new THREE.BoxGeometry(...size)
    this.add(g.rotateX(tilt).translate(...p), s)
  }

  oval(p: Point, radii: Point, s: Surface, tilt = 0) {
    const g = new THREE.SphereGeometry(1, this.detail ? 16 : 8, this.detail ? 10 : 5)
    this.add(
      g
        .scale(...radii)
        .rotateX(tilt)
        .translate(...p),
      s,
    )
  }

  rod(a: Point, b: Point, radius: number, s: Surface, end = radius, segments = this.detail ? 12 : 6) {
    const direction = new THREE.Vector3(...b).sub(new THREE.Vector3(...a))
    const g = new THREE.CylinderGeometry(end, radius, direction.length(), segments)
    const center = direction
      .clone()
      .multiplyScalar(0.5)
      .add(new THREE.Vector3(...a))
    g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(up, direction.normalize()))
    this.add(g.translate(center.x, center.y, center.z), s)
  }

  // Join rings along a longitudinal (z) or vertical (y) profile. Each ring
  // is [station, offset on the other axis, half width, half depth/height].
  shell(
    rings: Ring[],
    s: Surface,
    vertical = false,
    exponent = 0.78,
    count = this.detail ? 24 : 10,
    lateral = 0,
  ) {
    const points: number[] = [],
      index: number[] = []
    const curve = (a: number) => Math.sign(a) * Math.pow(Math.abs(a), exponent)
    rings.forEach(([d, offset, w, h], row) => {
      for (let i = 0; i < count; i++) {
        const a = (i * tau) / count
        if (vertical) points.push(w * curve(Math.sin(a)), d, offset + h * curve(Math.cos(a)))
        else points.push(lateral + w * curve(Math.cos(a)), offset + h * curve(Math.sin(a)), d)
        const curr = row * count + i,
          next = row * count + ((i + 1) % count)
        if (row > 0) index.push(curr - count, next - count, curr, curr, next - count, next)
      }
    })
    const last = (rings.length - 1) * count
    for (let i = 1; i < count - 1; i++) index.push(0, i + 1, i, last, last + i, last + i + 1)
    this.sheet(points, index, s)
  }

  sheet(points: number[], index: number[], s: Surface, tones?: number[]) {
    const g = new THREE.BufferGeometry()
    g.setAttribute('position', new THREE.Float32BufferAttribute(points, 3))
    if (tones) g.setAttribute('tone', new THREE.Float32BufferAttribute(tones, 1))
    g.setIndex(index)
    g.computeVertexNormals()
    this.add(g, s)
  }

  build(skin: boolean) {
    const g = new THREE.BufferGeometry()
    g.setIndex(this.indices)
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.positions, 3))
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.normals, 3))
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.colors, 3))
    g.setAttribute('surface', new THREE.Float32BufferAttribute(this.surfaces, 4))
    if (skin) {
      g.setAttribute('skinIndex', new THREE.Uint8BufferAttribute(this.joints, 4))
      g.setAttribute('skinWeight', new THREE.Float32BufferAttribute(this.weights, 4))
    }
    return g
  }
}

function model(key: string, color: number, detail: boolean, count: number, make: (b: Batch) => void) {
  const group = new THREE.Group()
  let geometry = geometries.get(key)
  if (!geometry) {
    const batch = new Batch(detail)
    make(batch)
    geometry = batch.build(count > 0)
    geometries.set(key, geometry)
  }
  const lights = new THREE.Vector4(0.49, 0, 0, 1)
  const mat = surfaceMaterial(color, lights)
  const bones = Array.from({ length: count }, () => new THREE.Bone())
  const mesh = count ? new THREE.SkinnedMesh(geometry, mat) : new THREE.Mesh(geometry, mat)
  if (mesh instanceof THREE.SkinnedMesh) {
    // The generated vertices are already relative to their individual joint.
    // Bind all bones at identity before posing the assembled figure.
    mesh.add(...bones)
    mesh.bind(new THREE.Skeleton(bones))
    mesh.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 0.8, 0), 1.75)
  }
  mesh.castShadow = true
  mesh.receiveShadow = true
  group.name = key
  group.add(mesh)
  group.userData.lights = lights
  group.userData.joints = bones
  return group
}

// Sportbike parts share the same skinned draw call. Wheel vertices are in
// axle space so the tyre compound and grooves rotate with the rim.
const lacquer: Surface = [0xffdfdb, 0.18, 0.34, 0, 1]
const enamel: Surface = [0xf7edda, 0.24, 0.17]
const graphite: Surface = [0x363943, 0.28, 0.53]
const carbon: Surface = [0x26272c, 0.32, 0.14]
const titanium: Surface = [0xaaa49d, 0.27, 0.74]
const copper: Surface = [0xd7a052, 0.22, 0.7]
const recess: Surface = [0x0c0d11, 0.73, 0.01]

function bikePipe(b: Batch, path: Point[], radius: number, s: Surface, segments = 10, sides = 6) {
  const curve = new THREE.CatmullRomCurve3(path.map((p) => new THREE.Vector3(...p)))
  b.add(new THREE.TubeGeometry(curve, segments, radius, sides, false), s)
}

// A ruled panel. Stations advance toward the rear and each section runs
// down the bike. Mirroring the panel reverses its winding.
function bikePanel(b: Batch, sign: number, rows: Point[][], s: Surface, shade?: number[]) {
  const vertices: number[] = [],
    indices: number[] = [],
    tones: number[] = []
  const stride = rows[0].length
  for (const [row, section] of rows.entries()) {
    for (const [col, [x, y, z]] of section.entries()) {
      vertices.push(sign * x, y, z)
      tones.push(shade?.[col] ?? 1)
      if (col === 0 || row === 0) continue
      const k = row * stride + col,
        a = k - stride - 1
      if (sign > 0) indices.push(a, k - 1, k, a, k, a + 1)
      else indices.push(a, k, k - 1, a, a + 1, k)
    }
  }
  b.sheet(vertices, indices, s, tones)
}

function bikeWheel(b: Batch, rear: boolean) {
  const d = b.detail
  const width = rear ? 0.105 : 0.064
  const radius = rear ? 0.333 : 0.317
  const segments = d ? 64 : 16
  const turn = (profile: [number, number][], surface: Surface) => {
    const curve = profile.map(([x, r]) => new THREE.Vector2(r, x))
    b.add(new THREE.LatheGeometry(curve, segments).rotateZ(-Math.PI / 2), surface)
  }
  // Rounded shoulders, near-vertical sidewalls and a narrow bead. The crown
  // is flatter than a scaled torus, with a distinct centre contact patch.
  const contour = d
    ? [
        [0.68, 0.219],
        [0.79, 0.222],
        [0.91, 0.24],
        [0.985, 0.261],
        [1, 0.279],
        [0.956, 0.294],
        [0.856, 0.307],
        [0.712, 0.317],
        [0.54, 0.325],
        [0.31, 0.331],
        [0.12, 0.3328],
      ]
    : [
        [0.7, 0.219],
        [0.97, 0.253],
        [1, 0.282],
        [0.8, 0.312],
        [0.45, 0.329],
      ]
  const half = contour.map(([x, r]): [number, number] => [
    width * x,
    0.219 + ((r - 0.219) * (radius - 0.219)) / 0.114,
  ])
  turn([...half.map(([x, r]): [number, number] => [-x, r]), [0, radius], ...half.reverse()], tread)
  const w = width * 0.76
  turn(
    [
      [-w, 0.205],
      [-w, 0.22],
      [w, 0.22],
      [w, 0.205],
      [-w, 0.205],
    ],
    graphite,
  )
  if (!d) {
    // Preserve the open wheel silhouette without modelling every fastener.
    for (let i = 0; i < 5; i++) {
      const angle = (i * tau) / 5
      b.rod([0, 0, 0], [0, 0.217 * Math.cos(angle), 0.217 * Math.sin(angle)], 0.024, graphite, 0.013, 4)
    }
    for (const side of sides) {
      b.add(
        new THREE.CircleGeometry(rear ? 0.106 : 0.138, segments)
          .rotateY((side * Math.PI) / 2)
          .translate(side * w * 0.67, 0, 0),
        alloy,
      )
    }
    return
  }
  for (const side of sides) {
    const ring = (x: number, r: number, rr: number, surface: Surface) =>
      b.add(
        new THREE.TorusGeometry(r, rr, 6, segments).rotateY(Math.PI / 2).translate(x * side, 0, 0),
        surface,
      )
    ring(width * 0.94, 0.247, 0.0018, rubber)
    ring(width * 0.88, 0.235, 0.0014, rubber)
    ring(w, 0.219, 0.004, titanium)
    ring(w, 0.211, 0.0037, lacquer)
  }
  b.rod([-0.095, 0, 0], [0.095, 0, 0], 0.041, graphite)
  const disc = rear ? 0.119 : 0.154
  for (let j = 0; j < 5; j++) {
    const a = (tau * j) / 5
    const point = (r: number, t: number, x = 0): Point => [x, r * Math.cos(a + t), r * Math.sin(a + t)]
    b.rod(point(0.024, 0), point(0.135, 0.26), 0.023, graphite, 0.013, 6)
    for (const s of sides) {
      b.rod(point(0.112, 0.22), point(0.216, 0.38 + s * 0.24, s * 0.018), 0.013, graphite, 0.009, 5)
      const offset = s < 0 && rear ? -0.092 : s * 0.058
      b.rod(
        point(0.04, 0, offset),
        point((s < 0 && rear ? 0.093 : disc) - 0.019, 0.23, offset),
        0.014,
        alloy,
        0.012,
        5,
      )
    }
  }
  for (const side of sides) {
    const x = side * (rear && side < 0 ? 0.092 : 0.061)
    const outer = rear && side < 0 ? 0.093 : disc
    const inner = outer - 0.029
    const profile: [number, number][] = [
      [x - 0.003, inner],
      [x - 0.003, outer],
      [x + 0.003, outer],
      [x + 0.003, inner],
      [x - 0.003, inner],
    ]
    turn(profile, rear && side < 0 ? brass : titanium)
    for (let j = 0; j < 28; j++) {
      const a = (tau * j) / 28
      const r = outer - (j % 2 ? 0.019 : 0.01)
      b.add(
        new THREE.CircleGeometry(0.0038, 7)
          .rotateY((side * Math.PI) / 2)
          .translate(x + 0.0034 * side, r * Math.cos(a), r * Math.sin(a)),
        recess,
      )
      if (j % 4 === 0) {
        const y = (inner + 0.003) * Math.cos(a),
          z = (inner + 0.003) * Math.sin(a)
        b.rod([x, y, z], [x + side * 0.006, y, z], 0.0054, brass, 0.0054, 6)
      }
    }
  }
}

function bikeChassis(b: Batch, body: Surface) {
  const d = b.detail
  // Engine, front intake, tank and saddle have separate profiles. The tank
  // is narrow at the rider's knees, broadening into two high shoulders.
  b.shell(
    [
      [-0.412, 0.51, 0.101, 0.145],
      [-0.338, 0.468, 0.187, 0.228],
      [-0.112, 0.455, 0.2, 0.229],
      [0.081, 0.478, 0.163, 0.194],
      [0.214, 0.627, 0.118, 0.062],
    ],
    trim,
  )
  b.shell(
    [
      [-0.576, 0.787, 0.095, 0.051],
      [-0.49, 0.788, 0.164, 0.116],
      [-0.364, 0.844, 0.201, 0.17],
      [-0.279, 0.854, 0.214, 0.179],
      [-0.18, 0.844, 0.198, 0.153],
      [-0.098, 0.808, 0.164, 0.116],
      [0.009, 0.761, 0.112, 0.056],
      [0.079, 0.745, 0.09, 0.032],
    ],
    body,
    false,
    0.87,
  )
  b.shell(
    [
      [-0.018, 0.742, 0.106, 0.036],
      [0.082, 0.751, 0.133, 0.039],
      [0.213, 0.752, 0.15, 0.037],
      [0.314, 0.763, 0.148, 0.047],
      [0.405, 0.811, 0.164, 0.057],
      [0.453, 0.86, 0.135, 0.031],
    ],
    leather,
    false,
    0.67,
  )
  // Deep cut-outs behind the rearsets leave the shock and linkages visible.
  b.shell(
    [
      [0.048, 0.631, 0.124, 0.065],
      [0.196, 0.687, 0.139, 0.061],
      [0.446, 0.784, 0.143, 0.063],
      [0.605, 0.837, 0.101, 0.028],
    ],
    graphite,
  )
  for (const s of sides) {
    b.rod([s * 0.095, 0.317, -0.71], [s * 0.105, 0.909, -0.451], 0.024, titanium)
    b.rod([s * 0.095, 0.304, -0.714], [s * 0.098, 0.465, -0.646], 0.036, graphite, 0.029)
    b.rod([s * 0.099, 0.54, -0.611], [s * 0.106, 0.905, -0.452], 0.031, copper, 0.028)
    b.rod([s * 0.125, 0.281, 0.242], [s * 0.274, 0.281, 0.242], 0.014, alloy)
    b.rod([s * 0.118, 0.334, 0.712], [s * 0.133, 0.449, 0.068], 0.033, graphite, 0.061, 7)
    b.rod([s * 0.122, 0.336, 0.724], [s * 0.161, 0.336, 0.724], 0.028, titanium, 0.023, 8)
    b.rod([s * 0.172, 0.401, 0.076], [s * 0.157, 0.698, 0.234], 0.028, graphite, 0.023, 7)
    b.rod([s * 0.18, 0.477, 0.105], [s * 0.22, 0.281, 0.24], 0.016, alloy, 0.012, 6)
    b.rod([s * 0.138, 0.431, 0.182], [s * 0.213, 0.281, 0.248], 0.013, alloy, 0.012, 6)
    bikePanel(
      b,
      s,
      [
        [
          [0.159, 0.518, 0.068],
          [0.185, 0.46, 0.068],
          [0.149, 0.378, 0.06],
        ],
        [
          [0.145, 0.528, 0.303],
          [0.175, 0.443, 0.325],
          [0.134, 0.353, 0.305],
        ],
        [
          [0.129, 0.475, 0.491],
          [0.15, 0.398, 0.495],
          [0.137, 0.339, 0.51],
        ],
        [
          [0.12, 0.364, 0.718],
          [0.145, 0.331, 0.721],
          [0.121, 0.306, 0.729],
        ],
      ],
      alloy,
      [1.25, 0.79, 0.36],
    )
    if (!d) continue
    b.rod([s * 0.154, 0.335, 0.722], [s * 0.164, 0.335, 0.722], 0.015, trim, 0.014, 6)
    b.rod([s * 0.111, 0.313, -0.71], [s * 0.137, 0.313, -0.71], 0.019, alloy)
    b.rod([s * 0.166, 0.435, 0.101], [s * 0.199, 0.435, 0.101], 0.04, alloy)
    b.rod([s * 0.189, 0.435, 0.101], [s * 0.204, 0.435, 0.101], 0.023, titanium, 0.02, 8)
    b.rod([s * 0.175, 0.452, -0.091], [s * 0.226, 0.452, -0.091], 0.116, graphite, 0.099, 24)
    b.rod([s * 0.224, 0.452, -0.091], [s * 0.232, 0.452, -0.091], 0.068, alloy, 0.058, 26)
    for (let i = 0; i < 9; i++) {
      const y = 0.452 + 0.087 * Math.cos((tau * i) / 9),
        z = -0.091 + 0.087 * Math.sin((tau * i) / 9)
      b.rod([s * 0.223, y, z], [s * 0.23, y, z], 0.005, titanium, 0.005, 6)
    }
    for (let i = 0; i < 4; i++) {
      const y = 0.669 - i * 0.03
      b.rod([s * 0.174, y, -0.24], [s * 0.18, y, -0.06], 0.008, alloy)
    }
    bikePipe(
      b,
      [
        [s * 0.16, 0.507, 0.12],
        [s * 0.16, 0.482, 0.39],
        [s * 0.128, 0.468, 0.56],
        [s * 0.127, 0.391, 0.653],
      ],
      0.005,
      rubber,
    )
    b.rod([s * 0.073, 0.366, -0.603], [s * 0.111, 0.424, -0.622], 0.032, brass, 0.028)
  }
  if (!d) return
  // Rear progressive spring, damper, sprocket and both chain runs.
  b.rod([0, 0.364, 0.281], [0, 0.707, 0.44], 0.025, titanium)
  const coil: Point[] = []
  for (let i = 0; i <= 112; i++) {
    const t = i / 112,
      a = t * tau * 8
    coil.push([
      0.046 * Math.cos(a),
      0.416 + 0.245 * t - 0.018 * Math.sin(a),
      0.304 + 0.116 * t + 0.041 * Math.sin(a),
    ])
  }
  bikePipe(b, coil, 0.007, copper, 128, 6)
  b.rod([-0.095, 0.24, 0.714], [-0.095, 0.37, 0.064], 0.008, alloy)
  b.rod([-0.095, 0.425, 0.718], [-0.095, 0.462, 0.064], 0.008, alloy)
  b.rod([0.078, 0.401, 0.618], [0.095, 0.433, 0.657], 0.038, brass, 0.031)
  b.rod([0, 1.021, -0.256], [0, 1.034, -0.256], 0.052, titanium, 0.049, 24)
  b.rod([0, 1.031, -0.256], [0, 1.036, -0.256], 0.033, graphite, 0.031, 24)
}

// Painted outer panels overlap a recessed black air duct and a separate
// belly pan. The stripe is a band of the same surface, not a floating decal.
function bikeFairing(b: Batch, body: Surface) {
  const d = b.detail
  b.shell(
    [
      [-0.931, 0.814, 0.026, 0.014],
      [-0.88, 0.817, 0.133, 0.044],
      [-0.77, 0.828, 0.184, 0.084],
      [-0.655, 0.811, 0.211, 0.122],
      [-0.54, 0.78, 0.232, 0.141],
      [-0.421, 0.755, 0.216, 0.109],
      [-0.35, 0.755, 0.193, 0.063],
    ],
    body,
    false,
    0.69,
  )
  b.shell(
    [
      [-0.47, 0.303, 0.085, 0.079],
      [-0.343, 0.244, 0.176, 0.089],
      [-0.052, 0.25, 0.171, 0.103],
      [0.179, 0.226, 0.128, 0.065],
      [0.277, 0.235, 0.025, 0.011],
    ],
    carbon,
    false,
    0.61,
  )
  // Each line is a station from a painted shoulder to the lower vent lip.
  const cheek: Point[][] = [
    [
      [0.096, 0.847, -0.899],
      [0.154, 0.821, -0.877],
      [0.144, 0.774, -0.854],
      [0.124, 0.773, -0.821],
    ],
    [
      [0.164, 0.894, -0.74],
      [0.245, 0.843, -0.714],
      [0.222, 0.751, -0.704],
      [0.191, 0.712, -0.647],
    ],
    [
      [0.164, 0.926, -0.567],
      [0.267, 0.863, -0.556],
      [0.269, 0.761, -0.551],
      [0.231, 0.636, -0.49],
    ],
    [
      [0.185, 0.926, -0.416],
      [0.259, 0.837, -0.39],
      [0.276, 0.753, -0.417],
      [0.23, 0.563, -0.314],
    ],
    [
      [0.189, 0.902, -0.289],
      [0.243, 0.814, -0.249],
      [0.258, 0.727, -0.268],
      [0.225, 0.65, -0.181],
    ],
    [
      [0.167, 0.852, -0.146],
      [0.214, 0.805, -0.13],
      [0.219, 0.756, -0.146],
      [0.197, 0.747, -0.122],
    ],
  ]
  const interpolate = (f: number[], lift: number) =>
    cheek.map((row, i): Point => {
      const a = row[1],
        c = row[2],
        t = f[i]
      return [a[0] * (1 - t) + c[0] * t + lift, a[1] * (1 - t) + c[1] * t, a[2] * (1 - t) + c[2] * t]
    })
  for (const s of sides) {
    bikePanel(b, s, cheek, body, [0.95, 1.29, 1, 0.37])
    const top = interpolate([0.6, 0.52, 0.2, 0.16, 0.53, 0.93], 0.003)
    const bottom = interpolate([0.63, 0.72, 0.53, 0.59, 0.85, 0.96], 0.003)
    bikePanel(
      b,
      s,
      top.map((p, i) => [p, bottom[i]]),
      enamel,
    )
    if (d) {
      const fine = interpolate([0.66, 0.84, 0.67, 0.74, 0.97, 0.98], 0.004)
      bikePipe(
        b,
        fine.map(([x, y, z]) => [x * s, y, z]),
        0.003,
        enamel,
      )
    }
    bikePanel(
      b,
      s,
      [
        [
          [0.162, 0.747, -0.724],
          [0.149, 0.577, -0.651],
          [0.14, 0.528, -0.62],
        ],
        [
          [0.215, 0.752, -0.549],
          [0.194, 0.493, -0.509],
          [0.133, 0.263, -0.432],
        ],
        [
          [0.239, 0.72, -0.382],
          [0.22, 0.486, -0.34],
          [0.18, 0.221, -0.277],
        ],
        [
          [0.186, 0.737, -0.126],
          [0.175, 0.515, -0.134],
          [0.179, 0.265, -0.112],
        ],
      ],
      carbon,
      [1.2, 0.68, 0.65],
    )
    bikePanel(
      b,
      s,
      [
        [
          [0.22, 0.769, -0.724],
          [0.218, 0.738, -0.702],
          [0.192, 0.677, -0.661],
        ],
        [
          [0.255, 0.638, -0.555],
          [0.248, 0.528, -0.555],
          [0.155, 0.333, -0.482],
        ],
        [
          [0.252, 0.566, -0.438],
          [0.247, 0.384, -0.393],
          [0.191, 0.198, -0.35],
        ],
        [
          [0.236, 0.434, -0.265],
          [0.24, 0.331, -0.257],
          [0.186, 0.173, -0.202],
        ],
        [
          [0.206, 0.32, -0.094],
          [0.201, 0.261, -0.049],
          [0.166, 0.158, -0.018],
        ],
        [
          [0.187, 0.285, 0.136],
          [0.18, 0.251, 0.121],
          [0.133, 0.17, 0.155],
        ],
        [
          [0.126, 0.317, 0.248],
          [0.117, 0.272, 0.24],
          [0.107, 0.215, 0.252],
        ],
      ],
      body,
      [1.05, 0.84, 0.42],
    )
    bikePanel(
      b,
      s,
      [
        [
          [0.237, 0.455, -0.5],
          [0.226, 0.431, -0.49],
        ],
        [
          [0.246, 0.368, -0.392],
          [0.22, 0.29, -0.356],
        ],
        [
          [0.239, 0.314, -0.255],
          [0.218, 0.257, -0.219],
        ],
        [
          [0.203, 0.245, -0.063],
          [0.189, 0.214, 0.016],
        ],
        [
          [0.179, 0.222, 0.112],
          [0.175, 0.217, 0.122],
        ],
      ],
      enamel,
    )
    if (d) {
      for (let i = 0; i < 2; i++) {
        const y = 0.516 + 0.055 * i
        bikePanel(
          b,
          s,
          [
            [
              [0.24, y + 0.088, -0.445],
              [0.234, y + 0.036, -0.441],
            ],
            [
              [0.244, y + 0.024, -0.314],
              [0.242, y, -0.331],
            ],
            [
              [0.224, y + 0.012, -0.22],
              [0.219, y + 0.008, -0.221],
            ],
          ],
          graphite,
          [1.8, 0.37],
        )
      }
    }
  }
}

function bikeTail(b: Batch, body: Surface) {
  // Raised, cut-through tail with black undertray and two outboard blades.
  b.shell(
    [
      [0.278, 0.744, 0.113, 0.041],
      [0.446, 0.799, 0.164, 0.08],
      [0.607, 0.84, 0.174, 0.079],
      [0.78, 0.861, 0.136, 0.065],
      [0.916, 0.865, 0.109, 0.046],
      [0.941, 0.862, 0.072, 0.035],
    ],
    carbon,
    false,
    0.58,
  )
  b.shell(
    [
      [0.36, 0.827, 0.154, 0.011],
      [0.437, 0.865, 0.158, 0.045],
      [0.498, 0.897, 0.149, 0.035],
      [0.655, 0.915, 0.115, 0.027],
      [0.742, 0.923, 0.052, 0.007],
    ],
    leather,
    false,
    0.72,
  )
  b.shell(
    [
      [0.606, 0.907, 0.128, 0.019],
      [0.702, 0.919, 0.139, 0.028],
      [0.799, 0.924, 0.137, 0.022],
      [0.902, 0.91, 0.101, 0.012],
      [0.946, 0.898, 0.046, 0.004],
    ],
    body,
    false,
    0.63,
  )
  for (const s of sides) {
    bikePanel(
      b,
      s,
      [
        [
          [0.095, 0.788, 0.268],
          [0.15, 0.76, 0.291],
          [0.141, 0.696, 0.294],
          [0.116, 0.682, 0.303],
        ],
        [
          [0.151, 0.872, 0.417],
          [0.188, 0.835, 0.436],
          [0.164, 0.744, 0.461],
          [0.126, 0.713, 0.462],
        ],
        [
          [0.13, 0.913, 0.58],
          [0.201, 0.897, 0.575],
          [0.192, 0.815, 0.604],
          [0.135, 0.763, 0.623],
        ],
        [
          [0.103, 0.944, 0.704],
          [0.19, 0.93, 0.725],
          [0.178, 0.874, 0.748],
          [0.119, 0.806, 0.763],
        ],
        [
          [0.068, 0.943, 0.82],
          [0.161, 0.928, 0.845],
          [0.151, 0.888, 0.86],
          [0.122, 0.837, 0.863],
        ],
        [
          [0.041, 0.92, 0.9],
          [0.135, 0.91, 0.916],
          [0.119, 0.891, 0.922],
          [0.095, 0.863, 0.919],
        ],
        [
          [0.013, 0.904, 0.947],
          [0.063, 0.899, 0.947],
          [0.055, 0.891, 0.947],
          [0.029, 0.887, 0.947],
        ],
      ],
      body,
      [1.4, 1.18, 0.9, 0.34],
    )
    bikePanel(
      b,
      s,
      [
        [
          [0.17, 0.797, 0.383],
          [0.169, 0.788, 0.381],
        ],
        [
          [0.193, 0.851, 0.454],
          [0.19, 0.822, 0.455],
        ],
        [
          [0.204, 0.894, 0.589],
          [0.201, 0.855, 0.597],
        ],
        [
          [0.194, 0.929, 0.721],
          [0.188, 0.904, 0.735],
        ],
        [
          [0.17, 0.929, 0.82],
          [0.168, 0.92, 0.826],
        ],
        [
          [0.147, 0.921, 0.891],
          [0.146, 0.92, 0.893],
        ],
      ],
      enamel,
    )
    // A smoked recess separates the two hooked light guides.
    const lens = (lift: number, gap: number, thickness: number, surface: Surface) => {
      const spine = [
        [0.008, 0.843, 0.949],
        [0.055, 0.851, 0.946],
        [0.101, 0.867, 0.939],
        [0.127, 0.878, 0.919],
        [0.149, 0.898, 0.858],
      ]
      bikePanel(
        b,
        s,
        spine.map(([x, y, z], i) => {
          const h = (i === 4 ? 0.16 : i === 0 ? 0.65 : 1) * thickness
          return [
            [x, y + lift - h, z + gap],
            [x, y + lift + h, z + gap],
          ]
        }),
        surface,
      )
    }
    lens(0.002, 0.0, 0.031, trim)
    lens(0.004, 0.003, 0.023, [0x860307, 0.15, 0.2, -1])
    lens(0.013, 0.005, 0.0078, [0xff1004, 0.12, 0.12, -1])
    lens(-0.006, 0.005, 0.0054, [0xfa0803, 0.11, 0.1, -1])
    if (!b.detail) continue
    for (let j = 0; j < 6; j++) {
      const t = j / 6,
        x = 0.016 + 0.092 * t,
        y = 0.849 + 0.018 * t,
        z = 0.955 - 0.01 * t
      b.rod([s * x, y, z], [s * (x + 0.005), y + 0.008, z], 0.0023, [0xff3e19, 0.18, 0.13, -1], 0.0023, 5)
    }
    bikePipe(
      b,
      [
        [s * 0.129, 0.766, 0.451],
        [s * 0.167, 0.788, 0.577],
        [s * 0.165, 0.848, 0.708],
        [s * 0.147, 0.87, 0.816],
      ],
      0.0028,
      enamel,
    )
    b.rod([s * 0.086, 0.805, 0.736], [s * 0.181, 0.79, 0.811], 0.008, graphite)
    b.oval([s * 0.177, 0.791, 0.819], [0.033, 0.011, 0.025], trim)
    b.oval([s * 0.186, 0.793, 0.831], [0.022, 0.007, 0.015], amber)
    b.rod([s * 0.051, 0.827, 0.831], [s * 0.054, 0.746, 0.913], 0.009, graphite)
  }
  if (!b.detail) return
  // Compact canted race tag with cut vinyl numerals and two fasteners.
  b.box([0, 0.74, 0.912], [0.151, 0.068, 0.011], trim, 0.005, -0.34)
  const tab = (x: number, y: number): Point => [x, 0.74 + y, 0.919 - y * 0.354]
  for (const side of sides) b.rod(tab(side * 0.061, 0.022), tab(side * 0.061, 0.023), 0.004, steel)
  for (const x of [-0.041, -0.029, -0.017])
    b.rod(tab(x, -0.017), tab(x + 0.011, 0.017), 0.0037, body, 0.0037, 5)
  for (const [x, y, u, v] of [
    [7, 17, 22, 17],
    [22, 17, 16, -17],
    [16, -17, 1, -17],
    [1, -17, 7, 17],
    [34, 17, 52, 17],
    [52, 17, 32, -17],
  ])
    b.rod(tab(x * 0.001, y * 0.001), tab(u * 0.001, v * 0.001), 0.0027, enamel, 0.0027, 5)
}

function bikeExhaust(b: Batch) {
  // Tapered titanium can, asymmetric heat shield, rolled mouth and visible
  // depth in the outlet. Stations are measured along the rising exhaust axis.
  const d = b.detail
  const point = (t: number, x: number, y: number): Point => [
    0.18 + t * 0.086 + x,
    0.24 + t * 0.236 + y,
    0.32 + t * 0.514 - y * 0.47,
  ]
  const can = (profile: [number, number, number][], surface: Surface) => {
    const count = d ? 32 : 10,
      vertices: number[] = [],
      index: number[] = []
    for (const [i, [t, w, h]] of profile.entries()) {
      for (let j = 0; j < count; j++) {
        const angle = (tau * j) / count
        const shape = 1 + 0.085 * Math.cos(angle * 3 + 0.4)
        vertices.push(...point(t, w * Math.cos(angle) * shape, h * Math.sin(angle) * shape))
        const p = i * count + j,
          q = i * count + ((j + 1) % count)
        if (i) index.push(p - count, q - count, p, p, q - count, q)
      }
    }
    b.sheet(vertices, index, surface)
  }
  if (d)
    bikePipe(
      b,
      [[0.108, 0.21, -0.172], [0.139, 0.179, 0.141], [0.177, 0.232, 0.293], point(0.21, 0, 0)],
      0.035,
      brass,
      16,
      12,
    )
  else b.rod([0.122, 0.207, -0.081], point(0.27, 0, 0), 0.033, alloy)
  can(
    [
      [0.055, 0.034, 0.034],
      [0.178, 0.045, 0.058],
      [0.25, 0.066, 0.083],
      [0.82, 0.069, 0.085],
      [0.912, 0.065, 0.081],
    ],
    titanium,
  )
  can(
    [
      [0.256, 0.067, 0.084],
      [0.785, 0.07, 0.087],
    ],
    graphite,
  )
  can(
    [
      [0.8, 0.07, 0.087],
      [0.875, 0.071, 0.087],
      [0.963, 0.061, 0.074],
      [1, 0.055, 0.066],
    ],
    carbon,
  )
  can(
    [
      [0.972, 0.054, 0.065],
      [1, 0.055, 0.066],
      [1.012, 0.053, 0.064],
      [1.015, 0.044, 0.053],
      [1.005, 0.043, 0.052],
    ],
    titanium,
  )
  can(
    [
      [1.005, 0.043, 0.052],
      [0.96, 0.04, 0.048],
      [0.853, 0.034, 0.041],
      [0.85, 0.0001, 0.0001],
    ],
    recess,
  )
  if (!d) return
  for (const t of [0.273, 0.421, 0.763, 0.869]) {
    const w = 0.068 + t * 0.005
    can(
      [
        [t, w, w + 0.018],
        [t + 0.018, w, w + 0.018],
      ],
      t === 0.421 ? alloy : steel,
    )
  }
  for (let j = 0; j < 6; j++) {
    const a = (tau * j) / 6
    const x = 0.048 * Math.cos(a),
      y = 0.058 * Math.sin(a)
    b.rod(point(1.011, x, y), point(1.021, x, y), 0.003, alloy, 0.003, 6)
  }
  bikePanel(
    b,
    1,
    [
      [
        [0.128, 0.706, 0.307],
        [0.145, 0.617, 0.232],
        [0.171, 0.475, 0.333],
      ],
      [
        [0.157, 0.709, 0.353],
        [0.177, 0.579, 0.339],
        [0.239, 0.409, 0.494],
      ],
      [
        [0.149, 0.709, 0.396],
        [0.174, 0.615, 0.41],
        [0.246, 0.424, 0.519],
      ],
    ],
    graphite,
    [1.2, 0.42, 0.9],
  )
  b.rod([0.16, 0.703, 0.379], point(0.429, 0.025, 0.064), 0.009, alloy, 0.013)
  b.rod([0.237, 0.422, 0.505], [0.251, 0.422, 0.505], 0.009, steel, 0.008, 6)
  for (let i = 0; i < 3; i++)
    b.rod(
      point(0.54 + i * 0.045, 0.077, -0.004),
      point(0.563 + i * 0.045, 0.074, 0.033),
      0.006,
      i ? enamel : lacquer,
      0.006,
      5,
    )
}

function bikeCockpit(b: Batch, body: Surface) {
  const d = b.detail
  // Curved tinted windscreen and tucked cockpit.
  b.shell(
    [
      [-0.847, 0.859, 0.08, 0.009],
      [-0.755, 0.899, 0.17, 0.037],
      [-0.656, 0.944, 0.18, 0.066],
      [-0.574, 0.991, 0.16, 0.077],
      [-0.473, 1.056, 0.133, 0.062],
      [-0.429, 1.101, 0.104, 0.026],
    ],
    glass,
    false,
    0.93,
  )
  b.rod([-0.357, 0.919, -0.378], [0.357, 0.919, -0.378], 0.016, graphite)
  if (d) {
    b.box([0, 0.965, -0.427], [0.186, 0.084, 0.048], trim, 0.014, 0.4)
    b.box([0, 0.968, -0.405], [0.154, 0.06, 0.008], [0x76949c, 0.18, 0.4, 0.1], 0.004, 0.4)
  }
  for (const s of sides) {
    b.rod([s * 0.224, 0.919, -0.378], [s * 0.367, 0.919, -0.378], 0.021, rubber)
    b.rod([s * 0.176, 0.929, -0.591], [s * 0.379, 0.998, -0.55], 0.012, trim, 0.008)
    b.oval([s * 0.41, 1.006, -0.547], [0.072, 0.036, 0.033], carbon, 0.28)
    // Recessed eyebrows taper back into the cheeks at the ends.
    bikePanel(
      b,
      s,
      [
        [
          [0.028, 0.829, -0.932],
          [0.047, 0.784, -0.919],
        ],
        [
          [0.11, 0.853, -0.91],
          [0.129, 0.784, -0.895],
        ],
        [
          [0.166, 0.858, -0.878],
          [0.178, 0.822, -0.851],
        ],
        [
          [0.212, 0.852, -0.793],
          [0.215, 0.847, -0.792],
        ],
      ],
      glass,
    )
    bikePanel(
      b,
      s,
      [
        [
          [0.032, 0.822, -0.935],
          [0.04, 0.811, -0.933],
        ],
        [
          [0.115, 0.844, -0.909],
          [0.121, 0.827, -0.909],
        ],
        [
          [0.168, 0.852, -0.878],
          [0.17, 0.842, -0.874],
        ],
        [
          [0.205, 0.851, -0.813],
          [0.207, 0.849, -0.812],
        ],
      ],
      headlamp,
    )
    if (!d) continue
    b.oval([s * 0.414, 1.006, -0.533], [0.061, 0.029, 0.024], steel, 0.29)
    b.oval([s * 0.109, 0.805, -0.905], [0.02, 0.016, 0.011], headlamp)
    bikePipe(
      b,
      [
        [s * 0.235, 0.938, -0.387],
        [s * 0.276, 0.95, -0.421],
        [s * 0.354, 0.94, -0.419],
        [s * 0.369, 0.929, -0.412],
      ],
      0.006,
      steel,
    )
    bikePipe(
      b,
      [
        [s * 0.101, 1.115, -0.435],
        [s * 0.149, 1.056, -0.489],
        [s * 0.177, 0.974, -0.611],
        [s * 0.172, 0.907, -0.736],
      ],
      0.004,
      trim,
    )
    b.rod([s * 0.36, 0.919, -0.378], [s * 0.374, 0.919, -0.378], 0.021, titanium)
  }
  // Curved mudguards follow the tyre rather than intersecting its crown.
  for (const rear of [true, false]) {
    const rows: Point[][] = []
    const steps = d ? 18 : 6
    for (let i = 0; i <= steps; i++) {
      const t = i / steps
      const a = rear ? -1.12 + 0.97 * t : -0.83 + 1.81 * t
      const width = (rear ? 0.113 : 0.086) * (1 - 0.36 * (2 * t - 1) ** 4)
      const radius = rear ? 0.333 : 0.317
      rows.push(
        [-1, -0.84, -0.46, 0, 0.46, 0.84, 1].map((u): Point => {
          const r = radius + 0.036 - u * u * (rear ? 0.063 : 0.052)
          return [width * u, radius + r * Math.cos(a), (rear ? 0.712 : -0.71) + r * Math.sin(a)]
        }),
      )
    }
    bikePanel(b, 1, rows, rear ? carbon : body, [0.24, 0.71, 0.99, 1.18, 0.99, 0.71, 0.24])
  }
}

// Variants are assembled directly into the existing skinned mesh. A moving
// part stays in its axle / torso space and costs no additional draw call.
const neon = (color: number, intensity = 2.2): Surface => [color, 0.19, 0.32, intensity]
function bikeKit(b: Batch, variant: number) {
  const light = neon([0xff2914, 0x00fff4, 0xffad0a][variant])
  if (variant === 0) {
    bikeTail(b, lacquer)
    bikeExhaust(b)
    for (const s of sides) {
      b.rod([s * 0.176, 0.89, 0.61], [s * 0.115, 0.877, 0.927], 0.012, light)
      b.rod([s * 0.198, 0.26, -0.36], [s * 0.175, 0.175, 0.08], 0.012, light)
    }
    return
  }
  const long = variant === 1
  b.shell(
    [
      [0.235, 0.745, 0.145, 0.055],
      [0.44, 0.79, 0.168, 0.09],
      [0.64, 0.792, 0.18, 0.065],
      [0.86, 0.79, 0.146, 0.046],
      [1.005, 0.765, 0.08, 0.018],
    ],
    carbon,
    false,
    0.55,
  )
  b.oval([0, 0.854, 0.475], [0.16, 0.046, 0.21], leather, 0.05)
  // A low, continuous saddle and twin concentric induction nacelles.
  if (long) {
    b.shell(
      [
        [0.42, 0.81, 0.14, 0.014],
        [0.59, 0.843, 0.225, 0.066],
        [0.81, 0.834, 0.286, 0.073],
        [1.025, 0.79, 0.205, 0.052],
        [1.068, 0.775, 0.15, 0.031],
      ],
      lacquer,
      false,
      0.48,
    )
    b.box([0, 0.788, 1.062], [0.341, 0.032, 0.025], tail, 0.01)
    b.shell(
      [
        [-0.94, 0.815, 0.044, 0.02],
        [-0.78, 0.92, 0.21, 0.099],
        [-0.56, 1.002, 0.177, 0.118],
        [-0.464, 1.1, 0.125, 0.058],
        [-0.446, 1.143, 0.124, 0.018],
      ],
      glass,
      false,
      0.76,
    )
    for (const s of sides) {
      b.shell(
        [
          [0.24, 0.527, 0.03, 0.05],
          [0.4, 0.551, 0.093, 0.144],
          [0.648, 0.58, 0.13, 0.166],
          [0.874, 0.62, 0.121, 0.141],
          [1.02, 0.64, 0.107, 0.108],
        ],
        graphite,
        false,
        0.81,
        14,
        0.274 * s,
      )
      b.shell(
        [
          [0.32, 0.564, 0.04, 0.051],
          [0.528, 0.658, 0.114, 0.106],
          [0.785, 0.693, 0.129, 0.1],
          [0.984, 0.702, 0.103, 0.06],
          [1.04, 0.7, 0.071, 0.026],
        ],
        lacquer,
        false,
        0.66,
        12,
        0.274 * s,
      )
      b.rod([s * 0.37, 0.548, 0.48], [s * 0.396, 0.63, 0.85], 0.014, light)
      b.rod([s * 0.274, 0.639, 0.971], [s * 0.274, 0.639, 1.048], 0.115, trim, 0.117, 16)
      for (const rad of [0.094, 0.061])
        b.add(
          new THREE.TorusGeometry(rad, 0.012, 5, b.detail ? 32 : 12).translate(s * 0.274, 0.639, 1.052),
          light,
        )
      b.rod([s * 0.274, 0.639, 1.048], [s * 0.274, 0.639, 1.058], 0.036, glass)
      b.oval([s * 0.22, 0.534, -0.44], [0.094, 0.22, 0.299], lacquer, 0.47)
      b.rod([s * 0.29, 0.392, -0.44], [s * 0.274, 0.592, -0.661], 0.014, light)
    }
  } else {
    // Narrow central spine, rising split tail and swept front canards.
    b.shell(
      [
        [0.34, 0.77, 0.122, 0.03],
        [0.6, 0.854, 0.139, 0.094],
        [0.83, 0.916, 0.078, 0.061],
        [1.12, 0.975, 0.015, 0.016],
      ],
      graphite,
      false,
      0.62,
      8,
    )
    for (const s of sides) {
      b.rod([s * 0.09, 0.808, 0.533], [s * 0.268, 0.974, 1.04], 0.065, carbon, 0.024, 6)
      b.rod([s * 0.08, 0.814, 0.47], [s * 0.278, 1.033, 1.155], 0.078, lacquer, 0.012, 5)
      b.rod([s * 0.16, 0.922, 0.715], [s * 0.285, 1.048, 1.151], 0.015, light, 0.008)
      b.rod([s * 0.09, 0.783, 0.562], [s * 0.325, 0.827, 0.956], 0.052, graphite, 0.011, 5)
      b.rod([s * 0.172, 0.816, 0.72], [s * 0.338, 0.835, 0.977], 0.012, light)
      b.rod([s * 0.127, 0.804, 0.89], [s * 0.244, 0.96, 1.033], 0.012, tail, 0.025)
      b.rod([s * 0.22, 0.228, 0.012], [s * 0.246, 0.38, 0.58], 0.071, carbon, 0.088, 6)
      b.rod([s * 0.246, 0.38, 0.58], [s * 0.246, 0.389, 0.604], 0.075, light, 0.081, 6)
      b.rod([s * 0.246, 0.389, 0.605], [s * 0.246, 0.39, 0.61], 0.056, trim, 0.058, 6)
      for (const h of [0.6, 0.73]) {
        b.rod([s * 0.145, h, -0.784], [s * 0.422, h + 0.09, -0.422], 0.072, lacquer, 0.014, 4)
        b.rod([s * 0.216, h + 0.038, -0.76], [s * 0.421, h + 0.109, -0.421], 0.012, light, 0.006)
      }
      b.rod([s * 0.1, 0.909, -0.755], [s * 0.229, 1.051, -0.48], 0.045, graphite, 0.008, 4)
    }
    for (let i = 0; i < 4; i++)
      b.box([0, 0.83 + i * 0.032, 0.97 + i * 0.032], [0.135 - 0.017 * i, 0.012, 0.057], light)
  }
}

function pilotKit(b: Batch, role: number) {
  const glow = neon([0xff2821, 0xff5b17, 0x33edff, 0xb5ff36, 0xc881ff][role], 1.85)
  b.bone = 2
  for (const s of sides) {
    b.rod([s * 0.124, 0.022, -0.126], [s * 0.148, 0.026, 0.025], 0.008, glow)
    if (role === 1) {
      // Race crest, ear guards and a split collar.
      b.rod([s * 0.12, -0.04, 0.012], [s * 0.159, -0.04, 0.012], 0.065, graphite, 0.049, 8)
      b.rod([s * 0.159, -0.04, 0.012], [s * 0.17, -0.04, 0.012], 0.035, glow, 0.035, 8)
    } else if (role === 2) {
      b.rod([s * 0.112, 0.038, -0.018], [s * 0.188, 0.23, 0.162], 0.052, graphite, 0.01, 5)
      b.rod([s * 0.143, 0.066, 0.04], [s * 0.191, 0.229, 0.165], 0.014, glow, 0.005)
      b.rod([s * 0.015, 0.021, 0.18], [s * 0.126, 0.033, 0.096], 0.012, glow)
    } else if (role === 3) {
      b.box([s * 0.135, -0.035, 0.01], [0.068, 0.149, 0.167], graphite, 0.026)
      for (let i = 0; i < 3; i++) b.box([s * 0.169, -0.066 + i * 0.035, 0.017], [0.009, 0.015, 0.102], glow)
    } else if (role === 4) {
      b.rod([s * 0.113, 0.029, 0.029], [s * 0.083, 0.102, 0.322], 0.065, lacquer, 0.008, 5)
      b.rod([s * 0.151, 0.064, 0.041], [s * 0.088, 0.118, 0.312], 0.013, glow, 0.004)
    }
  }
  if (role === 1) {
    for (let i = 0; i < 7; i++) {
      const z = -0.121 + i * 0.05,
        y = 0.128 - 0.072 * (z / 0.18) ** 2
      b.rod([0, y, z], [0, y + 0.111, z + 0.074], 0.032, i % 2 ? glow : lacquer, 0.013, 5)
    }
  }
  if (role === 3) b.box([0, 0.12, 0.016], [0.209, 0.117, 0.225], lacquer, 0.039)
  if (role === 4) b.rod([0, 0.093, 0.084], [0, 0.15, 0.362], 0.1, graphite, 0.01, 6)
  b.bone = 1
  if (role === 0) {
    for (const s of sides) b.rod([s * 0.112, 0.474, 0.112], [s * 0.164, 0.424, 0.093], 0.009, glow)
    return
  }
  if (role === 1) {
    b.add(
      new THREE.TorusGeometry(0.128, 0.046, 6, 16).rotateX(1.5).translate(0, 0.54, 0),
      [0xee3812, 0.59, 0.03],
    )
    for (const s of sides) {
      b.oval([s * 0.189, 0.491, 0], [0.094, 0.078, 0.125], trim)
      for (let i = 0; i < 3; i++)
        b.rod([s * (0.107 + 0.033 * i), 0.497, 0.101], [s * (0.138 + 0.033 * i), 0.444, 0.114], 0.01, glow)
    }
  } else if (role === 2) {
    b.box([0, 0.318, 0.139], [0.135, 0.37, 0.07], graphite, 0.03)
    for (let i = 0; i < 7; i++) b.box([0, 0.193 + i * 0.044, 0.18], [0.048 + 0.011 * i, 0.017, 0.011], glow)
    for (const s of sides) {
      b.rod([s * 0.064, 0.33, 0.167], [s * 0.263, 0.538, 0.103], 0.04, trim, 0.055, 6)
      b.rod([s * 0.062, 0.355, 0.197], [s * 0.258, 0.556, 0.145], 0.011, glow)
    }
  } else if (role === 3) {
    b.box([0, 0.34, 0.122], [0.314, 0.337, 0.133], trim, 0.03)
    for (const s of sides) {
      b.box([s * 0.232, 0.47, 0.01], [0.179, 0.166, 0.291], graphite, 0.036)
      b.box([s * 0.232, 0.54, 0.02], [0.166, 0.058, 0.26], lacquer, 0.023)
      b.rod([s * 0.085, 0.178, 0.174], [s * 0.085, 0.494, 0.174], 0.058, alloy, 0.058, 8)
      for (let i = 0; i < 4; i++) b.box([s * 0.085, 0.26 + i * 0.044, 0.233], [0.07, 0.022, 0.016], glow)
    }
  } else {
    for (const s of sides) {
      for (let i = 0; i < 3; i++) {
        b.rod(
          [s * 0.076, 0.424 - i * 0.059, 0.112],
          [s * (0.341 - i * 0.052), 0.54 - i * 0.075, 0.214],
          0.052,
          i === 0 ? titanium : graphite,
          0.008,
          4,
        )
        b.rod(
          [s * 0.098, 0.414 - i * 0.059, 0.158],
          [s * (0.335 - i * 0.052), 0.541 - i * 0.075, 0.22],
          0.008,
          glow,
        )
      }
    }
    b.add(new THREE.TorusGeometry(0.077, 0.013, 6, 16).translate(0, 0.354, 0.159), glow)
  }
}

function bikeBody(b: Batch, police: boolean, variant: number) {
  const body = police ? ivory : lacquer
  bikeChassis(b, body)
  bikeFairing(b, body)
  if (police) {
    bikeTail(b, body)
    bikeExhaust(b)
  } else bikeKit(b, variant)
  bikeCockpit(b, body)
  if (police)
    for (const s of sides) {
      b.box([s * 0.264, 0.657, 0.609], [0.186, 0.314, 0.444], trim, 0.04)
      b.box([s * 0.265, 0.738, 0.61], [0.196, 0.138, 0.448], ivory, 0.035)
      b.box([s * 0.266, 0.652, 0.837], [0.142, 0.029, 0.014], tail)
      const signal: Surface = s < 0 ? [0x247eff, 0.13, 0.1, -2] : [0xff2339, 0.13, 0.1, -3]
      b.box([s * 0.224, 0.91, 0.72], [0.134, 0.051, 0.106], signal, 0.017)
      b.box([s * 0.166, 0.939, -0.69], [0.092, 0.05, 0.07], signal)
    }
  b.bone = 1
  bikeWheel(b, false)
  b.bone = 2
  bikeWheel(b, true)
  if (!police)
    for (let i = 1; i <= 2; i++) {
      b.bone = i
      for (const s of sides) {
        const x = (i === 2 ? 0.099 : 0.062) * s
        const rings = b.detail ? 40 : 16
        const glow = neon([0xff3618, 0x13fff2, 0xffb50f][variant], 1.55)
        b.add(new THREE.TorusGeometry(0.219, 0.007, 4, rings).rotateY(Math.PI / 2).translate(x, 0, 0), glow)
        if (variant === 1) {
          b.rod([x, 0, 0], [x + s * 0.007, 0, 0], 0.199, graphite, 0.197, rings)
          b.add(
            new THREE.TorusGeometry(0.138, 0.011, 4, rings)
              .rotateY(Math.PI / 2)
              .translate(x + s * 0.011, 0, 0),
            glow,
          )
        }
        if (variant === 2)
          for (let j = 0; j < 3; j++)
            b.add(
              new THREE.TorusGeometry(0.178, 0.01, 4, 9, 1.45)
                .rotateZ((j * tau) / 3)
                .rotateY(Math.PI / 2)
                .translate(x, 0, 0),
              glow,
            )
      }
    }
}

// Keep the extra surface work on the near bike. Unposed coordinates are
// axle-local for tyres, and frame-local on the lacquer and carbon panels.
function bikeFinish(material: THREE.MeshStandardMaterial) {
  const base = material.onBeforeCompile.bind(material)
  const key = material.customProgramCacheKey()
  material.customProgramCacheKey = () => key + ':sport-v2'
  material.onBeforeCompile = (shader, renderer) => {
    base(shader, renderer)
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <lights_physical_fragment>',
        `
      if (vSurface.w < -.5) {
        float radial = length(vRiotPos.yz);
        float lane = abs(vRiotPos.x);
        float u = atan(vRiotPos.z, vRiotPos.y) * 3.183099;
        float tilt = .19 * sign(vRiotPos.x);
        float arc = u + tilt + lane * 7. - 40.*pow(max(lane - .049, .0), 2.);
        float cut = abs(fract(arc)-.5);
        float edge = max(.009, .5 * fwidth(arc));
        float deep = 1. - smoothstep(.023-edge,.023+edge,cut);
        float fine = 1. - smoothstep(.009-edge,.009+edge,abs(fract(arc+.39+lane*2.)-.5));
        float span = smoothstep(.007,.017,lane) * smoothstep(.262,.288,radial);
        float groove = (deep + fine * smoothstep(.044,.06,lane)) * span;
        diffuseColor.rgb *= 1.32 - .95*groove;
        roughnessFactor = .51 + .21*groove + .06*smoothstep(.07,.09,lane);
        normal = normalize(normal + vec3(.042,-.095,.033)*groove);
      } else if (abs(vSurface.y-.14)<.002) {
        vec2 uv = vec2(vRiotPos.z + vRiotPos.x, vRiotPos.y - .42*vRiotPos.z);
        float attenuation = 1. - smoothstep(.001,.005,length(fwidth(uv)));
        float weave = sin((uv.x+uv.y)*530.) * sin((uv.x-uv.y)*320.);
        diffuseColor.rgb *= 1. + .53 * weave * attenuation;
        roughnessFactor += .086 * weave * attenuation;
      } else if (vSurface.w>.95) {
        diffuseColor.rgb *= vec3(1.49,.96,.91);
        roughnessFactor = max(.145, roughnessFactor);
      }
      #include <lights_physical_fragment>`,
      )
      .replace(
        '#include <opaque_fragment>',
        `
      if (vSurface.w > .95 || vSurface.y > .5 || abs(vSurface.y-.14)<.002) {
        vec3 ray = inverseTransformDirection(reflect(-normalize(vViewPosition), normal), viewMatrix);
        float horizon = 1. - smoothstep(.0,.13,abs(ray.y-.14));
        float fresnel = pow(1. - clamp(dot(normal,normalize(vViewPosition)),0.,1.), 3.);
        outgoingLight += vec3(1.,.86,.7) * horizon * (.038+.28*fresnel) +
          vec3(.21,.29,.42) * fresnel * .35;
      }
      #include <opaque_fragment>`,
      )
  }
}

export function createBike(color: number, detail: boolean, police = false, variant = 0): THREE.Group {
  const bike = model('bike-' + detail + '-' + police + '-' + variant, color, detail, 3, (b) =>
    bikeBody(b, police, variant),
  )
  if (detail) bikeFinish((bike.children[0] as THREE.Mesh).material as THREE.MeshStandardMaterial)
  const joints: THREE.Bone[] = bike.userData.joints
  joints[1].position.set(0, 0.317, -0.71)
  joints[2].position.set(0, 0.333, 0.712)
  bike.userData.angle = 0
  bike.userData.dive = 0
  animateBike(bike, 0, 0, false)
  return bike
}

export function animateBike(bike: THREE.Group, time: number, speed: number, braking: boolean) {
  const joints: THREE.Bone[] = bike.userData.joints
  const dt = THREE.MathUtils.clamp(time - (bike.userData.lastTime ?? time), 0, 0.1)
  bike.userData.lastTime = time
  bike.userData.angle -= speed * dt
  joints[1].rotation.x = bike.userData.angle / 0.317
  joints[2].rotation.x = bike.userData.angle / 0.333
  bike.userData.dive = THREE.MathUtils.damp(bike.userData.dive, braking ? Math.min(speed / 5, 1) : 0, 14, dt)
  joints[0].rotation.x = -0.018 * bike.userData.dive
  joints[0].position.y = -0.011 * bike.userData.dive
  const flash = (time * 3.7) % 1
  bike.userData.lights.set(braking ? 6.4 : 0.65, flash < 0.5 ? 4 : 0.04, flash < 0.5 ? 0.04 : 4, 1)
}

// Pelvis, torso, head, then six articulated pieces on either side.
// Rotation pivots are independent so the contact points on both grips and
// both pegs stay fixed while a rider ducks, runs, or reaches for the bike.
const torsoProfile: Ring[] = [
  [0.01, 0, 0.145, 0.099],
  [0.123, 0, 0.157, 0.118],
  [0.168, 0, 0.155, 0.119],
  [0.26, 0, 0.166, 0.126],
  [0.385, 0, 0.199, 0.142],
  [0.473, 0, 0.212, 0.124],
  [0.519, 0, 0.193, 0.11],
  [0.562, 0, 0.106, 0.083],
]

function backStripe(b: Batch, height: number, width: number, slope: number, surface: Surface) {
  const points: number[] = [],
    indices: number[] = []
  const segments = b.detail ? 24 : 8
  for (let i = 0; i <= segments; i++) {
    const x = ((2 * i) / segments - 1) * 0.155
    for (let j = 0; j < 2; j++) {
      const y = height + Math.abs(x) * slope + width * j
      const row = torsoProfile.findIndex((r) => r[0] >= y)
      const lo = torsoProfile[row - 1],
        hi = torsoProfile[row]
      const t = (y - lo[0]) / (hi[0] - lo[0])
      const rx = THREE.MathUtils.lerp(lo[2], hi[2], t)
      const rz = THREE.MathUtils.lerp(lo[3], hi[3], t)
      points.push(x, y, rz * Math.sqrt(1 - (x / rx) ** 2) + 0.004)
    }
    if (i > 0) {
      const k = 2 * i
      indices.push(k - 2, k, k + 1, k - 2, k + 1, k - 1)
    }
  }
  b.sheet(points, indices, surface)
}

// Sample a leather panel between seams, with folds converging at the two
// underarms and at the gathered waist. Creases are geometry, not a normal
// map, so the light catches the ridges as the torso turns.
function tailoredPanel(b: Batch, profile: Ring[], cloth: Surface, sleeve = false) {
  const points: number[] = [],
    index: number[] = [],
    tones: number[] = []
  const steps = sleeve ? 16 : 46,
    around = sleeve ? 16 : 44
  for (let row = 0; row <= steps; row++) {
    const y = THREE.MathUtils.lerp(profile[0][0], profile[profile.length - 1][0], row / steps)
    const hi =
      row === steps
        ? profile.length - 1
        : Math.max(
            1,
            profile.findIndex((p) => p[0] >= y),
          )
    const a = profile[hi - 1],
      c = profile[hi],
      t = (y - a[0]) / (c[0] - a[0])
    const rx = THREE.MathUtils.lerp(a[2], c[2], t),
      rz = THREE.MathUtils.lerp(a[3], c[3], t)
    for (let i = 0; i < around; i++) {
      const angle = (i * tau) / around,
        dx = Math.sin(angle),
        dz = Math.cos(angle)
      const x = dx * rx
      const gather = sleeve ? 0.74 : 0.42 + 0.62 * Math.exp(-((y - 0.18) ** 2) / 0.006)
      const crease = Math.sin(92 * y + 2 * Math.cos(angle * 3) + 5 * dx + 1.9 * Math.sin(52 * y - 3 * angle))
      const diagonal = Math.sin(59 * y - 42 * Math.abs(x + 0.012) + Math.cos(4 * angle))
      const fold = gather * (0.49 * crease + 0.51 * diagonal)
      const amount = fold * (sleeve ? 0.005 : 0.006)
      const pad = sleeve ? 0 : Math.max(0, dz) ** 9 * 0.036 * Math.exp(-((y - 0.405) ** 2) / 0.015)
      points.push(x + dx * amount, y, dz * (rz + amount) + pad)
      tones.push((0.94 + 0.16 * fold + 0.1 * diagonal) * (0.9 + 0.1 * Math.abs(dz)))
      if (row > 0) {
        const curr = row * around + i,
          next = row * around + ((i + 1) % around)
        index.push(curr - around, next - around, curr, curr, next - around, next)
      }
    }
  }
  b.sheet(points, index, cloth, tones)
}

function riderModel(b: Batch, police: boolean, role: number) {
  const d = b.detail
  const cloth = police ? ([0x1c2b44, 0.59, 0.02] as Surface) : jacket
  const hiVis: Surface = police ? [0xf2f599, 0.4, 0.04] : ivory
  b.oval([0, 0.002, 0.014], [0.174, 0.117, 0.14], leather)
  b.rod([0, 0.037, 0.013], [0, 0.095, 0.013], 0.157, trim, 0.148)
  b.bone = 1
  if (d && !police) tailoredPanel(b, torsoProfile, [jacket[0], 0.43, 0.04, 0, 2])
  else if (!police) b.shell(torsoProfile, [jacket[0], 0.42, 0.05, 0, 2], true, 1, 16)
  else {
    b.shell(torsoProfile, cloth, true, 1, d ? 28 : 16)
    backStripe(b, 0.294, 0.039, 0.36, hiVis)
    backStripe(b, 0.369, 0.039, 0.36, hiVis)
  }
  b.shell(
    [
      [0.025, 0, 0.163, 0.124],
      [0.071, 0, 0.163, 0.124],
      [0.09, 0, 0.158, 0.122],
    ],
    leather,
    true,
  )
  b.shell(
    [
      [0.538, 0, 0.108, 0.102],
      [0.574, 0, 0.11, 0.104],
      [0.641, 0, 0.085, 0.078],
    ],
    trim,
    true,
  )
  if (d) {
    for (const s of sides) {
      b.rod([s * 0.09, 0.53, 0.099], [s * 0.17, 0.482, 0.077], 0.003, seam)
      b.rod([s * 0.109, 0.193, 0.093], [s * 0.13, 0.27, 0.092], 0.003, seam)
      b.rod([s * 0.083, 0.12, -0.113], [s * 0.103, 0.373, -0.125], 0.004, seam)
      b.rod([s * 0.12, 0.274, 0.094], [s * 0.169, 0.349, 0.078], 0.004, seam)
      b.rod([s * 0.024, 0.078, 0.129], [s * 0.137, 0.08, 0.072], 0.003, alloy)
      b.rod([s * 0.023, 0.053, 0.126], [s * 0.14, 0.057, 0.063], 0.003, trim)
    }
    b.rod([0, 0.087, -0.124], [0, 0.391, -0.145], 0.007, trim)
    b.rod([0, 0.391, -0.145], [0, 0.559, -0.098], 0.007, trim)
  }

  b.bone = 2
  const helmet: Surface = police
    ? [0xe1e1d9, 0.22, 0.17]
    : d
      ? [0x363842, 0.22, 0.28, 0, 3]
      : [0x363842, 0.22, 0.38]
  b.shell(
    [
      [-0.153, -0.038, 0.106, 0.129],
      [-0.12, -0.029, 0.125, 0.169],
      [-0.052, -0.007, 0.141, 0.175],
      [0.016, 0, 0.146, 0.174],
      [0.084, 0.006, 0.137, 0.156],
      [0.133, 0.012, 0.107, 0.125],
      [0.163, 0.019, 0.061, 0.073],
      [0.172, 0.019, 0.013, 0.016],
    ],
    helmet,
    true,
    1,
    d ? 32 : 14,
  )
  b.shell(
    [
      [-0.153, -0.037, 0.107, 0.131],
      [-0.14, -0.037, 0.116, 0.15],
    ],
    rubber,
    true,
  )
  // The visor ends at the two pivots. A second full shell interferes with the
  // painted back of the helmet and shimmers while the camera moves.
  const screen: number[] = [],
    indices: number[] = []
  const n = d ? 24 : 10
  for (let i = 0; i <= n; i++) {
    const a = 1.29 * ((i * 2) / n - 1)
    const x = Math.sin(a),
      z = Math.cos(a)
    screen.push(
      0.154 * x,
      -0.021 - 0.044 * z,
      -0.019 - 0.19 * z,
      0.153 * x,
      0.037 + 0.031 * z,
      -0.015 - 0.18 * z,
    )
    if (i) {
      const m = i * 2
      indices.push(m - 2, m - 1, m, m - 1, m + 1, m)
    }
  }
  b.sheet(screen, indices, d ? [0x274052, 0.11, 0.42, 0, 5] : glass)
  b.shell(
    [
      [0.057, 0.003, 0.145, 0.171],
      [0.088, 0.008, 0.138, 0.159],
    ],
    police ? cloth : jacket,
    true,
    1,
  )
  if (d) {
    b.shell(
      [
        [0.092, 0.007, 0.138, 0.155],
        [0.103, 0.008, 0.131, 0.15],
      ],
      ivory,
      true,
      1,
    )
    b.box([0, -0.067, 0.161], [0.093, 0.03, 0.014], trim, 0.007, 0.14)
    b.box([0, -0.064, 0.169], [0.068, 0.007, 0.007], ivory)
    b.box([0, -0.106, -0.194], [0.072, 0.027, 0.014], trim, 0.005)
    // Rear aero lip follows the shell. Recesses sit under the overhang.
    b.shell(
      [
        [0.052, 0.017, 0.136, 0.165],
        [0.072, 0.032, 0.134, 0.168],
        [0.092, 0.019, 0.134, 0.156],
      ],
      trim,
      true,
      0.88,
    )
    b.shell(
      [
        [0.073, 0.031, 0.134, 0.168],
        [0.08, 0.03, 0.135, 0.167],
      ],
      jacket,
      true,
      0.88,
    )
    for (const j of [-1, 0, 1]) {
      b.rod([-0.046, 0.032 + j * 0.012, 0.179], [0.046, 0.032 + j * 0.012, 0.179], 0.0035, alloy)
    }
    for (const s of sides) {
      b.rod([s * 0.136, 0.001, -0.044], [s * 0.15, 0.001, -0.044], 0.031, trim)
      b.rod([s * 0.15, 0.001, -0.044], [s * 0.155, 0.001, -0.044], 0.014, alloy)
      b.rod([s * 0.085, 0.024, 0.147], [s * 0.115, 0.003, 0.101], 0.008, trim)
      b.rod([s * 0.064, 0.129, 0.119], [s * 0.074, 0.144, 0.064], 0.008, trim)
    }
  }

  for (let i = 0; i < 2; i++) {
    const side = sides[i]
    b.bone = 3 + i * 6
    // Upper arm. Limb geometry runs down its local -Y axis.
    b.oval([0, -0.014, 0], [0.089, 0.098, 0.109], police ? cloth : trim)
    if (d)
      tailoredPanel(
        b,
        [
          [-0.292, 0, 0.067, 0.067],
          [-0.155, 0, 0.081, 0.08],
          [-0.023, 0, 0.089, 0.094],
        ],
        [jacket[0], 0.42, 0.05, 0, 4],
        true,
      )
    else {
      b.rod([0, -0.292, 0], [0, -0.024, 0], 0.066, cloth, 0.089)
      b.rod([0, -0.147, 0], [0, -0.114, 0], 0.083, hiVis, 0.085)
    }
    if (d) {
      b.oval([side * 0.037, -0.012, 0], [0.063, 0.092, 0.109], ivory)
      b.oval([side * 0.05, -0.014, 0], [0.056, 0.079, 0.101], trim)
      b.oval([side * 0.069, -0.009, 0], [0.041, 0.062, 0.088], alloy)
      for (let j = 0; j < 3; j++)
        b.rod(
          [side * 0.102, -0.028 + j * 0.018, -0.028],
          [side * 0.105, -0.019 + j * 0.018, 0.034],
          0.004,
          trim,
        )
      b.rod([0, -0.239, 0], [0, -0.216, 0], 0.078, seam, 0.078)
    }

    b.bone++
    b.oval([0, 0, 0], [0.072, 0.069, 0.074], leather)
    if (d)
      tailoredPanel(
        b,
        [
          [-0.229, 0, 0.047, 0.047],
          [-0.103, 0, 0.065, 0.066],
          [-0.001, 0, 0.073, 0.073],
        ],
        cloth,
        true,
      )
    else b.rod([0, -0.229, 0], [0, -0.001, 0], 0.047, cloth, 0.073)
    b.rod([0, -0.269, 0], [0, -0.191, 0], 0.045, trim, 0.062)
    if (d) {
      b.rod([0, -0.172, 0], [0, -0.156, 0], 0.061, leather)
      b.rod([0, -0.234, 0], [0, -0.223, 0], 0.057, alloy)
      b.oval([0, 0.005, 0.038], [0.081, 0.083, 0.048], trim)
      b.oval([0, 0.009, 0.049], [0.061, 0.064, 0.044], alloy)
      b.rod([0, -0.105, 0], [0, -0.084, 0], 0.07, ivory, 0.072)
    }

    b.bone++
    b.oval([0, 0.008, 0], [0.058, 0.049, 0.066], trim)
    if (d) {
      b.oval([0, 0.044, -0.009], [0.045, 0.019, 0.037], alloy)
      for (let j = 0; j < 4; j++) {
        const x = 0.023 * (j - 1.5)
        b.rod([x, 0.028, -0.039], [x, -0.012, -0.058], 0.013, leather, 0.012, 7)
        b.rod([x, -0.012, -0.058], [x, -0.037, -0.026], 0.012, trim, 0.011, 7)
      }
      b.rod([-side * 0.045, 0.022, 0.021], [-side * 0.056, -0.018, -0.029], 0.018, leather)
    }

    b.bone++
    b.rod([0, -0.419, 0], [0, 0.003, 0], 0.081, leather, 0.11)
    b.oval([0, -0.031, 0], [0.108, 0.131, 0.114], leather)
    if (d) {
      b.oval([side * 0.079, -0.257, 0], [0.025, 0.128, 0.062], cloth)
      b.oval([side * 0.067, -0.162, -0.021], [0.045, 0.114, 0.081], trim)
      b.rod([side * 0.104, -0.035, 0.029], [side * 0.088, -0.37, 0.02], 0.004, alloy)
      for (let j = 0; j < 4; j++) {
        const y = -0.278 - 0.025 * j
        b.rod([0, y, 0], [0, y + 0.014, 0], 0.091, trim, 0.098)
      }
    }

    b.bone++
    b.oval([0, -0.012, -0.015], [0.087, 0.094, 0.088], leather)
    b.rod([0, -0.43, 0], [0, 0, 0], 0.053, leather, 0.081)
    b.rod([0, -0.411, 0], [0, -0.18, 0], 0.059, trim, 0.086)
    if (d) {
      b.rod([0, -0.34, 0], [0, -0.31, 0], 0.069, cloth, 0.072)
      b.rod([0, -0.283, 0], [0, -0.269, 0], 0.074, ivory, 0.075)
      b.oval([0, -0.041, -0.066], [0.075, 0.104, 0.052], alloy)
      b.rod([0, -0.21, 0], [0, -0.192, 0], 0.087, alloy)
      for (let j = 0; j < 3; j++) {
        const y = -0.285 - j * 0.052
        b.rod([0, y, 0], [0, y + 0.012, 0], 0.076 - j * 0.005, leather)
        b.box([side * (0.069 - j * 0.005), y + 0.005, 0], [0.012, 0.023, 0.045], steel)
      }
    }

    b.bone++
    b.box([0, -0.077, -0.058], [0.132, 0.045, 0.281], rubber, d ? 0.022 : 0)
    b.oval([0, -0.023, -0.06], [0.069, 0.065, 0.149], trim)
    b.oval([0, 0.001, 0.012], [0.063, 0.095, 0.071], leather)
    if (d) {
      b.box([0, -0.057, 0.071], [0.112, 0.019, 0.022], alloy, 0.006)
      b.oval([0, -0.03, -0.148], [0.067, 0.044, 0.061], leather)
      for (let j = 0; j < 6; j++) b.box([0, -0.098, 0.057 - 0.046 * j], [0.117, 0.008, 0.014], trim)
    }
  }
  if (!police) pilotKit(b, role)
  b.bone = 15
  // Arcade gear is skinned to the existing bonus joint.
  if (role === 1) {
    b.rod([0, -0.09, 0], [0, 0.68, 0], 0.032, [0xf2b468, 0.54, 0.12], 0.075)
    b.rod([0, 0.38, 0], [0, 0.46, 0], 0.068, [0xe43324, 0.41, 0.1], 0.071)
    b.oval([0, 0.675, 0], [0.075, 0.04, 0.075], ivory)
    return
  }
  if (role === 2) {
    b.rod([0, -0.1, 0], [0, 0.61, 0], 0.054, trim)
    for (const h of [0.15, 0.34, 0.47, 0.6])
      b.rod([0, h, 0], [0, h + 0.045, 0], 0.062, [0x23deff, 0.22, 0.2, 2])
    return
  }
  if (role === 3) {
    b.box([0, 0.22, 0], [0.082, 0.62, 0.043], alloy)
    b.add(
      new THREE.TorusGeometry(0.11, 0.044, 5, 12, Math.PI * 1.46).rotateZ(2.42).translate(0, 0.56, 0),
      alloy,
    )
    return
  }
  if (role === 4) {
    for (let i = 0; i < 10; i++)
      b.add(
        new THREE.TorusGeometry(0.05, 0.016, 5, 10)
          .scale(0.81, 1.38, 1)
          .rotateY(i % 2 ? 1.27 : 0)
          .translate(Math.sin(i * 0.55) * 0.055, i * 0.085, 0),
        [0xb8a1ff, 0.28, 0.65, 0.32],
      )
    return
  }
  const highlight: Surface = [0xffad29, 0.2, 0.1, 1.6]
  const amber: Surface = [0xa8430c, 0.34, 0.7, 0.3]
  b.rod([0, -0.08, 0], [0, 0.44, 0], 0.029, amber, 0.041, 8)
  b.rod([0, 0.12, 0], [0, 0.16, 0], 0.046, highlight, 0.046, 8)
  b.add(new THREE.IcosahedronGeometry(0.156, 1).translate(0, 0.49, 0), amber)
  b.add(new THREE.TorusGeometry(0.151, 0.014, 4, 12).translate(0, 0.49, 0), highlight)
  for (let j = 0; j < 8; j++) {
    const a = (j * tau) / 8
    b.add(
      new THREE.OctahedronGeometry(0.057)
        .scale(0.77, 1.69, 0.77)
        .rotateZ(-a)
        .translate(0.148 * Math.sin(a), 0.49 + 0.148 * Math.cos(a), 0),
      highlight,
    )
  }
}

export function createRider(color: number, detail: boolean, police = false, slot = 0, role = 0): THREE.Group {
  const rider = model('rider-' + detail + '-' + police + '-' + role, color, detail, 16, (b) =>
    riderModel(b, police, role),
  )
  if (detail && !police) riderFinish((rider.children[0] as THREE.Mesh).material as THREE.MeshStandardMaterial)
  if (!detail && !police)
    gridFinish((rider.children[0] as THREE.Mesh).material as THREE.MeshStandardMaterial, slot)
  rider.userData.gear = role > 0
  rider.userData.role = role
  poseRider(rider, 'ride', '', 0, 0, 0, 0)
  return rider
}

const root = new THREE.Vector3(),
  a = new THREE.Vector3(),
  c = new THREE.Vector3()
const dir = new THREE.Vector3(),
  joint = new THREE.Vector3(),
  bend = new THREE.Vector3()

function placeSegment(bone: THREE.Bone, start: THREE.Vector3, end: THREE.Vector3, length: number) {
  bone.position.copy(start)
  dir.subVectors(end, start)
  bone.scale.y = dir.length() / length
  bone.quaternion.setFromUnitVectors(down, dir.normalize())
}

// Two-link inverse kinematics with a pole vector. Pin the end to a grip or
// footrest, and allow a small stretch at extreme reaches rather than popping.
function chain(
  bones: THREE.Bone[],
  i: number,
  upper: number,
  lower: number,
  x: number,
  y: number,
  z: number,
) {
  dir.subVectors(c, a)
  const l = Math.max(0.001, dir.length())
  dir.multiplyScalar(1 / l)
  bend.set(x, y, z)
  bend.addScaledVector(dir, -bend.dot(dir)).normalize()
  const along = (upper * upper - lower * lower + l * l) / (2 * l)
  joint
    .copy(a)
    .addScaledVector(dir, along)
    .addScaledVector(bend, Math.sqrt(Math.max(0, upper * upper - along * along)))
  placeSegment(bones[i], a, joint, upper)
  placeSegment(bones[i + 1], joint, c, lower)
  bones[i + 2].position.copy(c)
}

export function solveLimb(
  bones: THREE.Bone[],
  index: number,
  start: THREE.Vector3,
  end: THREE.Vector3,
  pole: THREE.Vector3,
  leg: boolean,
) {
  a.copy(start)
  c.copy(end)
  chain(bones, index, leg ? 0.419 : 0.292, leg ? 0.43 : 0.269, pole.x, pole.y, pole.z)
}

// The scene rotates around the pelvis, not the feet. Release the controls,
// curl into the roll, then brace on the palms and come up on one knee.
const fallPivot = 0.9
function poseFall(bones: THREE.Bone[], p: number, lean: number, speed: number) {
  const { smoothstep, lerp } = THREE.MathUtils
  const toss = smoothstep(p, 0, 0.135)
  const curl = smoothstep(p, 0.135, 0.33)
  const brace = smoothstep(p, 0.395, 0.58)
  const slide = smoothstep(p, 0.565, 0.75)
  const kneel = smoothstep(p, 0.75, 0.885)
  const stand = smoothstep(p, 0.87, 1)
  const impact = smoothstep(p, 0.539, 0.58) * (1 - smoothstep(p, 0.58, 0.686))
  const direction = Math.sign(lean) || 1
  const tuck = curl - brace
  const flat = brace - kneel
  const tilt =
    lerp(-0.68 - 0.26 * Math.min(1, Math.abs(speed) / 26), -0.08, toss) -
    0.79 * tuck +
    0.17 * flat -
    0.09 * impact -
    0.47 * kneel +
    0.485 * stand
  root.set(0, fallPivot, 0.208 * (1 - toss))
  bones[0].position.copy(root)
  bones[1].position.copy(root)
  bones[1].rotation.set(tilt, direction * 0.21 * (toss - brace), -direction * 0.17 * (toss - curl))
  bones[2].position.set(0, 0.701, -0.019).applyQuaternion(bones[1].quaternion).add(root)
  bones[2].rotation.set(
    0.11 + tilt * 0.3 - 0.51 * tuck + 0.19 * flat,
    direction * (0.27 * (toss - brace) + 0.95 * flat),
    -direction * 0.15 * (toss - brace),
  )
  bones[15].scale.setScalar(0.00001)
  for (let i = 0; i < 2; i++) {
    const s = sides[i]
    const lead = s * direction
    const base = 3 + i * 6
    a.set(s * 0.2, 0.466, 0)
      .applyQuaternion(bones[1].quaternion)
      .add(root)
    c.set(s * 0.307, 0.936, -0.378)
      .lerp(joint.set(s * 0.477, 0.11 + lead * 0.141, 0.04 - lead * 0.139).add(a), toss)
      .lerp(joint.set(-s * 0.058, 0.24 + lead * 0.037, -0.301).add(a), curl)
      .lerp(joint.set(s * (0.54 - 0.168 * slide), a.y + 0.217 + lead * 0.121 - 0.386 * slide, -0.158), brace)
      .lerp(joint.set(s * 0.306, 0.964, -0.554), kneel)
      .lerp(joint.set(s * 0.224, 0.846, -0.133), stand)
    chain(bones, base, 0.292, 0.269, s * (0.59 + 0.44 * flat), -0.66 + 0.56 * flat, 1 - 1.39 * tuck)
    bones[base + 2].rotation.set(-0.17 - 0.34 * toss + 1.85 * flat, -s * (0.78 * tuck + 0.32 * flat), 0)

    a.set(root.x + s * 0.116, root.y, root.z)
    c.set(s * 0.224, 0.37, 0.246)
      .lerp(joint.set(s * (0.347 + lead * 0.083), 0.267 + lead * 0.09, 0.13 - lead * 0.17), toss)
      .lerp(joint.set(s * 0.205, 0.695 + lead * 0.056, -0.151 + lead * 0.088), curl)
      .lerp(joint.set(s * 0.299, 0.105 + lead * 0.013, 0.084 + lead * 0.092 * (1 - slide)), brace)
      .lerp(joint.set(s * 0.187, 0.321 + lead * 0.092, -0.019 - lead * 0.317), kneel)
      .lerp(joint.set(s * 0.118, 0.066, 0), stand)
    chain(bones, base + 3, 0.419, 0.43, s * (0.28 + 0.48 * flat - 0.2 * stand), 0.53 * tuck, -1)
    bones[base + 5].rotation.set(-0.27 * (1 - stand) - 0.61 * tuck, -s * (0.095 + 0.46 * flat), 0)
  }
}

const inverse = new THREE.Quaternion()
const support = [0.186, 0.16, 0.181, 0.111, 0.093, 0.063, 0.123, 0.116, 0.094]

// Minimum pelvis height above the tangent road plane after pose and rotation.
// Check joint spheres and boot tips, without skinning vertices on the CPU.
export function fallGround(rider: THREE.Group, roadPitch = 0, roadYaw = 0): number {
  const bones: THREE.Bone[] = rider.userData.joints
  const slope = Math.sin(roadPitch)
  const vertical = Math.cos(roadPitch)
  dir
    .set(slope * Math.sin(roadYaw), vertical, slope * Math.cos(roadYaw))
    .applyQuaternion(inverse.copy(rider.quaternion).invert())
  let bottom = Infinity
  for (let i = 0; i < 15; i++) {
    const bone = bones[i]
    const center = bone.position.dot(dir)
    bottom = Math.min(bottom, center - support[i < 9 ? i : i - 6])
    if (i === 2) {
      c.set(0, 0, 0.036).applyQuaternion(bone.quaternion)
      bottom = Math.min(bottom, center - 0.181 - Math.abs(c.dot(dir)))
    } else if (i === 8 || i === 14) {
      // Project the flat sole so the feet stay planted as the rider stands.
      c.copy(dir).applyQuaternion(inverse.copy(bone.quaternion).invert())
      const sole = center - 0.077 * c.y - 0.058 * c.z
      bottom = Math.min(
        bottom,
        center - 0.03 * c.y - 0.148 * c.z - 0.064,
        sole - 0.066 * Math.abs(c.x) - 0.025 * Math.abs(c.y) - 0.1405 * Math.abs(c.z),
      )
    }
  }
  return (fallPivot * dir.y - bottom) / vertical
}

// Metres from one left heel strike to the next. Advance phase from distance
// travelled so a change of running speed does not reset the planted foot.
export function onFootStride(speed: number): number {
  return Math.min(4.28, 0.82 + 0.46 * Math.max(0, speed))
}

export function poseOnFoot(
  rider: THREE.Group,
  stridePhase: number,
  speed: number,
  turn: number,
  effort: number,
  settle: number,
): void {
  const { smoothstep, clamp, lerp } = THREE.MathUtils
  const bones: THREE.Bone[] = rider.userData.joints
  bones[0].quaternion.identity()
  const move = clamp(effort, 0, 1)
  const run = smoothstep(speed, 1.7, 3.65)
  const sprint = smoothstep(speed, 3.65, 7.5)
  const bank = clamp(turn, -1, 1) * move
  const recovery = 1 - smoothstep(settle, 0, 1)
  const clock = performance.now() * 0.001 + rider.id
  const breath = (1 - move) * Math.sin(clock * 2.38)
  const idle = (1 - move) * Math.sin(clock * 1.09)
  const length = onFootStride(speed)
  const stance = Math.min(0.595, (0.825 + 0.066 * run + 0.032 * sprint) / length)
  const strike = 0.439 - 0.096 * run + 0.017 * sprint
  const supportSide = Math.cos(stridePhase - Math.PI * stance)
  const advance = Math.cos(stridePhase + 0.61 * run)
  const hipStep = move * advance * (0.017 + 0.022 * run)
  const hipDrop = move * supportSide * 0.014
  // A walking pelvis peaks over the supporting leg. A running pelvis dips
  // there under load, then rebounds during the airborne part of the step.
  const bob = Math.cos(2 * (stridePhase - Math.PI * stance)) * (0.021 - 0.065 * run)
  root.set(
    0.018 * idle - move * supportSide * (0.041 - 0.024 * run) + 0.053 * bank,
    lerp(0.932, 0.907 - 0.044 * run + bob, move) + 0.004 * breath - 0.034 * recovery,
    0,
  )
  // Solve both sole contacts first. During stance the boot travels back
  // exactly one metre per metre of road travel, rolling from heel to toe.
  for (let i = 0; i < 2; i++) {
    const s = sides[i]
    const foot = bones[8 + 6 * i]
    const phase = stridePhase / tau + 0.5 * i
    const t = phase - Math.floor(phase)
    const contact = Math.min(1, t / stance)
    const swing = Math.max(0, (t - stance) / (1 - stance))
    const lift = Math.sin(Math.PI * swing)
    const heel = 0.19 - 0.105 * run - 0.04 * sprint
    const toe = 0.54 + 0.38 * run
    const pitch =
      move *
      (heel * (1 - smoothstep(contact, 0, 0.25)) -
        toe * smoothstep(contact, 0.53, 1) +
        (heel + toe) * smoothstep(swing, 0.3, 0.84) -
        (0.19 + 0.28 * run) * Math.sin(Math.PI * Math.min(1, swing / 0.59)) ** 2)
    const pivot = pitch < 0 ? -0.1985 : 0.0825
    const sin = Math.sin(pitch),
      cos = Math.cos(pitch)
    const heelLift = Math.sin(Math.PI * Math.min(1, swing / 0.5)) ** 2
    const extension = smoothstep(swing, 0.56, 0.81) * (1 - smoothstep(swing, 0.84, 1))
    const clearance =
      lift * lift * (0.059 + 0.284 * run + 0.067 * sprint) * (1 + 0.58 * Math.cos(Math.PI * swing)) +
      0.128 * run * heelLift +
      (0.012 + 0.071 * run + 0.036 * sprint) * extension
    // Match ground velocity at both ends of the swing. Fold the heel high
    // behind, then bring the knee through before extending the lower leg.
    const reach = length * (t - stance * strike - smoothstep(swing, 0, 1))
    const fold = Math.max(0, length - 2) * 0.74 * swing ** 3 * (1 - swing) * smoothstep(1 - swing, 0, 0.054)
    foot.position.set(
      s * (0.118 - move * (0.029 + 0.034 * run - 0.027 * lift)) + bank * 0.018,
      0.102 * cos + pivot * sin + move * clearance,
      move * (reach + fold) + pivot * (1 - cos) + 0.102 * sin,
    )
    foot.rotation.set(pitch, -s * (0.095 - 0.067 * move), 0)
    const dx = root.x + s * 0.116 - foot.position.x
    const dz = s * hipStep - foot.position.z
    root.y = Math.min(
      root.y,
      foot.position.y + s * hipDrop + Math.sqrt(Math.max(0, 0.847 ** 2 - dx * dx - dz * dz)),
    )
  }
  bones[0].position.copy(root)
  bones[1].position.copy(root)
  const tilt =
    -0.066 -
    move * (0.043 + 0.118 * run + 0.069 * sprint + 0.016 * Math.cos(2 * stridePhase)) -
    0.16 * recovery +
    0.011 * breath
  const twist = move * advance * (0.126 + 0.151 * run) - 0.18 * bank + 0.017 * idle
  const roll = 0.037 * move * supportSide - 0.226 * bank + 0.018 * idle
  bones[1].rotation.set(tilt, twist, roll)
  bones[2].position.set(0, 0.701, -0.019).applyQuaternion(bones[1].quaternion).add(root)
  bones[2].rotation.set(
    0.061 + 0.28 * tilt - 0.14 * recovery,
    0.18 * twist - 0.34 * bank + 0.052 * idle,
    0.37 * roll,
  )
  bones[15].scale.setScalar(0.00001)
  const armBeat = Math.cos(stridePhase + 0.32 * run - 0.16)
  for (let i = 0; i < 2; i++) {
    const s = sides[i]
    const base = 3 + i * 6
    a.set(root.x + s * 0.116, root.y - s * hipDrop, s * hipStep)
    c.copy(bones[base + 5].position)
    chain(bones, base + 3, 0.419, 0.43, s * (0.091 - 0.06 * move) + bank * 0.09, 0, -1)

    // Shoulder and opposite hip lead together. Swing the upper arm and let
    // the bent forearm follow through, bringing the fist in toward the chest.
    const lead = s * armBeat
    const upper = -0.085 + move * (lead * (0.39 + 0.47 * run) - 0.11 - 0.14 * run) + 0.035 * breath
    const lower = upper + 0.276 + move * (0.12 + run * (1.06 + 0.11 * lead)) + 0.27 * recovery
    const elbowX = s * (0.048 + 0.021 * move + 0.04 * recovery)
    const handX = -s * (0.019 + move * (0.033 + 0.055 * run * (1 + lead)))
    const elbowLen = Math.sqrt(0.292 ** 2 - elbowX * elbowX)
    const handLen = Math.sqrt(0.269 ** 2 - handX * handX)
    a.set(s * 0.2, 0.466, 0)
      .applyQuaternion(bones[1].quaternion)
      .add(root)
    joint.set(elbowX, -elbowLen * Math.cos(upper), -elbowLen * Math.sin(upper)).add(a)
    c.set(handX, -handLen * Math.cos(lower), -handLen * Math.sin(lower)).add(joint)
    placeSegment(bones[base], a, joint, 0.292)
    placeSegment(bones[base + 1], joint, c, 0.269)
    bones[base + 2].position.copy(c)
    bones[base + 2].rotation.set(lower - 1.24, s * 0.2, s * (0.23 + 0.48 * move))
  }
}

// Keep permanent gear on the torso when both hands are needed for recovery.
export function carryGear(rider: THREE.Group) {
  if (!rider.userData.gear) return
  const bones: THREE.Bone[] = rider.userData.joints
  const torso = bones[1],
    gear = bones[15]
  gear.position.set(-0.18, 0.035, 0.21).applyQuaternion(torso.quaternion).add(torso.position)
  gear.quaternion.copy(torso.quaternion)
  gear.rotateZ(-0.63)
  gear.scale.setScalar(1)
}

export function poseRider(
  rider: THREE.Group,
  mode: string,
  action: string,
  side: number,
  phase: number,
  time: number,
  speed: number,
  lean = 0,
  recoil = 0,
) {
  const bones: THREE.Bone[] = rider.userData.joints
  const p = THREE.MathUtils.clamp(phase, 0, 1)
  bones[0].quaternion.identity()
  if (mode === 'fall') {
    poseFall(bones, p, lean, speed)
    carryGear(rider)
    return
  }
  const riding = mode === 'ride' || mode === 'finish'
  // The simulation uses road +X for the right side. Keep the rider's local
  // side even when the camera looks back. Raise the limb first, extend at
  // the first contact tick, then fold it back before lowering it to the bike.
  const attacking = riding && !!action && !!side
  const kick = action === 'kick'
  const item = action === 'item'
  const role = item ? rider.userData.role : 0
  const contact = kick ? 4 / 17 : item ? [4 / 19, 4 / 18, 2 / 12, 6 / 21, 5 / 20][role] : 2 / 12
  const release = kick ? 9 / 17 : item ? [10 / 19, 9 / 18, 5 / 12, 11 / 21, 11 / 20][role] : 6 / 12
  const raised = attacking
    ? THREE.MathUtils.smoothstep(p, 0, contact * 0.58) * (1 - THREE.MathUtils.smoothstep(p, release, 0.98))
    : 0
  const swing = attacking
    ? THREE.MathUtils.smoothstep(p, 0, contact) * (1 - THREE.MathUtils.smoothstep(p, release - 0.05, 0.86))
    : 0
  const sweep = attacking ? THREE.MathUtils.smoothstep(p, contact * 0.65, release + 0.06) : 0
  const turn = side * (0.4 * raised + 0.6 * swing)
  const bob = riding ? Math.sin(time * 23) * 0.0018 + Math.sin(time * 3.8) * 0.004 : 0
  const tilt = riding
    ? -0.68 -
      0.26 * Math.min(1, Math.abs(speed) / 60) +
      (kick ? 0.085 : 0.174) * raised +
      0.23 * Math.abs(recoil)
    : -0.065
  const hang = riding ? lean * Math.min(1, speed / 19) * (1 - 0.85 * raised) : 0
  root.set(0.049 * hang + 0.063 * turn, (riding ? 0.881 : 0.936) + bob, riding ? 0.208 : 0)
  bones[0].position.copy(root)
  bones[1].position.copy(root)
  bones[1].rotation.set(
    tilt,
    -turn * (kick ? 0.16 : 0.32),
    -turn * (kick ? 0.025 : 0.27) - 0.09 * hang - recoil * 0.39,
  )
  bones[2].position.set(0, 0.701, -0.019).applyQuaternion(bones[1].quaternion).add(root)
  bones[2].rotation.set(0.11 + tilt * 0.3, -turn * 0.69 - 0.21 * hang, riding ? turn * 0.08 + 0.27 * hang : 0)
  bones[15].scale.setScalar(0.00001)
  // Keep the last active hand between swings, leaving the other free to punch.
  const carrySide = item ? side : action === 'punch' ? -side : (rider.userData.carrySide ?? 1)
  rider.userData.carrySide = carrySide
  for (let i = 0; i < 2; i++) {
    const s = sides[i],
      base = 3 + i * 6
    const hand = side === s && !kick ? raised : 0
    const boot = side === s && kick ? raised : 0
    a.set(s * 0.2, 0.466, 0)
      .applyQuaternion(bones[1].quaternion)
      .add(root)
    if (riding) {
      c.set(s * 0.307, 0.936, -0.378)
      if (hand) {
        // Aim from the rotated shoulder and compensate for the bike's roll.
        // A bent elbow carries the glove up and back on the return stroke.
        const arc =
          role === 1
            ? 0.16
            : role === 2
              ? 0.04
              : role === 3
                ? 0.98 - sweep * 1.14
                : role === 4
                  ? 0.17 + 0.26 * Math.sin(sweep * tau)
                  : item
                    ? 0.47 - sweep * 0.54
                    : 0.16 - sweep * 0.18
        const elevation = arc + s * lean * 0.37
        c.x = THREE.MathUtils.lerp(c.x, a.x + s * 0.548 * Math.cos(elevation), swing)
        c.y = THREE.MathUtils.lerp(c.y, a.y + 0.548 * Math.sin(elevation), swing) + 0.25 * (hand - swing)
        c.z =
          THREE.MathUtils.lerp(
            c.z,
            a.z +
              (role === 1 ? 0.3 - 0.62 * sweep : role === 4 ? -0.24 + 0.46 * sweep : 0.086 - sweep * 0.146),
            swing,
          ) +
          0.19 * (hand - swing)
      }
    } else c.set(s * 0.235, 1.663, -0.048)
    chain(bones, base, 0.292, 0.269, s * (0.59 + 0.41 * hand), -0.66 + 0.55 * hand, 1)
    bones[base + 2].rotation.set(riding ? -0.17 + 0.14 * hand : -0.51, -s * hand * 1.39, s * hand * 0.16)
    const permanent = rider.userData.gear && s === carrySide
    if (permanent || (hand && item)) {
      const reach = item ? swing : 0
      const rest = permanent ? 0.59 : 0.16
      const tilt =
        role === 1
          ? 1.48
          : role === 2
            ? 1.52 + 0.13 * Math.sin(sweep * tau)
            : role === 3
              ? 0.47 + 1.6 * sweep
              : role === 4
                ? 1.55 - 0.28 * Math.sin(sweep * tau)
                : 1.14 + 0.82 * sweep
      const angle = THREE.MathUtils.lerp(rest, tilt - 0.36 * s * lean, reach)
      bones[15].position.copy(c)
      const twist = role === 1 ? (sweep - 0.5) * 1.76 : role === 4 ? (0.5 - sweep) * 2 : 0
      bones[15].rotation.set(permanent ? 0.31 * (1 - reach) : 0, s * twist * reach, -s * angle)
      bones[15].scale.setScalar(permanent ? 1 : Math.min(1, hand * 1.6))
    }

    a.set(root.x + s * 0.116, root.y, root.z)
    if (riding) {
      c.set(s * 0.224, 0.37, 0.246)
      if (boot) {
        const elevation = 0.185 + s * lean * 0.43 - sweep * 0.126
        c.x = THREE.MathUtils.lerp(c.x, a.x + s * 0.83 * Math.cos(elevation), swing)
        c.y = THREE.MathUtils.lerp(c.y, a.y + 0.83 * Math.sin(elevation), swing) + 0.35 * (boot - swing)
        c.z -= boot * 0.183 - swing * 0.039
      }
    } else c.set(s * 0.118, 0.102, 0)
    chain(
      bones,
      base + 3,
      0.419,
      0.43,
      s * (riding ? 0.28 + 0.42 * Math.max(0, s * hang) + 0.59 * boot : 0.08),
      0,
      -1,
    )
    bones[base + 5].rotation.set(
      riding ? -0.27 + 0.38 * boot : 0,
      -s * (0.095 + 1.22 * boot),
      s * 0.16 * boot,
    )
  }
}

function trafficBody(b: Batch, van: boolean, truck: boolean, patrol = false) {
  const width = truck ? 1.21 : van ? 1 : 0.92
  const length = truck ? 3.65 : van ? 2.5 : 2.275
  const wheel = truck ? 0.478 : van ? 0.369 : 0.325
  const cab = truck ? -2.43 : 0
  const h = truck ? 1.16 : van ? 1.04 : 0.91
  const f = -length,
    r = length
  const cabinEnd = truck ? -1.32 : r
  const panels: Surface = [0xa5a59e, 0.58, 0.12]
  const windshield: Surface = [0x2b3943, 0.155, 0.36]
  // Rounded beltline and tapered roof. The glass volume nests inside the
  // door skins, leaving the pillars as independent visible pieces.
  b.box([0, wheel - 0.031, 0], [width * 1.52, 0.293, 2 * length - 0.26], rubber)
  if (truck) {
    b.box([0, 2.158, 1.158], [2.405, 2.532, 4.89], panels, 0.055)
    b.box([0, 1.113, cab], [2.231, 1.359, 2.297], paint, 0.092)
    b.box([0, 2.134, cab + 0.052], [2.204, 1.254, 2.127], paint, 0.11)
    b.box([0, 2.167, -3.448], [2.049, 0.807, 0.167], windshield, 0.074, 0.094)
    b.box([0, 2.677, -3.428], [2.207, 0.111, 0.29], trim)
    b.box([0, 1.123, -3.583], [1.528, 0.674, 0.078], trim)
    for (let i = 0; i < 4; i++) b.box([0, 0.886 + i * 0.154, -3.638], [1.437, 0.043, 0.02], alloy)
    b.box([0, 2.177, 3.605], [0.036, 2.435, 0.038], trim)
    for (const y of [0.899, 3.382]) b.box([0, y, 1.158], [2.42, 0.075, 4.929], steel)
  } else {
    b.shell(
      [
        [f, 0.54, width * 0.78, 0.212],
        [f + 0.129, 0.56, width * 0.956, 0.291],
        [f + 0.71, 0.602, width, 0.326],
        [0.047, 0.614, width, 0.339],
        [r - 0.319, 0.621, width, 0.335],
        [r - 0.035, 0.633, width * 0.953, 0.308],
        [r, 0.629, width * 0.871, 0.254],
      ],
      paint,
      false,
      0.36,
      16,
    )
    const roof = van ? 2.31 : 1.43
    const frontGlass = van ? -1.702 : -0.642
    const rearGlass = van ? 2.33 : 1.014
    const sillFront = van ? -2.124 : -1.226
    const sillRear = van ? 2.423 : 1.729
    b.shell(
      [
        [sillFront, 0.864, width * 0.863, 0.027],
        [frontGlass, (roof + 0.862) / 2, width * 0.933, (roof - 0.862) / 2],
        [rearGlass - 0.273, (roof + 0.9) / 2, width * 0.937, (roof - 0.9) / 2],
        [rearGlass, (roof + 0.879) / 2, width * 0.906, (roof - 0.879) / 2 - 0.034],
        [sillRear, 0.923, width * 0.839, 0.036],
      ],
      windshield,
      false,
      van ? 0.3 : 0.46,
      16,
    )
    b.box(
      [0, roof - 0.021, (rearGlass + frontGlass) / 2],
      [width * 1.571, 0.123, rearGlass - frontGlass + 0.164],
      patrol ? enamel : paint,
      0.061,
    )
    b.box([0, 0.583, f + 0.004], [width * 0.91, 0.215, 0.044], trim)
    b.box([0, 0.604, f - 0.021], [width * 0.889, 0.026, 0.015], steel)
    for (const s of sides) {
      b.rod(
        [s * width * 0.864, 0.873, sillFront],
        [s * width * 0.752, roof - 0.039, frontGlass],
        0.055,
        paint,
      )
      b.rod(
        [s * width * 0.879, 0.89, sillRear],
        [s * width * 0.747, roof - 0.055, rearGlass],
        0.114,
        paint,
        0.079,
      )
      b.rod(
        [s * width * 0.926, 0.915, van ? -0.565 : 0.156],
        [s * width * 0.762, roof - 0.035, van ? -0.542 : 0.208],
        0.043,
        trim,
      )
      if (van) {
        b.box([s * 0.917, 1.536, 1], [0.132, 1.44, 2.858], paint, 0.043)
        b.box([s * 0.48, 1.537, 2.412], [0.932, 1.706, 0.115], paint)
        b.box([s * 0.452, 1.651, 2.477], [0.754, 0.713, 0.034], glass)
      }
    }
  }
  const centers = truck ? [-2.456, 1.72, 2.828] : van ? [-1.568, 1.58] : [-1.395, 1.365]
  for (const s of sides) {
    const x = s * width
    for (const z of centers) {
      const drum = (outer: number, inner: number, size: number, surface: Surface) => {
        b.rod(
          [s * (width - inner), wheel, z],
          [s * (width + outer), wheel, z],
          wheel * size,
          surface,
          wheel * size,
          12,
        )
      }
      drum(0.023, 0.191, 1, rubber)
      drum(0.03, 0, 0.62, alloy)
      drum(0.039, 0, 0.443, steel)
      drum(0.056, 0, 0.22, trim)
    }
    const lampX = s * width * (truck ? 0.755 : 0.675)
    const lampY = truck ? 0.692 : 0.666
    b.box([lampX, lampY, f + 0.018], [width * 0.441, truck ? 0.252 : 0.192, 0.117], trim)
    b.box([lampX, lampY, f - 0.023], [width * 0.391, truck ? 0.196 : 0.142, 0.059], headlamp)
    b.rod(
      [lampX, lampY, f - 0.041],
      [lampX, lampY, f - 0.064],
      truck ? 0.092 : 0.068,
      [0xffedd1, 0.12, 0.16, -4],
      truck ? 0.079 : 0.057,
      8,
    )
    if (truck) b.box([x * 0.792, 2.657, -3.585], [0.087, 0.041, 0.03], amber)
    b.box([s * width * 0.907, 0.674, f + 0.078], [0.061, 0.124, 0.066], amber)
    b.box([lampX, truck ? 0.683 : 0.771, r - 0.021], [width * 0.361, 0.144, 0.107], tail)
    b.box([lampX, truck ? 0.664 : 0.751, r + 0.036], [width * 0.174, 0.029, 0.012], ivory)
    const mirrorZ = truck ? -3.405 : van ? -1.616 : -0.753
    b.rod([x * 0.85, h + 0.041, mirrorZ], [x * 1.091, h + (truck ? 0.677 : 0.092), mirrorZ], 0.026, trim)
    b.box([x * 1.105, h + (truck ? 0.791 : 0.113), mirrorZ], [0.202, truck ? 0.366 : 0.104, 0.127], trim)
    b.box(
      [x * 1.105, h + (truck ? 0.793 : 0.115), mirrorZ + 0.065],
      [0.159, truck ? 0.331 : 0.074, 0.012],
      steel,
    )
    if (truck) {
      b.box([x * 0.911, 2.119, cab - 0.163], [0.044, 0.762, 1.287], windshield)
      b.box([x * 0.958, 0.685, cab + 0.418], [0.171, 0.113, 0.752], steel)
      for (let j = 0; j < 13; j++) b.box([x * 0.997, 2.153, -1.186 + j * 0.38], [0.023, 2.399, 0.043], steel)
      b.box([x * 0.503, 2.119, 3.616], [0.038, 2.316, 0.039], steel)
      b.box([x * 0.953, 0.806, 1.11], [0.047, 0.12, 4.608], trim)
    } else {
      b.box([x, 0.787, van ? -0.688 : -0.053], [0.029, 0.032, 0.159], alloy)
      b.box([x, 0.789, 1.061], [0.029, 0.032, 0.158], alloy)
      b.box([x, 0.6, 0.142], [0.015, 0.551, 0.016], trim)
    }
  }
  for (const end of sides) {
    b.box([0, truck ? 0.495 : 0.349, end * (length - 0.061)], [width * 1.862, 0.133, 0.153], trim)
    b.box([0, truck ? 0.503 : end > 0 ? 0.659 : 0.437, end * (length + 0.028)], [0.417, 0.107, 0.027], ivory)
  }
}

export function createCar(kind: string, color: number): THREE.Group {
  const truck = kind === 'truck',
    van = kind === 'van'
  return model(truck ? 'truck' : van ? 'van' : 'car', color, false, 0, (b) => trafficBody(b, van, truck))
}

// Same wheelbase, glass and lamps as the sedan. The livery and beacon lenses
// are baked into its one mesh, including the grille and rear repeaters.
export function createPatrol(): THREE.Group {
  return model('patrol-sedan', 0x080f1e, false, 0, (b) => {
    trafficBody(b, false, false, true)
    const gold: Surface = [0xffae24, 0.32, 0.21, 0.17]
    const red: Surface = [0xff1122, 0.19, 0.11, -2]
    const blue: Surface = [0x0a60ff, 0.19, 0.11, -3]
    // Black rubber feet, an aluminium bridge and a central speaker housing.
    b.box([0, 1.541, 0.136], [1.49, 0.054, 0.294], trim)
    b.box([0, 1.627, 0.136], [0.285, 0.149, 0.278], graphite)
    b.box([0, 1.697, 0.136], [1.409, 0.023, 0.241], steel)
    b.rod([-0.57, 0.902, 1.875], [-0.57, 1.868, 2.042], 0.013, trim, 0.004)
    // Low steel push bar and reflective rear bumper.
    b.box([0, 0.367, -2.328], [1.705, 0.129, 0.087], graphite)
    b.box([0, 0.781, -2.367], [0.818, 0.057, 0.072], trim)
    b.box([0, 0.481, 2.302], [1.649, 0.106, 0.07], enamel)
    for (const s of sides) {
      const lens = s < 0 ? red : blue
      b.box([s * 0.505, 1.485, 0.136], [0.131, 0.079, 0.215], trim)
      b.box([s * 0.432, 1.626, 0.136], [0.563, 0.139, 0.263], lens)
      b.box([s * 0.445, 1.626, 0.136], [0.025, 0.144, 0.278], graphite)
      b.box([s * 0.358, 0.572, -2.35], [0.085, 0.546, 0.122], trim, 0, 0.082)
      b.box([s * 0.182, 0.681, -2.307], [0.224, 0.068, 0.051], lens)
      b.box([s * 0.323, 0.793, 2.285], [0.207, 0.064, 0.037], lens)
      for (let j = 0; j < 4; j++)
        b.add(
          new THREE.BoxGeometry(0.079, 0.142, 0.008)
            .rotateZ(-s * 0.59)
            .translate(s * (0.133 + j * 0.19), 0.481, 2.341),
          trim,
        )
      // Two white doors wrap the beltline. Repeat the port shield and gold
      // stripe on both flanks without another material or a canvas texture.
      const door = (z: number): Point[] => [
        [0.835, 0.915, z],
        [0.907, 0.845, z],
        [0.929, 0.61, z],
        [0.907, 0.382, z],
        [0.842, 0.318, z],
      ]
      bikePanel(b, s, [door(-1.033), door(0.115), door(1.011)], enamel)
      b.box([s * 0.924, 0.604, -0.01], [0.019, 0.13, 2.059], paint)
      b.box([s * 0.924, 0.505, -0.01], [0.013, 0.029, 2.059], gold)
      b.box([s * 0.922, 0.618, 0.141], [0.026, 0.461, 0.015], trim)
      const shield = (x: number, w: number, material: Surface) =>
        bikePanel(
          b,
          s,
          [
            [
              [x, 0.72, -0.425 - w],
              [x, 0.548, -0.425 - w],
            ],
            [
              [x, 0.754, -0.425],
              [x, 0.548 - w, -0.425],
            ],
            [
              [x, 0.72, -0.425 + w],
              [x, 0.548, -0.425 + w],
            ],
          ],
          material,
        )
      shield(0.938, 0.135, gold)
      shield(0.941, 0.088, paint)
    }
  })
}

export function animatePatrol(car: THREE.Group, time: number, chasing: boolean): void {
  const redOn = (time * (chasing ? 2.4 : 0.86)) % 1 < 0.5
  const intensity = chasing ? 5.2 : 1.5
  car.userData.lights.set(0.95, redOn ? intensity : 0.02, redOn ? 0.02 : intensity, 1)
}

export function pedestrian(color: number) {
  return model('pedestrian', color, false, 16, (b) => {
    const jeans: Surface = [0x293755, 0.8, 0],
      skin: Surface = [0xc58a65, 0.74, 0]
    b.oval([0, 0, 0], [0.17, 0.115, 0.129], jeans)
    b.bone = 1
    b.shell(torsoProfile, jacket, true, 1, 12)
    b.rod([0, 0.49, 0], [0, 0.64, 0], 0.083, skin)
    b.box([0, 0.304, 0.141], [0.29, 0.392, 0.156], leather, 0.05)
    b.box([0, 0.27, 0.22], [0.19, 0.025, 0.012], ivory)
    b.bone = 2
    b.oval([0, 0, 0], [0.103, 0.14, 0.112], skin)
    b.oval([0, 0.072, 0.026], [0.116, 0.103, 0.122], leather)
    b.oval([0, 0.106, -0.053], [0.125, 0.049, 0.145], jacket)
    b.oval([0, -0.025, -0.109], [0.024, 0.025, 0.025], skin)
    for (const side of sides) {
      b.bone++
      b.rod([0, 0, 0], [0, -0.292, 0], 0.078, jacket, 0.063)
      b.bone++
      b.rod([0, 0, 0], [0, -0.269, 0], 0.068, jacket, 0.043)
      b.bone++
      b.oval([0, 0, 0], [0.05, 0.055, 0.08], skin)
      b.bone++
      b.rod([0, 0, 0], [0, -0.419, 0], 0.095, jeans, 0.071)
      b.bone++
      b.rod([0, 0, 0], [0, -0.43, 0], 0.074, jeans, 0.057)
      b.bone++
      b.oval([0, -0.037, -0.04], [0.073, 0.067, 0.134], ivory)
      b.box([side * 0.07, -0.036, -0.047], [0.009, 0.031, 0.096], trim)
    }
  })
}

// Ground the boots first. Solve each elbow from the shoulder to the moving helmet.
export function poseStopped(rider: THREE.Group, time: number) {
  poseOnFoot(rider, 0, 0, 0, 0, 1)
  const bones: THREE.Bone[] = rider.userData.joints
  const lift = THREE.MathUtils.smoothstep(time, 0, 0.68)
  const slump = THREE.MathUtils.smoothstep(time, 0.42, 1.5)
  root.y -= 0.027
  bones[0].position.copy(root)
  bones[1].position.copy(root)
  bones[1].rotation.x -= slump * 0.12
  bones[2].position.set(0, 0.701, -0.019).applyQuaternion(bones[1].quaternion).add(bones[1].position)
  bones[2].rotation.x -= slump * 0.34
  for (let i = 0; i < 2; i++) {
    const sign = sides[i],
      base = 3 + 6 * i
    const boot = bones[base + 5]
    boot.position.set(sign * 0.19, 0.102, sign * 0.12)
    boot.rotation.y = -sign * 0.19
    a.set(root.x + sign * 0.116, root.y, root.z)
    c.copy(boot.position)
    chain(bones, base + 3, 0.419, 0.43, sign * 0.38, 0, -1)
    a.set(sign * 0.2, 0.466, 0)
      .applyQuaternion(bones[1].quaternion)
      .add(bones[1].position)
    c.set(sign * 0.125, 0.091, 0.112)
      .applyQuaternion(bones[2].quaternion)
      .add(bones[2].position)
    c.x += sign * (1 - lift) * 0.26
    c.y -= (1 - lift) * 0.54
    c.z -= Math.sin(lift * Math.PI) * 0.18
    chain(bones, base, 0.292, 0.269, sign, -0.38, 0.17)
    bones[base + 2].rotation.set(-1.25 * lift, sign * 0.18, sign * 1.12 * lift)
  }
}

// A single rigid silhouette per distant chassis. Only the paint regions use
// instance color. Wheels, visor, rear light and boots keep their own colors.
export function distantGrid(variant: number) {
  const b = new Batch(false)
  for (const z of [-0.68, 0.68]) {
    b.rod([-0.112, 0.318, z], [0.112, 0.318, z], 0.318, rubber, 0.318, 10)
    b.rod([-0.12, 0.318, z], [0.12, 0.318, z], 0.187, alloy, 0.187, 8)
  }
  b.shell(
    [
      [-0.94, 0.66, 0.14, 0.14],
      [-0.54, 0.71, 0.39, 0.32],
      [0.21, 0.6, 0.31, 0.32],
      [0.75, 0.8, 0.235, 0.114],
      [0.98, 0.86, 0.14, 0.064],
    ],
    paint,
  )
  b.oval([0, 0.9, -0.6], [0.28, 0.21, 0.23], glass)
  b.box([0, 0.86, 0.98], [0.28, 0.08, 0.065], [0xff3012, 0.5, 0.1])
  b.oval([0, 1.1, -0.058], [0.29, 0.38, 0.21], jacket, -0.66)
  b.oval([0, 1.485, -0.35], [0.18, 0.202, 0.215], paint)
  b.oval([0, 1.5, -0.475], [0.182, 0.125, 0.128], glass)
  for (const s of sides) {
    b.rod([s * 0.24, 0.915, 0.12], [s * 0.346, 0.663, -0.129], 0.127, leather, 0.087)
    b.rod([s * 0.346, 0.663, -0.129], [s * 0.34, 0.407, 0.19], 0.087, trim)
    b.rod([s * 0.226, 1.31, -0.24], [s * 0.376, 0.97, -0.46], 0.098, jacket, 0.064)
    if (variant === 1) b.oval([s * 0.262, 0.72, 0.554], [0.143, 0.162, 0.526], paint)
    if (variant === 2) b.rod([s * 0.276, 0.715, 0.46], [s * 0.51, 1.015, 1.14], 0.11, paint, 0.045, 4)
  }
  const geo = b.build(false)
  const mat = new THREE.MeshLambertMaterial({ vertexColors: true })
  mat.onBeforeCompile = (shader) => {
    shader.vertexShader =
      'attribute vec4 surface;\n' +
      shader.vertexShader.replace(
        '#include <color_vertex>',
        'vColor=color*mix(vec3(1.),instanceColor,surface.w);',
      )
  }
  const group = new THREE.InstancedMesh(geo, mat, 32)
  group.instanceMatrix.setUsage(THREE.DynamicDrawUsage)
  group.setColorAt(0, new THREE.Color())
  group.frustumCulled = false
  group.count = 0
  return group
}
