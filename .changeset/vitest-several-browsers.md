---
'@circi/vitest': minor
---

Several browsers in one Vitest run (`instances: [{ browser: 'chromium' }, { browser: 'firefox' }]`) no longer overwrite each other's screenshots, which left a random mix of them in the build. The first browser keeps the names it had; the others' screenshots end with the browser (`primary@firefox`), or with the instance's name when the browser is the same, and **show up as added once**. Browsers count as sharing when they run at least one test file in common; projects that split the files between them keep their names. Runs with one browser don't change.
