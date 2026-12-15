import * as T from 'three'
import { createBike, createRider, animateBike, poseRider } from './models'
import { preview } from './garage'

// Render in the existing WebGL context, with the same skinned meshes as the race.
export function createShowroom(renderer: T.WebGLRenderer) {
  const room = new T.Scene()
  const cam = new T.PerspectiveCamera(34, 1, 0.09, 50)
  const cyan = new T.Color()
  const uniforms = { accent: { value: cyan } }
  const floor = new T.Mesh(
    new T.PlaneGeometry(70, 70),
    new T.ShaderMaterial({
      uniforms,
      vertexShader: `varying vec2 xy;void main(){xy=position.xy;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}`,
      fragmentShader: `varying vec2 xy;uniform vec3 accent;
    float edge(float r,float radius,float w){return 1.-smoothstep(w,w+fwidth(r),abs(r-radius));}
    void main(){
      float r=length(xy),a=atan(xy.x,xy.y);
      vec2 q=abs(fract(xy*1.25)-.5);
      float grid=(1.-smoothstep(.001,.001+fwidth(r),min(q.x,q.y)))*smoothstep(1.6,2.4,r);
      vec3 c=vec3(.033,.057,.08)*(.32+.65*exp(-r*.35)+grid*.8);
      c+=vec3(.07,.12,.14)*exp(-.72*r*r);
      float bands=edge(r,1.47,.007)+.32*edge(r,1.52,.004)+.33*edge(r,1.38,.036)*step(.64,fract(52.*a));
      float arc=step(.25,sin(3.*a)) * edge(r,1.59,.015);
      c+=accent*(bands+arc+.16*exp(-8.*abs(r-1.53)));
      c+=vec3(.062,.111,.161)*exp(-abs(xy.x)*.92)*smoothstep(.7,4.,abs(xy.y));
      c*=1.-.79*exp(-xy.x*xy.x*4.-xy.y*xy.y);
      c*=1.-.93*exp(-xy.x*xy.x*44.-pow(abs(abs(xy.y)-.71)*4.,2.));
      gl_FragColor=vec4(c,1.);
      #include <tonemapping_fragment>
      #include <colorspace_fragment>
    }`,
    }),
  )
  floor.rotation.x = -Math.PI / 2
  room.add(floor, new T.HemisphereLight(0xd3e6ff, 0x967d71, 1.75))
  const wall = new T.Mesh(
    new T.CylinderGeometry(8, 8, 16, 96, 1, true),
    new T.ShaderMaterial({
      side: T.BackSide,
      uniforms,
      vertexShader: `varying vec2 map;void main(){map=uv;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}`,
      fragmentShader: `varying vec2 map;uniform vec3 accent;
    void main(){
      vec2 q=map*vec2(24.,16.);
      float y=q.y-8., x=abs(fract(q.x)-.5);
      float cut=1.-smoothstep(.476,.49,x);
      vec3 c=vec3(.026,.06,.092)*(.22+exp(-abs(y-1.)))*(.64+.36*cut);
      c+=mix(accent,vec3(.06,.45,.65),.6)*(.7*exp(-9.*y)+.083*exp(-1.2*y));
      c+=vec3(.36,.72,1.)*exp(-abs(y-.23)*44.)*cut;
      c+=vec3(.28,.64,1.)*exp(-x*70.)*smoothstep(1.,3.,y);
      gl_FragColor=vec4(c,1.);
      #include <tonemapping_fragment>
      #include <colorspace_fragment>
    }`,
    }),
  )
  room.add(wall)
  function key(color: number, intensity: number, x: number, y: number, z: number) {
    const lamp = new T.DirectionalLight(color, intensity)
    lamp.position.set(x, y, z)
    room.add(lamp)
    return lamp
  }
  key(0xfff2e1, 3.4, 4, 5, 2)
  key(0xc8fbff, 3.8, -3, 2, -4)
  const rim = key(0x57faff, 2.35, -4, 1, 2)
  const bikes: T.Group[] = [],
    riders: T.Group[] = []
  return (w: number, h: number, time: number) => {
    const model = preview.kit % 3,
      role = Math.floor(preview.kit / 3)
    const color = [0xf52817, 0x12d5d0, 0xffbb18][model]
    const suit = [0xf52817, 0xff7827, 0x20c5ff, 0xbdd34e, 0xac63dc][role]
    cyan.set(preview.pilot ? suit : color)
    rim.color.copy(cyan)
    if (!bikes[model]) room.add((bikes[model] = createBike(color, true, false, model)))
    if (!riders[role]) room.add((riders[role] = createRider(suit, true, false, 0, role)))
    bikes.forEach((o, i) => (o.visible = i === model))
    riders.forEach((o, i) => (o.visible = i === role))
    animateBike(bikes[model], time, 0, true)
    const t = (performance.now() - preview.swing) / 1000
    const phase = Math.min(1, t / 0.75)
    poseRider(riders[role], 'ride', phase < 1 ? (role ? 'item' : 'punch') : '', 1, phase, time, 0)
    const narrow = w <= 780
    const pane = narrow ? w : w - Math.min(430, w * 0.38)
    const height = narrow ? h * 0.45 : h
    const radius = Math.max((3.65 * h) / height, (4.95 * h) / pane) * (preview.pilot ? 0.95 : 1)
    const a = preview.angle
    cam.setViewOffset(w, h, (w - pane) / 2, narrow ? (h - height) / 2 : 0, w, h)
    cam.position.set(radius * Math.sin(a), 0.89 + radius * 0.162, radius * Math.cos(a))
    cam.lookAt(0, 0.792, 0)
    renderer.render(room, cam)
  }
}
