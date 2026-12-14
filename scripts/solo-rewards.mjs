import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { setTimeout as sleep } from 'node:timers/promises'

const origin = process.env.BASE_URL || 'http://127.0.0.1:3140'
let cookie = ''
async function post(path, body, code = 200) {
  const r = await fetch(origin + '/api/' + path, {
    method: 'POST',
    headers: { origin, cookie, 'content-type': 'application/json' },
    body: JSON.stringify(body),
  })
  const result = await r.json()
  assert.equal(r.status, code, JSON.stringify(result))
  if (r.headers.has('set-cookie')) cookie = r.headers.get('set-cookie').split(';')[0]
  return result
}
await post('auth/register', {
  nickname: '奖励测试',
  email: randomUUID() + '@example.test',
  password: randomUUID(),
})
assert.equal((await post('garage', { sku: 2, buy: true })).credits, 200)
const { ticket, seed, kit } = await post('solo/start', { route: 3, grid: 1 })
assert.equal(kit, 2)
const began = Date.now()
await post('solo/finish', { ticket, inputs: [1] }, 400)
const sim = (await WebAssembly.instantiate(await readFile('apps/web/src/sim.wasm'))).instance.exports
const dec = new TextDecoder(),
  inputs = []
sim.reset(1, 1, seed)
sim.configure(3, kit)
while (true) {
  const ptr = sim.snapshot_ptr()
  const f = JSON.parse(dec.decode(new Uint8Array(sim.memory.buffer, ptr, sim.snapshot_len())))
  const p = f.riders[0],
    dx = p.x + p.lean * 0.54
  if (p.finish) break
  assert(!f.done && inputs.length < 63000)
  const mask =
    p.mode === 'ride'
      ? 1 | (dx < 3.87 ? 8 : dx > 4.13 ? 4 : 0) | (p.power && f.tick % 23 === 0 ? 64 : 0)
      : p.mode === 'run'
        ? 256 |
          128 |
          (p.s - p.rs > 0.4 ? 1 : p.s - p.rs < -0.4 ? 2 : 0) |
          (p.x - p.rx > 0.4 ? 8 : p.x - p.rx < -0.4 ? 4 : 0)
        : p.mode === 'lift'
          ? 128
          : 1
  sim.advance(mask)
  inputs.push(mask)
}
inputs.push(1, 1, 1)
console.log('Solo replay ticks including trailing worker batch', inputs.length)
await post('solo/finish', { ticket, inputs }, 409)
await sleep(began + (inputs.length * 1000) / 30 + 200 - Date.now())
assert.deepEqual(await post('solo/finish', { ticket, inputs }), { reward: 100, credits: 300 })
await post('solo/finish', { ticket, inputs }, 409)
console.log('Verified solo replay, credit award, early and duplicate rejection')

async function board(query) {
  const res = await fetch(origin + '/api/leaderboard' + query, { headers: { cookie } })
  assert.equal(res.status, 200)
  return (await res.json()).entries.find((e) => e.mine)
}
assert.equal((await board('')).value, 100)
assert.equal((await board('?route=3')).online, false)
assert.equal(await board('?route=31'), undefined)
await post('garage', { sku: 4, buy: true })
assert.equal((await board('')).value, 100)
console.log('Solo time and earned points after shopping verified')
