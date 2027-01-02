import { useState } from 'react'
import { expect, it } from 'vitest'
import { page, userEvent } from 'vitest/browser'

import { useFocusKept } from '#lib/use-focus-kept.ts'
import { renderPage } from '#test/support/render.tsx'

function Panel() {
  const [open, setOpen] = useState(true)
  const [count, setCount] = useState(0)
  useFocusKept(() => document.querySelector<HTMLElement>('[data-next]'))
  return (
    <div>
      <button type="button" data-next="">
        Next
      </button>
      {open ? (
        <button type="button" onClick={() => setOpen(false)}>
          Done
        </button>
      ) : null}
      <p onPointerDown={() => setCount(count + 1)}>Pressed {count}</p>
    </div>
  )
}

it('gives the focus on when what had it leaves the page', async () => {
  await renderPage(<Panel />)
  await page.getByRole('button', { name: 'Done' }).click()
  await expect.element(page.getByRole('button', { name: 'Next' })).toHaveFocus()
})

it('leaves it alone when the person put it away', async () => {
  await renderPage(<Panel />)
  await userEvent.tab()
  await userEvent.tab()
  await expect.element(page.getByRole('button', { name: 'Done' })).toHaveFocus()
  await page.getByText('Pressed 0').click()
  await expect.element(page.getByText('Pressed 1')).toBeVisible()
  await new Promise((resolve) => setTimeout(resolve, 150))
  expect(document.activeElement).toBe(document.body)
})
