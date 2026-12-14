import * as T from 'three'
import { STAGE_LENGTH, frost } from './course'

function texture(data: Uint8Array, w: number, h: number) {
  const map = new T.DataTexture(data, w, h)
  map.magFilter = T.LinearFilter
  map.minFilter = T.LinearMipmapLinearFilter
  map.generateMipmaps = true
  map.needsUpdate = true
  return map
}

// A packed relief atlas. The top half is a long side, the bottom half is
// four door pairs. R = cavity shade, GB = normal slopes, A = paint/metal mask.
function freight() {
  const w = 1024,
    h = 512
  const canvas = document.createElement('canvas')
  canvas.width = w
  canvas.height = h
  const c = canvas.getContext('2d', { willReadFrequently: true })!
  const rect = (x: number, y: number, width: number, height: number, shade: number) => {
    c.fillStyle = 'rgb(' + shade + ',' + shade + ',' + shade + ')'
    c.fillRect(x, y, width, height)
  }
  function flange(x: number, y: number, width: number, height: number) {
    rect(x, y, width, height, 44)
    rect(x + 2, y + 2, width - 4, height - 4, 188)
  }
  function frame(width: number) {
    for (const x of [0, width - 13]) flange(x, 0, 13, 256)
    for (const y of [0, 242]) {
      flange(0, y, width, 14)
      for (const x of [0, width - 19]) {
        flange(x, y, 19, 14)
        rect(x + 5, y + 4, 9, 6, 20)
      }
    }
  }
  // Pressed panels with sloping webs between the flat sections.
  function press(x: number, y: number, width: number, height: number, vertical: boolean) {
    const g = c.createLinearGradient(x, y, x + (vertical ? width : 0), y + (vertical ? 0 : height))
    for (const p of [0, 0.18, 0.33, 0.67, 0.82, 1])
      g.addColorStop(p, p > 0.2 && p < 0.8 ? '#535353' : '#ababab')
    c.fillStyle = g
    c.fillRect(x, y, width, height)
  }
  rect(0, 0, w, h, 120)
  for (let i = 0; i < 35; i++) press(22 + i * 28, 18, 28, 220, true)
  frame(w)
  function doors(mark: boolean) {
    for (let variant = 0; variant < 4; variant++) {
      c.save()
      c.translate(256 * variant, 256)
      if (!mark) frame(256)
      for (const x of [14, 128]) {
        if (!mark) {
          rect(x, 14, 114, 228, 38)
          for (let y = 18; y < 235; y += 44) press(x + 4, y, 106, 44, false)
        }
        for (const u of [x + 19, x + 91]) {
          rect(u, 12, 5, 232, mark ? 193 : 211)
          for (const y of [20, 85, 149, 222]) rect(u - 2, y, 9, 11, mark ? 116 : 244)
          rect(u < x + 56 ? u : u - 23, 181, 28, 5, mark ? 201 : 250)
        }
      }
      if (mark) {
        c.fillStyle = '#eeeeee'
        c.font = 'bold 10px monospace'
        c.fillText('WCHU ' + (2714 + 813 * variant), 157, 37)
        c.fillText('42G1', 157, 50)
        c.font = 'bold 7px monospace'
        for (const [i, text] of ['MAX.GROSS', 'TARE', 'NET', 'CU.CAP.'].entries())
          c.fillText(text, 158, 92 + i * 10)
        rect(45, 186, 33, 22, 74)
        for (let y = 190; y < 205; y += 4) rect(48, y, 26, 1, 224)
      }
      c.restore()
    }
  }
  doors(false)
  const relief = c.getImageData(0, 0, w, h).data
  rect(0, 0, w, h, 128)
  doors(true)
  c.font = 'bold 13px monospace'
  c.fillStyle = '#eeeeee'
  c.fillText('WCHU 730 225', 881, 38)
  // Faded geometric shipping mark, independent of the panel colour.
  c.transform(1, 0, -0.36, 1, 0, 0)
  for (let i = 0; i < 3; i++) rect(124 + i * 30, 82 + i * 11, 21, 67 - i * 11, 219)
  const packed = c.getImageData(0, 0, w, h).data
  for (let y = 0; y < h; y++) {
    const tileWidth = y < 256 ? w : 256
    for (let x = 0; x < w; x++) {
      const i = (x + w * y) * 4
      packed[i + 3] = packed[i]
      packed[i] = 47 + relief[i]
      // Keep the finite differences inside the current atlas tile.
      packed[i + 1] =
        x % tileWidth === 0 || x % tileWidth === tileWidth - 1
          ? 128
          : 128 + (relief[i - 4] - relief[i + 4]) * 0.95
      packed[i + 2] =
        y % 256 === 0 || y % 256 === 255 ? 128 : 128 + (relief[i + 4 * w] - relief[i - 4 * w]) * 0.95
    }
  }
  const map = texture(new Uint8Array(packed.buffer), w, h)
  map.anisotropy = 4
  return map
}

// Tileable oxidation, rain streaks and aggregate. Baked once, never per frame.
function patina() {
  const size = 256
  let seed = 3717
  const random = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296
  const noise = Float32Array.from({ length: size * size }, random)
  const data = new Uint8Array(size * size * 4)
  function field(x: number, y: number, width: number, height = width) {
    const u = (x * width) / size,
      v = (y * height) / size
    const left = Math.floor(u),
      top = Math.floor(v)
    const right = (left + 1) % width,
      bottom = (top + 1) % height
    const a = u - left,
      b = v - top
    return (
      (noise[left + size * top] * (1 - a) + noise[right + size * top] * a) * (1 - b) +
      (noise[left + size * bottom] * (1 - a) + noise[right + size * bottom] * a) * b
    )
  }
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const i = y * size + x
      data[4 * i] = 130 * field(x, y, 4) + 81 * field(x, y, 13) + 44 * field(x, y, 43)
      data[4 * i + 1] = 124 * field(x, y, 56, 3) + 131 * field(x, y, 157, 7)
      data[4 * i + 2] = 155 * field(x, y, 36) + 100 * field(x, y, 96)
      data[4 * i + 3] = 255 * noise[i]
    }
  }
  const map = texture(data, size, size)
  map.wrapS = map.wrapT = T.RepeatWrapping
  return map
}

// One tile of filtered noise serves both the steel weathering and the
// mineral and gravel detail on the roadside. Both materials live with the scene.
export const mineralGrain = patina()

const varyings = `
  varying vec4 vPlate;
  varying vec4 vPlateAxis;
  varying vec2 vPatinaOffset;
  varying float vFrost;
`

// Instanced unit boxes have independent nonuniform scales. Preserve metre-sized
// details on long crane beams and short posts, even on their rotated end caps.
const projectPlate = `
  mat4 fixture = mat4(1.0);
  #ifdef USE_INSTANCING
    fixture = instanceMatrix;
  #endif
  vFrost=uFrost[int(clamp(floor(-fixture[3].z/${STAGE_LENGTH}.0),0.,7.))]
          * smoothstep(.46,.94,normalize(mat3(fixture)*normal).y);
  vec3 sizeM = vec3(length(fixture[0].xyz), length(fixture[1].xyz), length(fixture[2].xyz));
  vec3 tangentU = vec3(normal.z + abs(normal.y), 0., -normal.x);
  vec3 tangentV = cross(normal, tangentU);
  vPlate = vec4(uv, dot(sizeM, abs(tangentU)), dot(sizeM, abs(tangentV)));
  float face = 0.;
  if (all(lessThan(abs(sizeM - vec3(2.55,2.53,12.)), vec3(.18)))) {
    face = abs(normal.z) > .5 ? 2. : abs(normal.x);
  } else if (abs(sizeM.x-.48) < .02 && abs(sizeM.y-.55) < .02) {
    face = 3.;
  } else if((abs(sizeM.z-13.8)<.02 || abs(sizeM.z-14.39)<.02 || abs(sizeM.z-14.51)<.02) && sizeM.x>=10. && sizeM.y>5. && abs(normal.y)<.1) {
    face = sizeM.z>14.45 ? 5. : 4.;
  }
  vPlateAxis = vec4(normalize(mat3(modelViewMatrix) * mat3(fixture) * tangentU), face);
  vPatinaOffset = fract(fixture[3].xz * vec2(.3423,.1927) + fixture[3].y * vec2(.773,.423));
`

const weatherPlate = `
  vec2 metres = vPlate.xy * vPlate.zw;
  vec2 border = min(vPlate.xy, 1. - vPlate.xy) * vPlate.zw;
  vec2 pixel = max(fwidth(metres), vec2(.001));
  vec2 bevel = 1. - smoothstep(vec2(.001), vec2(.022) + pixel, border);
  bevel *= min(vec2(1.), .028 / pixel);
  float edge = max(bevel.x, bevel.y);
  vec4 dirt = texture2D(uPatina, metres * .29 + vPatinaOffset);
  float frameShade = 1.;
  float mark = 0.;
  vec2 slope = (2. * vPlate.xy - 1.) * bevel * .42;
  bool concrete = vPlateAxis.w > 2.5;
  bool freight = vPlateAxis.w > .5 && !concrete;
  if (freight) {
    bool door = vPlateAxis.w > 1.5;
    vec2 tile = vec2(vPlate.x, 1. - vPlate.y);
    tile = mix(vec2(.007), vec2(.993), tile);
    if (door) tile.x = (tile.x + floor(vPatinaOffset.x * 4.)) * .25;
    tile.y = (tile.y + (door ? 1. : 0.)) * .5;
    vec4 panel = texture2D(uFreight, tile);
    frameShade = panel.r * 1.06;
    slope += (panel.gb - .502) * 2.;
    mark = (panel.a - .502) * 2.;
    if (!door) mark *= smoothstep(.22,.6,vPatinaOffset.y);
  }
  float rain = smoothstep(.51,.88,dirt.g) * (.4 + .6 * vPlate.y);
  float base = 1. - smoothstep(0., .37, metres.y);
  float seam = 1. - smoothstep(.0,.17,min(border.x,border.y));
  float stain = dirt.r*.49 + dirt.b*.4 + dirt.a*.11;
  float rust = smoothstep(.72,.875,stain + seam*.17 + rain*.17 + base*.07);
  float scuff = smoothstep(.52,.91,dirt.b + edge*.32) * edge;
  float grain = dirt.a - .5;
  if (vPlateAxis.w > 3.5) {
    // Recessed bays with dusk reflections. Fade mullions below one pixel.
    vec2 cells = max(vec2(1.),floor(vPlate.zw / vec2(2.3,3.45)));
    vec2 bay = vPlate.xy*cells;
    vec2 feather = clamp(pixel*cells/vPlate.zw,.018,.46);
    vec2 frame = smoothstep(vec2(.38,.284)-feather,vec2(.38,.284)+feather,abs(fract(bay)-.5));
    float glass = (1.-frame.x)*(1.-frame.y)*smoothstep(.3,.95,min(border.x,border.y));
    float light = fract(dot(floor(bay),vec2(.143,.357))+vPatinaOffset.x);
    vec3 reflected = mix(vec3(.043,.068,.089),vec3(.35,.32,.29),vPlate.y*.58);
    diffuseColor.rgb=mix(diffuseColor.rgb*(.68+.35*dirt.r),reflected,glass);
    if (vPlateAxis.w>4.5) {
      vec3 litPane=mix(vec3(.13,.4,.88),vec3(.95,.49,.18),step(.46,vPatinaOffset.y));
      totalEmissiveRadiance+=glass*step(.62,light)*litPane;
    } else totalEmissiveRadiance+=glass*step(.92,light)*vec3(.82,.51,.2);
    roughnessFactor=.76-.5*glass;
    metalnessFactor=.11*glass;
  } else if (concrete) {
    diffuseColor.rgb *= max(.12, .35 + .65*dirt.r + .18*dirt.b + grain*.42 - .22*base - .23*rain);
    roughnessFactor = .86;
    metalnessFactor = .02;
    slope += (dirt.ba - .5) * .22;
  } else {
    vec3 paint = mix(diffuseColor.rgb, vec3(.72,.69,.58), max(0.,mark) * (.57 + .37*dirt.r));
    paint *= 1. + min(0.,mark);
    paint *= .66 + .59*dirt.r + grain*.24 - .26*rain - .18*base;
    paint = mix(paint, vec3(.16,.046,.014) * (.54 + dirt.b), rust);
    paint = mix(paint, vec3(.44,.42,.39), scuff*.68);
    diffuseColor.rgb = paint * frameShade;
    roughnessFactor = clamp(.38 + .27*dirt.r + .14*dirt.b + .29*rust - .27*scuff, .25, .96);
    metalnessFactor = .28 - .22*rust + .44*scuff;
    slope += (dirt.ba - .5) * (.052 + rust*.17);
  }
  if(vFrost>.01) {
    diffuseColor.rgb=mix(diffuseColor.rgb,vec3(.64,.78,.9)*(.74+.35*dirt.b),vFrost);
    roughnessFactor=mix(roughnessFactor,.87,vFrost);
    metalnessFactor*=1.-vFrost;
  }
  normal = normalize(normal + slope.x * vPlateAxis.xyz + slope.y * cross(normal, vPlateAxis.xyz));
`

export function detailMaterial(): T.MeshStandardMaterial {
  const material = new T.MeshStandardMaterial({ roughness: 0.63, metalness: 0.28 })
  const panels = freight(),
    weather = mineralGrain
  material.onBeforeCompile = (shader) => {
    shader.uniforms.uFrost = { value: frost }
    shader.uniforms.uFreight = { value: panels }
    shader.uniforms.uPatina = { value: weather }
    shader.vertexShader =
      'uniform float uFrost[8];\n' +
      varyings +
      shader.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\n' + projectPlate)
    shader.fragmentShader =
      varyings +
      'uniform sampler2D uFreight, uPatina;\n' +
      shader.fragmentShader.replace(
        '#include <normal_fragment_maps>',
        '#include <normal_fragment_maps>\n' + weatherPlate,
      )
  }
  material.addEventListener('dispose', () => {
    panels.dispose()
    weather.dispose()
  })
  return material
}

// Height fields for the bay. Each headland has a sloping foreshore, fluted
// ridges and a lee slope. Bake the low sun into vertex colours so the terrain
// does not contribute any shadow-map draws or additional textures.
const seaLevel = -14
const tau = Math.PI * 2
function terrainNoise(x: number, y: number) {
  const ix = Math.floor(x),
    iy = Math.floor(y)
  const sample = (dx: number, dy: number) => {
    let h = Math.imul(ix + dx, 374761393) + Math.imul(iy + dy, 668265263)
    h = Math.imul(h ^ (h >>> 13), 1274126177)
    return ((h ^ (h >>> 16)) >>> 0) / 4294967296
  }
  const a = x - ix,
    b = y - iy
  const u = a * a * (3 - 2 * a),
    v = b * b * (3 - 2 * b)
  return T.MathUtils.lerp(
    T.MathUtils.lerp(sample(0, 0), sample(1, 0), u),
    T.MathUtils.lerp(sample(0, 1), sample(1, 1), u),
    v,
  )
}

function headland(layer: number, sun: T.Vector3, climate: T.Vector4) {
  const segments = [432, 368, 320][layer],
    rows = [8, 7, 6][layer]
  const vertices: number[] = [],
    indices: number[] = [],
    colors: number[] = []
  const radius = [570, 965, 1460][layer]
  const base = new T.Color([0x495761, 0x776f70, 0xa08f81][layer])
  const haze = new T.Color(0xc5b7a7),
    glint = new T.Color(0xffc082)
  const ridge = new T.BufferGeometry()
  for (let row = 0; row <= rows; row++) {
    const r = row / rows
    for (let i = 0; i < segments; i++) {
      const a = (tau * i) / segments,
        dx = Math.sin(a),
        dz = -Math.cos(a)
      const seed = 23 * layer
      const mass = terrainNoise(dx * 4 + seed, dz * 4 + 7)
      const spur = terrainNoise(dx * 17 + seed + r * 1.6, dz * 17 + 0.5 * r)
      const crag = terrainNoise(dx * 46 + seed - r * 3, dz * 46 + r * 2)
      const rock = terrainNoise(dx * 155 + seed + r * 7, dz * 155 + r * 7)
      const dist = radius * (0.68 + 0.48 * r + 0.066 * (mass - 0.5) + 0.055 * (spur - 0.5))
      const crest = 0.71 + 0.21 * (spur - 0.5) + 0.07 * (crag - 0.5)
      const taper = Math.max(0, 1 - Math.abs(r - crest) / (r < crest ? crest : 1 - crest))
      const rise =
        0.036 +
        0.028 * layer +
        0.096 * (mass - 0.38) +
        0.038 * (spur - 0.5) +
        0.019 * (crag - 0.5) +
        0.009 * (rock - 0.5)
      let high = radius * Math.max(0.016, rise)
      // Leave a saddle under the sun instead of eclipsing it on the bridge.
      const sunward = Math.max(0, dx * sun.x + dz * sun.z)
      high = Math.min(high, radius * (0.19 - 0.067 * sunward ** 35))
      const top = (high + 17) * taper + 8 * (spur - 0.5) * taper
      vertices.push(dx * dist, seaLevel - 2 + top, dz * dist)
      if (row > 0) {
        const now = row * segments + i,
          next = row * segments + ((i + 1) % segments)
        indices.push(now - segments, next - segments, now, now, next - segments, next)
      }
    }
  }
  ridge.setAttribute('position', new T.Float32BufferAttribute(vertices, 3))
  ridge.setIndex(indices)
  ridge.computeVertexNormals()
  const normals = ridge.getAttribute('normal')
  const normal = new T.Vector3(),
    dir = new T.Vector3(),
    shade = new T.Color()
  for (let i = 0; i < normals.count; i++) {
    normal.fromBufferAttribute(normals, i)
    dir.fromArray(vertices, i * 3)
    const h = Math.max(0, dir.y - seaLevel)
    const proximity = Math.exp(-h / (radius * 0.032))
    const dust = Math.max(0, dir.normalize().dot(sun)) ** 17
    const light = Math.max(0, normal.dot(sun))
    const facing = 0.16 * normal.x - 0.12 * normal.z
    shade.copy(base).multiplyScalar(0.82 + 0.42 * light + facing * (1 - 0.28 * layer))
    shade.lerp(glint, (0.085 + 0.24 * light) * dust + 0.08 * light)
    shade.lerp(haze, 0.15 + 0.07 * layer + proximity * 0.42 + 0.17 * dust)
    colors.push(shade.r, shade.g, shade.b)
  }
  ridge.setAttribute('color', new T.Float32BufferAttribute(colors, 3))
  const stone = new T.MeshBasicMaterial({ vertexColors: true, fog: false })
  stone.onBeforeCompile = (shader) => {
    shader.uniforms.climate = { value: climate }
    shader.vertexShader =
      'uniform vec4 climate;\n' +
      shader.vertexShader.replace(
        '#include <color_vertex>',
        `#include <color_vertex>
      float powder=climate.w*smoothstep(12.,39.,position.y)*(.37+.61*max(0.,normal.y));
      vColor.rgb=mix(vColor.rgb,vec3(.69,.81,.88),powder);
    `,
      )
  }
  return new T.Mesh(ridge, stone)
}

function bayWater(sun: T.Vector3) {
  // One small height field, sampled at two crossing headings. Sampled in
  // world metres to prevent the pattern from sticking to the chase camera.
  const n = 128,
    field = new Float32Array(n * n),
    rgba = new Uint8Array(n * n * 4)
  for (let y = 0; y < n; y++)
    for (let x = 0; x < n; x++) {
      const u = (tau * x) / n,
        v = (tau * y) / n
      field[y * n + x] =
        0.57 * Math.sin(u * 3 + v * 9 + 1.8 * Math.sin(u * 2 - v * 2)) +
        0.36 * Math.sin(5 * u - 5 * v + Math.cos(4 * u + 2 * v)) +
        0.18 * Math.sin(8 * u + 19 * v + Math.cos(6 * u - v)) +
        0.26 * (terrainNoise(x * 0.19, y * 0.3) - 0.5)
    }
  for (let y = 0; y < n; y++)
    for (let x = 0; x < n; x++) {
      const at = (i: number, j: number) => field[((j + n) % n) * n + ((i + n) % n)]
      const k = 4 * (y * n + x)
      rgba[k] = T.MathUtils.clamp(128 + 157 * (at(x + 1, y) - at(x - 1, y)), 0, 255)
      rgba[k + 1] = T.MathUtils.clamp(128 + 114 * (at(x, y + 1) - at(x, y - 1)), 0, 255)
      rgba[k + 2] = T.MathUtils.clamp(128 + 94 * at(x, y), 0, 255)
      rgba[k + 3] = 255
    }
  const waves = texture(rgba, n, n)
  waves.wrapS = waves.wrapT = T.RepeatWrapping
  waves.anisotropy = 4
  const material = new T.ShaderMaterial({
    uniforms: {
      tint: { value: new T.Color() },
      waves: { value: waves },
      sun: { value: sun },
      clock: { value: 0 },
    },
    vertexShader: `
      varying vec3 point;
      void main() {
        point=(modelMatrix*vec4(position,1.)).xyz;
        gl_Position=projectionMatrix*viewMatrix*vec4(point,1.);
      }`,
    fragmentShader: `
      varying vec3 point;
      uniform sampler2D waves;
      uniform vec3 tint;
      uniform vec3 sun;
      uniform float clock;
      void main() {
        vec3 ray = point - cameraPosition;
        float d=length(ray);
        ray/=d;
        vec2 p = point.xz;
        vec3 a = texture2D(waves,p/vec2(119.,68.) + vec2(.004,.006)*clock).rgb-.5;
        vec3 b = texture2D(waves,mat2(.72,.7,-.7,.72)*p/vec2(36.,24.) + vec2(.007,-.017)*clock).rgb-.5;
        vec2 slope = a.xy*.39 + b.xy*.24;
        vec3 n = normalize(vec3(slope.x,1.,slope.y));
        vec3 reflected=reflect(ray,n);
        float sunRay=max(0.,dot(reflected,sun));
        float horizon=1.-smoothstep(.02,.38,reflected.y);
        vec3 color=mix(vec3(.058,.113,.141),vec3(.234,.246,.253),.02+.72*horizon);
        color*=.84+.45*a.z+.24*b.z;
        color+=vec3(1.,.67,.32)*(.6*pow(sunRay,28.)+4.6*pow(sunRay,840.));
        color=mix(color,vec3(.535,.448,.392),smoothstep(160.,740.,d)*.88);
        gl_FragColor=vec4(color*tint,1.);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  })
  const sea = new T.Mesh(new T.PlaneGeometry(4400, 7880).rotateX(-Math.PI / 2), material)
  sea.position.y = seaLevel
  return sea
}

export function bay(scene: T.Scene, sun: T.Vector3, climate: T.Vector4) {
  const water = bayWater(sun)
  const hills = [0, 1, 2].map((layer) => headland(layer, sun, climate))
  water.renderOrder = 90
  hills.forEach((mesh, i) => {
    mesh.renderOrder = 80 + i
  })
  scene.add(water, ...hills)
  return (camera: T.Camera, tint: T.Color) => {
    water.position.z = camera.position.z
    water.material.uniforms.tint.value.copy(tint)
    water.material.uniforms.clock.value = performance.now() * 0.001
    // Nearby islands have stronger parallax. Bedrock stays at the waterline.
    hills.forEach((hill, i) => {
      hill.material.color.copy(tint)
      hill.position.set(
        camera.position.x * (0.35 + i * 0.23),
        0,
        camera.position.z - 70 + i * 35 - Math.sin(camera.position.z / 1500) * (72 - i * 33),
      )
    })
  }
}
