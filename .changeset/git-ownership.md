---
'@circi/cli': patch
'@circi/vitest': patch
'@circi/cypress': patch
'@circi/storybook': patch
---

Uploads from a container job find their baseline again. When the checkout belongs to another user than the job's, git refuses to read it ("detected dubious ownership"), and the CLI took that for "Not inside a git repository" and compared with the newest build of the default branch. It now tells git to trust that one folder for its own commands (Git 2.38 or later), and a warning about missing history carries what git said.
