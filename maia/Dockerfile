FROM node:22-alpine3.24 AS deps
WORKDIR /app
COPY package*.json ./
RUN npm ci --omit=dev --ignore-scripts

FROM alpine:3.24
RUN apk add --no-cache libstdc++ ca-certificates && adduser -D -u 10001 maia && mkdir /state && chown maia /state
COPY --from=deps /usr/local/bin/node /usr/local/bin/node
WORKDIR /app
COPY --from=deps /app/node_modules ./node_modules
COPY *.mjs ./
USER maia
CMD ["node", "server.mjs"]
