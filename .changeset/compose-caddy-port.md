---
'@circi/server': patch
---

Docker Compose with the Caddy overlay no longer publishes port 3000. The dashboard was also reachable there over plain HTTP, along with the internal endpoint Caddy hides. If a health check, a monitor or another proxy on your server uses port 3000, point it at the dashboard's https address before you upgrade. The overlay now needs Docker Compose 2.24 or later. Compose without Caddy still publishes the port.
