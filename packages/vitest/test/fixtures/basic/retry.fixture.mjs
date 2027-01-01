import { expect, it } from 'vitest'
import { page } from 'vitest/browser'

let attempt = 0

it('flaky', { retry: 1 }, async () => {
  attempt += 1
  document.body.innerHTML = '<div data-testid="box" style="width:40px;height:20px"></div>'
  await expect(page.getByTestId('box')).toMatchScreenshot()
  await expect(page.getByTestId('box')).toMatchScreenshot()
  expect(attempt).toBe(2)
})
