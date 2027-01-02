import { expect } from 'vitest'

/**
 * A lazy picture the browser doesn't fetch yet, because nobody can see it. One that is cut to a
 * part starts above the box it shows in, so the box counts, too.
 */
const isBelowTheFold = (img: HTMLImageElement) =>
  img.loading === 'lazy' &&
  [img, img.parentElement].some((e) => e && e.getBoundingClientRect().top > window.innerHeight)

/** Everything a page draws after its data: fonts, pictures and the icons loaded on demand. */
export async function drawn() {
  await document.fonts.ready
  await expect
    .poll(
      () =>
        [...document.images].every((img) => img.complete || isBelowTheFold(img)) &&
        [...document.querySelectorAll('[data-avatar-icon]')].every((box) =>
          box.querySelector('svg'),
        ),
      { timeout: 10_000 },
    )
    .toBe(true)
}
