import { chromium } from 'playwright-core'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdir } from 'node:fs/promises'
const origin = process.env.BASE_URL || 'http://localhost:3140'
const b = await chromium.launch({
  channel: 'chrome',
  chromiumSandbox: true,
  headless: true,
  args: ['--enable-gpu', '--mute-audio'],
})
const p = await b.newPage({ viewport: { width: 1280, height: 720 } })
const errors = []
p.on('pageerror', (e) => errors.push(e.message))
p.on('console', (m) => {
  if (m.text().includes('Shader Error')) errors.push(m.text())
})
p.setDefaultTimeout(12000)
const snap = async (name) => {
  if (process.env.SHOTS) {
    await mkdir(process.env.SHOTS, { recursive: true })
    await p.screenshot({ path: process.env.SHOTS + '/' + name + '.jpg', quality: 88 })
  }
}
const api = async (data) => {
  const r = await p.request.fetch(origin + '/api/garage', {
    method: data ? 'POST' : 'GET',
    headers: { origin },
    data,
  })
  return [r.status(), await r.json()]
}
try {
  await p.goto(origin + '/play/?stats')
  await p.waitForSelector('#boot', { state: 'hidden' })
  await snap('start')
  assert.equal((await api())[0], 401)
  assert.equal((await api({ sku: 1, buy: true }))[0], 401)
  await p.click('#shop')
  await p.click('#toggle')
  const email = randomUUID() + '@example.test',
    password = randomUUID()
  await p.fill('[name=nickname]', '试车员')
  await p.fill('[name=email]', email)
  await p.fill('[name=password]', password)
  await p.click('#submit')
  await p.waitForSelector('#bikes')
  await snap('shop')
  assert.equal((await api())[1].credits, 1200)
  assert.equal((await api({ sku: 2, buy: false }))[0], 403)
  await p.click('[data-sku="1"]')
  await p.click('#purchase')
  await p.click('#pilots')
  await p.click('[data-sku="5"]')
  await p.click('#purchase')
  await p.waitForSelector('[data-sku="5"]:disabled')
  await snap('pilots')
  await p.click('[data-id="7"] .inspect')
  assert.equal(await p.innerText('#bay-name'), '银隼')
  await p.click('#demo')
  await p.waitForTimeout(145)
  await snap('silver')
  await p.click('#bikes')
  await p.click('[data-id="2"] .inspect')
  assert.equal(await p.innerText('#bay-name'), '雷隼 1200')
  await p.waitForTimeout(220)
  await snap('falcon')
  await p.setViewportSize({ width: 390, height: 844 })
  await p.click('#rotate-left')
  await snap('bay-mobile')
  await p.setViewportSize({ width: 1280, height: 720 })
  const result = await Promise.all([api({ sku: 5, buy: true }), api({ sku: 1, buy: true })])
  for (const [code, x] of result) {
    assert.equal(code, 200)
    assert.equal(x.credits, 250)
    assert.equal(x.kit, 7)
  }
  assert.equal((await api({ sku: 2, buy: true }))[0], 409)
  console.log('Register, shop gate, equipment, repeat purchase and insufficient credits passed')
  await p.click('#close')
  await p.click('#choose-route')
  await p.click('#empty')
  assert(await p.isDisabled('#confirm-route'))
  for (const n of [8, 3, 6]) await p.click('[data-stage="' + n + '"]')
  await snap('routes')
  await p.setViewportSize({ width: 390, height: 844 })
  await snap('routes-mobile')
  await p.setViewportSize({ width: 1280, height: 720 })
  await p.click('#confirm-route')
  await p.reload()
  await p.waitForSelector('#boot', { state: 'hidden' })
  await p.waitForSelector('#loadout')
  assert.equal(await p.innerText('#km'), '15.36 KM')
  await p.click('#solo')
  await p.waitForFunction(() => window.raceStats?.player?.kit === 7)
  assert.match(await p.textContent('#surface'), /冬雪/)
  assert.match(await p.textContent('#item'), /电棍/)
  await snap('winter')
  await p.keyboard.down('w')
  await p.waitForFunction(() => window.raceStats.tick >= 92)
  await p.keyboard.down('l')
  await p.waitForFunction(
    () => window.raceStats.player.action === 'item' && window.raceStats.player.phase > 0.2,
  )
  await snap('gear')
  await p.keyboard.up('l')
  await p.keyboard.up('w')
  await p.waitForFunction(() => !window.raceStats.player.action)
  assert.match(await p.textContent('#item'), /电棍/)
  await snap('carry')
  await p.keyboard.press('l')
  await p.waitForFunction(() => window.raceStats.player.action === 'item')
  assert.equal(await p.evaluate(() => window.raceStats.player.power), 0)
  console.log('Repeated solo gear without a road pickup passed')
  await p.keyboard.press('Escape')
  await p.click('#exit')
  await p.click('#account')
  await p.click('#logout')
  await p.waitForSelector('#modal', { state: 'hidden' })
  assert.equal((await api())[0], 401)
  await p.click('#shop')
  await p.waitForSelector('#auth-form')
  await p.fill('[name=email]', email)
  await p.fill('[name=password]', password)
  await p.click('#submit')
  await p.waitForSelector('[data-sku="1"]:disabled')
  assert.equal((await api())[1].kit, 7)
  assert.deepEqual(errors, [])
  console.log('Custom route order, winter, equipped item, logout passed')
} catch (e) {
  console.log(errors, await p.textContent('#error'))
  await snap('error')
  throw e
} finally {
  await b.close()
}
