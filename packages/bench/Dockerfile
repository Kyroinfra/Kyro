# Benchmarks run on the same Node major as the production image.
FROM node:24-alpine
WORKDIR /app

RUN apk add --no-cache git \
 && npm install -g pnpm@11.28.4

# Install dependencies keyed to manifests only.
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY packages/api/package.json packages/api/
COPY packages/web/package.json packages/web/
COPY packages/bench/package.json packages/bench/
RUN CI=true pnpm install --frozen-lockfile

# Sources last. compose.override.yml bind-mounts the bench and api src for
# live edits, but the image is complete on its own for a one-off run.
COPY . .

WORKDIR /app/packages/bench
CMD ["pnpm", "bench", "list"]
