---
'@circi/diff': patch
'@circi/server': patch
---

The worker compares at most 60 million pixels at once, over all builds, so a few very tall pages no longer use up its memory: they wait for each other. When the larger width times the larger height of two screenshots is over 100 million pixels, they are reported as changed, without a diff image.
