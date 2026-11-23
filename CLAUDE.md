# Aplikasi Budget 2027

## Database & standar
App ini memakai Supabase Lourdes (db.lourdes.cloud). app_id / schema = `budget`.
@~/project/lourdes-db/docs/claude-app-guide.md
@~/project/lourdes-db/docs/standar-app.md

## Arsitektur singkat (pengecualian standar, disetujui user 2026-11-23)
- App lama (Node `http`, `server.js` + `public/`), bukan starter Next.js, tanpa login per user.
  Akses admin dijaga password di server (`settings.admin_password_hash`).
- DB lewat REST Lourdes dengan `SUPABASE_SECRET_KEY` (bypass RLS) dan header schema `budget`
  ([db_client.js](db_client.js), env `SUPABASE_DB_SCHEMA`). Tabel jsonb `payload`, bentuk sama dengan DB Neon lama.
  Skema: `~/project/lourdes-db/supabase/migrations/20261123020713_app_budget.sql`.
- Supabase Lourdes adalah **satu-satunya** database. DB lama (Neon) sudah ditinggalkan: kode Postgres/Neon
  dan paketnya dihapus. Jangan menambah fallback ke DB lain atau ke file lokal.
  `createDatabaseClient()` melempar error kalau env Lourdes kosong.
- Sisa cabang `!db.isRemote` (simpan ke file JSON lokal) di server.js sudah tidak pernah jalan; boleh dibersihkan.
- Data dimigrasi sekali (2026-11-23) dari `Backup_All_Data_Budget_2027_2026-11-19 (2).json` dengan
  `scripts/import-backup-to-lourdes.js` (Neon kehabisan kuota, tidak bisa dibaca).
- Kredensial lokal di `.env.lourdes` (tidak di-commit), dibaca otomatis oleh server.js: cukup `npm start`.
