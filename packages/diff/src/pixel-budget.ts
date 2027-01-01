/**
 * Bounds how many pixels are compared at once in this process, whatever number of builds asks:
 * decoded screenshots are what a worker's memory goes to, and one tall page weighs as much as
 * dozens of small ones. First come, first served, so a big pair isn't passed over forever; one
 * that is over the whole budget runs alone.
 */
export class PixelBudget {
  private used = 0
  private readonly waiting: { pixels: number; start: () => void }[] = []
  private readonly limit: number

  constructor(limit: number) {
    this.limit = limit
  }

  async run<T>(pixels: number, work: () => Promise<T>): Promise<T> {
    await new Promise<void>((start) => {
      this.waiting.push({ pixels, start })
      this.startNext()
    })
    try {
      return await work()
    } finally {
      this.used -= pixels
      this.startNext()
    }
  }

  private startNext(): void {
    for (;;) {
      const next = this.waiting[0]
      if (!next || (this.used > 0 && this.used + next.pixels > this.limit)) return
      this.waiting.shift()
      this.used += next.pixels
      next.start()
    }
  }
}
