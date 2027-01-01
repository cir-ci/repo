---
'@circi/services': patch
'@circi/server': patch
---

When processing a build fails partway, the worker stops the rest of that pass before it tries again. Before, the old pass kept working beside the new one, up to five at once, each using memory and reading from storage.
