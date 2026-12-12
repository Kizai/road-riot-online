import { RaceAudio } from './audio'
import { Soundtrack } from './music'
import { Impacts } from './impacts'
import { Cue, type Frame } from './state'
import { el, text } from './account'

export class GameSound {
  private effects = new RaceAudio()
  private impacts?: Impacts
  private testing = false
  private timers: number[] = []
  private score?: Soundtrack
  private ctx?: AudioContext
  private muted = false
  private effectsOn = localStorage.getItem('rro.fx') !== '0'
  private musicOn = localStorage.getItem('rro.music') !== '0'
  private requested = false
  private screen = 'home'
  private display = ''

  constructor() {
    if (!this.effectsOn && !this.musicOn) this.muted = true
    const gesture = (event: Event) => {
      if (
        (event.target as Element)?.closest?.('#sound, #sound-unlock, #mix, #music, #audition-home, #audition')
      )
        return
      if (!this.muted && !this.effects.running) this.unlock()
    }
    document.addEventListener('pointerdown', gesture, true)
    document.addEventListener('click', gesture, true)
    document.addEventListener(
      'keydown',
      (event) => {
        if (
          (event.target as Element)?.closest('input,textarea,select,[contenteditable]') ||
          event.metaKey ||
          event.altKey ||
          event.ctrlKey ||
          event.repeat
        )
          return
        if (event.code === 'KeyM') {
          event.preventDefault()
          this.toggle()
        } else gesture(event)
      },
      true,
    )
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) {
        this.stop()
        this.score?.set('off')
      } else if (this.requested && !this.muted) this.unlock()
    })
    el('sound').onclick = () => this.toggle()
    el('sound-unlock').onclick = () => {
      this.muted = false
      this.effectsOn = true
      this.sync()
    }
    el('audition-home').onclick = () => this.audition()
    this.update('home')
  }
  unlock() {
    if (this.muted) return
    this.requested = true
    this.effects.unlock()
    const ctx = this.effects.context
    if (ctx && this.effects.output && this.ctx !== ctx) {
      this.ctx = ctx
      this.score = new Soundtrack(ctx, this.effects.output)
      this.impacts = new Impacts(ctx, this.effects.output, () => this.effects.duck())
      ctx.addEventListener('statechange', () => this.update(this.screen))
    }
    this.update(this.screen)
  }
  private toggle() {
    // A blocked or as-yet-uninitialised context must be started, never muted.
    this.muted = !this.muted && this.effects.running
    if (!this.muted && !this.effectsOn && !this.musicOn) this.effectsOn = this.musicOn = true
    this.sync()
  }
  private sync() {
    localStorage.setItem('rro.fx', this.effectsOn ? '1' : '0')
    localStorage.setItem('rro.music', this.musicOn ? '1' : '0')
    if (this.muted || !this.effectsOn) this.stop()
    this.effects.mute(this.muted || !this.effectsOn)
    if (!this.muted) this.unlock()
    this.update(this.screen)
  }
  private audition() {
    this.stop()
    this.testing = true
    this.effectsOn = true
    this.muted = false
    this.sync()
    if (!this.impacts || this.effects.lastError) {
      this.testing = false
      this.update(this.screen)
      return
    }
    this.effects.preview()
    const label = (msg: string) => {
      for (const id of ['audition', 'audition-home']) {
        if (document.getElementById(id)) text(id, msg)
      }
    }
    label('引擎拉转…')
    for (const [delay, cue, msg] of [
      [1.8, Cue.Punch, '挥拳…'],
      [1.98, Cue.PunchHit, '拳击命中'],
      [2.65, Cue.Kick, '出脚…'],
      [2.85, Cue.KickHit, '脚踹命中'],
      [3.3, Cue.Down, '倒地滑行'],
    ] as const) {
      this.impacts.sound(cue, 0.86, 0, delay)
      this.timers.push(window.setTimeout(() => label(msg), delay * 1000))
    }
    this.timers.push(
      window.setTimeout(() => {
        this.stop()
        this.update(this.screen)
      }, 4800),
    )
  }
  bindMenu() {
    const test = document.getElementById('audition')
    if (test) test.onclick = () => this.audition()
    el('mix').onclick = () => {
      this.effectsOn = this.muted || !this.effectsOn
      this.muted = !this.effectsOn && !this.musicOn
      this.sync()
    }
    el('music').onclick = () => {
      this.musicOn = this.muted || !this.musicOn
      this.muted = !this.effectsOn && !this.musicOn
      this.sync()
    }
    this.display = ''
    this.update(this.screen)
  }
  update(state: string) {
    if (this.testing && state !== this.screen) this.stop()
    this.screen = state
    const silent = this.muted || document.hidden || !this.effects.running
    this.score?.set(
      !this.musicOn || silent || this.testing
        ? 'off'
        : state === 'play'
          ? 'race'
          : state === 'pause'
            ? 'pause'
            : 'menu',
    )
    const status = silent ? (this.muted ? '静音' : this.requested ? '点按恢复声音' : '开启声音') : '声音已开'
    const key = status + this.effectsOn + this.musicOn + (this.effects.lastError || '')
    if (this.display === key) return
    this.display = key
    el('sound').classList.toggle('muted', silent)
    el('sound').setAttribute('aria-pressed', String(!silent))
    el('sound').setAttribute('aria-label', silent ? '开启声音' : '静音')
    el('sound').title = (silent ? this.effects.lastError || '开启声音' : '静音') + ' (M)'
    text('sound-state', status)
    el('sound-unlock').hidden = !silent && this.effectsOn
    text('sound-unlock', this.effects.lastError || (this.muted ? '静音 · 点按开启' : '开启引擎和打斗声'))
    if (document.getElementById('mix')) {
      text('mix', '音效　' + (this.effectsOn && !this.muted ? '开' : '关'))
      text('music', '音乐　' + (this.musicOn && !this.muted ? '开' : '关'))
    }
  }
  play(frame: Frame, seat: number, mask: number) {
    const on = !this.muted && this.effectsOn && !document.hidden && this.effects.running
    if (on) this.effects.play(frame, seat, mask)
    this.impacts?.play(frame, seat, on)
  }
  stop() {
    if (this.testing) {
      this.testing = false
      this.timers.forEach((id) => window.clearTimeout(id))
      this.timers = []
      text('audition-home', '试听引擎和打斗')
      if (document.getElementById('audition')) text('audition', '试听引擎和打斗')
    }
    this.impacts?.stop()
    this.effects.stop()
  }
}
