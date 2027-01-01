---
'@circi/server': patch
'@circi/web': patch
---

Quick work in the Inbox, Triage, Reviews, the builds list and a build's review no longer goes wrong while the server is still answering. The next item is selected as soon as you act on one, so pressing D or Backspace twice handles that item and the next, not the first in the list. Holding the key down acts once. You can approve the next screenshot before the last approval is saved: both are sent, in order. A late answer never moves you to another screenshot, tab or page. Every change shows its toast with Undo, even if you've left the page or made several changes at once, and if one is refused only that one comes back.
