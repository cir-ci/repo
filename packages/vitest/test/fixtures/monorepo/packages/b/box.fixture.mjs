import { expect, it } from 'vitest'
import { page } from 'vitest/browser'

it('box', async () => {
  document.body.innerHTML =
    '<div data-testid="box" style="width:40px;height:20px;background:teal"></div>'
  await expect.element(page.getByTestId('box')).toMatchScreenshot('box')
})
