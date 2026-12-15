import { click, el, hide, panel, request, signedIn, signIn, text } from './account'
import { FULL, LOCATIONS, STAGE_LENGTH, STAGES, courseKm, useRoute, validRoute } from './course'
import { climates } from './surface'

export const tools = ['', '棒球棍', '电棍', '扳手', '铁链']
const names = ['赤焰 600', '潮汐 900', '雷隼 1200', '阿洛', '夏野', '蓝霆', '阿拓', '银隼']
const paints = ['#ff553d', '#2ae0d0', '#ffbf38', '#ff553d', '#f49836', '#28cce3', '#c0d557', '#ba91ff']
const speeds = [220, 232, 244]
type Garage = { credits: number; owned: number; kit: number; prices: number[] }
let profile: Garage | undefined
export const kit = () => profile?.kit ?? 0
export const tool = (n: number) => tools[Math.floor(n / 3)]
export const preferred = () => {
  const code = localStorage.getItem('rro.route') || '1'
  return validRoute(code) ? code : '1'
}
let epoch = 0
function render(data?: Garage) {
  profile = data
  el('loadout').hidden = !data
  if (data)
    text(
      'loadout',
      names[data.kit % 3] + '  ·  ' + names[3 + Math.floor(data.kit / 3)] + '  /  ' + data.credits + ' 积分',
    )
  window.dispatchEvent(new Event('kitchange'))
}
export async function syncGarage() {
  const current = ++epoch
  if (!signedIn()) {
    render()
    return
  }
  try {
    const data = await request<Garage>('garage')
    if (epoch === current) render(data)
  } catch {
    if (epoch === current) render()
  }
}
export const preview = { kit: 0, angle: 1.01, pilot: false, swing: -10000 }
const styles = ['紧凑街跑', '双舱巡航', '分叉翼尾', '竞速服', '焰冠', '电弧脊甲', '重装动力甲', '银翼']
const moves = ['自由拾取', '横扫 · 扩大间距', '速击 · 中断加速', '重击 · 压制回复', '牵引 · 拉近对手']
function stage() {
  return `<div id="showroom">
    <div class="bay-tag">RR　/　DESIGN LAB　　<span>360°</span></div>
    <div id="orbit" aria-label="拖动旋转模型"></div>
    <div class="bay-spec"><small id="bay-spec"></small><strong id="bay-name"></strong>
    <div><button id="rotate-left" aria-label="向左旋转">‹</button><button id="demo">演示动作</button><button id="rotate-right" aria-label="向右旋转">›</button></div></div>
  </div>`
}
function bindPreview(data: Garage, sku: number) {
  const select = (i: number) => {
    preview.kit = i < 3 ? data.kit - (data.kit % 3) + i : (data.kit % 3) + 3 * (i - 3)
    preview.pilot = i >= 3
    preview.swing = -10000
    text('bay-name', names[i])
    text('bay-spec', styles[i] + '　 /　' + (i < 3 ? speeds[i] + ' KM/H' : moves[i - 3]))
    el('showroom').style.setProperty('--tone', paints[i])
    document
      .querySelectorAll<HTMLElement>('.sku-row')
      .forEach((row) => row.classList.toggle('inspected', Number(row.dataset.id) === i))
  }
  select(sku)
  click('rotate-left', () => (preview.angle -= Math.PI / 4))
  click('rotate-right', () => (preview.angle += Math.PI / 4))
  click('demo', () => {
    preview.angle = 0.43
    preview.swing = performance.now()
  })
  const pad = el('orbit')
  let start = 0,
    angle = 0
  pad.onpointerdown = (e) => {
    pad.setPointerCapture(e.pointerId)
    start = e.clientX
    angle = preview.angle
  }
  pad.onpointermove = (e) => {
    if (pad.hasPointerCapture(e.pointerId)) preview.angle = angle + (e.clientX - start) * 0.014
  }
  document.querySelectorAll<HTMLElement>('.sku-row').forEach((row) => {
    const inspect = () => select(Number(row.dataset.id))
    row.onpointerenter = (e) => {
      if (e.pointerType === 'mouse') inspect()
    }
    row.querySelector('button')!.onclick = inspect
    row.addEventListener('focusin', inspect)
  })
}
function catalog(data: Garage, tab: number) {
  const kit = data.kit
  const equipped = [kit % 3, 3 + Math.floor(kit / 3)]
  const list = tab ? [3, 4, 5, 6, 7] : [0, 1, 2]
  const rows = list
    .map((i) => {
      const active = equipped.includes(i)
      const owned = i === 0 || i === 3 || !!(data.owned & (1 << i))
      const price = owned ? 0 : data.prices[i < 3 ? i - 1 : i - 2]
      const info = !tab
        ? styles[i] + ' · ' + speeds[i] + ' km/h'
        : i === 3
          ? '基础车手 · 沿途拾取'
          : tools[i - 3] + ' · ' + moves[i - 3].split(' · ')[1]
      return `<div class="sku-row" data-id="${i}" style="--paint:${paints[i]}">
      <button class="inspect" aria-label="预览${names[i]}"><i>0${i < 3 ? i + 1 : i - 2}</i>
      <span>${names[i]}<small>${info}</small></span></button>
      <button class="product" data-sku="${i}" data-price="${price}" ${active || price > data.credits ? 'disabled' : ''}><b>${active ? '已装备' : owned ? '装备' : price + ' 积分'}</b></button></div>`
    })
    .join('')
  panel(
    '车手商店',
    `${stage()}<div class="wallet">可用积分 <strong>${data.credits}</strong></div>
 <div class="switch"><button id="bikes" aria-pressed="${!tab}">摩托车</button><button id="pilots" aria-pressed="${!!tab}">车手</button></div>
 <div class="products">${rows}</div>
 <small>${tab ? '专属装备按 L 可反复使用，摔车保留。沿路补给按 U 使用。' : '标注为平路极速，短时加速可突破上限。'}购买后永久解锁并立即装备。</small>
 <small>单机联网完赛每段 +100，联机完赛 +200，联机前三额外 +100。退赛或离线练习不计分。</small>`,
  )
  bindPreview(data, equipped[tab])
  click('bikes', () => catalog(data, 0))
  click('pilots', () => catalog(data, 1))
  for (const button of document.querySelectorAll<HTMLButtonElement>('.product')) {
    button.onclick = () => {
      const sku = Number(button.dataset.sku),
        price = Number(button.dataset.price)
      async function apply() {
        const current = ++epoch
        const body = el('body').firstElementChild!
        for (const b of el('body').querySelectorAll('button')) b.disabled = true
        try {
          const updated = await request<Garage>('garage', { sku, buy: !!price })
          if (current === epoch) render(updated)
          if (body.isConnected && !el('modal').hidden) catalog(updated, tab)
        } catch (e) {
          if (!body.isConnected) return
          if (signedIn()) catalog(data, tab)
          else signIn(openGarage)
          text('error', (e as Error).message)
        }
      }
      if (!price) {
        void apply()
        return
      }
      panel(
        '确认购买',
        `${stage()}<p>${names[sku]} · ${price} 积分</p><p>购买后剩余 ${data.credits - price} 积分</p><button id="purchase" class="hot">购买并装备</button><button class="dark" id="cancel-buy">取消</button>`,
        () => catalog(data, tab),
      )
      bindPreview(data, sku)
      click('purchase', apply)
      click('cancel-buy', () => catalog(data, tab))
    }
  }
}
async function openGarage() {
  preview.angle = 1.01
  panel('车手商店', '<p id="loading-garage">正在读取库存…</p>')
  const pending = el('loading-garage')
  const current = ++epoch
  try {
    const data = await request<Garage>('garage')
    if (current === epoch) render(data)
    if (pending.isConnected && !el('modal').hidden) catalog(data, 0)
  } catch (e) {
    if (!pending.isConnected || el('modal').hidden) return
    if (!signedIn()) signIn(openGarage)
    else pending.textContent = (e as Error).message
  }
}
export function restoreCourse() {
  const code = preferred()
  useRoute(code)
  text('chosen', code === FULL ? '湾岸长途赛' : STAGES.length === 1 ? STAGES[0] : STAGES.length + ' 段组合')
  text('km', courseKm)
  text(
    'foot-route',
    STAGES.length === 1
      ? climates[Math.floor((+code - 1) / 2)] + '  /  ' + STAGES[0]
      : 'COASTAL RUN  /  ' + code.split('').join(' · '),
  )
  document.documentElement.style.setProperty('--segment', 100 / code.length + '%')
}
function choose() {
  let draft = preferred()
  panel(
    '选择路线',
    `<div class="switch"><button id="quick-course">港口短赛</button><button id="mix-course">四季精选</button><button id="full-course">经典全程</button></div>
 <small>按点击顺序串联路段，再点可移除。每段 5.12 km。</small>
 <div id="locations">${LOCATIONS.map((n, i) => `<button data-stage="${i + 1}"><b></b>${n}<small>${climates[i >> 1]}${i === 0 || i === 6 ? ' · 隧道' : ''}</small></button>`).join('')}</div>
 <div class="order"><span id="sequence"></span><button id="empty">清空</button></div>
 <button class="hot" id="confirm-route"></button><small>快速匹配和混斗按相同路线组队，好友房以房主的路线为准。</small>`,
  )
  const commit = el('confirm-route') as HTMLButtonElement
  function update(code: string) {
    draft = code
    for (const b of document.querySelectorAll<HTMLButtonElement>('[data-stage]')) {
      const i = draft.indexOf(b.dataset.stage!)
      b.setAttribute('aria-pressed', String(i >= 0))
      b.querySelector('b')!.textContent = i < 0 ? '+' : String(i + 1)
      b.onclick = () => update(i < 0 ? draft + b.dataset.stage : draft.replace(b.dataset.stage!, ''))
    }
    text('sequence', Array.from(draft, (n) => LOCATIONS[+n - 1]).join(' → ') || '请选择路段')
    commit.disabled = !draft
    commit.textContent = draft
      ? '使用路线　' + ((draft.length * STAGE_LENGTH) / 1000).toFixed(2) + ' KM'
      : '请至少选择一段'
  }
  update(draft)
  click('empty', () => update(''))
  click('quick-course', () => update('1'))
  click('mix-course', () => update('1368'))
  click('full-course', () => update(FULL))
  commit.onclick = () => {
    localStorage.setItem('rro.route', draft)
    restoreCourse()
    window.dispatchEvent(new Event('kitchange'))
    hide()
  }
}
export function setupGarage() {
  restoreCourse()
  window.addEventListener('accountchange', syncGarage)
  click('choose-route', choose)
  click('shop', () => signIn(openGarage))
}
