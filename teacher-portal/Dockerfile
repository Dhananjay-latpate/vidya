# Build context: repository root (Railway rootDirectory = /)
# Produces a standalone portal that talks to Postgres + Cloudflare R2 directly.

FROM node:20-alpine AS portal-build
WORKDIR /src/teacher-portal
COPY teacher-portal/package.json teacher-portal/package-lock.json* ./
RUN npm ci
COPY teacher-portal/index.html teacher-portal/vite.config.js ./
COPY teacher-portal/src ./src
RUN npm run build

FROM node:20-alpine AS backend-deps
WORKDIR /deps
COPY backend/package.json ./
RUN npm install --omit=dev

FROM node:20-alpine
WORKDIR /app
ENV NODE_ENV=production
ENV PORT=8080

# Backend (upload-gate + R2 + models)
COPY backend/ ./backend/
COPY --from=backend-deps /deps/node_modules ./backend/node_modules

# Portal SPA + API entrypoint
COPY teacher-portal/api-server.mjs ./teacher-portal/api-server.mjs
COPY teacher-portal/package.json ./teacher-portal/package.json
COPY --from=portal-build /src/teacher-portal/dist ./teacher-portal/dist

# cors is already in backend node_modules; expose it to the portal entry via NODE_PATH
ENV NODE_PATH=/app/backend/node_modules

EXPOSE 8080
CMD ["node", "teacher-portal/api-server.mjs"]
