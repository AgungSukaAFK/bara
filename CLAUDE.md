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
- **Multicompany terpisah (GMI & GIS)**, ditambahkan 2026-11-25. Hanya company `GMI` (PT. Garuda Mart Indonesia) dan `GIS` (PT. Global Inti Sejati).
  - Company diambil dari `public.profiles.company` saat login dan masuk ke sesi; **tidak pernah dari input klien**. Akun `LOURDES` / tanpa company ditolak (harus buat akun baru GMI atau GIS). Tidak ada akun lintas company.
  - Semua tabel schema `budget` punya `company_code` (migration `20261125090000_budget_multicompany.sql`); RLS dibatasi `budget.my_company()`. Semua query di [db_client.js](db_client.js) wajib memakai `company_code` (fail-closed bila company belum diset).
  - [server.js](server.js) menyimpan state per company (settings, submissions, audit, forecast, akun/GL, riwayat) dengan swap state per request + lock (`runWithCompany`): request `/api/*` diproses satu per satu. Jangan menjalankan kerja async setelah `res.end()` dan jangan membuat state global baru tanpa memasukkannya ke `captureCompanyState`/`restoreCompanyState`/`createEmptyCompanyState`.
  - File bawaan repo (`data_akun.json`, `data_gl_master.json`, `data_riwayat_2026.json`, `data_forecast_2027.json`, `settings.json`) adalah data **GMI**. GIS mulai kosong (tanpa akun/GL/riwayat/forecast).
  - Backup/restore ditandai `company`; restore lintas company ditolak (backup lama tanpa field dianggap GMI).
- Supabase Lourdes adalah **satu-satunya** database. DB lama (Neon) sudah ditinggalkan: kode Postgres/Neon
  dan paketnya dihapus. Jangan menambah fallback ke DB lain atau ke file lokal.
  `createDatabaseClient()` melempar error kalau env Lourdes kosong.
- Data dimigrasi sekali (2026-11-23) dari backup JSON Neon lama (Neon kehabisan kuota). Script & file backup sudah dihapus; lihat git history jika perlu.
- Kredensial lokal di `.env.lourdes` (tidak di-commit), dibaca otomatis oleh server.js: cukup `npm start`.
