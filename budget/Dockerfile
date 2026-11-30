# syntax=docker/dockerfile:1.7
# Image untuk Coolify (app lama Node http, bukan Next.js). Standar: lourdes-db/docs/standar-app.md §10.
# Env runtime saja (JANGAN centang "Available at Buildtime"): SUPABASE_URL, SUPABASE_SECRET_KEY, SUPABASE_DB_SCHEMA.

FROM node:22-alpine
WORKDIR /app
ENV NODE_ENV=production \
    PORT=3000

COPY package.json package-lock.json ./
RUN --mount=type=cache,target=/root/.npm \
    npm ci --omit=dev --no-audit --no-fund

# Hanya file yang dipakai server (data master dibaca saat start)
COPY server.js db_client.js settings.json ./
COPY data_akun.json data_gl_master.json data_riwayat_2026.json data_forecast_2027.json ./
COPY public ./public

USER node
EXPOSE 3000
# Healthcheck lewat 127.0.0.1 (bukan localhost: di Alpine localhost = ::1)
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD wget -qO- http://127.0.0.1:3000/api/health >/dev/null || exit 1
CMD ["node", "--dns-result-order=ipv4first", "--no-network-family-autoselection", "server.js"]
