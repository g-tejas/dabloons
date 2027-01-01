# Running Penny as a Podman service

The service, container, environment variables and data paths retain their
original `dabloons` identifiers. Existing installations do not need to move data
or recreate keys. Install the `penny` command below to use the new CLI name.

`./penny serve` is enough to run the server. For a long-running host, the
quadlet here runs it as a rootless Podman container that restarts on failure
and keeps the credentials from the agent.

```
iPhone ──Tailscale──► https://<host>.<tailnet>.ts.net:8444   (tailscale serve)
                         └─► 127.0.0.1:8020 ─► dabloons container :8000
                               ├─ /dabloons         = this checkout (the code, read-only)
                               ├─ /ledger           = your ledger (the agent edits the journals)
                               └─ /var/lib/dabloons = ~/.dabloons: agent.md, connectors/, data/,
                                    └─ credentials/   (root-owned: the agent cannot read it)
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
mkdir -p ~/.config/dabloons ~/.dabloons/credentials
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
install -m 755 ~/git/dabloons/deploy/penny ~/.local/bin/penny
penny pair
```

Then set the AI agent's key and the connectors' credentials in the app
(Settings → Connectors). Fastmail uses JMAP directly; no CLI mount is needed.
The image includes `pdftotext` for PDF attachments. To bind extra files into
the container, add `Volume=` lines to your copy of the quadlet.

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
penny devices; penny revoke <id|name>
curl -s https://<host>.<tailnet>.ts.net:8444/v1/health
```

`~/.dabloons` is yours: `agent.md` (the agent's instructions and memory),
`watchers.json` (opt-in automatic checks), `connectors/` (every connector),
`data/` (watcher checkpoints in `watchers.sqlite`, the agent's conversations in
`agent.sqlite` along with chat history and per-device selections, uploads in
`attachments/`, paired devices in `devices.json`,
each connector's cursor and queue in `connectors/<name>/state.json`) and
`credentials/`. Updating Penny never touches it. To keep `agent.md` or
`connectors/` somewhere else (your ledger's repo, to version them), mount that
path and set `DABLOONS_AGENT_MD` / `DABLOONS_CONNECTORS_DIR`. `journalctl --user -u dabloons | grep '<connector>:'` shows each
fetch and agent run with its reply.
