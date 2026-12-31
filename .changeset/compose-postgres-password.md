---
'@circi/server': patch
'@circi/e2e': patch
---

With Docker Compose, the Postgres password can contain any characters. One with `/`, `#` or `?`, which `openssl rand -base64` often makes, stopped the server from starting with "Invalid URL". Nothing to do when you upgrade, with one exception: if you changed the password inside Postgres and percent-encoded it in `deploy/.env` to make it work, write it there as it is. `.env.example` no longer suggests `change-me`; if that's your password, change it.
