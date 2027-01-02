---
'@circi/web': patch
---

When your session has ended, the dashboard goes straight to sign-in. Before, it could send thousands of requests first, and more with several tabs open. A server that briefly answers "too many requests" no longer sends someone who is signed in to the sign-in page.
