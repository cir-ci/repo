import { expect, it } from 'vitest'
import { render } from 'vitest-browser-react'
import { page } from 'vitest/browser'

import { toast } from '#lib/toast.ts'
import { ToastHost } from '#lib/ToastHost.tsx'

it('keeps Undo in reach for every one of several quick changes', async () => {
  await render(<ToastHost />)
  for (const name of ['a', 'b', 'c', 'd', 'e']) {
    toast(`Approved ${name}`, { undo: () => Promise.resolve() })
  }
  await expect.element(page.getByText('Approved a')).toBeVisible()
  expect(page.getByRole('button', { name: 'Undo' }).elements()).toHaveLength(5)
  expect(document.querySelectorAll('[data-limited]')).toHaveLength(0)
})
