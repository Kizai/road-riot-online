import * as T from 'three'
import { STAGE_LENGTH } from './course'
import { tunnelDepth } from './tunnel'
import { patchAt, seasonAt } from './surface'

// Road rows occur every two metres, so every 96*i + 48 centre lies on a
// vertex row. Interpolate ABSOLUTE longitudinal distance: the gap between
// neighbouring cells then cannot interpolate through a phantom zero.
export function roadPatches(g: T.BufferGeometry, from: number, to: number, left: number, right: number) {
  const patch = new Float32Array(g.getAttribute('position').count * 3)
  let i = 0,
    index = NaN,
    area: ReturnType<typeof patchAt> = null
  for (let s = from; s <= to; s += 2) {
    const cell = Math.floor(s / 96)
    if (cell !== index) {
      index = cell
      area = patchAt(index)
    }
    for (const x of [left, right]) {
      patch[i++] = area ? (x - area.x) / area.halfWidth : 0
      patch[i++] = area ? Math.abs(s - area.s) / area.halfLength : 4
      patch[i++] = area?.kind ?? 0
    }
  }
  const tube = new Float32Array(patch.length / 3)
  for (let j = 0; j < tube.length; j++)
    tube[j] = T.MathUtils.smoothstep(tunnelDepth(from + 2 * Math.floor(j / 2)), 0, 7)
  g.setAttribute('tube', new T.BufferAttribute(tube, 1))
  g.setAttribute('patchCoord', new T.BufferAttribute(patch, 3))
}

function rng(seed: number) {
  return () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296
}

// One packed tile for the whole road. R/G hold leaf pigment/coverage, B/A
// hold the uneven frost and gravel fields. The repeated tile has no seams.
function deposits() {
  const n = 256,
    rand = rng(9551)
  const texels = new Uint8Array(n * n * 4)
  const idx = (x: number, y: number) => 4 * ((x & 255) + n * (y & 255))
  const noise = Float32Array.from({ length: n * n }, rand)
  const sample = (x: number, y: number, w: number) => {
    const i = x - (x % w),
      j = y - (y % w)
    const u = (x - i) / w,
      v = (y - j) / w
    const a = noise[idx(i, j) / 4],
      b = noise[idx(i + w, j) / 4],
      c = noise[idx(i, j + w) / 4],
      d = noise[idx(i + w, j + w) / 4]
    return (a + (b - a) * u) * (1 - v) + (c + (d - c) * u) * v
  }
  for (let y = 0; y < n; y++)
    for (let x = 0; x < n; x++) {
      const p = idx(x, y)
      texels[p + 2] = 128 * sample(x, y, 64) + 83 * sample(x, y, 16) + 44 * sample(x, y, 4)
      texels[p + 3] = noise[p / 4] * 255
    }
  for (let i = 0; i < 212; i++) {
    const x = Math.floor(rand() * n),
      y = Math.floor(rand() * n),
      angle = rand() * Math.PI * 2
    const a = Math.cos(angle),
      b = Math.sin(angle),
      r = 3 + rand() * 6,
      value = 45 + rand() * 197
    for (let u = -10; u <= 10; u++)
      for (let v = -10; v <= 10; v++) {
        const along = (u * a - v * b) / r,
          across = Math.abs(u * b + v * a) / r
        if (Math.abs(along) > 1 || across > (1 - along * along) * (0.46 + 0.13 * Math.sin(along * 12)))
          continue
        const offset = idx(x + u, y + v)
        texels[offset] = across < 0.044 ? 247 : value
        texels[offset + 1] = 255
      }
  }
  const texture = new T.DataTexture(texels, n, n)
  texture.wrapS = texture.wrapT = T.RepeatWrapping
  texture.minFilter = T.LinearMipmapLinearFilter
  texture.magFilter = T.LinearFilter
  texture.generateMipmaps = true
  texture.anisotropy = 2
  texture.needsUpdate = true
  return texture
}

type Climate = { weights: T.Vector4; clock: T.IUniform<number> }

export function seasonalRoad(mat: T.MeshStandardMaterial, climate: Climate) {
  const tile = deposits()
  const weather = new T.Vector2()
  mat.userData.weather = weather
  mat.addEventListener('dispose', () => tile.dispose())
  mat.onBeforeCompile = (sh) => {
    sh.uniforms.roadWeather = { value: weather }
    sh.uniforms.climate = { value: climate.weights }
    sh.uniforms.seasonTime = climate.clock
    sh.uniforms.deposits = { value: tile }
    sh.vertexShader =
      'attribute vec3 patchCoord; attribute float tube; varying float vTube; varying vec3 vPatch;\n' +
      sh.vertexShader.replace(
        '#include <begin_vertex>',
        '#include <begin_vertex>\n vPatch=patchCoord;vTube=tube;',
      )
    sh.fragmentShader =
      `
      varying vec3 vPatch; varying float vTube;
      uniform vec2 roadWeather;
      uniform vec4 climate;
      uniform sampler2D deposits;
      uniform float seasonTime;
    ` +
      sh.fragmentShader
        .replace(
          '#include <roughnessmap_fragment>',
          `
      vec2 road = vRoughnessMapUv;
      vec2 metre = vec2((road.x-.5)*20.6,road.y*20.);
      float margin = abs(road.x-.5);
      float shoulder = smoothstep(.415,.493,margin);
      float roughnessFactor = texture2D(roughnessMap,road).r;
      diffuseColor.rgb *= 1.-.31*shoulder;
      roughnessFactor=clamp(roughnessFactor+.1*shoulder+.27*roadWeather.x-.075*roadWeather.y-.05*climate.x,.17,.985);
      // Keep the painted lane dividers and two darker wheel paths legible
      // through the slush. The broad snow shelf stays outside the racing line.
      vec4 field = texture2D(deposits,metre*.31);
      float powder = field.b*.76+field.a*.24;
      float tracks = smoothstep(.16,.52,abs(fract(metre.x*.485)*2.-1.));
      float snow = climate.w * clamp(smoothstep(.31,.69,powder+.18*tracks)*(.07+.21*tracks)+
         smoothstep(.351,.445,margin+.086*(powder-.48)),0.,1.);
      float paint = smoothstep(.12,.38,diffuseColor.g);
      snow*=1.-paint*.91;
      diffuseColor.rgb=mix(diffuseColor.rgb,vec3(.64,.75,.88)*(.68+.48*powder),snow);
      roughnessFactor=mix(roughnessFactor,.86,snow);
      float wetLeaves=0.;
      float patchR2 = dot(vPatch.xy,vPatch.xy);
      // Depth fades with the same elliptical distance as the tyre forces.
      // Break up the shallows with gravel, leaving the footprint unchanged.
      float depth = 1. - patchR2;
      float shallows = depth + (powder - .53) * .82;
      float withinPatch = smoothstep(0.,.16,depth) * (.18+.82*smoothstep(.045,.48,shallows));
      float slick = 0.;
      float frozen = 0.;
      if(patchR2<1.){
        if (vPatch.z < 1.5) slick=withinPatch;
        else if (vPatch.z < 2.5) wetLeaves=withinPatch;
        else frozen=withinPatch;
      }
      float water = slick+frozen;
      if(water>0.){
        vec3 deep=mix(vec3(.014,.023,.032),vec3(.12,.21,.28),frozen);
        diffuseColor.rgb=mix(diffuseColor.rgb,deep*(.68+.56*powder),water*(.84-.53*paint));
        roughnessFactor=mix(roughnessFactor,.075+.072*field.b+.057*frozen,water);
      }
      if(climate.z+wetLeaves>.001){
        float drift=climate.z*smoothstep(.295,.434,margin+.13*(field.b-.5));
        float leaves=max(drift,wetLeaves*(.56+.44*smoothstep(.32,.63,powder)));
        vec3 bed=mix(vec3(.117,.026,.006),vec3(.39,.088,.008),field.b);
        float coverage=leaves*(.71+.29*powder)*(1.-paint*.47);
        diffuseColor.rgb=mix(diffuseColor.rgb,bed,coverage);
        vec3 pigment=mix(vec3(.39,.039,.003),vec3(1.,.54,.05),field.r);
        diffuseColor.rgb=mix(diffuseColor.rgb,pigment,leaves*field.g);
        roughnessFactor=mix(roughnessFactor,.18+.22*field.b,wetLeaves);
      }`,
        )
        .replace(
          '#include <normal_fragment_maps>',
          `#include <normal_fragment_maps>
      if(water>0.){
        // Flatten the aggregate and let small ripples catch the low sky.
        float phase = metre.y*11.7 + field.b*8. + metre.x*2.1;
        vec3 flatWater = mat3(viewMatrix)*vec3(.011*(field.b-.5),1.,.011*sin(phase+seasonTime*2.4*slick));
        normal = normalize(mix(normal,flatWater,water*.91));
      }`,
        )
        .replace(
          '#include <emissivemap_fragment>',
          `#include <emissivemap_fragment>
      if(water>0.){
        float wave=smoothstep(.63,.99,sin(12.*metre.y+field.b*6.+metre.x*1.2+seasonTime*2.*slick));
        vec3 glint=mix(vec3(.23,.30,.36),vec3(.32,.56,.7),frozen);
        float grazing=1.-clamp(dot(normalize(vViewPosition),normal),0.,1.);
        totalEmissiveRadiance+=glint*water*(.04+.19*grazing*grazing+.23*wave*powder+.08*field.b);
        totalEmissiveRadiance+=vec3(.26,.43,.58)*frozen*smoothstep(.56,.83,powder);
      }
      totalEmissiveRadiance+=vec3(.55,.155,.008)*wetLeaves*(.025+.59*field.g+.12*powder);
      totalEmissiveRadiance+=vec3(.095,.136,.21)*snow;
      if(vTube>0.){
        float line=abs(abs(metre.x)-4.25+.37*(powder-.5));
        float pool=exp(-line*line*.38)*(.5+.44*cos(.392699*metre.y));
        float edge=smoothstep(7.4,10.,abs(metre.x));
        totalEmissiveRadiance+=vTube*(vec3(.005,.38,.55)*(pool*.53+edge*.7)*(.22+.85*powder)+vec3(.26,.047,.004)*edge);
      }
      if (roadWeather.y > .001) {
        float split=sin(road.y*7.854 + (road.x < .5 ? 0. : 1.44))*.5+.5;
        float wet=smoothstep(.7,.99,1.17-roughnessFactor);
        vec3 glow=mix(vec3(.006,.38,.88),vec3(.97,.03,.21),step(.5,road.x));
        totalEmissiveRadiance+=glow*wet*roadWeather.y*smoothstep(.12,.39,margin)*(.07+.25*split);
      }`,
        )
  }
}

// Seeds stay on the GPU. Wrap a world-space volume around the camera so that
// passing particles move past the rider instead of following the windshield.
export function seasons(scene: T.Scene, renderer: T.WebGLRenderer) {
  const weights = new T.Vector4(1, 0, 0, 0)
  const clock = { value: 0 }
  const rand = rng(7792)
  const count = renderer.shadowMap.enabled ? 1450 : 840
  const field = new T.InstancedBufferGeometry()
  field.setAttribute('position', new T.Float32BufferAttribute([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0], 3))
  field.setIndex([0, 1, 2, 0, 2, 3])
  field.setAttribute(
    'flakeSeed',
    new T.InstancedBufferAttribute(Float32Array.from({ length: count * 4 }, rand), 4),
  )
  const material = new T.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    uniforms: { climate: { value: weights }, seasonTime: clock },
    vertexShader: `
      attribute vec4 flakeSeed;
      uniform vec4 climate;
      uniform float seasonTime;
      varying vec2 vLocal;
      varying vec4 vTint;
      void main(){
        vec4 seed=flakeSeed;
        vec3 span=vec3(35.,14.,84.);
        bool rain=climate.x>.001;
        bool leaf=climate.z>climate.w && !rain;
        float t=seasonTime;
        float spin=t*(1.5+seed.w*2.)+seed.y*22.;
        float speed=rain?14.5:leaf?2.1:1.76;
        float wind=rain?1.6:leaf?4.6:1.85;
        vec3 drift=vec3(wind*t+sin(spin)*(rain?.03:.52), -speed*t*(.81+.34*seed.w), .75*t);
        vec3 delta=mod(span*seed.xyz+drift-cameraPosition,span)-span*.5;
        vec4 mv=viewMatrix*vec4(cameraPosition+delta,1.);
        float depth = -mv.z;
        float fade=smoothstep(1.9,5.2,depth)*(1.-smoothstep(24.,39.,depth));
        vLocal=position.xy;
        vec2 corner=position.xy;
        if (rain){
          corner*=vec2(.006+max(0.,depth)*.00079,.143+.143*seed.w);
          corner.x-=.11*corner.y;
          vTint=vec4(.76,.88,1.,climate.x*fade*(.23+.19*seed.w));
        }else if(leaf){
          corner*=vec2(.049+.048*abs(cos(spin*.71)),.133)*(.57+.78*seed.w);
          corner=mat2(cos(spin),sin(spin),-sin(spin),cos(spin))*corner;
          vTint=vec4(mix(vec3(.68,.067,.009),vec3(1.,.61,.043),seed.w),climate.z*fade*.94);
        }else{
          corner*=.018+.036*seed.w;
          vTint=vec4(.84,.92,1.,climate.w*fade*(.57+.4*seed.w));
        }
        mv.xy+=corner;
        gl_Position=projectionMatrix*mv;
      }`,
    fragmentShader: `
      uniform vec4 climate;
      varying vec2 vLocal;
      varying vec4 vTint;
      void main(){
        float opacity=1.-smoothstep(.11,1.,dot(vLocal,vLocal));
        if(climate.z>climate.w && climate.z>.001){
          float profile=1.-vLocal.y*vLocal.y+.13*sin(12.*vLocal.y);
          opacity=1.-smoothstep(profile-.21,profile,abs(vLocal.x));
        }
        gl_FragColor=vec4(vTint.rgb,vTint.a*opacity);
        #include <colorspace_fragment>
      }`,
  })
  const weather = new T.Mesh(field, material)
  weather.frustumCulled = false
  weather.renderOrder = 102
  scene.add(weather)
  function update(s: number, time: number) {
    clock.value = time
    const size = STAGE_LENGTH
    const gate = Math.round(s / size) * size
    const a = seasonAt(gate - 1),
      b = seasonAt(gate + 1)
    const u = T.MathUtils.smoothstep(s, gate - 180, gate + 180)
    weights.set(0, 0, 0, 0).setComponent(a, 1 - u)
    weights.setComponent(b, weights.getComponent(b) + u)
    weather.visible = weights.y < 0.999 && tunnelDepth(s) < 0
    field.instanceCount = weights.z > weights.w ? Math.floor(0.21 * count) : count
  }
  return { weights, clock, update }
}
