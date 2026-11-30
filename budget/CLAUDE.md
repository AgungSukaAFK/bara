# Aplikasi Budget 2027 (folder budget/ di repo Smart BARA)

## Database & standar
App ini memakai Supabase Lourdes (db.lourdes.cloud). app_id / schema = `budget`.
@~/project/lourdes-db/docs/claude-app-guide.md
@~/project/lourdes-db/docs/standar-app.md

## Arsitektur singkat (pengecualian standar, disetujui user 2026-11-23)
- Kode Budget pindah dari repo AB ke `budget/` repo Smart BARA (2026-11-30, riwayat git ikut lewat `git subtree`;
  repo AB pensiun, jangan dikembangkan lagi). Tidak ada container/Dockerfile/package.json sendiri:
  `server.mjs` di root me-`require('./budget/server.js')` (handler yang diekspor) dan memanggilnya di proses yang
  sama untuk `/budget/*` dengan prefix `/budget` dipotong. Dependensi (`exceljs`) di `package.json` root.
- Karena prefix dipotong, semua path frontend **relatif** (`api/...`, `index.html`); path absolut (`/login.html`,
  `/budget-gate.html`, `/index.html`) berarti halaman milik Smart BARA.
- Budget berbagi event loop dengan BARA: kerja CPU berat (Excel/PPT besar) ikut menahan request BARA.
- Autentikasi terintegrasi penuh dengan **Supabase Lourdes SSO**, satu gerbang dari Smart BARA:
  - Tidak ada halaman/endpoint login di app ini. `bara.../budget-gate.html` mengirim access token Supabase sesi BARA ke
    `POST /api/auth/sso` (`{access_token, company, check_only?}`); server memverifikasi lewat `/auth/v1/user`.
    Tanpa sesi, halaman diarahkan ke `/budget-gate.html?next=<path>`. Logout -> `/login.html?logout=1` (ikut keluar BARA).
  - Tes lokal: `npm start` di root repo, lalu buka `http://127.0.0.1:3000/budget/`.
  - Hak akses (role) dicek dari tabel `public.app_access` untuk `app_id = 'budget'` (atau `app_id = 'platform'` untuk platform admin).
  - Role: `admin` (akses penuh termasuk settings, split, move, backup/restore, delete), `editor` (isi & simpan kuesioner), `viewer` (hanya baca).
  - Sesi disimpan aman dalam signed cookie HTTP-only (`budget_session`).
  - Seluruh password hardcode lama (`HARIZALGANTENG`), Basic Auth prompt, dan `window.prompt` telah dihapus total.
- DB lewat REST Lourdes dengan `SUPABASE_SECRET_KEY` (bypass RLS) dan header schema `budget`
  ([db_client.js](db_client.js), schema tetap `budget`, bukan dari env). Tabel jsonb `payload`, bentuk sama dengan DB Neon lama.
  Skema: `~/project/lourdes-db/supabase/migrations/20261123020713_app_budget.sql`.
- **Multicompany terpisah (GMI & GIS)**, ditambahkan 2026-11-25. Hanya company `GMI` (PT. Garuda Mart Indonesia) dan `GIS` (PT. Global Inti Sejati).
  - Company sesi ditentukan **server** dari `public.profiles.company`: akun GMI/GIS terkunci ke company-nya. Akun dengan
    profil `LOURDES` boleh memilih GMI atau GIS (menu "Budget 2027 GMI/GIS" di Smart BARA) dan berpindah kapan saja;
    pilihan klien hanya diterima bila lolos validasi ini (diubah dari aturan lama "LOURDES ditolak", disetujui user 2026-11-27).
    Company lain / kosong ditolak.
  - Semua tabel schema `budget` punya `company_code` (migration `20261125090000_budget_multicompany.sql`); RLS dibatasi `budget.my_company()`. Semua query di [db_client.js](db_client.js) wajib memakai `company_code` (fail-closed bila company belum diset).
  - [server.js](server.js) menyimpan state per company (settings, submissions, audit, forecast, akun/GL, riwayat) dengan swap state per request + lock (`runWithCompany`): request `/api/*` diproses satu per satu. Jangan menjalankan kerja async setelah `res.end()` dan jangan membuat state global baru tanpa memasukkannya ke `captureCompanyState`/`restoreCompanyState`/`createEmptyCompanyState`.
  - File bawaan repo (`data_akun.json`, `data_gl_master.json`, `data_riwayat_2026.json`, `data_forecast_2027.json`, `settings.json`) adalah data **GMI**. GIS mulai kosong (tanpa akun/GL/riwayat/forecast).
  - Backup/restore ditandai `company`; restore lintas company ditolak (backup lama tanpa field dianggap GMI).
- Supabase Lourdes adalah **satu-satunya** database. DB lama (Neon) sudah ditinggalkan: kode Postgres/Neon
  dan paketnya dihapus. Jangan menambah fallback ke DB lain atau ke file lokal.
  `createDatabaseClient()` melempar error kalau env Lourdes kosong.
- Data dimigrasi sekali (2026-11-23) dari backup JSON Neon lama (Neon kehabisan kuota). Script & file backup sudah dihapus; lihat git history jika perlu.
- Kredensial lokal di `.env.lourdes` root repo (dibaca `npm start`): SUPABASE_URL & SUPABASE_SECRET_KEY sama dengan BARA.
