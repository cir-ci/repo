---
'@circi/db': patch
'@circi/services': patch
'@circi/storage': patch
'@circi/server': patch
---

An image that is missing from storage or damaged no longer fails every build that needs it. Its own screenshot fails, with the reason, and the next build that has the image uploads it again. When only the baseline's image is lost, the screenshot shows as changed without a diff image, says why, and needs a decision; such a build is never approved automatically. Local-disk storage now also flushes each file to the disk before counting it as stored, so a power cut can't leave an empty one behind.
