---
'@circi/db': patch
'@circi/server': patch
---

A build with no approved ancestor is compared with the last approved build of the default branch again, even when 50 or more undecided or rejected builds came after it. Before, it got no baseline and every screenshot showed as added.
