# Aplikasi Budget 2027

## Database & standar
App ini memakai Supabase Lourdes (db.lourdes.cloud). app_id / schema = `budget`.
@~/project/lourdes-db/docs/claude-app-guide.md
@~/project/lourdes-db/docs/standar-app.md

## Arsitektur singkat (pengecualian standar, disetujui user 2026-11-23)
- App berbasis Node `http` (`server.js` + `public/`), dideploy via Dockerfile di Coolify.
- Autentikasi terintegrasi penuh dengan **Supabase Lourdes SSO**:
  - Login menggunakan akun email & password dari Supabase Auth Lourdes (`/auth/v1/token`).
  - Hak akses (role) dicek dari tabel `public.app_access` untuk `app_id = 'budget'` (atau `app_id = 'platform'` untuk platform admin).
  - Role: `admin` (akses penuh termasuk settings, split, move, backup/restore, delete), `editor` (isi & simpan kuesioner), `viewer` (hanya baca).
  - Sesi disimpan aman dalam signed cookie HTTP-only (`budget_session`).
  - Seluruh password hardcode lama (`HARIZALGANTENG`), Basic Auth prompt, dan `window.prompt` telah dihapus total.
- DB lewat REST Lourdes dengan `SUPABASE_SECRET_KEY` (bypass RLS) dan header schema `budget`
  ([db_client.js](db_client.js), env `SUPABASE_DB_SCHEMA`). Tabel jsonb `payload`, bentuk sama dengan DB Neon lama.
  Skema: `~/project/lourdes-db/supabase/migrations/20261123020713_app_budget.sql`.
- Supabase Lourdes adalah **satu-satunya** database. DB lama (Neon) sudah ditinggalkan: kode Postgres/Neon
  dan paketnya dihapus. Jangan menambah fallback ke DB lain atau ke file lokal.
  `createDatabaseClient()` melempar error kalau env Lourdes kosong.
- Data dimigrasi sekali (2026-11-23) dari `Backup_All_Data_Budget_2027_2026-11-19 (2).json` dengan
  `scripts/import-backup-to-lourdes.js` (Neon kehabisan kuota, tidak bisa dibaca).
- Kredensial lokal di `.env.lourdes` (tidak di-commit), dibaca otomatis oleh server.js: cukup `npm start`.
