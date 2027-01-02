import { afterEach, expect, it, vi } from 'vitest'
import { render } from 'vitest-browser-react'
import { page } from 'vitest/browser'

import { useOnline } from '#lib/use-online.ts'

function Shown() {
  return <p>{useOnline() ? 'Connected' : 'No connection'}</p>
}

afterEach(() => vi.restoreAllMocks())

it('follows the connection', async () => {
  const online = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(true)
  await render(<Shown />)
  await expect.element(page.getByText('Connected')).toBeVisible()
  online.mockReturnValue(false)
  window.dispatchEvent(new Event('offline'))
  await expect.element(page.getByText('No connection')).toBeVisible()
  online.mockReturnValue(true)
  window.dispatchEvent(new Event('online'))
  await expect.element(page.getByText('Connected')).toBeVisible()
})
