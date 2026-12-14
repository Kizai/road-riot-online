// Only presentation is paced here. The worker and WebSocket have their own clocks.
export const MAX_FPS = 240
const minimum = 1000 / MAX_FPS
const jitter = 0.25

export class FramePacer {
  private deadline = 0
  private previous = -1
  private sample = new Float32Array(120)
  private count = 0
  private elapsed = 0
  // Seconds available per draw for dynamic resolution, including vsync jitter.
  budget = 0.023

  reset() {
    this.deadline = this.count = this.elapsed = 0
    this.previous = -1
    this.budget = 0.023
  }

  present(now: number) {
    const interval = now - this.previous
    if (this.previous >= 0 && interval > 0 && interval < 100) {
      this.sample[this.count++] = interval
      this.elapsed += interval
      if (this.elapsed >= 500 || this.count === this.sample.length) {
        // Use the quicker callbacks so dropped frames don't define the target.
        const period = this.sample.subarray(0, this.count).sort()[Math.floor(this.count * 0.1)]
        const refresh = Math.max(minimum, period)
        // Above 240 Hz, presenting every other refresh is sometimes unavoidable.
        const quantized = period < minimum - jitter ? Math.ceil(minimum / period) * period : refresh
        this.budget = Math.min(0.023, Math.max(refresh * 1.38, quantized + jitter) / 1000)
        this.count = this.elapsed = 0
      }
    }
    const restart = this.previous < 0 || interval >= 100
    this.previous = now
    // Carry fractional time forward. A rounded 4.1 ms timestamp at 240 Hz
    // must not skip a whole refresh. Some compositors deliver a fast callback
    // right after a late one. Keep at most one interval of credit for it.
    if (now + jitter < this.deadline) return false
    this.deadline = restart ? now : Math.max(this.deadline, now - minimum + jitter)
    this.deadline += minimum
    return true
  }
}
