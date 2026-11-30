# syntax=docker/dockerfile:1

# Build the real app, not a placeholder page.
FROM node:22-alpine AS build
WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci

COPY . .

# Optional: baked in at build time so the browser can reach the AI relay.
# Empty by default, which keeps AI voice "not set up" in Settings.
ARG VITE_AI_VOICE_URL=
ENV VITE_AI_VOICE_URL=$VITE_AI_VOICE_URL

RUN npm run build

FROM nginx:1.27-alpine AS runtime

# SPA fallback plus correct service-worker and manifest handling.
COPY nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=build /app/dist /usr/share/nginx/html

EXPOSE 3000

# The compose service also defines this; keeping it here makes the image
# useful on its own.
HEALTHCHECK --interval=30s --timeout=3s --start-period=5s --retries=3 \
  CMD wget -q -O /dev/null http://127.0.0.1:3000/ || exit 1
