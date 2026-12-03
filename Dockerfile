FROM node:22-alpine3.24 AS node-base

FROM node-base AS deps
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci

FROM node-base AS builder
WORKDIR /app
COPY --from=deps /app/node_modules ./node_modules
COPY scripts/prepare-vehicle-vision.mjs ./scripts/
RUN node scripts/prepare-vehicle-vision.mjs
COPY . .
RUN npm run build

FROM alpine:3.24 AS runner
WORKDIR /app
ENV NODE_ENV=production

# Match the build stage's musl base and copy Node without its package managers.
COPY --from=node-base /usr/local/bin/node /usr/local/bin/node
RUN apk add --no-cache \
      libatomic \
      libstdc++ \
      'libcrypto3>=3.5.9-r1' \
      'libssl3>=3.5.9-r1' \
      'zlib>=1.4-r0' && \
    addgroup --system --gid 1001 nodejs && \
    adduser --system --uid 1001 nextjs

COPY --from=builder /app/public ./public
COPY --from=builder --chown=nextjs:nodejs /app/.next/standalone ./
COPY --from=builder --chown=nextjs:nodejs /app/.next/static ./.next/static

USER nextjs
EXPOSE 3000
ENV PORT=3000
ENV HOSTNAME="0.0.0.0"

CMD ["node", "server.js"]
