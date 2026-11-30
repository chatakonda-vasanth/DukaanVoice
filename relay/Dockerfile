# syntax=docker/dockerfile:1

FROM node:22-alpine

WORKDIR /app
ENV NODE_ENV=production

COPY package.json package-lock.json ./
RUN npm ci --omit=dev

COPY src ./src

ENV PORT=8080
ENV HOST=0.0.0.0

EXPOSE 8080

HEALTHCHECK --interval=30s --timeout=3s --start-period=5s --retries=3 \
  CMD wget -q -O /dev/null http://127.0.0.1:8080/health || exit 1

# The image ships the built-in unprivileged user, and the relay only reads
# its own source, so it never needs to run as root.
USER node

# The key comes from the environment at run time, never from this image.
CMD ["node", "src/server.js"]
