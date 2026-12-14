import { click, el, panel, request, text } from './account'
import { LOCATIONS, FULL, routeCode, STAGE_LENGTH } from './course'

type Entry = { rank: number; nickname: string; value: number; online: boolean | null; mine: boolean }
function lap(ms: number) {
  return Math.floor(ms / 60000) + ':' + ((ms % 60000) / 1000).toFixed(3).padStart(6, '0')
}
export function leaderboard() {
  const codes = [...new Set([routeCode, ...LOCATIONS.map((_, i) => String(i + 1)), '1368', FULL])]
  panel(
    '排行榜',
    `<div class="switch"><button id="times">赛道最快</button><button id="points">积分总榜</button></div>
 <select id="board-route" aria-label="选择赛道">${codes.map((code) => `<option value="${code}">${code === routeCode ? '当前 · ' : ''}${code === FULL ? '经典全程' : code === '1368' ? '四季精选' : Array.from(code, (n) => LOCATIONS[+n - 1]).join(' → ')}　${((code.length * STAGE_LENGTH) / 1000).toFixed(2)} km</option>`).join('')}</select>
 <small id="ranking-note"></small><div id="standings" aria-live="polite"></div>`,
  )
  const select = el('board-route') as HTMLSelectElement
  const list = el('standings')
  let revision = 0
  async function show(points: boolean) {
    const version = ++revision
    select.hidden = points
    el('times').setAttribute('aria-pressed', String(!points))
    el('points').setAttribute('aria-pressed', String(points))
    text(
      'ranking-note',
      points
        ? '累计完赛积分前 50 名 · 购物不扣排名分，初始赠分不计入。'
        : '每人只取最快完赛时间，显示前 50 名。可在首页组合路线后查看对应榜单。',
    )
    list.textContent = '读取成绩中…'
    try {
      const { entries } = await request<{ entries: Entry[] }>(
        'leaderboard' + (points ? '' : '?route=' + select.value),
      )
      if (!list.isConnected || version !== revision) return
      list.replaceChildren()
      if (!entries.length)
        list.textContent = points
          ? '还没有完赛积分。'
          : '这条路线还没有记录。登录并联网完赛，争取第一个上榜。'
      for (const row of entries) {
        const li = document.createElement('div')
        if (row.mine) li.className = 'mine'
        const cols = [
          String(row.rank).padStart(2, '0'),
          row.nickname + (row.mine ? ' · 我' : ''),
          points ? '' : row.online ? '联机' : '单机',
          points ? row.value.toLocaleString() + ' 分' : lap(row.value),
        ]
        for (const label of cols) {
          const cell = document.createElement('span')
          cell.textContent = label
          li.append(cell)
        }
        list.append(li)
      }
    } catch (e) {
      if (version === revision) list.textContent = (e as Error).message
    }
  }
  select.onchange = () => show(false)
  click('points', () => show(true))
  click('times', () => show(false))
  void show(false)
}
