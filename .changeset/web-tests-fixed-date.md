---
'@circi/web': patch
---

The Baselines page's phone test no longer depends on today's date. It expected an age in weeks or less for a fixed date, so it started failing 30 days after that date.
