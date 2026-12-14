import * as T from 'three'
import type { Fixtures } from './harbor'
import { STAGE_LENGTH, stageAt } from './course'
import { mineralGrain } from './scenery-detail'

type Route = {
  pos(s: number, x: number, h?: number): T.Vector3
  yaw(s: number): number
  random(): number
}
type Layout = Route & {
  group: T.Group
  b: Fixtures
  poles: Fixtures
  lit: Fixtures
  start: number
  end: number
  stage: number
}
const tau = Math.PI * 2
const { lerp, smoothstep } = T.MathUtils
const walls = new T.MeshStandardMaterial({ vertexColors: true, roughness: 0.87, map: mineralGrain })
walls.onBeforeCompile = (shader) => {
  // A shallow dip in world space keeps the bedding planes aligned across
  // adjacent pieces of sandstone. Filter narrow seams when viewed from afar.
  shader.vertexShader =
    'attribute float sandstone; varying vec2 vBed;\n' +
    shader.vertexShader.replace(
      '#include <begin_vertex>',
      `#include <begin_vertex>
    vBed = vec2(sandstone, position.y + .018*position.z + .032*position.x);`,
    )
  shader.fragmentShader =
    'varying vec2 vBed;\n' +
    shader.fragmentShader.replace(
      '#include <map_fragment>',
      `
    vec4 gravel = texture2D(map,vMapUv);
    diffuseColor.rgb *= .34 + .67*gravel.r + .39*gravel.b + .26*gravel.a;
    float footprint = fwidth(vBed.y);
    if (vBed.x > .001) {
      float strata = vBed.y + .29*gravel.r + .13*gravel.g;
      float seam = 1. - smoothstep(.018,.091+.18*footprint,abs(fract(strata*.29)-.5));
      float grain = sin(strata*10.7 + gravel.r*2.)*(1.-smoothstep(.04,.28,footprint));
      float clay = .51+.4*sin(strata*1.73)+.09*grain;
      vec3 pigment=mix(vec3(.75,.55,.49),vec3(1.16,1.15,1.04),clay);
      pigment *= 1. - .48*seam*(1.-smoothstep(.16,1.4,footprint)) + .14*grain;
      diffuseColor.rgb *= mix(vec3(1.),pigment,vBed.x);
    }
  `,
    )
}
const side = [-1, 1]
const scratch = new T.Color()

// Adjacent sections share the same cross-sections, including at biome changes.
// Every vertex is a function of absolute route distance, never the load order.
const terrainOffsets = [10.18, 11.5, 14, 17, 18, 21, 25, 26, 29, 35, 37, 43, 50, 62, 86, 115, 165]
function level(s: number, x: number, k: number, stage: number) {
  const roll =
    0.5 + 0.28 * Math.sin(s * 0.03 + k * 1.31 + x * 0.027) + 0.22 * Math.sin(s * 0.057 - x * 0.092 + k * 0.7)
  if (stage === 0 && k > 0) return -2.6
  if (stage === 1) {
    if (k < 0) return -1 - Math.max(0, x - 11) * 0.67
    return -0.86 + Math.max(0, x - 27) * (0.132 + roll * 0.38)
  }
  if (stage === 2) {
    // Wander the cliff front in and out of the shoulder. The broad gaps
    // between escarpments leave occasional sight lines to the distant mesas.
    const fault = Math.sin(0.059 * s + 2.8 * k) + 0.41 * Math.sin(0.169 * s + k)
    const rim = x + smoothstep(x, 12, 28) * (4.8 * fault + 1.23 * Math.sin(s * 0.31 + k))
    const ledge = 2.6 * smoothstep(rim, 15, 18) + 6.5 * smoothstep(rim, 22, 25) + 9 * smoothstep(rim, 34, 37)
    const mesa = 12 * smoothstep(rim, 42, 49) + 13 * smoothstep(rim, 57, 72)
    const talus = Math.min(3.4, (x - 10) * (0.22 + 0.13 * roll))
    const cut = 0.19 + 0.74 * smoothstep(roll, 0.16, 0.77)
    const rubble =
      smoothstep(x, 11, 19) * (0.76 * Math.sin(x * 2.7 + s * 0.46) + 0.41 * Math.sin(s * 0.97 + k * x))
    return -0.34 + talus + (ledge + mesa) * cut + rubble - Math.max(0, x - 90) * 0.16
  }
  if (stage === 3)
    return -0.36 + (x - 10) * (0.17 + 0.56 * roll) + Math.sin(s * 0.093) * Math.min(1, (x - 10) * 0.12)
  if (stage === 4)
    return (
      -0.36 +
      (x - 10) * (0.043 + 0.12 * roll) +
      3.8 * Math.sin(s * 0.026 + x * 0.042 + k) * smoothstep(x, 11, 48)
    )
  if (stage === 5) return -0.21 - 5.59 * smoothstep(x, 48, 76)
  if (stage === 7) return k > 0 ? -2.77 : -3.2
  return -17
}

function shoreHeight(s: number, x: number, k: number) {
  const gate = Math.round(s / STAGE_LENGTH) * STAGE_LENGTH
  // The elevated viaduct and container quay end in vertical sea walls.
  // Their foundations must not slope into the open water of the bridge.
  if (stageAt(gate + 1) === 6) return level(s, x, k, stageAt(gate - 1))
  if (stageAt(gate - 1) === 6) return level(s, x, k, stageAt(gate + 1))
  const blend =
    stageAt(gate + 1) === 5 ? smoothstep(s, gate - 168, gate) : smoothstep(s, gate - 112, gate + 112)
  if (blend === 0 || blend === 1) return level(s, x, k, stageAt(s))
  return lerp(level(s, x, k, stageAt(gate - 1)), level(s, x, k, stageAt(gate + 1)), blend)
}

const terrainColors = [
  [0x575454, 0x536560],
  [0xb79b74, 0x475f47],
  [0xd69355, 0x8c4228],
  [0x69664a, 0x314734],
  [0xd1953e, 0x8b5829],
  [0x514d4b, 0x514e47],
  [0x494956, 0x535667],
  [0x8599af, 0x5a718b],
].map((row) => row.map((c) => new T.Color(c)))

function terrain(ctx: Layout) {
  const { start, end, pos, group } = ctx
  const sandstone: number[] = []
  // A flat city pavement needs fewer cross-sections than a sheer rock face.
  const offsets = ctx.stage === 5 ? [10.18, 43, 50, 62, 86, 165] : terrainOffsets
  const cells = offsets.length
  const dusk = new T.Color(),
    uv: number[] = []
  const vertices: number[] = [],
    colors: number[] = [],
    triangles: number[] = []
  for (const k of side)
    for (let s = start; s <= end; s += 4) {
      const gate = Math.round(s / STAGE_LENGTH) * STAGE_LENGTH
      const aStage = stageAt(gate - 1),
        bStage = stageAt(gate + 1)
      const blend = smoothstep(s, gate - 112, gate + 112)
      const red = lerp(aStage === 2 ? 1 : 0, bStage === 2 ? 1 : 0, blend)
      for (let i = 0; i < cells; i++) {
        const x = offsets[i]
        const elevation = shoreHeight(s, x, k)
        const p = pos(s, k * x, elevation)
        vertices.push(p.x, p.y, p.z)
        sandstone.push(red)
        // Keep gravel local to the road on flat soil; trace horizontal
        // geological strata up the walls as the route enters the canyon.
        uv.push((x + elevation * 0.5) / 11 + red * p.y * 0.16, s / 13)
        const bands = Math.sin(0.14 * s + 1.6 * x + 4 * k) + Math.cos(0.027 * s + 0.51 * x + k)
        const shade = lerp(
          0.48 + bands * 0.205,
          0.45 + 0.38 * Math.sin(x * 0.9 + 0.6 * Math.sin(s * 0.07)),
          red,
        )
        scratch.lerpColors(terrainColors[aStage][0], terrainColors[aStage][1], shade)
        dusk.lerpColors(terrainColors[bStage][0], terrainColors[bStage][1], shade)
        scratch.lerp(dusk, blend)
        if (ctx.stage === 5 && (Math.abs(s - start - 46) <= 6 || Math.abs(s - start - 190) <= 6))
          scratch.multiplyScalar(0.42)
        scratch.multiplyScalar(0.84 + 0.15 * Math.sin(x * 0.82 + s * 0.51))
        colors.push(scratch.r, scratch.g, scratch.b)
        if (i > 0 && s > start) {
          const n = vertices.length / 3 - 1
          const a = n - cells - 1,
            b = n - cells,
            c = n - 1
          if (k > 0) triangles.push(a, b, c, c, b, n)
          else triangles.push(a, c, b, c, n, b)
        }
      }
    }
  const cap = (s: number, front: boolean) => {
    for (const k of side) {
      for (let i = 0; i < cells; i++) {
        const x = offsets[i],
          p = pos(s, k * x, shoreHeight(s, x, k))
        const n = vertices.length / 3
        vertices.push(p.x, p.y, p.z, p.x, -16, p.z)
        sandstone.push(0, 0)
        colors.push(0.19, 0.17, 0.15, 0.064, 0.056, 0.05)
        uv.push(x / 8, 0, x / 8, (p.y + 16) / 8)
        if (i === 0) continue
        if (front === k > 0) triangles.push(n - 2, n - 1, n, n, n - 1, n + 1)
        else triangles.push(n - 2, n, n - 1, n, n + 1, n - 1)
      }
    }
  }
  if ([0, 6].includes(stageAt(start - 1))) cap(start, true)
  if ([0, 6].includes(stageAt(end + 1))) cap(end, false)
  if (ctx.stage === 2) {
    redRocks(ctx, vertices, colors, uv, triangles)
    while (sandstone.length < vertices.length / 3) sandstone.push(1)
  }
  const g = new T.BufferGeometry()
  g.setAttribute('sandstone', new T.Float32BufferAttribute(sandstone, 1))
  g.setAttribute('uv', new T.Float32BufferAttribute(uv, 2))
  g.setAttribute('position', new T.Float32BufferAttribute(vertices, 3))
  g.setAttribute('color', new T.Float32BufferAttribute(colors, 3))
  g.setIndex(triangles)
  g.computeVertexNormals()
  const ground = new T.Mesh(g, walls)
  ground.receiveShadow = true
  group.add(ground)
}

// One cutout shared by all boughs. Rasterize branchlets once, including the
// holes between them. Filtered mip levels simplify the shape at a distance.
function needles() {
  const n = 128,
    data = new Uint8Array(n * n * 4)
  let seed = 731
  const rand = () => (seed = (Math.imul(1664525, seed) + 1013904223) >>> 0) / 4294967296
  function twig(x: number, y: number, dx: number, dy: number, r: number, tone: number) {
    const steps = Math.max(1, Math.ceil(Math.max(Math.abs(dx), Math.abs(dy))))
    for (let i = 0; i <= steps; i++) {
      const t = i / steps,
        a = Math.round(x + t * dx),
        b = Math.round(y + t * dy)
      const w = Math.floor(r * (1 - 0.7 * t))
      for (let u = a - w; u <= a + w; u++)
        for (let v = b - w; v <= b + w; v++) {
          if (u < 0 || v < 0 || u >= n || v >= n) continue
          const j = (v * n + u) * 4
          data[j] = data[j + 1] = data[j + 2] = Math.min(255, tone + t * 25)
          data[j + 3] = 255
        }
    }
  }
  twig(64, 127, 0, -126, 6, 154)
  for (const k of side)
    for (let j = 1; j <= 14; j++) {
      const t = j / 14,
        y = 7 + 119 * t
      const x = k * (9 + 49 * Math.pow(t, 0.72)) * (0.74 + 0.26 * rand()),
        d = -y * (0.14 + 0.17 * rand())
      twig(64, y, x, d, 3, 157 + rand() * 52)
      for (let a = 0; a < 16; a++) {
        const at = (a + rand()) / 16
        const span = (0.45 + rand() * 0.56) * (1 - at * 0.58)
        twig(64 + at * x, y + d * at, k * (5 + 10 * t) * span, -(8 + 11 * t) * span, 2, 160 + rand() * 77)
      }
    }
  // Always opaque texels for bark and the dark, interior foliage.
  twig(64, 126, 0, -4, 4, 255)
  const map = new T.DataTexture(data, n, n)
  map.magFilter = T.LinearFilter
  map.minFilter = T.LinearMipmapLinearFilter
  map.generateMipmaps = true
  map.needsUpdate = true
  return map
}
const leaves = new T.MeshStandardMaterial({
  vertexColors: true,
  roughness: 0.93,
  map: needles(),
  alphaTest: 0.36,
  side: T.DoubleSide,
})

// Five staggered whorls. The trunk, shaded inner crown and individual drooping
// boughs use the same cutout material and one instanced draw per forest patch.
function makePine() {
  const vertices: number[] = [],
    indices: number[] = [],
    colors: number[] = [],
    uv: number[] = []
  function point(x: number, y: number, z: number, r: number, g: number, b: number, u = 0.5, v = 0.98) {
    const i = vertices.length / 3
    vertices.push(x, y, z)
    colors.push(r, g, b)
    uv.push(u, v)
    return i
  }
  for (let i = 0; i < 5; i++) {
    const a = (i * tau) / 5,
      x = Math.cos(a),
      z = Math.sin(a)
    const j = point(x * 0.017, -0.31, z * 0.017, 0.21, 0.101, 0.034)
    point(x * 0.006, 0.86, z * 0.006, 0.119, 0.067, 0.027)
    const next = 2 * ((i + 1) % 5)
    indices.push(j, j + 1, next, next, j + 1, next + 1)
  }
  for (let tier = 0; tier < 5; tier++) {
    const y = 0.15 + tier * 0.137
    const radius = 0.218 - tier * 0.03
    const top = point(0, y + 0.32, 0, 0.17, 0.29, 0.115)
    for (let i = 0; i < 5; i++) {
      const a = (i * tau) / 5 + tier * 2.41,
        dx = Math.cos(a),
        dz = Math.sin(a)
      const r = radius * (0.48 + 0.1 * Math.cos(i * 7 + tier))
      const p = point(dx * r, y + 0.04 + 0.035 * Math.sin(i * 8 + tier), dz * r, 0.046, 0.083, 0.033)
      indices.push(p, top, top + 1 + ((i + 1) % 5))
    }
    for (let i = 0; i < 5; i++) {
      const a = (i * tau) / 5 + tier * 2.41 + 0.18 * Math.cos(i * 2 + tier)
      const x = Math.cos(a),
        z = Math.sin(a),
        r = radius * (0.89 + 0.17 * Math.sin(i * 11 + tier * 7))
      const drop = 0.054 * Math.cos(i * 19 + tier * 11.73)
      const hue = 0.87 + 0.19 * Math.sin(i * 7.9 + tier * 5.3)
      const start = vertices.length / 3
      for (const k of side) {
        const w = k * r * 0.72
        point(
          x * r - z * w,
          y + drop + 0.024 * k,
          z * r + x * w,
          0.26 * hue,
          0.39 * hue,
          0.175 * hue,
          k < 0 ? 0 : 1,
          0,
        )
        point(
          x * r * 0.09 - z * w * 0.78,
          y + 0.28 + 0.022 * k,
          z * r * 0.09 + x * w * 0.78,
          0.15,
          0.265,
          0.115,
          k < 0 ? 0 : 1,
          1,
        )
      }
      indices.push(start, start + 1, start + 2, start + 2, start + 1, start + 3)
    }
  }
  const g = new T.BufferGeometry()
  g.setAttribute('position', new T.Float32BufferAttribute(vertices, 3))
  g.setAttribute('color', new T.Float32BufferAttribute(colors, 3))
  g.setAttribute('uv', new T.Float32BufferAttribute(uv, 2))
  g.setIndex(indices)
  g.computeVertexNormals()
  return g
}
const pine = makePine()
function grove(ctx: Layout) {
  const { group, stage, pos, random, start, end } = ctx
  const dense = stage === 3
  const count = dense ? 108 : stage === 1 ? 20 : 14
  const mesh = new T.InstancedMesh(pine, leaves, count)
  const transform = new T.Matrix4()
  for (let i = 0; i < count; i++) {
    const k = stage === 1 ? 1 : side[i % 2]
    // The coarse prefix keeps every other tree along the entire section.
    const slot = i < count / 2 ? i * 2 : 1 + 2 * (i - count / 2)
    const s = start + ((slot + random()) * (end - start)) / count
    const sapling = dense && i % 5 === 2
    const x = dense
      ? sapling
        ? 12 + random() * 7
        : 14 + Math.pow(random(), 1.6) * 43
      : stage === 1
        ? 33 + random() * 21
        : 12.5 + random() * 7
    const size = dense ? (sapling ? 2.1 + random() * 3.9 : 8 + random() * 11) : 4 + random() * 7
    const p = pos(s, x * k, shoreHeight(s, x, k) - 0.43)
    const spread = size * (sapling ? 1.4 + random() * 0.42 : 0.7 + random() * 0.52)
    transform
      .makeRotationY(random() * tau)
      .scale(new T.Vector3(spread, size, spread))
      .setPosition(p)
    mesh.setMatrixAt(i, transform)
    mesh.setColorAt(i, scratch.setRGB(0.38 + 0.26 * random(), 0.51 + 0.28 * random(), 0.52 + 0.26 * random()))
  }
  mesh.computeBoundingSphere()
  mesh.userData.coarse = Math.ceil(count * 0.5)
  group.add(mesh)
}

function beacon(ctx: Layout, s: number, x: number) {
  const { b, poles, lit, pos } = ctx
  const p = pos(s, x)
  const top = p.y + 18
  poles.box(p.x, -12, p.z, 16, 6, 16, 0x51493f)
  poles.box(p.x, (top - 10) * 0.5, p.z, 5.1, top + 10, 5.1, 0xdbd7c7)
  for (let y = top - 3; y > -9; y -= 6) poles.box(p.x, y, p.z, 5.16, 2.56, 5.16, 0xaf4027)
  poles.box(p.x, top, p.z, 6.54, 0.5, 6.54, 0x423936)
  poles.box(p.x, top + 2.82, p.z, 4.81, 0.63, 4.81, 0x9b3327)
  poles.box(p.x, top + 3.47, p.z, 3.21, 1.1, 3.21, 0x793827)
  lit.box(p.x, top + 1.43, p.z, 2.89, 2.44, 2.89, 0xffad3e)
  for (const x of side)
    for (const z of side) b.box(p.x + x * 1.53, top + 1.5, p.z + z * 1.53, 0.24, 3.07, 0.24, 0x282c2f)
}

function fishingTown(ctx: Layout) {
  const { start, end, b, poles, lit, random, pos, yaw } = ctx
  const plaster = [0xd9cab1, 0xa4c0b7, 0xb99074, 0x8a9baf, 0xd8c79a]
  for (let s = start + 9; s < end; s += 18) {
    const x = 19 + random() * 2
    const h = 4.6 + Math.floor(random() * 3) * 2.56
    const a = yaw(s),
      base = pos(s, x, shoreHeight(s, x, 1))
    const tile = random() > 0.35 ? 0x9f4834 : 0x3f6268
    b.local(base, a, () => {
      b.box(0, h * 0.5 - 0.8, 0, 10, h + 1.6, 13.8, plaster[Math.floor(random() * plaster.length)])
      for (const k of side) {
        // Twin pitched roofs and a slightly projecting eave.
        b.box(0, h + 0.89, 3.61 * k, 11, 0.34, 7.73, tile, 0, k * 0.292)
        b.box(-5.07, 1.26, k * 4.02, 0.27, 3.11, 2.61, 0x3f534f)
        for (let y = 3.4; y < h; y += 2.56) {
          b.box(-5.03, y, k * 2.98, 0.21, 1.45, 2.47, 0x28393c)
          b.box(-5.2, y - 0.8, k * 2.98, 0.46, 0.12, 2.78, 0xe3cdb3)
        }
      }
      b.box(0, h + 0.68, 0, 9.89, 1.36, 5.63, plaster[0])
      b.box(-5.85, 2.8, 0, 1.89, 0.18, 12, tile)
      for (const z of [-5, 0, 5]) b.box(-6.64, 1.09, z, 0.121, 3.51, 0.121, 0x624634)
      b.box(2, h + 1.92, 2, 0.79, 2.95, 0.92, 0x917464)
    })
    lit.local(base, a, () => lit.box(-5.13, 1.56, 0, 0.16, 1.88, 2.43, 0xffbe74))
  }
  // The flat jetty, moorings and small boats sit at the real sea level.
  for (let s = start + 33; s < end; s += 75) {
    const p = pos(s, -47)
    p.y = -12.8
    b.local(p, yaw(s), () => {
      b.box(0, 0, 0, 22, 0.69, 4, 0x80583e)
      for (const sign of side) {
        for (let j = -10; j < 11; j += 4) b.box(j, -1.4, sign * 1.85, 0.29, 5.7, 0.29, 0x4f4743)
        const x = sign * 6,
          z = sign * 7.1
        b.box(x, -0.86, z, 3.95, 2.41, 10.1, 0x234854)
        b.box(x, 0.46, z, 4.15, 0.38, 10.5, 0xc3bcad)
        b.box(x, 1.8, z + 1, 2.77, 2.56, 3.81, 0xd2cebe)
        b.box(x, 2.09, z + 1, 2.97, 0.68, 4.01, 0x345157)
        b.box(x, 4.59, z - 0.25, 0.18, 9.4, 0.18, 0xbbae91)
      }
    })
  }
  if (start % 768 === 0) beacon(ctx, start + 103, -81)
  for (let j = 0; j < 4; j++) {
    const s = start + 32 + j * 64
    const foot = pos(s, 12.15, -1.74),
      top = pos(s, 12.15, 7.8)
    poles.beam(foot, top, 0.245, 0x584738)
    b.beam(pos(s, 11.34, 7.35), pos(s, 12.96, 7.35), 0.132, 0x5c493a)
    if (stageAt(s + 64) === 1)
      for (const x of [11.5, 12.8]) {
        const mid = pos(s + 32, x, 6.17)
        b.beam(pos(s, x, 7.36), mid, 0.039, 0x333230)
        b.beam(mid, pos(s + 64, x, 7.36), 0.039, 0x333230)
      }
  }
}

// Bake broken rock faces into the same mesh as the road cut. Each facet
// shares normals along a vertical fracture but keeps a sharp lateral edge.
function redRocks(ctx: Layout, vertices: number[], colors: number[], uv: number[], indices: number[]) {
  const { b, poles, pos, random, start, end } = ctx
  const stone = new T.Color()
  const outcrop = (s: number, x: number, k: number, w: number, d: number, h: number, tall: boolean) => {
    const origin = pos(s, k * x, shoreHeight(s, x, k))
    const angle = ctx.yaw(s) + random() * 0.59 - 0.295,
      cs = Math.cos(angle),
      sn = Math.sin(angle)
    const n = tall ? 8 : 5
    const yaw = random() * tau
    const inset = random() * 0.24
    const ledge = 0.31 + random() * 0.27
    const profile = tall
      ? [
          [-0.87, 1.28, 0.61],
          [0.09, 1, 0.94],
          [ledge - 0.04, 0.94, 1.04],
          [ledge, 0.71 + inset, 0.63],
          [0.88, 0.68 + inset, 1],
          [0.94, 0.75 + inset, 0.87],
          [1, 0.6 + inset, 1.19],
        ]
      : [
          [-0.68, 1, 0.61],
          [0.46, 0.92, 0.93],
          [1, 0.35 + inset, 1.15],
        ]
    const base = vertices.length / 3
    const lean = (random() - 0.5) * 0.51
    const tone = 0.84 + random() * 0.29
    const heightBias = random() * 0.19 - 0.06
    const runs = profile.length
    for (let i = 0; i < n; i++) {
      const a = yaw + (tau * (i + 0.36 * random())) / n
      const r = 0.63 + 0.58 * random()
      const dx = Math.cos(a) * r,
        dz = Math.sin(a) * r
      const tilt = (random() - 0.52) * (tall ? 0.105 : 0.44) + dx * heightBias
      const oxide = 0.81 + random() * 0.24
      const first = vertices.length / 3
      for (const [u, radius, light] of profile) {
        const level = radius * (0.94 + 0.12 * random())
        const lx = (dx * level + lean * u) * w,
          lz = (dz * level + 0.08 * u) * d
        const xx = origin.x + cs * lx + sn * lz,
          zz = origin.z + cs * lz - sn * lx,
          yy = origin.y + (u + tilt) * h
        stone
          .setRGB(0.54, 0.202 * oxide, 0.078 * oxide)
          .multiplyScalar(tone * light * (0.86 + 0.19 * random()))
        for (let j = 0; j < 2; j++) {
          vertices.push(xx, yy, zz)
          colors.push(stone.r, stone.g, stone.b)
          uv.push((xx + 0.69 * zz) / 9, (yy + 0.16 * zz) / 8)
        }
      }
      const next = base + ((i + 1) % n) * runs * 2
      for (let j = 0; j < runs - 1; j++) {
        const a = first + 2 * j,
          b = next + 2 * j + 1
        indices.push(a, a + 2, b, b, a + 2, b + 2)
      }
    }
    const cap = vertices.length / 3
    vertices.push(origin.x + lean * w * cs, origin.y + 1.01 * h, origin.z - lean * w * sn)
    colors.push(0.58 * tone, 0.253 * tone, 0.116 * tone)
    uv.push((origin.x + 0.69 * origin.z) / 9, (origin.y + h + 0.16 * origin.z) / 8)
    for (let i = 0; i < n; i++) {
      const a = base + 2 * ((i + 1) * runs - 1),
        b = base + 2 * ((((i + 1) % n) + 1) * runs - 1)
      indices.push(cap, b + 1, a)
    }
  }
  for (let s = start + 5; s < end; s += 11) {
    const k = random() > 0.5 ? 1 : -1
    const r = 0.53 + random() * 1.25
    outcrop(s, 13.95 + random() * 2.86, k, r, r * (1.1 + 0.84 * random()), r * (0.61 + random()), false)
    if (s % 5 === 0) {
      const v = pos(s, -12.54 * k, shoreHeight(s, 12.54, -k))
      poles.box(v.x, v.y + 1.33, v.z, 0.319, 3.58, 0.34, 0x4c5d38)
      for (const f of side) {
        poles.box(v.x + f * 0.46, v.y + 1.34, v.z, 0.23, 1.21, 0.24, 0x626c3d)
        poles.beam(
          new T.Vector3(v.x, v.y + 0.63, v.z),
          new T.Vector3(v.x + f * 0.46, v.y + 0.84, v.z),
          0.23,
          0x4c5d38,
        )
      }
    }
  }
  // Large adjoining slabs break the outline of the cliffs, with smaller
  // spurs below them rather than a regular row of detached pillars.
  for (const k of side) {
    for (let s = start + 22 + random() * 27; s < end - 8; s += 44 + random() * 38) {
      const x = 31 + random() * 23
      const w = 7 + random() * 6
      const h = 8 + random() * 19
      outcrop(s, x, k, w, 12 + random() * 13, h, true)
      if (random() < 0.7) outcrop(s + 8, x - 6, k, w * 0.65, 10 + random() * 7, h * 0.63, true)
    }
  }
  for (let i = 0; i < 3; i++) {
    const s = start + 16 + i * 87,
      k = Math.cos(s / 85) > 0 ? 1 : -1
    const p = pos(s, k * 10.93, 1.65)
    b.box(p.x, p.y, p.z, 1.38, 1.53, 0.106, 0xffbe33, ctx.yaw(s))
    for (const j of side)
      b.beam(pos(s - 0.08, k * 11.21, 1.65 + j * 0.56), pos(s - 0.08, k * 10.72, 1.65), 0.23, 0x302d25)
    poles.box(p.x, p.y - 1.1, p.z, 0.14, 1.83, 0.14, 0x666666)
  }
}

function summit(ctx: Layout) {
  const { b, lit, pos, yaw, start } = ctx
  // A pine-clad cut, crossed occasionally by a timber trail bridge.
  if (start % 768 !== 0) return
  const s = start + 119
  const center = pos(s, 0)
  b.local(center, yaw(s), () => {
    b.box(0, 8, 0, 50, 0.61, 4.3, 0x644633)
    for (const k of side) {
      for (const x of [-15, 15]) {
        b.box(x, 2.1, k * 1.61, 0.76, 11.76, 0.74, 0x644838)
        b.beam(new T.Vector3(x, 3.9, k * 1.61), new T.Vector3(x * 0.67, 7.92, k * 1.61), 0.44, 0x5d483b)
      }
      for (let x = -24; x < 25; x += 2) b.box(x, 8.87, k * 1.88, 0.085, 1.23, 0.095, 0x6c5543)
      b.box(0, 9.5, k * 1.88, 50, 0.116, 0.121, 0x7f6250)
    }
  })
  lit.local(center, yaw(s), () => {
    for (const x of [-8, 8]) lit.box(x, 7.57, 0, 0.87, 0.24, 0.41, 0xffbf7f)
  })
}

// A rotor is one rigid instance; rotating it updates only one matrix per
// turbine. A tapered aerofoil silhouette remains legible from either side.
function rotorShape() {
  const vertices: number[] = [],
    index: number[] = []
  for (let i = 0; i < 3; i++) {
    const a = (tau * i) / 3,
      c = Math.cos(a),
      s = Math.sin(a)
    const points = [
      [0, 0.78],
      [5, 1.17],
      [10, 0.91],
      [16, 0.64],
      [23, 0.061],
    ]
    for (const [j, [radius, w]] of points.entries()) {
      const u = radius * 0.058
      for (const k of side)
        vertices.push((k * w + u) * c - radius * s, (k * w + u) * s + radius * c, k * 0.17)
      if (j) {
        const n = vertices.length / 3 - 1
        index.push(n - 3, n - 2, n, n - 3, n, n - 1)
      }
    }
  }
  const g = new T.BufferGeometry()
  g.setAttribute('position', new T.Float32BufferAttribute(vertices, 3))
  g.setIndex(index)
  g.computeVertexNormals()
  g.computeBoundingSphere()
  return g
}
const blade = rotorShape()
const sail = new T.MeshStandardMaterial({ color: 0xf0eadb, roughness: 0.42, side: T.DoubleSide })
function windFarm(ctx: Layout) {
  const { b, poles, lit, start, group, pos, random } = ctx
  const hubs: T.Vector3[] = [],
    phases: number[] = []
  for (let i = 0; i < 6; i++) {
    const s = start + 23 + i * 42,
      k = side[i % 2]
    const x = 48 + random() * 50
    const p = pos(s, k * x, shoreHeight(s, x, k) - 1.66)
    const h = 42 + random() * 19
    poles.box(p.x, p.y + h / 2, p.z, 2.03, h, 2.03, 0xd0cabd)
    poles.box(p.x, p.y + 5, p.z, 2.59, 10, 2.59, 0x84705c)
    b.box(p.x, p.y + h, p.z, 3.03, 3.02, 6.44, 0xe3d9c8)
    const hub = p.clone().add(new T.Vector3(0, h, 3.92))
    poles.beam(
      hub.clone().add(new T.Vector3(0, 0, -1.56)),
      hub.clone().add(new T.Vector3(0, 0, 1.04)),
      2.9,
      0xe2d7cb,
    )
    lit.box(hub.x, hub.y + 1.73, p.z, 0.28, 0.51, 0.32, 0xff4c1b)
    hubs.push(hub)
    phases.push(random() * tau)
  }
  const rotors = new T.InstancedMesh(blade, sail, hubs.length)
  const matrix = new T.Matrix4()
  rotors.instanceMatrix.setUsage(T.DynamicDrawUsage)
  rotors.userData.coarse = rotors.count
  rotors.userData.spin = (time: number) => {
    for (let i = 0; i < hubs.length; i++)
      rotors.setMatrixAt(i, matrix.makeRotationZ(phases[i] + time * (0.71 + 0.037 * i)).setPosition(hubs[i]))
    rotors.instanceMatrix.needsUpdate = true
  }
  rotors.userData.spin(0)
  rotors.computeBoundingSphere()
  group.add(rotors)
  // Vineyard windbreak fences and small service sheds below the towers.
  for (const k of side) {
    for (let j = 0; j < 32; j++) {
      const s = start + j * 8
      const h = shoreHeight(s, 13, k)
      const p = pos(s, k * 13, h + 0.52)
      b.box(p.x, p.y, p.z, 0.17, 1.62, 0.18, 0x75614a)
      for (const v of [0.48, 1.09])
        b.beam(pos(s, k * 13, h + v), pos(s + 8, k * 13, shoreHeight(s + 8, 13, k) + v), 0.094, 0xb09970)
    }
  }
}

// Two reusable pedestrian silhouettes. Profile rings separate sleeves, hands,
// boots and the face without needing another draw call for each person.
function pedestrian(cheering: boolean) {
  const xyz: number[] = [],
    rgb: number[] = [],
    idx: number[] = []
  const color = new T.Color()
  const skin = cheering ? 0xd8926d : 0xb47853,
    jacket = 0xffffff,
    denim = 0x273346
  const profile = (tint: number, rows: number[][], n = 4) => {
    color.setHex(tint)
    for (const [j, [x, y, z, w, d]] of rows.entries()) {
      const base = xyz.length / 3
      for (let i = 0; i < n; i++) {
        const a = (tau * i) / n
        xyz.push(x + w * Math.cos(a), y, z + d * Math.sin(a))
        rgb.push(color.r, color.g, color.b)
        if (j) {
          const p = base + i,
            q = base + ((i + 1) % n)
          idx.push(p - n, p, q - n, q - n, p, q)
        }
      }
    }
  }
  for (const k of side) {
    const foot = 0.172 * k,
      f = k * 0.052
    profile(0x241f20, [
      [foot, 0.005, f - 0.044, 0.076, 0.16],
      [foot, 0.082, f - 0.033, 0.072, 0.14],
      [foot, 0.105, f, 0.065, 0.09],
    ])
    profile(denim, [
      [foot, 0.081, f, 0.069, 0.082],
      [0.14 * k, 0.46, -0.04, 0.087, 0.091],
      [0.089 * k, 0.91, 0, 0.107, 0.132],
    ])
    const high = cheering && k === 1
    const x = high ? 0.45 : 0.304 * k,
      z = high ? -0.13 : -0.24,
      y = high ? 1.885 : 1.11
    profile(jacket, [
      [k * 0.18, 1.46, 0, 0.069, 0.094],
      [k * 0.247, 1.37, 0, 0.104, 0.091],
      [k * 0.327, high ? 1.62 : 1.15, -0.045, 0.081, 0.078],
      [x, y, z, 0.059, 0.066],
    ])
    profile(skin, [
      [x, y - 0.035, z, 0.054, 0.064],
      [x, y + 0.057, z - 0.017, 0.064, 0.078],
      [x, y + 0.12, z - 0.041, 0.022, 0.044],
    ])
  }
  profile(
    jacket,
    [
      [0, 0.835, 0, 0.211, 0.156],
      [0, 1.03, 0, 0.191, 0.152],
      [0, 1.375, 0, 0.264, 0.179],
      [0, 1.461, 0, 0.201, 0.131],
      [0, 1.49, 0, 0.083, 0.071],
    ],
    7,
  )
  profile(
    skin,
    [
      [0, 1.45, 0, 0.078, 0.08],
      [0, 1.536, -0.028, 0.102, 0.115],
      [0, 1.65, -0.017, 0.133, 0.147],
      [0, 1.728, 0, 0.105, 0.096],
    ],
    7,
  )
  profile(
    cheering ? 0x302521 : 0x262735,
    [
      [0, 1.627, 0.04, 0.132, 0.107],
      [0, 1.712, -0.02, 0.149, 0.159],
      [0, 1.775, 0, 0.106, 0.118],
      [0, 1.798, 0, 0.002, 0.002],
    ],
    7,
  )
  const g = new T.BufferGeometry()
  g.setAttribute('position', new T.Float32BufferAttribute(xyz, 3))
  g.setAttribute('color', new T.Float32BufferAttribute(rgb, 3))
  g.setIndex(idx)
  g.computeVertexNormals()
  return g
}
const crowdShapes = [pedestrian(false), pedestrian(true)]
const cloth = new T.MeshStandardMaterial({ vertexColors: true, roughness: 0.94, side: T.DoubleSide })
cloth.onBeforeCompile = (shader) => {
  shader.vertexShader = shader.vertexShader.replace(
    '#include <color_vertex>',
    `#include <color_vertex>
    if(color.r<.98)vColor.rgb=color.rgb;
  `,
  )
}
function spectators({ pos, yaw, start, group, random }: Layout) {
  const palette = [0xeec951, 0x42859f, 0xf3ede3, 0xc34036, 0x5b775f, 0x333841, 0xb87547]
  const matrix = new T.Matrix4()
  for (let pose = 0; pose < 2; pose++) {
    const crowd = new T.InstancedMesh(crowdShapes[pose], cloth, 8)
    let i = 0
    for (const k of side)
      for (const stop of [46, 190])
        for (const ds of [10.4, -10.7]) {
          const s = start + stop + ds + 0.92 * pose + 0.19 * random()
          const p = pos(s, k * (11.19 + random() * 0.44), 0.124)
          const size = 0.89 + 0.18 * random()
          const angle = yaw(s) + k * (1.13 + random() * 0.41)
          crowd.setMatrixAt(
            i,
            matrix
              .makeRotationY(angle)
              .scale(new T.Vector3(size, size, size))
              .setPosition(p),
          )
          crowd.setColorAt(i++, scratch.setHex(palette[Math.floor(random() * palette.length)]))
        }
    crowd.computeBoundingSphere()
    crowd.userData.coarse = 0
    group.add(crowd)
  }
}

// Taxis wait on the side street, facing the closed course. Use the same
// instanced fixture batches as the storefronts and signal lights.
function cab({ b, poles, lit, pos, yaw }: Layout, s: number, k: number) {
  const p = pos(s, k * 18.32, -0.16),
    a = yaw(s)
  const yellow = 0xf4ad1b
  b.local(p, a, () => {
    b.box(0, 0.567, 0, 4.57, 0.572, 1.84, yellow)
    b.box(0.19 * k, 0.92, 0, 2.97, 0.27, 1.77, yellow)
    b.box(0.25 * k, 1.185, 0, 2.52, 0.481, 1.69, 0x253039)
    b.box(0.28 * k, 1.452, 0, 2.47, 0.126, 1.745, yellow)
    b.box(0, 1.591, 0, 0.638, 0.171, 0.6, 0x22272a)
    b.box(-2.305 * k, 0.51, 0, 0.07, 0.247, 1.71, 0x363636)
    for (const z of side) {
      b.box(0, 0.7, 0.935 * z, 4.33, 0.125, 0.041, 0x222527)
      b.box(0.22 * k, 1.18, 0.856 * z, 0.12, 0.58, 0.036, 0xcb8c1f)
    }
  })
  poles.local(p, a, () => {
    for (const z of side)
      for (const x of [-1.46, 1.46]) {
        poles.beam(new T.Vector3(x, 0.333, z * 0.759), new T.Vector3(x, 0.333, z * 0.978), 0.68, 0x202024)
        poles.beam(new T.Vector3(x, 0.333, z * 0.979), new T.Vector3(x, 0.333, z * 0.992), 0.362, 0xaba8a4)
      }
  })
  lit.local(p, a, () => {
    lit.box(0, 1.63, 0, 0.65, 0.119, 0.603, 0xffcf77)
    for (const z of side) lit.box(-k * 2.32, 0.727, 0.643 * z, 0.105, 0.155, 0.435, 0xffedbe)
  })
}

function streetCorners(ctx: Layout) {
  const { start, end, b, lit, poles, pos, yaw } = ctx
  for (const k of side) {
    for (let s = start; s < end; s += 4) {
      const offset = s + 2 - start
      if (Math.abs(offset - 46) < 8 || Math.abs(offset - 190) < 8) continue
      b.run(pos(s, k * 12.54, -0.158), pos(s + 4, k * 12.54, -0.158), 4.49, 0.56, 0x9c9181)
    }
    for (const cross of [46, 190]) {
      const s = start + cross
      // All stripes follow the actual grade at their own distance.
      for (let i = -5; i <= 5; i++) {
        const at = s + i * 1.05
        b.run(pos(at - 0.26, k * 12.7, -0.18), pos(at + 0.26, k * 12.7, -0.18), 3.42, 0.1, 0xf6e5c5)
      }
      const corner = s + 7.8
      const foot = pos(corner, k * 11.71, 0.02)
      poles.beam(foot, pos(corner, k * 11.71, 4.32), 0.157, 0x465355)
      b.local(foot, yaw(corner), () => {
        b.box(0, 3.85, 0, 0.551, 1.295, 0.56, 0x253033)
        b.box(0, 4.83, 0, 2.45, 0.599, 0.15, 0x15564b)
        b.box(0, 5.145, 0, 2.47, 0.065, 0.17, 0xd6ddd2)
        b.box(0, 4.5, 0, 2.47, 0.065, 0.17, 0xd6ddd2)
      })
      lit.local(foot, yaw(corner), () => {
        lit.box(0, 4.125, 0.298, 0.236, 0.257, 0.05, 0xff3123)
        lit.box(-0.47, 4.82, 0.079, 1.12, 0.12, 0.05, 0xb8e4c9)
        lit.box(0.65, 4.82, 0.079, 0.33, 0.12, 0.05, 0xb8e4c9)
      })
      if ((cross === 46) === k > 0) cab(ctx, s + 2 * k, k)
    }
  }
  spectators(ctx)
}

function tenements(ctx: Layout, night: boolean) {
  const { start, b, poles, lit, random, pos, yaw } = ctx
  const palettes = night
    ? [0x35445b, 0x3e4254, 0x394b61, 0x415061]
    : [0x866b55, 0xb49f83, 0x997763, 0x708388, 0x968e82]
  for (const k of side) {
    const sign = k < 0 ? 0x23cdff : 0xff2783
    const count = night && k > 0 ? 7 : 13
    for (let j = 0; j < count; j++) {
      if (!night && (j === 2 || j === 10)) continue
      const s = start + 11 + j * (232 / count)
      const near = night ? k < 0 : random() > 0.23
      const x = night
        ? k < 0
          ? 22 + random() * 11
          : 98 + random() * 20
        : near
          ? 22 + random() * 4
          : 44 + random() * 12
      const p = pos(s, k * x, -4.2)
      const h = night ? 19 + random() * 57 : 11 + random() ** 1.52 * 27
      const width = 11.2 + random() * 4
      const color = palettes[Math.floor(random() * palettes.length)]
      b.local(p, yaw(s), () => {
        // Dedicated vertical facade proportions select the tiled window shader.
        b.box(0, h * 0.5 - 3, 0, width, h + 6, night ? 14.51 : 14.39, color)
        b.box(0, h + 0.225, 0, width + 0.72, 0.59, 15.03, night ? 0x253040 : 0x625346)
        b.box(0, h + 1.7, 0, width * 0.72, 2.87, 10.52, 0x5a5650)
        if (!night && near) {
          for (let y = 7.92; y < h - 1; y += 6.3) {
            b.box(-k * (width * 0.5 + 0.47), y, 0, 1.1, 0.29, 12.5, 0x998d79)
            b.box(-k * (width * 0.5 + 0.93), y + 0.67, 0, 0.09, 0.83, 12.46, 0x454241)
          }
          b.box(-k * (width * 0.5 + 0.04), h * 0.5, -6.67, 0.21, h, 0.27, 0x4b4240)
        }
      })
      if (!night) {
        if (near) {
          const shop = pos(s, k * (x - 0.5 * width), 0)
          const awning = [0x235254, 0x873b31, 0x304760, 0xe3b04a][j % 4]
          b.local(shop, yaw(s), () => {
            b.box(-0.06 * k, 1.089, 0, 0.33, 4.51, 13.97, 0x283b43)
            b.box(-0.19 * k, 3.355, 0, 0.52, 0.82, 13.97, awning)
            b.box(-0.86 * k, 2.963, 0, 1.896, 0.171, 13.95, awning)
            for (const z of [-6.59, -3.55, 0, 3.55, 6.59])
              b.box(-0.225 * k, 1.05, z, 0.26, 4.4, 0.215, 0x463b36)
            if (j % 2) {
              b.box(-1.05 * k, 5.61, 5.12, 1.96, 2.23, 0.37, awning)
              b.box(-1.97 * k, 5.61, 5.12, 0.125, 2.37, 0.42, 0x3a3939)
            }
          })
          lit.local(shop, yaw(s), () => {
            lit.box(-1.77 * k, 2.861, 0, 0.093, 0.087, 13.93, 0xffce84)
            if (j % 2)
              for (let i = 0; i < 3; i++)
                lit.box(-1.1 * k, 4.96 + i * 0.6, 5.325, 1.13, 0.174, 0.05, 0xffc89c)
          })
        }
        poles.box(p.x, p.y + h + 3, p.z, 3.1, 4.56, 3.1, 0x5f5548)
        poles.box(p.x, p.y + h + 5.41, p.z, 3.34, 0.39, 3.34, 0x393737)
      } else {
        lit.local(p, yaw(s), () => {
          for (const z of side) lit.box(-k * width * 0.5, h * 0.5, z * 7.24, 0.22, h, 0.22, sign)
          for (let y = h - 2; y > 8; y -= 12) lit.box(0, y, 7.27, width * 0.987, 0.37, 0.165, sign)
          lit.box(0, h + 0.66, 0, width + 0.31, 0.175, 14.97, sign)
        })
      }
    }
  }
  if (night) return
  const s = start + 128
  b.local(pos(s, 0), yaw(s), () => {
    for (const k of side) {
      b.box(12.97 * k, 1.54, 0, 2.05, 13, 4.11, 0x797269)
      b.box(0, 8.41, k * 3.97, 41.43, 1.56, 0.41, 0x4d555a)
      for (let x = -13; x <= 13; x += 2.6) b.box(x, 8.33, k * 4.28, 0.36, 1.69, 0.31, 0x795541)
    }
    b.box(0, 8.94, 0, 42, 0.58, 8.63, 0x777474)
    b.box(0, 9.97, 0, 42, 1.52, 8.29, 0x6b6258)
  })
  for (const k of side) {
    const p = pos(s, k * 6.2, 7.81)
    lit.box(p.x, p.y, p.z, 1.13, 0.26, 5.2, 0xffae5f, yaw(s))
  }
}

function longBay(ctx: Layout) {
  const { start, end, b, poles, lit, pos, yaw } = ctx
  const ivory = 0xbcbeb7,
    blue = 0x264259
  const center = start + (end - start) * 0.5
  b.local(pos(center, 0), yaw(center), () => {
    for (const k of side) {
      b.box(k * 12, 14.49, 0, 2.49, 76, 4, ivory)
      for (const z of side) b.box(k * 12, 25, z * 2.04, 0.91, 49, 0.149, blue)
      b.box(k * 12, 51.59, 0, 3.37, 2.56, 4.42, blue)
      b.beam(new T.Vector3(k * 11.61, 6, 0), new T.Vector3(k * 7.4, 14.7, 0), 1.7, ivory, 2.51)
    }
    for (const y of [15, 44, 50]) b.box(0, y, 0, 23.81, 1.68, 2.5, ivory)
    for (let i = -10; i < 10; i += 2.5)
      b.beam(new T.Vector3(i, 44.7, 0), new T.Vector3(i + 2.5, 49.4, 0), 0.47, blue)
  })
  for (const k of side) {
    const cable = (s: number) => {
      const t = 1 - Math.abs(s - center) / 128
      return pos(s, k * 11.43, 7.31 + 44.46 * t * t)
    }
    const lamp = pos(center, k * 12, 53.17)
    lit.box(lamp.x, lamp.y, lamp.z, 0.61, 0.77, 0.61, 0xff2734)
    for (let s = start; s < end; s += 8) {
      const node = cable(s)
      poles.beam(node, cable(s + 8), 0.481, blue)
      if (s !== center) poles.beam(node, pos(s, k * 10.39, 0.25), 0.127, 0xaeb6bb)
      b.run(pos(s, k * 10.31, -0.4), pos(s + 8, k * 10.31, -0.4), 0.93, 1.19, blue)
      lit.box(node.x, node.y + 0.186, node.z, 0.23, 0.31, 0.23, 0xffbc72)
    }
  }
  if (start % 768 === 0) beacon(ctx, start + 58, 103)
}

// A broadleaf bough is drawn from a short branching stem and stippled leaf
// clusters. Crossed, tilted boughs share opaque bark texels with the trunk.
function broadleaves() {
  const n = 128,
    data = new Uint8Array(n * n * 4)
  let state = 57514
  const rand = () => (state = (Math.imul(state, 1664525) + 1013904223) >>> 0) / 4294967296
  function dot(x: number, y: number, r: number, shade: number) {
    for (let px = Math.round(x - r); px <= x + r; px++)
      for (let py = Math.round(y - r); py <= y + r; py++) {
        if (px < 0 || px >= n || py < 0 || py >= n || (px - x) ** 2 + (py - y) ** 2 > r * r) continue
        const a = (py * n + px) * 4
        data[a] = data[a + 1] = data[a + 2] = shade
        data[a + 3] = 255
      }
  }
  for (let y = 0; y < 102; y++) dot(64 + 0.05 * y, y, 2.4 - 0.017 * y, 91)
  for (let i = 0; i < 28; i++) {
    const a = i * 2.39996,
      r = 20 + rand() * 31
    const x = 64 + r * Math.cos(a),
      y = 68 + r * 0.84 * Math.sin(a)
    const stem = y * 0.4
    for (let j = 0; j < 60; j++) dot(64 + ((x - 64) * j) / 60, stem + ((y - stem) * j) / 60, 1.17, 98)
    for (let j = 0; j < 80; j++) {
      const theta = rand() * tau,
        span = 18 * rand()
      dot(
        x + span * Math.cos(theta),
        y + span * Math.sin(theta),
        0.95 + rand() * 2.39,
        92 + rand() * 102 + y * 0.53,
      )
    }
  }
  dot(64, 4, 3, 255)
  const tex = new T.DataTexture(data, n, n)
  tex.minFilter = T.LinearMipmapLinearFilter
  tex.magFilter = T.LinearFilter
  tex.generateMipmaps = true
  tex.needsUpdate = true
  return tex
}

function hardwood() {
  const xyz: number[] = [],
    uv: number[] = [],
    colors: number[] = [],
    index: number[] = []
  for (let i = 0; i < 5; i++) {
    const a = (tau * i) / 5,
      x = Math.cos(a),
      z = Math.sin(a)
    const p = xyz.length / 3,
      q = 2 * ((i + 1) % 5)
    xyz.push(0.018 * x, -0.16, 0.018 * z, 0.008 * x, 0.61, 0.008 * z)
    uv.push(0.5, 0.03, 0.5, 0.03)
    colors.push(0.18, 0.14, 0.092, 0.13, 0.091, 0.059)
    index.push(p, p + 1, q, q, p + 1, q + 1)
  }
  for (let i = 0; i < 13; i++) {
    const a = 2.39996 * i,
      dx = Math.cos(a),
      dz = Math.sin(a)
    const base = 0.22 + 0.025 * i,
      spread = 0.24 - 0.013 * i,
      crown = 0.73 + 0.026 * i + 0.066 * Math.cos(i * 3.63)
    const p = xyz.length / 3
    for (const sign of side) {
      const w = sign * (0.239 + 0.04 * Math.cos(i * 7.43))
      xyz.push(-dz * w, base, dx * w, dx * spread - dz * w, crown + 0.036 * sign, dz * spread + dx * w)
      const u = sign < 0 ? 0 : 1
      uv.push(u, 0, u, 1)
      colors.push(0.31, 0.28, 0.26, 1.07, 1.08, 0.87)
    }
    index.push(p, p + 1, p + 2, p + 2, p + 1, p + 3)
  }
  const g = new T.BufferGeometry()
  g.setAttribute('position', new T.Float32BufferAttribute(xyz, 3))
  g.setAttribute('uv', new T.Float32BufferAttribute(uv, 2))
  g.setAttribute('color', new T.Float32BufferAttribute(colors, 3))
  g.setIndex(index)
  g.computeVertexNormals()
  return g
}
const crown = hardwood()
const branches = new T.MeshStandardMaterial({
  map: broadleaves(),
  alphaTest: 0.4,
  roughness: 0.89,
  vertexColors: true,
  side: T.DoubleSide,
})

function avenue({ start, stage, random, pos, group }: Layout) {
  const spring = stage === 1,
    city = stage === 5
  const palette = spring
    ? [0x9bca55, 0x80ad4a, 0xffc5bd, 0xc1da7f]
    : [0xe9921e, 0xffb826, 0xbd4519, 0xc77a1c, 0xeb6422]
  const n = spring ? 13 : city ? 22 : 28
  const mesh = new T.InstancedMesh(crown, branches, n)
  const matrix = new T.Matrix4()
  for (let i = 0; i < n; i++) {
    const k = spring ? 1 : side[i % 2]
    let s =
      start +
      (spring
        ? (i + 1) * 18
        : city
          ? 10 + (i % 11) * 23 + random() * 3
          : 7 + (((i * 13) % n) + random()) * 8.6)
    if (city) for (const gap of [46, 128, 190]) if (Math.abs(s - start - gap) < 9) s = start + gap - 11.42
    const x = spring ? 13.6 : city ? 12.56 + random() * 0.68 : 15.8 + random() * 16
    const h = spring ? 3.7 + random() * 2.28 : city ? 4.4 + random() * 2.7 : 4.5 + random() * 6.6
    const point = pos(s, x * k, shoreHeight(s, x, k) - 0.17)
    const w = h * (city ? 0.69 : 0.83 + random() * 0.34)
    mesh.setMatrixAt(
      i,
      matrix
        .makeRotationY(random() * tau)
        .scale(new T.Vector3(w, h, w))
        .setPosition(point),
    )
    mesh.setColorAt(i, scratch.setHex(palette[Math.floor(random() * palette.length)]))
  }
  mesh.userData.coarse = Math.ceil(n * 0.52)
  mesh.computeBoundingSphere()
  group.add(mesh)
}

// The ploughed ridge is beyond x=8.9, outside all patch ellipses. Its end
// profile depends only on distance so streamed sections join exactly.
function snowbanks({ start, end, group, pos }: Layout) {
  const xyz: number[] = [],
    colors: number[] = [],
    idx: number[] = []
  for (const k of side)
    for (let s = start; s <= end; s += 4) {
      const strength = stageAt(start - 1) < 6 ? smoothstep(s, start, start + 39) : 1
      const drift = 0.49 + 0.26 * Math.cos(0.19 * s + k) + 0.22 * Math.sin(0.47 * s - 0.4 * k)
      const outer = 9.37 - 0.43 * drift
      for (let i = 0; i < 3; i++) {
        const x = i === 0 ? outer : i === 1 ? 9.68 : 10.18
        const h = i === 0 ? -0.024 : i === 1 ? 0.073 + 0.21 * drift : 0.283 + 0.149 * drift
        const p = pos(s, x * k, lerp(-0.04, h, strength))
        xyz.push(p.x, p.y, p.z)
        if (i === 0) colors.push(0.23, 0.28, 0.32)
        else colors.push(0.64 + 0.15 * drift, 0.79 + 0.12 * drift, 0.97)
        if (i === 0 || s === start) continue
        const j = xyz.length / 3 - 1
        if (k > 0) idx.push(j - 4, j - 3, j - 1, j - 1, j - 3, j)
        else idx.push(j - 4, j - 1, j - 3, j - 1, j, j - 3)
      }
    }
  const g = new T.BufferGeometry()
  g.setAttribute('position', new T.Float32BufferAttribute(xyz, 3))
  g.setAttribute('color', new T.Float32BufferAttribute(colors, 3))
  g.setIndex(idx)
  g.computeVertexNormals()
  const snow = new T.Mesh(g, driftMaterial)
  snow.receiveShadow = true
  group.add(snow)
}
const driftMaterial = new T.MeshStandardMaterial({ roughness: 0.87, vertexColors: true, emissive: 0x283444 })

export function landscape(ctx: Layout) {
  const { stage } = ctx
  if ((stage >= 1 && stage <= 5) || stage === 7) terrain(ctx)
  if (stage >= 6) snowbanks(ctx)
  switch (stage) {
    case 1:
      fishingTown(ctx)
      grove(ctx)
      avenue(ctx)
      break
    case 3:
      grove(ctx)
      summit(ctx)
      break
    case 4:
      grove(ctx)
      windFarm(ctx)
      avenue(ctx)
      break
    case 5:
      tenements(ctx, false)
      streetCorners(ctx)
      avenue(ctx)
      break
    case 6:
      longBay(ctx)
      break
    case 7:
      tenements(ctx, true)
      break
  }
}
