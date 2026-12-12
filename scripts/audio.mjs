import assert from 'node:assert/strict'
import { writeFile } from 'node:fs/promises'
import { isAbsolute } from 'node:path'
import { chromium } from 'playwright-core'

// Optional PCM WAV exports. AUDIO_OUT is the isolated 4.8 s audition.
// ENGINE_OUT is an actual one-rider race with music disabled in the pause menu.
const { AUDIO_OUT, ENGINE_OUT } = process.env
for (const path of [AUDIO_OUT, ENGINE_OUT]) {
  if (path) assert(isAbsolute(path) && /\.wav$/i.test(path), '请提供绝对路径的 .wav 文件')
}
if (AUDIO_OUT) assert.notEqual(AUDIO_OUT, ENGINE_OUT, '两个音频导出路径不能相同')
async function exportWav(path, { samples, rate }, seconds) {
  if (!path) return
  const frames = Math.round(seconds * rate)
  const size = frames * 4
  const wav = Buffer.alloc(44 + size)
  wav.write('RIFF')
  wav.writeUInt32LE(36 + size, 4)
  wav.write('WAVEfmt ', 8)
  wav.writeUInt32LE(16, 16)
  wav.writeUInt16LE(1, 20) // signed little-endian PCM
  wav.writeUInt16LE(2, 22)
  wav.writeUInt32LE(rate, 24)
  wav.writeUInt32LE(rate * 4, 28)
  wav.writeUInt16LE(4, 32)
  wav.writeUInt16LE(16, 34)
  wav.write('data', 36)
  wav.writeUInt32LE(size, 40)
  for (let i = 0; i < frames * 2; i++) {
    wav.writeInt16LE(Math.round(Math.min(1, Math.max(-1, samples[i])) * 32767), 44 + i * 2)
  }
  await writeFile(path, wav)
  console.log('WAV', { path, rate, seconds })
}

function check(name, { samples, rate }, start, end, audible = true) {
  const values = samples.subarray(Math.round(start * rate) * 2, Math.round(end * rate) * 2)
  assert(values.length, '缺少游戏输出 ' + name)
  let peak = 0,
    power = 0
  for (const value of values) {
    peak = Math.max(peak, Math.abs(value))
    power += value * value
  }
  const rms = Math.sqrt(power / values.length)
  console.log(name, { rms: +rms.toFixed(5), peak: +peak.toFixed(5) })
  assert(peak < 1, '输出削波或样本无效 ' + name)
  assert(audible ? rms > 0.004 : peak < 0.0005, '异常音量 ' + name + ' ' + rms)
}

// Inspect only the game's Web Audio stream, before the browser output device.
const browser = await chromium.launch({
  channel: 'chrome',
  chromiumSandbox: true,
  headless: true,
  args: ['--enable-gpu', '--mute-audio'],
})
const base = process.env.BASE_URL || 'http://127.0.0.1:3140'
const errors = []
try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 } })
  page.on('pageerror', (e) => {
    errors.push(e.message)
    console.error(e.message)
  })
  await page.addInitScript(() => {
    const connect = AudioNode.prototype.connect
    const taps = new Map()
    // Timestamp the actual samples on the render thread. DOM timers can be
    // delayed by shader compilation or loading and cannot separate a 180 ms swing and hit.
    const worklet = [
      'class Capture extends AudioWorkletProcessor {',
      '  data = new Float32Array(4096); cursor = 0; frame = 0;',
      '  process(inputs, outputs) {',
      '    const [left, right = left] = inputs[0];',
      '    for (let i = 0; i < outputs[0][0].length; i++) {',
      '      if (!this.cursor) this.frame = currentFrame + i;',
      '      this.data[this.cursor++] = left?.[i] ?? 0;',
      '      this.data[this.cursor++] = right?.[i] ?? 0;',
      '      if (this.cursor === this.data.length) {',
      '        this.port.postMessage({ frame: this.frame, samples: this.data }, [this.data.buffer]);',
      '        this.cursor = 0; this.data = new Float32Array(4096);',
      '      }',
      '    }',
      '    return true;',
      '  }',
      '}',
      'registerProcessor("capture-rro", Capture);',
    ].join('\n')
    AudioNode.prototype.connect = function (...args) {
      const ctx = this.context
      if (args[0] !== ctx.destination) return connect.apply(this, args)
      if (!taps.has(ctx)) {
        const bus = ctx.createGain()
        connect.call(bus, ctx.destination)
        const mix = { ctx, bus, chunks: [] }
        taps.set(ctx, mix)
        const url = URL.createObjectURL(new Blob([worklet], { type: 'text/javascript' }))
        ctx.audioWorklet
          .addModule(url)
          .then(() => {
            const node = new AudioWorkletNode(ctx, 'capture-rro', {
              channelCount: 2,
              channelCountMode: 'explicit',
            })
            node.port.onmessage = ({ data }) => mix.chunks.push(data)
            node.onprocessorerror = (e) => {
              mix.error = '采集处理失败 ' + e.message
            }
            mix.node = node
            connect.call(bus, node)
            // The worklet's output is silent. The original mix goes straight to the device.
            connect.call(node, ctx.destination)
          })
          .catch((e) => {
            mix.error = String(e)
          })
          .finally(() => URL.revokeObjectURL(url))
      }
      return connect.call(this, taps.get(ctx).bus)
    }
    window.rroAudioTap = () => [...taps.values()][0]
    // The capture listener runs immediately ahead of the button's audio scheduler.
    document.addEventListener(
      'click',
      (event) => {
        if (event.target.closest('#audition, #audition-home, #resume')) {
          const mix = window.rroAudioTap()
          if (mix) mix.begin = Math.round(mix.ctx.currentTime * mix.ctx.sampleRate)
        }
      },
      true,
    )
  })

  async function capture(seconds) {
    // With no duration, check only the latest eight blocks of a settled game state.
    if (seconds) {
      await page.waitForFunction(
        (duration) => {
          const mix = window.rroAudioTap()
          return mix?.error || mix?.chunks.at(-1)?.frame >= mix?.begin + duration * mix?.ctx.sampleRate
        },
        seconds,
        { timeout: 12000 },
      )
    }
    const data = await page.evaluate((duration) => {
      const mix = window.rroAudioTap()
      if (!mix?.chunks.length)
        throw Error(
          mix?.error ||
            '未收到音频帧 ' +
              JSON.stringify({
                context: mix?.ctx.state,
                time: mix?.ctx.currentTime,
                worklet: !!mix?.node,
                button: document.querySelector('#sound')?.outerHTML,
              }),
        )
      const all = mix.chunks.splice(0)
      const chunks = duration ? all : all.slice(-8)
      const rate = mix.ctx.sampleRate
      const begin = duration ? mix.begin : chunks[0].frame
      const length = duration ? Math.round(duration * rate) : chunks.length * 2048
      const frames = new Float32Array(length * 2)
      let cursor = 0
      for (const { frame, samples } of chunks) {
        const start = Math.max(0, begin - frame)
        const end = Math.min(samples.length / 2, begin + length - frame)
        if (start >= end) continue
        if (frame + start !== begin + cursor) throw Error('采集帧不连续')
        frames.set(samples.subarray(2 * start, 2 * end), 2 * cursor)
        cursor += end - start
      }
      if (cursor !== length) throw Error('音频采集长度不足')
      const bytes = new Uint8Array(frames.buffer),
        blocks = []
      for (let i = 0; i < bytes.length; i += 16384) {
        blocks.push(btoa(String.fromCharCode(...bytes.subarray(i, i + 16384))))
      }
      return { blocks, rate }
    }, seconds)
    const bytes = Buffer.concat(data.blocks.map((b) => Buffer.from(b, 'base64')))
    return { samples: new Float32Array(bytes.buffer, bytes.byteOffset, bytes.length / 4), rate: data.rate }
  }

  async function measure(name, duration, audible = true) {
    await page.waitForTimeout(duration)
    const data = await capture()
    check(name, data, 0, data.samples.length / (2 * data.rate), audible)
  }
  async function audition(selector, label) {
    await page.click(selector)
    const data = await capture(5.5)
    for (const [name, from, to] of [
      ['怠速', 0.09, 0.22],
      ['拉转', 0.35, 0.77],
      ['收油', 1.01, 1.32],
      ['挥拳', 1.8, 1.97],
      ['拳击命中', 1.98, 2.22],
      ['出脚', 2.65, 2.84],
      ['踢击命中', 2.85, 3.14],
      ['倒地', 3.3, 3.56],
      ['滑行', 3.68, 4.14],
      ['音乐恢复', 5.08, 5.48],
    ])
      check(label + '试听 · ' + name, data, from, to)
    check(label + '试听 · 引擎与挥拳之间无背景音乐', data, 1.65, 1.76, false)
    return data
  }

  await page.goto(base + '/?stats')
  await page.waitForSelector('#boot', { state: 'hidden' })
  await page.click('#sound')
  await measure('title', 1250)
  const demo = await audition('#audition-home', '首页')
  await exportWav(AUDIO_OUT, demo, 4.8)
  await page.selectOption('#count', '24')
  await page.click('#solo')
  await page.waitForFunction(() => window.raceStats?.state === 'play')
  await measure('start', 950)
  await page.keyboard.down('w')
  await measure('rolling', 3000)
  await page.keyboard.press('k')
  await measure('gearshift', 1700)
  await page.keyboard.press('m')
  await measure('muted', 900, false)
  await page.keyboard.press('m')
  await measure('restored', 950)
  await page.keyboard.up('w')
  await page.keyboard.press('Escape')
  await measure('pause music', 1050)
  await audition('#audition', '暂停菜单')
  assert.equal(await page.evaluate(() => window.raceStats.state), 'pause')
  await page.click('#music')
  await measure('paused with music disabled', 950, false)
  await page.click('#resume')
  await page.keyboard.down('w')
  await measure('engine only', 1200)
  await page.keyboard.up('w')
  await page.keyboard.press('Escape')
  await page.click('#music')
  await page.click('#mix')
  await page.click('#resume')
  await measure('music only', 900)
  assert(await page.isVisible('#sound-unlock'))
  await page.click('#sound-unlock')
  assert.equal(await page.evaluate(() => localStorage.getItem('rro.fx')), '1')
  assert(await page.isHidden('#sound-unlock'))
  await page.keyboard.press('Escape')
  await page.click('#exit')
  await page.reload()
  await page.waitForSelector('#boot', { state: 'hidden' })
  await page.click('#solo')
  await page.waitForFunction(() => window.raceStats?.state === 'play')
  await measure('direct start', 950)

  // Isolate the actual player engine from nearby opponents, soundtrack and
  // collisions. A fresh 1-player run passes two shift points before traffic.
  await page.keyboard.press('Escape')
  await page.click('#exit')
  await page.selectOption('#count', '1')
  await page.click('#solo')
  await page.waitForFunction(() => window.raceStats?.state === 'play' && window.raceStats.players === 1)
  await page.keyboard.press('Escape')
  await page.click('#music')
  assert.equal(await page.evaluate(() => localStorage.getItem('rro.music')), '0')
  await measure('实战 · 关闭音乐且暂停', 800, false)
  await page.click('#resume')
  await page.waitForTimeout(600)
  await page.keyboard.down('w')
  await page.waitForFunction(() => window.raceStats?.player.v > 27, undefined, { timeout: 8000 })
  const speed = await page.evaluate(() => Math.round(window.raceStats.player.v * 3.6))
  console.log('独自练习加速通过两个换挡点，时速', speed, 'km/h')
  await page.keyboard.up('w')
  await page.waitForTimeout(280)
  await page.keyboard.press('Escape')
  const ride = await capture(5.25)
  check('实战 · 独自练习怠速', ride, 0.2, 0.52)
  check('实战 · 加速', ride, 0.93, 2.38)
  check('实战 · 换挡后', ride, 2.94, 3.7)
  await exportWav(ENGINE_OUT, ride, 5.25)
  assert.deepEqual(errors, [])
} finally {
  await browser.close()
}
