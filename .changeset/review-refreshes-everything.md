---
'@circi/server': patch
'@circi/web': patch
---

After you approve, reject or ask for a review, every list that shows it refreshes at once: Reviews, the Inbox, the sidebar's counts, the build's activity and the workspace's builds. Before, some of them waited for a live update, which never comes when a proxy blocks the live connection.
