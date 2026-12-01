# Smart BARA

## Database & standar
App ini memakai Supabase Lourdes (db.lourdes.cloud). app_id / schema = `smartbara`.
@~/project/lourdes-db/docs/claude-app-guide.md
@~/project/lourdes-db/docs/standar-app.md

## Pengecualian standar (disetujui user, 2026-11-26)
- App lama vanilla JS multi-halaman + `server.mjs` (Node http), bukan starter Next.js. Dideploy via Dockerfile di Coolify.
- Nama tabel sama dengan DB lama (prefix `smartbara_`), dicatat di header migration
  `~/project/lourdes-db/supabase/migrations/20261126120500_app_smartbara.sql`.
- Level akses 4 tingkat (superadmin/spv/tim/viewer) dari `smartbara.access_level()`; spv = editor + `smartbara.members.is_spv`.
- `server/budget-ai.mts` memakai `SUPABASE_SECRET_KEY` (bypass RLS) hanya untuk tabel `smartbara_ai_keys` dan data
  riwayat budget; akses user dicek manual lewat `access_level()` dengan token user.
- Supabase Cloud GOA (cjspxjtbgrumfklhewkf) tidak dipakai lagi oleh app ini. `supabase/.temp` lokal ter-link ke project
  lain (ISO HARIZAL): jangan pakai `--linked`.

## Cache browser vs data cloud (2026-12-01)
- Cloud (Supabase) adalah sumber kebenaran. localStorage hanya untuk tampilan awal dan mode offline.
  Bila query cloud **berhasil**, hasilnya dipakai apa adanya **termasuk kosong**, lalu cache ditimpa.
  Jangan menulis pola `data.length ? data : cache`. Cache hanya dipakai bila query error.
- Perubahan lokal yang belum terkirim ada di antrean `smartbara_pending_cloud_writes_v1`; modul mempertahankan
  baris lokal hanya bila ada di `SmartBaraCore.getPendingCloudWrites()`.
- Antrean menyimpan `baseUpdatedAt` (versi cloud saat diubah). Saat diputar ulang, job dibuang (user diberi tahu)
  bila cloud sudah diubah orang lain, atau bila job lebih dari 3 hari. Jangan pernah memaksa menimpa.
- `smartbara_store`: cache transaksi dicocokkan lewat versi ringan (`dept_name, updated_at`, disimpan di
  `smartbara_storever_<periode>`), data penuh diunduh ulang hanya bila berbeda.
- File statis (BARA & Budget) dikirim `Cache-Control: no-cache` + ETag (304 bila sama); `?v=` di HTML tidak wajib lagi.

## Aplikasi Budget 2027 di /budget/ (2026-11-27)
- Kode Budget ada di `budget/` (dipindah dari repo `~/project/AB` 2026-11-30 dengan riwayat git; repo AB pensiun,
  semua pengembangan Budget di sini). `server.mjs` memanggil handler `budget/server.js` langsung (proses yang sama,
  prefix `/budget` dipotong), tanpa proxy/`BUDGET_UPSTREAM`. Detail Budget: [budget/CLAUDE.md](budget/CLAUDE.md).
- Satu gerbang login: halaman login Budget dimatikan. `budget-gate.html` mengirim access token Supabase sesi BARA ke
  `/budget/api/auth/sso`; server Budget memverifikasi token, role `app_access` (budget/platform), dan company.
  `budget-gate.html` sengaja tidak memuat `core.js` (core mengarahkan akun khusus-Budget ke gerbang: hindari loop).
- Menu "Budget 2027 GMI/GIS" tampil sesuai company yang boleh dibuka (cek `check_only` ke server Budget, cache sessionStorage).
  Akun GMI/GIS terkunci ke company-nya; akun profil LOURDES boleh memilih dan berpindah GMI/GIS.
- Akun tanpa akses smartbara tapi punya akses budget tetap bisa login dan langsung diarahkan ke `/budget/`.
- Logout dua arah: logout BARA memanggil `/budget/api/auth/logout`; logout Budget ke `login.html?logout=1`.
- Card Dashboard "Budget 2027 Departemen" (pengganti card Budget Creator, menu Budget Creator disembunyikan):
  `core.loadBudgetDeptTotals()` → `POST /budget/api/bara/dept-totals` (endpoint read-only di `budget/server.js`, verifikasi token
  BARA seperti SSO, tanpa membuat sesi). LOURDES = GMI+GIS dijumlah; disaring dept aktif BARA (nama asli atau alias dept Budget).
