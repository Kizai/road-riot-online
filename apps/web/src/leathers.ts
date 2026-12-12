import * as T from 'three'

// White ink, carbon and the race number share a single projected decal.
// The transparent areas reveal the paint-coloured leather of each panel.
let livery: T.CanvasTexture | undefined
function jacketPrint() {
  if (livery) return livery
  const c = document.createElement('canvas')
  c.width = c.height = 512
  const g = c.getContext('2d')!
  function patch(points: number[], tone: string) {
    g.beginPath()
    for (let i = 0; i < points.length; i += 2) g.lineTo(points[i], points[i + 1])
    g.closePath()
    g.fillStyle = tone
    g.fill()
  }
  const cream = '#ffefcf',
    black = '#171a22'
  for (const flip of [false, true]) {
    g.save()
    if (flip) {
      g.translate(512, 0)
      g.scale(-1, 1)
    }
    patch([0, 0, 257, 0, 257, 99, 118, 113, 54, 216, 119, 332, 195, 403, 192, 512, 0, 512], black)
    patch([0, 40, 212, 76, 112, 90, 34, 184, 0, 198], cream)
    patch([0, 212, 103, 298, 141, 353, 0, 278], cream)
    patch([29, 289, 121, 345, 145, 380, 26, 313], '#e03d16')
    patch([135, 388, 257, 423, 257, 479, 105, 457], black)
    patch([102, 431, 257, 448, 257, 458, 87, 448], cream)
    g.strokeStyle = '#94938f'
    g.setLineDash([3, 4])
    g.lineWidth = 2
    g.beginPath()
    g.moveTo(0, 199)
    g.lineTo(124, 323)
    g.lineTo(174, 403)
    g.stroke()
    g.restore()
  }
  g.textAlign = 'center'
  g.fillStyle = cream
  g.font = 'italic 900 47px Arial'
  g.fillText('RIOT', 256, 88)
  g.save()
  g.translate(251, 316)
  g.transform(0.84, 0, -0.16, 1, 0, 0)
  g.font = '900 232px Arial'
  g.lineJoin = 'round'
  g.lineWidth = 20
  g.strokeStyle = black
  g.strokeText('07', 0, 0)
  g.fillText('07', 0, 0)
  g.restore()
  g.font = 'italic bold 25px Arial'
  g.fillText('W A N   C H A O', 256, 378)
  livery = new T.CanvasTexture(c)
  livery.colorSpace = T.SRGBColorSpace
  livery.anisotropy = 2
  return livery
}

export function riderFinish(material: T.MeshStandardMaterial) {
  const base = material.onBeforeCompile.bind(material)
  const key = material.customProgramCacheKey()
  material.customProgramCacheKey = () => key + ':racing-leathers'
  material.onBeforeCompile = (shader, renderer) => {
    base(shader, renderer)
    shader.uniforms.livery = { value: jacketPrint() }
    shader.fragmentShader =
      'uniform sampler2D livery;\n' +
      shader.fragmentShader
        .replace(
          '#include <lights_physical_fragment>',
          `
      vec3 p=vRiotPos;
      float panel=vSurface.w;
      vec3 ink=vec3(.008,.011,.016);
      vec3 cream=vec3(.94,.81,.61);
      if(panel>1.5 && panel<2.5) {
        vec2 uv=vec2(.5+p.x*2.15,(p.y-.072)*2.);
        vec4 transfer = texture2D(livery,clamp(uv,0.,1.));
        float side=abs(p.x);
        float grainShade=.87+.12*grain;
        if(p.z>.0){
          diffuseColor.rgb=mix(diffuseColor.rgb*1.23,transfer.rgb*grainShade,transfer.a);
        }else{
          float edge=abs(p.y-.43+.29*side);
          if(side>.133)diffuseColor.rgb=ink;
          if(edge<.016)diffuseColor.rgb=cream;
          if(side<.008)diffuseColor.rgb=ink;
        }
        float gather=1.-smoothstep(.105,.2,p.y);
        diffuseColor.rgb *= 1.-.18*gather*(1.+sin(p.y*290.));
        roughnessFactor=.41+grain*.14;
      }else if(panel>2.5 && panel<3.5){
        // Helmet stripes curve around the rear spoiler and over the crown.
        float stripe=abs(abs(p.x)-.017-.28*abs(p.z+.035)+.17*p.y);
        diffuseColor.rgb=ink;
        float feather=clamp(fwidth(stripe),.001,.008);
        float band=1.-smoothstep(.023-feather,.023+feather,stripe);
        diffuseColor.rgb=mix(ink,roadPaint*1.22,band);
        if(stripe<.006)diffuseColor.rgb=cream;
        if(abs(p.y-.029+.53*abs(p.x))<.012)diffuseColor.rgb=cream;
        roughnessFactor=.164;
      }else if(panel>3.5 && panel<4.5){
        float rim=p.y+.32*abs(p.x);
        diffuseColor.rgb=mix(ink,roadPaint*1.12,smoothstep(-.172,-.167,rim));
        if(abs(rim+.116)<.014||abs(rim+.158)<.004)diffuseColor.rgb=cream;
      }else if(panel>4.5){
        // The visor is mirrored only on the front of the helmet.
        diffuseColor.rgb=p.z<-.027?vec3(.024,.065,.076):ink;
        roughnessFactor=.115;
      }
      #include <lights_physical_fragment>
    `,
        )
        .replace(
          '#include <opaque_fragment>',
          `
      float edgeLight = pow(1.-clamp(dot(normal,normalize(vViewPosition)),0.,1.),3.);
      outgoingLight+=vec3(.28,.36,.48)*edgeLight*.32;
      if(panel>2.5&&panel<3.5||panel>4.5){
        vec3 ray=inverseTransformDirection(reflect(-normalize(vViewPosition),normal),viewMatrix);
        outgoingLight+=vec3(1.,.7,.42)*(.15+.5*edgeLight)*(1.-smoothstep(0.,.09,abs(ray.y-.073)));
      }
      #include <opaque_fragment>
    `,
        )
  }
}

// All other riders share one atlas and one shader program.
let grid: T.CanvasTexture | undefined
export function gridFinish(material: T.MeshStandardMaterial, slot: number) {
  if (!grid) {
    const c = document.createElement('canvas')
    c.width = 1024
    c.height = 512
    const ctx = c.getContext('2d')!
    ctx.fillStyle = '#fff2d7'
    ctx.font = 'italic 900 83px Arial'
    ctx.textAlign = 'center'
    for (let i = 0; i < 32; i++) ctx.fillText(String(i + 11), 128 * (i % 8) + 63, 128 * (i >> 3) + 93)
    grid = new T.CanvasTexture(c)
  }
  const base = material.onBeforeCompile.bind(material)
  material.customProgramCacheKey = () => 'grid-rider-v1'
  material.onBeforeCompile = (shader, renderer) => {
    base(shader, renderer)
    shader.uniforms.grid = { value: grid }
    shader.uniforms.seat = { value: slot }
    shader.fragmentShader =
      'uniform sampler2D grid; uniform float seat;\n' +
      shader.fragmentShader.replace(
        '#include <lights_physical_fragment>',
        `
      if(vSurface.w>1.5) {
        vec3 p=vRiotPos;
        float t=p.y-abs(p.x)*.38;
        float style=mod(seat,3.);
        float stripe=style<1.?abs(t-.436):style<2.?abs(p.y-.185):abs(abs(p.x)-.139);
        if(abs(p.x)<.138 && t>.178 && t<.446 || abs(p.x)>.176)
          diffuseColor.rgb=mix(diffuseColor.rgb,vec3(.012,.014,.021),.86);
        if(stripe<.014)diffuseColor.rgb=vec3(.82,.74,.62);
        if(p.z>0.){
          vec2 uv=clamp(vec2(.5+p.x*3.93,(p.y-.238)*4.42),.012,.988);
          uv=(uv+vec2(mod(seat,8.),3.-floor(seat/8.)))/vec2(8.,4.);
          diffuseColor.rgb=mix(diffuseColor.rgb,vec3(.98,.88,.77),texture2D(grid,uv).a);
        }
      }
      #include <lights_physical_fragment>`,
      )
  }
}
