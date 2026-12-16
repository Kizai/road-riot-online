// Exercise the production bundle behind local HTTPS without using public DNS.
// This creates an account. Only point it at an isolated local test stack.
import { chromium } from 'playwright-core'
import { randomUUID } from 'node:crypto'
import { createServer } from 'node:https'
import { request } from 'node:http'
import { connect } from 'node:net'
import { execFileSync } from 'node:child_process'
import assert from 'node:assert/strict'

const target = new URL(process.env.BASE_URL ?? 'http://127.0.0.1:13140')
assert.equal(target.hostname, '127.0.0.1')
assert.equal(target.protocol, 'http:')
const pem = execFileSync(
  'openssl',
  [
    'req',
    '-x509',
    '-newkey',
    'rsa:2048',
    '-nodes',
    '-days',
    '1',
    '-subj',
    '/CN=play.test',
    '-keyout',
    '-',
    '-out',
    '-',
  ],
  { stdio: ['ignore', 'pipe', 'pipe'] },
)
const server = createServer({ key: pem, cert: pem }, (req, res) => {
  // Simulate an HTTPS proxy that rewrites Host on ordinary requests.
  const headers = { ...req.headers, host: target.host, 'x-forwarded-proto': 'https' }
  const upstream = request(target, { path: req.url, method: req.method, headers }, (reply) => {
    res.writeHead(reply.statusCode, reply.headers)
    reply.pipe(res)
  })
  upstream.on('error', () => res.destroy())
  req.pipe(upstream)
})
server.on('upgrade', (req, socket, head) => {
  const upstream = connect(Number(target.port), target.hostname, () => {
    upstream.write('GET ' + req.url + ' HTTP/1.1\r\n')
    for (const [k, v] of Object.entries(req.headers)) upstream.write(k + ': ' + v + '\r\n')
    upstream.write('\r\n')
    upstream.write(head)
    socket.pipe(upstream).pipe(socket)
  })
  upstream.on('error', () => socket.destroy())
  socket.on('error', () => upstream.destroy())
  socket.on('close', () => upstream.destroy())
})
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
let browser
try {
  const base = 'https://play.test:' + server.address().port
  browser = await chromium.launch({
    channel: 'chrome',
    chromiumSandbox: true,
    args: [
      '--host-resolver-rules=MAP play.test 127.0.0.1',
      '--no-proxy-server',
      '--mute-audio',
      '--enable-gpu',
    ],
  })
  const page = await browser.newPage({ ignoreHTTPSErrors: true })
  page.setDefaultTimeout(18000)
  page.on('response', (r) => {
    if (r.status() >= 400) console.log(r.status(), r.url())
  })
  const email = randomUUID() + '@example.test'
  const password = randomUUID()
  await page.goto(base + '/play/')
  await page.waitForSelector('#boot', { state: 'hidden' })
  await page.click('#account')
  await page.fill('[name=email]', email)
  await page.click('#toggle')
  assert.equal(await page.inputValue('[name=email]'), email)
  assert.doesNotMatch(await page.innerText('#body'), /Google/i)
  await page.fill('[name=password]', password)
  await page.click('#submit')
  await page
    .locator('#who')
    .filter({ hasText: /^车手[a-f0-9]{8}$/ })
    .waitFor()
  const nickname = await page.innerText('#who')
  const session = (await page.context().cookies()).find((c) => c.name === '__Host-session')
  assert(session?.httpOnly && session.secure && session.sameSite === 'Lax')
  await page.reload()
  await page.locator('#who').filter({ hasText: nickname }).waitFor()
  await page.click('#account')
  await page.click('#logout')
  await page.waitForSelector('#modal', { state: 'hidden' })
  assert(!(await page.context().cookies()).some((c) => c.name === '__Host-session'))
  await page.click('#account')
  await page.fill('[name=email]', email)
  await page.fill('[name=password]', password)
  await page.click('#submit')
  await page.locator('#who').filter({ hasText: nickname }).waitFor()
  await page.click('#online')
  await page.click('#create')
  await page
    .locator('#room-code')
    .filter({ hasText: /^.{8}$/ })
    .waitFor()
  console.log(
    'HTTPS registration, automatic nickname, session restore, logout, login and WSS room creation passed',
  )
  const post = (path, origin) =>
    fetch(new URL('/api/auth/' + path, target), {
      method: 'POST',
      headers: { origin, 'content-type': 'application/json' },
      body: '{}',
    })
  assert.equal((await post('register', 'https://unrelated.test')).status, 403)
  assert.equal((await post('register', target.origin)).status, 422)
  assert([404, 405].includes((await post('google', target.origin)).status))
  assert.deepEqual(await (await fetch(new URL('/api/auth/me', target))).json(), { user: null })
  console.log('LAN origin, cross-site rejection and removal of external login passed')
} finally {
  await browser?.close()
  server.close()
  server.closeAllConnections()
}
