---
'@circi/cli': minor
'@circi/vitest': minor
'@circi/cypress': minor
'@circi/storybook': minor
---

Screenshots named in Hebrew, Japanese, Cyrillic and other scripts no longer overwrite each other: a name keeps its letters instead of losing everything outside a to z.

- **Names that change**: a screenshot whose test title, name or story title has letters of a script other than Latin gets a new name, once, and shows up as added (and its old name as removed): `דף הבית 1` was `-1` and is `דף-הבית-1`. That includes a Greek symbol in an English title: `5 Ω` was `5-` and is `5-Ω`. Latin names stay exactly as they were, accented ones included.
- In `@circi/vitest` and `@circi/cypress`, two different names in one test file that come out as the same file, such as `price: 5` and `price: $5`, now fail the second test and name both. The second used to replace the first without a word. On macOS and Windows so do names that differ only in case (`Button`, `button`), which are one file there. Taking the same name again, as a retried test does, is fine, and a retried Vitest test now gives its unnamed screenshots the names of its first try.
- `@circi/storybook` never gives two stories one name, and refuses a story whose two different viewports share a name.
