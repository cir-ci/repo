---
'@circi/cli': minor
'@circi/cypress': minor
---

**Changed default:** a `CIRCI_SHARD` that isn't a job number from 1 to the total, such as `0/4` from a CI that counts from 0, now stops `cypress run` before its tests with a message. It used to be ignored, so that machine uploaded its quarter of the suite as a whole build while the others waited for a shard that never came.
