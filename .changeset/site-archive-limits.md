---
'@circi/sites': patch
'@circi/server': patch
---

The size limits of an uploaded site now count the whole archive as it is inflated, and an archive is inflated no faster than it is read. A compressed archive that is cut short, one that is compressed twice, and one with a damaged or unknown entry are refused with a clear message. The `tar` package is now 8.2.3.
