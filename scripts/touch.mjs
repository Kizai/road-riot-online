// Run against a local release build. Use actual multi-touch sequences, not click().
import { chromium } from 'playwright-core'
import { preview } from 'vite'
import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import assert from 'node:assert/strict'

const shots = process.env.SHOTS
if (shots) await mkdir(shots, { recursive: true })
const server = process.env.BASE_URL
  ? null
  : await preview({ configFile: false, root: 'apps/web', preview: { host: '127.0.0.1', port: 0 } })
const origin = process.env.BASE_URL || 'http://127.0.0.1:' + server.httpServer.address().port
const browser = await chromium.launch({
  channel: 'chrome',
  chromiumSandbox: true,
  args: ['--enable-gpu', '--mute-audio'],
})
try {
  const p = await browser.newPage({ isMobile: true, hasTouch: true, viewport: { width: 844, height: 390 } })
  const errors = []
  p.on('pageerror', (e) => {
    console.error(e.message)
    errors.push(e.message)
  })
  p.setDefaultTimeout(13000)
  const screen = async (name) => {
    if (shots) await p.screenshot({ path: join(shots, name + '.jpg'), quality: 88 })
  }
  const session = await p.context().newCDPSession(p)
  const touches = new Map()
  const dispatch = (type) =>
    session.send('Input.dispatchTouchEvent', { type, touchPoints: [...touches.values()] })
  async function point(id, selector) {
    const b = await p.locator(selector).boundingBox()
    assert(b, selector + ' must be visible')
    assert(b.width >= 43 && b.height >= 43, selector + ' hit area too small: ' + JSON.stringify(b))
    assert(
      b.x >= 0 &&
        b.y >= 0 &&
        b.x + b.width <= p.viewportSize().width + 1 &&
        b.y + b.height <= p.viewportSize().height + 1,
    )
    return { x: b.x + b.width / 2, y: b.y + b.height / 2, id }
  }
  async function press(id, selector) {
    touches.set(id, await point(id, selector))
    await dispatch('touchStart')
  }
  async function slide(id, selector) {
    touches.set(id, await point(id, selector))
    await dispatch('touchMove')
  }
  async function release(id) {
    await session.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [touches.get(id)] })
    touches.delete(id)
  }
  const mask = async (value) => {
    try {
      await p.waitForFunction((v) => (window.raceStats?.mask & 511) === v, value, { timeout: 1800 })
    } catch {
      throw Error('Expected mask ' + value + ' but saw ' + (await p.evaluate(() => window.raceStats?.mask)))
    }
  }
  const tap = (selector) => p.locator(selector).tap()
  const resize = async (width, height) => {
    await p.setViewportSize({ width, height })
    await p.waitForFunction((w) => window.innerWidth === w, width)
    await p.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))))
  }
  await p.goto(origin + '/play/?stats')
  await p.waitForSelector('#boot', { state: 'hidden', timeout: 40000 })
  assert(await p.locator('#choose-route').isVisible())
  await screen('home')
  await p.selectOption('#count', '1')
  await tap('#solo')
  await p.waitForSelector('#gas')
  await screen('grid')
  await tap('#gas')
  await mask(1)
  await press(1, '#steer-left')
  await mask(5)
  await slide(1, '#steer-right')
  await mask(9)
  await press(2, '#brake')
  await mask(10)
  await release(2)
  await mask(9)
  await slide(1, '#steer')
  await mask(1)
  await release(1)
  await mask(1)
  await p.waitForFunction(() => window.raceStats.player.v > 9)
  await tap('#gas')
  await mask(0)
  await tap('#gas')
  await p.waitForFunction(() => window.raceStats.tick > 95)
  await press(1, '#steer-right')
  await press(2, '[data-bit="16"]')
  await mask(25)
  await p.waitForFunction(() => window.raceStats.player.action === 'punch')
  await release(2)
  await screen('turn')
  await p.waitForFunction(() => ['fall', 'run'].includes(window.raceStats.player.mode))
  await release(1)
  await mask(0)
  await p.waitForSelector('#recover')
  await screen('recovery')
  await press(1, '#recover')
  await p.waitForFunction(() => window.raceStats.player.mode === 'lift')
  await p.waitForFunction(() => window.raceStats.player.mode === 'ride')
  await release(1)
  await mask(0)
  console.log('Slide steering, brake priority, simultaneous actions and remount passed')
  await tap('#gas')
  await mask(1)
  await tap('#pause')
  await mask(0)
  await screen('settings')
  await p.selectOption('#gas-control', 'hold')
  await p.selectOption('#action-control', 'split')
  await tap('#resume')
  await press(1, '#gas')
  await press(2, '#steer-left')
  await mask(5)
  touches.clear()
  await dispatch('touchCancel')
  await mask(0)
  await press(1, '#gas')
  await mask(1)
  await release(1)
  await mask(0)
  await screen('split')
  for (const [w, h] of [
    [667, 375],
    [568, 320],
    [390, 844],
    [320, 568],
    [430, 932],
  ]) {
    await resize(w, h)
    for (const selector of [
      '#gas',
      '#brake',
      '#steer-left',
      '#steer-right',
      '#rear-view',
      '#touch-item',
      '[data-bit="528"]',
      '[data-bit="1056"]',
      '#pause',
    ])
      await point(1, selector)
    if (w > h) {
      const hand = await p.locator('#steer').boundingBox()
      assert(hand.x + hand.width < w * 0.36)
    }
    await screen('size-' + w)
  }
  await tap('#pause')
  await p.selectOption('#action-control', 'pair')
  await p.selectOption('#gas-control', 'toggle')
  await tap('#resume')
  await tap('#gas')
  await mask(1)
  await screen('portrait')
  await resize(844, 390)
  await mask(0)
  await tap('#pause')
  await tap('#exit')
  for (const [width, height] of [
    [568, 320],
    [390, 844],
    [320, 568],
  ]) {
    await resize(width, height)
    await screen('home-' + width)
    for (const selector of ['#choose-route', '#account', '#solo', '#shop']) {
      const b = await p.locator(selector).boundingBox()
      assert(b && b.x >= 0 && b.x + b.width <= width + 1, selector + ' clipped ' + width)
    }
  }
  assert.deepEqual(errors, [])
  console.log('Options, cancellation, orientation change and 6 screen sizes passed')
} finally {
  await browser.close()
  await server?.close()
}
