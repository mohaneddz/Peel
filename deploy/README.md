# Hosting the Peel API

The web app is static on Vercel. The API runs as one long-lived process on a server, because a
Telegram session may only be used from one place at a time.

```bash
git clone https://github.com/mohaneddz/peel.git /opt/peel
bash /opt/peel/deploy/install.sh
```

- The API listens on `127.0.0.1:8100`; publish it over HTTPS with a tunnel or reverse proxy.
- `peel-update.timer` pulls `main` every two minutes and rebuilds when it has moved.
- Secrets live in `/etc/peel.env`. Changing `PEEL_SESSION_SECRET` signs everyone out.
- Logs: `docker compose -f /opt/peel/deploy/compose.yml logs -f`
