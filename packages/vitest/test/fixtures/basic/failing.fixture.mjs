import { expect, it } from 'vitest'
import { page } from 'vitest/browser'

it('takes its screenshot, then fails', async () => {
  document.body.innerHTML = '<div data-testid="box" style="width:40px;height:20px"></div>'
  await expect(page.getByTestId('box')).toMatchScreenshot('before-failure')
  expect(1).toBe(2)
})
