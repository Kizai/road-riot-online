export const el = (id: string) => document.getElementById(id)!
export const text = (id: string, value: string) => {
  const element = el(id)
  if (element.textContent !== value) element.textContent = value
}
export const click = (id: string, fn: () => void) => {
  el(id).onclick = fn
}
export function hide() {
  el('modal').hidden = true
}
export function panel(title: string, content: string, onClose: (() => void) | null = hide) {
  text('panel-title', title)
  el('body').innerHTML = content
  el('modal').hidden = false
  el('close').hidden = !onClose
  el('close').onclick = onClose
  text('error', '')
}
export function formatTime(seconds: number) {
  return Math.floor(seconds / 60) + ':' + (seconds % 60).toFixed(2).padStart(5, '0')
}
type User = { id: string; email: string; nickname: string }
type Auth = { user: User | null }
type Result = { matchId: string; rank: number; finishSeconds: number; createdAt: string }
let session: Auth = { user: null }
export const signedIn = () => !!session.user
let authEpoch = 0
export async function request<T>(url: string, body?: unknown): Promise<T> {
  const response = await fetch(
    '/api/' + url,
    body
      ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }
      : {},
  ).catch(() => {
    throw Error('无法连接账号服务，请确认服务器已启动并联网')
  })
  const data = await response.json().catch(() => ({ error: '账号服务暂时不可用' }))
  if (response.status === 401 && session.user) {
    session = { user: null }
    refreshUI()
  }
  if (!response.ok || data.error) throw Error(data.error || '网络请求失败')
  return data
}
function refreshUI() {
  authEpoch++
  window.dispatchEvent(new Event('accountchange'))
  text('who', session.user?.nickname || '登录 / 注册')
}
async function refresh() {
  const current = ++authEpoch
  try {
    if (!navigator.onLine) throw Error('离线')
    const restored = await request<Auth>('auth/me')
    if (current !== authEpoch) return
    session = restored
    refreshUI()
    text('network', '在线服务已连接')
    el('network').classList.add('online')
  } catch {
    text('network', '离线 · 可单机游玩')
    el('network').classList.remove('online')
  }
}

export function signIn(after: () => void = hide, register = false) {
  if (session.user) {
    after()
    return
  }
  panel(
    register ? '注册车手' : '车手登录',
    `
    <form id="auth-form">
      <input name="email" type="email" placeholder="邮箱" aria-label="邮箱" autocomplete="username" required>
      <input name="password" type="password" placeholder="密码 · 至少 8 位" aria-label="密码" minlength="8" maxlength="128" autocomplete="${register ? 'new' : 'current'}-password" required>
      ${register ? '<input name="nickname" placeholder="车手昵称 · 选填，留空自动生成" aria-label="车手昵称" autocomplete="nickname" maxlength="24">' : ''}
      <button class="hot" id="submit">${register ? '注册并登录' : '登录'}</button>
    </form>
    <button class="link" id="toggle">${register ? '已有账号，返回登录' : '没有账号？注册车手'}</button>
    ${register ? '<small>无需邮箱验证码，注册后自动登录。请使用独立密码。</small>' : ''}`,
  )
  const form = el('auth-form') as HTMLFormElement
  click('toggle', () => {
    const email = form.querySelector<HTMLInputElement>('[name=email]')!.value
    signIn(after, !register)
    const input = document.querySelector<HTMLInputElement>('#auth-form [name=email]')
    if (input) input.value = email
  })
  form.onsubmit = async (e) => {
    e.preventDefault()
    const submit = el('submit') as HTMLButtonElement
    submit.disabled = true
    text('error', '')
    authEpoch++
    try {
      session = await request<Auth>(
        'auth/' + (register ? 'register' : 'login'),
        Object.fromEntries(new FormData(form)),
      )
      refreshUI()
      el('network').classList.add('online')
      text('network', '在线服务已连接')
      if (form.isConnected) after()
    } catch (e) {
      text('error', (e as Error).message)
    } finally {
      submit.disabled = false
    }
  }
}
export function setupAccount() {
  void refresh()
  window.addEventListener('online', refresh)
  window.addEventListener('offline', refresh)
  click('account', async () => {
    if (!session.user) {
      signIn()
      return
    }
    panel(
      '车手档案',
      '<b id="nickname"></b><p id="email"></p><h3>近期联机战绩</h3><div id="results">正在读取…</div><button id="logout" class="dark">退出登录</button>',
    )
    text('nickname', session.user.nickname)
    text('email', session.user.email)
    click('logout', async () => {
      try {
        await request('auth/logout', {})
        session = { user: null }
        refreshUI()
        hide()
      } catch (e) {
        text('error', (e as Error).message)
      }
    })
    const list = el('results')
    try {
      const { results } = await request<{ results: Result[] }>('results')
      list.textContent = results.length ? '' : '还没有联机战绩'
      for (const r of results) {
        const row = document.createElement('div')
        row.className = 'line'
        row.textContent =
          new Date(r.createdAt).toLocaleString('zh-CN') +
          '　' +
          (r.finishSeconds ? '第 ' + r.rank + ' 名 · ' + formatTime(r.finishSeconds) : '未完赛')
        list.append(row)
      }
    } catch (e) {
      list.textContent = (e as Error).message
    }
  })
}
