import type { Snapshot, Triage } from '@circi/api'

/** One of a flaky screenshot's last commits, with what its image is next to the ones before. */
export interface Frame {
  number: number
  /** It differs from the commit before. */
  changed: boolean
  image: Snapshot.History['default'][number]['image']
  /** "same", "new image", "back to #5". */
  note: string
  /** The first commit that had this image, when it came back to it. */
  backTo: number | undefined
}

/**
 * A flaky item's commits as the filmstrip shows them, oldest first. The images decide; where one is
 * missing it is what the server said about the commit (`changed`).
 */
export function frames(
  history: Triage.Item['history'],
  recent: Snapshot.History['default'],
): Frame[] {
  const images = new Map(recent.map((e) => [e.build.number, e.image]))
  const hash = (i: number) => images.get(history[i]?.number ?? -1)?.sha256
  return history.map((h, i) => {
    const image = images.get(h.number) ?? null
    const [now, before] = [hash(i), hash(i - 1)]
    const changed = now && before ? now !== before : h.changed
    const earlier = changed && now ? history.findIndex((_, j) => j < i && hash(j) === now) : -1
    const backTo = earlier < 0 ? undefined : history[earlier]?.number
    return {
      number: h.number,
      changed,
      image,
      backTo,
      note: !changed ? 'same' : backTo === undefined ? 'new image' : `back to #${backTo}`,
    }
  })
}
