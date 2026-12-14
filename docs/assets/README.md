# 湾岸长途赛实机素材与美术目标

## 海底隧道与追捕

`SHOTS=/tmp/rr-showcase npm run test:tour` 使用游戏 WASM 计算的帧，在 Chrome 回放并截图。榜单示例来自开发库的测试账号。

[海底隧道](undersea/tunnel.jpg) · [近身交锋](undersea/duel.jpg) · [护盾](undersea/shield.jpg) · [加速与追捕](undersea/boost.jpg) · [路障](undersea/hazard.jpg) · [赛道最快](undersea/board.jpg)

## 四季版

以下图片取自 1280 × 720 的 Chrome 游戏画面。比赛由本项目 WASM 驱动，截图取自赛程测试回放和实际渲染录屏。文档素材不进入前端构建。

- [春雨交锋](seasons/duel.jpg) · [人车分离](seasons/tumble.jpg) · [坡顶腾空](seasons/air.jpg) · [轮胎打滑](seasons/slip.jpg)
- [跑回摩托](seasons/run.jpg) · [屈膝扶车](seasons/lift.jpg)
- [并排追击](seasons/patrol.jpg) · [警车侧撞](seasons/contact.jpg) · [释放脉冲](seasons/skill.jpg)
- [盛夏峡谷](seasons/stage-3.jpg) · [旧城秋风](seasons/stage-6.jpg) · [冬夜海港](seasons/stage-8.jpg)

## 首版长途赛

[峡谷](canyon.jpg)、[松岭](pine.jpg)、[长湾跨海桥](long-bay.jpg)、[霓虹海港](neon.jpg)和[完赛](tour-finish.jpg)由 `scripts/tour.mjs` 在 Chrome 中截取。采用实际 WASM 计算出的比赛帧，按段跳转取景。[音效试听](race-fx.mp3)来自首页的单独试听，[引擎录音](engine.mp3)来自关闭背景音乐的独自练习。浏览器采集 48 kHz 双声道，输出转为 MP3。

## 早期版本与美术预研

[车库](garage.jpg)、[车群](gameplay.jpg)、[大桥](bridge.jpg)和[步行](foot.jpg)来自 Chrome 中的实时 3D 场景。[开场音频](race-mix.mp3)来自游戏自己的 Web Audio 混音总线，包含主菜单、起步和加速，末尾淡出。

两张图用内置 imagegen 生成，供美术与镜头评审。它们不是浏览器实机截图，不放进游戏资源包。真正的画面需由实时场景还原，并通过[渲染基准](../rendering.md)和[验收计划](../validation.md)检查。

## [并排行驶](wanchaogang.png)

输入为本项目的骑行构图草图及用户提供的《港区行动》在本机运行时的光照参考。最终提示词如下。

> Turn image 1, our original motorcycle racing gameplay blockout, into an entirely photorealistic physically based real-time 3D game art target. Use only the layout, camera angle and actors from image 1. Image 2 is a reference ONLY for realistic port lighting, materials, shadows and atmosphere after rain. Exclude all image 2 foreground objects, interface, lettering, weapons, view model and first person viewpoint. Full-frame 16:9. This is an actual-looking third-person racing simulator chase camera view directly behind an adult on a sport bike. Rebuild every object as a believable high-detail 3D object. Photographic materials, natural slightly desaturated grey-blue tones, warm late sun behind the industrial port cranes, atmospheric perspective and subtle rain mist, worn damp black asphalt, uneven patches of water and rough dry areas, tire grooves, intact double yellow line, gritty concrete, steel barriers, distant layered hills. Realistic contact shadows and streaks of reflected lights. A cream truck with visible front grille and headlights is approaching in the left lanes, the pack and a motorcycle with small blue and red police lights travel away on the right. The red rider in foreground is a real proportioned adult in worn deep oxblood red leather with ivory chevrons, matte helmet and stitched material, dark realistic motorcycle with accurate suspension, wheels and tire contact, reaches sideways with their gloved right fist toward the shoulder of the neighboring petrol-blue rider. Natural joints and reach, no injuries. Match the perspective, include both full motorcycles and ground under the rear tires, sharp focus on playable action, subtle peripheral speed blur. No bright cartoon colors, no cel shading, no comic effects, no graphic symbols, no HUD, no text or watermark, no logos.

## [跑回摩托](recovery.png)

输入为本项目的步行构图草图与上一张写实骑行目标图。最终提示词如下。

> Image 1 is an original game camera layout for recovering a fallen motorcycle. Re-create the composition of image 1 entirely as a photorealistic fully 3D game art target matching image 2. Use the same original red adult rider, motorcycle, weather and environment from image 2. The player is now on foot, full body in the left-center foreground viewed from behind, running towards their own unoccupied black sport motorcycle lying horizontal on its side on the right shoulder eight meters ahead, with a small red tail light. Show a convincing running pose, boot contacting wet asphalt. No other person on foot. Two other helmeted riders in the left middle distance recede into a bend. Left of double yellow lines a truck is approaching. Subtle blue and red reflections on the steel guardrail from police lights behind camera. Worn oxblood leather jacket with two faded ivory chevrons, wet port, cranes, sunset through clouds, cinematic realistic light, textured asphalt and spray as in image 2. Wide 16:9 game frame from eye level. Physically plausible perspective and shadows. Clear and readable, no visible injury, no cartoon styling, no text, no watermark, no HUD.

<details>
<summary>前期构图提示词</summary>

### 基础构图

> Use case: stylized-concept. A single 16:9 landscape gameplay art target for an original browser arcade motorcycle racing game, no UI. Low third-person chase camera, behind and slightly above a single helmeted adult rider in a bold vermilion racing jacket with ivory chevrons on a black-and-vermilion sport motorcycle, centered low in the frame, whole bike visible, rear tire just above bottom edge, bike plus rider about 37 percent of frame height. One racing rival in turquoise leaning alongside at the right a little farther up the road, a small group of rival bikes weaving between a yellow van and sparse civilian traffic in the middle distance. Believable posture, tires touching asphalt. A wide four-lane viaduct turns gently left through a fictional subtropical container port at golden hour. The perspective and lane markings lead to a very clear playable gap. Salmon orange gantry cranes, stacks of containers beside the barrier, water, distant layered indigo mountains, glowing apricot horizon, clear cyan sky. Vibrant, readable 1990s arcade energy reimagined in sharp contemporary cel-shaded low-poly 3D. Angular facets, graphic silhouettes, deep blue shadows, crisp painted highlights, long shadows cast across the road, a few edge streaks for speed. Frame should look like a real playable racing view, stable horizon, clear road ahead, quiet corners for later HUD overlay. Entirely original designs. No text, no labels, no logos, no overlays, no watermark, no borders, no visible weapons.

### 双向公路

> Edit the existing original arcade motorcycle game concept. Keep the same sharp cel-shaded low-poly art direction, port, sunset, 16:9 gameplay chase camera and both original riders. Change the action and the layout of the road. This is now unmistakably a TWO-WAY four-lane undivided coastal highway. Paint a strong continuous DOUBLE YELLOW centerline starting from lower left and extending to the vanishing point, just to the LEFT of our vermilion player. The left lanes contain ONCOMING traffic. Show the FRONT grille, two bright headlights and windshield of a clearly recognizable oncoming cream box truck in the left third of the image, and a small oncoming car farther back. The lanes to the RIGHT of the double yellow have same-direction racers, with visible vehicle rears. Bring the turquoise adult rival much closer, directly alongside the player's right side, both still seated on separate speeding bikes. The central red player is extending a right gloved fist sideways towards the turquoise rival's shoulder in a playful stylized arcade action, a small yellow graphic impact flash between the two, both still balancing, no injury. Show a black and white motorcycle with flashing red and blue police lights chasing the pack in the middle distance, clear against the asphalt. Retain enough room to see the path ahead. Believable anatomy, high legibility. No text, no logos, no real-world insignia, no HUD, no gore, no watermark.

### 人车分离

> Use the provided original illustration as an art and character reference for a DIFFERENT moment of our fictional arcade racing game. Create one landscape 16:9 gameplay concept frame showing the foot recovery after the player has fallen off. It must show the player ON FOOT and the player's unoccupied bike on its SIDE as two clearly separated subjects. Third-person camera now follows behind the running adult rider on foot. The same red helmet with white stripe, red racing jacket with ivory back chevrons, black pants, boots and gloves. Full body in lower left-center, running away from camera towards their OWN fallen vermilion and black sport motorcycle which lies on its side, horizontal, both wheels visible, on the paved right shoulder eight meters ahead at right center, clearly visible, NOT upright, no one on that bike. A few small angular skid marks. A turquoise competitor and two other racing motorcycles are speeding past on the road to the runner’s left, pulling away toward the next bend. A double yellow line separates distant oncoming traffic on the far left. A blue and red light reflection streaks onto the right guardrail from behind. Same warm sunset at a fictional port with orange container cranes, sea, mountains, same crisp graphic cel-shaded 3D art style and readable silhouettes. Dynamic nonviolent recovery, no injuries or blood, no text or HUD, no watermark, no logos, no panels.

</details>
