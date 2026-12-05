# Deploying the dabloons server with Podman

The API runs as a rootless Podman quadlet and is reachable only on the tailnet.

```
iPhone ──Tailscale──► https://<host>.<tailnet>.ts.net:8444   (tailscale serve)
                         └─► 127.0.0.1:8020 ─► dabloons container :8000
                                                  ├─ /ledger  = ~/git/money (read-write: the agent edits it)
                                                  ├─ /publish = ~/.local/share/money-dashboard/ledger
                                                  └─ /data    = ~/.local/share/dabloons/data (agent.sqlite, chat.json, devices.json, connectors/)
```

The journal files in `~/git/money` are the only source of truth, and this
service is the only thing that writes them (see `../README.md`). It builds
`finance.sqlite` from them in memory whenever a file changes and writes each
build to `/publish` for Grafana; the ledger agent edits the checkout with a full
shell inside the container. The service never touches git: `ops/ledger-sync`
(a systemd timer on the host) commits journal changes and pushes them every
minute. The endpoints are listed in `../README.md`.

## First-time setup

```bash
# 1. Image
podman build -t localhost/dabloons:latest ~/git/money/dabloons/server

# 2. APNs key (Apple Developer → Keys). The key never goes in git.
podman secret create dabloons-apns-key ~/.config/dabloons/AuthKey_<KEYID>.p8

# 3. Keys for the agent (never in git)
install -m 600 /dev/null ~/.config/dabloons/agent.env
#    then add OPENROUTER_API_KEY=... and FASTMAIL_API_TOKEN=... (Fastmail →
#    Settings → Privacy & Security → API tokens: Email, read-only), and for
#    IBKR: IBKR_FLEX_TOKEN=... and IBKR_FLEX_QUERY_ID=... (Client Portal →
#    Reporting → Flex Queries). A connector is off without its keys. The quadlet
#    also mounts ~/git/fastmail-cli/bin/fastmail for the agent (build it there first).

# 4. Data directories
mkdir -p ~/.local/share/dabloons/data ~/.local/share/money-dashboard/ledger

# 5. Quadlet
cp ~/git/money/dabloons/deploy/dabloons.container ~/.config/containers/systemd/
systemctl --user daemon-reload
systemctl --user start dabloons

# 6. Tailnet HTTPS
tailscale serve --bg --https=8444 http://127.0.0.1:8020

# 7. The dabloons CLI, then pair the phone (scan the QR code in the app)
install -m 755 ~/git/money/dabloons/deploy/dabloons ~/.local/bin/dabloons
dabloons pair
```

## Updating

```bash
podman build -t localhost/dabloons:latest ~/git/money/dabloons/server
# only if deploy/dabloons.container changed:
cp ~/git/money/dabloons/deploy/dabloons.container ~/.config/containers/systemd/ && systemctl --user daemon-reload
systemctl --user restart dabloons
```

## Operations

```bash
systemctl --user status dabloons
journalctl --user -u dabloons -f
curl -s https://<host>.<tailnet>.ts.net:8444/v1/health
```

`dabloons devices` lists paired phones; `dabloons revoke <id|name>` unpairs one.

`~/.local/share/dabloons/data` holds the agent's conversations
(`agent.sqlite`), the chat's conversation ID (`chat.json`), paired devices
(`devices.json`: hashes of their tokens, APNs tokens), and `connectors/<name>/`:
each connector's cursor and queue (`state.json`) and, for Fastmail, the agent's
notes between runs (`notes.md`: receipts waiting for a bank alert, which card is
which account, context). `journalctl --user -u dabloons | grep 'fastmail:\|ibkr:'`
shows each fetch and agent run with its reply. Financial data lives only
in the hledger journals in `~/git/money`; every agent change is in its git
history (`git log --author="dabloons agent"` for the automatic commits' files).
