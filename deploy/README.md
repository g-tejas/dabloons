# Running dabloons as a Podman service

`./dabloons serve` is enough to run the server. For a long-running host, the
quadlet here runs it as a rootless Podman container that restarts on failure
and keeps the credentials from the agent.

```
iPhone ──Tailscale──► https://<host>.<tailnet>.ts.net:8444   (tailscale serve)
                         └─► 127.0.0.1:8020 ─► dabloons container :8000
                               ├─ /dabloons    = this checkout (the code; the agent adds connectors here)
                               ├─ /ledger      = your ledger (the agent edits the journals)
                               ├─ /data        = agent.sqlite, chat.json, devices.json, connectors/
                               └─ /credentials = credentials.json (root-owned: the agent cannot read it)
```

The image holds only Node and the agent's tools; the code runs from the
checkout, so `git pull` and a restart update it. The server starts as the
container's root, opens the credentials and the APNs key, then drops to your
user (the one that owns the ledger and data), which the agent runs as too.

## Setup

```bash
# 1. The image and the server's packages
podman build -t localhost/dabloons:latest ~/git/dabloons/server
(cd ~/git/dabloons/server && npm ci --omit=dev --ignore-scripts)

# 2. This host's settings (not secrets)
mkdir -p ~/.config/dabloons ~/.local/share/dabloons/data ~/.local/share/dabloons/credentials
cat > ~/.config/dabloons/server.env <<'ENV'
DABLOONS_PUBLIC_URL=https://<host>.<tailnet>.ts.net:8444
DABLOONS_NAME=<host>
# Push (optional): Apple Developer → Keys → an APNs key
DABLOONS_APNS_KEY_ID=<KEYID>
DABLOONS_APNS_TEAM_ID=<TEAMID>
DABLOONS_APNS_TOPIC=<the app's bundle ID>
ENV

# 3. Push (optional): the .p8 key, only in podman's secret store
podman secret create dabloons-apns-key ~/Downloads/AuthKey_<KEYID>.p8

# 4. The quadlet: copy it, then edit the lines marked EDIT (checkout, ledger, hledger)
cp ~/git/dabloons/deploy/dabloons.container ~/.config/containers/systemd/
systemctl --user daemon-reload
systemctl --user start dabloons

# 5. HTTPS on the tailnet
tailscale serve --bg --https=8444 http://127.0.0.1:8020

# 6. Pair the phone: the QR code is in the log on first start, or make another
journalctl --user -u dabloons -o cat | tail -40
install -m 755 ~/git/dabloons/deploy/dabloons ~/.local/bin/dabloons
dabloons pair
```

Then set the AI agent's key and the connectors' credentials in the app
(Settings → Connectors). To bind extra files into the container (a `fastmail`
CLI for the agent, a directory for `DABLOONS_PUBLISH_SQLITE`), add `Volume=`
lines to your copy of the quadlet.

## Updating

```bash
cd ~/git/dabloons && git pull
(cd server && npm ci --omit=dev --ignore-scripts)   # when package-lock.json changed
systemctl --user restart dabloons
```

Rebuild the image only when `server/Dockerfile` changes.

## Operations

```bash
systemctl --user status dabloons
journalctl --user -u dabloons -f
dabloons devices; dabloons revoke <id|name>
curl -s https://<host>.<tailnet>.ts.net:8444/v1/health
```

`~/.local/share/dabloons/data` holds the agent's conversations
(`agent.sqlite`), the chat's conversation ID (`chat.json`), paired devices
(`devices.json`: hashes of their tokens, APNs tokens), and
`connectors/<name>/state.json`: each connector's cursor and queue. The agent's
memory between runs is its instructions file, `agent.md` in the ledger
(`--agent-md`). `journalctl --user -u dabloons | grep '<connector>:'` shows each
fetch and agent run with its reply.
