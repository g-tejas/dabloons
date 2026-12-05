# dabloons server: Node 26 (built-in node:sqlite with serialize/deserialize).
FROM docker.io/library/node:26-slim

# Tools for the ledger agent's shell and the repo's pre-commit hook. hledger
# comes from the host (a static binary mounted read-only by the quadlet).
RUN apt-get update \
    && apt-get install -y --no-install-recommends \
        bash ca-certificates curl git jq less procps python3 ripgrep sqlite3 \
    && rm -rf /var/lib/apt/lists/*

ENV NODE_ENV=production \
    DABLOONS_DATA_DIR=/data

WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --ignore-scripts && npm cache clean --force
COPY src ./src

EXPOSE 8000
CMD ["node", "src/main.ts"]
