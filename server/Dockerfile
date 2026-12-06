# The dabloons server's runtime: Node 26 and the tools the ledger agent's shell
# uses. The code is not in the image: the quadlet mounts the repo checkout at
# /dabloons (read-only) and runs it from there, so `git pull` + a restart
# updates the server; the user's files (~/.dabloons) are mounted too. hledger
# comes from the host (a static binary mounted read-only by the quadlet).
FROM docker.io/library/node:26-slim

RUN apt-get update \
    && apt-get install -y --no-install-recommends \
        bash ca-certificates curl git jq less poppler-utils procps python3 ripgrep sqlite3 \
    && rm -rf /var/lib/apt/lists/*

ENV NODE_ENV=production
WORKDIR /dabloons/server
EXPOSE 8000
CMD ["node", "src/cli.ts", "serve"]
