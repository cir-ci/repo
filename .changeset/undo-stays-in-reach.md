---
'@circi/ui': patch
'@circi/server': patch
'@circi/web': patch
---

Several quick changes in a row each keep their Undo: the oldest messages are no longer hidden after three. Without a connection a change says at once that it couldn't be saved, and closing the tab while changes are still being saved asks first. Signing out forgets changes still under way, so they never show up for the next person. Decisions in one project are sent in the order you made them, from any page. A settings form keeps showing what you saved even if the page can't be refreshed afterward.
