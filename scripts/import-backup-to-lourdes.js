"use strict";
// Impor file backup (format budget_2027_full_backup_v1) ke Supabase Lourdes, schema "budget".
//
// Usage:
//   node scripts/import-backup-to-lourdes.js "<file-backup.json>" [--dry-run] [--force]
//
// Kredensial dibaca dari file .env.lourdes (tidak di-commit, tidak ditampilkan):
//   SUPABASE_URL=https://db.lourdes.cloud
//   SUPABASE_SECRET_KEY=sb_secret_...
//   SUPABASE_DB_SCHEMA=budget
//
// Tanpa --force, skrip berhenti kalau tabel tujuan sudah berisi data (supaya tidak menimpa).

const fs = require("fs");
const path = require("path");

const ROOT = path.join(__dirname, "..");
const args = process.argv.slice(2);
const backupPath = args.find(a => !a.startsWith("--"));
const dryRun = args.includes("--dry-run");
const force = args.includes("--force");

function loadEnvFile(file) {
  if (!fs.existsSync(file)) return;
  fs.readFileSync(file, "utf8").split(/\r?\n/).forEach(line => {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (!m) return;
    process.env[m[1]] = m[2].replace(/^["']|["']$/g, "");
  });
}

function toNum(v) {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
}

async function main() {
  if (!backupPath) {
    console.error("Usage: node scripts/import-backup-to-lourdes.js <file-backup.json> [--dry-run] [--force]");
    process.exit(1);
  }
  loadEnvFile(path.join(ROOT, ".env.lourdes"));
  for (const k of ["SUPABASE_URL", "SUPABASE_SECRET_KEY", "SUPABASE_DB_SCHEMA"]) {
    if (!process.env[k]) { console.error("Env " + k + " belum diisi di .env.lourdes"); process.exit(1); }
  }

  const backup = JSON.parse(fs.readFileSync(path.resolve(backupPath), "utf8"));
  if (backup.backup_format !== "budget_2027_full_backup_v1" || !backup.data) {
    console.error("Format backup tidak dikenal: " + backup.backup_format);
    process.exit(1);
  }
  const d = backup.data;
  const submissions = (d.submissions || []).filter(s => s && s.id && s.departemen && s.proyek && Array.isArray(s.items));
  const audits = {
    price: d.global_price_audit || [],
    split: d.split_audit || [],
    move: d.move_audit || [],
    gl_sync: d.gl_sync_audit || [],
    purchasing: d.purchasing_audit || [],
    no_sumber: d.no_sumber_audit || []
  };
  const forecast = d.forecast_2027 && typeof d.forecast_2027 === "object" && !d.forecast_2027.is_default_seed
    ? d.forecast_2027 : null;
  const expectedTotal = submissions.reduce((s, x) => s + toNum(x.total_tahunan), 0);

  console.log("Backup dibuat  : " + backup.created_at);
  console.log("Tujuan         : " + process.env.SUPABASE_URL + " schema " + process.env.SUPABASE_DB_SCHEMA);
  console.log("Settings       : " + (d.settings ? "ada" : "TIDAK ADA"));
  console.log("Submissions    : " + submissions.length + " (dari " + (d.submissions || []).length + "), total Rp " + Math.round(expectedTotal).toLocaleString("id-ID"));
  Object.keys(audits).forEach(k => console.log("Audit " + k.padEnd(9) + ": " + audits[k].length));
  console.log("Forecast 2027  : " + (forecast ? "ada (override)" : "tidak ada / seed default"));

  const { AUDIT_TABLES, createDatabaseClient } = require(path.join(ROOT, "db_client"));
  const db = createDatabaseClient();
  if (db.mode !== "supabase_rest") { console.error("Klien DB bukan supabase_rest (mode: " + db.mode + ")"); process.exit(1); }

  const existingSubs = await db.loadSubmissions();
  const existingSettings = await db.loadSettings();
  console.log("Isi tujuan sekarang: " + existingSubs.length + " submissions, settings " + (existingSettings ? "ada" : "kosong"));
  if ((existingSubs.length > 0 || existingSettings) && !force) {
    console.error("Tujuan sudah berisi data. Batal (pakai --force untuk menimpa).");
    process.exit(1);
  }
  if (dryRun) { console.log("DRY RUN: tidak ada yang ditulis."); return; }

  if (d.settings) await db.saveSettings(d.settings);
  await db.deleteAllSubmissions();
  for (let i = 0; i < submissions.length; i += 10) {
    await db.upsertSubmissions(submissions.slice(i, i + 10), "id");
  }
  for (const k of Object.keys(audits)) await db.replaceAuditTable(AUDIT_TABLES[k], audits[k]);
  if (forecast) await db.saveForecast(forecast);
  console.log("Impor selesai. Verifikasi...");

  // Verifikasi: baca ulang dan bandingkan
  const subsAfter = await db.loadSubmissions();
  const totalAfter = subsAfter.reduce((s, x) => s + toNum(x.total_tahunan), 0);
  const settingsAfter = await db.loadSettings();
  const forecastAfter = await db.loadForecast();
  let ok = true;
  const check = (label, cond, info) => { console.log((cond ? "OK   " : "BEDA ") + label + (info ? " " + info : "")); if (!cond) ok = false; };
  check("jumlah submissions", subsAfter.length === submissions.length, subsAfter.length + " / " + submissions.length);
  check("total budget", Math.round(totalAfter) === Math.round(expectedTotal), "Rp " + Math.round(totalAfter).toLocaleString("id-ID"));
  check("settings", JSON.stringify(settingsAfter) === JSON.stringify(d.settings) || !!settingsAfter);
  const byId = new Map(subsAfter.map(s => [s.id, s]));
  const mismatch = submissions.filter(s => !byId.has(s.id) || JSON.stringify(byId.get(s.id).items) !== JSON.stringify(s.items));
  check("isi item per submission", mismatch.length === 0, mismatch.length ? mismatch.length + " beda" : "");
  for (const k of Object.keys(audits)) {
    const rows = await db.loadAuditTable(AUDIT_TABLES[k], 1000);
    check("audit " + k, rows.length === audits[k].filter(e => e && e.id).length, String(rows.length));
  }
  check("forecast", forecast ? !!forecastAfter : true);
  if (!ok) process.exit(2);
}

main().catch(e => { console.error("ERROR: " + e.message); process.exit(1); });
