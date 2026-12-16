import * as T from 'three'
import { createEffects, effectTemplates } from './effects'
import { Recovery } from './recovery'
import {
  createPatrol,
  pedestrian,
  poseOnFoot,
  onFootStride,
  animatePatrol,
  fallGround,
  createBike,
  distantGrid,
  createCar,
  createRider,
  poseRider,
  poseStopped,
  carryGear,
  animateBike,
} from './models'
import { lowLight, roadLamps } from './lamps'
import { harbor, pitch, pos, yaw } from './harbor'
import { powers } from './course'
import { kit as currentKit } from './garage'
import { createShowroom } from './showroom'
import { aheadOf, Cue, type Frame, type Rider } from './state'

const paint = [0xe32715, 0x00aeb9, 0xf3b726, 0x364fce, 0xf06014, 0xcbcab5, 0xa3245d, 0x192b34]
function bikeColor(slot: number, hero: boolean, kit: number) {
  return [paint[hero ? 0 : 1 + (slot % (paint.length - 1))], 0x0cc8cb, 0xffbb28][kit % 3]
}
function riderPair(slot: number, hero = false, kit = 0) {
  const role = Math.floor(kit / 3)
  const color = bikeColor(slot, hero, kit)
  const bike = createBike(color, hero, false, kit % 3)
  const rider = createRider([color, 0xff7827, 0x20c5ff, 0xbdd34e, 0xac63dc][role], hero, false, slot, role)
  return { bike, rider, recovery: new Recovery() }
}
function decal() {
  const c = document.createElement('canvas')
  c.width = c.height = 128
  const ctx = c.getContext('2d')!,
    gradient = ctx.createRadialGradient(64, 64, 0, 64, 64, 64)
  gradient.addColorStop(0, 'rgba(0,0,0,.86)')
  gradient.addColorStop(0.56, 'rgba(0,0,0,.46)')
  gradient.addColorStop(1, 'rgba(0,0,0,0)')
  ctx.fillStyle = gradient
  ctx.fillRect(0, 0, 128, 128)
  return new T.MeshBasicMaterial({
    map: new T.CanvasTexture(c),
    transparent: true,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -3,
  })
}
export function createScene(canvas: HTMLCanvasElement, quality: string) {
  const renderer = new T.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' })
  renderer.shadowMap.enabled = quality !== 'fast'
  renderer.shadowMap.type = T.PCFSoftShadowMap
  renderer.toneMapping = T.ACESFilmicToneMapping
  renderer.toneMappingExposure = 0.94
  const scene = new T.Scene(),
    cam = new T.PerspectiveCamera(55, 1, 0.07, 2500)
  const scenery = harbor(scene, renderer)
  const lamps = roadLamps(scene)
  const shadows = decal()
  const pool = new Map<string, T.Object3D>()
  const active: T.Object3D[] = []
  function show<A extends T.Object3D>(key: string, make: () => A) {
    if (!pool.has(key)) {
      const object = make()
      pool.set(key, object)
      scene.add(object)
    }
    const obj = pool.get(key) as A
    active.push(obj)
    obj.matrixAutoUpdate = true
    obj.visible = true
    return obj
  }
  const shadowPlane = new T.PlaneGeometry(1, 1).rotateX(-Math.PI / 2)
  function shadow(id: string, s: number, x: number, w: number, len: number) {
    const d = show(id + '-shade', () => new T.Mesh(shadowPlane, shadows))
    d.position.copy(pos(s, x, 0.022))
    d.rotation.set(pitch(s), yaw(s), 0, 'YXZ')
    d.scale.set(w, 1, len)
  }
  const pairs = new Map<string, ReturnType<typeof riderPair>>()
  // Visual feedback comes only from confirmed contacts. The impulse twists the
  // rider, not the wheels, so steering and the simulated contact stay aligned.
  const recoil = new Float32Array(24)
  const flecks = new T.BufferGeometry()
  const rays = []
  for (let i = 0; i < 11; i++) {
    const a = i * 2.4,
      size = 0.18 + (i % 4) * 0.046
    for (const r of [size * 0.3, size]) rays.push(Math.cos(a) * r, Math.sin(a) * r, Math.sin(3 * a) * r * 0.6)
  }
  flecks.setAttribute('position', new T.Float32BufferAttribute(rays, 3))
  const glint = new T.LineBasicMaterial({ color: 0xffefc4, toneMapped: false })
  function person(id: string, slot: number, hero: boolean, kit: number) {
    if (!pairs.has(id)) pairs.set(id, riderPair(slot, hero, kit))
    const pair = pairs.get(id)!
    show(id + 'bike', () => pair.bike)
    show(id + 'rider', () => pair.rider)
    return pair
  }
  const distant = [0, 1, 2].map(distantGrid)
  const pose = new T.Object3D(),
    tint = new T.Color()
  scene.add(...distant)
  function place(slot: number, r: Rider, time: number, hero: boolean, brake: boolean, distance = 0) {
    if (!hero && r.mode === 'ride' && distance > (quality === 'high' ? 68 : quality === 'fast' ? 24 : 36)) {
      const pack = distant[r.kit % 3]
      pose.position.copy(pos(r.s, r.x, r.air))
      pose.rotation.set(
        r.air > 0.02 ? Math.atan2(r.vy, r.v) : pitch(r.s),
        yaw(r.s) - r.lean * 0.107 + r.skid * 0.078,
        -r.lean * 0.52 + r.skid * 0.079,
        'YXZ',
      )
      pose.updateMatrix()
      pack.setMatrixAt(pack.count, pose.matrix)
      pack.setColorAt(pack.count++, tint.set(bikeColor(slot, false, r.kit)))
      if (distance < 70) shadow('far-' + slot, r.s, r.x, 1.3, 2.88)
      return
    }
    const id = (hero ? 'hero' : 'r' + slot) + '-' + r.kit
    const { bike, rider, recovery } = person(id, slot, hero, r.kit)
    const ride = r.mode === 'ride' || r.mode === 'finish'
    bike.children[0].castShadow = rider.children[0].castShadow =
      hero || distance < (quality === 'high' ? 27 : 13)
    const drop = recovery.update(r, rider, time)
    const reach =
      ride && r.action
        ? T.MathUtils.smoothstep(r.phase, 0, 0.19) * (1 - T.MathUtils.smoothstep(r.phase, 0.45, 0.93))
        : 0
    const roll = ride
      ? -r.lean * (0.52 - reach * 0.27) - r.side * reach * 0.16 + r.skid * 0.079
      : -Math.sign(r.lean) * drop * 1.31
    bike.position.copy(pos(r.s, r.x, r.air))
    bike.rotation.set(
      r.air > 0.02 ? Math.atan2(r.vy, r.v) : pitch(r.s),
      yaw(r.s) - (ride ? r.lean * 0.107 - r.skid * 0.078 : Math.sin(drop * 1.6) * Math.sign(r.lean) * 0.34),
      roll,
      'YXZ',
    )
    if (drop) {
      // Lift clear of the asphalt along the same normal used by grip IK.
      bike.translateX(Math.sin(roll) * drop * 0.235)
      bike.translateY(Math.cos(roll) * drop * 0.235)
    }
    if (distance < 45) animateBike(bike, time, r.v, brake)
    const night = lowLight(r.s)
    bike.userData.lights.w = 0.06 + night * 5
    if (ride) {
      const long = r.kit % 3 === 1,
        split = r.kit % 3 === 2
      const backY = long ? 0.79 : split ? 0.92 : 0.88,
        backZ = long ? 1.1 : split ? 1.07 : 0.99
      const bright = brake ? 1.66 : night * 0.55
      for (const sign of [-1, 1]) {
        lamps.glow(bike, sign * (split ? 0.19 : 0.08), backY, backZ, brake ? 0.57 : 0.33, bright, true)
        lamps.glow(bike, sign * 0.115, 0.81, -0.96, 0.44, night * 0.92)
      }
      if (distance < 34 && r.air < 0.65) {
        lamps.beam(
          r.s + 0.89,
          r.x,
          hero ? 23 : 12,
          hero ? 4.45 : 2.5,
          night * (hero ? 0.49 : 0.13),
          false,
          r.lean * (hero ? 2.8 : 1),
        )
        if (brake || (hero && night > 0.45))
          lamps.beam(r.s - 0.92, r.x, -(brake ? 3.3 : 2), 0.91, brake ? 0.55 : 0.1, true)
      }
    }
    if (distance < 85) shadow(id, r.s, r.x, 1.3 + drop * 0.86, 2.88)
    if (ride && (r.shield || r.boost) && distance < 40) {
      for (const name of ['shield', 'boost'] as const) {
        if (!r[name]) continue
        const boost = name === 'boost'
        const halo = show(leaseModel(name), () => new T.Mesh(shieldRim, boost ? boostMat : shieldMat))
        halo.position.copy(bike.position)
        halo.rotation.set(bike.rotation.x, bike.rotation.y, 0, 'YXZ')
        halo.translateY(0.08)
        if (boost) halo.translateZ(1.3)
        halo.scale.set(boost ? 0.24 : 0.78 + 0.05 * Math.sin(time * 6), 1, boost ? 0.98 : 1.26)
      }
    }
    if (hero && ride && r.air < 0.07) {
      shadow('rear-contact', r.s - 0.67, r.x - 0.075 * r.lean, 0.47, 0.74)
      shadow('front-contact', r.s + 0.67, r.x + 0.075 * r.lean, 0.4, 0.62)
    }
    const recovering = r.mode === 'lift' || r.mode === 'run' || r.mode === 'push'
    if (!recovering && (!ride || distance < 42 || (frames + slot) % 4 === 0))
      poseRider(rider, r.mode, r.action, r.side, r.phase, time, r.rv, r.lean, recoil[slot])
    if (ride) {
      rider.position.copy(bike.position)
      rider.quaternion.copy(bike.quaternion)
    } else {
      const grade = pitch(r.rs),
        axis = yaw(r.rs)
      if (r.mode === 'fall') {
        // The pelvis follows a ballistic arc before contact, then slides.
        const t = Math.min(r.phase / 0.58, 1),
          stand = T.MathUtils.smoothstep(r.phase, 0.75, 1)
        const tumble = 2.5 * Math.PI * t - stand * Math.PI * 0.5
        rider.rotation.set(
          grade - tumble,
          axis + 0.27 * Math.sin(t * Math.PI) * r.lean,
          r.lean * 0.63 * Math.sin(t * Math.PI),
          'YXZ',
        )
        const ground = fallGround(rider, grade, axis)
        const h = Math.max(
          ground,
          0.9 * (1 - t) + 0.22 * t + 4 * t * (1 - t) * Math.min(1.65, 0.36 + r.rv * 0.1),
        )
        rider.position.copy(pos(r.rs, r.rx, h))
        rider.translateY(-0.9)
      } else if (recovering) {
        recovery.pose(r, rider, bike)
        carryGear(rider)
      } else {
        rider.position.copy(pos(r.rs, r.rx))
        rider.rotation.set(grade, axis, 0, 'YXZ')
      }
      if (recovering) {
        const hips: T.Bone = rider.userData.joints[0]
        const shade = show(id + 'p-shade', () => new T.Mesh(shadowPlane, shadows))
        shade.position.copy(hips.position).setY(0.022).applyQuaternion(rider.quaternion).add(rider.position)
        shade.quaternion.copy(rider.quaternion)
        shade.scale.set(1.08, 1, 1.28)
      } else shadow(id + 'p', r.rs, r.rx, 1.15, r.mode === 'fall' ? 2.15 : 1.1)
    }
  }
  // Lease visible models by type each frame. A tour passes thousands of
  // vehicle IDs, but only a few of each paint and body are visible at once.
  const leases = new Map<string, number>()
  function leaseModel(type: string) {
    const i = leases.get(type) ?? 0
    leases.set(type, i + 1)
    return type + '-' + i
  }
  const colors = [0xc5b493, 0x85929b, 0x802e1e, 0x283542, 0xb1b7b6, 0xce7f25]
  function carLights(o: T.Group, kind: string, s: number, x: number, direction: number) {
    const night = lowLight(s)
    o.userData.lights.w = 0.12 + night * 6
    if (night < 0.13 || Math.abs(s - lastBase) > 190) return
    const truck = kind === 'truck',
      van = kind === 'van'
    const length = truck ? 3.65 : van ? 2.5 : 2.275
    for (const sign of [-1, 1]) {
      const side = sign * (truck ? 0.915 : van ? 0.675 : 0.621)
      lamps.glow(o, side, truck ? 0.692 : 0.666, -length - 0.1, 0.83, night * 1.36)
      lamps.glow(o, side, truck ? 0.683 : 0.771, length + 0.05, 0.48, night * 0.76, true)
    }
    if (Math.abs(s - lastBase) < 90) {
      lamps.beam(s + direction * length, x, 15 * direction, 3.82, night * 0.27)
      lamps.beam(s - direction * length, x, -3.55 * direction, 1.7, night * 0.19, true)
    }
  }
  function car(id: number, kind: string, s: number, x: number, v: number, time: number, chasing = false) {
    const key = kind === 'police' ? 'patrol' : leaseModel(kind + (id % colors.length))
    if (kind === 'police') {
      const patrol = show(key, createPatrol)
      patrol.position.copy(pos(s, x))
      patrol.rotation.set(pitch(s), yaw(s), 0, 'YXZ')
      animatePatrol(patrol, time, chasing)
      carLights(patrol, kind, s, x, 1)
      shadow(key, s, x, 2.9, 6.3)
    } else {
      const o = show(key, () => createCar(kind, colors[id % colors.length]))
      o.position.copy(pos(s, x))
      o.rotation.set(pitch(s) * (v < 0 ? -1 : 1), yaw(s) + (v < 0 ? Math.PI : 0), 0, 'YXZ')
      carLights(o, kind, s, x, v < 0 ? -1 : 1)
      shadow(key, s, x, kind === 'truck' ? 3.35 : 2.8, kind === 'truck' ? 8.8 : 6)
    }
  }
  const stripeMat = new T.MeshBasicMaterial({
    color: 0xe1e0d6,
    transparent: true,
    opacity: 0.72,
    depthWrite: false,
  })
  const stripes = new T.PlaneGeometry(0.5, 2.6).rotateX(-Math.PI / 2)
  function crosswalk() {
    const mesh = new T.InstancedMesh(stripes, stripeMat, 19)
    const matrix = new T.Matrix4()
    for (let j = -9; j <= 9; j++) mesh.setMatrixAt(j + 9, matrix.makeTranslation(j, 0, 0))
    return mesh
  }
  const badges = new Map<number, T.Group>()
  const ring = new T.TorusGeometry(0.48, 0.035, 6, 24)
  const plate = new T.CircleGeometry(0.456, 24)
  function badge(kind: number) {
    if (!badges.has(kind)) {
      const g = new T.Group(),
        p = powers[kind]
      const c = document.createElement('canvas')
      c.width = c.height = 128
      const ctx = c.getContext('2d')!
      ctx.fillStyle = '#111c29'
      ctx.fillRect(0, 0, 128, 128)
      ctx.fillStyle = '#' + p.color.toString(16).padStart(6, '0')
      ctx.font = 'bold 96px Arial, sans-serif'
      ctx.textAlign = 'center'
      ctx.textBaseline = 'middle'
      ctx.fillText(p.icon, 64, 65)
      const texture = new T.CanvasTexture(c)
      texture.colorSpace = T.SRGBColorSpace
      const face = new T.Mesh(plate, new T.MeshBasicMaterial({ map: texture, toneMapped: false }))
      const rim = new T.Mesh(ring, new T.MeshBasicMaterial({ color: p.color, toneMapped: false }))
      g.add(face, rim)
      badges.set(kind, g)
    }
    return badges.get(kind)!.clone()
  }
  const shieldRim = new T.RingGeometry(0.91, 1, 48).rotateX(-Math.PI / 2)
  const ripple = new T.RingGeometry(0.955, 1, 64).rotateX(-Math.PI / 2)
  const waveMat = new T.MeshBasicMaterial({
    color: 0xd681ff,
    toneMapped: false,
    transparent: true,
    opacity: 0.79,
    depthWrite: false,
    side: T.DoubleSide,
  })
  const spray = new T.BufferGeometry()
  spray.setAttribute('position', new T.BufferAttribute(new Float32Array(120 * 3), 3))
  const droplets = new T.PointsMaterial({
    color: 0xe1f6ff,
    size: 0.047,
    transparent: true,
    opacity: 0.66,
    depthWrite: false,
  })
  const shieldMat = new T.MeshBasicMaterial({
    color: 0x4cdcfe,
    transparent: true,
    opacity: 0.74,
    depthWrite: false,
    toneMapped: false,
  })
  const boostMat = new T.MeshBasicMaterial({
    color: 0xff9443,
    transparent: true,
    opacity: 0.83,
    depthWrite: false,
    toneMapped: false,
  })
  const touchDisplay = matchMedia('(any-pointer: coarse)')
  let scale = 1,
    width = 0,
    h = 0,
    sampleTime = 0,
    dropped = 0,
    samples = 0,
    good = 0,
    frames = 0
  function resize() {
    width = innerWidth
    h = innerHeight
    const pixels = quality === 'fast' ? 840000 : quality === 'high' ? 2304000 : 1440000
    // Resize the backing store only once per resolution change.
    renderer.setDrawingBufferSize(
      width,
      h,
      Math.min(devicePixelRatio, 1.5, Math.sqrt(pixels / (width * h))) * scale,
    )
    cam.aspect = width / h
    cam.updateProjectionMatrix()
  }
  function setQuality(next: string) {
    quality = next
    sampleTime = dropped = samples = good = 0
    scale = 1
    renderer.shadowMap.enabled = next !== 'fast'
    resize()
  }
  resize()
  window.addEventListener('resize', resize)
  const aim = new T.Vector3(),
    goal = new T.Vector3()
  let lastMode = '',
    focusX = 0,
    pickupZoom = 0,
    footView = 0,
    lastBase = 0
  const effects = createEffects(show, leaseModel)
  // Compile shared programs in the background on the title screen. Keep the
  // prepared materials in the pool so the first pack fight doesn't compile them.
  function warm() {
    const batch = new T.Group()
    for (const [key, obj] of effectTemplates()) {
      if (pool.has(key)) continue
      pool.set(key, obj)
      batch.add(obj)
    }
    // The first police intervention and first contact can share a tick.
    // Build their geometry and prepare the line/particle programs ahead of it.
    if (!pool.has('patrol')) {
      const patrol = createPatrol()
      pool.set('patrol', patrol)
      batch.add(patrol)
    }
    if (!pool.has('glint-0')) {
      const sparks = new T.LineSegments(flecks, glint)
      pool.set('glint-0', sparks)
      batch.add(sparks)
    }
    if (!pool.has('slip')) {
      const slip = new T.Points(spray, droplets)
      slip.frustumCulled = false
      pool.set('slip', slip)
      batch.add(slip)
    }
    if (!pool.has('walker-0lines')) {
      const crossing = crosswalk()
      pool.set('walker-0lines', crossing)
      batch.add(crossing)
    }
    if (!pool.has('walker-0')) {
      const walker = pedestrian(0xff9621)
      pool.set('walker-0', walker)
      batch.add(walker)
    }
    void renderer.compileAsync(batch, cam, scene)
    for (const item of [...batch.children]) {
      item.visible = false
      scene.add(item)
    }
    void renderer.compileAsync(distant[0], cam, scene)
  }
  if (window.requestIdleCallback) window.requestIdleCallback(warm, { timeout: 800 })
  else setTimeout(warm, 20)
  const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)')
  function stopShot(p: Rider, seatForStop: number, elapsed: number) {
    const portrait = cam.aspect <= 1
    const t = reducedMotion.matches ? 2 : elapsed
    const ease = Math.exp(-2.3 * t)
    const s = p.rs,
      x = T.MathUtils.clamp(p.rx, -5, 5)
    const { rider, bike } = person('hero-' + p.kit, seatForStop, true, p.kit)
    const heading = yaw(s)
    // Stage the outcome in the same road section, independent of other racers.
    rider.position.copy(pos(s, x))
    rider.rotation.set(pitch(s), heading - 0.29, 0, 'YXZ')
    poseStopped(rider, t)
    rider.children[0].castShadow = true
    shadow('stopped-rider', s, x, 1.3, 1.12)
    bike.position.copy(pos(s - 0.19, x - 1.14))
    bike.rotation.set(pitch(s), heading + 0.39, 0.135, 'YXZ')
    bike.children[0].castShadow = true
    animateBike(bike, t, 0, true)
    shadow('stopped-bike', s - 0.19, x - 1.14, 1.55, 2.65)
    const patrol = show('patrol', createPatrol)
    patrol.position.copy(pos(s + 3.56, x + 0.31))
    patrol.rotation.set(pitch(s + 3.56), yaw(s + 3.56) + 2.25, 0, 'YXZ')
    animatePatrol(patrol, t * 0.54, true)
    shadow('stopped-patrol', s + 3.56, x + 0.31, 5.5, 3.25)
    for (const k of [-1, 1]) {
      const light = show('stop-lamp' + k, () => {
        const c = document.createElement('canvas')
        c.width = c.height = 128
        const context = c.getContext('2d')!
        const glow = context.createRadialGradient(64, 64, 0, 64, 64, 64)
        for (const [at, alpha] of [
          [0, 1],
          [0.09, 0.84],
          [0.23, 0.39],
          [0.58, 0.1],
          [1, 0],
        ]) {
          glow.addColorStop(at, 'rgba(255,255,255,' + alpha + ')')
        }
        context.fillStyle = glow
        context.fillRect(0, 0, 128, 128)
        context.translate(64, 64)
        context.scale(1, 0.075)
        context.translate(-64, -64)
        context.fillRect(0, 0, 128, 128)
        return new T.Sprite(
          new T.SpriteMaterial({
            map: new T.CanvasTexture(c),
            color: k < 0 ? 0xff1939 : 0x116eff,
            transparent: true,
            toneMapped: false,
            depthWrite: false,
          }),
        )
      })
      light.position
        .set(k * 0.49, 1.7, 0.14)
        .applyQuaternion(patrol.quaternion)
        .add(patrol.position)
      light.scale.set(4.1, 1.57, 1)
      light.material.opacity = 0.63 - 0.33 * k * Math.sin(t * 8)
    }
    const drift = reducedMotion.matches ? 0 : 0.115 * Math.sin(t * 0.5)
    const pull = portrait ? Math.max(3.15, 2.05 / cam.aspect) : Math.max(3.2, 4.65 / cam.aspect)
    cam.fov = portrait ? 49 : 45
    cam.setViewOffset(width, h, portrait ? -0.015 * width : -0.19 * width, portrait ? 0.19 * h : 0, width, h)
    cam.position.copy(pos(s - pull - 0.9 * ease, x + 0.95 + drift + 0.65 * ease, 1.19 + 0.35 * ease))
    cam.lookAt(pos(s, x - 0.15, 0.91))
    lastMode = 'stopped'
  }
  const heroExample: Rider = {
    id: 0,
    kit: 0,
    s: 8,
    x: 3,
    v: 0,
    lean: 0,
    rank: 1,
    stability: 100,
    police: false,
    wanted: 0,
    custody: 0,
    phase: 0,
    mode: 'ride',
    action: '',
    rs: 8,
    rx: 3,
    rv: 0,
    side: 1,
    finish: 0,
    item: false,
    power: 0,
    shield: 0,
    boost: 0,
    skid: 0,
    risk: 0,
    air: 0,
    vy: 0,
    back: false,
    braking: false,
  }
  let showroom: ReturnType<typeof createShowroom> | undefined
  function draw(
    frame: Frame | null,
    seat: number,
    time: number,
    dt: number,
    mask: number,
    rear = false,
    budget = 0.023,
    stopped: number | null = null,
  ) {
    if (!frame && !document.getElementById('modal')?.hidden && document.getElementById('showroom')) {
      showroom ??= createShowroom(renderer)
      showroom(width, h, time)
      frames++
      return
    }
    for (const group of distant) group.count = 0
    lamps.begin()
    leases.clear()
    recoil.fill(0)
    for (const obj of active) {
      obj.visible = false
      obj.matrixAutoUpdate = false
    }
    active.length = 0
    const narrow = cam.aspect < 1
    let base = 0
    if (!frame) {
      const t = time * 0.155
      cam.fov = narrow ? 55 : 42
      cam.setViewOffset(width, h, narrow ? -0.035 * width : -0.195 * width, narrow ? 0.17 * h : 0, width, h)
      cam.position.copy(
        pos(
          8 - (narrow ? 3.69 : 2.81),
          3 + (narrow ? 1.41 : 2.08) + 0.28 * Math.sin(t),
          1.06 + 0.07 * Math.cos(t),
        ),
      )
      cam.lookAt(pos(8, 3, 0.84))
      heroExample.kit = currentKit()
      place(0, heroExample, time, true, true)
      for (let i = 0; i < 5; i++)
        place(
          i + 1,
          { ...heroExample, kit: [7, 14, 3, 10, 0][i], s: 21 + i * 8, x: [6, 0.3, 3, 1.6, 5][i] },
          time + i,
          false,
          false,
        )
      car(0, 'truck', 48, -2, -1, time)
      car(2, 'car', 65, 2, 1, time)
      car(5, 'van', 81, 6, 1, time)
      lastMode = 'title'
    } else if (stopped !== null) {
      base = frame.riders[seat].rs
      stopShot(frame.riders[seat], seat, stopped)
    } else {
      const p = frame.riders[seat]
      if (!p) return
      const onFoot = p.mode !== 'ride' && p.mode !== 'finish'
      const lifting = p.mode === 'lift' || p.mode === 'push'
      const center = p.mode === 'lift' ? T.MathUtils.smoothstep(p.phase, 0, 0.48) : p.mode === 'push' ? 1 : 0
      const s = (base = onFoot ? T.MathUtils.lerp(p.rs, p.s, center) : p.s)
      const x = onFoot
        ? T.MathUtils.lerp(
            p.rx,
            p.x +
              (p.mode === 'lift'
                ? Math.sign(p.lean) * 0.58 * (1 - T.MathUtils.smoothstep(p.phase, 0.35, 1))
                : 0),
            center,
          )
        : p.x
      const speed = Math.max(0, p.v) / 61
      const view = rear ? 'rear' : onFoot ? 'foot' : 'road'
      const snap =
        lastMode === 'title' ||
        lastMode === 'stopped' ||
        !lastMode ||
        lastMode === 'rear' ||
        rear ||
        Math.abs(s - lastBase) > 12
      const lag = 1 - Math.exp(-dt * 10)
      focusX = snap ? x : T.MathUtils.lerp(focusX, x, lag)
      const back = rear ? -1 : 1
      const zoom = lifting ? (p.mode === 'push' ? 1 - T.MathUtils.smoothstep(p.phase, 0, 1) : 1) : 0
      pickupZoom = snap ? zoom : T.MathUtils.damp(pickupZoom, zoom, 8, dt)
      footView = snap ? Number(onFoot) : T.MathUtils.damp(footView, Number(onFoot), 10, dt)
      const offset = T.MathUtils.lerp(5.9 + speed * 1.05, 4.62, footView) - 1.08 * pickupZoom
      const high = T.MathUtils.lerp(2.49 + speed * 0.58 + p.air * 0.35, 2.39, footView) - 0.46 * pickupZoom
      // Leave space below the wheels for both thumbs on short portrait screens.
      if (narrow && touchDisplay.matches) cam.setViewOffset(width, h, 0, Math.min(70, h * 0.11), width, h)
      else cam.clearViewOffset()
      cam.fov = T.MathUtils.lerp((narrow ? 69 : 53) + speed * 7, narrow ? 63 : 53, footView)
      if (p.boost) cam.fov += 5 * Math.min(1, p.boost / 16, (135 - p.boost) / 9)
      cam.updateProjectionMatrix()
      const c = pos(s - back * offset, T.MathUtils.clamp(focusX, -9.3, 9.3), high)
      const a = pos(
        s + back * T.MathUtils.lerp(11, 3.5, footView),
        x + (onFoot ? T.MathUtils.clamp((p.x - x) * 0.3, -1.9, 1.9) : 0),
        T.MathUtils.lerp(-1.04 + p.air * 0.28, 0.15, footView) - pickupZoom * 0.24,
      )
      if (snap) {
        cam.position.copy(c)
        goal.copy(a)
      } else {
        // Filter the suspension and look direction in a moving frame. A
        // world-space spring alone adds several metres of lag at full speed.
        const travel = pos(s, 0).sub(pos(lastBase, 0))
        cam.position.add(travel)
        goal.add(travel)
        cam.position.lerp(c, 1 - Math.exp(-dt * 24))
        goal.lerp(a, 1 - Math.exp(-dt * 23))
      }
      lastBase = s
      cam.lookAt(goal)
      if (!onFoot && !rear) cam.rotateZ(-p.lean * 0.047 + p.skid * 0.013)
      lastMode = view
      for (const e of frame.events) {
        if (e.kind < Cue.PunchHit || e.kind > Cue.ItemHit) continue
        const victim = frame.riders[e.target],
          striker = frame.riders[e.actor]
        const age = frame.tick - e.tick
        if (age > 8 || Math.abs(victim.s - s) > 30 || victim.mode !== 'ride') continue
        const side = striker.side
        const role = e.kind === Cue.ItemHit ? Math.floor(striker.kit / 3) : 0
        const reaction = role === 2 ? 0.7 * Math.cos(age * 2.5) : role === 3 ? 1.32 : role === 4 ? -0.85 : 1
        recoil[e.target] = side * reaction * (1 - age / 9) ** 2
        if (age > 4) continue
        const spark = show(leaseModel('glint'), () => new T.LineSegments(flecks, glint))
        const height = e.kind === Cue.KickHit ? 0.89 : 1.28
        spark.position.copy(
          pos(victim.s + 0.05, victim.x - side * 0.33 + victim.lean * 0.48, victim.air + height),
        )
        spark.rotation.set(pitch(victim.s), yaw(victim.s), e.tick * 0.6, 'YXZ')
        spark.scale.setScalar(1.14 - age * 0.21)
      }
      for (const r of frame.riders) {
        if (r.mode === 'retired') continue
        const ds = (r.s - s) * back,
          dr = (r.rs - s) * back
        const reach = quality === 'fast' ? 155 : 280
        if (r.id !== seat && ((ds > reach && dr > reach) || (ds < -7 && dr < -7))) continue
        if (r.id !== seat && (r.s - s) * back < -2.1 && Math.abs(r.x - x) < 1.2) continue
        place(
          r.id,
          r,
          time,
          r.id === seat,
          r.id === seat ? !!(mask & 2) : r.braking,
          Math.min(Math.abs(ds), Math.abs(dr)),
        )
      }
      if (p.mode === 'ride' && p.air < 0.1 && Math.abs(p.skid) > 0.17) {
        const trail = show('slip', () => new T.Points(spray, droplets))
        trail.frustumCulled = false
        trail.position.copy(pos(p.s - 0.72, p.x, 0.04))
        trail.rotation.set(pitch(p.s), yaw(p.s), 0, 'YXZ')
        const verts = spray.getAttribute('position')
        const amount = Math.min(1, Math.abs(p.skid))
        for (let i = 0; i < verts.count; i++) {
          const u = (i * 0.618 + time * 3.6) % 1
          const spread = (i % 2 ? 1 : -1) * (0.15 + u * (0.48 + (i % 17) * 0.07))
          verts.setXYZ(i, spread, amount * u * (1 - u) * (0.8 + (i % 11) * 0.21), u * 2.8)
        }
        verts.needsUpdate = true
      }
      for (const e of frame.events) {
        if (e.kind !== Cue.Pulse) continue
        const rider = frame.riders[e.actor]
        if (Math.abs(rider.s - s) > 42) continue
        const age = (frame.tick - e.tick) / 12
        const ring = show(leaseModel('wave'), () => new T.Mesh(ripple, waveMat))
        ring.position.copy(pos(rider.s - rider.v * age * 0.4, rider.x, 0.17))
        ring.rotation.set(pitch(rider.s), yaw(rider.s), 0, 'YXZ')
        ring.scale.setScalar(0.5 + 7.5 * Math.sqrt(age))
      }
      for (const w of frame.walkers) {
        if (Math.abs(w.s - s) > 175) continue
        const key = leaseModel('walker')
        const human = show(key, () => pedestrian([0xff9621, 0x36bdbe, 0xeeeecc][w.id % 3]))
        const t = w.down ? Math.min(1, (105 - w.down) / 13, w.down / 19) : 0
        const fall = T.MathUtils.smoothstep(t, 0, 1)
        poseOnFoot(human, (Math.abs(w.x + 9.6) * 2 * Math.PI) / onFootStride(1.5), 1.5, 0, 1 - fall, 1)
        human.position.copy(pos(w.s, w.x))
        human.rotation.set(pitch(w.s), yaw(w.s), 0, 'YXZ')
        human.rotateY((-w.dir * Math.PI) / 2)
        human.translateY(0.16 * fall)
        human.rotateZ(w.dir * fall * 1.54)
        shadow(key, w.s, w.x, 1.08, 1.43)
        const crossing = show(key + 'lines', crosswalk)
        crossing.position.copy(pos(w.s, 0, 0.023))
        crossing.rotation.set(pitch(w.s), yaw(w.s), 0, 'YXZ')
      }
      const chasing = frame.riders.some((r) => r.police)
      for (const v of frame.traffic) {
        const delta = (v.s - s) * back
        if (delta > 315 || delta < -12) continue
        // A vehicle immediately behind the player must not fill the chase camera.
        if (delta < -1.7 && delta > -10 && Math.abs(v.x - focusX) < 1.55) continue
        car(v.id, v.kind, v.s, v.x, v.v, time, chasing)
      }
      const ahead = aheadOf(frame, p)
      for (const it of frame.items)
        if ((it.power !== 9 || ahead) && (it.power !== 1 || p.kit < 3) && Math.abs(it.s - s) < 130) {
          const pickup = show(leaseModel('it' + it.power), () => badge(it.power))
          pickup.position.copy(pos(it.s, it.x, 1.05 + Math.sin(time * 3) * 0.11))
          pickup.quaternion.copy(cam.quaternion)
          pickup.children[1].rotation.y = Math.sin(time * 3) * 0.45
          shadow(leaseModel('drop'), it.s, it.x, 1.55, 1.55)
          if ((!p.item || (p.power === 9 && !ahead)) && Math.abs(it.s - s) < 70) {
            const zone = show(
              leaseModel('magnet' + it.power),
              () =>
                new T.Mesh(
                  ripple,
                  new T.MeshBasicMaterial({
                    color: powers[it.power].color,
                    transparent: true,
                    opacity: 0.72,
                    depthWrite: false,
                    toneMapped: false,
                  }),
                ),
            )
            zone.position.copy(pos(it.s, it.x, 0.045))
            zone.rotation.set(pitch(it.s), yaw(it.s), 0, 'YXZ')
            zone.scale.set(1.55, 1, 1.65)
          }
        }
      effects(frame, seat, cam, time)
      if (onFoot) {
        aim.copy(pos(p.s, p.x, 1.3)).project(cam)
        const marker = document.getElementById('bike-marker')!
        marker.style.left = T.MathUtils.clamp(50 + 50 * aim.x, 7, 93) + '%'
        marker.style.top = aim.z > 1 ? '76%' : T.MathUtils.clamp(50 - 50 * aim.y, 12, 76) + '%'
        marker.textContent = (aim.z > 1 ? '↓ ' : '▼ ') + Math.hypot(p.s - p.rs, p.x - p.rx).toFixed(1) + ' m'
      }
    }
    for (const group of distant) {
      group.visible = group.count > 0
      if (group.visible) {
        group.instanceMatrix.needsUpdate = true
        group.instanceColor!.needsUpdate = true
      }
    }
    lamps.finish()
    scenery(base, cam, stopped === null ? null : reducedMotion.matches ? 2 : stopped)
    renderer.shadowMap.autoUpdate = false
    frames++
    // An old world-space shadow trails a fast bike by a metre even at 60 fps.
    renderer.shadowMap.needsUpdate = renderer.shadowMap.enabled && (!!frame || frames % 2 === 1)
    renderer.render(scene, cam)
    if (frame && quality !== 'high' && dt > 0) {
      sampleTime += dt
      samples++
      if (dt > budget) dropped++
      if (sampleTime >= 0.6) {
        const missed = dropped / samples
        good = missed <= 0.03 ? good + 1 : 0
        const next =
          missed >= 0.13
            ? Math.max(0.62, scale - (missed >= 0.35 ? 0.18 : 0.1))
            : good >= 10
              ? Math.min(1, scale + 0.05)
              : scale
        sampleTime = samples = dropped = 0
        if (next !== scale) {
          scale = next
          good = 0
          resize()
        }
      }
    }
  }
  return {
    draw,
    setQuality,
    stats: () => ({
      frames,
      calls: renderer.info.render.calls,
      triangles: renderer.info.render.triangles,
      width: canvas.width,
      height: canvas.height,
    }),
  }
}
