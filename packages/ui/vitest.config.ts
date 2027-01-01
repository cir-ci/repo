import { circiPlugin } from '@circi/vitest-config/circi-plugin.ts'
import ui from '@circi/vitest-config/vitest.ui.config.ts'

import { circiTokensCss } from './tokens-css.ts'

export default ui(import.meta.dirname, {
  // Fills the token variables into global.css, as the real build does.
  plugins: [circiTokensCss()],
  // Only the visual run (`pnpm test:visual`, which builds @circi/vitest first) loads the plugin.
  visual: (root) => circiPlugin((id) => import(id), { name: 'ui-chromium', wait: true, root }),
})
