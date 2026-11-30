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

# The key comes from the environment at run time, never from this image.
CMD ["node", "src/server.js"]
