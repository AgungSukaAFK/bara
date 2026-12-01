const http = require("http");
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const dns = require("dns");
const net = require("net");
const zlib = require("zlib");
if (typeof dns.setDefaultResultOrder === "function") dns.setDefaultResultOrder("ipv4first");
if (typeof net.setDefaultAutoSelectFamily === "function") net.setDefaultAutoSelectFamily(false);
const ExcelJS = require("exceljs");

// Kredensial Supabase Lourdes untuk jalan lokal (.bat / npm start). Env yang sudah ada
// (mis. dari hosting) tidak ditimpa. File ini tidak di-commit dan tidak ikut deploy.
(function loadLocalEnv() {
  const envFile = path.join(__dirname, ".env.lourdes");
  if (!fs.existsSync(envFile)) return;
  fs.readFileSync(envFile, "utf8").split(/\r?\n/).forEach(function (line) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/);
    if (m && !process.env[m[1]]) process.env[m[1]] = m[2].replace(/^["']|["']$/g, "");
  });
})();

const { AUDIT_TABLES, createDatabaseClient } = require("./db_client");
const db = createDatabaseClient();

const PORT = Number(process.env.PORT) || 3000;
const DATA_FILE = path.join(__dirname, "data_akun.json");
const GL_MASTER_FILE = path.join(__dirname, "data_gl_master.json");
const HISTORY_FILE = path.join(__dirname, "data_riwayat_2026.json");
const FORECAST_DEFAULT_FILE = path.join(__dirname, "data_forecast_2027.json");
const FORECAST_OVERRIDE_FILE = path.join(__dirname, "forecast_2027.json");
const SUBMISSIONS_FILE = path.join(__dirname, "submissions.json");
const PRICE_AUDIT_FILE = path.join(__dirname, "price_changes.json");
const SPLIT_AUDIT_FILE = path.join(__dirname, "split_changes.json");
const MOVE_AUDIT_FILE = path.join(__dirname, "move_changes.json");
const GL_SYNC_AUDIT_FILE = path.join(__dirname, "gl_sync_changes.json");
const PURCHASING_AUDIT_FILE = path.join(__dirname, "purchasing_changes.json");
const NO_SUMBER_AUDIT_FILE = path.join(__dirname, "no_sumber_changes.json");
const SETTINGS_FILE = path.join(__dirname, "settings.json");
const PUBLIC_DIR = path.join(__dirname, "public");

// ---------- Daftar departemen & proyek (dari settings.json, default jika belum ada) ----------
let DEPT_LIST = [
  "HR", "GA", "IT", "HSE", "LEGAL", "SERVICE", "WAREHOUSE",
  "PURCHASING", "LOGISTIK", "FINANCE"
];

let PROYEK_LIST = [
  "AMM MIFA",
  "Branch Tanjung Enim",
  "Jakarta",
  "AMM IPT Tabang",
  "PPA BIB",
  "AMM TAL",
  "AMM DIZAMATRA",
  "Branch Balikpapan",
  "PPA MIP",
  "PPA Bukit Asam",
  "UT-Manado",
  "AMM BGE",
  "PPA AMI"
];

// ---------- Muat data akun dari ekstraksi Excel ----------
let AKUN = [];
try {
  const raw = fs.readFileSync(DATA_FILE, "utf8");
  const d = JSON.parse(raw);
  AKUN = Array.isArray(d.akun) ? d.akun : (Array.isArray(d) ? d : []);
  console.log("[OK] " + AKUN.length + " akun dimuat dari data_akun.json");
} catch (e) {
  console.error("[WARN] Tidak bisa baca " + DATA_FILE + ": " + e.message);
}

let GL_MASTER = {
  source: "bara gl.xlsx",
  tipe_akun_list: ["Harga Pokok Penjualan", "Beban", "Beban lain-lain", "Pendapatan lain"],
  tipe_pihak_list: ["Pemasok", "Pelanggan", "Internal / Karyawan", "Lainnya"],
  accounts: [],
  pihak_list: []
};
try {
  if (fs.existsSync(GL_MASTER_FILE)) {
    const parsedGl = JSON.parse(fs.readFileSync(GL_MASTER_FILE, "utf8"));
    if (parsedGl && Array.isArray(parsedGl.accounts)) {
      GL_MASTER = parsedGl;
      console.log("[OK] " + GL_MASTER.accounts.length + " akun GL dimuat dari data_gl_master.json");
    }
  }
} catch (e) {
  console.error("[WARN] Tidak bisa baca " + GL_MASTER_FILE + ": " + e.message);
}

let TRANSACTIONS_2026 = [];
try {
  const historyData = JSON.parse(fs.readFileSync(HISTORY_FILE, "utf8"));
  TRANSACTIONS_2026 = Array.isArray(historyData.transaksi) ? historyData.transaksi : [];
  console.log("[OK] " + TRANSACTIONS_2026.length + " transaksi 2026 dimuat");
} catch (e) {
  console.error("[WARN] Tidak bisa baca riwayat transaksi 2026: " + e.message);
}

let defaultForecastSeed = null;
try {
  if (fs.existsSync(FORECAST_DEFAULT_FILE)) {
    defaultForecastSeed = JSON.parse(fs.readFileSync(FORECAST_DEFAULT_FILE, "utf8"));
  }
} catch (e) {
  console.error("[WARN] Gagal baca data_forecast_2027.json: " + e.message);
}

let forecastOverride = null;
try {
  if (fs.existsSync(FORECAST_OVERRIDE_FILE)) {
    forecastOverride = JSON.parse(fs.readFileSync(FORECAST_OVERRIDE_FILE, "utf8"));
  }
} catch (_e) {
  forecastOverride = null;
}

// ---------- Simpan pengisian kuesioner ----------
let submissions = [];
try {
  if (fs.existsSync(SUBMISSIONS_FILE)) {
    submissions = JSON.parse(fs.readFileSync(SUBMISSIONS_FILE, "utf8"));
    if (!Array.isArray(submissions)) submissions = [];
    console.log("[OK] " + submissions.length + " pengisian dimuat");
  }
} catch (e) {
  submissions = [];
  console.error("[WARN] Gagal baca submissions: " + e.message);
}
function saveSubmissions() {
  fs.writeFileSync(SUBMISSIONS_FILE, JSON.stringify(submissions, null, 2), "utf8");
}

let globalPriceAudit = [];
try {
  if (fs.existsSync(PRICE_AUDIT_FILE)) {
    globalPriceAudit = JSON.parse(fs.readFileSync(PRICE_AUDIT_FILE, "utf8"));
    if (!Array.isArray(globalPriceAudit)) globalPriceAudit = [];
  }
} catch (e) {
  globalPriceAudit = [];
  console.error("[WARN] Gagal baca riwayat perubahan harga: " + e.message);
}
function saveGlobalPriceAudit() {
  fs.writeFileSync(PRICE_AUDIT_FILE, JSON.stringify(globalPriceAudit, null, 2), "utf8");
}

let splitAudit = [];
try {
  if (fs.existsSync(SPLIT_AUDIT_FILE)) {
    splitAudit = JSON.parse(fs.readFileSync(SPLIT_AUDIT_FILE, "utf8"));
    if (!Array.isArray(splitAudit)) splitAudit = [];
  }
} catch (e) {
  splitAudit = [];
  console.error("[WARN] Gagal baca riwayat split budget: " + e.message);
}
function saveSplitAudit() {
  fs.writeFileSync(SPLIT_AUDIT_FILE, JSON.stringify(splitAudit, null, 2), "utf8");
}

let moveAudit = [];
try {
  if (fs.existsSync(MOVE_AUDIT_FILE)) {
    moveAudit = JSON.parse(fs.readFileSync(MOVE_AUDIT_FILE, "utf8"));
    if (!Array.isArray(moveAudit)) moveAudit = [];
  }
} catch (e) {
  moveAudit = [];
  console.error("[WARN] Gagal baca riwayat pindah akun: " + e.message);
}
function saveMoveAudit() {
  fs.writeFileSync(MOVE_AUDIT_FILE, JSON.stringify(moveAudit, null, 2), "utf8");
}

let glSyncAudit = [];
try {
  if (fs.existsSync(GL_SYNC_AUDIT_FILE)) {
    glSyncAudit = JSON.parse(fs.readFileSync(GL_SYNC_AUDIT_FILE, "utf8"));
    if (!Array.isArray(glSyncAudit)) glSyncAudit = [];
  }
} catch (e) {
  glSyncAudit = [];
  console.error("[WARN] Gagal baca riwayat sinkronisasi GL: " + e.message);
}
function saveGlSyncAudit() {
  fs.writeFileSync(GL_SYNC_AUDIT_FILE, JSON.stringify(glSyncAudit, null, 2), "utf8");
}

let purchasingAudit = [];
try {
  if (fs.existsSync(PURCHASING_AUDIT_FILE)) {
    purchasingAudit = JSON.parse(fs.readFileSync(PURCHASING_AUDIT_FILE, "utf8"));
    if (!Array.isArray(purchasingAudit)) purchasingAudit = [];
  }
} catch (e) {
  purchasingAudit = [];
  console.error("[WARN] Gagal baca riwayat purchasing: " + e.message);
}
function savePurchasingAudit() {
  fs.writeFileSync(PURCHASING_AUDIT_FILE, JSON.stringify(purchasingAudit, null, 2), "utf8");
}

let noSumberAudit = [];
try {
  if (fs.existsSync(NO_SUMBER_AUDIT_FILE)) {
    noSumberAudit = JSON.parse(fs.readFileSync(NO_SUMBER_AUDIT_FILE, "utf8"));
    if (!Array.isArray(noSumberAudit)) noSumberAudit = [];
  }
} catch (e) {
  noSumberAudit = [];
  console.error("[WARN] Gagal baca riwayat update nomor sumber: " + e.message);
}
function saveNoSumberAudit() {
  fs.writeFileSync(NO_SUMBER_AUDIT_FILE, JSON.stringify(noSumberAudit, null, 2), "utf8");
}

// ---------- Setting mapping Departemen <-> Proyek & Aturan Asset/Depresiasi ----------
const DEFAULT_ASSET_THRESHOLD = 5000000;
const DEFAULT_DEPRECIATION_YEARS = 5;
const DEFAULT_FORECAST_SITE_MAP = {
  "UT MANADO": "UT-Manado",
  "Manado": "UT-Manado",
  "Balikpapan": "Branch Balikpapan",
  "Tanjung Enim": "Branch Tanjung Enim",
  "PTBA Tanjung Enim": "Branch Tanjung Enim"
};

function normalizeForecastSiteMapObj(rawMap) {
  const out = {};
  if (!rawMap || typeof rawMap !== "object" || Array.isArray(rawMap)) return out;
  Object.keys(rawMap).forEach(function (k) {
    const cleanKey = String(k || "").replace(/\s+/g, " ").trim();
    if (!cleanKey) return;
    const rawVal = rawMap[k];
    if (rawVal === undefined || rawVal === null) return;
    const cleanVal = String(rawVal).trim();
    if (!cleanVal) return;
    out[cleanKey] = cleanVal;
  });
  return out;
}

function normalizeDeptAliasMapObj(rawMap) {
  const out = {};
  if (!rawMap || typeof rawMap !== "object" || Array.isArray(rawMap)) return out;
  Object.keys(rawMap).forEach(function (k) {
    const cleanKey = String(k || "").replace(/\s+/g, " ").trim();
    if (!cleanKey) return;
    const rawVal = rawMap[k];
    if (rawVal === undefined || rawVal === null) return;
    const cleanVal = String(rawVal || "").replace(/\s+/g, " ").trim();
    if (!cleanVal) return;
    out[cleanKey] = cleanVal;
  });
  return out;
}

function resolveEffectiveDeptServer(rawDept, useAlias) {
  const d = String(rawDept || "").replace(/\s+/g, " ").trim();
  if (!d || useAlias === false) return d;
  const map = settings && settings.dept_alias_map && typeof settings.dept_alias_map === "object"
    ? settings.dept_alias_map
    : {};
  if (map[d]) return String(map[d]).trim();
  const low = d.toLowerCase();
  const keys = Object.keys(map);
  for (let i = 0; i < keys.length; i++) {
    const k = keys[i];
    if (k.toLowerCase() === low && map[k]) return String(map[k]).trim();
  }
  return d;
}

function normalizeCompareCogsRp(v) {
  const n = toNum(v);
  if (!Number.isFinite(n) || n < 0) return 0;
  return Math.round(n);
}

let settings = {
  departemen: DEPT_LIST.slice(),
  proyek: PROYEK_LIST.slice(),
  dept_proyek_map: {},       // dept -> [proyek, ...]
  dept_akun_map: {},         // dept -> [nama akun, ...]
  active_combinations: [],   // [{dept, proyek}, ...] yang aktif untuk kuesioner
  forecast_site_map: {},     // site Forecast -> nama proyek Budget/Kuesioner
  dept_alias_map: {},        // raw departemen -> nama departemen gabungan (untuk Grafik, Resume & Ringkasan)
  admin_password_enabled: false,
  asset_threshold: DEFAULT_ASSET_THRESHOLD,
  depreciation_years: DEFAULT_DEPRECIATION_YEARS,
  compare_cogs_rp: 0,
  compare_cogs_updated_at: ""
};
try {
  if (fs.existsSync(SETTINGS_FILE)) {
    const saved = JSON.parse(fs.readFileSync(SETTINGS_FILE, "utf8"));
    // Gabungkan default dengan yang disimpan
    if (Array.isArray(saved.departemen)) settings.departemen = saved.departemen;
    if (Array.isArray(saved.proyek)) settings.proyek = saved.proyek;
    DEPT_LIST = settings.departemen.slice();
    PROYEK_LIST = settings.proyek.slice();
    if (saved.dept_proyek_map) settings.dept_proyek_map = saved.dept_proyek_map;
    if (saved.dept_akun_map) settings.dept_akun_map = saved.dept_akun_map;
    if (saved.active_combinations) settings.active_combinations = saved.active_combinations;
    if (saved.forecast_site_map && typeof saved.forecast_site_map === "object") {
      settings.forecast_site_map = normalizeForecastSiteMapObj(saved.forecast_site_map);
    }
    if (saved.dept_alias_map && typeof saved.dept_alias_map === "object") {
      settings.dept_alias_map = normalizeDeptAliasMapObj(saved.dept_alias_map);
    }
    if (typeof saved.admin_password_enabled === "boolean") settings.admin_password_enabled = saved.admin_password_enabled;
    if (typeof saved.admin_password_hash === "string") settings.admin_password_hash = saved.admin_password_hash;
    if (saved.asset_threshold !== undefined && Number.isFinite(Number(saved.asset_threshold)) && Number(saved.asset_threshold) >= 0) {
      settings.asset_threshold = Number(saved.asset_threshold);
    }
    if (saved.depreciation_years !== undefined && Number.isFinite(Number(saved.depreciation_years)) && Number(saved.depreciation_years) > 0) {
      settings.depreciation_years = Number(saved.depreciation_years);
    }
    if (saved.kuesioner_closed !== undefined) settings.kuesioner_closed = !!saved.kuesioner_closed;
    if (typeof saved.kuesioner_closed_message === "string" && saved.kuesioner_closed_message.trim()) {
      settings.kuesioner_closed_message = saved.kuesioner_closed_message.trim();
    }
    if (typeof saved.kuesioner_closed_at === "string") settings.kuesioner_closed_at = saved.kuesioner_closed_at;
    if (saved.compare_cogs_rp !== undefined) {
      settings.compare_cogs_rp = normalizeCompareCogsRp(saved.compare_cogs_rp);
    }
    if (typeof saved.compare_cogs_updated_at === "string") {
      settings.compare_cogs_updated_at = saved.compare_cogs_updated_at;
    }
    console.log("[OK] Setting dimuat (" + DEPT_LIST.length + " dept, " + PROYEK_LIST.length + " proyek)");
  } else {
    // Default: semua dept ke semua proyek, semua aktif
    PROYEK_LIST.forEach(function(p){
      DEPT_LIST.forEach(function(d){
        if(!settings.dept_proyek_map[d]) settings.dept_proyek_map[d] = [];
        settings.dept_proyek_map[d].push(p);
        settings.active_combinations.push({dept: d, proyek: p});
      });
    });
    DEPT_LIST.forEach(function(d){
      settings.dept_akun_map[d] = AKUN.map(function(a){ return a.nama; });
    });
    if (!db.isRemote) saveSettings();
  }
} catch (e) {
  console.error("[WARN] Gagal baca settings: " + e.message);
  settings = { departemen: DEPT_LIST.slice(), proyek: PROYEK_LIST.slice(), dept_proyek_map: {}, dept_akun_map: {}, active_combinations: [], forecast_site_map: {}, asset_threshold: DEFAULT_ASSET_THRESHOLD, depreciation_years: DEFAULT_DEPRECIATION_YEARS, compare_cogs_rp: 0, compare_cogs_updated_at: "" };
}
function saveAkunMasterFile() {
  if (db.isRemote) return;
  try {
    fs.writeFileSync(DATA_FILE, JSON.stringify({ akun: AKUN }, null, 2), "utf8");
  } catch (_e) {}
}

function inferTipeAkunAndKategori(nama, noAkun, rawTipe, rawKategori) {
  const code = String(noAkun || "").trim();
  const nLow = String(nama || "").trim().toLowerCase();
  let tipe = String(rawTipe || "").trim();
  if (!tipe) {
    if (code.startsWith("5") || nLow.includes("hpp") || nLow.includes("harga pokok") || nLow === "biaya peralatan kerja") {
      tipe = nLow === "biaya peralatan kerja" ? "Beban" : "Harga Pokok Penjualan";
    } else if (code.startsWith("7") || nLow.includes("lain-lain") || nLow.includes("adm bank") || nLow.includes("bunga")) {
      tipe = "Beban lain-lain";
    } else if (code.startsWith("8") || nLow.includes("pendapatan") || nLow.includes("gain")) {
      tipe = "Pendapatan lain";
    } else {
      tipe = "Beban";
    }
  }
  let kat = String(rawKategori || "").trim();
  if (!kat) {
    if (tipe === "Harga Pokok Penjualan") kat = "Harga Pokok Penjualan";
    else if (tipe === "Pendapatan lain") kat = "Pendapatan lain";
    else kat = "Beban Operasional";
  }
  return { tipe_akun: tipe, kategori: kat };
}

function syncCustomAccountsIntoMaster() {
  if (!Array.isArray(settings.custom_akun_list)) settings.custom_akun_list = [];
  if (!Array.isArray(settings.deleted_akun_list)) settings.deleted_akun_list = [];
  const deletedLower = new Set(settings.deleted_akun_list.map(function (n) {
    return String(n || "").trim().toLocaleLowerCase("id-ID");
  }));
  if (deletedLower.size > 0) {
    AKUN = AKUN.filter(function (a) {
      return !deletedLower.has(String(a.nama || "").trim().toLocaleLowerCase("id-ID"));
    });
  }
  settings.custom_akun_list.forEach(function (ca) {
    if (!ca || !ca.nama) return;
    const namaClean = String(ca.nama).trim();
    if (!namaClean || deletedLower.has(namaClean.toLocaleLowerCase("id-ID"))) return;
    const existing = AKUN.find(function (a) {
      return String(a.nama || "").trim().toLocaleLowerCase("id-ID") === namaClean.toLocaleLowerCase("id-ID");
    });
    const inferred = inferTipeAkunAndKategori(namaClean, ca.no_akun, ca.tipe_akun, ca.kategori);
    if (existing) {
      if (ca.kategori) existing.kategori = ca.kategori;
      if (ca.no_akun !== undefined) existing.no_akun = ca.no_akun;
      if (ca.tipe_akun) existing.tipe_akun = ca.tipe_akun;
    } else {
      AKUN.push({
        nama: namaClean,
        kategori: inferred.kategori,
        no_akun: String(ca.no_akun || ""),
        tipe_akun: inferred.tipe_akun,
        budget_2026: Number(ca.budget_2026) || 0,
        monthly_2026: ca.monthly_2026 || { jan: 0, feb: 0, mar: 0, apr: 0, mei: 0, jun: 0, jul: 0, ags: 0, sep: 0, okt: 0, nov: 0, des: 0 },
        is_custom: true
      });
    }
  });
}

function registerOrEnableAccount(rawNama, opts) {
  const options = opts || {};
  const nama = String(rawNama || "").replace(/\s+/g, " ").trim();
  if (!nama || /^(total|grand\s*total|sub\s*total|subtotal)\b/i.test(nama)) return null;

  if (!Array.isArray(settings.custom_akun_list)) settings.custom_akun_list = [];
  if (!Array.isArray(settings.deleted_akun_list)) settings.deleted_akun_list = [];
  if (!settings.custom_gl_map || typeof settings.custom_gl_map !== "object") settings.custom_gl_map = {};
  if (!settings.dept_akun_map || typeof settings.dept_akun_map !== "object") settings.dept_akun_map = {};

  const low = nama.toLocaleLowerCase("id-ID");
  // Hapus dari deleted_akun_list bila pernah dihapus
  const delIdx = settings.deleted_akun_list.findIndex(function (x) { return String(x || "").toLocaleLowerCase("id-ID") === low; });
  if (delIdx >= 0) settings.deleted_akun_list.splice(delIdx, 1);

  let existing = AKUN.find(function (a) {
    return String(a.nama || "").trim().toLocaleLowerCase("id-ID") === low;
  });
  let isNew = false;
  let changed = false;

  const glRef = (GL_MASTER.accounts || []).find(function (g) {
    return String(g.nama || "").trim().toLocaleLowerCase("id-ID") === low;
  });

  const noAkunIn = String(options.no_akun !== undefined ? options.no_akun : (glRef ? glRef.no_akun : "")).trim();
  const inferred = inferTipeAkunAndKategori(
    nama,
    noAkunIn || (existing && existing.no_akun) || "",
    options.tipe_akun || (glRef && glRef.tipe_akun) || (existing && existing.tipe_akun) || "",
    options.kategori || (glRef && glRef.kategori) || (existing && existing.kategori) || ""
  );

  if (existing) {
    if (options.update_existing) {
      if (options.no_akun !== undefined && existing.no_akun !== noAkunIn) { existing.no_akun = noAkunIn; changed = true; }
      if (options.tipe_akun && existing.tipe_akun !== inferred.tipe_akun) { existing.tipe_akun = inferred.tipe_akun; changed = true; }
      if (options.kategori && existing.kategori !== inferred.kategori) { existing.kategori = inferred.kategori; changed = true; }
    } else {
      if (!existing.no_akun && noAkunIn) { existing.no_akun = noAkunIn; changed = true; }
      if (!existing.tipe_akun && inferred.tipe_akun) { existing.tipe_akun = inferred.tipe_akun; changed = true; }
    }
  } else {
    isNew = true;
    changed = true;
    existing = {
      nama: glRef && glRef.nama ? glRef.nama : nama,
      kategori: inferred.kategori,
      no_akun: noAkunIn,
      tipe_akun: inferred.tipe_akun,
      budget_2026: 0,
      monthly_2026: { jan: 0, feb: 0, mar: 0, apr: 0, mei: 0, jun: 0, jul: 0, ags: 0, sep: 0, okt: 0, nov: 0, des: 0 },
      is_custom: true
    };
    AKUN.push(existing);
  }

  const canonical = existing.nama;

  // Simpan/update pada custom_akun_list & custom_gl_map agar persisten di database
  if (isNew || options.update_existing || noAkunIn || options.tipe_akun) {
    const cIdx = settings.custom_akun_list.findIndex(function (c) {
      return String(c.nama || "").trim().toLocaleLowerCase("id-ID") === canonical.toLocaleLowerCase("id-ID");
    });
    const customRec = {
      nama: canonical,
      kategori: existing.kategori || inferred.kategori,
      no_akun: existing.no_akun || noAkunIn || "",
      tipe_akun: existing.tipe_akun || inferred.tipe_akun || "Beban"
    };
    if (cIdx >= 0) settings.custom_akun_list[cIdx] = customRec;
    else settings.custom_akun_list.push(customRec);

    if (customRec.no_akun || customRec.tipe_akun) {
      settings.custom_gl_map[canonical] = {
        nama: canonical,
        no_akun: customRec.no_akun,
        tipe_akun: customRec.tipe_akun
      };
    }
    changed = true;
  }

  // Aktifkan di departemen terkait / semua departemen
  const targetDepts = options.enable_all_depts !== false
    ? DEPT_LIST.slice()
    : (options.departemen ? [options.departemen] : []);
  if (options.departemen && !targetDepts.includes(options.departemen)) {
    targetDepts.push(options.departemen);
  }
  targetDepts.forEach(function (d) {
    if (!d) return;
    if (!Array.isArray(settings.dept_akun_map[d])) {
      settings.dept_akun_map[d] = AKUN.map(function (a) { return a.nama; });
      changed = true;
    } else if (!settings.dept_akun_map[d].includes(canonical)) {
      settings.dept_akun_map[d].push(canonical);
      changed = true;
    }
  });

  if (changed && !db.isRemote) {
    saveAkunMasterFile();
  }

  return {
    canonical: canonical,
    is_new: isNew,
    changed: changed,
    account: existing
  };
}

function registerOrEnableProject(rawProyek, departemen) {
  const nama = String(rawProyek || "").replace(/\s+/g, " ").trim();
  if (!nama || nama === "-" || /^(total|grand\s*total|sub\s*total|subtotal)\b/i.test(nama)) return null;

  if (!Array.isArray(settings.proyek)) settings.proyek = [];
  if (!settings.dept_proyek_map || typeof settings.dept_proyek_map !== "object") settings.dept_proyek_map = {};
  if (!Array.isArray(settings.active_combinations)) settings.active_combinations = [];

  const low = nama.toLocaleLowerCase("id-ID");
  let existingCanonical = settings.proyek.find(function (p) {
    return String(p || "").trim().toLocaleLowerCase("id-ID") === low;
  });
  let isNew = false;
  let changed = false;

  if (!existingCanonical) {
    isNew = true;
    changed = true;
    existingCanonical = nama;
    settings.proyek.push(existingCanonical);
    PROYEK_LIST = settings.proyek.slice();
    DEPT_LIST.forEach(function (d) {
      if (!Array.isArray(settings.dept_proyek_map[d])) settings.dept_proyek_map[d] = [];
      if (!settings.dept_proyek_map[d].includes(existingCanonical)) settings.dept_proyek_map[d].push(existingCanonical);
    });
  }

  if (departemen) {
    if (!Array.isArray(settings.dept_proyek_map[departemen])) settings.dept_proyek_map[departemen] = [];
    if (!settings.dept_proyek_map[departemen].includes(existingCanonical)) {
      settings.dept_proyek_map[departemen].push(existingCanonical);
      changed = true;
    }
    const comboExists = settings.active_combinations.some(function (c) {
      return c && c.dept === departemen && c.proyek === existingCanonical;
    });
    if (!comboExists) {
      settings.active_combinations.push({ dept: departemen, proyek: existingCanonical });
      changed = true;
    }
  }

  return {
    canonical: existingCanonical,
    is_new: isNew,
    changed: changed
  };
}

function normalizeCompareLiniTagServer(val) {
  const raw = String(val || "").trim().toUpperCase().replace(/\s+/g, " ");
  if (!raw) return "";
  if (raw === "LV" || raw === "BUDGET LV" || raw === "SEWA KENDARAAN") return "LV";
  if (raw === "MANPOWER" || raw === "MAN POWER" || raw === "HR SALARY" || raw === "SALARY") return "MANPOWER";
  if (raw === "UMUM" || raw === "OPERASIONAL" || raw === "NON" || raw === "AC PART" || raw === "ELECTRICAL") return "UMUM";
  return "";
}

function inferDefaultCompareLiniServer(akunName, departemen, detailNama) {
  const akLow = String(akunName || "").trim().toLowerCase();
  const nmLow = String(detailNama || "").trim().toLowerCase();
  const deptUp = String(departemen || "").trim().toUpperCase();
  if (akLow === "biaya sewa kendaraan") return "LV";
  if (/(\bhr\s*salary\b|\bbiaya\s*gaji\b|\bgaji\b|\bsalary\b|\bupah\b|\bpayroll\b|\bman\s*power\b|\bmanpower\b)/i.test(akLow)) return "MANPOWER";
  if (deptUp === "HR" && /(\bgaji\b|\bsalary\b|\bupah\b|\bpayroll\b|\btunjangan\b|\bman\s*power\b|\bmanpower\b)/i.test(akLow + " " + nmLow)) return "MANPOWER";
  if (/(\bhr\s*salary\b|\bgaji\s*karyawan\b|\bsalary\s*karyawan\b|\bbiaya\s*gaji\b|\bpayroll\b|\bman\s*power\b|\bmanpower\b)/i.test(nmLow)) return "MANPOWER";
  return "UMUM";
}

function expandDetailItemsServer(items, akunName, departemen) {
  const expanded = [];
  (Array.isArray(items) ? items : []).forEach(function (di) {
    if (!di || typeof di !== "object") return;
    const rawBulan = String(di.bulan || "setiap_bulan").trim().toLowerCase();
    const months = rawBulan === "setiap_bulan"
      ? MONTH_KEYS
      : (MONTH_KEYS.includes(rawBulan) ? [rawBulan] : ["jan"]);
    const qty = toNum(di.qty);
    const harga = toNum(di.harga);
    const lineTotal = qty * harga;
    const normLini = normalizeCompareLiniTagServer(di.compare_lini);
    months.forEach(function (m, mOrderIdx) {
      const mId = (di._monthly_ids && di._monthly_ids[m])
        ? String(di._monthly_ids[m]).trim()
        : (rawBulan === "setiap_bulan"
            ? (mOrderIdx === 0 ? String(di.budget_id || "").trim() : "")
            : String(di.budget_id || "").trim());
      const normalized = enrichDetailItemGl({
        nama: String(di.nama || "").trim() || "Item Tanpa Nama",
        keterangan: String(di.keterangan || "").trim(),
        nama_pihak: String(di.nama_pihak || "").trim(),
        tipe_pihak: String(di.tipe_pihak || "").trim(),
        budget_id: mId,
        no_sumber: String(di.no_sumber || "").trim(),
        no_akun: String(di.no_akun || "").trim(),
        tipe_akun: String(di.tipe_akun || "").trim(),
        compare_lini: normLini || undefined,
        purchasing_marked: di.purchasing_marked ? true : undefined,
        purchasing_status: di.purchasing_status || undefined,
        purchasing_note: di.purchasing_note || undefined,
        qty: qty,
        satuan: String(di.satuan || "").trim() || "UNIT",
        harga: harga,
        bulan: m,
        total: lineTotal
      }, akunName, { departemen: departemen, forceDeptRule: true });
      expanded.push(normalized);
    });
  });
  return expanded;
}

function normMatchKeyText(v) {
  return String(v || "").replace(/\s+/g, " ").trim().toLocaleLowerCase("id-ID");
}

function upsertDetailItemsServer(prevDetails, incomingExpanded, akunName, departemen) {
  const result = (Array.isArray(prevDetails) ? prevDetails : []).map(function (di) {
    return enrichDetailItemGl(Object.assign({}, di), akunName, { departemen: departemen, forceDeptRule: true });
  });
  const incList = Array.isArray(incomingExpanded) ? incomingExpanded : [];
  const matchedPrevIdx = new Set();
  const prevIdxByBid = new Map();
  result.forEach(function (di, idx) {
    const bid = String(di && di.budget_id || "").trim().toUpperCase();
    if (bid && bid !== "-" && !prevIdxByBid.has(bid)) {
      prevIdxByBid.set(bid, idx);
    }
  });

  const mergeFields = function (prevRow, incRow) {
    const merged = Object.assign({}, prevRow, incRow, {
      budget_id: prevRow.budget_id || incRow.budget_id || "",
      no_sumber: String(incRow.no_sumber || "").trim() || String(prevRow.no_sumber || "").trim(),
      purchasing_marked: prevRow.purchasing_marked ? true : incRow.purchasing_marked,
      purchasing_status: prevRow.purchasing_status || incRow.purchasing_status,
      purchasing_note: prevRow.purchasing_note || incRow.purchasing_note
    });
    return enrichDetailItemGl(merged, akunName, { departemen: departemen, forceDeptRule: true });
  };

  let updatedCount = 0;
  let addedCount = 0;
  const remainingIncoming = [];
  const actionsByIdx = new Array(incList.length);

  // Pass 1: Cocokkan berdasarkan ID Budget unik (paling akurat, tidak salah sasaran)
  incList.forEach(function (inc, incIdx) {
    const incBid = String(inc && inc.budget_id || "").trim().toUpperCase();
    if (incBid && incBid !== "-" && prevIdxByBid.has(incBid)) {
      const targetIdx = prevIdxByBid.get(incBid);
      if (!matchedPrevIdx.has(targetIdx)) {
        matchedPrevIdx.add(targetIdx);
        result[targetIdx] = mergeFields(result[targetIdx], inc);
        actionsByIdx[incIdx] = "update";
        updatedCount++;
        return;
      }
    }
    remainingIncoming.push({ inc: inc, incIdx: incIdx });
  });

  // Pass 2: Cocokkan berdasarkan (Nama Item, Bulan, Keterangan) lalu (Nama Item, Bulan) untuk template tanpa ID Budget
  const appended = [];
  remainingIncoming.forEach(function (entry) {
    const inc = entry.inc;
    const incIdx = entry.incIdx;
    const nName = normMatchKeyText(inc && inc.nama);
    const nBulan = normMatchKeyText(inc && inc.bulan);
    const nKet = normMatchKeyText(inc && inc.keterangan);

    let matchIdx = -1;
    for (let k = 0; k < result.length; k++) {
      if (matchedPrevIdx.has(k)) continue;
      if (normMatchKeyText(result[k].nama) === nName &&
          normMatchKeyText(result[k].bulan) === nBulan &&
          normMatchKeyText(result[k].keterangan) === nKet) {
        matchIdx = k;
        break;
      }
    }
    if (matchIdx < 0) {
      for (let k = 0; k < result.length; k++) {
        if (matchedPrevIdx.has(k)) continue;
        if (normMatchKeyText(result[k].nama) === nName &&
            normMatchKeyText(result[k].bulan) === nBulan) {
          matchIdx = k;
          break;
        }
      }
    }

    if (matchIdx >= 0) {
      matchedPrevIdx.add(matchIdx);
      result[matchIdx] = mergeFields(result[matchIdx], inc);
      actionsByIdx[incIdx] = "update";
      updatedCount++;
    } else {
      appended.push(enrichDetailItemGl(Object.assign({}, inc), akunName, { departemen: departemen, forceDeptRule: true }));
      actionsByIdx[incIdx] = "add";
      addedCount++;
    }
  });

  return {
    items: result.concat(appended),
    updated_count: updatedCount,
    added_count: addedCount,
    kept_count: result.length - updatedCount,
    actions: actionsByIdx
  };
}

function getMonthNumberStr(bulanVal) {
  const s = String(bulanVal || "").trim().toLowerCase();
  const idx = MONTH_KEYS.indexOf(s);
  if (idx >= 0) return String(idx + 1).padStart(2, "0");
  if (/^(0?[1-9]|1[0-2])$/.test(s)) return s.padStart(2, "0");
  return "";
}

function getMonthKeyFromAny(bulanVal) {
  const raw = String(bulanVal || "").trim().toLowerCase();
  if (!raw) return "";
  if (raw === "setiap_bulan" || raw === "01-12" || raw === "01–12") return "setiap_bulan";
  if (MONTH_KEYS.includes(raw)) return raw;
  const numMatch = raw.match(/^(?:0?([1-9])|(1[0-2]))(?:\b|\s*-)/);
  if (numMatch) {
    const mNum = Number(numMatch[1] || numMatch[2]);
    if (mNum >= 1 && mNum <= 12) return MONTH_KEYS[mNum - 1];
  }
  const idx = MONTH_LABELS.findIndex(function (lbl) { return lbl.toLowerCase() === raw; });
  if (idx >= 0) return MONTH_KEYS[idx];
  const aliasMap = { januari: "jan", februari: "feb", maret: "mar", april: "apr", agustus: "ags", aug: "ags", agu: "ags", may: "mei", oct: "okt", dec: "des", september: "sep", oktober: "okt", november: "nov", desember: "des" };
  return aliasMap[raw] || "";
}

function computeDetailLineTotalServer(di) {
  if (!di || typeof di !== "object") return 0;
  const qty = toNum(di.qty);
  const harga = toNum(di.harga);
  if (harga > 0 || (qty > 0 && toNum(di.total) === 0)) return qty * harga;
  if (qty === 0 && harga === 0) return toNum(di.total);
  return qty * harga;
}

function buildExistingBudgetIdSet(excludeSubId) {
  const used = new Set();
  let maxSeq = Number(settings.next_budget_seq) || 1;
  (submissions || []).forEach(function (sub) {
    const isExcluded = excludeSubId && sub && sub.id === excludeSubId;
    (sub && sub.items || []).forEach(function (it) {
      (it && it.detail_items || []).forEach(function (di) {
        const bid = String(di && di.budget_id || "").trim();
        if (bid) {
          if (!isExcluded) used.add(bid.toUpperCase());
          const m = bid.match(/^BG27-(\d+)$/i);
          if (m) maxSeq = Math.max(maxSeq, Number(m[1]) + 1);
        }
      });
    });
  });
  if (!Number.isFinite(settings.next_budget_seq) || settings.next_budget_seq < maxSeq) {
    settings.next_budget_seq = maxSeq;
  }
  return used;
}

function allocateBudgetId(usedSet) {
  let seq = Number(settings.next_budget_seq) || 1;
  while (true) {
    const candidate = "BG27-" + String(seq).padStart(5, "0");
    seq++;
    if (!usedSet || !usedSet.has(candidate)) {
      if (usedSet) usedSet.add(candidate);
      settings.next_budget_seq = seq;
      return candidate;
    }
  }
}

function ensureBudgetIdsOnSubmission(sub, globalUsedSet) {
  if (!sub || !Array.isArray(sub.items)) return { changed: false, settingsChanged: false };
  const used = globalUsedSet || buildExistingBudgetIdSet(sub.id);
  const prevSeq = Number(settings.next_budget_seq) || 1;
  let changed = false;
  sub.items.forEach(function (it) {
    if (!it || !Array.isArray(it.detail_items)) return;
    it.detail_items.forEach(function (di) {
      if (!di || typeof di !== "object") return;
      const cleanId = String(di.budget_id || "").trim();
      const upId = cleanId.toUpperCase();
      if (!cleanId || used.has(upId)) {
        di.budget_id = allocateBudgetId(used);
        changed = true;
      } else {
        used.add(upId);
        if (di.budget_id !== cleanId) {
          di.budget_id = cleanId;
          changed = true;
        }
      }
      if (di.no_sumber === undefined || di.no_sumber === null) {
        di.no_sumber = "";
        changed = true;
      } else {
        const cleanSrc = String(di.no_sumber).trim();
        if (di.no_sumber !== cleanSrc) {
          di.no_sumber = cleanSrc;
          changed = true;
        }
      }
    });
  });
  return { changed: changed, settingsChanged: (Number(settings.next_budget_seq) || 1) !== prevSeq };
}

const DEFAULT_KUESIONER_CLOSED_MESSAGE = "Waktu pengisian Kuesioner Budget 2027 sudah ditutup. Silakan hubungi tim Finance / Admin apabila memerlukan akses revisi.";

function ensureDeptAkunMap() {
  syncCustomAccountsIntoMaster();
  if (!settings.dept_akun_map || typeof settings.dept_akun_map !== "object") settings.dept_akun_map = {};
  settings.forecast_site_map = normalizeForecastSiteMapObj(settings.forecast_site_map);
  settings.compare_cogs_rp = normalizeCompareCogsRp(settings.compare_cogs_rp);
  settings.compare_cogs_updated_at = String(settings.compare_cogs_updated_at || "");
  settings.kuesioner_closed = !!settings.kuesioner_closed;
  settings.kuesioner_closed_message = String(settings.kuesioner_closed_message || DEFAULT_KUESIONER_CLOSED_MESSAGE).trim() || DEFAULT_KUESIONER_CLOSED_MESSAGE;
  settings.kuesioner_closed_at = settings.kuesioner_closed ? String(settings.kuesioner_closed_at || "") : "";
  if (!Number.isFinite(Number(settings.asset_threshold)) || Number(settings.asset_threshold) < 0) {
    settings.asset_threshold = DEFAULT_ASSET_THRESHOLD;
  } else {
    settings.asset_threshold = Number(settings.asset_threshold);
  }
  if (!Number.isFinite(Number(settings.depreciation_years)) || Number(settings.depreciation_years) <= 0) {
    settings.depreciation_years = DEFAULT_DEPRECIATION_YEARS;
  } else {
    settings.depreciation_years = Number(settings.depreciation_years);
  }
  const allAccountNames = AKUN.map(function(a){ return a.nama; });
  DEPT_LIST.forEach(function(dept){
    if (!Array.isArray(settings.dept_akun_map[dept])) {
      settings.dept_akun_map[dept] = allAccountNames.slice();
    } else {
      settings.dept_akun_map[dept] = settings.dept_akun_map[dept].filter(function(name){ return allAccountNames.includes(name); });
    }
  });
}
ensureDeptAkunMap();
function saveSettings() {
  dbCacheTimestamps.settings = Date.now();
  if (db.isRemote) {
    return db.saveSettings(settings);
  }
  fs.writeFileSync(SETTINGS_FILE, JSON.stringify(settings, null, 2), "utf8");
}

function repairLocalSubmissionsOnBootIfNeeded() {
  if (db.isRemote) return;
  let submissionsModified = false;
  let settingsModified = false;
  const nowIso = new Date().toISOString();

  if (!settings.peralatan_dept_rule_v1) {
    submissions.forEach(function (sub) {
      if (repairSubmissionPeralatanKerja(sub)) {
        sub.updated_at = nowIso;
        submissionsModified = true;
      }
    });
    settings.peralatan_dept_rule_v1 = true;
    settingsModified = true;
  }

  buildExistingBudgetIdSet();
  const usedIds = new Set();
  submissions.forEach(function (sub) {
    const res = ensureBudgetIdsOnSubmission(sub, usedIds);
    if (res.changed) submissionsModified = true;
    if (res.settingsChanged) settingsModified = true;
  });

  if (submissionsModified) saveSubmissions();
  if (settingsModified) {
    try { saveSettings(); } catch (_e) {}
  }
}

const dbCacheTimestamps = { settings: 0, submissions: 0, audits: 0, forecast: 0 };
const dbInFlight = { settings: null, submissions: null, audits: null, forecast: null };
let settingsSeededRemote = false;

// ---------- Multicompany (GMI & GIS), data TERPISAH ----------
// State di bawah ini (settings, submissions, audit, forecast, master akun/GL, riwayat) adalah variabel
// global modul. Agar tiap company punya data sendiri tanpa menulis ulang ratusan referensi, state
// ditukar (swap) per request ke company milik user, dan request /api/* diproses SATU PER SATU
// (lock) sampai response selesai. Tanpa lock, request GMI dan GIS yang bersamaan akan saling
// menimpa state. Company selalu diambil dari sesi user (profiles.company), tidak pernah dari input klien.
const COMPANIES = {
  GMI: { code: "GMI", name: "PT. Garuda Mart Indonesia", short: "GMI" },
  GIS: { code: "GIS", name: "PT. Global Inti Sejati", short: "GIS" }
};
const COMPANY_LOCK_MAX_MS = 180000; // pengaman bila handler tidak pernah menutup response

function getCompanyInfo(code) {
  return COMPANIES[code || activeCompanyCode] || COMPANIES.GMI;
}

// State awal yang dimuat dari file saat boot (data_akun.json, riwayat, forecast, settings.json) = milik GMI.
let activeCompanyCode = "GMI";
const companyStateStash = {};

function createEmptyCompanyState() {
  return {
    settings: {
      departemen: [],
      proyek: [],
      dept_proyek_map: {},
      dept_akun_map: {},
      active_combinations: [],
      forecast_site_map: {},
      dept_alias_map: {},
      admin_password_enabled: false,
      asset_threshold: DEFAULT_ASSET_THRESHOLD,
      depreciation_years: DEFAULT_DEPRECIATION_YEARS,
      compare_cogs_rp: 0,
      compare_cogs_updated_at: ""
    },
    DEPT_LIST: [],
    PROYEK_LIST: [],
    AKUN: [],
    GL_MASTER: {
      source: "",
      tipe_akun_list: ["Harga Pokok Penjualan", "Beban", "Beban lain-lain", "Pendapatan lain"],
      tipe_pihak_list: ["Pemasok", "Pelanggan", "Internal / Karyawan", "Lainnya"],
      accounts: [],
      pihak_list: []
    },
    TRANSACTIONS_2026: [],
    defaultForecastSeed: null,
    forecastOverride: null,
    submissions: [],
    globalPriceAudit: [],
    splitAudit: [],
    moveAudit: [],
    glSyncAudit: [],
    purchasingAudit: [],
    noSumberAudit: [],
    dbCacheTimestamps: { settings: 0, submissions: 0, audits: 0, forecast: 0 },
    settingsSeededRemote: false
  };
}

function captureCompanyState() {
  return {
    settings: settings,
    DEPT_LIST: DEPT_LIST,
    PROYEK_LIST: PROYEK_LIST,
    AKUN: AKUN,
    GL_MASTER: GL_MASTER,
    TRANSACTIONS_2026: TRANSACTIONS_2026,
    defaultForecastSeed: defaultForecastSeed,
    forecastOverride: forecastOverride,
    submissions: submissions,
    globalPriceAudit: globalPriceAudit,
    splitAudit: splitAudit,
    moveAudit: moveAudit,
    glSyncAudit: glSyncAudit,
    purchasingAudit: purchasingAudit,
    noSumberAudit: noSumberAudit,
    dbCacheTimestamps: Object.assign({}, dbCacheTimestamps),
    settingsSeededRemote: settingsSeededRemote
  };
}

function restoreCompanyState(st) {
  settings = st.settings;
  DEPT_LIST = st.DEPT_LIST;
  PROYEK_LIST = st.PROYEK_LIST;
  AKUN = st.AKUN;
  GL_MASTER = st.GL_MASTER;
  TRANSACTIONS_2026 = st.TRANSACTIONS_2026;
  defaultForecastSeed = st.defaultForecastSeed;
  forecastOverride = st.forecastOverride;
  submissions = st.submissions;
  globalPriceAudit = st.globalPriceAudit;
  splitAudit = st.splitAudit;
  moveAudit = st.moveAudit;
  glSyncAudit = st.glSyncAudit;
  purchasingAudit = st.purchasingAudit;
  noSumberAudit = st.noSumberAudit;
  Object.assign(dbCacheTimestamps, st.dbCacheTimestamps);
  settingsSeededRemote = st.settingsSeededRemote;
  dbInFlight.settings = dbInFlight.submissions = dbInFlight.audits = dbInFlight.forecast = null;
}

// Hanya dipanggil di dalam lock (runWithCompany).
function activateCompany(code) {
  if (!COMPANIES[code]) throw new Error("Company tidak didukung: " + String(code || "(kosong)"));
  if (activeCompanyCode === code && db.getCompany && db.getCompany() === code) return;
  if (activeCompanyCode !== code) {
    companyStateStash[activeCompanyCode] = captureCompanyState();
    restoreCompanyState(companyStateStash[code] || createEmptyCompanyState());
    activeCompanyCode = code;
  }
  db.setCompany(code);
}

let companyLockTail = Promise.resolve();
function runWithCompany(code, res, fn) {
  const prev = companyLockTail;
  let release;
  companyLockTail = new Promise(function (resolve) { release = resolve; });
  return prev.then(async function () {
    let released = false;
    let timer = null;
    const done = function () {
      if (released) return;
      released = true;
      if (timer) clearTimeout(timer);
      release();
    };
    timer = setTimeout(done, COMPANY_LOCK_MAX_MS);
    // Lock dilepas saat handler menutup response (res.end), termasuk handler yang membaca body
    // lewat callback req.on("end") dan klien yang sudah memutus koneksi.
    const origEnd = res.end;
    res.end = function () {
      try { return origEnd.apply(this, arguments); } finally { done(); }
    };
    try {
      activateCompany(code);
      await fn();
    } catch (e) {
      done();
      throw e;
    }
  });
}

function getRequiredDbScopes(url, method) {
  if (!url.startsWith("/api/") || url === "/api/transactions-2026") {
    return null;
  }
  if (
    url === "/api/departemen" ||
    url === "/api/proyek" ||
    url === "/api/akun" ||
    url === "/api/gl-master" ||
    url === "/api/gl-master/custom" ||
    url === "/api/security" ||
    url === "/api/kuesioner/access-status" ||
    url === "/api/kuesioner/admin-unlock" ||
    url === "/api/settings" ||
    (url.startsWith("/api/settings/") && url !== "/api/settings/departemen/rename" && url !== "/api/settings/asset-depreciation")
  ) {
    return { settings: true, submissions: false, audits: false, forecast: false };
  }
  if (url.startsWith("/api/forecast")) {
    return { settings: true, submissions: false, audits: false, forecast: true };
  }
  if (url.startsWith("/api/compare")) {
    return { settings: true, submissions: true, audits: false, forecast: true };
  }
  if (url === "/api/backup-all" || url === "/api/restore-all") {
    return { settings: true, submissions: true, audits: true, forecast: true };
  }
  const needsAudits =
    url.includes("history") ||
    url.includes("undo") ||
    url === "/api/settings/departemen/rename" ||
    url.startsWith("/api/detail-items/global-price") ||
    url === "/api/submissions/split" ||
    url === "/api/submissions/move-account" ||
    url === "/api/submissions/move-department" ||
    url === "/api/kuesioner/move-department" ||
    url === "/api/kuesioner/move-all-department" ||
    url === "/api/submissions/purchasing-update" ||
    url === "/api/submissions/no-sumber-update" ||
    url === "/api/submissions/no-sumber-import-excel" ||
    url === "/api/submissions/sync-gl-fields";
  return { settings: true, submissions: true, audits: needsAudits, forecast: false };
}

async function loadSettingsRemote(forceFresh) {
  const now = Date.now();
  if (!forceFresh && dbCacheTimestamps.settings > 0 && (now - dbCacheTimestamps.settings) < 3500) return;
  if (dbInFlight.settings) return dbInFlight.settings;
  dbInFlight.settings = (async function () {
    const loaded = !settingsSeededRemote
      ? await db.ensureSettingsSeeded(settings)
      : await db.loadSettings();
    settingsSeededRemote = true;
    if (loaded && typeof loaded === "object") {
      settings = loaded;
      if (Array.isArray(settings.departemen)) DEPT_LIST = settings.departemen.slice();
      if (Array.isArray(settings.proyek)) PROYEK_LIST = settings.proyek.slice();
    }
    ensureDeptAkunMap();
    dbCacheTimestamps.settings = Date.now();
  })().finally(function () { dbInFlight.settings = null; });
  return dbInFlight.settings;
}

async function loadSubmissionsRemote(forceFresh) {
  const now = Date.now();
  if (!forceFresh && dbCacheTimestamps.submissions > 0 && (now - dbCacheTimestamps.submissions) < 1500) return;
  if (dbInFlight.submissions) return dbInFlight.submissions;
  dbInFlight.submissions = (async function () {
    submissions = await db.loadSubmissions();
    let pgSettingsChanged = false;
    buildExistingBudgetIdSet();
    const usedIds = new Set();
    const changedToSave = [];
    if (!settings.peralatan_dept_rule_v1) {
      const nowIso = new Date().toISOString();
      for (let i = 0; i < submissions.length; i++) {
        if (repairSubmissionPeralatanKerja(submissions[i])) {
          submissions[i].updated_at = nowIso;
          changedToSave.push(submissions[i]);
        }
      }
      settings.peralatan_dept_rule_v1 = true;
      pgSettingsChanged = true;
    }
    for (let i = 0; i < submissions.length; i++) {
      const res = ensureBudgetIdsOnSubmission(submissions[i], usedIds);
      if (res.changed && !changedToSave.includes(submissions[i])) {
        changedToSave.push(submissions[i]);
      }
      if (res.settingsChanged) pgSettingsChanged = true;
    }
    if (changedToSave.length > 0) {
      await db.upsertSubmissions(changedToSave, "id");
    }
    if (pgSettingsChanged) {
      await db.saveSettings(settings);
      dbCacheTimestamps.settings = Date.now();
    }
    dbCacheTimestamps.submissions = Date.now();
  })().finally(function () { dbInFlight.submissions = null; });
  return dbInFlight.submissions;
}

async function loadAuditsRemote(forceFresh) {
  const now = Date.now();
  if (!forceFresh && dbCacheTimestamps.audits > 0 && (now - dbCacheTimestamps.audits) < 3500) return;
  if (dbInFlight.audits) return dbInFlight.audits;
  dbInFlight.audits = (async function () {
    const res = await Promise.all([
      db.loadAuditTable(AUDIT_TABLES.price, 50),
      db.loadAuditTable(AUDIT_TABLES.split, 50),
      db.loadAuditTable(AUDIT_TABLES.move, 50),
      db.loadAuditTable(AUDIT_TABLES.gl_sync, 30),
      db.loadAuditTable(AUDIT_TABLES.purchasing, 30),
      db.loadAuditTable(AUDIT_TABLES.no_sumber, 30)
    ]);
    globalPriceAudit = res[0];
    splitAudit = res[1];
    moveAudit = res[2];
    glSyncAudit = res[3];
    purchasingAudit = res[4];
    noSumberAudit = res[5];
    dbCacheTimestamps.audits = Date.now();
  })().finally(function () { dbInFlight.audits = null; });
  return dbInFlight.audits;
}

async function loadForecastRemote(forceFresh) {
  const now = Date.now();
  if (!forceFresh && dbCacheTimestamps.forecast > 0 && (now - dbCacheTimestamps.forecast) < 5000) return;
  if (dbInFlight.forecast) return dbInFlight.forecast;
  dbInFlight.forecast = (async function () {
    forecastOverride = await db.loadForecast();
    dbCacheTimestamps.forecast = Date.now();
  })().finally(function () { dbInFlight.forecast = null; });
  return dbInFlight.forecast;
}

async function loadDatabaseState(scopes, forceFresh) {
  if (!db.isRemote) return;
  const sc = scopes || { settings: true, submissions: true, audits: true, forecast: true };
  if (sc.settings || sc.submissions) {
    await loadSettingsRemote(forceFresh);
  }
  const tasks = [];
  if (sc.submissions) tasks.push(loadSubmissionsRemote(forceFresh));
  if (sc.audits) tasks.push(loadAuditsRemote(forceFresh));
  if (sc.forecast) tasks.push(loadForecastRemote(forceFresh));
  if (tasks.length > 0) await Promise.all(tasks);
}

async function saveSubmission(record) {
  if (db.isRemote) {
    await db.upsertSubmissions([record], "departemen,proyek");
    dbCacheTimestamps.submissions = Date.now();
    return;
  }
  submissions.push(record);
  saveSubmissions();
}

async function updateSubmission(record) {
  if (db.isRemote) {
    await db.upsertSubmissions([record], "departemen,proyek");
    dbCacheTimestamps.submissions = Date.now();
    return;
  }
  const index = submissions.findIndex(function (submission) {
    return submission.departemen === record.departemen && submission.proyek === record.proyek;
  });
  if (index === -1) return saveSubmission(record);
  submissions[index] = record;
  saveSubmissions();
}

function updateGlobalPriceInSubmission(submission, criteria, newPrice, appliedAt) {
  const updated = JSON.parse(JSON.stringify(submission));
  let matchedItems = 0;
  let changedItems = 0;
  let beforeTotal = 0;
  let afterTotal = 0;
  updated.items.forEach(function (budgetItem) {
    if (budgetItem.skipped || budgetItem.akun !== criteria.akun || !Array.isArray(budgetItem.detail_items)) return;
    const updatedDetails = [];
    budgetItem.detail_items.forEach(function (detail) {
      const matches = String(detail.nama || "").trim().toLocaleLowerCase("id-ID") === criteria.nama &&
        String(detail.keterangan || "").trim().toLocaleLowerCase("id-ID") === criteria.keterangan &&
        String(detail.satuan || "").trim().toLocaleLowerCase("id-ID") === criteria.satuan;
      if (!matches) {
        updatedDetails.push(detail);
        return;
      }
      matchedItems++;
      const quantity = toNum(detail.qty);
      const previousPrice = toNum(detail.harga);
      const requestedMonths = detail.bulan === "setiap_bulan" ? MONTH_KEYS : [detail.bulan];
      const months = requestedMonths.filter(function (month) { return MONTH_KEYS.includes(month); });
      if (months.length === 0) {
        updatedDetails.push(detail);
        matchedItems--;
        return;
      }
      const previousLineTotal = toNum(detail.total) || quantity * previousPrice;
      const nextLineTotal = quantity * newPrice;
      beforeTotal += previousLineTotal * months.length;
      afterTotal += nextLineTotal * months.length;
      if (previousPrice === newPrice) {
        updatedDetails.push(detail);
        return;
      }
      changedItems++;
      months.forEach(function (month) {
        const monthIndex = MONTH_KEYS.indexOf(month);
        if (monthIndex < 0) return;
        budgetItem[month] = toNum(budgetItem[month]) + nextLineTotal - previousLineTotal;
        updatedDetails.push(Object.assign({}, detail, {
          bulan: month,
          harga: newPrice,
          total: nextLineTotal
        }));
      });
    });
    budgetItem.detail_items = updatedDetails;
    budgetItem.total = MONTH_KEYS.reduce(function (sum, month) { return sum + toNum(budgetItem[month]); }, 0);
  });
  if (changedItems > 0) {
    updated.total_tahunan = updated.items.reduce(function (sum, item) { return sum + (item.skipped ? 0 : toNum(item.total)); }, 0);
    updated.updated_at = appliedAt;
  }
  return { updated: updated, matched_items: matchedItems, changed_items: changedItems, before_total: beforeTotal, after_total: afterTotal };
}

function hashAdminPassword(password) {
  const salt = crypto.randomBytes(16).toString("hex");
  const hash = crypto.scryptSync(password, salt, 64).toString("hex");
  return salt + ":" + hash;
}

function verifyAdminPassword(password, storedHash) {
  const parts = String(storedHash || "").split(":");
  if (parts.length !== 2) return false;
  const expected = Buffer.from(parts[1], "hex");
  const actual = crypto.scryptSync(password, parts[0], 64);
  return expected.length === actual.length && crypto.timingSafeEqual(expected, actual);
}

function parseCookies(cookieHeader) {
  const list = {};
  if (!cookieHeader) return list;
  cookieHeader.split(";").forEach(function (cookie) {
    const parts = cookie.split("=");
    const name = (parts.shift() || "").trim();
    if (name) {
      list[name] = decodeURIComponent(parts.join("=").trim());
    }
  });
  return list;
}

function getSessionUser(req) {
  // 1. Cek dari cookie browser budget_session
  const cookies = parseCookies(req && req.headers && req.headers.cookie);
  if (cookies.budget_session) {
    const user = db.verifySessionToken(cookies.budget_session);
    if (user) return user;
  }
  // 2. Cek dari header Authorization: Bearer <token>
  const authHeader = (req && req.headers && req.headers.authorization) || "";
  const match = authHeader.match(/^Bearer\s+(.+)$/i);
  if (match) {
    const user = db.verifySessionToken(match[1]);
    if (user) return user;
  }
  return null;
}

// Pesan untuk user saat sesinya ditolak (tidak boleh logout diam-diam).
const SESSION_REJECT_MESSAGES = {
  expired: "Sesi login Anda sudah berakhir. Silakan login kembali.",
  company_unsupported: "Sesi Budget tidak memiliki company yang valid. Silakan buka kembali menu Budget GMI / GIS dari Smart BARA.",
  invalid: "Sesi login tidak valid. Silakan login kembali."
};

// Mengembalikan { reason, message } bila request membawa token sesi yang ditolak; null bila tidak ada token / valid.
function getSessionRejection(req) {
  const cookies = parseCookies(req && req.headers && req.headers.cookie);
  let token = cookies.budget_session || "";
  if (!token) {
    const m = String((req && req.headers && req.headers.authorization) || "").match(/^Bearer\s+(.+)$/i);
    if (m) token = m[1];
  }
  if (!token) return null;
  const reason = db.diagnoseSessionToken(token);
  return reason ? { reason: reason, message: SESSION_REJECT_MESSAGES[reason] || SESSION_REJECT_MESSAGES.invalid } : null;
}

// Hapus cookie sesi yang ditolak (user diarahkan ulang lewat gerbang SSO Smart BARA).
function rejectSessionCookies(res, _rej) {
  res.setHeader("Set-Cookie", "budget_session=; Path=/; Max-Age=0; HttpOnly; SameSite=Lax");
}

// Gerbang SSO di Smart BARA (path absolut di domain yang sama: bara.lourdes.cloud).
const SSO_GATE_PATH = "/budget-gate.html";

// Tolak login-CSRF: bila browser mengirim Origin, host-nya harus sama dengan host yang diminta
// (lewat proxy BARA: header x-bara-host). Request tanpa Origin (bukan browser) tetap butuh token valid.
function isSameOriginRequest(req) {
  const origin = req.headers && req.headers.origin;
  if (!origin) return true;
  let originHost = "";
  try { originHost = new URL(origin).host; } catch (_) { return false; }
  // x-bara-host: diset proxy Smart BARA. Browser lintas-situs tidak bisa mengirim header ini tanpa lolos preflight CORS.
  const host = String((req.headers["x-bara-host"] || req.headers["x-forwarded-host"] || req.headers.host || "")).split(",")[0].trim();
  return !!host && originHost === host;
}

function setSessionCookie(res, token) {
  const maxAge = 7 * 24 * 60 * 60; // 7 hari
  res.setHeader("Set-Cookie", "budget_session=" + encodeURIComponent(token) + "; Path=/; Max-Age=" + maxAge + "; HttpOnly; SameSite=Lax");
}

function clearSessionCookie(res) {
  res.setHeader("Set-Cookie", "budget_session=; Path=/; Max-Age=0; HttpOnly; SameSite=Lax");
}

function hasClosedKuesionerAdminAccess(req) {
  return !!(req && req.user && req.user.role === "admin");
}

// Otorisasi berbasis SSO Lourdes: admin & editor boleh mengubah pengisian yang sudah tersimpan.
// (Pengganti Basic Auth / password admin lama yang sudah dihapus.)
function isAdminAuthorized(req) {
  return !!(req && req.user && (req.user.role === "admin" || req.user.role === "editor"));
}

// Basic Auth sudah dihapus; dipertahankan agar endpoint admin-unlock lama tidak melempar error.
function extractBasicAuthPassword() {
  return "";
}

function denyIfKuesionerClosed(req, res) {
  if (!settings.kuesioner_closed) return false;
  if (hasClosedKuesionerAdminAccess(req)) return false;
  const msg = String(settings.kuesioner_closed_message || DEFAULT_KUESIONER_CLOSED_MESSAGE).trim() || DEFAULT_KUESIONER_CLOSED_MESSAGE;
  res.writeHead(403, { "Content-Type": "application/json" });
  res.end(JSON.stringify({
    error: msg,
    kuesioner_closed: true,
    closed_at: settings.kuesioner_closed_at || ""
  }));
  return true;
}

function denyAdminRequest(req, res, url) {
  const adminOnlyEndpoint =
    (url.startsWith("/api/settings") && req.method !== "GET") ||
    url === "/api/backup-all" || url === "/api/restore-all" ||
    url === "/api/submissions/delete" ||
    url.startsWith("/api/submissions/split") ||
    url.startsWith("/api/submissions/move") ||
    url.startsWith("/api/kuesioner/move-department") ||
    url === "/api/kuesioner/move-all-department" ||
    url.startsWith("/api/submissions/purchasing") ||
    url.startsWith("/api/submissions/no-sumber") ||
    url.startsWith("/api/submissions/sync-gl") ||
    url === "/api/submissions/update-item-gl" ||
    (url.startsWith("/api/forecast") && req.method !== "GET") ||
    (url.startsWith("/api/detail-items/global-price") && req.method !== "GET") ||
    (url.startsWith("/api/gl-master") && req.method !== "GET") ||
    (url === "/api/security" && req.method !== "GET");

  if (!adminOnlyEndpoint) return false;
  if (!req.user || req.user.role !== "admin") {
    res.writeHead(403, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ error: "Akses ditolak. Tindakan ini memerlukan role Admin." }));
    return true;
  }
  return false;
}

// =====================================================================
// Approval BOD (2026-12-01): satu approval mengunci data Budget GMI + GIS sekaligus.
// - Approver = akun department BOD (dicek dari public.profiles, bukan dari token sesi).
// - Saat approve, BOD membuat password master (hash scrypt di budget.budget_approval).
// - Selama terkunci, SETIAP request yang mengubah data wajib membawa header
//   X-Budget-Master-Password (encodeURIComponent). Tanpa / salah -> 423, body tidak diproses.
// - Baca, analisa, export, dan unduh backup tetap bebas.
// State di bawah sengaja global (bukan per company): approval berlaku lintas company.
// =====================================================================
const APPROVAL_PASSWORD_HEADER = "x-budget-master-password";
const APPROVER_DEPARTMENT_CODE = "BOD";
const APPROVAL_MIN_PASSWORD = 8;
const APPROVAL_MAX_FAILS = 5;
const APPROVAL_BLOCK_MS = 10 * 60 * 1000;
// POST yang hanya membaca/menghasilkan file (tidak mengubah data) -> tetap boleh saat terkunci.
const APPROVAL_READONLY_POSTS = new Set([
  "/api/backup-all",
  "/api/export-kuesioner-excel",
  "/api/compare/export-excel",
  "/api/kuesioner/export-excel",
  "/api/converter/lookup-prices",
  "/api/kuesioner/admin-unlock"
]);
const approvalFailures = new Map(); // user_id -> { count, blocked_until }

// Fail-closed: semua non-GET di /api/ dianggap mengubah data kecuali yang terdaftar baca-saja.
function isBudgetDataMutation(url, method) {
  if (!url.startsWith("/api/")) return false;
  const m = String(method || "GET").toUpperCase();
  if (m === "GET" || m === "HEAD" || m === "OPTIONS") return false;
  if (url.startsWith("/api/auth/") || url.startsWith("/api/approval/") || url.startsWith("/api/bara/")) return false;
  return !APPROVAL_READONLY_POSTS.has(url);
}

function approvalUserName(user) {
  return String((user && (user.full_name || user.email)) || "").trim() || "(tanpa nama)";
}

function sendJson(res, status, obj) {
  res.writeHead(status, { "Content-Type": "application/json" });
  res.end(JSON.stringify(obj));
}

function readJsonBody(req, maxBytes) {
  return new Promise(function (resolve, reject) {
    let body = "";
    let tooLarge = false;
    req.on("data", function (c) {
      if (tooLarge) return;
      body += c;
      if (body.length > (maxBytes || 32 * 1024)) { tooLarge = true; reject(new Error("Body terlalu besar")); }
    });
    req.on("end", function () {
      if (tooLarge) return;
      try { resolve(JSON.parse(body || "{}")); } catch (_) { resolve({}); }
    });
    req.on("error", reject);
  });
}

function getApprovalBlock(userId) {
  const f = approvalFailures.get(userId);
  if (f && f.blocked_until && f.blocked_until > Date.now()) return f.blocked_until;
  return 0;
}

function recordApprovalFailure(userId) {
  const f = approvalFailures.get(userId) || { count: 0, blocked_until: 0 };
  if (f.blocked_until && f.blocked_until <= Date.now()) { f.count = 0; f.blocked_until = 0; }
  f.count += 1;
  if (f.count >= APPROVAL_MAX_FAILS) f.blocked_until = Date.now() + APPROVAL_BLOCK_MS;
  approvalFailures.set(userId, f);
  return f;
}

function approvalBlockedMessage(until) {
  const mins = Math.max(1, Math.ceil((until - Date.now()) / 60000));
  return "Terlalu banyak percobaan password master yang salah. Coba lagi dalam " + mins + " menit.";
}

async function isApproverUser(user) {
  if (!user || !user.id) return false;
  try {
    return (await db.getProfileDepartmentCode(user.id)) === APPROVER_DEPARTMENT_CODE;
  } catch (e) {
    console.error("[approval] gagal cek departemen:", e && e.message);
    return false;
  }
}

// Penjaga perubahan data. true = request sudah dibalas (ditolak).
async function denyIfApprovalLocked(req, res, url) {
  if (!req.user || !isBudgetDataMutation(url, req.method)) return false;
  let approval;
  try {
    approval = await db.loadApproval();
  } catch (e) {
    // Status approval tidak bisa dipastikan: tolak perubahan (fail-closed).
    console.error("[approval] gagal memuat status:", e && e.message);
    req.resume();
    sendJson(res, 503, { error: "Status approval Budget tidak dapat diperiksa. Coba lagi sebentar." });
    return true;
  }
  if (!approval || !approval.is_locked) return false;

  const lockedInfo = {
    approval_locked: true,
    approved_by_name: approval.approved_by_name || "",
    approved_at: approval.approved_at || ""
  };
  const userId = req.user.id;
  const blockedUntil = getApprovalBlock(userId);
  if (blockedUntil) {
    req.resume();
    sendJson(res, 423, Object.assign({ error: approvalBlockedMessage(blockedUntil), reason: "too_many_attempts" }, lockedInfo));
    return true;
  }
  let pw = "";
  try { pw = decodeURIComponent(String(req.headers[APPROVAL_PASSWORD_HEADER] || "")); } catch (_) { pw = ""; }
  if (!pw) {
    req.resume();
    sendJson(res, 423, Object.assign({
      error: "Budget 2027 sudah disetujui BOD dan terkunci. Perubahan data memerlukan password master.",
      reason: "password_required"
    }, lockedInfo));
    return true;
  }
  const detail = req.method + " " + url;
  if (!verifyAdminPassword(pw, approval.password_hash)) {
    const f = recordApprovalFailure(userId);
    try {
      await db.addApprovalLog({ action: "wrong_password", user_id: userId, user_name: approvalUserName(req.user), company_code: req.user.company, detail: detail });
    } catch (e) { console.error("[approval] gagal mencatat log:", e && e.message); }
    req.resume();
    const blocked = f.blocked_until && f.blocked_until > Date.now();
    sendJson(res, 423, Object.assign({
      error: blocked ? approvalBlockedMessage(f.blocked_until) : "Password master salah.",
      reason: blocked ? "too_many_attempts" : "wrong_password"
    }, lockedInfo));
    return true;
  }
  approvalFailures.delete(userId);
  try {
    await db.addApprovalLog({ action: "edit", user_id: userId, user_name: approvalUserName(req.user), company_code: req.user.company, detail: detail });
  } catch (e) {
    // Perubahan saat terkunci wajib tercatat: tanpa log, tolak.
    console.error("[approval] gagal mencatat log edit:", e && e.message);
    req.resume();
    sendJson(res, 503, { error: "Gagal mencatat riwayat perubahan. Perubahan dibatalkan, coba lagi." });
    return true;
  }
  console.log("[APPROVAL] perubahan dengan password master: " + approvalUserName(req.user) + " (" + req.user.company + ") " + detail);
  return false;
}

// --- Keputusan approval (dipakai endpoint token Smart BARA /api/bara/approval/*) ---
// Status: pending | approved (is_locked, password master) | rejected (tidak mengunci).
// approved_by* / approved_at = pembuat & waktu keputusan terakhir (juga untuk reject).
function approvalStatusOf(approval) {
  if (!approval) return "pending";
  if (approval.is_locked) return "approved";
  return approval.status === "rejected" ? "rejected" : "pending";
}

function approvalPublicState(approval, canApprove) {
  const status = approvalStatusOf(approval);
  const decided = status !== "pending";
  return {
    status: status,
    locked: status === "approved",
    decided_by_name: decided ? (approval.approved_by_name || "") : "",
    decided_at: decided ? (approval.approved_at || "") : "",
    note: decided ? (approval.note || "") : "",
    // Nama lama dipakai banner aplikasi Budget.
    approved_by_name: status === "approved" ? (approval.approved_by_name || "") : "",
    approved_at: status === "approved" ? (approval.approved_at || "") : "",
    can_approve: !!canApprove
  };
}

// user: { id, full_name, email, department_code }. Hasil: { status, body }.
async function decideApproval(action, user, d) {
  if (!user || user.department_code !== APPROVER_DEPARTMENT_CODE) {
    return { status: 403, body: { error: "Hanya akun departemen Boards of Director (BOD) yang dapat memutuskan approval Budget." } };
  }
  const blockedUntil = getApprovalBlock(user.id);
  if (blockedUntil) return { status: 429, body: { error: approvalBlockedMessage(blockedUntil) } };

  const approval = await db.loadApproval();
  const current = approvalStatusOf(approval);
  const name = approvalUserName(user);
  const note = String(d.note || "").trim().slice(0, 500);
  const password = String(d.password || "");
  const now = new Date().toISOString();
  const log = function (act, detail) {
    return db.addApprovalLog({ action: act, user_id: user.id, user_name: name, company_code: "GMI+GIS", detail: detail || null });
  };

  if (action === "approve") {
    if (current === "approved") return { status: 409, body: { error: "Budget sudah disetujui dan terkunci." } };
    if (password.length < APPROVAL_MIN_PASSWORD) return { status: 400, body: { error: "Password master minimal " + APPROVAL_MIN_PASSWORD + " karakter." } };
    if (password !== String(d.password_confirm || "")) return { status: 400, body: { error: "Konfirmasi password master tidak sama." } };
    await db.saveApproval({ status: "approved", is_locked: true, approved_by: user.id, approved_by_name: name, approved_at: now, password_hash: hashAdminPassword(password), note: note || null });
    await log("approve", note);
    console.log("[APPROVAL] Budget GMI+GIS disetujui & dikunci oleh " + name);
  } else if (action === "reject") {
    if (current !== "pending") return { status: 409, body: { error: current === "approved" ? "Budget sudah disetujui. Batalkan approval dulu (butuh password master)." : "Budget sudah ditolak." } };
    if (!note) return { status: 400, body: { error: "Alasan penolakan wajib diisi." } };
    await db.saveApproval({ status: "rejected", is_locked: false, approved_by: user.id, approved_by_name: name, approved_at: now, password_hash: null, note: note });
    await log("reject", note);
    console.log("[APPROVAL] Budget GMI+GIS ditolak oleh " + name);
  } else if (action === "revoke") {
    if (current === "pending") return { status: 409, body: { error: "Belum ada keputusan approval untuk dibatalkan." } };
    if (current === "approved") {
      // Membuka kunci wajib password master (hanya diketahui BOD yang menyetujui).
      if (!password || !verifyAdminPassword(password, approval.password_hash)) {
        const f = recordApprovalFailure(user.id);
        await log("wrong_password", "batalkan approval").catch(function () {});
        const blocked = f.blocked_until && f.blocked_until > Date.now();
        return { status: 403, body: { error: blocked ? approvalBlockedMessage(f.blocked_until) : "Password master salah." } };
      }
      approvalFailures.delete(user.id);
    }
    await db.saveApproval({ status: "pending", is_locked: false, password_hash: null, note: null });
    await log("revoke", (current === "approved" ? "Batalkan approval" : "Batalkan penolakan") + (note ? ": " + note : ""));
    console.log("[APPROVAL] keputusan Budget GMI+GIS (" + current + ") dibatalkan oleh " + name);
  } else {
    return { status: 404, body: { error: "Aksi approval tidak dikenal." } };
  }
  return { status: 200, body: Object.assign({ ok: true }, approvalPublicState(await db.loadApproval(), true)) };
}

// Endpoint /api/approval/* (sesi cookie aplikasi Budget): hanya status & riwayat.
// Keputusan approve/reject/batal dibuat dari card Approval Dashboard Smart BARA. true = sudah dibalas.
async function handleApprovalApi(req, res, url) {
  if (!url.startsWith("/api/approval/")) return false;
  const user = req.user;

  if (url === "/api/approval/status" && req.method === "GET") {
    sendJson(res, 200, approvalPublicState(await db.loadApproval(), await isApproverUser(user)));
    return true;
  }

  if (url === "/api/approval/log" && req.method === "GET") {
    sendJson(res, 200, { log: await db.listApprovalLog(200) });
    return true;
  }

  req.resume();
  sendJson(res, 410, { error: "Approval Budget sekarang diputuskan dari card Approval di Dashboard Smart BARA." });
  return true;
}

// POST /api/bara/approval/{status|approve|reject|revoke} dengan access token Smart BARA (tanpa sesi Budget).
// status: semua staf aktif; keputusan: hanya akun department BOD.
function handleBaraApproval(req, res, rawUrl) {
  res.setHeader("X-Frame-Options", "DENY");
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("X-Robots-Tag", "noindex, nofollow");
  res.setHeader("Cache-Control", "no-store");
  const action = rawUrl.slice("/api/bara/approval/".length);
  if (!isSameOriginRequest(req)) { req.resume(); sendJson(res, 403, { error: "Permintaan ditolak (origin tidak sah)." }); return Promise.resolve(); }
  return (async function () {
    let d;
    try { d = await readJsonBody(req); } catch (_) { if (!res.writableEnded) sendJson(res, 413, { error: "Permintaan terlalu besar." }); return; }
    try {
      const auth = await db.verifyStaffToken(d.access_token);
      if (!auth.ok) return sendJson(res, auth.status || 401, { error: auth.error });
      const user = auth.user;
      const isBod = user.department_code === APPROVER_DEPARTMENT_CODE;
      if (action === "status") {
        return sendJson(res, 200, Object.assign(approvalPublicState(await db.loadApproval(), isBod), { log: await db.listApprovalLog(50) }));
      }
      const result = await decideApproval(action, user, d);
      if (result.status === 200) result.body.log = await db.listApprovalLog(50);
      return sendJson(res, result.status, result.body);
    } catch (e) {
      console.error("[bara approval]", e && e.stack || e);
      if (!res.writableEnded) sendJson(res, 500, { error: "Gagal memproses approval Budget." });
    }
  })();
}

const MONTH_KEYS = ["jan","feb","mar","apr","mei","jun","jul","ags","sep","okt","nov","des"];
const MONTH_LABELS = ["Jan","Feb","Mar","Apr","Mei","Jun","Jul","Ags","Sep","Okt","Nov","Des"];

function toNum(v) {
  if (v === null || v === undefined || v === "") return 0;
  if (typeof v === "number") return Number.isFinite(v) ? v : 0;
  let s = String(v).trim().replace(/[^0-9.,-]/g, "");
  if (!s) return 0;
  const hasDot = s.indexOf(".") >= 0;
  const hasComma = s.indexOf(",") >= 0;
  if (hasDot && hasComma) {
    if (s.lastIndexOf(".") < s.lastIndexOf(",")) {
      s = s.replace(/\./g, "").replace(",", ".");
    } else {
      s = s.replace(/,/g, "");
    }
  } else if (hasDot) {
    const dotCount = (s.match(/\./g) || []).length;
    if (dotCount > 1 || /^-?[1-9]\d{0,2}\.\d{3}$/.test(s)) {
      s = s.replace(/\./g, "");
    }
  } else if (hasComma) {
    const commaCount = (s.match(/,/g) || []).length;
    if (commaCount > 1) {
      s = s.replace(/,/g, "");
    } else {
      s = s.replace(",", ".");
    }
  }
  const n = parseFloat(s);
  return Number.isFinite(n) ? n : 0;
}
function fmtRp(n) {
  return "Rp " + Math.round(n).toLocaleString("id-ID");
}

// ---------- Katalog Referensi Harga Pasar Indonesia & Engine Pencarian History/Internet ----------
const ID_MARKET_PRICE_REFERENCE = [
  { keywords: ["laptop", "notebook", "thinkpad", "macbook", "vivobook", "ideapad"], nama: "Laptop Kerja Standar Bisnis", harga: 11500000, satuan: "UNIT", akun: "Biaya Perlengkapan Kantor" },
  { keywords: ["pc", "komputer", "desktop", "all in one", "workstation"], nama: "PC Desktop Kantor Lengkap", harga: 9500000, satuan: "UNIT", akun: "Biaya Perlengkapan Kantor" },
  { keywords: ["monitor", "layar lcd", "led monitor"], nama: "Monitor LED 24 Inch", harga: 2150000, satuan: "UNIT", akun: "Biaya Perlengkapan Kantor" },
  { keywords: ["printer", "epson", "canon pixma", "brother", "hp laserjet"], nama: "Printer Multifungsi Kantor", harga: 3450000, satuan: "UNIT", akun: "Biaya Perlengkapan Kantor" },
  { keywords: ["scanner", "mesin scan"], nama: "Document Scanner", harga: 4200000, satuan: "UNIT", akun: "Biaya Perlengkapan Kantor" },
  { keywords: ["proyektor", "infocus", "projector"], nama: "Proyektor Presentasi", harga: 6500000, satuan: "UNIT", akun: "Biaya Perlengkapan Kantor" },
  { keywords: ["ups", "stabilizer", "apc"], nama: "UPS Backup Power", harga: 1450000, satuan: "UNIT", akun: "Biaya Perlengkapan Kantor" },
  { keywords: ["ac ", "air conditioner", "ac split", "daikin", "panasonic ac"], nama: "AC Split 1.5 PK", harga: 5800000, satuan: "UNIT", akun: "Biaya Perlengkapan Kantor" },
  { keywords: ["meja kerja", "meja kantor", "meja staff"], nama: "Meja Kerja Kantor", harga: 1850000, satuan: "UNIT", akun: "Biaya Perlengkapan Kantor" },
  { keywords: ["kursi", "kursi kantor", "kursi kerja", "kursi ergonomis"], nama: "Kursi Kerja Kantor", harga: 1250000, satuan: "UNIT", akun: "Biaya Perlengkapan Kantor" },
  { keywords: ["lemari", "filing cabinet", "kabinet", "loker", "rak arsip"], nama: "Lemari Arsip / Filing Cabinet", harga: 2650000, satuan: "UNIT", akun: "Biaya Perlengkapan Kantor" },
  { keywords: ["cctv", "ip camera", "hikvision", "dvr", "nvr"], nama: "Paket / Kamera CCTV", harga: 1200000, satuan: "UNIT", akun: "Biaya Perlengkapan Kantor" },
  { keywords: ["handphone", "smartphone", "hp operasional", "tablet"], nama: "Smartphone Operasional", harga: 3200000, satuan: "UNIT", akun: "Biaya Perlengkapan Kantor" },
  { keywords: ["dispenser", "kulkas", "microwave"], nama: "Peralatan Elektronik Pantry", harga: 2200000, satuan: "UNIT", akun: "Biaya Perlengkapan Kantor" },
  { keywords: ["bor", "mesin bor", "impact drill", "cordless drill", "bosch", "makita", "tekiro"], nama: "Mesin Bor / Power Tool", harga: 1650000, satuan: "UNIT", akun: "Biaya Peralatan Kerja" },
  { keywords: ["mata bor", "drill bit"], nama: "Set Mata Bor", harga: 150000, satuan: "SET", akun: "Biaya Peralatan Kerja" },
  { keywords: ["gerinda", "mesin gerinda", "angle grinder"], nama: "Mesin Gerinda Tangan", harga: 780000, satuan: "UNIT", akun: "Biaya Peralatan Kerja" },
  { keywords: ["batu gerinda", "cutting wheel", "mata gerinda"], nama: "Mata / Batu Gerinda", harga: 18000, satuan: "PCS", akun: "Biaya Peralatan Kerja" },
  { keywords: ["las", "mesin las", "welding", "inverter las"], nama: "Mesin Las Inverter", harga: 3500000, satuan: "UNIT", akun: "Biaya Peralatan Kerja" },
  { keywords: ["kawat las", "elektroda"], nama: "Kawat Las / Elektroda", harga: 165000, satuan: "BOX", akun: "Biaya Peralatan Kerja" },
  { keywords: ["kompresor", "compressor"], nama: "Kompresor Angin", harga: 4800000, satuan: "UNIT", akun: "Biaya Peralatan Kerja" },
  { keywords: ["genset", "generator"], nama: "Generator Set / Genset", harga: 12500000, satuan: "UNIT", akun: "Biaya Peralatan Kerja" },
  { keywords: ["kunci", "kunci pas", "kunci ring", "kunci inggris", "kunci sok", "toolset", "tool box", "toolbox"], nama: "Set Kunci & Tool Box Mekanik", harga: 1450000, satuan: "SET", akun: "Biaya Peralatan Kerja" },
  { keywords: ["obeng", "tang", "tang potong", "tang kombinasi", "tang krimping", "crimping", "palu", "martil"], nama: "Hand Tools (Tang / Obeng / Palu)", harga: 135000, satuan: "PCS", akun: "Biaya Peralatan Kerja" },
  { keywords: ["multimeter", "avometer", "tang ampere", "clamp meter", "tester"], nama: "Alat Ukur Listrik (Multimeter / Clamp Meter)", harga: 850000, satuan: "UNIT", akun: "Biaya Peralatan Kerja" },
  { keywords: ["kaliper", "jangka sorong", "mikrometer", "meteran", "waterpass"], nama: "Alat Ukur Mekanik / Meteran", harga: 175000, satuan: "PCS", akun: "Biaya Peralatan Kerja" },
  { keywords: ["kabel ties", "cable tie", "ties"], nama: "Kabel Ties Nylon", harga: 45000, satuan: "PACK", akun: "Biaya Peralatan Kerja" },
  { keywords: ["kabel duct", "trunking", "pipa conduit"], nama: "Kabel Duct / Pelindung Kabel", harga: 42000, satuan: "BATANG", akun: "Biaya Peralatan Kerja" },
  { keywords: ["kabel", "kabel listrik", "kabel nyy", "kabel nym", "roll kabel"], nama: "Kabel Listrik / Roll Kabel", harga: 450000, satuan: "ROLL", akun: "Biaya Peralatan Kerja" },
  { keywords: ["isolasi", "lakban", "double tape", "dobel tape", "duct tape", "lem", "sealant", "silicone"], nama: "Isolasi / Lem / Perekat Kerja", harga: 28000, satuan: "PCS", akun: "Biaya Peralatan Kerja" },
  { keywords: ["wd-40", "wd40", "contact cleaner", "penetrating", "grease", "gemuk"], nama: "Cairan Perawatan / Pelumas (WD-40 / Cleaner)", harga: 85000, satuan: "KALENG", akun: "Biaya Peralatan Kerja" },
  { keywords: ["helm safety", "helm proyek", "safety helmet", "msa"], nama: "Helm Safety Proyek", harga: 145000, satuan: "PCS", akun: "Biaya Peralatan Kerja" },
  { keywords: ["sepatu safety", "safety shoes", "krushers", "cheetah", "kings"], nama: "Sepatu Safety Lapangan", harga: 525000, satuan: "PASANG", akun: "Biaya Peralatan Kerja" },
  { keywords: ["rompi", "rompi safety", "safety vest", "wearpack", "seragam kerja", "baju kerja"], nama: "Rompi Safety / Wearpack Kerja", harga: 215000, satuan: "PCS", akun: "Biaya Peralatan Kerja" },
  { keywords: ["sarung tangan", "safety gloves", "kacamata safety", "safety glasses", "earplug", "earmuff", "masker", "body harness"], nama: "Perlengkapan APD (Sarung Tangan / Kacamata / Masker)", harga: 75000, satuan: "PCS", akun: "Biaya Peralatan Kerja" },
  { keywords: ["apar", "tabung pemadam", "fire extinguisher", "isi ulang apar"], nama: "Tabung APAR / Pemadam Api", harga: 650000, satuan: "TABUNG", akun: "Biaya Peralatan Kerja" },
  { keywords: ["tangga", "tangga aluminium", "scaffolding", "troli", "hand pallet", "dongkrak"], nama: "Tangga / Troli / Alat Angkut Kerja", harga: 1850000, satuan: "UNIT", akun: "Biaya Peralatan Kerja" },
  { keywords: ["kalibrasi"], nama: "Jasa Kalibrasi Alat Kerja", harga: 3500000, satuan: "PAKET", akun: "Biaya Peralatan Kerja" },
  { keywords: ["kertas a4", "kertas f4", "hvs", "paperone", "sidu", "kertas fotocopy"], nama: "Kertas HVS A4/F4 80gr", harga: 58000, satuan: "RIM", akun: "Biaya ATK" },
  { keywords: ["tinta", "toner", "cartridge", "catridge", "pita printer", "refill tinta"], nama: "Tinta / Toner Printer", harga: 285000, satuan: "PCS", akun: "Biaya ATK" },
  { keywords: ["pulpen", "ballpoint", "pena", "pensil", "spidol", "stabilo", "marker"], nama: "Alat Tulis (Pulpen / Spidol)", harga: 38000, satuan: "BOX", akun: "Biaya ATK" },
  { keywords: ["ordner", "bantex", "map", "stopmap", "clear holder", "binder", "amplop", "buku tulis", "buku ekspedisi", "post it", "sticky notes"], nama: "Perlengkapan File & Arsip ATK (Ordner / Map / Amplop)", harga: 35000, satuan: "PCS", akun: "Biaya ATK" },
  { keywords: ["stapler", "hekter", "isi staples", "paper clip", "binder clip", "gunting", "cutter", "pembolong", "perforator", "kalkulator", "stempel"], nama: "Peralatan Meja ATK (Stapler / Clip / Gunting)", harga: 45000, satuan: "PCS", akun: "Biaya ATK" },
  { keywords: ["materai", "meterai", "e-meterai"], nama: "Materai Rp 10.000", harga: 10000, satuan: "PCS", akun: "Biaya Materai" },
  { keywords: ["sewa mobil", "rental mobil", "sewa kendaraan", "triton", "hilux", "innova", "avanza", "lv "], nama: "Sewa Kendaraan Operasional Bulanan", harga: 18500000, satuan: "UNIT", akun: "Biaya Sewa Kendaraan" },
  { keywords: ["sewa gedung", "sewa kantor", "sewa gudang", "sewa mess", "kontrak rumah", "kontrak ruko"], nama: "Sewa Gedung / Kantor / Mess", harga: 75000000, satuan: "TAHUN", akun: "Biaya Sewa Gedung" },
  { keywords: ["service mobil", "servis kendaraan", "pemeliharaan kendaraan", "ganti oli", "tune up", "spooring", "balancing"], nama: "Service & Pemeliharaan Berkala Kendaraan", harga: 2500000, satuan: "UNIT", akun: "Biaya Pemeliharaan Kendaraan" },
  { keywords: ["ban mobil", "ban triton", "ban kendaraan", "aki mobil", "battery mobil", "kampas rem", "filter oli", "filter solar", "filter udara", "wiper", "sparepart"], nama: "Suku Cadang / Ban / Aki Kendaraan", harga: 1850000, satuan: "PCS", akun: "Biaya Pemeliharaan Kendaraan" },
  { keywords: ["stnk", "pajak kendaraan", "pkb", "kir ", "uji kir", "perpanjangan stnk"], nama: "Biaya STNK, KIR & Pajak Kendaraan", harga: 4500000, satuan: "UNIT", akun: "Biaya STNK, KIR & Pajak Kendaraan" },
  { keywords: ["asuransi kendaraan", "asuransi mobil", "polis asuransi"], nama: "Premi Asuransi Kendaraan", harga: 6800000, satuan: "UNIT", akun: "Biaya Asuransi Kendaraan" },
  { keywords: ["bbm", "bensin", "pertalite", "pertamax", "solar", "dexlite", "pertamina dex", "bahan bakar"], nama: "BBM Kendaraan Operasional", harga: 1500000, satuan: "BULAN", akun: "Biaya Transportasi" },
  { keywords: ["parkir", "grab", "gojek", "taksi", "transport lokal", "perjalanan"], nama: "Transportasi Operasional", harga: 500000, satuan: "BULAN", akun: "Biaya Transportasi" },
  { keywords: ["e-toll", "etoll", "tol ", "topup tol", "kartu tol"], nama: "Top Up E-Toll Operasional", harga: 1000000, satuan: "BULAN", akun: "Biaya E-Toll card" },
  { keywords: ["listrik", "pln", "token listrik", "tagihan listrik"], nama: "Tagihan Listrik PLN Kantor", harga: 4500000, satuan: "BULAN", akun: "Biaya Listrik" },
  { keywords: ["air pdam", "pdam", "air bersih"], nama: "Tagihan Air PDAM", harga: 750000, satuan: "BULAN", akun: "Biaya Air" },
  { keywords: ["internet", "wifi", "indihome", "biznet", "starlink", "telepon", "pulsa", "paket data", "telekomunikasi"], nama: "Biaya Internet & Telekomunikasi", harga: 1850000, satuan: "BULAN", akun: "Biaya Telekomunikasi Staff" },
  { keywords: ["galon", "air minum", "aqua", "kopi", "teh", "gula", "snack", "konsumsi", "dapur", "pantry", "tisu", "sabun", "pewangi", "pembersih"], nama: "Kebutuhan Dapur & Pantry Kantor", harga: 750000, satuan: "PAKET", akun: "Biaya Kebutuhan Dapur" },
  { keywords: ["ongkir", "ongkos kirim", "ekspedisi", "jne", "j&t", "jnt", "tiki", "sicepat", "pos indonesia", "cargo", "kirim dokumen", "kirim barang"], nama: "Biaya Ekspedisi & Pengiriman", harga: 650000, satuan: "BULAN", akun: "Biaya Ongkos Kirim" },
  { keywords: ["entertain", "jamuan", "makan tamu", "meeting klien", "konsumsi rapat"], nama: "Biaya Jamuan & Entertainment", harga: 1000000, satuan: "PAKET", akun: "Biaya Entertainment (Umum)" }
];

const WEB_PRICE_CACHE = new Map();

function normSearchItemText(str) {
  return String(str == null ? "" : str)
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function calcMedian(nums) {
  if (!nums || !nums.length) return 0;
  const sorted = nums.slice().sort(function (a, b) { return a - b; });
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 !== 0 ? sorted[mid] : Math.round((sorted[mid - 1] + sorted[mid]) / 2);
}

function buildConverterReferenceCatalog() {
  const map2027 = new Map();

  // 1. Kumpulkan dari seluruh submissions 2027
  (submissions || []).forEach(function (sub) {
    const dept = String(sub.departemen || "").trim();
    (sub.items || []).forEach(function (budgetItem) {
      if (budgetItem.skipped || !Array.isArray(budgetItem.detail_items)) return;
      const akunName = String(budgetItem.akun || "").trim();
      budgetItem.detail_items.forEach(function (di) {
        const rawNama = String(di.nama || "").trim();
        const harga = Math.round(toNum(di.harga));
        if (!rawNama || harga <= 0) return;
        const key = normSearchItemText(rawNama);
        if (!key || key.length < 2) return;

        let entry = map2027.get(key);
        if (!entry) {
          entry = {
            key: key,
            nama: rawNama,
            keterangan: String(di.keterangan || "").trim(),
            prices: [],
            verified_prices: [],
            units: {},
            accounts: {},
            vendors: {},
            departemens: {},
            latest_price: harga
          };
          map2027.set(key, entry);
        }
        entry.prices.push(harga);
        entry.latest_price = harga;
        if (di.purchasing_status === "verified" || di.purchasing_status === "marked") {
          entry.verified_prices.push(harga);
        }
        const sat = String(di.satuan || "").trim().toUpperCase();
        if (sat && sat !== "-") entry.units[sat] = (entry.units[sat] || 0) + 1;
        if (akunName) entry.accounts[akunName] = (entry.accounts[akunName] || 0) + 1;
        const pihak = String(di.nama_pihak || "").trim();
        if (pihak && pihak !== "-") entry.vendors[pihak] = (entry.vendors[pihak] || 0) + 1;
        if (dept) entry.departemens[dept] = (entry.departemens[dept] || 0) + 1;
      });
    });
  });

  const pickTopKey = function (obj) {
    let bestK = "";
    let bestC = 0;
    Object.entries(obj || {}).forEach(function (e) {
      if (e[1] > bestC) { bestC = e[1]; bestK = e[0]; }
    });
    return bestK;
  };

  const items2027 = Array.from(map2027.values()).map(function (e) {
    const prices = e.prices;
    const sum = prices.reduce(function (s, v) { return s + v; }, 0);
    const verifiedLatest = e.verified_prices.length ? e.verified_prices[e.verified_prices.length - 1] : 0;
    return {
      key: e.key,
      nama: e.nama,
      satuan: pickTopKey(e.units) || "UNIT",
      akun: pickTopKey(e.accounts) || "",
      nama_pihak: pickTopKey(e.vendors) || "",
      latest_price: verifiedLatest || e.latest_price,
      median_price: calcMedian(prices),
      avg_price: Math.round(sum / prices.length),
      min_price: Math.min.apply(null, prices),
      max_price: Math.max.apply(null, prices),
      verified: e.verified_prices.length > 0,
      count: prices.length,
      source: "history_2027",
      source_label: e.verified_prices.length > 0 ? "History Purchasing 2027" : "History Input 2027"
    };
  });

  // 2. Kumpulkan pola dari TRANSACTIONS_2026
  const map2026 = new Map();
  (TRANSACTIONS_2026 || []).forEach(function (tx) {
    const ket = String(tx.keterangan || "").trim();
    const val = Math.round(toNum(tx.debit) || toNum(tx.saldo_rp) || 0);
    if (!ket || val <= 0) return;
    const key = normSearchItemText(ket).slice(0, 70);
    if (!key || key.length < 3) return;
    let entry = map2026.get(key);
    if (!entry) {
      entry = {
        key: key,
        nama: ket.slice(0, 80),
        akun: String(tx.akun || "").trim(),
        nama_pihak: String(tx.pihak || "").trim(),
        prices: [],
        latest_price: val
      };
      map2026.set(key, entry);
    }
    if (entry.prices.length < 30) entry.prices.push(val);
    entry.latest_price = val;
    if (!entry.nama_pihak && tx.pihak) entry.nama_pihak = String(tx.pihak).trim();
  });

  const inferUnitForText = function (txt) {
    const low = String(txt || "").toLowerCase();
    for (let i = 0; i < ID_MARKET_PRICE_REFERENCE.length; i++) {
      const ref = ID_MARKET_PRICE_REFERENCE[i];
      for (let j = 0; j < ref.keywords.length; j++) {
        if (low.includes(ref.keywords[j].trim().toLowerCase())) {
          return ref.satuan;
        }
      }
    }
    const m = low.match(/\b(rim|pcs|box|dus|set|paket|roll|liter|kg|meter|pasang|tabung|kaleng|galon|bulan|tahun|unit)\b/i);
    return m ? m[1].toUpperCase() : "UNIT";
  };

  const items2026 = Array.from(map2026.values()).map(function (e) {
    const sum = e.prices.reduce(function (s, v) { return s + v; }, 0);
    return {
      key: e.key,
      nama: e.nama,
      satuan: inferUnitForText(e.nama),
      akun: e.akun,
      nama_pihak: e.nama_pihak === "-" ? "" : e.nama_pihak,
      latest_price: e.latest_price,
      median_price: calcMedian(e.prices),
      avg_price: Math.round(sum / e.prices.length),
      min_price: Math.min.apply(null, e.prices),
      max_price: Math.max.apply(null, e.prices),
      count: e.prices.length,
      source: "history_2026",
      source_label: "Riwayat GL 2026"
    };
  });

  return { items2027: items2027, items2026: items2026 };
}

function matchItemFromHistoryCatalog(namaItem, keterangan, satuan, akun, catalog) {
  const qNorm = normSearchItemText(namaItem || keterangan);
  if (!qNorm) return null;
  const qFull = normSearchItemText((namaItem || "") + " " + (keterangan || ""));
  const qTokens = qNorm.split(" ").filter(function (t) { return t.length >= 2; });

  const scoreCandidate = function (cand, is2027) {
    if (cand.key === qNorm) return 100 + (is2027 ? 15 : 0);
    if (cand.key.length >= 4 && (qNorm.includes(cand.key) || cand.key.includes(qNorm))) {
      return 84 + (is2027 ? 10 : 0);
    }
    const cTokens = cand.key.split(" ").filter(function (t) { return t.length >= 2; });
    if (!qTokens.length || !cTokens.length) return 0;
    let hits = 0;
    qTokens.forEach(function (qt) {
      if (cTokens.some(function (ct) { return ct === qt || (qt.length >= 4 && ct.length >= 4 && (ct.includes(qt) || qt.includes(ct))); })) {
        hits++;
      }
    });
    if (!hits) return 0;
    const ratio = hits / Math.max(qTokens.length, Math.min(cTokens.length, 4));
    let sc = Math.round(ratio * 78) + (is2027 ? 8 : 0);
    if (akun && cand.akun && cand.akun.toLowerCase() === akun.toLowerCase()) sc += 6;
    return sc;
  };

  let best = null;
  let bestScore = 0;

  (catalog.items2027 || []).forEach(function (c) {
    const sc = scoreCandidate(c, true);
    if (sc > bestScore) { bestScore = sc; best = c; }
  });

  if (best && bestScore >= 52) {
    return Object.assign({}, best, { match_score: bestScore });
  }

  (catalog.items2026 || []).forEach(function (c) {
    const sc = scoreCandidate(c, false);
    if (sc > bestScore) { bestScore = sc; best = c; }
  });

  if (best && bestScore >= 55) {
    return Object.assign({}, best, { match_score: bestScore });
  }

  // Cek juga menggunakan gabungan namaItem + keterangan
  if (qFull !== qNorm) {
    for (let i = 0; i < (catalog.items2027 || []).length; i++) {
      const c = catalog.items2027[i];
      if (c.key.length >= 4 && qFull.includes(c.key)) {
        return Object.assign({}, c, { match_score: 75 });
      }
    }
  }

  return null;
}

async function lookupPriceFromInternetOrMarket(namaItem, keterangan, satuan, akun, allowLiveWeb) {
  const combined = normSearchItemText((namaItem || "") + " " + (keterangan || ""));
  if (!combined) return null;

  if (WEB_PRICE_CACHE.has(combined)) {
    return WEB_PRICE_CACHE.get(combined);
  }

  // 1. Cek kecocokan kata kunci spesifik pada Katalog Referensi Harga Pasar Indonesia
  let bestRef = null;
  let bestRefLen = 0;
  for (let i = 0; i < ID_MARKET_PRICE_REFERENCE.length; i++) {
    const ref = ID_MARKET_PRICE_REFERENCE[i];
    for (let j = 0; j < ref.keywords.length; j++) {
      const kw = ref.keywords[j].trim().toLowerCase();
      if (kw && combined.includes(kw) && kw.length > bestRefLen) {
        bestRef = ref;
        bestRefLen = kw.length;
      }
    }
  }

  // 2. Jika diizinkan, coba ambil harga live dari pencarian web publik (timeout cepat 2.5 detik)
  if (allowLiveWeb && typeof fetch === "function" && (namaItem || "").trim().length >= 3) {
    try {
      const controller = new AbortController();
      const timer = setTimeout(function () { controller.abort(); }, 2500);
      const qStr = encodeURIComponent("harga " + String(namaItem).trim() + " Rp");
      const resp = await fetch("https://html.duckduckgo.com/html/?q=" + qStr, {
        headers: { "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36" },
        signal: controller.signal
      });
      clearTimeout(timer);
      if (resp && resp.ok) {
        const html = await resp.text();
        const rpMatches = html.match(/Rp\.?\s*([1-9]\d{0,2}(?:\.\d{3}){1,3})/gi) || [];
        const parsedPrices = [];
        rpMatches.forEach(function (m) {
          const digits = Number(String(m).replace(/[^0-9]/g, ""));
          if (digits >= 2000 && digits <= 500000000) {
            parsedPrices.push(digits);
          }
        });
        if (parsedPrices.length >= 1) {
          const med = calcMedian(parsedPrices);
          const sum = parsedPrices.reduce(function (s, v) { return s + v; }, 0);
          const liveResult = {
            nama: bestRef ? bestRef.nama : namaItem,
            satuan: (satuan && satuan !== "-") ? satuan.toUpperCase() : (bestRef ? bestRef.satuan : "UNIT"),
            akun: akun || (bestRef ? bestRef.akun : ""),
            nama_pihak: "",
            latest_price: med,
            median_price: med,
            avg_price: Math.round(sum / parsedPrices.length),
            min_price: Math.min.apply(null, parsedPrices),
            max_price: Math.max.apply(null, parsedPrices),
            count: parsedPrices.length,
            source: "internet_live",
            source_label: "Internet (Web Search)"
          };
          WEB_PRICE_CACHE.set(combined, liveResult);
          return liveResult;
        }
      }
    } catch (_e) {
      // Fallback ke referensi pasar B2B Indonesia bila koneksi web dibatasi/timeout
    }
  }

  // 3. Gunakan hasil Katalog Referensi Harga Pasar B2B Indonesia
  if (bestRef) {
    const p = bestRef.harga;
    const refResult = {
      nama: bestRef.nama,
      satuan: (satuan && satuan !== "-") ? satuan.toUpperCase() : bestRef.satuan,
      akun: akun || bestRef.akun,
      nama_pihak: "",
      latest_price: p,
      median_price: p,
      avg_price: p,
      min_price: Math.round(p * 0.85),
      max_price: Math.round(p * 1.2),
      count: 1,
      source: "internet_market",
      source_label: "Referensi Pasar / Internet"
    };
    WEB_PRICE_CACHE.set(combined, refResult);
    return refResult;
  }

  // 4. Estimasi wajar berbasis jenis Nama Akun bila nama barang sangat umum/unik
  const akunLow = String(akun || "").toLowerCase();
  let fallbackPrice = 250000;
  let fallbackUnit = (satuan && satuan !== "-") ? satuan.toUpperCase() : "UNIT";
  if (akunLow.includes("atk")) { fallbackPrice = 55000; fallbackUnit = "PCS"; }
  else if (akunLow.includes("materai")) { fallbackPrice = 10000; fallbackUnit = "PCS"; }
  else if (akunLow.includes("dapur")) { fallbackPrice = 350000; fallbackUnit = "PAKET"; }
  else if (akunLow.includes("sewa kendaraan")) { fallbackPrice = 18000000; fallbackUnit = "UNIT"; }
  else if (akunLow.includes("sewa gedung")) { fallbackPrice = 60000000; fallbackUnit = "TAHUN"; }
  else if (akunLow.includes("listrik") || akunLow.includes("telekomunikasi")) { fallbackPrice = 2500000; fallbackUnit = "BULAN"; }
  else if (akunLow.includes("perlengkapan kantor")) { fallbackPrice = 2500000; fallbackUnit = "UNIT"; }
  else if (akunLow.includes("peralatan kerja")) { fallbackPrice = 450000; fallbackUnit = "PCS"; }

  const genericResult = {
    nama: namaItem || "Estimasi Item",
    satuan: fallbackUnit,
    akun: akun || "",
    nama_pihak: "",
    latest_price: fallbackPrice,
    median_price: fallbackPrice,
    avg_price: fallbackPrice,
    min_price: Math.round(fallbackPrice * 0.8),
    max_price: Math.round(fallbackPrice * 1.25),
    count: 1,
    source: "internet_market",
    source_label: "Estimasi Pasar / Kategori"
  };
  WEB_PRICE_CACHE.set(combined, genericResult);
  return genericResult;
}

// ---------- Helper Keterikatan Nama Akun <-> No. Akun & Tipe Akun (dari bara gl.xlsx) ----------
function getResolvedGlPayload() {
  const customMap = (settings && settings.custom_gl_map && typeof settings.custom_gl_map === "object")
    ? settings.custom_gl_map
    : {};
  const customLower = new Map();
  Object.entries(customMap).forEach(function (entry) {
    customLower.set(String(entry[0] || "").trim().toLocaleLowerCase("id-ID"), entry[1] || {});
  });

  const byLow = new Map();
  (GL_MASTER.accounts || []).forEach(function (acc) {
    const low = String(acc.nama || "").trim().toLocaleLowerCase("id-ID");
    if (!low) return;
    byLow.set(low, Object.assign({}, acc));
  });
  AKUN.forEach(function (a) {
    const low = String(a.nama || "").trim().toLocaleLowerCase("id-ID");
    if (!low) return;
    if (!byLow.has(low)) {
      byLow.set(low, {
        nama: a.nama,
        no_akun: String(a.no_akun || ""),
        tipe_akun: String(a.tipe_akun || (a.kategori === "Harga Pokok Penjualan" ? "Harga Pokok Penjualan" : "Beban")),
        kategori: a.kategori || "Lainnya",
        in_questionnaire: true,
        has_gl_binding: !!a.no_akun,
        ref_count: 0
      });
    }
  });
  customLower.forEach(function (ov, low) {
    const cur = byLow.get(low) || {
      nama: String(ov.nama || low),
      no_akun: "",
      tipe_akun: "Beban",
      kategori: "Lainnya",
      in_questionnaire: false,
      has_gl_binding: false,
      ref_count: 0
    };
    if (ov.no_akun !== undefined) cur.no_akun = String(ov.no_akun || "").trim();
    if (ov.tipe_akun !== undefined && String(ov.tipe_akun || "").trim()) cur.tipe_akun = String(ov.tipe_akun || "").trim();
    cur.has_gl_binding = !!cur.no_akun;
    cur.custom_override = true;
    byLow.set(low, cur);
  });

  const customPihak = Array.isArray(settings && settings.custom_pihak_list) ? settings.custom_pihak_list : [];
  const pihakSeen = new Set();
  const mergedPihak = [];
  (GL_MASTER.pihak_list || []).concat(customPihak).forEach(function (p) {
    const nm = String(p && p.nama || "").trim();
    if (!nm) return;
    const key = nm.toLocaleLowerCase("id-ID");
    if (pihakSeen.has(key)) return;
    pihakSeen.add(key);
    mergedPihak.push({
      nama: nm,
      tipe: String(p.tipe || "Pemasok").trim() || "Pemasok",
      akun_terkait: Array.isArray(p.akun_terkait) ? p.akun_terkait : [],
      ref_count: toNum(p.ref_count)
    });
  });

  return {
    source: GL_MASTER.source || "bara gl.xlsx",
    tipe_akun_list: GL_MASTER.tipe_akun_list || ["Harga Pokok Penjualan", "Beban", "Beban lain-lain", "Pendapatan lain"],
    tipe_pihak_list: GL_MASTER.tipe_pihak_list || ["Pemasok", "Pelanggan", "Internal / Karyawan", "Lainnya"],
    accounts: Array.from(byLow.values()),
    pihak_list: mergedPihak
  };
}

function isBiayaPeralatanKerjaAccount(akunName) {
  return String(akunName || "").trim().toLocaleLowerCase("id-ID") === "biaya peralatan kerja";
}

function isServiceOrProduksiDept(departemen) {
  const norm = String(departemen || "").trim().toLowerCase();
  if (!norm) return false;
  return /\b(service|servis|produksi|production)\b/.test(norm) ||
    norm.includes("service") || norm.includes("produksi") || norm.includes("production");
}

function getDeptSpecificTipeAkun(akunName, departemen, fallbackTipe) {
  if (isBiayaPeralatanKerjaAccount(akunName) && String(departemen || "").trim()) {
    return isServiceOrProduksiDept(departemen) ? "Harga Pokok Penjualan" : "Beban";
  }
  return fallbackTipe;
}

function repairSubmissionPeralatanKerja(sub) {
  if (!sub || !Array.isArray(sub.items)) return false;
  const dept = String(sub.departemen || "").trim();
  if (!dept) return false;
  const expectedTipe = isServiceOrProduksiDept(dept) ? "Harga Pokok Penjualan" : "Beban";
  let changed = false;
  sub.items.forEach(function (it) {
    if (!it || !isBiayaPeralatanKerjaAccount(it.akun)) return;
    const curItemTipe = String(it.tipe_akun || "").trim();
    if (!curItemTipe || curItemTipe === "Harga Pokok Penjualan" || curItemTipe === "Beban") {
      if (curItemTipe !== expectedTipe) {
        it.tipe_akun = expectedTipe;
        changed = true;
      }
    }
    if (Array.isArray(it.detail_items)) {
      it.detail_items.forEach(function (di) {
        const curDiTipe = String(di.tipe_akun || "").trim();
        if (!curDiTipe || curDiTipe === "Harga Pokok Penjualan" || curDiTipe === "Beban") {
          if (curDiTipe !== expectedTipe) {
            di.tipe_akun = expectedTipe;
            changed = true;
          }
        }
      });
    }
  });
  return changed;
}

function resolveAccountGl(akunName, departemen) {
  const low = String(akunName || "").trim().toLocaleLowerCase("id-ID");
  const resolved = getResolvedGlPayload();
  const found = resolved.accounts.find(function (a) {
    return String(a.nama || "").trim().toLocaleLowerCase("id-ID") === low;
  });
  if (found) {
    return {
      no_akun: String(found.no_akun || ""),
      tipe_akun: getDeptSpecificTipeAkun(akunName, departemen, String(found.tipe_akun || "")),
      has_gl_binding: !!found.no_akun
    };
  }
  const akunFallback = AKUN.find(function (a) {
    return String(a.nama || "").trim().toLocaleLowerCase("id-ID") === low;
  });
  const baseTipe = akunFallback ? String(akunFallback.tipe_akun || (akunFallback.kategori === "Harga Pokok Penjualan" ? "Harga Pokok Penjualan" : "Beban")) : "";
  return {
    no_akun: akunFallback ? String(akunFallback.no_akun || "") : "",
    tipe_akun: getDeptSpecificTipeAkun(akunName, departemen, baseTipe),
    has_gl_binding: !!(akunFallback && akunFallback.no_akun)
  };
}

const ASSET_TRACKED_CONFIG = {
  "biaya peralatan kerja": {
    source_akun: "Biaya Peralatan Kerja",
    dep_akun: "Depresiasi Biaya Peralatan Kerja",
    dep_no_akun: "6000,18,03",
    dep_tipe_akun: "Beban"
  },
  "biaya perlengkapan kantor": {
    source_akun: "Biaya Perlengkapan Kantor",
    dep_akun: "Depresiasi Perlengkapan Kantor",
    dep_no_akun: "6000,18,04",
    dep_tipe_akun: "Beban"
  }
};

function getAssetThreshold() {
  const v = Number(settings.asset_threshold);
  return Number.isFinite(v) && v >= 0 ? v : DEFAULT_ASSET_THRESHOLD;
}

function getDepreciationYears() {
  const v = Number(settings.depreciation_years);
  return Number.isFinite(v) && v > 0 ? v : DEFAULT_DEPRECIATION_YEARS;
}

function isAssetTrackedAccount(akunName) {
  const low = String(akunName || "").trim().toLocaleLowerCase("id-ID");
  return Object.prototype.hasOwnProperty.call(ASSET_TRACKED_CONFIG, low);
}

function getAssetIdentity(akunName, unitPrice) {
  if (!isAssetTrackedAccount(akunName)) return "";
  return toNum(unitPrice) >= getAssetThreshold() ? "Asset" : "Non Asset";
}

function enrichDetailItemGl(di, akunName, opts) {
  const options = opts || {};
  const gl = resolveAccountGl(akunName, options.departemen);
  const copy = Object.assign({}, di);
  copy.budget_id = String(copy.budget_id || "").trim();
  copy.no_sumber = String(copy.no_sumber || "").trim();
  copy.keterangan = String(copy.keterangan || "").trim();
  copy.nama_pihak = String(copy.nama_pihak || "").trim();
  copy.tipe_pihak = String(copy.tipe_pihak || "").trim();
  const curNo = String(copy.no_akun || "").trim();
  const curTipe = String(copy.tipe_akun || "").trim();

  if (options.overrideExisting) {
    if (gl.no_akun) copy.no_akun = gl.no_akun;
    if (gl.tipe_akun) copy.tipe_akun = gl.tipe_akun;
  } else {
    copy.no_akun = curNo || gl.no_akun;
    if (isBiayaPeralatanKerjaAccount(akunName) && options.departemen && (!curTipe || curTipe === "Harga Pokok Penjualan" || curTipe === "Beban" || options.forceDeptRule)) {
      copy.tipe_akun = gl.tipe_akun;
    } else {
      copy.tipe_akun = curTipe || gl.tipe_akun;
    }
  }

  if (!copy.tipe_pihak && copy.nama_pihak) {
    const knownVendor = (GL_MASTER.pihak_list || []).find(function (p) {
      return p.nama.toLocaleLowerCase("id-ID") === copy.nama_pihak.toLocaleLowerCase("id-ID");
    });
    if (knownVendor) copy.tipe_pihak = knownVendor.tipe;
  }
  if (!copy.tipe_pihak && options.fillDefaultTipePihak) {
    copy.tipe_pihak = String(options.fillDefaultTipePihak).trim();
  }
  if (copy.purchasing_marked !== undefined) copy.purchasing_marked = !!copy.purchasing_marked;
  if (copy.purchasing_status !== undefined) copy.purchasing_status = String(copy.purchasing_status || "").trim();
  if (copy.purchasing_note !== undefined) copy.purchasing_note = String(copy.purchasing_note || "").trim();
  const normLiniTag = normalizeCompareLiniTagServer(copy.compare_lini);
  if (normLiniTag) {
    copy.compare_lini = normLiniTag;
  } else if (copy.compare_lini !== undefined) {
    delete copy.compare_lini;
  }

  const assetTag = getAssetIdentity(akunName, copy.harga);
  if (assetTag) {
    copy.asset_type = assetTag;
  } else if (copy.asset_type !== undefined) {
    delete copy.asset_type;
  }
  return copy;
}

function computeAssetAndDepreciationSummary(subsList) {
  const threshold = getAssetThreshold();
  const depYears = getDepreciationYears();
  const buckets = {
    peralatan_kerja: {
      source_akun: ASSET_TRACKED_CONFIG["biaya peralatan kerja"].source_akun,
      dep_akun: ASSET_TRACKED_CONFIG["biaya peralatan kerja"].dep_akun,
      dep_no_akun: ASSET_TRACKED_CONFIG["biaya peralatan kerja"].dep_no_akun,
      dep_tipe_akun: ASSET_TRACKED_CONFIG["biaya peralatan kerja"].dep_tipe_akun,
      asset_total: 0,
      non_asset_total: 0,
      asset_count: 0,
      non_asset_count: 0,
      annual_dep: 0,
      monthly_dep: 0,
      items_detail: []
    },
    perlengkapan_kantor: {
      source_akun: ASSET_TRACKED_CONFIG["biaya perlengkapan kantor"].source_akun,
      dep_akun: ASSET_TRACKED_CONFIG["biaya perlengkapan kantor"].dep_akun,
      dep_no_akun: ASSET_TRACKED_CONFIG["biaya perlengkapan kantor"].dep_no_akun,
      dep_tipe_akun: ASSET_TRACKED_CONFIG["biaya perlengkapan kantor"].dep_tipe_akun,
      asset_total: 0,
      non_asset_total: 0,
      asset_count: 0,
      non_asset_count: 0,
      annual_dep: 0,
      monthly_dep: 0,
      items_detail: []
    }
  };

  (subsList || []).forEach(function (sub) {
    (sub.items || []).forEach(function (it) {
      if (it.skipped) return;
      const low = String(it.akun || "").trim().toLocaleLowerCase("id-ID");
      const targetKey = low === "biaya peralatan kerja"
        ? "peralatan_kerja"
        : (low === "biaya perlengkapan kantor" ? "perlengkapan_kantor" : "");
      if (!targetKey) return;
      const b = buckets[targetKey];
      const details = Array.isArray(it.detail_items) ? it.detail_items : [];
      if (details.length > 0) {
        details.forEach(function (di) {
          const qty = toNum(di.qty);
          const harga = toNum(di.harga);
          const lineMonthlyTotal = computeDetailLineTotalServer(di);
          const mult = di.bulan === "setiap_bulan" ? 12 : 1;
          const annualVal = lineMonthlyTotal * mult;
          if (!String(di.nama || "").trim() && annualVal === 0) return;
          const isAsset = harga >= threshold;
          if (isAsset) {
            b.asset_total += annualVal;
            b.asset_count += 1;
          } else {
            b.non_asset_total += annualVal;
            b.non_asset_count += 1;
          }
          b.items_detail.push({
            budget_id: String(di.budget_id || "-").trim(),
            no_sumber: String(di.no_sumber || "").trim(),
            departemen: sub.departemen || "-",
            proyek: sub.proyek || "-",
            akun: it.akun,
            nama: String(di.nama || "-").trim(),
            keterangan: String(di.keterangan || "").trim(),
            nama_pihak: String(di.nama_pihak || "").trim(),
            bulan: di.bulan || "-",
            monthNum: getMonthNumberStr(di.bulan) || "01",
            qty: qty * mult,
            satuan: String(di.satuan || "UNIT").trim() || "UNIT",
            harga: harga,
            annual_total: annualVal,
            asset_type: isAsset ? "Asset" : "Non Asset"
          });
        });
      } else if (toNum(it.total) > 0) {
        MONTH_KEYS.forEach(function (mKey) {
          const v = toNum(it[mKey]);
          if (v <= 0) return;
          const isAsset = v >= threshold;
          if (isAsset) {
            b.asset_total += v;
            b.asset_count += 1;
          } else {
            b.non_asset_total += v;
            b.non_asset_count += 1;
          }
          b.items_detail.push({
            budget_id: "-",
            no_sumber: "",
            departemen: sub.departemen || "-",
            proyek: sub.proyek || "-",
            akun: it.akun,
            nama: it.akun,
            keterangan: "Nilai langsung " + mKey,
            nama_pihak: "",
            bulan: mKey,
            monthNum: getMonthNumberStr(mKey) || "01",
            qty: 1,
            satuan: "PAKET",
            harga: v,
            annual_total: v,
            asset_type: isAsset ? "Asset" : "Non Asset"
          });
        });
      }
    });
  });

  const depAccounts = [buckets.peralatan_kerja, buckets.perlengkapan_kantor].map(function (b) {
    b.monthly_dep = b.asset_total > 0 ? Math.round(b.asset_total / (depYears * 12)) : 0;
    b.annual_dep = b.monthly_dep * 12;
    const gl = resolveAccountGl(b.dep_akun);
    const noAkun = gl.no_akun || b.dep_no_akun;
    const tipeAkun = gl.tipe_akun || b.dep_tipe_akun;
    const assetItemsOnly = b.items_detail.filter(function (x) { return x.asset_type === "Asset"; });
    const assetSampleNames = assetItemsOnly.slice(0, 6).map(function (x) {
      return x.nama + " (" + x.departemen + ": Rp " + Math.round(x.annual_total).toLocaleString("id-ID") + ")";
    }).join(", ") + (assetItemsOnly.length > 6 ? " +" + (assetItemsOnly.length - 6) + " item lain" : "");
    const depCodePrefix = b.source_akun.toLowerCase().includes("peralatan") ? "DEP-PK" : "DEP-PL";
    const itemRows = b.asset_total > 0 ? MONTH_KEYS.map(function (mKey, mIdx) {
      const mNum = String(mIdx + 1).padStart(2, "0");
      return {
        budget_id: depCodePrefix + "-" + mNum,
        no_sumber: "",
        departemen: "OTOMATIS (GLOBAL)",
        no_akun: noAkun,
        akun: b.dep_akun,
        tipe_akun: tipeAkun,
        kategori: "Depresiasi Asset (Otomatis)",
        proyek: "SEMUA PROYEK",
        nama_pihak: "-",
        tipe_pihak: "-",
        asset_type: "Depresiasi Otomatis",
        nama: "Depresiasi " + b.source_akun + " (Asset Rp " + Math.round(b.asset_total).toLocaleString("id-ID") + " / " + depYears + " Thn / 12 Bln)",
        spesifikasi: "Sumber " + assetItemsOnly.length + " item Asset (>= Rp " + Math.round(threshold).toLocaleString("id-ID") + "): " + (assetSampleNames || "-") + " — dibagi " + depYears + " thn/12 bln",
        qty: 1,
        satuan: "BULAN",
        harga: b.monthly_dep,
        total: b.monthly_dep,
        prioritas: "Otomatis",
        tanggal: "2027-" + mNum + "-01",
        status: "Otomatis",
        catatan: "Asset Basis: Rp " + Math.round(b.asset_total).toLocaleString("id-ID") + " | Bulan: " + MONTH_LABELS[mIdx] + " 2027",
        monthIdx: mIdx,
        monthNum: mNum,
        monthLabel: MONTH_LABELS[mIdx]
      };
    }) : [];
    return {
      nama: b.dep_akun,
      source_akun: b.source_akun,
      kategori: "Depresiasi Asset (Otomatis)",
      no_akun: noAkun,
      tipe_akun: tipeAkun,
      is_auto_depreciation: true,
      asset_basis: b.asset_total,
      depreciation_years: depYears,
      asset_threshold: threshold,
      monthly: MONTH_KEYS.map(function () { return b.monthly_dep; }),
      monthly_dep: b.monthly_dep,
      total: b.annual_dep,
      count: b.asset_count,
      itemRows: itemRows,
      detail_items: itemRows.map(function (r, idx) {
        return {
          budget_id: r.budget_id,
          no_sumber: "",
          nama: r.nama,
          keterangan: r.spesifikasi,
          nama_pihak: "-",
          tipe_pihak: "-",
          no_akun: noAkun,
          tipe_akun: tipeAkun,
          asset_type: "Depresiasi Otomatis",
          qty: 1,
          satuan: "BULAN",
          harga: b.monthly_dep,
          bulan: MONTH_KEYS[idx],
          total: b.monthly_dep
        };
      })
    };
  });

  return {
    asset_threshold: threshold,
    depreciation_years: depYears,
    peralatan_kerja: buckets.peralatan_kerja,
    perlengkapan_kantor: buckets.perlengkapan_kantor,
    total_asset: buckets.peralatan_kerja.asset_total + buckets.perlengkapan_kantor.asset_total,
    total_non_asset: buckets.peralatan_kerja.non_asset_total + buckets.perlengkapan_kantor.non_asset_total,
    total_depreciation_monthly: buckets.peralatan_kerja.monthly_dep + buckets.perlengkapan_kantor.monthly_dep,
    total_depreciation_annual: buckets.peralatan_kerja.annual_dep + buckets.perlengkapan_kantor.annual_dep,
    depreciation_accounts: depAccounts
  };
}

// ---------- Server HTTP ----------
async function handleRequestInner(req, res) {
  // Header keamanan standar Lourdes (standar-app.md §5)
  res.setHeader("X-Frame-Options", "DENY");
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("X-Robots-Tag", "noindex, nofollow");

  // Healthcheck Coolify: ringan, tanpa memuat DB
  if (req.url === "/api/health") {
    res.writeHead(200, { "Content-Type": "application/json", "Cache-Control": "no-store" });
    res.end(JSON.stringify({ ok: true }));
    return;
  }

  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type, Authorization");
  res.setHeader("Access-Control-Allow-Methods", "GET, POST, DELETE, OPTIONS");

  if (req.method === "OPTIONS") {
    res.writeHead(204);
    res.end();
    return;
  }

  let url = req.url.split("?")[0];
  if (url.startsWith("/api/")) {
    res.setHeader("Cache-Control", "no-store, no-cache, must-revalidate, proxy-revalidate");
    res.setHeader("Pragma", "no-cache");
    res.setHeader("Expires", "0");
  }

  // --- Identifikasi User dari Sesi Lourdes ---
  req.user = getSessionUser(req);

  // --- API: SSO dari Smart BARA (satu-satunya pintu login; login password sudah dimatikan) ---
  // Dipanggil oleh bara.lourdes.cloud/budget-gate.html dengan access token Supabase user + company pilihan.
  if (url === "/api/auth/sso" && req.method === "POST") {
    if (!isSameOriginRequest(req)) {
      res.writeHead(403, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ error: "Permintaan login ditolak (origin tidak sah)." }));
      return;
    }
    let body = "";
    let tooLarge = false;
    req.on("data", function (c) {
      body += c;
      if (body.length > 32 * 1024) { tooLarge = true; req.destroy(); }
    });
    req.on("end", async function () {
      if (tooLarge) return;
      try {
        let d = {};
        try { d = JSON.parse(body || "{}"); } catch (_) {}
        const authResult = await db.authenticateAccessToken(d.access_token, d.company);
        // Mode cek saja (dipakai menu Smart BARA): company apa yang boleh dibuka akun ini, tanpa membuat sesi.
        if (d.check_only) {
          const companies = authResult.ok ? authResult.allowed_companies : (authResult.code === "choose_company" ? authResult.companies : []);
          res.writeHead(200, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ companies: companies || [], error: companies && companies.length ? "" : authResult.error }));
          return;
        }
        if (!authResult.ok) {
          res.writeHead(authResult.status || 401, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ error: authResult.error, code: authResult.code || "", companies: authResult.companies || [] }));
          return;
        }
        const prev = getSessionUser(req);
        if (prev && prev.id === authResult.user.id && prev.company !== authResult.user.company) {
          console.log("[AUTH] " + authResult.user.email + " pindah company Budget: " + prev.company + " -> " + authResult.user.company);
        }
        const sessionToken = db.createSessionToken(authResult.user);
        setSessionCookie(res, sessionToken);
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({
          ok: true,
          companies: authResult.allowed_companies,
          user: Object.assign({}, authResult.user, { company_name: getCompanyInfo(authResult.user.company).name })
        }));
      } catch (e) {
        res.writeHead(500, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: "Gagal memproses autentikasi: " + e.message }));
      }
    });
    return;
  }

  // --- API: Info User Login Sekarang ---
  if (url === "/api/auth/me" && req.method === "GET") {
    if (!req.user) {
      const rej = getSessionRejection(req);
      if (rej) rejectSessionCookies(res, rej);
      res.writeHead(401, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ user: null, error: rej ? rej.message : "Belum login", reason: rej ? rej.reason : "no_session" }));
      return;
    }
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ user: Object.assign({}, req.user, { company_name: getCompanyInfo(req.user.company).name }) }));
    return;
  }

  // --- API: Logout ---
  if (url === "/api/auth/logout" && req.method === "POST") {
    clearSessionCookie(res);
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ ok: true }));
    return;
  }

  // --- Gerbang Halaman Web: tanpa sesi -> gerbang SSO Smart BARA (/budget-gate.html di domain BARA) ---
  // App ini disajikan di bara.lourdes.cloud/budget/ (proxy server.mjs BARA memotong prefix /budget),
  // jadi path absolut "/budget-gate.html" menunjuk ke halaman BARA. `next` = path di dalam app Budget.
  const isHtmlPage = url === "/" || url.endsWith(".html");
  if (isHtmlPage && !req.user) {
    const nextTarget = (url === "/" ? "/index.html" : req.url);
    const rej = getSessionRejection(req);
    if (rej) rejectSessionCookies(res, rej);
    res.writeHead(302, { Location: SSO_GATE_PATH + "?next=" + encodeURIComponent(nextTarget) });
    res.end();
    return;
  }

  // --- API Guard: Semua endpoint /api/* (kecuali public) wajib terautentikasi ---
  if (url.startsWith("/api/")) {
    if (!req.user) {
      const rej = getSessionRejection(req);
      if (rej) rejectSessionCookies(res, rej);
      res.writeHead(401, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ error: rej ? rej.message : "Sesi login diperlukan. Silakan login kembali.", reason: rej ? rej.reason : "no_session", require_login: true }));
      return;
    }

    // Role Guard: Viewer tidak diizinkan submit form
    if (req.user.role === "viewer" && (url === "/api/submit" || url === "/api/submit-multi-proyek" || url === "/api/import-excel")) {
      res.writeHead(403, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ error: "Akses ditolak. Akun dengan role Viewer hanya memiliki hak baca (read-only)." }));
      return;
    }
  }

  // Cek otorisasi Admin sebelum melakukan pemuatan / mutasi DB
  if (denyAdminRequest(req, res, url)) return;

  // Approval BOD: endpoint approval & kunci perubahan data (GMI + GIS) setelah disetujui.
  if (req.user && await handleApprovalApi(req, res, url)) return;
  if (await denyIfApprovalLocked(req, res, url)) return;

  const dbScopes = getRequiredDbScopes(url, req.method);
  if (dbScopes) {
    try {
      const isMutation = req.method !== "GET" && url !== "/api/backup-all" && !url.endsWith("/export-excel") && !url.endsWith("/export");
      await loadDatabaseState(dbScopes, isMutation);
      repairLocalSubmissionsOnBootIfNeeded();
    } catch (e) {
      res.writeHead(500, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ error: e.message }));
      return;
    }
  }

  // --- API: daftar departemen (dari settings) ---
  if (url === "/api/departemen" && req.method === "GET") {
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify(settings.departemen));
    return;
  }

  // --- API: daftar proyek (dari settings) ---
  if (url === "/api/proyek" && req.method === "GET") {
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify(settings.proyek));
    return;
  }

  // --- API: tambah departemen ---
  if (url === "/api/settings/departemen" && req.method === "POST") {
    let body = "";
    req.on("data", function (c) { body += c; });
    req.on("end", async function () {
      try {
        const d = JSON.parse(body);
        const nama = String(d.nama || "").trim();
        if (!nama) {
          res.writeHead(400, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ error: "Nama departemen wajib diisi" }));
          return;
        }
        if (settings.departemen.includes(nama)) {
          res.writeHead(400, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ error: "Departemen '" + nama + "' sudah ada" }));
          return;
        }
        settings.departemen.push(nama);
        DEPT_LIST = settings.departemen.slice();
        // Inisialisasi pemetaan proyek dan akun untuk departemen baru.
        if (!settings.dept_proyek_map[nama]) settings.dept_proyek_map[nama] = [];
        settings.dept_akun_map[nama] = AKUN.map(function(a){ return a.nama; });
        await saveSettings();
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ ok: true, departemen: settings.departemen }));
      } catch (e) {
        res.writeHead(500, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: e.message }));
      }
    });
    return;
  }

  // --- API: rename departemen ---
  if (url === "/api/settings/departemen/rename" && req.method === "POST") {
    let body = "";
    req.on("data", function (c) { body += c; });
    req.on("end", async function () {
      try {
        const d = JSON.parse(body);
        const oldNama = String(d.old_nama || "").trim();
        const newNama = String(d.new_nama || "").trim();
        if (!oldNama || !newNama) {
          res.writeHead(400, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ error: "Nama departemen lama dan baru wajib diisi." }));
          return;
        }
        if (oldNama === newNama) {
          res.writeHead(400, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ error: "Nama departemen baru tidak boleh sama dengan nama lama." }));
          return;
        }
        const idx = settings.departemen.indexOf(oldNama);
        if (idx === -1) {
          res.writeHead(404, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ error: "Departemen '" + oldNama + "' tidak ditemukan." }));
          return;
        }
        const duplicateExists = settings.departemen.some(function (name) {
          return name !== oldNama && name.toLocaleLowerCase("id-ID") === newNama.toLocaleLowerCase("id-ID");
        });
        if (duplicateExists || submissions.some(function (s) { return s.departemen === newNama; })) {
          res.writeHead(400, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ error: "Departemen '" + newNama + "' sudah ada." }));
          return;
        }

        const nowIso = new Date().toISOString();
        const nextSettings = JSON.parse(JSON.stringify(settings));
        nextSettings.departemen[idx] = newNama;
        if (Object.prototype.hasOwnProperty.call(nextSettings.dept_proyek_map || {}, oldNama)) {
          nextSettings.dept_proyek_map[newNama] = nextSettings.dept_proyek_map[oldNama];
          delete nextSettings.dept_proyek_map[oldNama];
        } else {
          if (!nextSettings.dept_proyek_map) nextSettings.dept_proyek_map = {};
          nextSettings.dept_proyek_map[newNama] = [];
        }
        if (Object.prototype.hasOwnProperty.call(nextSettings.dept_akun_map || {}, oldNama)) {
          nextSettings.dept_akun_map[newNama] = nextSettings.dept_akun_map[oldNama];
          delete nextSettings.dept_akun_map[oldNama];
        } else {
          if (!nextSettings.dept_akun_map) nextSettings.dept_akun_map = {};
          nextSettings.dept_akun_map[newNama] = AKUN.map(function (a) { return a.nama; });
        }
        if (Array.isArray(nextSettings.active_combinations)) {
          nextSettings.active_combinations = nextSettings.active_combinations.map(function (c) {
            return c && c.dept === oldNama ? Object.assign({}, c, { dept: newNama }) : c;
          });
        }

        const updatedSubmissions = [];
        submissions.forEach(function (sub, sIdx) {
          if (sub.departemen === oldNama) {
            const copy = JSON.parse(JSON.stringify(sub));
            copy.departemen = newNama;
            copy.updated_at = nowIso;
            updatedSubmissions.push({ index: sIdx, record: copy });
          }
        });

        const updatedAudits = [];
        globalPriceAudit.forEach(function (audit, aIdx) {
          let changed = false;
          const copy = JSON.parse(JSON.stringify(audit));
          ["before", "after"].forEach(function (key) {
            if (Array.isArray(copy[key])) {
              copy[key].forEach(function (rec) {
                if (rec && rec.departemen === oldNama) {
                  rec.departemen = newNama;
                  changed = true;
                }
              });
            }
          });
          if (changed) updatedAudits.push({ index: aIdx, audit: copy });
        });

        if (db.isRemote) {
          if (updatedSubmissions.length > 0) {
            await db.upsertSubmissions(updatedSubmissions.map(function (u) { return u.record; }), "id");
          }
          for (let ai = 0; ai < updatedAudits.length; ai++) {
            await db.updateAuditPayload(AUDIT_TABLES.price, updatedAudits[ai].audit);
          }
          await db.saveSettings(nextSettings);
          dbCacheTimestamps.settings = Date.now();
          dbCacheTimestamps.submissions = Date.now();
          dbCacheTimestamps.audits = Date.now();
        }

        settings = nextSettings;
        DEPT_LIST = settings.departemen.slice();
        updatedSubmissions.forEach(function (u) { submissions[u.index] = u.record; });
        updatedAudits.forEach(function (u) { globalPriceAudit[u.index] = u.audit; });
        if (!db.isRemote) {
          saveSettings();
          if (updatedSubmissions.length > 0) saveSubmissions();
          if (updatedAudits.length > 0) saveGlobalPriceAudit();
        }

        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({
          ok: true,
          old_nama: oldNama,
          new_nama: newNama,
          departemen: settings.departemen,
          updated_submissions: updatedSubmissions.length
        }));
      } catch (e) {
        res.writeHead(500, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: e.message }));
      }
    });
    return;
  }

  // --- API: hapus departemen ---
  if (url.startsWith("/api/settings/departemen/") && req.method === "DELETE") {
    const nama = decodeURIComponent(url.substring("/api/settings/departemen/".length));
    try {
      const idx = settings.departemen.indexOf(nama);
      if (idx === -1) {
        res.writeHead(404, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: "Departemen '" + nama + "' tidak ditemukan" }));
        return;
      }
      // Cek apakah ada submission yang menggunakan departemen ini
      const used = submissions.some(function(s) { return s.departemen === nama; });
      if (used) {
        res.writeHead(400, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: "Tidak bisa hapus departemen '" + nama + "' karena sudah digunakan dalam pengisian kuesioner" }));
        return;
      }
      settings.departemen.splice(idx, 1);
      DEPT_LIST = settings.departemen.slice();
      delete settings.dept_proyek_map[nama];
      delete settings.dept_akun_map[nama];
      // Hapus dari active_combinations
      settings.active_combinations = settings.active_combinations.filter(function(c) { return c.dept !== nama; });
      await saveSettings();
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ ok: true, departemen: settings.departemen }));
    } catch (e) {
      res.writeHead(500, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ error: e.message }));
    }
    return;
  }

  // --- API: tambah proyek ---
  if (url === "/api/settings/proyek" && req.method === "POST") {
    let body = "";
    req.on("data", function (c) { body += c; });
    req.on("end", async function () {
      try {
        const d = JSON.parse(body);
        const nama = String(d.nama || "").trim();
        if (!nama) {
          res.writeHead(400, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ error: "Nama proyek wajib diisi" }));
          return;
        }
        if (settings.proyek.includes(nama)) {
          res.writeHead(400, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ error: "Proyek '" + nama + "' sudah ada" }));
          return;
        }
        settings.proyek.push(nama);
        PROYEK_LIST = settings.proyek.slice();
        // Tambahkan proyek baru ke mapping semua departemen yang ada
        DEPT_LIST.forEach(function(d){
          if (!settings.dept_proyek_map[d]) settings.dept_proyek_map[d] = [];
          if (!settings.dept_proyek_map[d].includes(nama)) settings.dept_proyek_map[d].push(nama);
        });
        await saveSettings();
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ ok: true, proyek: settings.proyek }));
      } catch (e) {
        res.writeHead(500, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: e.message }));
      }
    });
    return;
  }

  // --- API: hapus proyek ---
  if (url.startsWith("/api/settings/proyek/") && req.method === "DELETE") {
    const nama = decodeURIComponent(url.substring("/api/settings/proyek/".length));
    try {
      const idx = settings.proyek.indexOf(nama);
      if (idx === -1) {
        res.writeHead(404, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: "Proyek '" + nama + "' tidak ditemukan" }));
        return;
      }
      // Cek apakah ada submission yang menggunakan proyek ini
      const used = submissions.some(function(s) { return s.proyek === nama; });
      if (used) {
        res.writeHead(400, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: "Tidak bisa hapus proyek '" + nama + "' karena sudah digunakan dalam pengisian kuesioner" }));
        return;
      }
      settings.proyek.splice(idx, 1);
      PROYEK_LIST = settings.proyek.slice();
      // Hapus proyek dari semua mapping
      DEPT_LIST.forEach(function(d){
        if (settings.dept_proyek_map[d]) {
          settings.dept_proyek_map[d] = settings.dept_proyek_map[d].filter(function(p) { return p !== nama; });
        }
      });
      // Hapus dari active_combinations
      settings.active_combinations = settings.active_combinations.filter(function(c) { return c.proyek !== nama; });
      await saveSettings();
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ ok: true, proyek: settings.proyek }));
    } catch (e) {
      res.writeHead(500, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ error: e.message }));
    }
    return;
  }

  // --- API: Tambah / Edit Master Nama Akun di Setting ---
  if (url === "/api/settings/akun" && req.method === "POST") {
    let body = "";
    req.on("data", function (c) { body += c; });
    req.on("end", async function () {
      try {
        const d = JSON.parse(body || "{}");
        const nama = String(d.nama || "").replace(/\s+/g, " ").trim();
        const oldNama = String(d.old_nama || "").replace(/\s+/g, " ").trim();
        const noAkun = String(d.no_akun || "").trim();
        const tipeAkun = String(d.tipe_akun || "").trim();
        const kategori = String(d.kategori || "").trim();
        const enableAllDepts = d.enable_all_depts !== false;

        if (!nama) {
          res.writeHead(400, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ error: "Nama akun wajib diisi." }));
          return;
        }

        // Jika rename dari oldNama ke nama baru
        if (oldNama && oldNama.toLocaleLowerCase("id-ID") !== nama.toLocaleLowerCase("id-ID")) {
          const conflict = AKUN.find(function (a) {
            return String(a.nama || "").trim().toLocaleLowerCase("id-ID") === nama.toLocaleLowerCase("id-ID");
          });
          if (conflict) {
            res.writeHead(400, { "Content-Type": "application/json" });
            res.end(JSON.stringify({ error: "Nama akun '" + nama + "' sudah digunakan." }));
            return;
          }
          const targetAcc = AKUN.find(function (a) {
            return String(a.nama || "").trim().toLocaleLowerCase("id-ID") === oldNama.toLocaleLowerCase("id-ID");
          });
          if (targetAcc) {
            const prevCanonical = targetAcc.nama;
            targetAcc.nama = nama;
            const inf = inferTipeAkunAndKategori(nama, noAkun, tipeAkun, kategori);
            targetAcc.no_akun = noAkun;
            targetAcc.tipe_akun = inf.tipe_akun;
            targetAcc.kategori = inf.kategori;

            // Update dept_akun_map
            Object.keys(settings.dept_akun_map || {}).forEach(function (dept) {
              const arr = settings.dept_akun_map[dept];
              if (Array.isArray(arr)) {
                const idx = arr.indexOf(prevCanonical);
                if (idx >= 0) arr[idx] = nama;
              }
            });

            // Update custom_akun_list & custom_gl_map
            if (!Array.isArray(settings.custom_akun_list)) settings.custom_akun_list = [];
            settings.custom_akun_list = settings.custom_akun_list.filter(function (c) {
              return String(c.nama || "").toLocaleLowerCase("id-ID") !== prevCanonical.toLocaleLowerCase("id-ID");
            });
            settings.custom_akun_list.push({
              nama: nama,
              kategori: targetAcc.kategori,
              no_akun: targetAcc.no_akun,
              tipe_akun: targetAcc.tipe_akun
            });
            if (!settings.custom_gl_map) settings.custom_gl_map = {};
            delete settings.custom_gl_map[prevCanonical];
            settings.custom_gl_map[nama] = {
              nama: nama,
              no_akun: targetAcc.no_akun,
              tipe_akun: targetAcc.tipe_akun
            };

            // Update submissions yang menggunakan prevCanonical
            for (let sIdx = 0; sIdx < submissions.length; sIdx++) {
              const sub = submissions[sIdx];
              let subChanged = false;
              (sub.items || []).forEach(function (it) {
                if (it.akun === prevCanonical) {
                  it.akun = nama;
                  it.no_akun = targetAcc.no_akun || it.no_akun;
                  it.tipe_akun = isBiayaPeralatanKerjaAccount(nama)
                    ? getDeptSpecificTipeAkun(nama, sub.departemen, targetAcc.tipe_akun)
                    : (targetAcc.tipe_akun || it.tipe_akun);
                  subChanged = true;
                }
              });
              if (subChanged) {
                await updateSubmission(sub);
              }
            }
          }
        }

        const reg = registerOrEnableAccount(nama, {
          no_akun: noAkun,
          tipe_akun: tipeAkun,
          kategori: kategori,
          enable_all_depts: enableAllDepts,
          update_existing: true
        });

        await saveSettings();
        const enrichedAkun = AKUN.map(function (a) {
          const gl = resolveAccountGl(a.nama, "");
          return Object.assign({}, a, {
            no_akun: gl.no_akun || a.no_akun || "",
            tipe_akun: gl.tipe_akun || a.tipe_akun || "",
            has_gl_binding: !!(gl.no_akun || a.no_akun)
          });
        });

        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({
          ok: true,
          is_new: reg ? reg.is_new : false,
          account: reg ? reg.account : null,
          akun: enrichedAkun,
          settings: settings
        }));
      } catch (e) {
        res.writeHead(500, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: e.message }));
      }
    });
    return;
  }

  // --- API: Hapus Master Nama Akun di Setting ---
  if (url.startsWith("/api/settings/akun/") && req.method === "DELETE") {
    const nama = decodeURIComponent(url.substring("/api/settings/akun/".length)).trim();
    try {
      const idx = AKUN.findIndex(function (a) {
        return String(a.nama || "").trim().toLocaleLowerCase("id-ID") === nama.toLocaleLowerCase("id-ID");
      });
      if (idx === -1) {
        res.writeHead(404, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: "Nama akun '" + nama + "' tidak ditemukan." }));
        return;
      }
      const canonical = AKUN[idx].nama;
      const usedInSubmission = submissions.some(function (s) {
        return (s.items || []).some(function (it) {
          return it.akun === canonical && !it.skipped && (toNum(it.total) > 0 || (Array.isArray(it.detail_items) && it.detail_items.length > 0));
        });
      });
      if (usedInSubmission) {
        res.writeHead(400, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: "Tidak bisa menghapus akun '" + canonical + "' karena sedang memiliki data item di pengisian kuesioner." }));
        return;
      }

      AKUN.splice(idx, 1);
      if (!Array.isArray(settings.custom_akun_list)) settings.custom_akun_list = [];
      settings.custom_akun_list = settings.custom_akun_list.filter(function (c) {
        return String(c.nama || "").trim().toLocaleLowerCase("id-ID") !== canonical.toLocaleLowerCase("id-ID");
      });
      if (!Array.isArray(settings.deleted_akun_list)) settings.deleted_akun_list = [];
      if (!settings.deleted_akun_list.includes(canonical)) {
        settings.deleted_akun_list.push(canonical);
      }
      Object.keys(settings.dept_akun_map || {}).forEach(function (d) {
        if (Array.isArray(settings.dept_akun_map[d])) {
          settings.dept_akun_map[d] = settings.dept_akun_map[d].filter(function (n) { return n !== canonical; });
        }
      });
      if (!db.isRemote) saveAkunMasterFile();
      await saveSettings();

      const enrichedAkun = AKUN.map(function (a) {
        const gl = resolveAccountGl(a.nama, "");
        return Object.assign({}, a, {
          no_akun: gl.no_akun || a.no_akun || "",
          tipe_akun: gl.tipe_akun || a.tipe_akun || "",
          has_gl_binding: !!(gl.no_akun || a.no_akun)
        });
      });

      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ ok: true, deleted: canonical, akun: enrichedAkun, settings: settings }));
    } catch (e) {
      res.writeHead(500, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ error: e.message }));
    }
    return;
  }

  // --- API: get setting mapping dept-proyek & aturan asset/depresiasi ---
  if (url === "/api/settings" && req.method === "GET") {
    const publicSettings = Object.assign({}, settings, {
      dept_alias_map: normalizeDeptAliasMapObj(settings.dept_alias_map),
      asset_threshold: getAssetThreshold(),
      depreciation_years: getDepreciationYears(),
      compare_cogs_rp: normalizeCompareCogsRp(settings.compare_cogs_rp),
      compare_cogs_updated_at: String(settings.compare_cogs_updated_at || ""),
      kuesioner_closed: !!settings.kuesioner_closed,
      kuesioner_closed_message: String(settings.kuesioner_closed_message || DEFAULT_KUESIONER_CLOSED_MESSAGE).trim() || DEFAULT_KUESIONER_CLOSED_MESSAGE,
      kuesioner_closed_at: settings.kuesioner_closed ? String(settings.kuesioner_closed_at || "") : ""
    });
    delete publicSettings.admin_password_hash;
    delete publicSettings.admin_password_enabled;
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify(publicSettings));
    return;
  }

  // --- API: cek status akses kuesioner (tutup periode / buka lewat login admin) ---
  if (url === "/api/kuesioner/access-status" && req.method === "GET") {
    const closed = !!settings.kuesioner_closed;
    const unlocked = !closed || hasClosedKuesionerAdminAccess(req);
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify({
      closed: closed,
      admin_unlocked: unlocked,
      message: String(settings.kuesioner_closed_message || DEFAULT_KUESIONER_CLOSED_MESSAGE).trim() || DEFAULT_KUESIONER_CLOSED_MESSAGE,
      closed_at: closed ? String(settings.kuesioner_closed_at || "") : "",
      admin_password_enabled: false
    }));
    return;
  }

  if (url === "/api/kuesioner/admin-unlock" && req.method === "POST") {
    let body = "";
    req.on("data", function (c) { body += c; });
    req.on("end", function () {
      try {
        const d = JSON.parse(body || "{}");
        const pw = String(d.password || "");
        if (!pw && !extractBasicAuthPassword(req)) {
          res.writeHead(401, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ error: "Masukkan password akses admin terlebih dahulu." }));
          return;
        }
        if (!hasClosedKuesionerAdminAccess(req, pw)) {
          res.writeHead(403, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ error: "Password akses admin salah." }));
          return;
        }
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({
          ok: true,
          admin_unlocked: true,
          closed: !!settings.kuesioner_closed,
          message: String(settings.kuesioner_closed_message || DEFAULT_KUESIONER_CLOSED_MESSAGE).trim() || DEFAULT_KUESIONER_CLOSED_MESSAGE,
          closed_at: settings.kuesioner_closed ? String(settings.kuesioner_closed_at || "") : ""
        }));
      } catch (e) {
        res.writeHead(400, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: e.message }));
      }
    });
    return;
  }

  // --- API: aktif/nonaktifkan penutupan periode pengisian kuesioner (dari Setting) ---
  if (url === "/api/settings/kuesioner-status" && req.method === "POST") {
    let body = "";
    req.on("data", function (c) { body += c; });
    req.on("end", async function () {
      try {
        const d = JSON.parse(body || "{}");
        const nextClosed = !!d.closed;
        const nextMsg = String(d.message !== undefined ? d.message : (settings.kuesioner_closed_message || DEFAULT_KUESIONER_CLOSED_MESSAGE)).trim() || DEFAULT_KUESIONER_CLOSED_MESSAGE;
        settings.kuesioner_closed = nextClosed;
        settings.kuesioner_closed_message = nextMsg;
        settings.kuesioner_closed_at = nextClosed
          ? (String(d.closed_at || "").trim() || new Date().toISOString())
          : "";
        await saveSettings();
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({
          ok: true,
          kuesioner_closed: settings.kuesioner_closed,
          kuesioner_closed_message: settings.kuesioner_closed_message,
          kuesioner_closed_at: settings.kuesioner_closed_at
        }));
      } catch (e) {
        res.writeHead(500, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: e.message }));
      }
    });
    return;
  }

  // --- API: status/config password admin ---
  if (url === "/api/security" && req.method === "GET") {
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ password_enabled: false }));
    return;
  }

  if (url === "/api/security" && req.method === "POST") {
    let body = "";
    req.on("data", function (chunk) { body += chunk; });
    req.on("end", async function () {
      try {
        const data = JSON.parse(body);
        if (data.enabled === false) {
          settings.admin_password_enabled = false;
          delete settings.admin_password_hash;
          await saveSettings();
          res.writeHead(200, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: true, password_enabled: false }));
          return;
        }
        const password = String(data.password || "");
        if (password.length < 8) {
          res.writeHead(400, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ error: "Password harus memiliki minimal 8 karakter." }));
          return;
        }
        settings.admin_password_hash = hashAdminPassword(password);
        settings.admin_password_enabled = true;
        await saveSettings();
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ ok: true, password_enabled: true }));
      } catch (e) {
        res.writeHead(400, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: e.message }));
      }
    });
    return;
  }

  // --- API: save setting mapping dept-proyek ---
  if (url === "/api/settings" && req.method === "POST") {
    let body = "";
    req.on("data", function (c) { body += c; });
    req.on("end", async function () {
      try {
        const d = JSON.parse(body);
        if (d.dept_proyek_map) settings.dept_proyek_map = d.dept_proyek_map;
        if (d.dept_akun_map) settings.dept_akun_map = d.dept_akun_map;
        if (d.active_combinations) settings.active_combinations = d.active_combinations;
        if (d.forecast_site_map && typeof d.forecast_site_map === "object") {
          settings.forecast_site_map = normalizeForecastSiteMapObj(d.forecast_site_map);
        }
        if (d.dept_alias_map && typeof d.dept_alias_map === "object") {
          settings.dept_alias_map = normalizeDeptAliasMapObj(d.dept_alias_map);
        }
        if (d.asset_threshold !== undefined && Number.isFinite(Number(d.asset_threshold)) && Number(d.asset_threshold) >= 0) {
          settings.asset_threshold = Number(d.asset_threshold);
        }
        if (d.depreciation_years !== undefined && Number.isFinite(Number(d.depreciation_years)) && Number(d.depreciation_years) > 0) {
          settings.depreciation_years = Number(d.depreciation_years);
        }
        if (d.kuesioner_closed !== undefined) {
          settings.kuesioner_closed = !!d.kuesioner_closed;
          settings.kuesioner_closed_at = settings.kuesioner_closed
            ? (settings.kuesioner_closed_at || new Date().toISOString())
            : "";
        }
        if (d.kuesioner_closed_message !== undefined) {
          settings.kuesioner_closed_message = String(d.kuesioner_closed_message || "").trim() || DEFAULT_KUESIONER_CLOSED_MESSAGE;
        }
        if (d.compare_cogs_rp !== undefined) {
          settings.compare_cogs_rp = normalizeCompareCogsRp(d.compare_cogs_rp);
          settings.compare_cogs_updated_at = new Date().toISOString();
        }
        await saveSettings();
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ ok: true }));
      } catch (e) {
        res.writeHead(500, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: e.message }));
      }
    });
    return;
  }

  // --- API: save global pengaturan batas Asset & umur Depresiasi ---
  if (url === "/api/settings/asset-depreciation" && req.method === "POST") {
    let body = "";
    req.on("data", function (c) { body += c; });
    req.on("end", async function () {
      try {
        const d = JSON.parse(body || "{}");
        const nextThreshold = d.asset_threshold !== undefined ? Number(d.asset_threshold) : getAssetThreshold();
        const nextYears = d.depreciation_years !== undefined ? Number(d.depreciation_years) : getDepreciationYears();
        if (!Number.isFinite(nextThreshold) || nextThreshold < 0) {
          res.writeHead(400, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ error: "Batas nominal Asset harus angka >= 0." }));
          return;
        }
        if (!Number.isFinite(nextYears) || nextYears <= 0 || nextYears > 100) {
          res.writeHead(400, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ error: "Umur depresiasi (tahun) harus antara 1 sampai 100 tahun." }));
          return;
        }
        settings.asset_threshold = nextThreshold;
        settings.depreciation_years = nextYears;

        // Perbarui field asset_type di submission yang memiliki item Peralatan Kerja / Perlengkapan Kantor
        const changedSubs = [];
        submissions.forEach(function (sub) {
          let changed = false;
          (sub.items || []).forEach(function (it) {
            if (!isAssetTrackedAccount(it.akun) || !Array.isArray(it.detail_items)) return;
            it.detail_items.forEach(function (di) {
              const newTag = getAssetIdentity(it.akun, di.harga);
              if (di.asset_type !== newTag) {
                di.asset_type = newTag;
                changed = true;
              }
            });
          });
          if (changed) changedSubs.push(sub);
        });

        await saveSettings();
        if (changedSubs.length > 0) {
          if (db.isRemote) {
            await db.upsertSubmissions(changedSubs, "id");
            dbCacheTimestamps.submissions = Date.now();
          } else {
            saveSubmissions();
          }
        }

        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({
          ok: true,
          asset_threshold: getAssetThreshold(),
          depreciation_years: getDepreciationYears(),
          updated_submissions: changedSubs.length
        }));
      } catch (e) {
        res.writeHead(500, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: e.message }));
      }
    });
    return;
  }

  // --- API: save setting penyamaan Nama Site Forecast <-> Proyek Budget ---
  if (url === "/api/settings/forecast-site-map" && req.method === "POST") {
    let body = "";
    req.on("data", function (c) { body += c; });
    req.on("end", async function () {
      try {
        const d = JSON.parse(body || "{}");
        settings.forecast_site_map = normalizeForecastSiteMapObj(d.forecast_site_map);
        await saveSettings();
        const safeSettings = Object.assign({}, settings);
        delete safeSettings.admin_password_hash;
        delete safeSettings.admin_password_enabled;
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({
          ok: true,
          forecast_site_map: settings.forecast_site_map,
          settings: safeSettings
        }));
      } catch (e) {
        res.writeHead(400, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: "Gagal menyimpan penyamaan site: " + e.message }));
      }
    });
    return;
  }

  // --- API: save setting penggabungan Departemen yang Sama (untuk Grafik, Resume & Ringkasan) ---
  if (url === "/api/settings/dept-alias-map" && req.method === "POST") {
    let body = "";
    req.on("data", function (c) { body += c; });
    req.on("end", async function () {
      try {
        const d = JSON.parse(body || "{}");
        settings.dept_alias_map = normalizeDeptAliasMapObj(d.dept_alias_map);
        await saveSettings();
        const safeSettings = Object.assign({}, settings, {
          dept_alias_map: settings.dept_alias_map
        });
        delete safeSettings.admin_password_hash;
        delete safeSettings.admin_password_enabled;
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({
          ok: true,
          dept_alias_map: settings.dept_alias_map,
          settings: safeSettings
        }));
      } catch (e) {
        res.writeHead(400, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: "Gagal menyimpan penggabungan departemen: " + e.message }));
      }
    });
    return;
  }

  // --- API: daftar akun ---
  if (url === "/api/akun" && req.method === "GET") {
    const query = new URL(req.url, "http://localhost").searchParams;
    const departemen = String(query.get("departemen") || "").trim();
    const enrichedAkun = AKUN.map(function (a) {
      const gl = resolveAccountGl(a.nama, departemen);
      return Object.assign({}, a, {
        no_akun: gl.no_akun || a.no_akun || "",
        tipe_akun: gl.tipe_akun || a.tipe_akun || "",
        has_gl_binding: !!gl.no_akun
      });
    });
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify(enrichedAkun));
    return;
  }

  // --- API: master GL mapping (Nama Akun <-> No. Akun & Tipe Akun + Pelanggan/Pemasok) ---
  if (url === "/api/gl-master" && req.method === "GET") {
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify(getResolvedGlPayload()));
    return;
  }

  // --- API: simpan custom override GL / tambah Pelanggan/Pemasok ---
  if (url === "/api/gl-master/custom" && req.method === "POST") {
    let body = "";
    req.on("data", function (c) { body += c; });
    req.on("end", async function () {
      try {
        const d = JSON.parse(body);
        if (!settings.custom_gl_map || typeof settings.custom_gl_map !== "object") settings.custom_gl_map = {};
        if (!Array.isArray(settings.custom_pihak_list)) settings.custom_pihak_list = [];

        if (d.bindings && typeof d.bindings === "object") {
          Object.entries(d.bindings).forEach(function (entry) {
            const akun = String(entry[0] || "").trim();
            const val = entry[1] || {};
            if (!akun) return;
            settings.custom_gl_map[akun] = {
              nama: akun,
              no_akun: String(val.no_akun || "").trim(),
              tipe_akun: String(val.tipe_akun || "").trim()
            };
          });
        }
        if (d.add_pihak && d.add_pihak.nama) {
          const pName = String(d.add_pihak.nama || "").trim();
          const pType = String(d.add_pihak.tipe || "Pemasok").trim() || "Pemasok";
          const exists = getResolvedGlPayload().pihak_list.some(function (p) {
            return p.nama.toLocaleLowerCase("id-ID") === pName.toLocaleLowerCase("id-ID");
          });
          if (!exists) {
            settings.custom_pihak_list.push({ nama: pName, tipe: pType, akun_terkait: [] });
          }
        }
        await saveSettings();
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ ok: true, gl_master: getResolvedGlPayload() }));
      } catch (e) {
        res.writeHead(400, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: e.message }));
      }
    });
    return;
  }

  // --- API: Backup All Data (.json) & Restore Data (.json) (Admin Role) ---
  if (url === "/api/backup-all" && req.method === "POST") {
    let body = "";
    req.on("data", function (c) { body += c; });
    req.on("end", function () {
      try {
        const payload = JSON.parse(body || "{}");

        const totalBudget = (submissions || []).reduce(function (s, sub) {
          return s + toNum(sub && sub.total_tahunan);
        }, 0);
        const nowIso = new Date().toISOString();
        const dateStr = nowIso.slice(0, 10);
        const backupObj = {
          backup_format: "budget_2027_full_backup_v1",
          company: activeCompanyCode,
          created_at: nowIso,
          app: "Aplikasi Budget 2027 - " + getCompanyInfo().name,
          company: activeCompanyCode,
          summary: {
            submissions_count: (submissions || []).length,
            departemen_count: (settings.departemen || []).length,
            proyek_count: (settings.proyek || []).length,
            total_budget_2027: Math.round(totalBudget),
            price_audit_count: (globalPriceAudit || []).length,
            split_audit_count: (splitAudit || []).length,
            move_audit_count: (moveAudit || []).length,
            gl_sync_audit_count: (glSyncAudit || []).length,
            purchasing_audit_count: (purchasingAudit || []).length
          },
          data: {
            settings: settings,
            submissions: submissions,
            global_price_audit: globalPriceAudit,
            split_audit: splitAudit,
            move_audit: moveAudit,
            gl_sync_audit: glSyncAudit,
            purchasing_audit: purchasingAudit,
            akun_master: AKUN,
            gl_master: getResolvedGlPayload(),
            forecast_2027: getActiveForecast()
          }
        };

        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({
          ok: true,
          filename: "Backup_All_Data_Budget_2027_" + dateStr + ".json",
          backup: backupObj
        }));
      } catch (e) {
        res.writeHead(400, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: "Gagal membuat backup data: " + e.message }));
      }
    });
    return;
  }

  if (url === "/api/restore-all" && req.method === "POST") {
    let body = "";
    req.on("data", function (c) { body += c; });
    req.on("end", async function () {
      try {
        const payload = JSON.parse(body || "{}");

        const restoreMode = payload.mode === "merge" ? "merge" : "replace";
        const rawBackup = payload.backup;
        if (!rawBackup || typeof rawBackup !== "object") {
          res.writeHead(400, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ error: "Data backup JSON tidak ditemukan atau tidak valid." }));
          return;
        }

        // Backup lama (sebelum multicompany) tidak punya field company: seluruhnya milik GMI.
        const backupCompany = String(rawBackup.company || (rawBackup.data && rawBackup.data.company) || "GMI").trim().toUpperCase();
        if (backupCompany !== activeCompanyCode) {
          res.writeHead(400, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ error: "Backup ini milik company " + backupCompany + ", tidak bisa direstore ke company " + activeCompanyCode + "." }));
          return;
        }

        const dataNode = (rawBackup.data && typeof rawBackup.data === "object") ? rawBackup.data : rawBackup;
        const hasSubmissions = Array.isArray(dataNode.submissions);
        const hasSettings = dataNode.settings && typeof dataNode.settings === "object";

        if (!hasSubmissions && !hasSettings) {
          res.writeHead(400, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ error: "File JSON tidak memiliki struktur 'submissions' atau 'settings' yang valid." }));
          return;
        }

        // 1. Restore Settings bila ada
        if (hasSettings) {
          const sIn = dataNode.settings;
          if (restoreMode === "replace") {
            settings = Object.assign({}, settings, sIn);
          } else {
            if (Array.isArray(sIn.departemen)) {
              sIn.departemen.forEach(function (d) {
                if (d && !settings.departemen.includes(d)) settings.departemen.push(d);
              });
            }
            if (Array.isArray(sIn.proyek)) {
              sIn.proyek.forEach(function (p) {
                if (p && !settings.proyek.includes(p)) settings.proyek.push(p);
              });
            }
            if (sIn.dept_proyek_map && typeof sIn.dept_proyek_map === "object") {
              settings.dept_proyek_map = Object.assign({}, settings.dept_proyek_map, sIn.dept_proyek_map);
            }
            if (sIn.dept_akun_map && typeof sIn.dept_akun_map === "object") {
              settings.dept_akun_map = Object.assign({}, settings.dept_akun_map, sIn.dept_akun_map);
            }
            if (sIn.custom_gl_map && typeof sIn.custom_gl_map === "object") {
              settings.custom_gl_map = Object.assign({}, settings.custom_gl_map || {}, sIn.custom_gl_map);
            }
            if (sIn.forecast_site_map && typeof sIn.forecast_site_map === "object") {
              settings.forecast_site_map = Object.assign({}, settings.forecast_site_map || {}, normalizeForecastSiteMapObj(sIn.forecast_site_map));
            }
            if (sIn.compare_cogs_rp !== undefined) {
              settings.compare_cogs_rp = normalizeCompareCogsRp(sIn.compare_cogs_rp);
            }
            if (typeof sIn.compare_cogs_updated_at === "string") {
              settings.compare_cogs_updated_at = sIn.compare_cogs_updated_at;
            }
          }
          if (Array.isArray(settings.departemen)) DEPT_LIST = settings.departemen.slice();
          if (Array.isArray(settings.proyek)) PROYEK_LIST = settings.proyek.slice();
          ensureDeptAkunMap();
          await saveSettings();
        }

        // 2. Restore Submissions bila ada
        let restoredSubCount = 0;
        if (hasSubmissions) {
          const incomingSubs = dataNode.submissions.filter(function (s) {
            return s && typeof s === "object" && s.departemen && s.proyek && Array.isArray(s.items);
          });

          if (restoreMode === "replace") {
            submissions = incomingSubs.map(function (s) {
              if (!s.id) s.id = "sub_" + Date.now() + "_" + Math.random().toString(36).slice(2, 7);
              repairSubmissionPeralatanKerja(s);
              return s;
            });
            if (db.isRemote) {
              await db.deleteAllSubmissions();
              await db.upsertSubmissions(submissions, "id");
              dbCacheTimestamps.submissions = Date.now();
            } else {
              saveSubmissions();
            }
            restoredSubCount = submissions.length;
          } else {
            for (let i = 0; i < incomingSubs.length; i++) {
              const s = incomingSubs[i];
              if (!s.id) s.id = "sub_" + Date.now() + "_" + Math.random().toString(36).slice(2, 7);
              repairSubmissionPeralatanKerja(s);
              await updateSubmission(s);
              restoredSubCount++;
            }
          }
        }

        // 3. Restore Audit Logs pada mode replace bila tersedia
        if (restoreMode === "replace") {
          if (Array.isArray(dataNode.global_price_audit)) {
            globalPriceAudit = dataNode.global_price_audit;
            if (db.isRemote) await db.replaceAuditTable(AUDIT_TABLES.price, globalPriceAudit);
            else saveGlobalPriceAudit();
          }
          if (Array.isArray(dataNode.split_audit)) {
            splitAudit = dataNode.split_audit;
            if (db.isRemote) await db.replaceAuditTable(AUDIT_TABLES.split, splitAudit);
            else saveSplitAudit();
          }
          if (Array.isArray(dataNode.move_audit)) {
            moveAudit = dataNode.move_audit;
            if (db.isRemote) await db.replaceAuditTable(AUDIT_TABLES.move, moveAudit);
            else saveMoveAudit();
          }
          if (Array.isArray(dataNode.gl_sync_audit)) {
            glSyncAudit = dataNode.gl_sync_audit;
            if (db.isRemote) await db.replaceAuditTable(AUDIT_TABLES.gl_sync, glSyncAudit);
            else saveGlSyncAudit();
          }
          if (Array.isArray(dataNode.purchasing_audit)) {
            purchasingAudit = dataNode.purchasing_audit;
            if (db.isRemote) await db.replaceAuditTable(AUDIT_TABLES.purchasing, purchasingAudit);
            else savePurchasingAudit();
          }
          if (db.isRemote) dbCacheTimestamps.audits = Date.now();
          if (dataNode.forecast_2027 && typeof dataNode.forecast_2027 === "object" && !dataNode.forecast_2027.is_default_seed) {
            await saveForecastOverride(dataNode.forecast_2027);
          }
        }

        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({
          ok: true,
          mode: restoreMode,
          restored_submissions: restoredSubCount,
          total_submissions: submissions.length,
          departemen_count: DEPT_LIST.length,
          proyek_count: PROYEK_LIST.length
        }));
      } catch (e) {
        res.writeHead(400, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: "Gagal melakukan restore data: " + e.message }));
      }
    });
    return;
  }

  // --- API: Read-Only Katalog History & Lookup Harga (History 2027 -> GL 2026 -> Internet) untuk Menu Converter ---
  if (url === "/api/converter/history-catalog" && req.method === "GET") {
    const catalog = buildConverterReferenceCatalog();
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify({
      ok: true,
      items_2027: catalog.items2027,
      items_2026: catalog.items2026.slice(0, 600),
      market_ref: ID_MARKET_PRICE_REFERENCE
    }));
    return;
  }

  if (url === "/api/converter/lookup-prices" && req.method === "POST") {
    let body = "";
    req.on("data", function (c) { body += c; });
    req.on("end", async function () {
      try {
        const payload = JSON.parse(body || "{}");
        const queries = Array.isArray(payload.items) ? payload.items.slice(0, 200) : [];
        const allowInternet = payload.use_internet !== false;
        const allowLiveWeb = payload.use_live_web !== false && allowInternet;
        const catalog = buildConverterReferenceCatalog();
        const results = {};

        // Batasi pencarian web live paralel untuk item yang benar-benar belum ada di History
        let webFetchCount = 0;
        const MAX_LIVE_WEB_FETCH = 12;

        for (let i = 0; i < queries.length; i++) {
          const q = queries[i] || {};
          const key = String(q.key || i);
          const namaItem = String(q.nama_item || "").trim();
          const keterangan = String(q.keterangan || "").trim();
          const satuan = String(q.satuan || "").trim();
          const akun = String(q.akun || "").trim();

          if (!namaItem && !keterangan) continue;

          const histMatch = matchItemFromHistoryCatalog(namaItem, keterangan, satuan, akun, catalog);
          if (histMatch) {
            results[key] = histMatch;
            continue;
          }

          if (allowInternet) {
            const canFetchLive = allowLiveWeb && webFetchCount < MAX_LIVE_WEB_FETCH;
            if (canFetchLive) webFetchCount++;
            const webMatch = await lookupPriceFromInternetOrMarket(namaItem, keterangan, satuan, akun, canFetchLive);
            if (webMatch) {
              results[key] = webMatch;
            }
          }
        }

        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ ok: true, results: results }));
      } catch (e) {
        res.writeHead(400, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: "Gagal mencari referensi harga: " + e.message }));
      }
    });
    return;
  }

  // --- API: riwayat transaksi 2026, dibatasi akun yang ditentukan untuk departemen ---
  if (url === "/api/transactions-2026" && req.method === "GET") {
    const query = new URL(req.url, "http://localhost").searchParams;
    const departemen = String(query.get("departemen") || "").trim();
    const akun = String(query.get("akun") || "").trim();
    const search = String(query.get("q") || "").trim().toLocaleLowerCase("id-ID");
    const page = Math.max(1, parseInt(query.get("page") || "1", 10) || 1);
    const pageSize = Math.min(100, Math.max(1, parseInt(query.get("page_size") || "50", 10) || 50));
    if (!settings.departemen.includes(departemen)) {
      res.writeHead(400, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ error: "Departemen tidak terdaftar." }));
      return;
    }
    const allowedNames = new Set(settings.dept_akun_map[departemen] || []);
    if (akun && !allowedNames.has(akun)) {
      res.writeHead(400, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ error: "Nama akun tidak tersedia untuk departemen ini." }));
      return;
    }
    const records = TRANSACTIONS_2026.filter(function (transaction) {
      if (!allowedNames.has(transaction.akun) || (akun && transaction.akun !== akun)) return false;
      if (!search) return true;
      return [transaction.tanggal, transaction.sumber, transaction.no_sumber,
        transaction.keterangan, transaction.debit, transaction.kredit,
        transaction.saldo_rp, transaction.saldo, transaction.pihak,
        transaction.no_akun, transaction.akun, transaction.departemen,
        transaction.proyek, transaction.nilai_rekonsil]
        .join(" ").toLocaleLowerCase("id-ID").includes(search);
    });
    const start = (page - 1) * pageSize;
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ total: records.length, page: page, page_size: pageSize, transactions: records.slice(start, start + pageSize) }));
    return;
  }

  if (url === "/api/detail-items/global-price/history" && req.method === "GET") {
    const query = new URL(req.url, "http://localhost").searchParams;
    const auditId = String(query.get("id") || "").trim();
    if (auditId) {
      const entry = globalPriceAudit.find(function (e) { return e.id === auditId; });
      if (!entry) {
        res.writeHead(404, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: "Riwayat perubahan harga tidak ditemukan." }));
        return;
      }
      const matchList = Array.isArray(entry.matches) && entry.matches.length > 0 ? entry.matches : [entry.match || {}];
      const newPrice = toNum(entry.summary && entry.summary.new_price);
      const changes = [];
      (entry.before || []).forEach(function (beforeSub) {
        (beforeSub.items || []).forEach(function (budgetItem) {
          if (budgetItem.skipped || !Array.isArray(budgetItem.detail_items)) return;
          budgetItem.detail_items.forEach(function (detail) {
            const isTarget = matchList.some(function (m) {
              return budgetItem.akun === m.akun &&
                String(detail.nama || "").trim().toLocaleLowerCase("id-ID") === String(m.nama || "").trim().toLocaleLowerCase("id-ID") &&
                String(detail.keterangan || "").trim().toLocaleLowerCase("id-ID") === String(m.keterangan || "").trim().toLocaleLowerCase("id-ID") &&
                String(detail.satuan || "").trim().toLocaleLowerCase("id-ID") === String(m.satuan || "").trim().toLocaleLowerCase("id-ID");
            });
            if (!isTarget) return;
            const oldPrice = toNum(detail.harga);
            if (oldPrice === newPrice) return;
            const qty = toNum(detail.qty);
            const mult = detail.bulan === "setiap_bulan" ? 12 : 1;
            const oldTotal = (toNum(detail.total) || (qty * oldPrice)) * mult;
            const newTotal = qty * newPrice * mult;
            changes.push({
              departemen: beforeSub.departemen,
              proyek: beforeSub.proyek || "-",
              nama_pengisi: beforeSub.nama_pengisi || "-",
              akun: budgetItem.akun,
              nama: detail.nama || "",
              keterangan: detail.keterangan || "",
              bulan: detail.bulan || "-",
              qty: qty * mult,
              satuan: detail.satuan || "",
              old_price: oldPrice,
              new_price: newPrice,
              old_total: oldTotal,
              new_total: newTotal,
              diff_total: newTotal - oldTotal
            });
          });
        });
      });
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({
        id: entry.id,
        created_at: entry.created_at,
        applied_at: entry.applied_at,
        undone_at: entry.undone_at || null,
        match: entry.match || {},
        summary: entry.summary || {},
        changes: changes
      }));
      return;
    }

    const history = globalPriceAudit.map(function (entry) {
      return {
        id: entry.id,
        created_at: entry.created_at,
        applied_at: entry.applied_at,
        undone_at: entry.undone_at || null,
        match: entry.match || {},
        summary: entry.summary || {}
      };
    });
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ history: history }));
    return;
  }

  if (url === "/api/detail-items/global-price" && req.method === "POST") {
    let body = "";
    req.on("data", function (chunk) { body += chunk; });
    req.on("end", async function () {
      try {
        if (!req.user || req.user.role !== "admin") {
          res.writeHead(403, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ error: "Akses ditolak. Harga global hanya dapat diterapkan oleh role Admin." }));
          return;
        }
        const request = JSON.parse(body);
        if (request.mode === "undo") {
          const audit = globalPriceAudit.find(function (entry) { return entry.id === request.audit_id; });
          if (!audit || audit.undone_at) {
            res.writeHead(404, { "Content-Type": "application/json" });
            res.end(JSON.stringify({ error: "Perubahan harga tidak ditemukan atau sudah dibatalkan." }));
            return;
          }
          const conflicts = audit.after.filter(function (snapshot) {
            const current = submissions.find(function (record) { return record.id === snapshot.id; });
            return !current || current.updated_at !== audit.applied_at;
          });
          if (conflicts.length > 0 && !request.force) {
            res.writeHead(409, { "Content-Type": "application/json" });
            res.end(JSON.stringify({
              error: "Ada submission yang sudah berubah setelah perubahan harga ini. Tetap kembalikan harga item terkait ke harga semula?",
              can_force: true
            }));
            return;
          }
          const undoneAt = new Date().toISOString();
          let restored;
          if (conflicts.length === 0) {
            restored = audit.before.map(function (record) {
              const copy = JSON.parse(JSON.stringify(record));
              copy.updated_at = undoneAt;
              return copy;
            });
          } else {
            // Item-level restore: kembalikan harga detail_items yang sesuai dengan snapshot sebelum perubahan
            const matchList = Array.isArray(audit.matches) && audit.matches.length > 0 ? audit.matches : [audit.match];
            restored = [];
            audit.before.forEach(function (beforeRecord) {
              const current = submissions.find(function (record) { return record.id === beforeRecord.id; });
              if (!current) return;
              const copy = JSON.parse(JSON.stringify(current));
              let changed = false;
              (copy.items || []).forEach(function (budgetItem) {
                if (budgetItem.skipped || !Array.isArray(budgetItem.detail_items)) return;
                const beforeBudgetItem = (beforeRecord.items || []).find(function (bi) { return bi.akun === budgetItem.akun && !bi.skipped; });
                if (!beforeBudgetItem || !Array.isArray(beforeBudgetItem.detail_items)) return;
                budgetItem.detail_items.forEach(function (detail, dIdx) {
                  const isTarget = matchList.some(function (m) {
                    return budgetItem.akun === m.akun &&
                      String(detail.nama || "").trim().toLocaleLowerCase("id-ID") === String(m.nama || "").trim().toLocaleLowerCase("id-ID") &&
                      String(detail.keterangan || "").trim().toLocaleLowerCase("id-ID") === String(m.keterangan || "").trim().toLocaleLowerCase("id-ID") &&
                      String(detail.satuan || "").trim().toLocaleLowerCase("id-ID") === String(m.satuan || "").trim().toLocaleLowerCase("id-ID");
                  });
                  if (!isTarget) return;
                  const oldDetail = beforeBudgetItem.detail_items[dIdx] || beforeBudgetItem.detail_items.find(function (od) {
                    return String(od.nama || "").trim().toLocaleLowerCase("id-ID") === String(detail.nama || "").trim().toLocaleLowerCase("id-ID") &&
                      String(od.keterangan || "").trim().toLocaleLowerCase("id-ID") === String(detail.keterangan || "").trim().toLocaleLowerCase("id-ID") &&
                      String(od.satuan || "").trim().toLocaleLowerCase("id-ID") === String(detail.satuan || "").trim().toLocaleLowerCase("id-ID") &&
                      od.bulan === detail.bulan;
                  });
                  if (!oldDetail) return;
                  const oldPrice = toNum(oldDetail.harga);
                  const qty = toNum(detail.qty);
                  const prevLineTotal = toNum(detail.total) || (qty * toNum(detail.harga));
                  const restoredLineTotal = qty * oldPrice;
                  if (toNum(detail.harga) !== oldPrice) {
                    const month = detail.bulan;
                    if (MONTH_KEYS.includes(month)) {
                      budgetItem[month] = Math.max(0, toNum(budgetItem[month]) + restoredLineTotal - prevLineTotal);
                    }
                    detail.harga = oldPrice;
                    detail.total = restoredLineTotal;
                    changed = true;
                  }
                });
                budgetItem.total = MONTH_KEYS.reduce(function (sum, month) { return sum + toNum(budgetItem[month]); }, 0);
              });
              if (changed) {
                copy.total_tahunan = (copy.items || []).reduce(function (sum, item) { return sum + (item.skipped ? 0 : toNum(item.total)); }, 0);
                copy.updated_at = undoneAt;
                restored.push(copy);
              }
            });
          }
          if (db.isRemote) {
            await db.upsertSubmissions(restored, "id");
            await db.markAuditUndone(AUDIT_TABLES.price, audit.id, undoneAt);
            dbCacheTimestamps.submissions = Date.now();
            dbCacheTimestamps.audits = Date.now();
          } else {
            restored.forEach(function (record) {
              const index = submissions.findIndex(function (current) { return current.id === record.id; });
              if (index >= 0) submissions[index] = record;
            });
            saveSubmissions();
            audit.undone_at = undoneAt;
            saveGlobalPriceAudit();
          }
          restored.forEach(function (record) {
            const index = submissions.findIndex(function (current) { return current.id === record.id; });
            if (index >= 0) submissions[index] = record;
          });
          audit.undone_at = undoneAt;
          res.writeHead(200, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: true, restored_submissions: restored.length }));
          return;
        }

        if (request.mode === "preview_batch" || request.mode === "apply_batch") {
          const newPrice = Number(request.harga);
          const rawTargets = Array.isArray(request.targets) ? request.targets : [];
          const targetMap = new Map();
          rawTargets.forEach(function (t) {
            const c = {
              akun: String(t.akun || "").trim(),
              nama: String(t.nama || "").trim().toLocaleLowerCase("id-ID"),
              keterangan: String(t.keterangan || "").trim().toLocaleLowerCase("id-ID"),
              satuan: String(t.satuan || "").trim().toLocaleLowerCase("id-ID")
            };
            if (c.akun && c.nama && c.satuan) {
              targetMap.set([c.akun, c.nama, c.keterangan, c.satuan].join("||"), c);
            }
          });
          const targets = Array.from(targetMap.values());
          if (targets.length === 0 || !Number.isFinite(newPrice) || newPrice < 0) {
            res.writeHead(400, { "Content-Type": "application/json" });
            res.end(JSON.stringify({ error: "Pilih minimal satu item dan masukkan harga baru yang valid." }));
            return;
          }
          const uniqueUnits = Array.from(new Set(targets.map(function (t) { return t.satuan; })));
          if (uniqueUnits.length > 1) {
            res.writeHead(400, { "Content-Type": "application/json" });
            res.end(JSON.stringify({ error: "Item terpilih memiliki satuan berbeda (" + uniqueUnits.join(", ") + "). Filter satu satuan yang sama terlebih dahulu." }));
            return;
          }
          const appliedAt = new Date().toISOString();
          const updates = [];
          let matchedItems = 0;
          let changedItems = 0;
          let beforeTotal = 0;
          let afterTotal = 0;
          submissions.forEach(function (submission) {
            let currentSub = submission;
            let subChanged = false;
            targets.forEach(function (c) {
              const result = updateGlobalPriceInSubmission(currentSub, c, newPrice, appliedAt);
              matchedItems += result.matched_items;
              changedItems += result.changed_items;
              beforeTotal += result.before_total;
              afterTotal += result.after_total;
              if (result.changed_items > 0) {
                currentSub = result.updated;
                subChanged = true;
              }
            });
            if (subChanged) updates.push(currentSub);
          });
          const preview = {
            matched_items: matchedItems,
            affected_submissions: updates.length,
            before_total: beforeTotal,
            after_total: afterTotal,
            difference: afterTotal - beforeTotal,
            new_price: newPrice
          };
          if (request.mode === "preview_batch") {
            res.writeHead(200, { "Content-Type": "application/json" });
            res.end(JSON.stringify(preview));
            return;
          }
          if (updates.length === 0) {
            res.writeHead(200, { "Content-Type": "application/json" });
            res.end(JSON.stringify(Object.assign({ ok: true, unchanged: true }, preview)));
            return;
          }
          const uniqueAkuns = Array.from(new Set(targets.map(function (t) { return t.akun; })));
          const audit = {
            id: Date.now().toString(36) + Math.random().toString(36).slice(2, 8),
            created_at: appliedAt,
            applied_at: appliedAt,
            undone_at: null,
            match: {
              akun: uniqueAkuns.length === 1 ? uniqueAkuns[0] : uniqueAkuns.length + " Akun",
              nama: String(request.label_nama || (targets.length + " item mirip")).trim(),
              keterangan: String(request.label_keterangan || "Penyeragaman massal").trim(),
              satuan: uniqueUnits[0] || (targets.length + " variasi")
            },
            matches: targets,
            before: updates.map(function (record) {
              return submissions.find(function (original) { return original.id === record.id; });
            }),
            after: updates,
            summary: preview
          };
          if (db.isRemote) {
            await db.upsertSubmissions(updates, "id");
            await db.insertAudit(AUDIT_TABLES.price, audit);
            dbCacheTimestamps.submissions = Date.now();
            dbCacheTimestamps.audits = Date.now();
          } else {
            updates.forEach(function (record) {
              const index = submissions.findIndex(function (current) { return current.id === record.id; });
              if (index >= 0) submissions[index] = record;
            });
            saveSubmissions();
          }
          updates.forEach(function (record) {
            const index = submissions.findIndex(function (current) { return current.id === record.id; });
            if (index >= 0) submissions[index] = record;
          });
          globalPriceAudit.unshift(audit);
          if (!db.isRemote) saveGlobalPriceAudit();
          res.writeHead(200, { "Content-Type": "application/json" });
          res.end(JSON.stringify(Object.assign({ ok: true, audit_id: audit.id, changed_items: changedItems }, preview)));
          return;
        }

        const criteria = {
          akun: String(request.akun || "").trim(),
          nama: String(request.nama || "").trim().toLocaleLowerCase("id-ID"),
          keterangan: String(request.keterangan || "").trim().toLocaleLowerCase("id-ID"),
          satuan: String(request.satuan || "").trim().toLocaleLowerCase("id-ID"),
          harga: Number(request.harga)
        };
        if (!criteria.akun || !criteria.nama || !criteria.satuan || !Number.isFinite(criteria.harga) || criteria.harga < 0) {
          res.writeHead(400, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ error: "Nama akun, nama item, satuan, dan harga baru wajib valid." }));
          return;
        }
        if (request.mode !== "preview" && request.mode !== "apply") {
          res.writeHead(400, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ error: "Mode harus preview, apply, atau undo." }));
          return;
        }

        const appliedAt = new Date().toISOString();
        const updates = [];
        let matchedItems = 0;
        let changedItems = 0;
        let beforeTotal = 0;
        let afterTotal = 0;
        submissions.forEach(function (submission) {
          const result = updateGlobalPriceInSubmission(submission, criteria, criteria.harga, appliedAt);
          matchedItems += result.matched_items;
          changedItems += result.changed_items;
          beforeTotal += result.before_total;
          afterTotal += result.after_total;
          if (result.changed_items > 0) updates.push(result.updated);
        });
        const preview = {
          matched_items: matchedItems,
          affected_submissions: updates.length,
          before_total: beforeTotal,
          after_total: afterTotal,
          difference: afterTotal - beforeTotal,
          new_price: criteria.harga
        };
        if (request.mode === "preview") {
          res.writeHead(200, { "Content-Type": "application/json" });
          res.end(JSON.stringify(preview));
          return;
        }
        if (updates.length === 0) {
          res.writeHead(200, { "Content-Type": "application/json" });
          res.end(JSON.stringify(Object.assign({ ok: true, unchanged: true }, preview)));
          return;
        }

        const audit = {
          id: Date.now().toString(36) + Math.random().toString(36).slice(2, 8),
          created_at: appliedAt,
          applied_at: appliedAt,
          undone_at: null,
          match: { akun: criteria.akun, nama: criteria.nama, keterangan: criteria.keterangan, satuan: criteria.satuan },
          before: updates.map(function (record) {
            return submissions.find(function (original) { return original.id === record.id; });
          }),
          after: updates,
          summary: preview
        };
        if (db.isRemote) {
          await db.upsertSubmissions(updates, "id");
          await db.insertAudit(AUDIT_TABLES.price, audit);
          dbCacheTimestamps.submissions = Date.now();
          dbCacheTimestamps.audits = Date.now();
        } else {
          updates.forEach(function (record) {
            const index = submissions.findIndex(function (current) { return current.id === record.id; });
            if (index >= 0) submissions[index] = record;
          });
          saveSubmissions();
        }
        updates.forEach(function (record) {
          const index = submissions.findIndex(function (current) { return current.id === record.id; });
          if (index >= 0) submissions[index] = record;
        });
        globalPriceAudit.unshift(audit);
        if (!db.isRemote) saveGlobalPriceAudit();
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify(Object.assign({ ok: true, audit_id: audit.id, changed_items: changedItems }, preview)));
      } catch (e) {
        res.writeHead(500, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: e.message }));
      }
    });
    return;
  }

  function sanitizeSubmissionForClient(sub) {
    if (!sub) return null;
    const copy = JSON.parse(JSON.stringify(sub));
    delete copy.draft_token;
    (copy.items || []).forEach(function (it) {
      if (isAssetTrackedAccount(it.akun) && Array.isArray(it.detail_items)) {
        it.detail_items.forEach(function (di) {
          di.asset_type = getAssetIdentity(it.akun, di.harga);
        });
      }
    });
    return copy;
  }

  // --- API: submit kuesioner ---
  if (url === "/api/submission" && req.method === "GET") {
    const query = new URL(req.url, "http://localhost").searchParams;
    const departemen = String(query.get("departemen") || "").trim();
    const proyek = String(query.get("proyek") || "").trim();
    const submission = submissions.find(function (record) {
      return record.departemen === departemen && record.proyek === proyek;
    });
    // Akses sudah dijaga login SSO (API Guard); semua role boleh membaca.
    const safeSubmission = sanitizeSubmissionForClient(submission);
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ found: !!submission, submission: safeSubmission }));
    return;
  }

  // --- API: submit batch multi-proyek dalam 1 departemen (dari import Excel Multi-Proyek) ---
  if (url === "/api/submit-multi-proyek" && req.method === "POST") {
    let body = "";
    req.on("data", function (c) { body += c; });
    req.on("end", async function () {
      try {
        const d = JSON.parse(body || "{}");
        if (denyIfKuesionerClosed(req, res)) return;
        const departemen = String(d.departemen || "").trim();
        const namaPengisi = String(d.nama_pengisi || "").trim();
        const email = String(d.email || "").trim();
        const catatan = String(d.catatan || "").trim();
        const mode = (d.mode === "upsert" || d.mode === "merge")
          ? "upsert"
          : (d.mode === "skip_existing" ? "skip_existing" : "replace");
        const draftTokens = d.draft_tokens && typeof d.draft_tokens === "object" ? d.draft_tokens : {};
        const rawProjects = Array.isArray(d.projects) ? d.projects : [];

        if (!departemen || !namaPengisi) {
          res.writeHead(400, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ error: "Departemen dan nama pengisi wajib diisi untuk menyimpan batch multi-proyek." }));
          return;
        }
        if (!settings.departemen.includes(departemen)) {
          res.writeHead(400, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ error: "Departemen tidak terdaftar." }));
          return;
        }
        if (rawProjects.length === 0) {
          res.writeHead(400, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ error: "Minimal 1 proyek beserta itemnya wajib dikirim." }));
          return;
        }

        // Pre-cek autentikasi admin / draft_token untuk proyek yg sudah tersimpan sebelum mengubah data/setting
        const unauthorizedProyeks = [];
        const adminAuthed = isAdminAuthorized(req);
        rawProjects.forEach(function (rp) {
          const pName = String(rp && rp.proyek || "").trim();
          if (!pName) return;
          const existing = submissions.find(function (s) {
            return s.departemen === departemen && String(s.proyek || "").trim().toLocaleLowerCase("id-ID") === pName.toLocaleLowerCase("id-ID");
          });
          if (existing && mode !== "skip_existing") {
            const providedToken = String(draftTokens[existing.proyek] || draftTokens[pName] || "");
            const existingToken = String(existing.draft_token || "");
            const hasToken = !!(existingToken && providedToken &&
              existingToken.length === providedToken.length &&
              crypto.timingSafeEqual(Buffer.from(existingToken), Buffer.from(providedToken)));
            if (!adminAuthed && !hasToken) {
              unauthorizedProyeks.push(existing.proyek);
            }
          }
        });

        if (unauthorizedProyeks.length > 0) {
          res.writeHead(401, {
            "Content-Type": "application/json",
            "WWW-Authenticate": 'Basic realm="Budget 2027 Admin", charset="UTF-8"'
          });
          res.end(JSON.stringify({
            error: "Autentikasi admin diperlukan untuk memperbarui proyek yang sudah tersimpan: " + unauthorizedProyeks.join(", "),
            existing_projects: unauthorizedProyeks
          }));
          return;
        }

        let settingsModified = false;
        const autoAddedProyeks = [];
        const autoAddedAccounts = [];
        const akunCategoryMap = {};
        AKUN.forEach(function (a) { akunCategoryMap[a.nama] = a.kategori || "Lainnya"; });

        const pendingSaves = [];
        const savedProjectsSummary = [];
        const skippedExistingProjects = [];
        const nowIso = new Date().toISOString();

        rawProjects.forEach(function (rp) {
          const pRaw = String(rp && rp.proyek || "").trim();
          if (!pRaw) return;
          const pReg = registerOrEnableProject(pRaw, departemen);
          if (!pReg) return;
          if (pReg.changed) settingsModified = true;
          if (pReg.is_new && !autoAddedProyeks.includes(pReg.canonical)) {
            autoAddedProyeks.push(pReg.canonical);
          }
          const canonicalProyek = pReg.canonical;
          const existing = submissions.find(function (s) {
            return s.departemen === departemen && s.proyek === canonicalProyek;
          });

          if (existing && mode === "skip_existing") {
            skippedExistingProjects.push(canonicalProyek);
            return;
          }

          const inAkunItems = rp && rp.akun_items && typeof rp.akun_items === "object" ? rp.akun_items : {};
          const inSkipped = Array.isArray(rp && rp.skipped_accounts) ? rp.skipped_accounts : [];

          // Daftarkan otomatis jika ada nama akun baru
          const canonicalAkunMap = new Map();
          Object.keys(inAkunItems).forEach(function (akKey) {
            const first = Array.isArray(inAkunItems[akKey]) && inAkunItems[akKey][0] ? inAkunItems[akKey][0] : {};
            const reg = registerOrEnableAccount(akKey, {
              no_akun: first.no_akun,
              tipe_akun: first.tipe_akun,
              departemen: departemen,
              enable_all_depts: true
            });
            if (reg && reg.canonical) {
              canonicalAkunMap.set(akKey, reg.canonical);
              akunCategoryMap[reg.canonical] = reg.account && reg.account.kategori || "Beban Operasional";
              if (reg.changed) settingsModified = true;
              if (reg.is_new && !autoAddedAccounts.includes(reg.canonical)) autoAddedAccounts.push(reg.canonical);
            }
          });
          const canonicalSkippedSet = new Set();
          inSkipped.forEach(function (skName) {
            const reg = registerOrEnableAccount(skName, { departemen: departemen, enable_all_depts: true });
            if (reg && reg.canonical) {
              canonicalSkippedSet.add(reg.canonical);
              akunCategoryMap[reg.canonical] = reg.account && reg.account.kategori || "Beban Operasional";
              if (reg.changed) settingsModified = true;
              if (reg.is_new && !autoAddedAccounts.includes(reg.canonical)) autoAddedAccounts.push(reg.canonical);
            }
          });

          const allowedAccountNames = (settings.dept_akun_map[departemen] || AKUN.map(function (a) { return a.nama; })).slice();
          const draftToken = existing ? (existing.draft_token || crypto.randomBytes(16).toString("hex")) : crypto.randomBytes(16).toString("hex");
          const rec = existing ? JSON.parse(JSON.stringify(existing)) : {
            id: Date.now().toString(36) + Math.random().toString(36).slice(2, 7),
            timestamp: nowIso,
            draft_token: draftToken,
            departemen: departemen,
            proyek: canonicalProyek,
            nama_pengisi: namaPengisi,
            email: email,
            catatan: catatan,
            items: [],
            total_tahunan: 0
          };
          rec.draft_token = draftToken;
          rec.nama_pengisi = namaPengisi;
          if (email) rec.email = email;
          if (catatan) rec.catatan = catatan;
          if (existing) rec.updated_at = nowIso;

          const itemByAkun = new Map();
          (rec.items || []).forEach(function (it) {
            if (it && it.akun) itemByAkun.set(it.akun, it);
          });

          // Gabungkan item masuk berdasarkan canonical akun
          const normalizedIncomingByAkun = new Map();
          Object.keys(inAkunItems).forEach(function (origKey) {
            const canAkun = canonicalAkunMap.get(origKey) || origKey;
            const list = Array.isArray(inAkunItems[origKey]) ? inAkunItems[origKey] : [];
            if (!normalizedIncomingByAkun.has(canAkun)) normalizedIncomingByAkun.set(canAkun, []);
            list.forEach(function (di) { normalizedIncomingByAkun.get(canAkun).push(di); });
          });

          canonicalSkippedSet.forEach(function (skAkun) {
            if (mode !== "replace") return;
            if (normalizedIncomingByAkun.has(skAkun) && normalizedIncomingByAkun.get(skAkun).length > 0) return;
            const gl = resolveAccountGl(skAkun, departemen);
            itemByAkun.set(skAkun, {
              akun: skAkun,
              kategori: akunCategoryMap[skAkun] || "Lainnya",
              no_akun: gl.no_akun || "",
              tipe_akun: gl.tipe_akun || "",
              skipped: true,
              detail_items: [],
              jan: 0, feb: 0, mar: 0, apr: 0, mei: 0, jun: 0,
              jul: 0, ags: 0, sep: 0, okt: 0, nov: 0, des: 0,
              total: 0
            });
          });

          let projUpdatedItemsCount = 0;
          let projAddedItemsCount = 0;
          normalizedIncomingByAkun.forEach(function (rawDetails, akName) {
            const expanded = expandDetailItemsServer(rawDetails, akName, departemen);
            if (expanded.length === 0) return;
            const gl = resolveAccountGl(akName, departemen);
            const prevItem = itemByAkun.get(akName);
            let combinedDetails = expanded;
            if (mode === "upsert" && prevItem && !prevItem.skipped && Array.isArray(prevItem.detail_items) && prevItem.detail_items.length > 0) {
              const upRes = upsertDetailItemsServer(prevItem.detail_items, expanded, akName, departemen);
              combinedDetails = upRes.items;
              projUpdatedItemsCount += upRes.updated_count;
              projAddedItemsCount += upRes.added_count;
            } else {
              projAddedItemsCount += expanded.length;
            }
            const nextItem = {
              akun: akName,
              kategori: akunCategoryMap[akName] || (prevItem && prevItem.kategori) || "Beban Operasional",
              no_akun: gl.no_akun || (prevItem && prevItem.no_akun) || "",
              tipe_akun: isBiayaPeralatanKerjaAccount(akName)
                ? getDeptSpecificTipeAkun(akName, departemen, gl.tipe_akun)
                : (gl.tipe_akun || (prevItem && prevItem.tipe_akun) || "Beban"),
              skipped: false,
              detail_items: combinedDetails,
              jan: 0, feb: 0, mar: 0, apr: 0, mei: 0, jun: 0,
              jul: 0, ags: 0, sep: 0, okt: 0, nov: 0, des: 0,
              total: 0
            };
            combinedDetails.forEach(function (di) {
              if (MONTH_KEYS.includes(di.bulan)) {
                nextItem[di.bulan] = (nextItem[di.bulan] || 0) + toNum(di.total);
              }
            });
            nextItem.total = MONTH_KEYS.reduce(function (s, mk) { return s + toNum(nextItem[mk]); }, 0);
            itemByAkun.set(akName, nextItem);
          });

          // Lengkapi akun departemen yang belum terisi agar struktur konsisten dengan /api/submit
          allowedAccountNames.forEach(function (akName) {
            if (!itemByAkun.has(akName)) {
              const gl = resolveAccountGl(akName, departemen);
              itemByAkun.set(akName, {
                akun: akName,
                kategori: akunCategoryMap[akName] || "Lainnya",
                no_akun: gl.no_akun || "",
                tipe_akun: gl.tipe_akun || "",
                skipped: true,
                detail_items: [],
                jan: 0, feb: 0, mar: 0, apr: 0, mei: 0, jun: 0,
                jul: 0, ags: 0, sep: 0, okt: 0, nov: 0, des: 0,
                total: 0
              });
            }
          });

          rec.items = Array.from(itemByAkun.values());
          rec.total_tahunan = rec.items.reduce(function (s, it) { return s + (it.skipped ? 0 : toNum(it.total)); }, 0);
          const idRes = ensureBudgetIdsOnSubmission(rec);
          if (idRes.settingsChanged) settingsModified = true;

          const filledAccounts = rec.items.filter(function (it) { return !it.skipped && (toNum(it.total) > 0 || (it.detail_items && it.detail_items.length > 0)); }).length;
          const detailRowCount = rec.items.reduce(function (s, it) { return s + (it.skipped || !Array.isArray(it.detail_items) ? 0 : it.detail_items.length); }, 0);

          pendingSaves.push({ rec: rec, isUpdate: !!existing });
          savedProjectsSummary.push({
            proyek: canonicalProyek,
            id: rec.id,
            updated: !!existing,
            updated_items_count: projUpdatedItemsCount,
            added_items_count: projAddedItemsCount,
            total: rec.total_tahunan,
            filled_accounts: filledAccounts,
            detail_rows: detailRowCount,
            draft_token: rec.draft_token
          });
        });

        if (settingsModified) {
          await saveSettings();
        }

        if (pendingSaves.length > 0) {
          if (db.isRemote) {
            await db.upsertSubmissions(pendingSaves.map(function (entry) { return entry.rec; }), "departemen,proyek");
            dbCacheTimestamps.submissions = Date.now();
          }
          pendingSaves.forEach(function (entry) {
            const idx = submissions.findIndex(function (s) {
              return s.departemen === entry.rec.departemen && s.proyek === entry.rec.proyek;
            });
            if (idx >= 0) submissions[idx] = entry.rec;
            else submissions.push(entry.rec);
          });
          if (!db.isRemote) saveSubmissions();
        }

        const updatedEnrichedAkun = AKUN.map(function (a) {
          const gl = resolveAccountGl(a.nama, departemen);
          return Object.assign({}, a, {
            no_akun: gl.no_akun || a.no_akun || "",
            tipe_akun: gl.tipe_akun || a.tipe_akun || "",
            has_gl_binding: !!gl.no_akun
          });
        });
        const publicSettings = Object.assign({}, settings, {
          asset_threshold: getAssetThreshold(),
          depreciation_years: getDepreciationYears()
        });
        delete publicSettings.admin_password_hash;
        delete publicSettings.admin_password_enabled;

        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({
          ok: true,
          departemen: departemen,
          saved_count: savedProjectsSummary.length,
          skipped_existing_count: skippedExistingProjects.length,
          saved_projects: savedProjectsSummary,
          skipped_existing_projects: skippedExistingProjects,
          auto_added_proyeks: autoAddedProyeks,
          auto_added_accounts: autoAddedAccounts,
          updated_akun_list: updatedEnrichedAkun,
          settings: publicSettings
        }));
      } catch (e) {
        res.writeHead(500, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: e.message }));
      }
    });
    return;
  }

  if (url === "/api/submit" && req.method === "POST") {
    let body = "";
    req.on("data", function (c) { body += c; });
    req.on("end", async function () {
      try {
        const d = JSON.parse(body);
        if (denyIfKuesionerClosed(req, res)) return;
        if (!d.departemen || !d.nama_pengisi) {
          res.writeHead(400, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ error: "Departemen dan nama pengisi wajib diisi" }));
          return;
        }
        const departemen = String(d.departemen || "").trim();
        const proyek = String(d.proyek || "").trim();
        if (!settings.departemen.includes(departemen)) {
          res.writeHead(400, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ error: "Departemen tidak terdaftar." }));
          return;
        }
        if (!(settings.dept_proyek_map[departemen] || []).includes(proyek)) {
          res.writeHead(400, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ error: "Proyek tidak tersedia untuk departemen ini." }));
          return;
        }
        const submittedItems = Array.isArray(d.items) ? d.items : [];
        // Daftarkan otomatis apabila ada nama akun baru pada saat submit kuesioner
        let autoRegisteredOnSubmit = false;
        submittedItems.forEach(function (it) {
          const akName = String(it && it.akun || "").trim();
          if (!akName) return;
          const existsInDept = (settings.dept_akun_map[departemen] || []).includes(akName);
          const existsInMaster = AKUN.some(function (a) { return a.nama === akName; });
          if (!existsInMaster || !existsInDept) {
            const reg = registerOrEnableAccount(akName, {
              no_akun: it.no_akun,
              tipe_akun: it.tipe_akun,
              kategori: it.kategori,
              departemen: departemen,
              enable_all_depts: true
            });
            if (reg) {
              it.akun = reg.canonical;
              if (reg.changed) autoRegisteredOnSubmit = true;
            }
          }
        });
        if (autoRegisteredOnSubmit) {
          await saveSettings();
        }
        const allowedAccountNames = settings.dept_akun_map[departemen] || AKUN.map(function(a){ return a.nama; });
        const akunCategoryMap = {};
        AKUN.forEach(function (a) { akunCategoryMap[a.nama] = a.kategori || "Lainnya"; });
        const submittedAccountNames = submittedItems.map(function(it){ return String(it.akun || ""); });
        const submittedAccountSet = new Set(submittedAccountNames);
        if (allowedAccountNames.length === 0 || submittedAccountNames.length !== submittedAccountSet.size ||
            submittedAccountNames.some(function(name){ return !allowedAccountNames.includes(name) && !Object.prototype.hasOwnProperty.call(akunCategoryMap, name); })) {
          res.writeHead(400, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ error: "Daftar nama akun yang dikirim tidak valid atau terdapat duplikasi." }));
          return;
        }
        const missingAllowedAccounts = allowedAccountNames.filter(function(name){ return !submittedAccountSet.has(name); });

        const existing = submissions.find(function(s) {
          return s.departemen === departemen && s.proyek === proyek;
        });
        const providedToken = String(d.draft_token || "");
        const existingToken = existing ? String(existing.draft_token || "") : "";
        const hasValidDraftToken = !!(existingToken && providedToken &&
          existingToken.length === providedToken.length &&
          crypto.timingSafeEqual(Buffer.from(existingToken), Buffer.from(providedToken)));

        if (existing && d.edit_existing && !isAdminAuthorized(req) && !hasValidDraftToken) {
          res.writeHead(401, {
            "Content-Type": "application/json",
            "WWW-Authenticate": 'Basic realm="Budget 2027 Admin", charset="UTF-8"'
          });
          res.end(JSON.stringify({ error: "Autentikasi admin diperlukan untuk mengedit pengisian." }));
          return;
        }
        if (existing && !d.edit_existing && !hasValidDraftToken) {
          res.writeHead(400, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ error: "Pengisian untuk kombinasi ini sudah ada. Muat isian lama untuk mengeditnya." }));
          return;
        }
        if (!existing && d.edit_existing) {
          res.writeHead(404, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ error: "Pengisian yang akan diedit tidak ditemukan. Muat ulang pilihan departemen dan proyek." }));
          return;
        }

        const nowIso = new Date().toISOString();
        const draftToken = existing ? (existing.draft_token || crypto.randomBytes(16).toString("hex")) : crypto.randomBytes(16).toString("hex");
        const rec = {
          id: existing ? existing.id : Date.now().toString(36) + Math.random().toString(36).slice(2, 7),
          timestamp: existing ? existing.timestamp : nowIso,
          updated_at: nowIso,
          draft_token: draftToken,
          departemen: departemen,
          proyek: proyek,
          nama_pengisi: String(d.nama_pengisi || "").trim(),
          email: String(d.email || "").trim(),
          catatan: String(d.catatan || "").trim(),
          items: [],
          total_tahunan: 0
        };
        submittedItems.forEach(function (it) {
          const akunName = String(it.akun || "");
          const gl = resolveAccountGl(akunName, departemen);
          const rawItemTipe = String(it.tipe_akun || "").trim();
          const finalItemTipe = isBiayaPeralatanKerjaAccount(akunName)
            ? getDeptSpecificTipeAkun(akunName, departemen, gl.tipe_akun)
            : (rawItemTipe || String(gl.tipe_akun || "").trim());
          const itemCompareLini = normalizeCompareLiniTagServer(it.compare_lini);
          const m = {
            akun: akunName,
            kategori: String(it.kategori || ""),
            no_akun: String(it.no_akun || gl.no_akun || "").trim(),
            tipe_akun: finalItemTipe,
            compare_lini: itemCompareLini || undefined,
            skipped: !!it.skipped,
            detail_items: Array.isArray(it.detail_items) ? it.detail_items.map(function (di) {
              const normalizedDi = enrichDetailItemGl(Object.assign({}, di), akunName, { departemen: departemen, forceDeptRule: true });
              if (!normalizedDi.compare_lini && itemCompareLini) {
                normalizedDi.compare_lini = itemCompareLini;
              }
              const normBulan = getMonthKeyFromAny(normalizedDi.bulan);
              if (normBulan && normBulan !== "setiap_bulan") normalizedDi.bulan = normBulan;
              normalizedDi.qty = toNum(normalizedDi.qty);
              normalizedDi.harga = toNum(normalizedDi.harga);
              normalizedDi.total = computeDetailLineTotalServer(normalizedDi);
              return normalizedDi;
            }) : [],
            jan: 0, feb: 0, mar: 0, apr: 0, mei: 0, jun: 0,
            jul: 0, ags: 0, sep: 0, okt: 0, nov: 0, des: 0
          };
          if (!m.skipped && m.detail_items.length > 0) {
            // Recompute monthly & annual totals authoritatively from detail_items agar selalu sinkron dengan Admin
            m.detail_items.forEach(function (di) {
              const t = computeDetailLineTotalServer(di);
              di.total = t;
              if (di.bulan === "setiap_bulan") {
                MONTH_KEYS.forEach(function (k) { m[k] += t; });
              } else {
                const mk = MONTH_KEYS.includes(di.bulan) ? di.bulan : (getMonthKeyFromAny(di.bulan) || "jan");
                di.bulan = mk;
                m[mk] += t;
              }
            });
          } else {
            MONTH_KEYS.forEach(function (k) {
              const v = toNum(it[k]);
              m[k] = v;
            });
          }
          // Total = jumlah semua bulan
          let total = 0;
          MONTH_KEYS.forEach(function (k) { total += m[k]; });
          m.total = total;
          // Hanya simpan jika tidak skipped, atau memiliki detail items / nilai
          if (!m.skipped && (total > 0 || m.detail_items.length > 0)) rec.items.push(m);
          if (m.skipped && allowedAccountNames.includes(m.akun)) rec.items.push(m); // Simpan juga skipped untuk rekap
        });
        missingAllowedAccounts.forEach(function (akunName) {
          rec.items.push({
            akun: akunName,
            kategori: akunCategoryMap[akunName] || "Lainnya",
            skipped: true,
            detail_items: [],
            jan: 0, feb: 0, mar: 0, apr: 0, mei: 0, jun: 0,
            jul: 0, ags: 0, sep: 0, okt: 0, nov: 0, des: 0,
            total: 0
          });
        });
        rec.total_tahunan = rec.items.reduce(function (s, it) { return s + (it.skipped ? 0 : it.total); }, 0);
        const submitIdRes = ensureBudgetIdsOnSubmission(rec);
        if (submitIdRes.settingsChanged) {
          await saveSettings();
        }
        if (existing) {
          await updateSubmission(rec);
          const index = submissions.findIndex(function (s) { return s.id === existing.id; });
          if (index >= 0) submissions[index] = rec;
        } else {
          await saveSubmission(rec);
          if (db.isRemote) submissions.push(rec);
        }
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({
          ok: true,
          id: rec.id,
          total: rec.total_tahunan,
          updated: !!existing,
          draft_token: rec.draft_token,
          added_missing_accounts: missingAllowedAccounts,
          submission: sanitizeSubmissionForClient(rec)
        }));
      } catch (e) {
        if (e.code === "23505") {
          res.writeHead(400, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ error: "Kombinasi departemen dan proyek ini sudah mengisi kuesioner." }));
          return;
        }
        res.writeHead(500, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: e.message }));
      }
    });
    return;
  }

  // --- API: semua pengisian ---
  if (url === "/api/submissions" && req.method === "GET") {
    const safeSubmissions = submissions.map(function (s) {
      return sanitizeSubmissionForClient(s);
    });
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify(safeSubmissions));
    return;
  }

  // --- API: Hapus satu pengisian kuesioner (Admin Role) ---
  if (url === "/api/submissions/delete" && req.method === "POST") {
    let body = "";
    req.on("data", function (c) { body += c; });
    req.on("end", async function () {
      try {
        const payload = JSON.parse(body || "{}");
        const subId = String(payload.id || "").trim();
        const dept = String(payload.departemen || "").trim();
        const proyek = String(payload.proyek || "").trim();
        let idx = subId
          ? submissions.findIndex(function (s) { return s && s.id === subId; })
          : -1;
        if (idx < 0 && dept && proyek) {
          idx = submissions.findIndex(function (s) { return s && s.departemen === dept && s.proyek === proyek; });
        }
        if (idx < 0) {
          res.writeHead(404, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ error: "Data pengisian kuesioner tidak ditemukan." }));
          return;
        }
        const target = submissions[idx];
        if (db.isRemote) {
          await db.deleteSubmissionById(target.id);
          dbCacheTimestamps.submissions = Date.now();
        }
        submissions.splice(idx, 1);
        if (!db.isRemote) saveSubmissions();
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({
          ok: true,
          deleted_id: target.id,
          departemen: target.departemen,
          proyek: target.proyek,
          remaining_count: submissions.length
        }));
      } catch (e) {
        res.writeHead(400, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: "Gagal menghapus pengisian kuesioner: " + e.message }));
      }
    });
    return;
  }

  // --- API: riwayat split budget per pengisian ---
  if (url === "/api/submissions/split-history" && req.method === "GET") {
    const query = new URL(req.url, "http://localhost").searchParams;
    const submissionId = String(query.get("submission_id") || "").trim();
    const list = splitAudit
      .filter(function (entry) { return !submissionId || entry.submission_id === submissionId; })
      .map(function (entry) {
        return {
          id: entry.id,
          created_at: entry.created_at,
          undone_at: entry.undone_at || null,
          submission_id: entry.submission_id,
          departemen: entry.departemen,
          proyek: entry.proyek,
          akun: entry.akun,
          source_month: entry.source_month,
          target_months: entry.target_months,
          before_monthly: entry.before_item ? MONTH_KEYS.map(function (k) { return toNum(entry.before_item[k]); }) : [],
          after_monthly: entry.after_item ? MONTH_KEYS.map(function (k) { return toNum(entry.after_item[k]); }) : [],
          total: entry.before_item ? toNum(entry.before_item.total) : 0
        };
      });
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ history: list }));
    return;
  }

  // --- API: split budget akun ke beberapa bulan (otomatis simpan + audit untuk undo) ---
  if (url === "/api/submissions/split-account" && req.method === "POST") {
    let body = "";
    req.on("data", function (c) { body += c; });
    req.on("end", async function () {
      try {
        const d = JSON.parse(body);
        const submissionId = String(d.submission_id || "").trim();
        const akunName = String(d.akun || "").trim();
        const sourceMonth = String(d.source_month || "all").trim();
        const rawTargets = Array.isArray(d.target_months) ? d.target_months : [];
        const targetMonths = MONTH_KEYS.filter(function (k) { return rawTargets.includes(k); });

        if (!submissionId || !akunName || targetMonths.length === 0) {
          res.writeHead(400, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ error: "Submission, nama akun, dan minimal 1 bulan tujuan wajib dipilih." }));
          return;
        }
        if (sourceMonth !== "all" && !MONTH_KEYS.includes(sourceMonth)) {
          res.writeHead(400, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ error: "Bulan sumber tidak valid." }));
          return;
        }

        const subIndex = submissions.findIndex(function (s) { return s.id === submissionId; });
        if (subIndex < 0) {
          res.writeHead(404, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ error: "Pengisian kuesioner tidak ditemukan." }));
          return;
        }

        const updatedSub = JSON.parse(JSON.stringify(submissions[subIndex]));
        const itemIdx = (updatedSub.items || []).findIndex(function (it) { return it.akun === akunName && !it.skipped; });
        if (itemIdx < 0) {
          res.writeHead(404, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ error: "Akun tidak ditemukan atau berstatus skip pada pengisian ini." }));
          return;
        }

        const beforeItem = JSON.parse(JSON.stringify(updatedSub.items[itemIdx]));
        const targetItem = updatedSub.items[itemIdx];
        const currentDetails = Array.isArray(targetItem.detail_items) ? targetItem.detail_items : [];

        // Ekspansi item "setiap_bulan" terlebih dahulu agar source_month akurat
        const normalizedDetails = [];
        currentDetails.forEach(function (di) {
          if (di.bulan === "setiap_bulan") {
            MONTH_KEYS.forEach(function (mKey) {
              normalizedDetails.push(Object.assign({}, di, { bulan: mKey }));
            });
          } else {
            normalizedDetails.push(Object.assign({}, di));
          }
        });

        const keptDetails = [];
        const sourceDetails = [];
        if (normalizedDetails.length > 0) {
          normalizedDetails.forEach(function (di) {
            if (sourceMonth === "all" || di.bulan === sourceMonth) {
              sourceDetails.push(di);
            } else {
              keptDetails.push(di);
            }
          });
        } else {
          // Jika tidak ada detail_items tapi ada nilai bulanan, buat item sintetis
          const srcAmt = sourceMonth === "all"
            ? MONTH_KEYS.reduce(function (sum, k) { return sum + toNum(targetItem[k]); }, 0)
            : toNum(targetItem[sourceMonth]);
          if (srcAmt > 0) {
            sourceDetails.push({
              nama: akunName,
              keterangan: "Split budget",
              qty: 1,
              satuan: "PAKET",
              harga: srcAmt,
              bulan: sourceMonth === "all" ? "jan" : sourceMonth,
              total: srcAmt
            });
          }
        }

        if (sourceDetails.length === 0) {
          res.writeHead(400, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ error: "Tidak ada item/budget pada bulan sumber yang dipilih untuk di-split." }));
          return;
        }

        // Gabungkan item yang identik jika sourceMonth === "all" supaya split rata ke targetMonths tidak menggandakan item yg sudah multi-bulan
        const mergedSourcesMap = new Map();
        sourceDetails.forEach(function (di) {
          const qty = toNum(di.qty);
          const harga = toNum(di.harga);
          const total = toNum(di.total) || (qty * harga);
          const mKey = [
            String(di.nama || "").trim(),
            String(di.keterangan || "").trim(),
            String(di.satuan || "").trim(),
            harga
          ].join("||");
          if (!mergedSourcesMap.has(mKey)) {
            mergedSourcesMap.set(mKey, {
              nama: di.nama || "",
              keterangan: di.keterangan || "",
              satuan: di.satuan || "",
              qty: 0,
              harga: harga,
              total: 0
            });
          }
          const grp = mergedSourcesMap.get(mKey);
          grp.qty += qty;
          grp.total += total;
        });

        const splitDetails = [];
        const nTargets = targetMonths.length;
        Array.from(mergedSourcesMap.values()).forEach(function (src) {
          const origQty = toNum(src.qty);
          const origHarga = toNum(src.harga);
          const origTotal = Math.round(toNum(src.total));
          if (origTotal <= 0) {
            splitDetails.push({
              nama: src.nama,
              keterangan: src.keterangan,
              qty: origQty,
              satuan: src.satuan,
              harga: origHarga,
              bulan: targetMonths[0],
              total: 0
            });
            return;
          }

          const exactQtyDivisible = origQty >= nTargets && (origQty % nTargets === 0) && Math.round(origQty * origHarga) === origTotal;
          const baseTotal = Math.floor(origTotal / nTargets);
          const remTotal = origTotal - (baseTotal * nTargets);

          targetMonths.forEach(function (tMonth, idx) {
            const sliceTotal = exactQtyDivisible
              ? Math.round((origQty / nTargets) * origHarga)
              : (baseTotal + (idx < remTotal ? 1 : 0));
            const sliceQty = exactQtyDivisible ? (origQty / nTargets) : 1;
            const sliceHarga = exactQtyDivisible ? origHarga : sliceTotal;
            splitDetails.push({
              nama: src.nama,
              keterangan: src.keterangan,
              qty: sliceQty,
              satuan: src.satuan,
              harga: sliceHarga,
              bulan: tMonth,
              total: sliceTotal
            });
          });
        });

        targetItem.detail_items = keptDetails.concat(splitDetails);
        MONTH_KEYS.forEach(function (k) { targetItem[k] = 0; });
        targetItem.detail_items.forEach(function (di) {
          if (MONTH_KEYS.includes(di.bulan)) {
            targetItem[di.bulan] += toNum(di.total);
          }
        });
        targetItem.total = MONTH_KEYS.reduce(function (s, k) { return s + toNum(targetItem[k]); }, 0);
        updatedSub.total_tahunan = (updatedSub.items || []).reduce(function (s, it) {
          return s + (it.skipped ? 0 : toNum(it.total));
        }, 0);
        // Bersihkan budget_id lama hasil duplikasi bulan agar tiap bulan hasil split mendapat ID Budget unik baru
        const splitUsedIds = buildExistingBudgetIdSet(updatedSub.id);
        (targetItem.detail_items || []).forEach(function (di) { if (di) delete di.budget_id; });
        const splitIdRes = ensureBudgetIdsOnSubmission(updatedSub, splitUsedIds);
        if (splitIdRes.settingsChanged) await saveSettings();
        const nowIso = new Date().toISOString();
        updatedSub.updated_at = nowIso;

        const audit = {
          id: Date.now().toString(36) + Math.random().toString(36).slice(2, 8),
          created_at: nowIso,
          undone_at: null,
          submission_id: updatedSub.id,
          departemen: updatedSub.departemen,
          proyek: updatedSub.proyek || "-",
          akun: akunName,
          source_month: sourceMonth,
          target_months: targetMonths,
          before_item: beforeItem,
          after_item: JSON.parse(JSON.stringify(targetItem))
        };

        if (db.isRemote) {
          await db.upsertSubmissions([updatedSub], "id");
          await db.insertAudit(AUDIT_TABLES.split, audit);
          dbCacheTimestamps.submissions = Date.now();
          dbCacheTimestamps.audits = Date.now();
        }

        submissions[subIndex] = updatedSub;
        splitAudit.unshift(audit);
        if (!db.isRemote) {
          saveSubmissions();
          saveSplitAudit();
        }

        const safeSub = Object.assign({}, updatedSub);
        delete safeSub.draft_token;
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ ok: true, audit_id: audit.id, submission: safeSub }));
      } catch (e) {
        res.writeHead(500, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: e.message }));
      }
    });
    return;
  }

  // --- API: undo split budget ---
  if (url === "/api/submissions/split-undo" && req.method === "POST") {
    let body = "";
    req.on("data", function (c) { body += c; });
    req.on("end", async function () {
      try {
        const d = JSON.parse(body);
        const auditId = String(d.audit_id || "").trim();
        const audit = splitAudit.find(function (entry) { return entry.id === auditId; });
        if (!audit || audit.undone_at) {
          res.writeHead(404, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ error: "Riwayat split tidak ditemukan atau sudah dibatalkan." }));
          return;
        }
        const subIndex = submissions.findIndex(function (s) { return s.id === audit.submission_id; });
        if (subIndex < 0) {
          res.writeHead(404, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ error: "Pengisian kuesioner terkait tidak ditemukan." }));
          return;
        }

        const updatedSub = JSON.parse(JSON.stringify(submissions[subIndex]));
        const itemIdx = (updatedSub.items || []).findIndex(function (it) { return it.akun === audit.akun; });
        const restoredItem = JSON.parse(JSON.stringify(audit.before_item));
        if (itemIdx >= 0) {
          updatedSub.items[itemIdx] = restoredItem;
        } else {
          updatedSub.items.push(restoredItem);
        }
        updatedSub.total_tahunan = (updatedSub.items || []).reduce(function (s, it) {
          return s + (it.skipped ? 0 : toNum(it.total));
        }, 0);
        const undoneAt = new Date().toISOString();
        updatedSub.updated_at = undoneAt;

        if (db.isRemote) {
          await db.upsertSubmissions([updatedSub], "id");
          await db.markAuditUndone(AUDIT_TABLES.split, audit.id, undoneAt);
          dbCacheTimestamps.submissions = Date.now();
          dbCacheTimestamps.audits = Date.now();
        }

        submissions[subIndex] = updatedSub;
        audit.undone_at = undoneAt;
        if (!db.isRemote) {
          saveSubmissions();
          saveSplitAudit();
        }

        const safeSub = Object.assign({}, updatedSub);
        delete safeSub.draft_token;
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ ok: true, submission: safeSub }));
      } catch (e) {
        res.writeHead(500, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: e.message }));
      }
    });
    return;
  }

  // Helper lokal untuk ekspansi & hitung ulang item akun pada pengisian
  function recomputeItemMonthly(itemObj) {
    MONTH_KEYS.forEach(function (k) { itemObj[k] = 0; });
    (itemObj.detail_items || []).forEach(function (di) {
      const t = computeDetailLineTotalServer(di);
      if (di.bulan === "setiap_bulan") {
        MONTH_KEYS.forEach(function (k) { itemObj[k] += t; });
      } else if (MONTH_KEYS.includes(di.bulan)) {
        itemObj[di.bulan] += t;
      }
    });
    itemObj.total = MONTH_KEYS.reduce(function (s, k) { return s + toNum(itemObj[k]); }, 0);
  }

  function buildSyntheticDetailsFromItem(itemObj, fallbackName) {
    const out = [];
    MONTH_KEYS.forEach(function (mKey) {
      const val = toNum(itemObj[mKey]);
      if (val > 0) {
        out.push({
          nama: fallbackName,
          keterangan: "Pindah akun",
          qty: 1,
          satuan: "PAKET",
          harga: val,
          bulan: mKey,
          total: val
        });
      }
    });
    return out;
  }

  // --- API: riwayat pindah/ubah nama akun & pindah departemen per pengisian ---
  if (url === "/api/submissions/move-history" && req.method === "GET") {
    const query = new URL(req.url, "http://localhost").searchParams;
    const submissionId = String(query.get("submission_id") || "").trim();
    const list = moveAudit
      .filter(function (entry) {
        return !submissionId || entry.submission_id === submissionId || entry.target_submission_id === submissionId;
      })
      .map(function (entry) {
        return {
          id: entry.id,
          created_at: entry.created_at,
          undone_at: entry.undone_at || null,
          move_type: entry.move_type || "account",
          submission_id: entry.submission_id,
          target_submission_id: entry.target_submission_id || entry.submission_id,
          departemen: entry.departemen,
          source_departemen: entry.source_departemen || entry.departemen,
          target_departemen: entry.target_departemen || entry.departemen,
          proyek: entry.proyek,
          target_proyek: entry.target_proyek || entry.proyek,
          source_akun: entry.source_akun,
          target_akun: entry.target_akun,
          moved_count: toNum(entry.moved_count),
          moved_total: toNum(entry.moved_total)
        };
      });
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ history: list }));
    return;
  }

  // --- API: pindah/ubah nama akun untuk item yg sudah diinput ---
  if (url === "/api/submissions/move-account" && req.method === "POST") {
    let body = "";
    req.on("data", function (c) { body += c; });
    req.on("end", async function () {
      try {
        const d = JSON.parse(body);
        const submissionId = String(d.submission_id || "").trim();
        const sourceAkun = String(d.source_akun || "").trim();
        const targetAkun = String(d.target_akun || "").trim();
        const requestedIndices = Array.isArray(d.item_indices) ? d.item_indices.map(Number).filter(Number.isInteger) : null;

        if (!submissionId || !sourceAkun || !targetAkun) {
          res.writeHead(400, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ error: "Submission, akun asal, dan akun tujuan wajib dipilih." }));
          return;
        }
        if (sourceAkun === targetAkun) {
          res.writeHead(400, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ error: "Akun tujuan harus berbeda dari akun asal." }));
          return;
        }

        const subIndex = submissions.findIndex(function (s) { return s.id === submissionId; });
        if (subIndex < 0) {
          res.writeHead(404, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ error: "Pengisian kuesioner tidak ditemukan." }));
          return;
        }

        const updatedSub = JSON.parse(JSON.stringify(submissions[subIndex]));
        const deptAllowed = (settings.dept_akun_map && Array.isArray(settings.dept_akun_map[updatedSub.departemen]))
          ? settings.dept_akun_map[updatedSub.departemen]
          : [];
        const validAkunSet = new Set(AKUN.map(function (a) { return a.nama; }).concat(deptAllowed));
        if (!validAkunSet.has(targetAkun)) {
          res.writeHead(400, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ error: "Nama akun tujuan '" + targetAkun + "' tidak tersedia dalam daftar akun." }));
          return;
        }

        const sourceIdx = (updatedSub.items || []).findIndex(function (it) { return it.akun === sourceAkun && !it.skipped; });
        if (sourceIdx < 0) {
          res.writeHead(404, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ error: "Akun asal tidak ditemukan atau berstatus skip pada pengisian ini." }));
          return;
        }

        const sourceItem = updatedSub.items[sourceIdx];
        const beforeSourceItem = JSON.parse(JSON.stringify(sourceItem));

        const targetIdx = (updatedSub.items || []).findIndex(function (it) { return it.akun === targetAkun; });
        const beforeTargetItem = targetIdx >= 0 ? JSON.parse(JSON.stringify(updatedSub.items[targetIdx])) : null;

        const origDetails = Array.isArray(sourceItem.detail_items) && sourceItem.detail_items.length > 0
          ? sourceItem.detail_items
          : buildSyntheticDetailsFromItem(sourceItem, sourceAkun);

        if (origDetails.length === 0) {
          res.writeHead(400, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ error: "Tidak ada item pada akun asal untuk dipindahkan." }));
          return;
        }

        const moveIndexSet = requestedIndices && requestedIndices.length > 0
          ? new Set(requestedIndices)
          : new Set(origDetails.map(function (_, idx) { return idx; }));

        const srcGl = resolveAccountGl(sourceAkun, updatedSub.departemen);
        const tgtGl = resolveAccountGl(targetAkun, updatedSub.departemen);
        const keptDetails = [];
        const movedDetails = [];
        origDetails.forEach(function (di, idx) {
          const clone = JSON.parse(JSON.stringify(di));
          if (moveIndexSet.has(idx)) {
            if (!clone.no_akun || clone.no_akun === srcGl.no_akun) clone.no_akun = tgtGl.no_akun;
            if (!clone.tipe_akun || clone.tipe_akun === srcGl.tipe_akun || isBiayaPeralatanKerjaAccount(targetAkun)) {
              clone.tipe_akun = tgtGl.tipe_akun;
            }
            movedDetails.push(clone);
          } else {
            keptDetails.push(clone);
          }
        });

        if (movedDetails.length === 0) {
          res.writeHead(400, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ error: "Pilih minimal 1 item untuk dipindahkan ke akun baru." }));
          return;
        }

        const movedTotal = movedDetails.reduce(function (sum, di) {
          const t = toNum(di.total) || (toNum(di.qty) * toNum(di.harga));
          return sum + (di.bulan === "setiap_bulan" ? t * 12 : t);
        }, 0);

        sourceItem.detail_items = keptDetails;
        if (keptDetails.length === 0) {
          sourceItem.skipped = true;
          MONTH_KEYS.forEach(function (k) { sourceItem[k] = 0; });
          sourceItem.total = 0;
        } else {
          sourceItem.skipped = false;
          recomputeItemMonthly(sourceItem);
        }

        const targetMeta = AKUN.find(function (a) { return a.nama === targetAkun; });
        let targetItem;
        if (targetIdx >= 0) {
          targetItem = updatedSub.items[targetIdx];
          if (!Array.isArray(targetItem.detail_items)) targetItem.detail_items = [];
        } else {
          targetItem = {
            akun: targetAkun,
            kategori: targetMeta ? targetMeta.kategori : (sourceItem.kategori || "Lainnya"),
            skipped: false,
            jan: 0, feb: 0, mar: 0, apr: 0, mei: 0, jun: 0, jul: 0, ags: 0, sep: 0, okt: 0, nov: 0, des: 0,
            total: 0,
            detail_items: []
          };
          updatedSub.items.push(targetItem);
        }
        targetItem.skipped = false;
        targetItem.no_akun = tgtGl.no_akun || targetItem.no_akun || "";
        targetItem.tipe_akun = tgtGl.tipe_akun || targetItem.tipe_akun || "";
        targetItem.detail_items = targetItem.detail_items.concat(movedDetails);
        recomputeItemMonthly(targetItem);

        updatedSub.total_tahunan = (updatedSub.items || []).reduce(function (s, it) {
          return s + (it.skipped ? 0 : toNum(it.total));
        }, 0);
        const moveIdRes = ensureBudgetIdsOnSubmission(updatedSub);
        if (moveIdRes.settingsChanged) await saveSettings();
        const nowIso = new Date().toISOString();
        updatedSub.updated_at = nowIso;

        const audit = {
          id: Date.now().toString(36) + Math.random().toString(36).slice(2, 8),
          created_at: nowIso,
          undone_at: null,
          submission_id: updatedSub.id,
          departemen: updatedSub.departemen,
          proyek: updatedSub.proyek || "-",
          source_akun: sourceAkun,
          target_akun: targetAkun,
          moved_count: movedDetails.length,
          moved_total: movedTotal,
          before_source_item: beforeSourceItem,
          before_target_item: beforeTargetItem
        };

        if (db.isRemote) {
          await db.upsertSubmissions([updatedSub], "id");
          await db.insertAudit(AUDIT_TABLES.move, audit);
          dbCacheTimestamps.submissions = Date.now();
          dbCacheTimestamps.audits = Date.now();
        }

        submissions[subIndex] = updatedSub;
        moveAudit.unshift(audit);
        if (!db.isRemote) {
          saveSubmissions();
          saveMoveAudit();
        }

        const safeSub = Object.assign({}, updatedSub);
        delete safeSub.draft_token;
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ ok: true, audit_id: audit.id, moved_count: movedDetails.length, moved_total: movedTotal, submission: safeSub }));
      } catch (e) {
        res.writeHead(500, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: e.message }));
      }
    });
    return;
  }

  // --- API: undo pindah/ubah nama akun & pindah departemen ---
  if (url === "/api/submissions/move-undo" && req.method === "POST") {
    let body = "";
    req.on("data", function (c) { body += c; });
    req.on("end", async function () {
      try {
        const d = JSON.parse(body);
        const auditId = String(d.audit_id || "").trim();
        const audit = moveAudit.find(function (entry) { return entry.id === auditId; });
        if (!audit || audit.undone_at) {
          res.writeHead(404, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ error: "Riwayat pindah akun/departemen tidak ditemukan atau sudah dibatalkan." }));
          return;
        }
        const undoneAt = new Date().toISOString();

        if (audit.move_type === "department_all") {
          const srcIdxSub = submissions.findIndex(function (s) { return s.id === audit.submission_id; });
          const tgtIdxSub = submissions.findIndex(function (s) { return s.id === audit.target_submission_id; });
          const upsertQueue = [];
          const deleteIds = [];
          let safeSource = null;
          let safeTarget = null;

          if (srcIdxSub >= 0 && audit.before_source_items && typeof audit.before_source_items === "object") {
            const restoredSrcSub = JSON.parse(JSON.stringify(submissions[srcIdxSub]));
            const srcItems = restoredSrcSub.items || [];
            Object.keys(audit.before_source_items).forEach(function (akName) {
              const snap = audit.before_source_items[akName];
              if (!snap) return;
              const sIdx = srcItems.findIndex(function (it) { return it.akun === akName; });
              const cloned = JSON.parse(JSON.stringify(snap));
              if (sIdx >= 0) srcItems[sIdx] = cloned;
              else srcItems.push(cloned);
            });
            restoredSrcSub.items = srcItems;
            restoredSrcSub.total_tahunan = srcItems.reduce(function (s, it) { return s + (it.skipped ? 0 : toNum(it.total)); }, 0);
            restoredSrcSub.updated_at = undoneAt;
            submissions[srcIdxSub] = restoredSrcSub;
            safeSource = Object.assign({}, restoredSrcSub);
            delete safeSource.draft_token;
            if (db.isRemote) upsertQueue.push(restoredSrcSub);
          }

          if (tgtIdxSub >= 0 && audit.before_target_items && typeof audit.before_target_items === "object") {
            const curTgtSub = JSON.parse(JSON.stringify(submissions[tgtIdxSub]));
            const tItems = curTgtSub.items || [];
            Object.keys(audit.before_target_items).forEach(function (akName) {
              const snap = audit.before_target_items[akName];
              const tIdx = tItems.findIndex(function (it) { return it.akun === akName; });
              if (snap) {
                const cloned = JSON.parse(JSON.stringify(snap));
                if (tIdx >= 0) tItems[tIdx] = cloned;
                else tItems.push(cloned);
              } else if (tIdx >= 0) {
                tItems[tIdx].detail_items = [];
                tItems[tIdx].skipped = true;
                MONTH_KEYS.forEach(function (k) { tItems[tIdx][k] = 0; });
                tItems[tIdx].total = 0;
              }
            });
            curTgtSub.items = tItems;
            curTgtSub.total_tahunan = tItems.reduce(function (s, it) { return s + (it.skipped ? 0 : toNum(it.total)); }, 0);
            curTgtSub.updated_at = undoneAt;
            if (audit.target_sub_created && curTgtSub.total_tahunan === 0) {
              submissions.splice(tgtIdxSub, 1);
              if (db.isRemote) deleteIds.push(curTgtSub.id);
            } else {
              submissions[tgtIdxSub] = curTgtSub;
              safeTarget = Object.assign({}, curTgtSub);
              delete safeTarget.draft_token;
              if (db.isRemote) upsertQueue.push(curTgtSub);
            }
          }

          if (db.isRemote) {
            if (upsertQueue.length > 0) await db.upsertSubmissions(upsertQueue, "id");
            for (let di = 0; di < deleteIds.length; di++) await db.deleteSubmissionById(deleteIds[di]);
            await db.markAuditUndone(AUDIT_TABLES.move, audit.id, undoneAt);
            dbCacheTimestamps.submissions = Date.now();
            dbCacheTimestamps.audits = Date.now();
          }
          audit.undone_at = undoneAt;
          if (!db.isRemote) {
            saveSubmissions();
            saveMoveAudit();
          }
          res.writeHead(200, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: true, submission: safeSource || safeTarget, target_submission: safeTarget }));
          return;
        }

        if (audit.move_type === "department") {
          const srcIdxSub = submissions.findIndex(function (s) { return s.id === audit.submission_id; });
          const tgtIdxSub = submissions.findIndex(function (s) { return s.id === audit.target_submission_id; });
          const upsertQueue = [];
          const deleteIds = [];
          let safeSource = null;
          let safeTarget = null;

          if (srcIdxSub >= 0 && audit.before_source_item) {
            const restoredSrcSub = JSON.parse(JSON.stringify(submissions[srcIdxSub]));
            const srcItems = restoredSrcSub.items || [];
            const sItemIdx = srcItems.findIndex(function (it) { return it.akun === audit.source_akun; });
            const clonedBeforeSrc = JSON.parse(JSON.stringify(audit.before_source_item));
            if (sItemIdx >= 0) srcItems[sItemIdx] = clonedBeforeSrc;
            else srcItems.push(clonedBeforeSrc);
            restoredSrcSub.items = srcItems;
            restoredSrcSub.total_tahunan = srcItems.reduce(function (s, it) { return s + (it.skipped ? 0 : toNum(it.total)); }, 0);
            restoredSrcSub.updated_at = undoneAt;
            submissions[srcIdxSub] = restoredSrcSub;
            safeSource = Object.assign({}, restoredSrcSub);
            delete safeSource.draft_token;
            if (db.isRemote) upsertQueue.push(restoredSrcSub);
          }

          if (tgtIdxSub >= 0) {
            const curTgtSub = JSON.parse(JSON.stringify(submissions[tgtIdxSub]));
            const tItems = curTgtSub.items || [];
            const tItemIdx = tItems.findIndex(function (it) { return it.akun === audit.target_akun; });
            if (audit.before_target_item) {
              const clonedBeforeTgt = JSON.parse(JSON.stringify(audit.before_target_item));
              if (tItemIdx >= 0) tItems[tItemIdx] = clonedBeforeTgt;
              else tItems.push(clonedBeforeTgt);
            } else if (tItemIdx >= 0) {
              tItems[tItemIdx].detail_items = [];
              tItems[tItemIdx].skipped = true;
              MONTH_KEYS.forEach(function (k) { tItems[tItemIdx][k] = 0; });
              tItems[tItemIdx].total = 0;
            }
            curTgtSub.items = tItems;
            curTgtSub.total_tahunan = tItems.reduce(function (s, it) { return s + (it.skipped ? 0 : toNum(it.total)); }, 0);
            curTgtSub.updated_at = undoneAt;
            if (audit.target_sub_created && curTgtSub.total_tahunan === 0) {
              submissions.splice(tgtIdxSub, 1);
              if (db.isRemote) deleteIds.push(curTgtSub.id);
            } else {
              submissions[tgtIdxSub] = curTgtSub;
              safeTarget = Object.assign({}, curTgtSub);
              delete safeTarget.draft_token;
              if (db.isRemote) upsertQueue.push(curTgtSub);
            }
          }

          if (db.isRemote) {
            if (upsertQueue.length > 0) await db.upsertSubmissions(upsertQueue, "id");
            for (let di = 0; di < deleteIds.length; di++) await db.deleteSubmissionById(deleteIds[di]);
            await db.markAuditUndone(AUDIT_TABLES.move, audit.id, undoneAt);
            dbCacheTimestamps.submissions = Date.now();
            dbCacheTimestamps.audits = Date.now();
          }
          audit.undone_at = undoneAt;
          if (!db.isRemote) {
            saveSubmissions();
            saveMoveAudit();
          }
          res.writeHead(200, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: true, submission: safeSource || safeTarget, target_submission: safeTarget }));
          return;
        }

        const subIndex = submissions.findIndex(function (s) { return s.id === audit.submission_id; });
        if (subIndex < 0) {
          res.writeHead(404, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ error: "Pengisian kuesioner terkait tidak ditemukan." }));
          return;
        }

        const updatedSub = JSON.parse(JSON.stringify(submissions[subIndex]));
        const itemsList = updatedSub.items || [];

        const srcIdx = itemsList.findIndex(function (it) { return it.akun === audit.source_akun; });
        const restoredSource = JSON.parse(JSON.stringify(audit.before_source_item));
        if (srcIdx >= 0) {
          itemsList[srcIdx] = restoredSource;
        } else {
          itemsList.push(restoredSource);
        }

        const tgtIdx = itemsList.findIndex(function (it) { return it.akun === audit.target_akun; });
        if (audit.before_target_item) {
          const restoredTarget = JSON.parse(JSON.stringify(audit.before_target_item));
          if (tgtIdx >= 0) {
            itemsList[tgtIdx] = restoredTarget;
          } else {
            itemsList.push(restoredTarget);
          }
        } else if (tgtIdx >= 0) {
          itemsList.splice(tgtIdx, 1);
        }

        updatedSub.items = itemsList;
        updatedSub.total_tahunan = itemsList.reduce(function (s, it) {
          return s + (it.skipped ? 0 : toNum(it.total));
        }, 0);
        updatedSub.updated_at = undoneAt;

        if (db.isRemote) {
          await db.upsertSubmissions([updatedSub], "id");
          await db.markAuditUndone(AUDIT_TABLES.move, audit.id, undoneAt);
          dbCacheTimestamps.submissions = Date.now();
          dbCacheTimestamps.audits = Date.now();
        }

        submissions[subIndex] = updatedSub;
        audit.undone_at = undoneAt;
        if (!db.isRemote) {
          saveSubmissions();
          saveMoveAudit();
        }

        const safeSub = Object.assign({}, updatedSub);
        delete safeSub.draft_token;
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ ok: true, submission: safeSub }));
      } catch (e) {
        res.writeHead(500, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: e.message }));
      }
    });
    return;
  }

  // --- Helper & API: pindah item ke Departemen Tujuan (dari Kuesioner maupun Admin) ---
  async function executeMoveDepartmentTransfer(d) {
    const subIdIn = String(d.submission_id || "").trim();
    const srcDept = String(d.source_departemen || d.departemen || "").trim();
    const srcProyek = String(d.proyek || d.source_proyek || "").trim();
    const sourceAkun = String(d.source_akun || "").trim();
    const targetDept = String(d.target_departemen || "").trim();
    const targetProyek = String(d.target_proyek || srcProyek).trim();
    const targetAkun = String(d.target_akun || sourceAkun).trim();
    const moveNote = String(d.catatan || d.reason || "").trim();
    const requestedIndices = Array.isArray(d.item_indices) ? d.item_indices.map(Number).filter(Number.isInteger) : null;
    const directPayloadItems = Array.isArray(d.items_payload) ? d.items_payload : null;
    const remainingPayloadItems = Array.isArray(d.remaining_items_payload) ? d.remaining_items_payload : null;

    if (!targetDept || !targetProyek || !sourceAkun || !targetAkun) {
      return { status: 400, error: "Departemen tujuan, proyek, akun asal, dan akun tujuan wajib ditentukan." };
    }
    if (!DEPT_LIST.includes(targetDept)) {
      return { status: 400, error: "Departemen tujuan '" + targetDept + "' tidak terdaftar dalam master departemen." };
    }
    if (srcDept && targetDept === srcDept && (!srcProyek || targetProyek === srcProyek)) {
      return { status: 400, error: "Departemen tujuan harus berbeda dari departemen asal." };
    }
    const validAkunSet = new Set(AKUN.map(function (a) { return a.nama; }));
    if (!validAkunSet.has(targetAkun)) {
      return { status: 400, error: "Nama akun tujuan '" + targetAkun + "' tidak tersedia di master akun." };
    }

    const srcSubIdx = submissions.findIndex(function (s) {
      if (subIdIn) return s.id === subIdIn;
      return srcDept && srcProyek && s.departemen === srcDept && s.proyek === srcProyek;
    });
    const sourceSub = srcSubIdx >= 0 ? JSON.parse(JSON.stringify(submissions[srcSubIdx])) : null;
    const resolvedSrcDept = sourceSub ? sourceSub.departemen : srcDept;

    let beforeSourceItem = null;
    let movedRawList = [];
    let nextSourceUpdated = null;

    if (directPayloadItems && directPayloadItems.length > 0) {
      movedRawList = expandDetailItemsServer(directPayloadItems, targetAkun, targetDept);
      if (sourceSub) {
        const sItIdx = (sourceSub.items || []).findIndex(function (it) { return it.akun === sourceAkun; });
        if (sItIdx >= 0) {
          beforeSourceItem = JSON.parse(JSON.stringify(sourceSub.items[sItIdx]));
          if (remainingPayloadItems) {
            const remExp = expandDetailItemsServer(remainingPayloadItems, sourceAkun, resolvedSrcDept);
            sourceSub.items[sItIdx].detail_items = remExp;
            if (remExp.length === 0) {
              sourceSub.items[sItIdx].skipped = true;
              MONTH_KEYS.forEach(function (k) { sourceSub.items[sItIdx][k] = 0; });
              sourceSub.items[sItIdx].total = 0;
            } else {
              sourceSub.items[sItIdx].skipped = false;
              recomputeItemMonthly(sourceSub.items[sItIdx]);
            }
            nextSourceUpdated = sourceSub;
          }
        }
      }
    } else {
      if (!sourceSub) {
        return { status: 404, error: "Pengisian kuesioner asal tidak ditemukan." };
      }
      const sItIdx = (sourceSub.items || []).findIndex(function (it) { return it.akun === sourceAkun && !it.skipped; });
      if (sItIdx < 0) {
        return { status: 404, error: "Akun asal '" + sourceAkun + "' tidak ditemukan atau berstatus skip pada pengisian ini." };
      }
      const sourceItem = sourceSub.items[sItIdx];
      beforeSourceItem = JSON.parse(JSON.stringify(sourceItem));
      const origDetails = Array.isArray(sourceItem.detail_items) && sourceItem.detail_items.length > 0
        ? sourceItem.detail_items
        : buildSyntheticDetailsFromItem(sourceItem, sourceAkun);
      if (origDetails.length === 0) {
        return { status: 400, error: "Tidak ada item pada akun asal untuk dipindahkan." };
      }
      const moveIdxSet = requestedIndices && requestedIndices.length > 0
        ? new Set(requestedIndices)
        : new Set(origDetails.map(function (_, idx) { return idx; }));
      const keptDetails = [];
      origDetails.forEach(function (di, idx) {
        if (moveIdxSet.has(idx)) movedRawList.push(JSON.parse(JSON.stringify(di)));
        else keptDetails.push(JSON.parse(JSON.stringify(di)));
      });
      if (movedRawList.length === 0) {
        return { status: 400, error: "Pilih minimal 1 item untuk dipindahkan ke departemen tujuan." };
      }
      sourceItem.detail_items = keptDetails;
      if (keptDetails.length === 0) {
        sourceItem.skipped = true;
        MONTH_KEYS.forEach(function (k) { sourceItem[k] = 0; });
        sourceItem.total = 0;
      } else {
        sourceItem.skipped = false;
        recomputeItemMonthly(sourceItem);
      }
      nextSourceUpdated = sourceSub;
    }

    if (movedRawList.length === 0) {
      return { status: 400, error: "Tidak ada item valid yang dipilih untuk dipindahkan." };
    }

    const nowIso = new Date().toISOString();
    let settingsChanged = false;
    if (PROYEK_LIST.includes(targetProyek)) {
      if (!Array.isArray(settings.dept_proyek_map[targetDept])) settings.dept_proyek_map[targetDept] = [];
      if (!settings.dept_proyek_map[targetDept].includes(targetProyek)) {
        settings.dept_proyek_map[targetDept].push(targetProyek);
        settingsChanged = true;
      }
    }
    if (!Array.isArray(settings.dept_akun_map[targetDept])) settings.dept_akun_map[targetDept] = [];
    if (!settings.dept_akun_map[targetDept].includes(targetAkun)) {
      settings.dept_akun_map[targetDept].push(targetAkun);
      settingsChanged = true;
    }

    const tgtSubIdx = submissions.findIndex(function (s) {
      return s.departemen === targetDept && s.proyek === targetProyek;
    });
    const targetSubCreated = tgtSubIdx < 0;
    let targetSub;
    if (tgtSubIdx >= 0) {
      targetSub = JSON.parse(JSON.stringify(submissions[tgtSubIdx]));
    } else {
      const targetAllowed = (settings.dept_akun_map && Array.isArray(settings.dept_akun_map[targetDept]) && settings.dept_akun_map[targetDept].length > 0)
        ? settings.dept_akun_map[targetDept]
        : AKUN.map(function (a) { return a.nama; });
      const baseItems = targetAllowed.map(function (akName) {
        const akMeta = AKUN.find(function (a) { return a.nama === akName; }) || {};
        const g = resolveAccountGl(akName, targetDept);
        return {
          akun: akName,
          no_akun: g.no_akun || "",
          tipe_akun: g.tipe_akun || "",
          kategori: akMeta.kategori || "Beban Operasional",
          skipped: true,
          jan: 0, feb: 0, mar: 0, apr: 0, mei: 0, jun: 0, jul: 0, ags: 0, sep: 0, okt: 0, nov: 0, des: 0,
          total: 0,
          detail_items: []
        };
      });
      targetSub = {
        id: Date.now().toString(36) + Math.random().toString(36).slice(2, 7),
        timestamp: nowIso,
        updated_at: nowIso,
        departemen: targetDept,
        proyek: targetProyek,
        nama_pengisi: String(d.nama_pengisi || (sourceSub && sourceSub.nama_pengisi) || ("Pindahan Dept " + (resolvedSrcDept || "-"))).trim(),
        email: String(d.email || (sourceSub && sourceSub.email) || "").trim(),
        catatan: moveNote || ("Pindahan item dari Dept " + (resolvedSrcDept || "-")),
        draft_token: crypto.randomBytes(16).toString("hex"),
        total_tahunan: 0,
        items: baseItems
      };
    }

    const tgtGl = resolveAccountGl(targetAkun, targetDept);
    const movedDetails = movedRawList.map(function (di) {
      const clone = enrichDetailItemGl(Object.assign({}, di), targetAkun, { departemen: targetDept, forceDeptRule: true });
      const tag = getAssetIdentity(targetAkun, clone.harga);
      if (tag) clone.asset_type = tag;
      else delete clone.asset_type;
      return clone;
    });

    const movedTotal = movedDetails.reduce(function (sum, di) {
      const t = toNum(di.total) || (toNum(di.qty) * toNum(di.harga));
      return sum + (di.bulan === "setiap_bulan" ? t * 12 : t);
    }, 0);

    let tgtItemIdx = (targetSub.items || []).findIndex(function (it) { return it.akun === targetAkun; });
    const beforeTargetItem = tgtItemIdx >= 0 ? JSON.parse(JSON.stringify(targetSub.items[tgtItemIdx])) : null;
    if (tgtItemIdx < 0) {
      const targetMeta = AKUN.find(function (a) { return a.nama === targetAkun; });
      targetSub.items.push({
        akun: targetAkun,
        no_akun: tgtGl.no_akun || "",
        tipe_akun: tgtGl.tipe_akun || "",
        kategori: targetMeta ? targetMeta.kategori : "Beban Operasional",
        skipped: false,
        jan: 0, feb: 0, mar: 0, apr: 0, mei: 0, jun: 0, jul: 0, ags: 0, sep: 0, okt: 0, nov: 0, des: 0,
        total: 0,
        detail_items: []
      });
      tgtItemIdx = targetSub.items.length - 1;
    }
    const targetItemObj = targetSub.items[tgtItemIdx];
    targetItemObj.skipped = false;
    targetItemObj.no_akun = tgtGl.no_akun || targetItemObj.no_akun || "";
    targetItemObj.tipe_akun = tgtGl.tipe_akun || targetItemObj.tipe_akun || "";
    if (!Array.isArray(targetItemObj.detail_items)) targetItemObj.detail_items = [];
    targetItemObj.detail_items = targetItemObj.detail_items.concat(movedDetails);
    recomputeItemMonthly(targetItemObj);

    targetSub.total_tahunan = (targetSub.items || []).reduce(function (s, it) { return s + (it.skipped ? 0 : toNum(it.total)); }, 0);
    targetSub.updated_at = nowIso;
    const tgtIdRes = ensureBudgetIdsOnSubmission(targetSub);
    if (tgtIdRes.settingsChanged) settingsChanged = true;

    if (nextSourceUpdated) {
      nextSourceUpdated.total_tahunan = (nextSourceUpdated.items || []).reduce(function (s, it) { return s + (it.skipped ? 0 : toNum(it.total)); }, 0);
      nextSourceUpdated.updated_at = nowIso;
      const srcIdRes = ensureBudgetIdsOnSubmission(nextSourceUpdated);
      if (srcIdRes.settingsChanged) settingsChanged = true;
    }
    if (settingsChanged) await saveSettings();

    const audit = {
      id: Date.now().toString(36) + Math.random().toString(36).slice(2, 8),
      created_at: nowIso,
      undone_at: null,
      move_type: "department",
      submission_id: nextSourceUpdated ? nextSourceUpdated.id : targetSub.id,
      target_submission_id: targetSub.id,
      target_sub_created: targetSubCreated,
      departemen: resolvedSrcDept || targetDept,
      source_departemen: resolvedSrcDept || "-",
      target_departemen: targetDept,
      proyek: srcProyek || targetProyek,
      target_proyek: targetProyek,
      source_akun: sourceAkun,
      target_akun: targetAkun,
      moved_count: movedDetails.length,
      moved_total: movedTotal,
      before_source_item: beforeSourceItem,
      before_target_item: beforeTargetItem
    };

    if (nextSourceUpdated && srcSubIdx >= 0) {
      await updateSubmission(nextSourceUpdated);
    }
    await updateSubmission(targetSub);
    if (db.isRemote) {
      await db.insertAudit(AUDIT_TABLES.move, audit);
      dbCacheTimestamps.audits = Date.now();
    }
    moveAudit.unshift(audit);
    if (!db.isRemote) saveMoveAudit();

    const safeSource = nextSourceUpdated ? Object.assign({}, nextSourceUpdated) : null;
    if (safeSource) delete safeSource.draft_token;
    const safeTarget = Object.assign({}, targetSub);
    delete safeTarget.draft_token;

    return {
      status: 200,
      body: {
        ok: true,
        audit_id: audit.id,
        moved_count: movedDetails.length,
        moved_total: movedTotal,
        source_departemen: resolvedSrcDept || "-",
        target_departemen: targetDept,
        target_proyek: targetProyek,
        target_akun: targetAkun,
        submission: safeSource || safeTarget,
        source_submission: safeSource,
        target_submission: safeTarget
      }
    };
  }

  if (url === "/api/submissions/move-department" && req.method === "POST") {
    let body = "";
    req.on("data", function (c) { body += c; });
    req.on("end", async function () {
      try {
        const d = JSON.parse(body || "{}");
        const out = await executeMoveDepartmentTransfer(d);
        if (out.status !== 200) {
          res.writeHead(out.status, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ error: out.error }));
          return;
        }
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify(out.body));
      } catch (e) {
        res.writeHead(500, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: e.message }));
      }
    });
    return;
  }

  if (url === "/api/kuesioner/move-department" && req.method === "POST") {
    let body = "";
    req.on("data", function (c) { body += c; });
    req.on("end", async function () {
      try {
        const d = JSON.parse(body || "{}");
        if (denyIfKuesionerClosed(req, res)) return;
        const out = await executeMoveDepartmentTransfer(d);
        if (out.status !== 200) {
          res.writeHead(out.status, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ error: out.error }));
          return;
        }
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify(out.body));
      } catch (e) {
        res.writeHead(500, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: e.message }));
      }
    });
    return;
  }

  // --- API: Pindahkan semua (atau beberapa) akun beserta item kuesioner ke Departemen lain ---
  if (url === "/api/kuesioner/move-all-department" && req.method === "POST") {
    let body = "";
    req.on("data", function (c) { body += c; });
    req.on("end", async function () {
      try {
        const d = JSON.parse(body || "{}");
        if (denyIfKuesionerClosed(req, res)) return;

        const subIdIn = String(d.submission_id || "").trim();
        const srcDept = String(d.source_departemen || d.departemen || "").trim();
        const srcProyek = String(d.source_proyek || d.proyek || "").trim();
        const targetDept = String(d.target_departemen || "").trim();
        const targetProyek = String(d.target_proyek || srcProyek).trim();
        const moveNote = String(d.catatan || d.reason || "").trim();

        if (!targetDept || !targetProyek) {
          res.writeHead(400, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ error: "Departemen tujuan dan proyek tujuan wajib ditentukan." }));
          return;
        }
        if (!DEPT_LIST.includes(targetDept)) {
          res.writeHead(400, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ error: "Departemen tujuan '" + targetDept + "' tidak terdaftar dalam master departemen." }));
          return;
        }
        if (srcDept && targetDept === srcDept && (!srcProyek || targetProyek === srcProyek)) {
          res.writeHead(400, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ error: "Departemen & proyek tujuan harus berbeda dari asal." }));
          return;
        }

        const srcSubIdx = submissions.findIndex(function (s) {
          if (subIdIn) return s.id === subIdIn;
          return srcDept && srcProyek && s.departemen === srcDept && s.proyek === srcProyek;
        });
        const sourceSub = srcSubIdx >= 0 ? JSON.parse(JSON.stringify(submissions[srcSubIdx])) : null;
        const resolvedSrcDept = sourceSub ? sourceSub.departemen : srcDept;

        const rawAccountsIn = Array.isArray(d.accounts_payload)
          ? d.accounts_payload
          : (sourceSub && Array.isArray(sourceSub.items) ? sourceSub.items : []);
        const selectedAkunFilter = Array.isArray(d.selected_akuns) && d.selected_akuns.length > 0
          ? new Set(d.selected_akuns.map(function (a) { return String(a || "").trim(); }).filter(Boolean))
          : null;

        const accountsToMove = [];
        rawAccountsIn.forEach(function (it) {
          if (!it || it.skipped) return;
          const akName = String(it.akun || "").trim();
          if (!akName) return;
          if (selectedAkunFilter && !selectedAkunFilter.has(akName)) return;
          let rawDetails = Array.isArray(it.detail_items) && it.detail_items.length > 0
            ? expandDetailItemsServer(it.detail_items, akName, resolvedSrcDept || targetDept)
            : [];
          if (rawDetails.length === 0) {
            rawDetails = buildSyntheticDetailsFromItem(it, akName);
          }
          if (rawDetails.length === 0) return;
          accountsToMove.push({
            akun: akName,
            no_akun: String(it.no_akun || "").trim(),
            tipe_akun: String(it.tipe_akun || "").trim(),
            kategori: String(it.kategori || "").trim(),
            rawDetails
          });
        });

        if (accountsToMove.length === 0) {
          res.writeHead(400, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ error: "Tidak ada akun dengan item/nilai yang siap dipindahkan." }));
          return;
        }

        const nowIso = new Date().toISOString();
        let settingsChanged = false;
        if (PROYEK_LIST.includes(targetProyek)) {
          if (!Array.isArray(settings.dept_proyek_map[targetDept])) settings.dept_proyek_map[targetDept] = [];
          if (!settings.dept_proyek_map[targetDept].includes(targetProyek)) {
            settings.dept_proyek_map[targetDept].push(targetProyek);
            settingsChanged = true;
          }
        }
        if (!Array.isArray(settings.dept_akun_map[targetDept])) {
          settings.dept_akun_map[targetDept] = AKUN.map(function (a) { return a.nama; });
          settingsChanged = true;
        }

        const tgtSubIdx = submissions.findIndex(function (s) {
          return s.departemen === targetDept && s.proyek === targetProyek;
        });
        const targetSubCreated = tgtSubIdx < 0;
        let targetSub;
        if (tgtSubIdx >= 0) {
          targetSub = JSON.parse(JSON.stringify(submissions[tgtSubIdx]));
        } else {
          const targetAllowed = settings.dept_akun_map[targetDept].length > 0
            ? settings.dept_akun_map[targetDept]
            : AKUN.map(function (a) { return a.nama; });
          const baseItems = targetAllowed.map(function (akName) {
            const akMeta = AKUN.find(function (a) { return a.nama === akName; }) || {};
            const g = resolveAccountGl(akName, targetDept);
            return {
              akun: akName,
              no_akun: g.no_akun || "",
              tipe_akun: g.tipe_akun || "",
              kategori: akMeta.kategori || "Beban Operasional",
              skipped: true,
              jan: 0, feb: 0, mar: 0, apr: 0, mei: 0, jun: 0, jul: 0, ags: 0, sep: 0, okt: 0, nov: 0, des: 0,
              total: 0,
              detail_items: []
            };
          });
          targetSub = {
            id: Date.now().toString(36) + Math.random().toString(36).slice(2, 7),
            timestamp: nowIso,
            updated_at: nowIso,
            departemen: targetDept,
            proyek: targetProyek,
            nama_pengisi: String(d.nama_pengisi || (sourceSub && sourceSub.nama_pengisi) || ("Pindahan Dept " + (resolvedSrcDept || "-"))).trim(),
            email: String(d.email || (sourceSub && sourceSub.email) || "").trim(),
            catatan: moveNote || ("Pindahan seluruh isian dari Dept " + (resolvedSrcDept || "-")),
            draft_token: crypto.randomBytes(16).toString("hex"),
            total_tahunan: 0,
            items: baseItems
          };
        }

        const beforeSourceItems = {};
        const beforeTargetItems = {};
        const mergedAccounts = [];
        const addedAccounts = [];
        let movedItemsCount = 0;
        let movedTotal = 0;

        accountsToMove.forEach(function (entry) {
          const wasConfiguredInTargetDept = settings.dept_akun_map[targetDept].includes(entry.akun);
          const regRes = registerOrEnableAccount(entry.akun, {
            departemen: targetDept,
            enable_all_depts: false,
            no_akun: entry.no_akun,
            tipe_akun: entry.tipe_akun,
            kategori: entry.kategori
          });
          const canonicalAkun = regRes ? regRes.canonical : entry.akun;
          if (regRes && regRes.changed) settingsChanged = true;
          if (!settings.dept_akun_map[targetDept].includes(canonicalAkun)) {
            settings.dept_akun_map[targetDept].push(canonicalAkun);
            settingsChanged = true;
          }

          const tgtGl = resolveAccountGl(canonicalAkun, targetDept);
          const movedDetails = entry.rawDetails.map(function (di) {
            const clone = enrichDetailItemGl(Object.assign({}, di), canonicalAkun, { departemen: targetDept, forceDeptRule: true });
            const tag = getAssetIdentity(canonicalAkun, clone.harga);
            if (tag) clone.asset_type = tag;
            else delete clone.asset_type;
            return clone;
          });
          movedItemsCount += movedDetails.length;
          movedTotal += movedDetails.reduce(function (sum, di) {
            const t = toNum(di.total) || (toNum(di.qty) * toNum(di.harga));
            return sum + (di.bulan === "setiap_bulan" ? t * 12 : t);
          }, 0);

          let tgtItemIdx = (targetSub.items || []).findIndex(function (it) { return it.akun === canonicalAkun; });
          if (beforeTargetItems[canonicalAkun] === undefined) {
            beforeTargetItems[canonicalAkun] = tgtItemIdx >= 0 ? JSON.parse(JSON.stringify(targetSub.items[tgtItemIdx])) : null;
          }
          if (tgtItemIdx < 0) {
            const targetMeta = AKUN.find(function (a) { return a.nama === canonicalAkun; });
            targetSub.items.push({
              akun: canonicalAkun,
              no_akun: tgtGl.no_akun || "",
              tipe_akun: tgtGl.tipe_akun || "",
              kategori: targetMeta ? targetMeta.kategori : (entry.kategori || "Beban Operasional"),
              skipped: false,
              jan: 0, feb: 0, mar: 0, apr: 0, mei: 0, jun: 0, jul: 0, ags: 0, sep: 0, okt: 0, nov: 0, des: 0,
              total: 0,
              detail_items: []
            });
            tgtItemIdx = targetSub.items.length - 1;
          }

          const targetItemObj = targetSub.items[tgtItemIdx];
          targetItemObj.skipped = false;
          targetItemObj.no_akun = tgtGl.no_akun || targetItemObj.no_akun || "";
          targetItemObj.tipe_akun = tgtGl.tipe_akun || targetItemObj.tipe_akun || "";
          if (!Array.isArray(targetItemObj.detail_items)) targetItemObj.detail_items = [];
          targetItemObj.detail_items = targetItemObj.detail_items.concat(movedDetails);
          recomputeItemMonthly(targetItemObj);

          if (wasConfiguredInTargetDept) {
            if (!mergedAccounts.includes(canonicalAkun)) mergedAccounts.push(canonicalAkun);
          } else {
            if (!addedAccounts.includes(canonicalAkun)) addedAccounts.push(canonicalAkun);
          }

          if (sourceSub && Array.isArray(sourceSub.items)) {
            const sIdx = sourceSub.items.findIndex(function (it) { return it.akun === entry.akun || it.akun === canonicalAkun; });
            if (sIdx >= 0) {
              const sItem = sourceSub.items[sIdx];
              if (!beforeSourceItems[sItem.akun]) {
                beforeSourceItems[sItem.akun] = JSON.parse(JSON.stringify(sItem));
              }
              sItem.detail_items = [];
              sItem.skipped = true;
              MONTH_KEYS.forEach(function (k) { sItem[k] = 0; });
              sItem.total = 0;
            }
          }
        });

        targetSub.total_tahunan = (targetSub.items || []).reduce(function (s, it) { return s + (it.skipped ? 0 : toNum(it.total)); }, 0);
        targetSub.updated_at = nowIso;
        if (ensureBudgetIdsOnSubmission(targetSub).settingsChanged) settingsChanged = true;

        if (sourceSub) {
          sourceSub.total_tahunan = (sourceSub.items || []).reduce(function (s, it) { return s + (it.skipped ? 0 : toNum(it.total)); }, 0);
          sourceSub.updated_at = nowIso;
          if (ensureBudgetIdsOnSubmission(sourceSub).settingsChanged) settingsChanged = true;
        }
        if (settingsChanged) await saveSettings();

        const audit = {
          id: Date.now().toString(36) + Math.random().toString(36).slice(2, 8),
          created_at: nowIso,
          undone_at: null,
          move_type: "department_all",
          submission_id: sourceSub ? sourceSub.id : targetSub.id,
          target_submission_id: targetSub.id,
          target_sub_created: targetSubCreated,
          departemen: resolvedSrcDept || targetDept,
          source_departemen: resolvedSrcDept || "-",
          target_departemen: targetDept,
          proyek: srcProyek || targetProyek,
          target_proyek: targetProyek,
          source_akun: `${accountsToMove.length} Akun`,
          target_akun: `${accountsToMove.length} Akun (Merge: ${mergedAccounts.length}, Baru: ${addedAccounts.length})`,
          moved_count: movedItemsCount,
          moved_total: movedTotal,
          before_source_items: beforeSourceItems,
          before_target_items: beforeTargetItems
        };

        const toUpsert = [];
        if (sourceSub && srcSubIdx >= 0) {
          submissions[srcSubIdx] = sourceSub;
          toUpsert.push(sourceSub);
        }
        if (tgtSubIdx >= 0) submissions[tgtSubIdx] = targetSub;
        else submissions.push(targetSub);
        toUpsert.push(targetSub);

        if (db.isRemote) {
          await db.upsertSubmissions(toUpsert, "id");
          await db.insertAudit(AUDIT_TABLES.move, audit);
          dbCacheTimestamps.submissions = Date.now();
          dbCacheTimestamps.audits = Date.now();
        }
        moveAudit.unshift(audit);
        if (!db.isRemote) {
          saveSubmissions();
          saveMoveAudit();
        }

        const safeSource = sourceSub ? Object.assign({}, sourceSub) : null;
        if (safeSource) delete safeSource.draft_token;
        const safeTarget = Object.assign({}, targetSub);
        delete safeTarget.draft_token;

        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({
          ok: true,
          audit_id: audit.id,
          moved_accounts_count: accountsToMove.length,
          merged_accounts_count: mergedAccounts.length,
          added_accounts_count: addedAccounts.length,
          merged_accounts: mergedAccounts,
          added_accounts: addedAccounts,
          moved_count: movedItemsCount,
          moved_total: movedTotal,
          source_departemen: resolvedSrcDept || "-",
          target_departemen: targetDept,
          target_proyek: targetProyek,
          dept_akun_map: settings.dept_akun_map,
          dept_proyek_map: settings.dept_proyek_map,
          source_submission: safeSource,
          target_submission: safeTarget
        }));
      } catch (e) {
        res.writeHead(500, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: e.message }));
      }
    });
    return;
  }

  // --- API: edit kolom GL & Pelanggan/Pemasok langsung di item pengisian tersimpan ---
  if (url === "/api/submissions/update-item-gl" && req.method === "POST") {
    let body = "";
    req.on("data", function (c) { body += c; });
    req.on("end", async function () {
      try {
        const d = JSON.parse(body);
        const submissionId = String(d.submission_id || "").trim();
        const akunName = String(d.akun || "").trim();
        const updates = Array.isArray(d.detail_updates) ? d.detail_updates : [];
        const subIndex = submissions.findIndex(function (s) { return s.id === submissionId; });
        if (subIndex < 0) {
          res.writeHead(404, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ error: "Pengisian kuesioner tidak ditemukan." }));
          return;
        }
        const updatedSub = JSON.parse(JSON.stringify(submissions[subIndex]));
        const itemObj = (updatedSub.items || []).find(function (it) { return it.akun === akunName; });
        if (!itemObj) {
          res.writeHead(404, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ error: "Akun tidak ditemukan pada pengisian ini." }));
          return;
        }
        if (d.item_no_akun !== undefined) itemObj.no_akun = String(d.item_no_akun || "").trim();
        if (d.item_tipe_akun !== undefined) itemObj.tipe_akun = String(d.item_tipe_akun || "").trim();

        const details = Array.isArray(itemObj.detail_items) ? itemObj.detail_items : [];
        updates.forEach(function (upd) {
          const idx = Number(upd.index);
          if (!Number.isInteger(idx) || idx < 0 || idx >= details.length) return;
          if (upd.nama_pihak !== undefined) details[idx].nama_pihak = String(upd.nama_pihak || "").trim();
          if (upd.tipe_pihak !== undefined) details[idx].tipe_pihak = String(upd.tipe_pihak || "").trim();
          if (upd.no_akun !== undefined) details[idx].no_akun = String(upd.no_akun || "").trim();
          if (upd.tipe_akun !== undefined) details[idx].tipe_akun = String(upd.tipe_akun || "").trim();
        });
        updatedSub.updated_at = new Date().toISOString();

        if (db.isRemote) {
          await db.upsertSubmissions([updatedSub], "id");
          dbCacheTimestamps.submissions = Date.now();
        }
        submissions[subIndex] = updatedSub;
        if (!db.isRemote) saveSubmissions();

        const safeSub = Object.assign({}, updatedSub);
        delete safeSub.draft_token;
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ ok: true, submission: safeSub }));
      } catch (e) {
        res.writeHead(500, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: e.message }));
      }
    });
    return;
  }

  // --- API: Purchasing - riwayat, batch edit Pemasok/Harga/Tandai, & Undo ---
  if (url === "/api/submissions/purchasing-history" && req.method === "GET") {
    const list = purchasingAudit.map(function (entry) {
      return {
        id: entry.id,
        created_at: entry.created_at,
        undone_at: entry.undone_at || null,
        summary: entry.summary || {}
      };
    });
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ history: list }));
    return;
  }

  if (url === "/api/submissions/purchasing-update" && req.method === "POST") {
    let body = "";
    req.on("data", function (c) { body += c; });
    req.on("end", async function () {
      try {
        const d = JSON.parse(body || "{}");
        const updates = Array.isArray(d.updates) ? d.updates : [];
        if (updates.length === 0) {
          res.writeHead(400, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ error: "Tidak ada perubahan yang dikirim untuk disimpan." }));
          return;
        }

        const updatesBySubId = new Map();
        updates.forEach(function (u) {
          const sid = String(u.submission_id || "").trim();
          if (!sid) return;
          if (!updatesBySubId.has(sid)) updatesBySubId.set(sid, []);
          updatesBySubId.get(sid).push(u);
        });

        const updatedRecords = [];
        const beforeSnapshots = [];
        let updatedDetailRows = 0;
        let priceChangedRows = 0;
        let vendorChangedRows = 0;
        let markedRows = 0;

        updatesBySubId.forEach(function (subUpdates, subId) {
          const origSub = submissions.find(function (s) { return s.id === subId; });
          if (!origSub) return;
          const cloneSub = JSON.parse(JSON.stringify(origSub));
          let subChanged = false;
          const priceChangedItems = new Set();

          subUpdates.forEach(function (upd) {
            const akunName = String(upd.akun || "").trim();
            const itemObj = (cloneSub.items || []).find(function (it) { return it.akun === akunName; });
            if (!itemObj || !Array.isArray(itemObj.detail_items)) return;

            const indices = Array.isArray(upd.detail_indices)
              ? upd.detail_indices.map(Number).filter(function (i) { return Number.isInteger(i) && i >= 0 && i < itemObj.detail_items.length; })
              : (Number.isInteger(Number(upd.index)) ? [Number(upd.index)] : []);

            indices.forEach(function (idx) {
              const di = itemObj.detail_items[idx];
              if (!di) return;
              let rowChanged = false;

              if (upd.nama_pihak !== undefined) {
                const nextPihak = String(upd.nama_pihak || "").trim();
                if (String(di.nama_pihak || "") !== nextPihak) {
                  di.nama_pihak = nextPihak;
                  vendorChangedRows++;
                  rowChanged = true;
                }
              }
              if (upd.tipe_pihak !== undefined) {
                const nextTipe = String(upd.tipe_pihak || "").trim();
                if (String(di.tipe_pihak || "") !== nextTipe) {
                  di.tipe_pihak = nextTipe;
                  rowChanged = true;
                }
              } else if (di.nama_pihak && !di.tipe_pihak) {
                const knownVendor = (GL_MASTER.pihak_list || []).find(function (p) {
                  return p.nama.toLocaleLowerCase("id-ID") === String(di.nama_pihak).toLocaleLowerCase("id-ID");
                });
                di.tipe_pihak = knownVendor ? knownVendor.tipe : "Pemasok";
                rowChanged = true;
              }
              if (upd.harga !== undefined) {
                const nextHarga = toNum(upd.harga);
                if (nextHarga >= 0 && toNum(di.harga) !== nextHarga) {
                  di.harga = nextHarga;
                  di.total = toNum(di.qty) * nextHarga;
                  const nextAssetTag = getAssetIdentity(itemObj.akun, nextHarga);
                  if (nextAssetTag) di.asset_type = nextAssetTag;
                  priceChangedItems.add(itemObj);
                  priceChangedRows++;
                  rowChanged = true;
                }
              }
              if (upd.purchasing_marked !== undefined) {
                const nextMark = !!upd.purchasing_marked;
                if (!!di.purchasing_marked !== nextMark) {
                  di.purchasing_marked = nextMark;
                  if (nextMark) markedRows++;
                  rowChanged = true;
                }
              }
              if (upd.purchasing_status !== undefined) {
                const nextStatus = String(upd.purchasing_status || "").trim();
                if (String(di.purchasing_status || "") !== nextStatus) {
                  di.purchasing_status = nextStatus;
                  if (nextStatus) markedRows++;
                  rowChanged = true;
                }
              }
              if (upd.purchasing_note !== undefined) {
                const nextNote = String(upd.purchasing_note || "").trim();
                if (String(di.purchasing_note || "") !== nextNote) {
                  di.purchasing_note = nextNote;
                  rowChanged = true;
                }
              }

              if (rowChanged) {
                updatedDetailRows++;
                subChanged = true;
              }
            });
          });

          priceChangedItems.forEach(function (itemObj) {
            if (Array.isArray(itemObj.detail_items) && itemObj.detail_items.length > 0) {
              MONTH_KEYS.forEach(function (mk) { itemObj[mk] = 0; });
              itemObj.detail_items.forEach(function (di) {
                const lineTotal = toNum(di.qty) * toNum(di.harga);
                di.total = lineTotal;
                if (di.bulan === "setiap_bulan") {
                  MONTH_KEYS.forEach(function (mk) { itemObj[mk] += lineTotal; });
                } else if (MONTH_KEYS.includes(di.bulan)) {
                  itemObj[di.bulan] += lineTotal;
                } else {
                  itemObj.jan += lineTotal;
                }
              });
              itemObj.total = MONTH_KEYS.reduce(function (s, mk) { return s + toNum(itemObj[mk]); }, 0);
            }
          });

          if (subChanged) {
            cloneSub.total_tahunan = (cloneSub.items || []).reduce(function (s, it) {
              return s + (it.skipped ? 0 : toNum(it.total));
            }, 0);
            cloneSub.updated_at = new Date().toISOString();
            beforeSnapshots.push(JSON.parse(JSON.stringify(origSub)));
            updatedRecords.push(cloneSub);
          }
        });

        if (updatedRecords.length === 0) {
          res.writeHead(200, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: true, unchanged: true, updated_submissions: 0, updated_detail_rows: 0 }));
          return;
        }

        const nowIso = new Date().toISOString();
        const summary = {
          updated_submissions: updatedRecords.length,
          updated_detail_rows: updatedDetailRows,
          price_changed_rows: priceChangedRows,
          vendor_changed_rows: vendorChangedRows,
          marked_rows: markedRows
        };
        const audit = {
          id: Date.now().toString(36) + Math.random().toString(36).slice(2, 8),
          created_at: nowIso,
          undone_at: null,
          summary: summary,
          before: beforeSnapshots
        };

        if (db.isRemote) {
          await db.upsertSubmissions(updatedRecords, "id");
          await db.insertAudit(AUDIT_TABLES.purchasing, audit);
          dbCacheTimestamps.submissions = Date.now();
          dbCacheTimestamps.audits = Date.now();
        }

        updatedRecords.forEach(function (rec) {
          const idx = submissions.findIndex(function (s) { return s.id === rec.id; });
          if (idx >= 0) submissions[idx] = rec;
        });
        purchasingAudit.unshift(audit);
        if (!db.isRemote) {
          saveSubmissions();
          savePurchasingAudit();
        }

        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify(Object.assign({
          ok: true,
          audit_id: audit.id,
          updated_record_ids: updatedRecords.map(function (r) { return r.id; })
        }, summary)));
      } catch (e) {
        res.writeHead(500, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: e.message }));
      }
    });
    return;
  }

  if (url === "/api/submissions/purchasing-undo" && req.method === "POST") {
    let body = "";
    req.on("data", function (c) { body += c; });
    req.on("end", async function () {
      try {
        const d = JSON.parse(body || "{}");
        const auditId = String(d.audit_id || "").trim();
        const entry = purchasingAudit.find(function (a) { return a.id === auditId; });
        if (!entry) {
          res.writeHead(404, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ error: "Riwayat update purchasing tidak ditemukan." }));
          return;
        }
        if (entry.undone_at) {
          res.writeHead(400, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ error: "Update purchasing ini sudah pernah dibatalkan." }));
          return;
        }
        const beforeList = Array.isArray(entry.before) ? entry.before : [];
        const nowIso = new Date().toISOString();

        if (db.isRemote) {
          await db.upsertSubmissions(beforeList, "id");
          await db.markAuditUndone(AUDIT_TABLES.purchasing, auditId, nowIso);
          dbCacheTimestamps.submissions = Date.now();
          dbCacheTimestamps.audits = Date.now();
        }

        beforeList.forEach(function (rec) {
          const idx = submissions.findIndex(function (s) { return s.id === rec.id; });
          if (idx >= 0) submissions[idx] = rec;
        });
        entry.undone_at = nowIso;
        if (!db.isRemote) {
          saveSubmissions();
          savePurchasingAudit();
        }

        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ ok: true, restored_submissions: beforeList.length }));
      } catch (e) {
        res.writeHead(500, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: e.message }));
      }
    });
    return;
  }

  // Helper bersama update Nomor Sumber berdasarkan ID Budget (mencegah salah sasaran)
  async function processNoSumberUpdates(rawUpdates, mode, sourceLabel) {
    const mapByBudgetId = new Map();
    buildExistingBudgetIdSet();
    const usedIds = new Set();
    let backfilled = false;
    submissions.forEach(function (sub) {
      const r = ensureBudgetIdsOnSubmission(sub, usedIds);
      if (r.changed) backfilled = true;
      (sub.items || []).forEach(function (it) {
        if (it.skipped || !Array.isArray(it.detail_items)) return;
        it.detail_items.forEach(function (di, idx) {
          const bid = String(di && di.budget_id || "").trim();
          if (bid) mapByBudgetId.set(bid.toUpperCase(), { sub: sub, it: it, di: di, idx: idx });
        });
      });
    });
    if (backfilled && !db.isRemote) saveSubmissions();

    const dedupMap = new Map();
    const notFoundIds = [];
    const invalidRows = [];
    (Array.isArray(rawUpdates) ? rawUpdates : []).forEach(function (u) {
      const rawBid = String(u && u.budget_id || "").trim();
      if (!rawBid || rawBid === "-" || /^DEP-/i.test(rawBid)) {
        if (rawBid && /^DEP-/i.test(rawBid)) invalidRows.push(rawBid + " (Depresiasi otomatis)");
        return;
      }
      dedupMap.set(rawBid.toUpperCase(), {
        budget_id: rawBid,
        no_sumber: String(u && u.no_sumber !== undefined ? u.no_sumber : "").trim()
      });
    });

    const previewRows = [];
    const matchedEntries = [];
    let changedCount = 0;
    let unchangedCount = 0;

    dedupMap.forEach(function (reqItem, keyUpper) {
      const target = mapByBudgetId.get(keyUpper);
      if (!target) {
        notFoundIds.push(reqItem.budget_id);
        return;
      }
      const prevSrc = String(target.di.no_sumber || "").trim();
      const nextSrc = reqItem.no_sumber;
      const changed = prevSrc !== nextSrc;
      if (changed) changedCount++;
      else unchangedCount++;

      previewRows.push({
        budget_id: target.di.budget_id,
        departemen: target.sub.departemen,
        proyek: target.sub.proyek || "-",
        akun: target.it.akun,
        nama: target.di.nama || target.it.akun || "-",
        keterangan: target.di.keterangan || "",
        bulan: target.di.bulan || "jan",
        bulan_angka: getMonthNumberStr(target.di.bulan) || "01",
        qty: toNum(target.di.qty),
        satuan: target.di.satuan || "UNIT",
        harga: toNum(target.di.harga),
        total: toNum(target.di.total) || (toNum(target.di.qty) * toNum(target.di.harga)),
        no_sumber_lama: prevSrc,
        no_sumber_baru: nextSrc,
        changed: changed
      });
      if (changed) {
        matchedEntries.push({ subId: target.sub.id, akun: target.it.akun, idx: target.idx, no_sumber: nextSrc });
      }
    });

    const summary = {
      source: sourceLabel || "Manual / Excel",
      total_submitted: dedupMap.size,
      matched_count: previewRows.length,
      changed_count: changedCount,
      unchanged_count: unchangedCount,
      not_found_count: notFoundIds.length
    };

    if (mode !== "apply") {
      return Object.assign({ ok: true, mode: "preview", not_found_ids: notFoundIds, invalid_rows: invalidRows, preview_rows: previewRows }, summary);
    }

    if (matchedEntries.length === 0) {
      return Object.assign({ ok: true, mode: "apply", unchanged: true, not_found_ids: notFoundIds, invalid_rows: invalidRows, preview_rows: previewRows }, summary);
    }

    const bySubId = new Map();
    matchedEntries.forEach(function (me) {
      if (!bySubId.has(me.subId)) bySubId.set(me.subId, []);
      bySubId.get(me.subId).push(me);
    });

    const nowIso = new Date().toISOString();
    const beforeSnapshots = [];
    const updatedRecords = [];
    bySubId.forEach(function (list, subId) {
      const orig = submissions.find(function (s) { return s.id === subId; });
      if (!orig) return;
      const clone = JSON.parse(JSON.stringify(orig));
      let touched = false;
      list.forEach(function (me) {
        const itObj = (clone.items || []).find(function (it) { return it.akun === me.akun; });
        if (!itObj || !Array.isArray(itObj.detail_items) || !itObj.detail_items[me.idx]) return;
        itObj.detail_items[me.idx].no_sumber = me.no_sumber;
        touched = true;
      });
      if (touched) {
        clone.updated_at = nowIso;
        beforeSnapshots.push(JSON.parse(JSON.stringify(orig)));
        updatedRecords.push(clone);
      }
    });

    const audit = {
      id: Date.now().toString(36) + Math.random().toString(36).slice(2, 8),
      created_at: nowIso,
      undone_at: null,
      summary: summary,
      before: beforeSnapshots
    };

    if (db.isRemote) {
      await db.upsertSubmissions(updatedRecords, "id");
      await db.insertAudit(AUDIT_TABLES.no_sumber, audit);
      dbCacheTimestamps.submissions = Date.now();
      dbCacheTimestamps.audits = Date.now();
    }
    updatedRecords.forEach(function (rec) {
      const idx = submissions.findIndex(function (s) { return s.id === rec.id; });
      if (idx >= 0) submissions[idx] = rec;
    });
    noSumberAudit.unshift(audit);
    if (!db.isRemote) {
      saveSubmissions();
      saveNoSumberAudit();
    }

    return Object.assign({
      ok: true,
      mode: "apply",
      audit_id: audit.id,
      updated_submissions: updatedRecords.length,
      not_found_ids: notFoundIds,
      invalid_rows: invalidRows,
      preview_rows: previewRows
    }, summary);
  }

  // --- API: Riwayat & Undo Update Nomor Sumber Realisasi ---
  if (url === "/api/submissions/no-sumber-history" && req.method === "GET") {
    const list = noSumberAudit.map(function (entry) {
      return {
        id: entry.id,
        created_at: entry.created_at,
        undone_at: entry.undone_at || null,
        summary: entry.summary || {}
      };
    });
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ history: list }));
    return;
  }

  // --- API: Update Nomor Sumber berdasarkan ID Budget (Manual, Massal, atau Paste) ---
  if (url === "/api/submissions/no-sumber-update" && req.method === "POST") {
    let body = "";
    req.on("data", function (c) { body += c; });
    req.on("end", async function () {
      try {
        const d = JSON.parse(body || "{}");
        const mode = d.mode === "preview" ? "preview" : "apply";
        const updates = Array.isArray(d.updates) ? d.updates : [];
        if (updates.length === 0) {
          res.writeHead(400, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ error: "Tidak ada baris ID Budget & Nomor Sumber yang dikirim." }));
          return;
        }
        const result = await processNoSumberUpdates(updates, mode, d.source || "Input Langsung / Paste");
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify(result));
      } catch (e) {
        res.writeHead(500, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: e.message }));
      }
    });
    return;
  }

  // --- API: Upload Excel Resume (Export Excel / Rekap / 2-Kolom ID Budget + Nomor Sumber) ---
  if (url === "/api/submissions/no-sumber-import-excel" && req.method === "POST") {
    let body = "";
    req.on("data", function (c) { body += c; });
    req.on("end", async function () {
      try {
        const d = JSON.parse(body || "{}");
        const mode = d.mode === "apply" ? "apply" : "preview";
        const fileBase64 = String(d.file_base64 || "").trim();
        if (!fileBase64) {
          res.writeHead(400, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ error: "File Excel (.xlsx) wajib dipilih." }));
          return;
        }
        const workbook = new ExcelJS.Workbook();
        await workbook.xlsx.load(Buffer.from(fileBase64, "base64"));

        const extractCellStr = function (raw) {
          if (raw === null || raw === undefined) return "";
          if (typeof raw === "object") {
            if (raw.error) return "";
            if (raw.result !== undefined) return extractCellStr(raw.result);
            if (Array.isArray(raw.richText)) return raw.richText.map(function (t) { return t.text || ""; }).join("");
            if (raw.text !== undefined) return String(raw.text || "");
          }
          return String(raw);
        };

        const extractedUpdates = [];
        let scannedSheetName = "";

        workbook.worksheets.forEach(function (ws) {
          let hdrRowNum = 0;
          let colId = 0;
          let colSrc = 0;
          const scanRows = Math.min(10, ws.rowCount || 10);
          for (let r = 1; r <= scanRows; r++) {
            const row = ws.getRow(r);
            let foundId = 0;
            let foundSrc = 0;
            row.eachCell(function (cell, cIdx) {
              const h = extractCellStr(cell.value).trim().toLocaleLowerCase("id-ID");
              if (h === "id budget" || h === "id_budget" || h === "budget id") foundId = cIdx;
              if (h === "nomor sumber" || h === "no. sumber" || h === "no sumber" || h === "no_sumber" || h === "source no") foundSrc = cIdx;
            });
            if (foundId && foundSrc) {
              hdrRowNum = r;
              colId = foundId;
              colSrc = foundSrc;
              break;
            }
          }
          if (!hdrRowNum) return;
          if (!scannedSheetName) scannedSheetName = ws.name;
          ws.eachRow(function (row, rNum) {
            if (rNum <= hdrRowNum) return;
            const bid = extractCellStr(row.getCell(colId).value).trim();
            const src = extractCellStr(row.getCell(colSrc).value).trim();
            if (!bid || /^(total|grand total|id budget)\b/i.test(bid)) return;
            if (!src && mode === "preview") return;
            if (src) extractedUpdates.push({ budget_id: bid, no_sumber: src });
          });
        });

        if (!scannedSheetName) {
          res.writeHead(400, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ error: "Tidak ditemukan sheet dengan kolom 'ID Budget' dan 'Nomor Sumber' di file Excel ini." }));
          return;
        }
        if (extractedUpdates.length === 0) {
          res.writeHead(400, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ error: "Kolom 'Nomor Sumber' masih kosong pada semua baris yang memiliki 'ID Budget'." }));
          return;
        }

        const result = await processNoSumberUpdates(extractedUpdates, mode, "Upload Excel (" + scannedSheetName + ")");
        result.sheet_name = scannedSheetName;
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify(result));
      } catch (e) {
        res.writeHead(400, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: "Gagal membaca file Excel: " + e.message }));
      }
    });
    return;
  }

  // --- API: Undo Update Nomor Sumber ---
  if (url === "/api/submissions/no-sumber-undo" && req.method === "POST") {
    let body = "";
    req.on("data", function (c) { body += c; });
    req.on("end", async function () {
      try {
        const d = JSON.parse(body || "{}");
        const auditId = String(d.audit_id || "").trim();
        const entry = noSumberAudit.find(function (a) { return a.id === auditId; });
        if (!entry) {
          res.writeHead(404, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ error: "Riwayat update Nomor Sumber tidak ditemukan." }));
          return;
        }
        if (entry.undone_at) {
          res.writeHead(400, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ error: "Update Nomor Sumber ini sudah pernah dibatalkan." }));
          return;
        }
        const beforeList = Array.isArray(entry.before) ? entry.before : [];
        const nowIso = new Date().toISOString();

        if (db.isRemote) {
          await db.upsertSubmissions(beforeList, "id");
          await db.markAuditUndone(AUDIT_TABLES.no_sumber, auditId, nowIso);
          dbCacheTimestamps.submissions = Date.now();
          dbCacheTimestamps.audits = Date.now();
        }

        beforeList.forEach(function (rec) {
          const idx = submissions.findIndex(function (s) { return s.id === rec.id; });
          if (idx >= 0) submissions[idx] = rec;
        });
        entry.undone_at = nowIso;
        if (!db.isRemote) {
          saveSubmissions();
          saveNoSumberAudit();
        }

        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ ok: true, restored_submissions: beforeList.length }));
      } catch (e) {
        res.writeHead(500, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: e.message }));
      }
    });
    return;
  }

  // --- API: riwayat sinkronisasi GL massal ---
  if (url === "/api/submissions/sync-gl-history" && req.method === "GET") {
    const list = glSyncAudit.map(function (entry) {
      return {
        id: entry.id,
        created_at: entry.created_at,
        undone_at: entry.undone_at || null,
        summary: entry.summary || {}
      };
    });
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ history: list }));
    return;
  }

  // --- API: lengkapi / sesuaikan kolom No. Akun, Tipe Akun, Pelanggan/Pemasok pada data pengisian yg sudah ada ---
  if (url === "/api/submissions/sync-gl-fields" && req.method === "POST") {
    let body = "";
    req.on("data", function (c) { body += c; });
    req.on("end", async function () {
      try {
        const d = JSON.parse(body || "{}");
        const mode = d.mode === "apply" ? "apply" : "preview";
        const overrideExisting = !!d.override_existing;
        const detectVendors = d.detect_vendors !== false;
        const fillDefaultTipePihak = String(d.fill_default_tipe_pihak || "").trim();
        const customBindings = d.custom_bindings && typeof d.custom_bindings === "object" ? d.custom_bindings : null;

        if (customBindings && mode === "apply") {
          if (!settings.custom_gl_map || typeof settings.custom_gl_map !== "object") settings.custom_gl_map = {};
          Object.entries(customBindings).forEach(function (entry) {
            const akun = String(entry[0] || "").trim();
            const val = entry[1] || {};
            if (!akun) return;
            const noA = String(val.no_akun || "").trim();
            const tiA = String(val.tipe_akun || "").trim();
            if (noA || tiA) {
              settings.custom_gl_map[akun] = { nama: akun, no_akun: noA, tipe_akun: tiA };
            }
          });
        }

        const resolvedMaster = getResolvedGlPayload();
        const glLookup = new Map();
        resolvedMaster.accounts.forEach(function (acc) {
          glLookup.set(String(acc.nama || "").trim().toLocaleLowerCase("id-ID"), acc);
        });
        if (customBindings && mode === "preview") {
          Object.entries(customBindings).forEach(function (entry) {
            const akun = String(entry[0] || "").trim();
            const val = entry[1] || {};
            if (!akun) return;
            const cur = glLookup.get(akun.toLocaleLowerCase("id-ID")) || { nama: akun, no_akun: "", tipe_akun: "" };
            glLookup.set(akun.toLocaleLowerCase("id-ID"), {
              nama: cur.nama,
              no_akun: String(val.no_akun || cur.no_akun || "").trim(),
              tipe_akun: String(val.tipe_akun || cur.tipe_akun || "").trim()
            });
          });
        }

        const vendorMatchers = resolvedMaster.pihak_list
          .filter(function (p) { return p.nama && p.nama.length >= 4; })
          .map(function (p) {
            const shortTokens = p.nama.replace(/,?\s*\b(PT|CV|TBK|ID)\b\.?/gi, "").replace(/[^a-zA-Z0-9\s]/g, " ").replace(/\s+/g, " ").trim();
            const twoWords = shortTokens.split(" ").slice(0, 2).join(" ");
            return {
              nama: p.nama,
              tipe: p.tipe || "Pemasok",
              needleFull: p.nama.toLocaleLowerCase("id-ID"),
              needleCore: shortTokens.length >= 5 ? shortTokens.toLocaleLowerCase("id-ID") : "",
              needlePrefix: twoWords.length >= 10 ? twoWords.toLocaleLowerCase("id-ID") : ""
            };
          });

        const updatedRecords = [];
        const beforeSnapshots = [];
        const unmappedAccountsMap = new Map();
        let totalActiveItems = 0;
        let totalDetailRows = 0;
        let updatedDetailRows = 0;
        let updatedItemRows = 0;
        let detectedVendorCount = 0;

        submissions.forEach(function (origSub) {
          const cloneSub = JSON.parse(JSON.stringify(origSub));
          let subChanged = false;

          (cloneSub.items || []).forEach(function (it) {
            const baseGl = glLookup.get(String(it.akun || "").trim().toLocaleLowerCase("id-ID")) || resolveAccountGl(it.akun, cloneSub.departemen);
            const targetNo = String(baseGl.no_akun || "").trim();
            const targetTipe = getDeptSpecificTipeAkun(it.akun, cloneSub.departemen, String(baseGl.tipe_akun || "").trim());
            const isPeralatanKerja = isBiayaPeralatanKerjaAccount(it.akun);

            if (!it.skipped) {
              totalActiveItems++;
              if (!targetNo) {
                const prev = unmappedAccountsMap.get(it.akun) || { akun: it.akun, tipe_akun: targetTipe, count: 0 };
                prev.count += (Array.isArray(it.detail_items) && it.detail_items.length > 0) ? it.detail_items.length : 1;
                unmappedAccountsMap.set(it.akun, prev);
              }
            }

            let itemChanged = false;
            if ((overrideExisting || !String(it.no_akun || "").trim()) && targetNo && it.no_akun !== targetNo) {
              it.no_akun = targetNo;
              itemChanged = true;
            }
            const curItTipe = String(it.tipe_akun || "").trim();
            const shouldForcePeralatanTipe = isPeralatanKerja && (!curItTipe || curItTipe === "Harga Pokok Penjualan" || curItTipe === "Beban");
            if ((overrideExisting || shouldForcePeralatanTipe || !curItTipe) && targetTipe && curItTipe !== targetTipe) {
              it.tipe_akun = targetTipe;
              itemChanged = true;
            }
            if (itemChanged) {
              updatedItemRows++;
              subChanged = true;
            }

            if (Array.isArray(it.detail_items)) {
              it.detail_items.forEach(function (di) {
                if (!it.skipped) totalDetailRows++;
                let diChanged = false;
                const prevNo = String(di.no_akun || "").trim();
                const prevTipe = String(di.tipe_akun || "").trim();
                const prevNamaPihak = String(di.nama_pihak || "").trim();
                const prevTipePihak = String(di.tipe_pihak || "").trim();

                if ((overrideExisting || !prevNo) && targetNo && prevNo !== targetNo) {
                  di.no_akun = targetNo;
                  diChanged = true;
                } else if (di.no_akun === undefined) {
                  di.no_akun = prevNo;
                }

                const shouldForceDiPeralatan = isPeralatanKerja && (!prevTipe || prevTipe === "Harga Pokok Penjualan" || prevTipe === "Beban");
                if ((overrideExisting || shouldForceDiPeralatan || !prevTipe) && targetTipe && prevTipe !== targetTipe) {
                  di.tipe_akun = targetTipe;
                  diChanged = true;
                } else if (di.tipe_akun === undefined) {
                  di.tipe_akun = prevTipe;
                }

                if (!prevNamaPihak && detectVendors) {
                  const hay = (String(di.nama || "") + " " + String(di.keterangan || "")).toLocaleLowerCase("id-ID");
                  const matchVendor = vendorMatchers.find(function (vm) {
                    return hay.includes(vm.needleFull) || (vm.needleCore && hay.includes(vm.needleCore)) || (vm.needlePrefix && hay.includes(vm.needlePrefix));
                  });
                  if (matchVendor) {
                    di.nama_pihak = matchVendor.nama;
                    if (!prevTipePihak) di.tipe_pihak = matchVendor.tipe;
                    detectedVendorCount++;
                    diChanged = true;
                  }
                }
                if (!String(di.tipe_pihak || "").trim() && fillDefaultTipePihak) {
                  di.tipe_pihak = fillDefaultTipePihak;
                  diChanged = true;
                }
                if (di.nama_pihak === undefined) di.nama_pihak = "";
                if (di.tipe_pihak === undefined) di.tipe_pihak = "";

                if (diChanged) {
                  updatedDetailRows++;
                  subChanged = true;
                }
              });
            }
          });

          if (subChanged) {
            cloneSub.updated_at = new Date().toISOString();
            beforeSnapshots.push(JSON.parse(JSON.stringify(origSub)));
            updatedRecords.push(cloneSub);
          }
        });

        const summary = {
          total_submissions: submissions.length,
          affected_submissions: updatedRecords.length,
          total_active_items: totalActiveItems,
          total_detail_rows: totalDetailRows,
          updated_item_rows: updatedItemRows,
          updated_detail_rows: updatedDetailRows,
          detected_vendors: detectedVendorCount,
          unmapped_accounts: Array.from(unmappedAccountsMap.values())
        };

        if (mode === "preview") {
          res.writeHead(200, { "Content-Type": "application/json" });
          res.end(JSON.stringify(Object.assign({ ok: true, mode: "preview" }, summary)));
          return;
        }

        if (customBindings) await saveSettings();
        if (updatedRecords.length === 0) {
          res.writeHead(200, { "Content-Type": "application/json" });
          res.end(JSON.stringify(Object.assign({ ok: true, mode: "apply", unchanged: true }, summary)));
          return;
        }

        const nowIso = new Date().toISOString();
        const audit = {
          id: Date.now().toString(36) + Math.random().toString(36).slice(2, 8),
          created_at: nowIso,
          undone_at: null,
          summary: summary,
          before: beforeSnapshots
        };

        if (db.isRemote) {
          await db.upsertSubmissions(updatedRecords, "id");
          await db.insertAudit(AUDIT_TABLES.gl_sync, audit);
          dbCacheTimestamps.submissions = Date.now();
          dbCacheTimestamps.audits = Date.now();
        }

        updatedRecords.forEach(function (rec) {
          const idx = submissions.findIndex(function (s) { return s.id === rec.id; });
          if (idx >= 0) submissions[idx] = rec;
        });
        glSyncAudit.unshift(audit);
        if (!db.isRemote) {
          saveSubmissions();
          saveGlSyncAudit();
        }

        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify(Object.assign({ ok: true, mode: "apply", audit_id: audit.id }, summary)));
      } catch (e) {
        res.writeHead(500, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: e.message }));
      }
    });
    return;
  }

  // --- API: undo sinkronisasi GL massal ---
  if (url === "/api/submissions/sync-gl-fields/undo" && req.method === "POST") {
    let body = "";
    req.on("data", function (c) { body += c; });
    req.on("end", async function () {
      try {
        const d = JSON.parse(body || "{}");
        const auditId = String(d.audit_id || "").trim();
        const audit = glSyncAudit.find(function (e) { return e.id === auditId; });
        if (!audit || audit.undone_at) {
          res.writeHead(404, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ error: "Riwayat sinkronisasi GL tidak ditemukan atau sudah dibatalkan." }));
          return;
        }
        const beforeList = Array.isArray(audit.before) ? audit.before : [];
        const undoneAt = new Date().toISOString();

        if (db.isRemote) {
          await db.upsertSubmissions(beforeList, "id");
          await db.markAuditUndone(AUDIT_TABLES.gl_sync, audit.id, undoneAt);
          dbCacheTimestamps.submissions = Date.now();
          dbCacheTimestamps.audits = Date.now();
        }

        beforeList.forEach(function (orig) {
          const idx = submissions.findIndex(function (s) { return s.id === orig.id; });
          if (idx >= 0) submissions[idx] = orig;
        });
        audit.undone_at = undoneAt;
        if (!db.isRemote) {
          saveSubmissions();
          saveGlSyncAudit();
        }

        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ ok: true, restored_submissions: beforeList.length }));
      } catch (e) {
        res.writeHead(500, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: e.message }));
      }
    });
    return;
  }

  // --- API: ringkasan konsolidasi ---
  if (url === "/api/summary" && req.method === "GET") {
    const byAkun = {};
    AKUN.forEach(function (a) {
      const gl = resolveAccountGl(a.nama);
      byAkun[a.nama] = { nama: a.nama, kategori: a.kategori || "Lainnya", no_akun: gl.no_akun || "", tipe_akun: gl.tipe_akun || "", _tipeSet: [], monthly: MONTH_KEYS.map(function () { return 0; }), total: 0, count: 0, detail_items: [] };
    });
    let purchaseGrandTotal = 0;
    const byDept = {};
    const byProyek = {};

    submissions.forEach(function (s) {
      s.items.forEach(function (it) {
        if (it.skipped) {
          // Akun skipped tidak dihitung dalam total budget
          return;
        }
        const gl = resolveAccountGl(it.akun, s.departemen);
        const effItemTipe = getDeptSpecificTipeAkun(it.akun, s.departemen, String(it.tipe_akun || gl.tipe_akun || "").trim());
        const effSummaryDept = resolveEffectiveDeptServer(s.departemen, true) || s.departemen;
        purchaseGrandTotal += it.total;
        byDept[effSummaryDept] = (byDept[effSummaryDept] || 0) + it.total;
        if (s.proyek) byProyek[s.proyek] = (byProyek[s.proyek] || 0) + it.total;
        if (!byAkun[it.akun]) {
          byAkun[it.akun] = { nama: it.akun, kategori: it.kategori || "Lainnya", no_akun: it.no_akun || gl.no_akun || "", tipe_akun: effItemTipe, _tipeSet: [], monthly: MONTH_KEYS.map(function () { return 0; }), total: 0, count: 0, detail_items: [] };
        }
        if (effItemTipe) byAkun[it.akun]._tipeSet.push(effItemTipe);
        MONTH_KEYS.forEach(function (k, i) { byAkun[it.akun].monthly[i] += it[k]; });
        byAkun[it.akun].total += it.total;
        byAkun[it.akun].count += 1;
        if (Array.isArray(it.detail_items)) {
          const taggedDetails = it.detail_items.map(function (di) {
            const copy = Object.assign({}, di);
            copy.budget_id = String(copy.budget_id || "-").trim() || "-";
            copy.no_sumber = String(copy.no_sumber || "").trim();
            copy.monthNum = getMonthNumberStr(copy.bulan) || "";
            copy.no_akun = String(copy.no_akun || it.no_akun || gl.no_akun || "").trim();
            copy.tipe_akun = getDeptSpecificTipeAkun(it.akun, s.departemen, String(copy.tipe_akun || effItemTipe || gl.tipe_akun || "").trim());
            const tag = getAssetIdentity(it.akun, copy.harga);
            if (tag) copy.asset_type = tag;
            return copy;
          });
          byAkun[it.akun].detail_items = byAkun[it.akun].detail_items.concat(taggedDetails);
        }
      });
    });

    Object.values(byAkun).forEach(function (acc) {
      if (Array.isArray(acc._tipeSet) && acc._tipeSet.length > 0) {
        acc.tipe_akun = Array.from(new Set(acc._tipeSet)).join(" / ");
      }
      delete acc._tipeSet;
    });

    const assetSummary = computeAssetAndDepreciationSummary(submissions);
    assetSummary.depreciation_accounts.forEach(function (depAcc) {
      byAkun[depAcc.nama] = {
        nama: depAcc.nama,
        source_akun: depAcc.source_akun,
        kategori: depAcc.kategori,
        no_akun: depAcc.no_akun,
        tipe_akun: depAcc.tipe_akun,
        is_auto_depreciation: true,
        asset_basis: depAcc.asset_basis,
        depreciation_years: depAcc.depreciation_years,
        monthly: depAcc.monthly.slice(),
        total: depAcc.total,
        count: depAcc.count,
        detail_items: depAcc.detail_items
      };
    });

    const cleanAssetBucket = function (b) {
      return {
        source_akun: b.source_akun,
        dep_akun: b.dep_akun,
        dep_no_akun: b.dep_no_akun,
        asset_total: b.asset_total,
        non_asset_total: b.non_asset_total,
        asset_count: b.asset_count,
        non_asset_count: b.non_asset_count,
        annual_dep: b.annual_dep,
        monthly_dep: b.monthly_dep
      };
    };

    const summary = {
      generated_at: new Date().toISOString(),
      total_submissions: submissions.length,
      purchase_grand_total: purchaseGrandTotal,
      depreciation_total: assetSummary.total_depreciation_annual,
      grand_total: purchaseGrandTotal + assetSummary.total_depreciation_annual,
      asset_summary: {
        asset_threshold: assetSummary.asset_threshold,
        depreciation_years: assetSummary.depreciation_years,
        peralatan_kerja: cleanAssetBucket(assetSummary.peralatan_kerja),
        perlengkapan_kantor: cleanAssetBucket(assetSummary.perlengkapan_kantor),
        total_asset: assetSummary.total_asset,
        total_non_asset: assetSummary.total_non_asset,
        total_depreciation_monthly: assetSummary.total_depreciation_monthly,
        total_depreciation_annual: assetSummary.total_depreciation_annual
      },
      months: MONTH_LABELS,
      month_keys: MONTH_KEYS,
      by_akun: Object.values(byAkun).sort(function (a, b) { return b.total - a.total; }),
      by_dept: Object.entries(byDept).map(function (e) { return { departemen: e[0], total: e[1] }; }).sort(function (a, b) { return b.total - a.total; }),
      by_proyek: Object.entries(byProyek).map(function (e) { return { proyek: e[0], total: e[1] }; }).sort(function (a, b) { return b.total - a.total; })
    };
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify(summary));
    return;
  }

  // --- API: data Generate PowerPoint per departemen (read-only) ---
  // Akun mengikuti dept_akun_map departemen terpilih; angka 2027 dari pengisian departemen tsb
  // (termasuk alias dept); referensi 2026 dari master data akun (bgt_ytd_2026 & actual Q1).
  if (url === "/api/ppt/department-data" && req.method === "GET") {
    const query = new URL(req.url, "http://localhost").searchParams;
    const departemen = String(query.get("departemen") || "").trim();
    if (!settings.departemen.includes(departemen)) {
      res.writeHead(400, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ error: "Departemen tidak terdaftar." }));
      return;
    }
    const akunMaster = {};
    AKUN.forEach(function (a) { akunMaster[a.nama] = a; });
    const deptAkunNames = Array.isArray(settings.dept_akun_map[departemen]) ? settings.dept_akun_map[departemen] : [];
    const sumArr = function (arr) { return (Array.isArray(arr) ? arr : []).reduce(function (s, v) { return s + toNum(v); }, 0); };
    const buildAkunInfo = function (nama) {
      const a = akunMaster[nama] || {};
      const gl = resolveAccountGl(nama, departemen);
      return {
        nama: nama,
        kategori: a.kategori || "Lainnya",
        no_akun: gl.no_akun || a.no_akun || "",
        tipe_akun: getDeptSpecificTipeAkun(nama, departemen, String(gl.tipe_akun || a.tipe_akun || "").trim()),
        budget_2026: toNum(a.bgt_ytd_2026),
        actual_q1_2026: sumArr(a.actual2026_q1),
        in_dept_map: deptAkunNames.includes(nama)
      };
    };
    const deptSubs = submissions.filter(function (s) {
      return s.departemen === departemen || resolveEffectiveDeptServer(s.departemen, true) === departemen;
    });
    const akunInfo = {};
    deptAkunNames.forEach(function (n) { akunInfo[n] = buildAkunInfo(n); });
    const subsOut = deptSubs.map(function (s) {
      const asset = computeAssetAndDepreciationSummary([s]);
      return {
        departemen_asli: s.departemen,
        proyek: s.proyek || "-",
        nama_pengisi: s.nama_pengisi || "",
        updated_at: s.updated_at || s.timestamp || "",
        asset: {
          peralatan_kerja: { asset_total: asset.peralatan_kerja.asset_total, non_asset_total: asset.peralatan_kerja.non_asset_total, asset_count: asset.peralatan_kerja.asset_count, dep_akun: asset.peralatan_kerja.dep_akun },
          perlengkapan_kantor: { asset_total: asset.perlengkapan_kantor.asset_total, non_asset_total: asset.perlengkapan_kantor.non_asset_total, asset_count: asset.perlengkapan_kantor.asset_count, dep_akun: asset.perlengkapan_kantor.dep_akun }
        },
        items: (s.items || []).map(function (it) {
          if (!akunInfo[it.akun]) akunInfo[it.akun] = buildAkunInfo(it.akun);
          return {
            akun: it.akun,
            skipped: !!it.skipped,
            monthly: MONTH_KEYS.map(function (k) { return it.skipped ? 0 : toNum(it[k]); }),
            total: it.skipped ? 0 : toNum(it.total),
            details: it.skipped ? [] : (Array.isArray(it.detail_items) ? it.detail_items : []).map(function (di) {
              const lineTotal = computeDetailLineTotalServer(di);
              const mult = di.bulan === "setiap_bulan" ? 12 : 1;
              return {
                nama: String(di.nama || "").trim(),
                keterangan: String(di.keterangan || "").trim(),
                qty: toNum(di.qty) * mult,
                satuan: String(di.satuan || "").trim(),
                harga: toNum(di.harga),
                bulan: di.bulan || "",
                total: lineTotal * mult,
                nama_pihak: String(di.nama_pihak || "").trim(),
                asset_type: getAssetIdentity(it.akun, di.harga) || ""
              };
            }).filter(function (d) { return d.nama || d.total > 0; })
          };
        })
      };
    });
    const activeProyek = (settings.active_combinations || [])
      .filter(function (c) { return c && c.dept === departemen; })
      .map(function (c) { return c.proyek; });
    const company = getCompanyInfo(req.user && req.user.company);
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify({
      generated_at: new Date().toISOString(),
      company: { code: company.code, name: company.name },
      departemen: departemen,
      months: MONTH_LABELS,
      proyek_list: Array.isArray(settings.dept_proyek_map[departemen]) ? settings.dept_proyek_map[departemen] : [],
      active_proyek: activeProyek,
      dept_akun: deptAkunNames,
      akun: Object.values(akunInfo),
      asset_threshold: getAssetThreshold(),
      depreciation_years: getDepreciationYears(),
      submissions: subsOut
    }));
    return;
  }

  // --- API: export CSV ---
  function expandItemDetailsForExport(it) {
    const out = [];
    const rawList = Array.isArray(it.detail_items) ? it.detail_items : [];
    rawList.forEach(function (di) {
      const qty = toNum(di.qty);
      const harga = toNum(di.harga);
      const total = computeDetailLineTotalServer(di);
      const nama = String(di.nama || "").trim();
      if (!nama && qty === 0 && harga === 0 && total === 0) return;
      if (di.bulan === "setiap_bulan") {
        MONTH_KEYS.forEach(function (mKey) {
          out.push(Object.assign({}, di, { bulan: mKey, qty: qty, harga: harga, total: total }));
        });
      } else {
        out.push(Object.assign({}, di, { bulan: di.bulan || "jan", qty: qty, harga: harga, total: total }));
      }
    });
    if (out.length === 0 && toNum(it.total) > 0) {
      MONTH_KEYS.forEach(function (mKey, idx) {
        const val = toNum(it[mKey]);
        if (val > 0) {
          out.push({
            budget_id: "-",
            no_sumber: "",
            nama: it.akun,
            keterangan: "Kebutuhan bulanan " + MONTH_LABELS[idx] + " 2027",
            qty: 1,
            satuan: "PAKET",
            harga: val,
            bulan: mKey,
            total: val
          });
        }
      });
    }
    return out;
  }

  // --- API: export CSV ---
  if (url === "/api/export.csv" && req.method === "GET") {
    const csvCell = function (val) {
      const s = String(val === null || val === undefined ? "" : val);
      return '"' + s.replace(/"/g, '""') + '"';
    };
    const lines = ["ID Budget,Departemen,Proyek,Pengisi,Bulan,No. Akun,Nomor Sumber,Nama Akun,Tipe Akun,Kategori,Identitas Asset,Nama Pelanggan/Pemasok,Nama Item,Keterangan,Qty,Satuan,Harga Satuan,Total"];
    submissions.forEach(function (s) {
      (s.items || []).forEach(function (it) {
        if (it.skipped) return;
        const gl = resolveAccountGl(it.akun, s.departemen);
        const expanded = expandItemDetailsForExport(it);
        expanded.forEach(function (di) {
          const effTipe = getDeptSpecificTipeAkun(it.akun, s.departemen, String(di.tipe_akun || it.tipe_akun || gl.tipe_akun || "").trim());
          const monthNum = getMonthNumberStr(di.bulan) || "01";
          const assetIdentity = getAssetIdentity(it.akun, di.harga) || "-";
          lines.push([
            String(di.budget_id || "-").trim() || "-",
            s.departemen || "-",
            s.proyek || "-",
            s.nama_pengisi || "-",
            monthNum,
            di.no_akun || it.no_akun || gl.no_akun || "",
            String(di.no_sumber || "").trim(),
            it.akun || "-",
            effTipe,
            it.kategori || "Lainnya",
            assetIdentity,
            di.nama_pihak || "",
            di.nama || it.akun || "-",
            di.keterangan || "",
            toNum(di.qty),
            di.satuan || "UNIT",
            toNum(di.harga),
            computeDetailLineTotalServer(di)
          ].map(csvCell).join(","));
        });
      });
    });
    res.writeHead(200, {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": "attachment; filename=ringkasan_budget_2027.csv"
    });
    res.end("\uFEFF" + lines.join("\n"));
    return;
  }

  // --- API: export Excel terformat ---
  if (url === "/api/export-excel" && req.method === "GET") {
    try {
      const query = new URL(req.url, "http://localhost").searchParams;
      const filterDept = String(query.get("dept") || "").trim();
      const rawDeptsParam = String(query.get("depts") || "").trim();
      const filterProyek = String(query.get("proyek") || "").trim();
      const mergeSameDept = query.get("merge_dept") !== "0";

      let selectedDeptsList = [];
      if (rawDeptsParam) {
        try {
          const parsed = JSON.parse(rawDeptsParam);
          if (Array.isArray(parsed)) {
            selectedDeptsList = parsed.map(function (x) { return String(x || "").trim(); }).filter(Boolean);
          }
        } catch (_e) {
          selectedDeptsList = rawDeptsParam.split(",").map(function (x) { return String(x || "").trim(); }).filter(Boolean);
        }
      }

      const filteredSubs = submissions.filter(function (s) {
        const rawD = String(s.departemen || "").trim();
        const effD = resolveEffectiveDeptServer(rawD, true);
        let okDept = true;
        if (selectedDeptsList.length > 0) {
          okDept = selectedDeptsList.some(function (d) {
            const dLow = d.toLowerCase();
            return rawD.toLowerCase() === dLow || (mergeSameDept && effD.toLowerCase() === dLow);
          });
        } else if (filterDept) {
          const fLow = filterDept.toLowerCase();
          okDept = rawD === filterDept || rawD.toLowerCase() === fLow || (mergeSameDept && effD.toLowerCase() === fLow);
        }
        const okProyek = !filterProyek || (s.proyek || "") === filterProyek;
        return okDept && okProyek;
      });

      const byAkun = {};
      AKUN.forEach(function (a) {
        const gl = resolveAccountGl(a.nama, filterDept);
        byAkun[a.nama] = { nama: a.nama, no_akun: gl.no_akun || "", tipe_akun: gl.tipe_akun || "", _tipeSet: [], kategori: a.kategori || "Lainnya", monthly: MONTH_KEYS.map(function () { return 0; }), total: 0, count: 0, itemRows: [] };
      });
      let purchaseGrandTotal = 0;
      const byDept = {};
      const byProyek = {};
      const flatPrRows = [];

      filteredSubs.forEach(function (s) {
        const exportDeptName = mergeSameDept
          ? (resolveEffectiveDeptServer(s.departemen, true) || s.departemen || "-")
          : (s.departemen || "-");
        (s.items || []).forEach(function (it) {
          if (it.skipped) return;
          const glDefault = resolveAccountGl(it.akun, s.departemen);
          const itemEffTipe = getDeptSpecificTipeAkun(it.akun, s.departemen, String(it.tipe_akun || glDefault.tipe_akun || "").trim());
          const itemTotal = toNum(it.total);
          purchaseGrandTotal += itemTotal;
          byDept[exportDeptName] = (byDept[exportDeptName] || 0) + itemTotal;
          if (s.proyek) byProyek[s.proyek] = (byProyek[s.proyek] || 0) + itemTotal;
          if (!byAkun[it.akun]) {
            byAkun[it.akun] = { nama: it.akun, no_akun: it.no_akun || glDefault.no_akun || "", tipe_akun: itemEffTipe, _tipeSet: [], kategori: it.kategori || "Lainnya", monthly: MONTH_KEYS.map(function () { return 0; }), total: 0, count: 0, itemRows: [] };
          }
          if (itemEffTipe) byAkun[it.akun]._tipeSet.push(itemEffTipe);
          MONTH_KEYS.forEach(function (k, i) { byAkun[it.akun].monthly[i] += toNum(it[k]); });
          byAkun[it.akun].total += itemTotal;
          byAkun[it.akun].count += 1;

          const expanded = expandItemDetailsForExport(it);
          expanded.forEach(function (di) {
            const mIdx = MONTH_KEYS.indexOf(di.bulan);
            const monthNum = mIdx >= 0 ? String(mIdx + 1).padStart(2, "0") : (getMonthNumberStr(di.bulan) || "01");
            const monthLabel = mIdx >= 0 ? MONTH_LABELS[mIdx] : (di.bulan || "-");
            const tglDibutuhkan = "2027-" + monthNum + "-01";
            const catatanParts = [];
            if (s.nama_pengisi) catatanParts.push("Pengisi: " + s.nama_pengisi);
            catatanParts.push("Bulan: " + monthNum + " (" + monthLabel + " 2027)");
            if (s.catatan) catatanParts.push(String(s.catatan).trim());
            const assetIdentity = getAssetIdentity(it.akun, di.harga);
            const rowEffTipe = getDeptSpecificTipeAkun(it.akun, s.departemen, String(di.tipe_akun || it.tipe_akun || glDefault.tipe_akun || "").trim());

            const rowObj = {
              budget_id: String(di.budget_id || "-").trim() || "-",
              departemen: exportDeptName,
              monthNum: monthNum,
              no_akun: String(di.no_akun || it.no_akun || glDefault.no_akun || "").trim(),
              no_sumber: String(di.no_sumber || "").trim(),
              akun: it.akun || "-",
              tipe_akun: rowEffTipe,
              asset_type: assetIdentity || "-",
              kategori: it.kategori || byAkun[it.akun].kategori || "Lainnya",
              proyek: s.proyek || "-",
              nama_pihak: String(di.nama_pihak || "").trim(),
              tipe_pihak: String(di.tipe_pihak || "").trim(),
              nama: di.nama || it.akun || "-",
              spesifikasi: String(di.keterangan || "").trim(),
              qty: toNum(di.qty),
              satuan: String(di.satuan || "UNIT").trim() || "UNIT",
              harga: toNum(di.harga),
              total: toNum(di.total) || (toNum(di.qty) * toNum(di.harga)),
              prioritas: di.prioritas ? String(di.prioritas) : "Normal",
              tanggal: tglDibutuhkan,
              status: di.purchasing_status ? String(di.purchasing_status) : (di.status ? String(di.status) : "Diajukan"),
              catatan: catatanParts.join(" | "),
              monthIdx: mIdx >= 0 ? mIdx : 99,
              monthLabel: monthLabel
            };
            byAkun[it.akun].itemRows.push(rowObj);
            flatPrRows.push(rowObj);
          });
        });
      });

      Object.values(byAkun).forEach(function (acc) {
        if (Array.isArray(acc._tipeSet) && acc._tipeSet.length > 0) {
          acc.tipe_akun = Array.from(new Set(acc._tipeSet)).join(" / ");
        }
        delete acc._tipeSet;
      });

      const assetSummary = computeAssetAndDepreciationSummary(filteredSubs);
      const depGrandTotal = assetSummary.total_depreciation_annual;
      const grandTotalWithDep = purchaseGrandTotal + depGrandTotal;

      assetSummary.depreciation_accounts.forEach(function (depAcc) {
        byAkun[depAcc.nama] = {
          nama: depAcc.nama,
          no_akun: depAcc.no_akun,
          tipe_akun: depAcc.tipe_akun,
          kategori: depAcc.kategori,
          is_auto_depreciation: true,
          source_akun: depAcc.source_akun,
          asset_basis: depAcc.asset_basis,
          monthly: depAcc.monthly.slice(),
          total: depAcc.total,
          count: depAcc.count,
          itemRows: depAcc.itemRows
        };
      });

      flatPrRows.sort(function (a, b) {
        return a.departemen.localeCompare(b.departemen)
          || a.akun.localeCompare(b.akun)
          || a.proyek.localeCompare(b.proyek)
          || (a.monthIdx - b.monthIdx)
          || a.nama.localeCompare(b.nama);
      });

      const summary = {
        generated_at: new Date().toISOString(),
        total_submissions: filteredSubs.length,
        purchase_grand_total: purchaseGrandTotal,
        depreciation_total: depGrandTotal,
        grand_total: grandTotalWithDep,
        by_akun: Object.values(byAkun).sort(function (a, b) { return b.total - a.total; }),
        by_dept: Object.entries(byDept).map(function (e) { return { departemen: e[0], total: e[1] }; }).sort(function (a, b) { return b.total - a.total; }),
        by_proyek: Object.entries(byProyek).map(function (e) { return { proyek: e[0], total: e[1] }; }).sort(function (a, b) { return b.total - a.total; })
      };

      const workbook = new ExcelJS.Workbook();
      workbook.creator = getCompanyInfo().name;
      workbook.title = "Ringkasan Kebutuhan Budget 2027";
      workbook.description = "Export dari Aplikasi Kuesioner Budget 2027";

      // Gaya konsisten & rapih
      const tealHeaderFill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF0F766E" } };
      const tealZebraFill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFF0FDFA" } };
      const navyHeaderFill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF1F4E79" } };
      const navyDarkFill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF1E3A8A" } };
      const infoBannerFill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFEFF6FF" } };
      const groupFill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFDDE7F0" } };
      const subtotalFill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFE2E8F0" } };
      const assetHighlightFill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFF3E8FF" } };
      const zebraFill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFF8FAFC" } };
      const whiteFill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFFFFFFF" } };

      const headerFont = { name: "Calibri", bold: true, color: { argb: "FFFFFFFF" }, size: 11 };
      const titleFont = { name: "Calibri", bold: true, color: { argb: "FFFFFFFF" }, size: 13 };
      const infoFont = { name: "Calibri", bold: false, color: { argb: "FF1E3A8A" }, size: 10 };
      const groupFont = { name: "Calibri", bold: true, color: { argb: "FF1E3A8A" }, size: 10 };
      const subtotalFont = { name: "Calibri", bold: true, color: { argb: "FF0F172A" }, size: 10 };
      const dataFont = { name: "Calibri", color: { argb: "FF0F172A" }, size: 10 };

      const thinBorder = {
        top: { style: "thin", color: { argb: "FFCBD5E1" } },
        bottom: { style: "thin", color: { argb: "FFCBD5E1" } },
        left: { style: "thin", color: { argb: "FFCBD5E1" } },
        right: { style: "thin", color: { argb: "FFCBD5E1" } }
      };
      const groupBorder = {
        top: { style: "medium", color: { argb: "FF1E3A8A" } },
        bottom: { style: "thin", color: { argb: "FF94A3B8" } },
        left: { style: "thin", color: { argb: "FFCBD5E1" } },
        right: { style: "thin", color: { argb: "FFCBD5E1" } }
      };
      const totalBorder = {
        top: { style: "medium", color: { argb: "FF1E3A8A" } },
        bottom: { style: "double", color: { argb: "FF1E3A8A" } },
        left: { style: "thin", color: { argb: "FFCBD5E1" } },
        right: { style: "thin", color: { argb: "FFCBD5E1" } }
      };
      const numFmtInt = "#,##0";
      function getQtyNumFmt(v) { return Number.isInteger(Number(v) || 0) ? "#,##0" : "#,##0.00"; }
      const rupiahFmt = '"Rp "#,##0';

      function styleRowCells(row, colCount, opts) {
        for (var c = 1; c <= colCount; c++) {
          var cell = row.getCell(c);
          if (opts.fill) cell.fill = opts.fill;
          if (opts.font) cell.font = opts.font;
          if (opts.border) cell.border = opts.border;
          if (opts.alignment) cell.alignment = Object.assign({}, cell.alignment || {}, opts.alignment);
        }
      }

      // ---------- Sheet 1: Rekap Kebutuhan Item (20 kolom: ID Budget, Bulan 01..12, Nomor Sumber sebelum Nama Akun + Panel Asset & Depresiasi) ----------
      const wsPr = workbook.addWorksheet("Rekap Kebutuhan Item", {
        pageSetup: { orientation: "landscape", fitToPage: true, fitToWidth: 1, fitToHeight: 0 }
      });
      wsPr.columns = [
        { header: "ID Budget", key: "budget_id", width: 15 },
        { header: "Departemen", key: "departemen", width: 15 },
        { header: "Bulan", key: "monthNum", width: 9 },
        { header: "No. Akun", key: "no_akun", width: 16 },
        { header: "Nomor Sumber", key: "no_sumber", width: 18 },
        { header: "Nama Akun", key: "akun", width: 28 },
        { header: "Tipe Akun", key: "tipe_akun", width: 20 },
        { header: "Identitas Asset", key: "asset_type", width: 15 },
        { header: "Nama Proyek UP", key: "proyek", width: 20 },
        { header: "Nama Pelanggan/Pemasok", key: "nama_pihak", width: 26 },
        { header: "Kebutuhan / Nama Barang", key: "nama", width: 32 },
        { header: "Spesifikasi / Alasan", key: "spesifikasi", width: 32 },
        { header: "Jumlah", key: "qty", width: 11 },
        { header: "Satuan", key: "satuan", width: 12 },
        { header: "Estimasi Harga Satuan (Rp)", key: "harga", width: 22 },
        { header: "Prioritas", key: "prioritas", width: 12 },
        { header: "Tanggal Dibutuhkan (YYYY-MM-DD)", key: "tanggal", width: 26 },
        { header: "Status", key: "status", width: 13 },
        { header: "Catatan Analisa", key: "catatan", width: 34 },
        { header: "Total Harga (Rp)", key: "total", width: 22 }
      ];
      const prHeaderRow = wsPr.getRow(1);
      prHeaderRow.height = 30;
      styleRowCells(prHeaderRow, 20, {
        fill: tealHeaderFill,
        font: headerFont,
        border: {
          top: { style: "thin", color: { argb: "FF0D9488" } },
          bottom: { style: "medium", color: { argb: "FF0D9488" } },
          left: { style: "thin", color: { argb: "FF14B8A6" } },
          right: { style: "thin", color: { argb: "FF14B8A6" } }
        },
        alignment: { vertical: "middle", horizontal: "center", wrapText: true }
      });
      wsPr.views = [{ state: "frozen", ySplit: 1 }];

      let prRowIdx = 2;
      flatPrRows.forEach(function (item, idx) {
        const r = wsPr.getRow(prRowIdx);
        r.getCell(1).value = item.budget_id || "-";
        r.getCell(2).value = item.departemen;
        r.getCell(3).value = String(item.monthNum || "01");
        r.getCell(4).value = item.no_akun || "-";
        r.getCell(5).value = item.no_sumber || "";
        r.getCell(6).value = item.akun;
        r.getCell(7).value = item.tipe_akun || "-";
        r.getCell(8).value = item.asset_type || "-";
        r.getCell(9).value = item.proyek;
        r.getCell(10).value = item.nama_pihak || "-";
        r.getCell(11).value = item.nama;
        r.getCell(12).value = item.spesifikasi;
        r.getCell(13).value = item.qty;
        r.getCell(14).value = item.satuan;
        r.getCell(15).value = item.harga;
        r.getCell(16).value = item.prioritas;
        r.getCell(17).value = item.tanggal;
        r.getCell(18).value = item.status;
        r.getCell(19).value = item.catatan;
        r.getCell(20).value = Math.abs((item.qty * item.harga) - item.total) < 0.01
          ? { formula: "M" + prRowIdx + "*O" + prRowIdx, result: item.total }
          : item.total;

        styleRowCells(r, 20, {
          fill: idx % 2 === 1 ? tealZebraFill : whiteFill,
          font: dataFont,
          border: thinBorder,
          alignment: { vertical: "middle", wrapText: true }
        });
        if (item.asset_type === "Asset") {
          r.getCell(8).fill = assetHighlightFill;
          r.getCell(8).font = { name: "Calibri", bold: true, color: { argb: "FF6B21A8" }, size: 10 };
        }
        r.getCell(1).alignment = { vertical: "middle", horizontal: "center" };
        r.getCell(1).font = { name: "Calibri", bold: true, color: { argb: "FF1E3A8A" }, size: 10 };
        r.getCell(2).alignment = { vertical: "middle", horizontal: "center" };
        r.getCell(3).alignment = { vertical: "middle", horizontal: "center" };
        r.getCell(3).numFmt = "@";
        r.getCell(4).alignment = { vertical: "middle", horizontal: "center" };
        r.getCell(5).alignment = { vertical: "middle", horizontal: "center" };
        r.getCell(7).alignment = { vertical: "middle", horizontal: "center" };
        r.getCell(8).alignment = { vertical: "middle", horizontal: "center" };
        r.getCell(13).alignment = { vertical: "middle", horizontal: "right" };
        r.getCell(13).numFmt = getQtyNumFmt(item.qty);
        r.getCell(14).alignment = { vertical: "middle", horizontal: "center" };
        r.getCell(15).alignment = { vertical: "middle", horizontal: "right" };
        r.getCell(15).numFmt = numFmtInt;
        r.getCell(16).alignment = { vertical: "middle", horizontal: "center" };
        r.getCell(17).alignment = { vertical: "middle", horizontal: "center" };
        r.getCell(18).alignment = { vertical: "middle", horizontal: "center" };
        r.getCell(20).alignment = { vertical: "middle", horizontal: "right" };
        r.getCell(20).numFmt = rupiahFmt;
        r.getCell(20).font = { name: "Calibri", bold: true, color: { argb: "FF0F172A" }, size: 10 };
        r.height = 20;
        prRowIdx++;
      });
      const lastPrRow = Math.max(1, prRowIdx - 1);
      wsPr.autoFilter = { from: "A1", to: "T" + lastPrRow };

      // Baris SUM di paling bawah Kolom T
      const prGrandRow = wsPr.getRow(lastPrRow + 1);
      prGrandRow.getCell(1).value = "TOTAL ITEM PEMBELIAN (Jumlah x Harga Satuan)";
      prGrandRow.getCell(19).value = "TOTAL PERKALIAN (Qty x Harga) ->";
      prGrandRow.getCell(20).value = lastPrRow >= 2
        ? { formula: "SUM(T2:T" + lastPrRow + ")", result: purchaseGrandTotal }
        : 0;
      prGrandRow.height = 24;
      styleRowCells(prGrandRow, 20, {
        fill: navyDarkFill,
        font: headerFont,
        border: totalBorder,
        alignment: { vertical: "middle" }
      });
      prGrandRow.getCell(19).alignment = { vertical: "middle", horizontal: "right" };
      prGrandRow.getCell(20).alignment = { vertical: "middle", horizontal: "right" };
      prGrandRow.getCell(20).numFmt = rupiahFmt;

      // Panel Ringkasan di Kolom V (Pembelian, Asset, Depresiasi Otomatis, & Grand Total)
      wsPr.getColumn(21).width = 3;
      wsPr.getColumn(22).width = 36;
      const setPanelBox = function (rowHeader, rowVal, titleText, valObj) {
        const cHdr = wsPr.getCell("V" + rowHeader);
        cHdr.value = titleText;
        cHdr.fill = navyDarkFill;
        cHdr.font = headerFont;
        cHdr.border = thinBorder;
        cHdr.alignment = { vertical: "middle", horizontal: "center", wrapText: true };
        const cVal = wsPr.getCell("V" + rowVal);
        cVal.value = valObj;
        cVal.fill = infoBannerFill;
        cVal.font = { name: "Calibri", bold: true, color: { argb: "FF1E3A8A" }, size: 12 };
        cVal.border = totalBorder;
        cVal.alignment = { vertical: "middle", horizontal: "right" };
        cVal.numFmt = rupiahFmt;
      };
      setPanelBox(1, 2, "TOTAL ITEM PEMBELIAN (SUM Kolom T)", lastPrRow >= 2 ? { formula: "SUM(T2:T" + lastPrRow + ")", result: purchaseGrandTotal } : 0);
      setPanelBox(4, 5, "TOTAL ASSET (>= Rp " + Math.round(assetSummary.asset_threshold).toLocaleString("id-ID") + ")", assetSummary.total_asset);
      setPanelBox(7, 8, "DEPRESIASI OTOMATIS / THN (/" + assetSummary.depreciation_years + " Thn)", depGrandTotal);
      setPanelBox(10, 11, "GRAND TOTAL RINGKASAN (Item + Depresiasi)", { formula: "V2+V8", result: grandTotalWithDep });

      // ---------- Sheet 2: Resume Bulanan per Akun (Clickable Hyperlinks ke List Detail Item per Akun & per Bulan) ----------
      const wsResume = workbook.addWorksheet("Resume Bulanan per Akun", {
        pageSetup: { orientation: "landscape", fitToPage: true, fitToWidth: 1, fitToHeight: 0 }
      });

      // ---------- Sheet 3: Rincian Item & Akun (19 kolom: ID Budget, Nomor Sumber sebelum Nama Akun, Bulan 01..12) ----------
      const wsDetail = workbook.addWorksheet("Rincian Item & Akun", {
        pageSetup: { orientation: "landscape", fitToPage: true, fitToWidth: 1, fitToHeight: 0 }
      });
      wsDetail.columns = [
        { key: "budget_id", width: 15 },
        { key: "no", width: 6 },
        { key: "no_akun", width: 15 },
        { key: "no_sumber", width: 18 },
        { key: "akun", width: 30 },
        { key: "tipe_akun", width: 20 },
        { key: "asset_type", width: 16 },
        { key: "dept", width: 14 },
        { key: "proyek", width: 18 },
        { key: "nama_pihak", width: 24 },
        { key: "item", width: 34 },
        { key: "ket", width: 26 },
        { key: "bulan", width: 10 },
        { key: "qty", width: 10 },
        { key: "satuan", width: 11 },
        { key: "harga", width: 18 },
        { key: "total_item", width: 20 },
        { key: "subtotal_akun", width: 22 },
        { key: "grand_total", width: 22 }
      ];

      wsDetail.mergeCells("A1:S1");
      const dTitleRow = wsDetail.getRow(1);
      dTitleRow.getCell(1).value = "RINCIAN DETAIL BUDGET 2027 PER NAMA AKUN, GL, ASSET & DEPRESIASI — " + getCompanyInfo().name.toUpperCase();
      dTitleRow.height = 28;
      styleRowCells(dTitleRow, 19, {
        fill: navyDarkFill,
        font: titleFont,
        alignment: { vertical: "middle", horizontal: "left", indent: 1 }
      });

      const activeAkunList = summary.by_akun.filter(function (a) { return a.total > 0 || a.itemRows.length > 0; });
      const exportDateLabel = new Date().toLocaleDateString("id-ID", { day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });
      wsDetail.mergeCells("A2:S2");
      const dInfoRow = wsDetail.getRow(2);
      dInfoRow.getCell(1).value =
        "Departemen: " + (filterDept || "Semua") +
        "   |   Proyek: " + (filterProyek || "Semua") +
        "   |   Akun Aktif: " + activeAkunList.length +
        "   |   Pembelian: Rp " + Math.round(purchaseGrandTotal).toLocaleString("id-ID") +
        "   |   Depresiasi Otomatis: Rp " + Math.round(depGrandTotal).toLocaleString("id-ID") +
        "   |   Grand Total: Rp " + Math.round(grandTotalWithDep).toLocaleString("id-ID") +
        "   |   Diekspor: " + exportDateLabel;
      dInfoRow.height = 20;
      styleRowCells(dInfoRow, 19, {
        fill: infoBannerFill,
        font: infoFont,
        alignment: { vertical: "middle", horizontal: "left", indent: 1 }
      });
      wsDetail.getRow(3).height = 8;

      const dHeaderRow = wsDetail.getRow(4);
      const detailHeaders = [
        "ID Budget", "No", "No. Akun", "Nomor Sumber", "Nama Akun", "Tipe Akun", "Identitas Asset", "Departemen", "Proyek",
        "Nama Pelanggan/Pemasok",
        "Kebutuhan / Nama Item", "Spesifikasi / Keterangan", "Bulan", "Qty", "Satuan", "Harga Satuan (Rp)",
        "Total Item (Rp)", "Subtotal Akun (Rp)", "Grand Total (Rp)"
      ];
      detailHeaders.forEach(function (label, idx) { dHeaderRow.getCell(idx + 1).value = label; });
      dHeaderRow.height = 26;
      styleRowCells(dHeaderRow, 19, {
        fill: navyHeaderFill,
        font: headerFont,
        border: thinBorder,
        alignment: { vertical: "middle", horizontal: "center", wrapText: true }
      });
      wsDetail.views = [{ state: "frozen", ySplit: 4 }];

      const akunGroupRowMap = {};
      const akunMonthFirstRowMap = {};
      const akunMonthItemCountMap = {};
      let dRowIdx = 5;
      activeAkunList.forEach(function (akunObj, akunIdx) {
        const sortedItems = akunObj.itemRows.slice().sort(function (a, b) {
          return (a.monthIdx - b.monthIdx) || a.departemen.localeCompare(b.departemen) || a.proyek.localeCompare(b.proyek) || a.nama.localeCompare(b.nama);
        });

        akunGroupRowMap[akunObj.nama] = dRowIdx;
        const grpRow = wsDetail.getRow(dRowIdx);
        grpRow.getCell(2).value = akunIdx + 1;
        grpRow.getCell(3).value = akunObj.no_akun || "-";
        grpRow.getCell(5).value = akunObj.nama + " (" + akunObj.kategori + ")";
        grpRow.getCell(6).value = akunObj.tipe_akun || "-";
        grpRow.getCell(11).value = sortedItems.length + " baris rincian item";
        grpRow.height = 21;
        styleRowCells(grpRow, 19, {
          fill: groupFill,
          font: groupFont,
          border: groupBorder,
          alignment: { vertical: "middle" }
        });
        grpRow.getCell(2).alignment = { vertical: "middle", horizontal: "center" };
        grpRow.getCell(3).alignment = { vertical: "middle", horizontal: "center" };
        grpRow.getCell(19).value = {
          text: "↑ Kembali ke Resume",
          hyperlink: "#'Resume Bulanan per Akun'!A4",
          tooltip: "Kembali ke sheet Resume Bulanan per Akun"
        };
        grpRow.getCell(19).font = { name: "Calibri", bold: true, underline: true, color: { argb: "FF1D4ED8" }, size: 9 };
        grpRow.getCell(19).alignment = { vertical: "middle", horizontal: "right" };
        dRowIdx++;

        const firstItemRow = dRowIdx;
        sortedItems.forEach(function (it, itemIdx) {
          const amKey = akunObj.nama + "||" + it.monthIdx;
          if (!akunMonthFirstRowMap[amKey]) akunMonthFirstRowMap[amKey] = dRowIdx;
          akunMonthItemCountMap[amKey] = (akunMonthItemCountMap[amKey] || 0) + 1;

          const r = wsDetail.getRow(dRowIdx);
          r.getCell(1).value = it.budget_id || "-";
          r.getCell(2).value = itemIdx + 1;
          r.getCell(3).value = it.no_akun || "-";
          r.getCell(4).value = it.no_sumber || "";
          r.getCell(5).value = it.akun;
          r.getCell(6).value = it.tipe_akun || "-";
          r.getCell(7).value = it.asset_type || "-";
          r.getCell(8).value = it.departemen;
          r.getCell(9).value = it.proyek;
          r.getCell(10).value = it.nama_pihak || "-";
          r.getCell(11).value = it.nama;
          r.getCell(12).value = it.spesifikasi || "-";
          r.getCell(13).value = String(it.monthNum || "01");
          r.getCell(14).value = it.qty;
          r.getCell(15).value = it.satuan;
          r.getCell(16).value = it.harga;
          r.getCell(17).value = it.total;

          styleRowCells(r, 19, {
            fill: itemIdx % 2 === 1 ? zebraFill : whiteFill,
            font: dataFont,
            border: thinBorder,
            alignment: { vertical: "middle", wrapText: true }
          });
          if (it.asset_type === "Asset") {
            r.getCell(7).fill = assetHighlightFill;
            r.getCell(7).font = { name: "Calibri", bold: true, color: { argb: "FF6B21A8" }, size: 10 };
          }
          r.getCell(1).alignment = { vertical: "middle", horizontal: "center" };
          r.getCell(1).font = { name: "Calibri", bold: true, color: { argb: "FF1E3A8A" }, size: 10 };
          r.getCell(2).alignment = { vertical: "middle", horizontal: "center" };
          r.getCell(3).alignment = { vertical: "middle", horizontal: "center" };
          r.getCell(4).alignment = { vertical: "middle", horizontal: "center" };
          r.getCell(6).alignment = { vertical: "middle", horizontal: "center" };
          r.getCell(7).alignment = { vertical: "middle", horizontal: "center" };
          r.getCell(8).alignment = { vertical: "middle", horizontal: "center" };
          r.getCell(13).alignment = { vertical: "middle", horizontal: "center" };
          r.getCell(13).numFmt = "@";
          r.getCell(14).alignment = { vertical: "middle", horizontal: "right" };
          r.getCell(14).numFmt = getQtyNumFmt(it.qty);
          r.getCell(15).alignment = { vertical: "middle", horizontal: "center" };
          r.getCell(16).alignment = { vertical: "middle", horizontal: "right" };
          r.getCell(16).numFmt = numFmtInt;
          r.getCell(17).alignment = { vertical: "middle", horizontal: "right" };
          r.getCell(17).numFmt = rupiahFmt;
          r.height = 19;
          dRowIdx++;
        });
        const lastItemRow = dRowIdx - 1;

        const subRow = wsDetail.getRow(dRowIdx);
        const subQtyTotal = sortedItems.reduce(function (s, x) { return s + x.qty; }, 0);
        subRow.getCell(5).value = "Subtotal " + akunObj.nama;
        subRow.getCell(14).value = lastItemRow >= firstItemRow
          ? { formula: "SUM(N" + firstItemRow + ":N" + lastItemRow + ")", result: subQtyTotal }
          : 0;
        subRow.getCell(18).value = lastItemRow >= firstItemRow
          ? { formula: "SUM(Q" + firstItemRow + ":Q" + lastItemRow + ")", result: akunObj.total }
          : akunObj.total;
        subRow.height = 20;
        styleRowCells(subRow, 19, {
          fill: subtotalFill,
          font: subtotalFont,
          border: totalBorder,
          alignment: { vertical: "middle" }
        });
        subRow.getCell(14).alignment = { vertical: "middle", horizontal: "right" };
        subRow.getCell(14).numFmt = getQtyNumFmt(subQtyTotal);
        subRow.getCell(18).alignment = { vertical: "middle", horizontal: "right" };
        subRow.getCell(18).numFmt = rupiahFmt;
        dRowIdx += 2;
      });

      const dGrandRow = wsDetail.getRow(dRowIdx);
      dGrandRow.getCell(5).value = "GRAND TOTAL KESELURUHAN BUDGET 2027 (+ DEPRESIASI OTOMATIS)";
      dGrandRow.getCell(19).value = dRowIdx > 5
        ? { formula: "SUM(R5:R" + (dRowIdx - 1) + ")", result: grandTotalWithDep }
        : 0;
      dGrandRow.height = 26;
      styleRowCells(dGrandRow, 19, {
        fill: navyDarkFill,
        font: headerFont,
        border: totalBorder,
        alignment: { vertical: "middle" }
      });
      dGrandRow.getCell(19).alignment = { vertical: "middle", horizontal: "right" };
      dGrandRow.getCell(19).numFmt = rupiahFmt;

      // ---------- Isi Sheet 2 ("Resume Bulanan per Akun") setelah target row di wsDetail dipetakan ----------
      wsResume.columns = [
        { width: 15 }, { width: 34 }, { width: 20 }, { width: 22 },
        ...MONTH_KEYS.map(function () { return { width: 16 }; }),
        { width: 22 }, { width: 24 }
      ];
      wsResume.mergeCells("A1:R1");
      const rTitleRow = wsResume.getRow(1);
      rTitleRow.getCell(1).value = "RESUME KEBUTUHAN BULANAN (01–12) PER NAMA AKUN & LINK KE LIST DETAIL ITEM — BUDGET 2027";
      rTitleRow.height = 28;
      styleRowCells(rTitleRow, 18, {
        fill: navyDarkFill,
        font: titleFont,
        alignment: { vertical: "middle", horizontal: "left", indent: 1 }
      });

      wsResume.mergeCells("A2:R2");
      const rInfoRow = wsResume.getRow(2);
      rInfoRow.getCell(1).value =
        "Departemen: " + (filterDept || "Semua") +
        "   |   Proyek: " + (filterProyek || "Semua") +
        "   |   Akun Aktif: " + activeAkunList.length +
        "   |   Grand Total: Rp " + Math.round(grandTotalWithDep).toLocaleString("id-ID") +
        "   |   Petunjuk: Klik Nama Akun atau link 'Lihat Detail ↗' untuk menuju daftar item di sheet 'Rincian Item & Akun'";
      rInfoRow.height = 20;
      styleRowCells(rInfoRow, 18, {
        fill: infoBannerFill,
        font: infoFont,
        alignment: { vertical: "middle", horizontal: "left", indent: 1 }
      });
      wsResume.getRow(3).height = 8;

      const rHdr = wsResume.getRow(4);
      const rHdrLabels = [
        "No. Akun", "Nama Akun (Klik Detail ↗)", "Tipe Akun", "Kategori",
        ...MONTH_KEYS.map(function (_, i) { return String(i + 1).padStart(2, "0") + " - " + MONTH_LABELS[i].slice(0, 3); }),
        "Total/Tahun (Rp)", "List Detail Item (Klik ↗)"
      ];
      rHdrLabels.forEach(function (lbl, i) { rHdr.getCell(i + 1).value = lbl; });
      rHdr.height = 28;
      styleRowCells(rHdr, 18, {
        fill: tealHeaderFill,
        font: headerFont,
        border: thinBorder,
        alignment: { vertical: "middle", horizontal: "center", wrapText: true }
      });
      wsResume.views = [{ state: "frozen", ySplit: 4 }];

      const linkFont = { name: "Calibri", bold: true, underline: true, color: { argb: "FF1D4ED8" }, size: 10 };
      let rRowIdx = 5;
      const resumeFirstRow = 5;
      activeAkunList.forEach(function (a, idx) {
        const rr = wsResume.getRow(rRowIdx);
        const grpRowTarget = akunGroupRowMap[a.nama] || 5;
        rr.getCell(1).value = a.no_akun || "-";
        rr.getCell(2).value = {
          text: a.nama,
          hyperlink: "#'Rincian Item & Akun'!E" + grpRowTarget,
          tooltip: "Klik untuk membuka daftar detail item akun " + a.nama
        };
        rr.getCell(3).value = a.tipe_akun || "-";
        rr.getCell(4).value = a.kategori || "Lainnya";
        MONTH_KEYS.forEach(function (_, mIdx) {
          rr.getCell(5 + mIdx).value = toNum(a.monthly[mIdx]);
        });
        rr.getCell(17).value = { formula: "SUM(E" + rRowIdx + ":P" + rRowIdx + ")", result: a.total };
        rr.getCell(18).value = {
          text: "🔍 Lihat " + a.itemRows.length + " item ↗",
          hyperlink: "#'Rincian Item & Akun'!A" + grpRowTarget,
          tooltip: "Klik untuk melompat ke list detail item " + a.nama + " (baris " + grpRowTarget + ")"
        };

        styleRowCells(rr, 18, {
          fill: a.is_auto_depreciation ? infoBannerFill : (idx % 2 === 1 ? tealZebraFill : whiteFill),
          font: dataFont,
          border: thinBorder
        });
        rr.getCell(1).alignment = { vertical: "middle", horizontal: "center" };
        rr.getCell(2).font = linkFont;
        for (let mIdx = 0; mIdx < 12; mIdx++) {
          rr.getCell(5 + mIdx).numFmt = numFmtInt;
          rr.getCell(5 + mIdx).alignment = { vertical: "middle", horizontal: "right" };
        }
        rr.getCell(17).numFmt = rupiahFmt;
        rr.getCell(17).alignment = { vertical: "middle", horizontal: "right" };
        rr.getCell(17).font = { name: "Calibri", bold: true, color: { argb: "FF0F172A" }, size: 10 };
        rr.getCell(18).font = linkFont;
        rr.getCell(18).alignment = { vertical: "middle", horizontal: "center" };
        rr.height = 20;
        rRowIdx++;
      });

      const resumeLastRow = Math.max(resumeFirstRow, rRowIdx - 1);
      const rTotRow = wsResume.getRow(rRowIdx);
      rTotRow.getCell(2).value = "TOTAL KEBUTUHAN BULANAN";
      for (let mIdx = 0; mIdx < 12; mIdx++) {
        const colL = String.fromCharCode(69 + mIdx);
        const mSumVal = activeAkunList.reduce(function (s, a) { return s + toNum(a.monthly[mIdx]); }, 0);
        rTotRow.getCell(5 + mIdx).value = rRowIdx > resumeFirstRow
          ? { formula: "SUM(" + colL + resumeFirstRow + ":" + colL + resumeLastRow + ")", result: mSumVal }
          : 0;
      }
      rTotRow.getCell(17).value = rRowIdx > resumeFirstRow
        ? { formula: "SUM(Q" + resumeFirstRow + ":Q" + resumeLastRow + ")", result: grandTotalWithDep }
        : 0;
      rTotRow.height = 24;
      styleRowCells(rTotRow, 18, {
        fill: navyDarkFill,
        font: headerFont,
        border: totalBorder,
        alignment: { vertical: "middle" }
      });
      for (let mIdx = 0; mIdx < 13; mIdx++) {
        rTotRow.getCell(5 + mIdx).numFmt = rupiahFmt;
        rTotRow.getCell(5 + mIdx).alignment = { vertical: "middle", horizontal: "right" };
      }

      // Bagian 2 pada wsResume: Rincian Per Bulan (01..12) x Nama Akun dengan Hyperlink langsung ke Item Bulan tsb
      rRowIdx += 2;
      wsResume.mergeCells("A" + rRowIdx + ":H" + rRowIdx);
      const rSec2Title = wsResume.getRow(rRowIdx);
      rSec2Title.getCell(1).value = "DAFTAR KEBUTUHAN PER BULAN (01–12) BERDASARKAN NAMA AKUN — KLIK MENUJU LIST DETAIL ITEM BULAN TSB";
      rSec2Title.height = 24;
      styleRowCells(rSec2Title, 8, {
        fill: navyHeaderFill,
        font: headerFont,
        alignment: { vertical: "middle", horizontal: "left", indent: 1 }
      });
      rRowIdx++;

      const rSec2Hdr = wsResume.getRow(rRowIdx);
      ["Bulan", "Nama Bulan", "No. Akun", "Nama Akun", "Tipe Akun", "Jml Item", "Kebutuhan Bulan (Rp)", "List Detail Item Bulan Ini (Klik ↗)"].forEach(function (lbl, i) {
        rSec2Hdr.getCell(i + 1).value = lbl;
      });
      rSec2Hdr.height = 24;
      styleRowCells(rSec2Hdr, 8, {
        fill: groupFill,
        font: groupFont,
        border: thinBorder,
        alignment: { vertical: "middle", horizontal: "center" }
      });
      rRowIdx++;

      const sec2FirstRow = rRowIdx;
      let sec2TotalItems = 0;
      let sec2TotalRp = 0;
      MONTH_KEYS.forEach(function (_, mIdx) {
        const monthNum = String(mIdx + 1).padStart(2, "0");
        activeAkunList.forEach(function (a) {
          const monthVal = toNum(a.monthly[mIdx]);
          const itemCnt = akunMonthItemCountMap[a.nama + "||" + mIdx] || 0;
          if (monthVal <= 0 && itemCnt === 0) return;
          const targetRow = akunMonthFirstRowMap[a.nama + "||" + mIdx] || akunGroupRowMap[a.nama] || 5;
          sec2TotalItems += itemCnt;
          sec2TotalRp += monthVal;

          const r2 = wsResume.getRow(rRowIdx);
          r2.getCell(1).value = monthNum;
          r2.getCell(2).value = MONTH_LABELS[mIdx] + " 2027";
          r2.getCell(3).value = a.no_akun || "-";
          r2.getCell(4).value = {
            text: a.nama,
            hyperlink: "#'Rincian Item & Akun'!E" + targetRow,
            tooltip: "Buka daftar item " + a.nama + " bulan " + monthNum
          };
          r2.getCell(5).value = a.tipe_akun || "-";
          r2.getCell(6).value = itemCnt;
          r2.getCell(7).value = monthVal;
          r2.getCell(8).value = {
            text: "🔍 Lihat " + itemCnt + " item Bln " + monthNum + " ↗",
            hyperlink: "#'Rincian Item & Akun'!A" + targetRow,
            tooltip: "Klik untuk melihat list detail item " + a.nama + " di bulan " + monthNum + " (baris " + targetRow + ")"
          };
          styleRowCells(r2, 8, {
            fill: (rRowIdx % 2 === 1) ? zebraFill : whiteFill,
            font: dataFont,
            border: thinBorder
          });
          r2.getCell(1).alignment = { vertical: "middle", horizontal: "center" };
          r2.getCell(1).numFmt = "@";
          r2.getCell(1).font = { name: "Calibri", bold: true, color: { argb: "FF0F172A" }, size: 10 };
          r2.getCell(3).alignment = { vertical: "middle", horizontal: "center" };
          r2.getCell(4).font = linkFont;
          r2.getCell(6).alignment = { vertical: "middle", horizontal: "center" };
          r2.getCell(7).alignment = { vertical: "middle", horizontal: "right" };
          r2.getCell(7).numFmt = rupiahFmt;
          r2.getCell(8).font = linkFont;
          r2.getCell(8).alignment = { vertical: "middle", horizontal: "center" };
          r2.height = 19;
          rRowIdx++;
        });
      });

      const sec2LastRow = Math.max(sec2FirstRow, rRowIdx - 1);
      const sec2TotRow = wsResume.getRow(rRowIdx);
      sec2TotRow.getCell(2).value = "TOTAL PER BULAN x NAMA AKUN";
      sec2TotRow.getCell(6).value = rRowIdx > sec2FirstRow
        ? { formula: "SUM(F" + sec2FirstRow + ":F" + sec2LastRow + ")", result: sec2TotalItems }
        : 0;
      sec2TotRow.getCell(7).value = rRowIdx > sec2FirstRow
        ? { formula: "SUM(G" + sec2FirstRow + ":G" + sec2LastRow + ")", result: sec2TotalRp }
        : 0;
      sec2TotRow.height = 22;
      styleRowCells(sec2TotRow, 8, {
        fill: navyDarkFill,
        font: headerFont,
        border: totalBorder
      });
      sec2TotRow.getCell(6).alignment = { vertical: "middle", horizontal: "center" };
      sec2TotRow.getCell(7).alignment = { vertical: "middle", horizontal: "right" };
      sec2TotRow.getCell(7).numFmt = rupiahFmt;

      // ---------- Sheet 4: Detail per Akun (Matriks Bulanan Jan-Des + No. Akun & Tipe Akun + Depresiasi Otomatis) ----------
      const ws2 = workbook.addWorksheet("Detail per Akun", {
        pageSetup: { orientation: "landscape", fitToPage: true, fitToWidth: 1, fitToHeight: 0 }
      });
      ws2.columns = [
        { header: "No. Akun", key: "no_akun", width: 16 },
        { header: "Nama Akun", key: "nama", width: 34 },
        { header: "Tipe Akun", key: "tipe_akun", width: 22 },
        { header: "Kategori", key: "kategori", width: 24 },
        ...MONTH_KEYS.map(function (_, i) { return { header: MONTH_LABELS[i], key: "m" + i, width: 16 }; }),
        { header: "Total/Tahun (Rp)", key: "total", width: 20 },
        { header: "Grand Total (Rp)", key: "grand_total", width: 22 }
      ];
      const ws2HeaderRow = ws2.getRow(1);
      ws2HeaderRow.height = 24;
      styleRowCells(ws2HeaderRow, 18, {
        fill: navyHeaderFill,
        font: headerFont,
        border: thinBorder,
        alignment: { vertical: "middle", horizontal: "center" }
      });
      ws2.views = [{ state: "frozen", ySplit: 1 }];

      let ws2Row = 2;
      (summary.by_akun || []).forEach(function (a, idx) {
        const ar = ws2.getRow(ws2Row);
        ar.getCell("no_akun").value = a.no_akun || "-";
        ar.getCell("nama").value = akunGroupRowMap[a.nama]
          ? {
              text: a.nama,
              hyperlink: "#'Rincian Item & Akun'!E" + akunGroupRowMap[a.nama],
              tooltip: "Klik untuk membuka daftar detail item " + a.nama
            }
          : a.nama;
        ar.getCell("tipe_akun").value = a.tipe_akun || "-";
        ar.getCell("kategori").value = a.kategori;
        MONTH_KEYS.forEach(function (k, i) {
          ar.getCell("m" + i).value = a.monthly[i];
          ar.getCell("m" + i).numFmt = numFmtInt;
          ar.getCell("m" + i).alignment = { vertical: "middle", horizontal: "right" };
        });
        ar.getCell("total").value = { formula: "SUM(E" + ws2Row + ":P" + ws2Row + ")", result: a.total };
        ar.getCell("total").numFmt = rupiahFmt;
        ar.getCell("total").alignment = { vertical: "middle", horizontal: "right" };
        styleRowCells(ar, 18, {
          fill: a.is_auto_depreciation ? infoBannerFill : (idx % 2 === 1 ? zebraFill : whiteFill),
          font: dataFont,
          border: thinBorder
        });
        ar.getCell("no_akun").alignment = { vertical: "middle", horizontal: "center" };
        ar.getCell("nama").font = akunGroupRowMap[a.nama]
          ? { name: "Calibri", bold: true, underline: true, color: { argb: "FF1D4ED8" }, size: 10 }
          : { name: "Calibri", bold: true, color: { argb: a.is_auto_depreciation ? "FF1E3A8A" : "FF0F172A" }, size: 10 };
        ar.getCell("total").font = { name: "Calibri", bold: true, color: { argb: "FF1E3A8A" }, size: 10 };
        ar.height = 19;
        ws2Row++;
      });
      if (ws2Row > 2) {
        const ws2Last = ws2Row - 1;
        const ws2Grand = ws2.getRow(ws2Row);
        ws2Grand.getCell("nama").value = "GRAND TOTAL (Lihat Kolom R)";
        ws2Grand.getCell("grand_total").value = { formula: "SUM(Q2:Q" + ws2Last + ")", result: grandTotalWithDep };
        ws2Grand.getCell("grand_total").numFmt = rupiahFmt;
        ws2Grand.getCell("grand_total").alignment = { vertical: "middle", horizontal: "right" };
        ws2Grand.height = 22;
        styleRowCells(ws2Grand, 18, {
          fill: navyDarkFill,
          font: headerFont,
          border: totalBorder
        });
      }

      // ---------- Sheet 4: Ringkasan Bulanan (Operasional + Depresiasi Asset Otomatis) ----------
      const ws1 = workbook.addWorksheet("Ringkasan Bulanan");
      ws1.columns = [
        { header: "Bulan 2027", key: "bulan", width: 22 },
        { header: "Kebutuhan Item & Jasa (Rp)", key: "ops", width: 26 },
        { header: "Depresiasi Asset Otomatis (Rp)", key: "dep", width: 28 },
        { header: "Total Bulanan (Rp)", key: "total", width: 26 },
        { header: "Grand Total Tahunan (Rp)", key: "grand_total", width: 26 }
      ];
      ws1.getRow(1).height = 24;
      styleRowCells(ws1.getRow(1), 5, { fill: navyHeaderFill, font: headerFont, border: thinBorder, alignment: { vertical: "middle", horizontal: "center" } });

      let rowIdx = 2;
      const byMonthOps = MONTH_KEYS.map(function () { return 0; });
      const byMonthDep = MONTH_KEYS.map(function () { return 0; });
      (summary.by_akun || []).forEach(function (a) {
        MONTH_KEYS.forEach(function (k, i) {
          if (a.is_auto_depreciation) byMonthDep[i] += a.monthly[i];
          else byMonthOps[i] += a.monthly[i];
        });
      });
      MONTH_KEYS.forEach(function (k, i) {
        const r = ws1.getRow(rowIdx);
        r.getCell("bulan").value = MONTH_LABELS[i] + " 2027";
        r.getCell("ops").value = byMonthOps[i];
        r.getCell("ops").numFmt = rupiahFmt;
        r.getCell("ops").alignment = { vertical: "middle", horizontal: "right" };
        r.getCell("dep").value = byMonthDep[i];
        r.getCell("dep").numFmt = rupiahFmt;
        r.getCell("dep").alignment = { vertical: "middle", horizontal: "right" };
        r.getCell("total").value = { formula: "B" + rowIdx + "+C" + rowIdx, result: byMonthOps[i] + byMonthDep[i] };
        r.getCell("total").numFmt = rupiahFmt;
        r.getCell("total").alignment = { vertical: "middle", horizontal: "right" };
        styleRowCells(r, 5, { fill: i % 2 === 1 ? zebraFill : whiteFill, font: dataFont, border: thinBorder });
        r.getCell("total").font = { name: "Calibri", bold: true, color: { argb: "FF0F172A" }, size: 10 };
        r.height = 19;
        rowIdx++;
      });
      const gr = ws1.getRow(rowIdx);
      gr.getCell("bulan").value = "GRAND TOTAL";
      gr.getCell("grand_total").value = { formula: "SUM(D2:D13)", result: grandTotalWithDep };
      gr.getCell("grand_total").numFmt = rupiahFmt;
      gr.getCell("grand_total").alignment = { vertical: "middle", horizontal: "right" };
      gr.height = 22;
      styleRowCells(gr, 5, { fill: navyDarkFill, font: headerFont, border: totalBorder });

      // ---------- Sheet 5 & 6: Ringkasan per Departemen & Proyek ----------
      function addKeyTotalSheet(sheetTitle, colHeader, rowsData, keyField) {
        const ws = workbook.addWorksheet(sheetTitle);
        ws.columns = [
          { header: colHeader, key: "label", width: 28 },
          { header: "Total Kebutuhan (Rp)", key: "total", width: 26 },
          { header: "Grand Total (Rp)", key: "grand_total", width: 26 }
        ];
        ws.getRow(1).height = 24;
        styleRowCells(ws.getRow(1), 3, { fill: navyHeaderFill, font: headerFont, border: thinBorder, alignment: { vertical: "middle", horizontal: "center" } });
        let rIdx = 2;
        rowsData.forEach(function (entry, idx) {
          const r = ws.getRow(rIdx);
          r.getCell("label").value = entry[keyField];
          r.getCell("total").value = entry.total;
          r.getCell("total").numFmt = rupiahFmt;
          r.getCell("total").alignment = { vertical: "middle", horizontal: "right" };
          styleRowCells(r, 3, { fill: idx % 2 === 1 ? zebraFill : whiteFill, font: dataFont, border: thinBorder });
          r.height = 19;
          rIdx++;
        });
        const totalRow = ws.getRow(rIdx);
        totalRow.getCell("label").value = "GRAND TOTAL";
        const sumResult = rowsData.reduce(function (s, x) { return s + x.total; }, 0);
        totalRow.getCell("grand_total").value = rIdx > 2
          ? { formula: "SUM(B2:B" + (rIdx - 1) + ")", result: sumResult }
          : 0;
        totalRow.getCell("grand_total").numFmt = rupiahFmt;
        totalRow.getCell("grand_total").alignment = { vertical: "middle", horizontal: "right" };
        totalRow.height = 22;
        styleRowCells(totalRow, 3, { fill: navyDarkFill, font: headerFont, border: totalBorder });
      }
      addKeyTotalSheet("Per Departemen", "Departemen", summary.by_dept || [], "departemen");
      addKeyTotalSheet("Per Proyek", "Proyek", summary.by_proyek || [], "proyek");

      // ---------- Sheet 7: Analisa Asset (>= Rp 5 Jt) & Depresiasi Otomatis ----------
      const wsAsset = workbook.addWorksheet("Asset & Depresiasi", {
        pageSetup: { orientation: "landscape", fitToPage: true, fitToWidth: 1, fitToHeight: 0 }
      });
      wsAsset.columns = [
        { width: 15 }, { width: 16 }, { width: 20 }, { width: 18 }, { width: 28 }, { width: 32 },
        { width: 24 }, { width: 10 }, { width: 10 }, { width: 12 },
        { width: 20 }, { width: 22 }, { width: 18 }
      ];
      wsAsset.mergeCells("A1:M1");
      const aTitle = wsAsset.getRow(1);
      aTitle.getCell(1).value = "PERHITUNGAN IDENTITAS ASSET (>= Rp " + Math.round(assetSummary.asset_threshold).toLocaleString("id-ID") + ") & DEPRESIASI OTOMATIS (" + assetSummary.depreciation_years + " TAHUN)";
      aTitle.height = 26;
      styleRowCells(aTitle, 13, { fill: navyDarkFill, font: titleFont, alignment: { vertical: "middle", horizontal: "left", indent: 1 } });

      wsAsset.getRow(3).getCell(1).value = "Batas Asset (Rp/Barang)";
      wsAsset.getRow(3).getCell(2).value = assetSummary.asset_threshold;
      wsAsset.getRow(3).getCell(2).numFmt = rupiahFmt;
      wsAsset.getRow(3).getCell(4).value = "Umur Depresiasi (Tahun)";
      wsAsset.getRow(3).getCell(5).value = assetSummary.depreciation_years;

      const depSumHdr = wsAsset.getRow(5);
      ["Akun Depresiasi (Ringkasan)", "No. Akun GL", "Sumber Asset", "Total Nilai Asset (Rp)", "Total Non-Asset (Rp)", "Item Asset", "Depresiasi / Tahun (Rp)", "Depresiasi / Bulan (Rp)"].forEach(function (h, i) {
        depSumHdr.getCell(i + 1).value = h;
      });
      depSumHdr.height = 24;
      styleRowCells(depSumHdr, 8, { fill: navyHeaderFill, font: headerFont, border: thinBorder, alignment: { vertical: "middle", horizontal: "center", wrapText: true } });

      [assetSummary.peralatan_kerja, assetSummary.perlengkapan_kantor].forEach(function (b, idx) {
        const rNum = 6 + idx;
        const r = wsAsset.getRow(rNum);
        r.getCell(1).value = b.dep_akun;
        r.getCell(2).value = b.dep_no_akun;
        r.getCell(3).value = b.source_akun;
        r.getCell(4).value = b.asset_total;
        r.getCell(5).value = b.non_asset_total;
        r.getCell(6).value = b.asset_count;
        r.getCell(7).value = { formula: "ROUND(D" + rNum + "/($E$3*12),0)*12", result: b.annual_dep };
        r.getCell(8).value = { formula: "ROUND(D" + rNum + "/($E$3*12),0)", result: b.monthly_dep };
        styleRowCells(r, 8, { fill: idx % 2 === 1 ? zebraFill : whiteFill, font: dataFont, border: thinBorder });
        [4, 5, 7, 8].forEach(function (c) { r.getCell(c).numFmt = rupiahFmt; r.getCell(c).alignment = { vertical: "middle", horizontal: "right" }; });
        r.getCell(6).alignment = { vertical: "middle", horizontal: "center" };
        r.height = 20;
      });
      const depTotRow = wsAsset.getRow(8);
      depTotRow.getCell(1).value = "TOTAL DEPRESIASI OTOMATIS";
      depTotRow.getCell(4).value = { formula: "SUM(D6:D7)", result: assetSummary.total_asset };
      depTotRow.getCell(5).value = { formula: "SUM(E6:E7)", result: assetSummary.total_non_asset };
      depTotRow.getCell(7).value = { formula: "SUM(G6:G7)", result: assetSummary.total_depreciation_annual };
      depTotRow.getCell(8).value = { formula: "SUM(H6:H7)", result: assetSummary.total_depreciation_monthly };
      depTotRow.height = 22;
      styleRowCells(depTotRow, 8, { fill: subtotalFill, font: subtotalFont, border: totalBorder });
      [4, 5, 7, 8].forEach(function (c) { depTotRow.getCell(c).numFmt = rupiahFmt; depTotRow.getCell(c).alignment = { vertical: "middle", horizontal: "right" }; });

      const detStartRow = 10;
      const aDetHdr = wsAsset.getRow(detStartRow);
      ["ID Budget", "Departemen", "Proyek", "Nomor Sumber", "Nama Akun", "Kebutuhan / Nama Barang", "Nama Pemasok", "Bulan", "Qty Total", "Satuan", "Harga Satuan (Rp)", "Total Tahunan (Rp)", "Identitas Asset"].forEach(function (h, i) {
        aDetHdr.getCell(i + 1).value = h;
      });
      aDetHdr.height = 24;
      styleRowCells(aDetHdr, 13, { fill: tealHeaderFill, font: headerFont, border: thinBorder, alignment: { vertical: "middle", horizontal: "center" } });

      let aRowIdx = detStartRow + 1;
      const allTrackedItems = assetSummary.peralatan_kerja.items_detail.concat(assetSummary.perlengkapan_kantor.items_detail);
      allTrackedItems.forEach(function (it, idx) {
        const r = wsAsset.getRow(aRowIdx);
        r.getCell(1).value = it.budget_id || "-";
        r.getCell(2).value = it.departemen;
        r.getCell(3).value = it.proyek;
        r.getCell(4).value = it.no_sumber || "";
        r.getCell(5).value = it.akun;
        r.getCell(6).value = it.nama;
        r.getCell(7).value = it.nama_pihak || "-";
        r.getCell(8).value = String(it.monthNum || getMonthNumberStr(it.bulan) || "01");
        r.getCell(9).value = it.qty;
        r.getCell(10).value = it.satuan;
        r.getCell(11).value = it.harga;
        r.getCell(12).value = it.annual_total;
        r.getCell(13).value = { formula: 'IF(K' + aRowIdx + '>=$B$3,"Asset","Non Asset")', result: it.asset_type };
        styleRowCells(r, 13, { fill: idx % 2 === 1 ? zebraFill : whiteFill, font: dataFont, border: thinBorder });
        if (it.asset_type === "Asset") {
          r.getCell(13).fill = assetHighlightFill;
          r.getCell(13).font = { name: "Calibri", bold: true, color: { argb: "FF6B21A8" }, size: 10 };
        }
        r.getCell(1).alignment = { vertical: "middle", horizontal: "center" };
        r.getCell(1).font = { name: "Calibri", bold: true, color: { argb: "FF1E3A8A" }, size: 10 };
        r.getCell(4).alignment = { vertical: "middle", horizontal: "center" };
        r.getCell(8).alignment = { vertical: "middle", horizontal: "center" };
        r.getCell(8).numFmt = "@";
        r.getCell(9).numFmt = getQtyNumFmt(it.qty);
        r.getCell(9).alignment = { vertical: "middle", horizontal: "right" };
        r.getCell(10).alignment = { vertical: "middle", horizontal: "center" };
        r.getCell(11).numFmt = rupiahFmt;
        r.getCell(11).alignment = { vertical: "middle", horizontal: "right" };
        r.getCell(12).numFmt = rupiahFmt;
        r.getCell(12).alignment = { vertical: "middle", horizontal: "right" };
        r.getCell(13).alignment = { vertical: "middle", horizontal: "center" };
        r.height = 19;
        aRowIdx++;
      });

      // ---------- Sheet 8: Master COA GL & Pelanggan/Pemasok ----------
      const resolvedGl = getResolvedGlPayload();
      const wsGl = workbook.addWorksheet("Master COA GL");
      wsGl.columns = [
        { header: "No. Akun", key: "no_akun", width: 18 },
        { header: "Nama Akun", key: "nama", width: 38 },
        { header: "Tipe Akun", key: "tipe_akun", width: 24 },
        { header: "Kategori", key: "kategori", width: 22 },
        { header: "Aktif di Kuesioner", key: "in_q", width: 18 },
        { header: "Sumber", key: "source", width: 22 }
      ];
      wsGl.getRow(1).height = 24;
      styleRowCells(wsGl.getRow(1), 6, { fill: navyHeaderFill, font: headerFont, border: thinBorder, alignment: { vertical: "middle", horizontal: "center" } });
      resolvedGl.accounts.forEach(function (acc, idx) {
        const r = wsGl.addRow({
          no_akun: acc.no_akun || "-",
          nama: acc.nama,
          tipe_akun: acc.tipe_akun || "-",
          kategori: acc.kategori || "-",
          in_q: acc.in_questionnaire ? "YA" : "Referensi GL",
          source: acc.custom_override ? "Custom Admin" : (acc.has_gl_binding ? "bara gl.xlsx" : "Default Master")
        });
        styleRowCells(r, 6, { fill: idx % 2 === 1 ? zebraFill : whiteFill, font: dataFont, border: thinBorder });
        r.getCell(1).alignment = { vertical: "middle", horizontal: "center" };
        r.getCell(5).alignment = { vertical: "middle", horizontal: "center" };
        r.height = 19;
      });
      wsGl.autoFilter = { from: "A1", to: "F" + Math.max(1, resolvedGl.accounts.length + 1) };

      workbook.xlsx.writeBuffer().then(function (buffer) {
        const fnameSuffix = [filterDept, filterProyek].filter(Boolean).join("_").replace(/[^a-zA-Z0-9_-]+/g, "_");
        const filename = "Ringkasan_Budget_2027" + (fnameSuffix ? "_" + fnameSuffix : "") + ".xlsx";
        res.writeHead(200, {
          "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
          "Content-Disposition": "attachment; filename=" + filename
        });
        res.end(buffer);
      }).catch(function (e) {
        res.writeHead(500, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: e.message }));
      });
    } catch (e) {
      res.writeHead(500, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ error: e.message }));
    }
    return;
  }

  function makeSafeUniqueExcelSheetName(rawName, usedSet) {
    let base = String(rawName || "Sheet").replace(/[\\/?*\[\]:]/g, " ").replace(/\s+/g, " ").trim() || "Sheet";
    base = base.slice(0, 31).trim() || "Sheet";
    let candidate = base;
    let counter = 2;
    while (usedSet.has(candidate.toLowerCase())) {
      const suffix = " (" + counter + ")";
      candidate = base.slice(0, Math.max(1, 31 - suffix.length)).trim() + suffix;
      counter++;
    }
    usedSet.add(candidate.toLowerCase());
    return candidate;
  }

  function collectPrefilledTemplateRowsFromSubmissions(subsList, opts) {
    const o = opts || {};
    const includeSkipped = !!o.includeSkipped;
    const prefilledRows = [];
    const summaryByAkun = {};
    let grandTotal = 0;

    (subsList || []).forEach(function (sub) {
      if (!sub || typeof sub !== "object") return;
      const subDept = String(sub.departemen || "").trim();
      const subProyek = String(sub.proyek || "").trim();
      const items = Array.isArray(sub.items) ? sub.items : [];

      items.forEach(function (it) {
        const akunName = String(it && it.akun || "").trim();
        if (!akunName) return;
        const glDef = resolveAccountGl(akunName, subDept);
        const effItemTipe = getDeptSpecificTipeAkun(akunName, subDept, String(it.tipe_akun || glDef.tipe_akun || "").trim());

        if (it.skipped) {
          if (includeSkipped) {
            prefilledRows.push({
              departemen: subDept,
              proyek: subProyek,
              akun: akunName,
              no_akun: it.no_akun || glDef.no_akun || "",
              tipe_akun: effItemTipe,
              skip: "YA",
              nama: "",
              bulan: "setiap_bulan"
            });
          }
          return;
        }

        const itemTotal = toNum(it.total) || MONTH_KEYS.reduce(function (s, mk) { return s + toNum(it[mk]); }, 0);
        grandTotal += itemTotal;
        if (!summaryByAkun[akunName]) {
          summaryByAkun[akunName] = {
            akun: akunName,
            no_akun: it.no_akun || glDef.no_akun || "",
            tipe_akun: effItemTipe,
            jan: 0, feb: 0, mar: 0, apr: 0, mei: 0, jun: 0,
            jul: 0, ags: 0, sep: 0, okt: 0, nov: 0, des: 0,
            total: 0
          };
        }
        MONTH_KEYS.forEach(function (mk) {
          summaryByAkun[akunName][mk] += toNum(it[mk]);
        });
        summaryByAkun[akunName].total += itemTotal;

        const details = Array.isArray(it.detail_items) ? it.detail_items : [];
        const accLiniTag = normalizeCompareLiniTagServer(it.compare_lini);
        if (details.length > 0) {
          details.forEach(function (di) {
            const rawBulan = di.bulan || "jan";
            const diTipe = getDeptSpecificTipeAkun(akunName, subDept, String(di.tipe_akun || effItemTipe || glDef.tipe_akun || "").trim());
            const diLiniTag = normalizeCompareLiniTagServer(di.compare_lini) || accLiniTag;
            prefilledRows.push({
              budget_id: di.budget_id || "",
              departemen: subDept,
              proyek: subProyek,
              no_sumber: di.no_sumber || "",
              akun: akunName,
              no_akun: di.no_akun || it.no_akun || glDef.no_akun || "",
              tipe_akun: diTipe,
              nama_pihak: di.nama_pihak || "",
              tipe_pihak: di.tipe_pihak || "",
              skip: "TIDAK",
              nama: di.nama || akunName,
              keterangan: di.keterangan || "",
              bulan: rawBulan === "setiap_bulan" ? "setiap_bulan" : (getMonthNumberStr(rawBulan) || rawBulan),
              qty: toNum(di.qty),
              satuan: di.satuan || "UNIT",
              harga: toNum(di.harga),
              compare_lini: diLiniTag
            });
          });
        } else {
          MONTH_KEYS.forEach(function (mk, mIdx) {
            const mv = toNum(it[mk]);
            if (mv > 0) {
              prefilledRows.push({
                budget_id: "",
                departemen: subDept,
                proyek: subProyek,
                no_sumber: "",
                akun: akunName,
                no_akun: it.no_akun || glDef.no_akun || "",
                tipe_akun: effItemTipe,
                skip: "TIDAK",
                nama: akunName,
                keterangan: "Kebutuhan " + String(mIdx + 1).padStart(2, "0"),
                bulan: String(mIdx + 1).padStart(2, "0"),
                qty: 1,
                satuan: "PAKET",
                harga: mv,
                compare_lini: accLiniTag
              });
            }
          });
        }
      });
    });

    const summaryItems = Object.values(summaryByAkun).sort(function (a, b) { return b.total - a.total; });
    return {
      prefilledRows: prefilledRows,
      summaryItems: summaryItems,
      grandTotal: grandTotal
    };
  }

  // Helper pembentuk Sheet Daftar Akun + baris Template/Kuesioner Budget 2027 (Single, Multi-Proyek & Multi-Departemen)
  function buildKuesionerWorkbook(opts) {
    const o = opts || {};
    const departemen = String(o.departemen || "").trim();
    const proyek = String(o.proyek || "").trim();
    const namaPengisi = String(o.nama_pengisi || "").trim();
    const isMultiProyek = !!o.multiProyek;
    const includeDepartemenCol = !!o.includeDepartemenCol;
    const sheetGroups = Array.isArray(o.sheetGroups) && o.sheetGroups.length > 0 ? o.sheetGroups : null;
    const assetThreshold = getAssetThreshold();
    const depYears = getDepreciationYears();

    let allowedNames = null;
    if (departemen && settings.dept_akun_map && Array.isArray(settings.dept_akun_map[departemen])) {
      allowedNames = new Set(settings.dept_akun_map[departemen]);
    }
    const akunList = allowedNames
      ? AKUN.filter(function (a) { return allowedNames.has(a.nama); })
      : AKUN.slice();

    const deptListRef = (Array.isArray(settings.departemen) && settings.departemen.length > 0 ? settings.departemen : DEPT_LIST).slice();
    const proyekList = (departemen && Array.isArray(settings.dept_proyek_map[departemen]) && settings.dept_proyek_map[departemen].length > 0)
      ? settings.dept_proyek_map[departemen].slice()
      : PROYEK_LIST.slice();

    const workbook = new ExcelJS.Workbook();
    workbook.creator = getCompanyInfo().name;
    workbook.title = o.title || (isMultiProyek ? "Template Multi-Proyek Kuesioner Budget 2027" : "Template Kuesioner Budget 2027");

    const headerFont = { name: "Calibri", bold: true, color: { argb: "FFFFFFFF" }, size: 11 };
    const headerFill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF1E3A8A" } };
    const subFill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFEEF4FB" } };
    const thinBorder = {
      top: { style: "thin", color: { argb: "FFCBD5E1" } },
      bottom: { style: "thin", color: { argb: "FFCBD5E1" } },
      left: { style: "thin", color: { argb: "FFCBD5E1" } },
      right: { style: "thin", color: { argb: "FFCBD5E1" } }
    };
    const rupiahFmt = '"Rp "#,##0';
    const tailColumns = [
      { header: "Nomor Sumber", key: "no_sumber", width: 18 },
      { header: "Nama Akun", key: "akun", width: 32 },
      { header: "No. Akun", key: "no_akun", width: 16 },
      { header: "Tipe Akun", key: "tipe_akun", width: 22 },
      { header: "Nama Pelanggan/Pemasok", key: "nama_pihak", width: 26 },
      { header: "Identitas Asset (Otomatis)", key: "asset_type", width: 22 },
      { header: "Skip (YA/TIDAK)", key: "skip", width: 15 },
      { header: "Nama Item", key: "nama", width: 28 },
      { header: "Keterangan", key: "keterangan", width: 28 },
      { header: "Bulan", key: "bulan", width: 15 },
      { header: "Qty", key: "qty", width: 10 },
      { header: "Satuan", key: "satuan", width: 12 },
      { header: "Harga Satuan (Rp)", key: "harga", width: 18 },
      { header: "Estimasi Total/Tahun (Rp)", key: "total", width: 24 },
      { header: "Penanda Compare (LV/MANPOWER)", key: "compare_lini", width: 28 }
    ];
    const colLet = function (colNum) { return String.fromCharCode(64 + colNum); };
    const akunRefRange = "'Daftar Akun'!$A$2:$A$" + Math.max(2, akunList.length + 1);
    const proyekRefRange = "'Daftar Proyek'!$A$2:$A$" + Math.max(2, proyekList.length + 1);
    const deptRefRange = "'Daftar Departemen'!$A$2:$A$" + Math.max(2, deptListRef.length + 1);
    const usedSheetNames = new Set(["ringkasan kuesioner", "daftar proyek", "daftar departemen", "petunjuk pengisian", "daftar akun"]);

    function writeTemplateInputSheet(sheetTitle, sheetOpts) {
      const so = sheetOpts || {};
      const sheetDept = String(so.departemen || departemen || "").trim();
      const sheetMultiProyek = so.multiProyek !== undefined ? !!so.multiProyek : isMultiProyek;
      const sheetIncDept = so.includeDepartemenCol !== undefined ? !!so.includeDepartemenCol : includeDepartemenCol;
      const safeSheetName = makeSafeUniqueExcelSheetName(sheetTitle, usedSheetNames);
      const wsInput = workbook.addWorksheet(safeSheetName, {
        views: [{ state: "frozen", ySplit: 1 }]
      });

      const leadCols = [{ header: "ID Budget", key: "budget_id", width: 15 }];
      if (sheetIncDept) leadCols.push({ header: "Departemen", key: "departemen", width: 18 });
      if (sheetMultiProyek) leadCols.push({ header: "Proyek", key: "proyek", width: 24 });
      wsInput.columns = leadCols.concat(tailColumns);

      const hRow = wsInput.getRow(1);
      hRow.font = headerFont;
      hRow.fill = headerFill;
      hRow.alignment = { vertical: "middle", horizontal: "center", wrapText: true };
      hRow.height = 30;
      hRow.eachCell(function (cell) { cell.border = thinBorder; });

      const prefilled = Array.isArray(so.rows) ? so.rows : null;
      const rowsData = [];
      if (prefilled && prefilled.length > 0) {
        prefilled.forEach(function (pr) { rowsData.push(pr); });
        const blankPad = Number.isFinite(Number(o.blankTrailingRows)) ? Number(o.blankTrailingRows) : 15;
        for (let b = 0; b < blankPad; b++) rowsData.push({ akun: "" });
      } else if (sheetMultiProyek) {
        proyekList.forEach(function (pName) {
          rowsData.push({ proyek: pName, akun: "", skip: "TIDAK", bulan: "setiap_bulan", isBlankTemplate: true });
          rowsData.push({ proyek: pName, akun: "", skip: "TIDAK", bulan: "setiap_bulan", isBlankTemplate: true });
        });
        for (let b = 0; b < 40; b++) rowsData.push({ proyek: "", akun: "", isBlankTemplate: true });
      } else {
        akunList.forEach(function (a) {
          rowsData.push({ akun: a.nama, skip: "TIDAK", bulan: "setiap_bulan", isBlankTemplate: true });
        });
        for (let b = 0; b < 25; b++) rowsData.push({ akun: "" });
      }

      const dOff = sheetIncDept ? 1 : 0;
      const pOff = sheetMultiProyek ? 1 : 0;
      const cOff = dOff + pOff;
      const idxBudgetId = 1;
      const idxDept = sheetIncDept ? 2 : 0;
      const idxProyek = sheetMultiProyek ? (2 + dOff) : 0;
      const idxNoSumber = 2 + cOff;
      const idxAkun = 3 + cOff;
      const idxNo = 4 + cOff;
      const idxTipe = 5 + cOff;
      const idxPihak = 6 + cOff;
      const idxAsset = 7 + cOff;
      const idxSkip = 8 + cOff;
      const idxNama = 9 + cOff;
      const idxKet = 10 + cOff;
      const idxBulan = 11 + cOff;
      const idxQty = 12 + cOff;
      const idxSat = 13 + cOff;
      const idxHarga = 14 + cOff;
      const idxTotal = 15 + cOff;
      const idxCompareLini = 16 + cOff;

      const letAkun = colLet(idxAkun);
      const letSkip = colLet(idxSkip);
      const letNama = colLet(idxNama);
      const letBulan = colLet(idxBulan);
      const letQty = colLet(idxQty);
      const letHarga = colLet(idxHarga);

      rowsData.forEach(function (rd, idx) {
        const rowNum = idx + 2;
        const rowDept = String(rd.departemen || sheetDept || "").trim();
        const defaultProyek = String(rd.proyek || so.proyek || "").trim();
        const defaultAkun = String(rd.akun || "").trim();
        const glDef = defaultAkun ? resolveAccountGl(defaultAkun, rowDept) : { no_akun: "", tipe_akun: "" };
        const qtyVal = rd.qty !== undefined && rd.qty !== null && rd.qty !== "" ? toNum(rd.qty) : null;
        const hargaVal = rd.harga !== undefined && rd.harga !== null && rd.harga !== "" ? toNum(rd.harga) : null;
        const rawB = rd.bulan ? String(rd.bulan) : ((defaultAkun || defaultProyek) ? "setiap_bulan" : "");
        const bulanVal = rawB === "setiap_bulan" ? "setiap_bulan" : (rawB ? (getMonthNumberStr(rawB) || rawB) : "");
        const mult = bulanVal === "setiap_bulan" ? 12 : 1;
        const skipVal = rd.skip || ((defaultAkun || defaultProyek) ? "TIDAK" : "");
        const estTotal = (skipVal === "YA" || !rd.nama) ? 0 : ((qtyVal || 0) * (hargaVal || 0) * mult);
        const assetRes = defaultAkun && !rd.isBlankTemplate && rd.nama ? (getAssetIdentity(defaultAkun, hargaVal || 0) || "-") : "";
        const tipeAkunResolved = defaultAkun && rowDept
          ? getDeptSpecificTipeAkun(defaultAkun, rowDept, String(rd.tipe_akun || glDef.tipe_akun || ""))
          : String(rd.tipe_akun || glDef.tipe_akun || "");
        const explicitLini = normalizeCompareLiniTagServer(rd.compare_lini);
        const autoInferredLini = (skipVal === "YA" || (!defaultAkun && !rd.nama))
          ? ""
          : (explicitLini || inferDefaultCompareLiniServer(defaultAkun, rowDept, rd.nama || ""));
        const compareLiniFormula =
          'IF(OR(' + letSkip + rowNum + '="YA",AND(' + letAkun + rowNum + '="",' + letNama + rowNum + '="")),"",' +
          'IF(LOWER(' + letAkun + rowNum + ')="biaya sewa kendaraan","LV",' +
          'IF(OR(ISNUMBER(SEARCH("gaji",' + letAkun + rowNum + '&" "&' + letNama + rowNum + ')),' +
          'ISNUMBER(SEARCH("salary",' + letAkun + rowNum + '&" "&' + letNama + rowNum + ')),' +
          'ISNUMBER(SEARCH("upah",' + letAkun + rowNum + '&" "&' + letNama + rowNum + ')),' +
          'ISNUMBER(SEARCH("manpower",' + letAkun + rowNum + '&" "&' + letNama + rowNum + ')),' +
          'ISNUMBER(SEARCH("man power",' + letAkun + rowNum + '&" "&' + letNama + rowNum + ')),' +
          'ISNUMBER(SEARCH("payroll",' + letAkun + rowNum + '&" "&' + letNama + rowNum + '))),"MANPOWER","UMUM")))';

        const r = wsInput.getRow(rowNum);
        r.getCell(idxBudgetId).value = rd.budget_id ? String(rd.budget_id) : "";
        r.getCell(idxBudgetId).alignment = { vertical: "middle", horizontal: "center" };
        if (sheetIncDept) {
          r.getCell(idxDept).value = rowDept;
          r.getCell(idxDept).dataValidation = { type: "list", allowBlank: true, formulae: [deptRefRange] };
        }
        if (sheetMultiProyek) {
          r.getCell(idxProyek).value = defaultProyek;
          r.getCell(idxProyek).dataValidation = { type: "list", allowBlank: true, formulae: [proyekRefRange] };
        }
        r.getCell(idxNoSumber).value = rd.no_sumber ? String(rd.no_sumber) : "";
        r.getCell(idxNoSumber).alignment = { vertical: "middle", horizontal: "center" };
        r.getCell(idxAkun).value = defaultAkun;
        r.getCell(idxNo).value = rd.no_akun
          ? String(rd.no_akun)
          : { formula: 'IF(' + letAkun + rowNum + '="","",IFERROR(VLOOKUP(' + letAkun + rowNum + ',\'Daftar Akun\'!$A:$D,3,FALSE),""))', result: glDef.no_akun || "" };
        r.getCell(idxTipe).value = (!rd.isBlankTemplate && tipeAkunResolved)
          ? tipeAkunResolved
          : { formula: 'IF(' + letAkun + rowNum + '="","",IFERROR(VLOOKUP(' + letAkun + rowNum + ',\'Daftar Akun\'!$A:$D,4,FALSE),""))', result: glDef.tipe_akun || "" };
        r.getCell(idxPihak).value = rd.nama_pihak ? String(rd.nama_pihak) : "";
        r.getCell(idxAsset).value = {
          formula: 'IF(' + letNama + rowNum + '="","",IF(OR(LOWER(' + letAkun + rowNum + ')="biaya peralatan kerja",LOWER(' + letAkun + rowNum + ')="biaya perlengkapan kantor"),IF(' + letHarga + rowNum + '>=' + Math.round(assetThreshold) + ',"Asset","Non Asset"),"-"))',
          result: assetRes
        };
        r.getCell(idxSkip).value = skipVal;
        r.getCell(idxNama).value = rd.nama ? String(rd.nama) : "";
        r.getCell(idxKet).value = rd.keterangan ? String(rd.keterangan) : "";
        r.getCell(idxBulan).value = bulanVal;
        r.getCell(idxBulan).numFmt = "@";
        r.getCell(idxBulan).alignment = { vertical: "middle", horizontal: "center" };
        r.getCell(idxQty).value = qtyVal;
        r.getCell(idxSat).value = rd.satuan ? String(rd.satuan) : "";
        r.getCell(idxHarga).value = hargaVal;
        r.getCell(idxTotal).value = {
          formula: 'IF(OR(' + letSkip + rowNum + '="YA",' + letNama + rowNum + '=""),0,IF(' + letBulan + rowNum + '="setiap_bulan",' + letQty + rowNum + '*' + letHarga + rowNum + '*12,' + letQty + rowNum + '*' + letHarga + rowNum + '))',
          result: estTotal
        };
        r.getCell(idxCompareLini).value = explicitLini
          ? explicitLini
          : { formula: compareLiniFormula, result: autoInferredLini };

        r.getCell(idxQty).numFmt = "#,##0";
        r.getCell(idxHarga).numFmt = "#,##0";
        r.getCell(idxTotal).numFmt = "#,##0";
        r.getCell(idxAsset).alignment = { vertical: "middle", horizontal: "center" };
        r.getCell(idxSkip).alignment = { vertical: "middle", horizontal: "center" };
        r.getCell(idxCompareLini).alignment = { vertical: "middle", horizontal: "center" };
        r.getCell(idxTotal).fill = subFill;
        r.height = 20;
        r.eachCell(function (c) { c.border = thinBorder; });

        r.getCell(idxAkun).dataValidation = { type: "list", allowBlank: true, formulae: [akunRefRange] };
        r.getCell(idxTipe).dataValidation = { type: "list", allowBlank: true, formulae: ['"Harga Pokok Penjualan,Beban,Beban lain-lain,Pendapatan lain"'] };
        r.getCell(idxSkip).dataValidation = { type: "list", allowBlank: true, formulae: ['"TIDAK,YA"'] };
        r.getCell(idxBulan).dataValidation = { type: "list", allowBlank: true, formulae: ['"setiap_bulan,01,02,03,04,05,06,07,08,09,10,11,12"'] };
        r.getCell(idxCompareLini).dataValidation = { type: "list", allowBlank: true, showErrorMessage: false, formulae: ['"LV,MANPOWER,UMUM"'] };
      });
    }

    const prefilled = Array.isArray(o.prefilledRows) ? o.prefilledRows : null;
    if (sheetGroups) {
      sheetGroups.forEach(function (sg) {
        writeTemplateInputSheet(sg.sheetName, sg);
      });
    } else {
      writeTemplateInputSheet("Input Budget 2027", {
        departemen: departemen,
        proyek: proyek,
        rows: prefilled,
        multiProyek: isMultiProyek,
        includeDepartemenCol: includeDepartemenCol
      });
    }

    if (prefilled || (Array.isArray(o.summaryItems) && o.summaryItems.length > 0)) {
      const wsSum = workbook.addWorksheet("Ringkasan Kuesioner", {
        views: [{ state: "frozen", ySplit: 4 }]
      });
      wsSum.columns = [
        { width: 16 }, { width: 30 }, { width: 20 },
        ...MONTH_KEYS.map(function () { return { width: 15 }; }),
        { width: 20 }
      ];
      wsSum.mergeCells("A1:P1");
      wsSum.getRow(1).getCell(1).value = String(o.summaryTitle || ("RINGKASAN KUESIONER BUDGET 2027 — " + (departemen || "Multi Departemen") + (proyek ? " (" + proyek + ")" : "")));
      wsSum.getRow(1).getCell(1).font = headerFont;
      wsSum.getRow(1).getCell(1).fill = headerFill;
      wsSum.getRow(1).height = 26;
      wsSum.mergeCells("A2:P2");
      wsSum.getRow(2).getCell(1).value = (o.scopeMeta ? o.scopeMeta + "   |   " : "") + "Pengisi: " + (namaPengisi || "-") + "   |   Batas Asset: >= Rp " + Math.round(assetThreshold).toLocaleString("id-ID") + "   |   Umur Depresiasi: " + depYears + " Tahun";
      wsSum.getRow(2).height = 20;

      const sHdr = wsSum.getRow(4);
      ["No. Akun", "Nama Akun", "Tipe Akun", ...MONTH_LABELS, "Total/Tahun (Rp)"].forEach(function (lbl, i) {
        const c = sHdr.getCell(i + 1);
        c.value = lbl;
        c.font = headerFont;
        c.fill = headerFill;
        c.border = thinBorder;
        c.alignment = { vertical: "middle", horizontal: "center" };
      });
      sHdr.height = 24;

      let sRowIdx = 5;
      (o.summaryItems || []).forEach(function (it) {
        if (it.skipped && toNum(it.total) === 0) return;
        const r = wsSum.getRow(sRowIdx);
        const gl = resolveAccountGl(it.akun, departemen);
        r.getCell(1).value = it.no_akun || gl.no_akun || "-";
        r.getCell(2).value = it.akun;
        r.getCell(3).value = departemen
          ? getDeptSpecificTipeAkun(it.akun, departemen, it.tipe_akun || gl.tipe_akun || "-")
          : (it.tipe_akun || gl.tipe_akun || "-");
        MONTH_KEYS.forEach(function (mk, mi) {
          r.getCell(4 + mi).value = toNum(it[mk]);
          r.getCell(4 + mi).numFmt = "#,##0";
        });
        r.getCell(16).value = { formula: "SUM(D" + sRowIdx + ":O" + sRowIdx + ")", result: toNum(it.total) };
        r.getCell(16).numFmt = rupiahFmt;
        r.eachCell(function (c) { c.border = thinBorder; });
        sRowIdx++;
      });
      if (sRowIdx > 5) {
        const gtRow = wsSum.getRow(sRowIdx);
        gtRow.getCell(2).value = "TOTAL KESELURUHAN";
        gtRow.getCell(16).value = { formula: "SUM(P5:P" + (sRowIdx - 1) + ")", result: toNum(o.grandTotal) };
        gtRow.getCell(16).numFmt = rupiahFmt;
        gtRow.font = { name: "Calibri", bold: true };
        gtRow.eachCell(function (c) { c.border = thinBorder; c.fill = subFill; });
      }
    }

    if (includeDepartemenCol || (sheetGroups && sheetGroups.some(function (sg) { return sg.includeDepartemenCol; }))) {
      const wsDeptRef = workbook.addWorksheet("Daftar Departemen");
      wsDeptRef.columns = [
        { header: "Departemen", key: "departemen", width: 24 },
        { header: "Keterangan", key: "ket", width: 34 }
      ];
      wsDeptRef.getRow(1).font = headerFont;
      wsDeptRef.getRow(1).fill = headerFill;
      wsDeptRef.getRow(1).height = 24;
      deptListRef.forEach(function (dName) {
        const dr = wsDeptRef.addRow({
          departemen: dName,
          ket: "Departemen terdaftar di sistem"
        });
        dr.eachCell(function (c) { c.border = thinBorder; });
      });
    }

    if (isMultiProyek || (sheetGroups && sheetGroups.some(function (sg) { return sg.multiProyek; }))) {
      const wsProjRef = workbook.addWorksheet("Daftar Proyek");
      wsProjRef.columns = [
        { header: "Nama Proyek", key: "proyek", width: 28 },
        { header: "Departemen", key: "departemen", width: 20 },
        { header: "Keterangan", key: "ket", width: 32 }
      ];
      wsProjRef.getRow(1).font = headerFont;
      wsProjRef.getRow(1).fill = headerFill;
      wsProjRef.getRow(1).height = 24;
      proyekList.forEach(function (pName) {
        const pr = wsProjRef.addRow({
          proyek: pName,
          departemen: departemen || "Semua Departemen",
          ket: "Terdaftar & siap diimpor"
        });
        pr.eachCell(function (c) { c.border = thinBorder; });
      });
    }

    const wsGuide = workbook.addWorksheet("Petunjuk Pengisian");
    wsGuide.columns = [
      { header: "No", key: "no", width: 6 },
      { header: "Bagian / Kolom", key: "kolom", width: 30 },
      { header: "Penjelasan & Aturan Pengisian", key: "aturan", width: 88 }
    ];
    wsGuide.getRow(1).font = headerFont;
    wsGuide.getRow(1).fill = headerFill;
    wsGuide.getRow(1).height = 24;
    const guideRows = [
      [1, "Departemen Terpilih", departemen ? "Dokumen ini disesuaikan untuk departemen: " + departemen : (includeDepartemenCol ? "Dokumen ini memuat beberapa departemen (kolom Departemen otomatis memfilter saat diimpor per departemen)." : "Semua akun tersedia (pilih departemen saat mengimpor di web).")],
      [2, "ID Budget (Kolom A)", "Otomatis dibuat oleh sistem (misal BG27-00001) untuk acuan update Nomor Sumber realisasi agar tidak salah sasaran. Biarkan kosong jika menambah item baru."]
    ];
    let gIdx = 3;
    if (includeDepartemenCol) {
      guideRows.push([gIdx++, "Kolom Departemen", "Menandai departemen pemilik baris. Saat file diimpor di menu Kuesioner untuk suatu Departemen, baris dari departemen lain otomatis dilewati dengan aman."]);
    }
    if (isMultiProyek) {
      guideRows.push([gIdx++, "Kolom Proyek (Multi-Proyek)", "Isi nama Proyek sesuai sheet 'Daftar Proyek'. Bisa langsung campur banyak proyek berbeda! Anda juga dapat menulis beberapa proyek dipisah koma (misal: PPA BIB, AMM MIFA) atau 'SEMUA PROYEK'."]);
    }
    guideRows.push([gIdx++, "Nomor Sumber (Sebelum Nama Akun)", "Opsional saat menyusun budget. Diisi setelah realisasi transaksi (misal nomor Bukti Jurnal / voucher Accurate) atau lewat fitur Update No. Sumber di Admin."]);
    guideRows.push([gIdx++, "Nama Akun", "Pilih atau ketik Nama Akun sesuai sheet 'Daftar Akun'. Akun baru otomatis didaftarkan saat import."]);
    guideRows.push(
      [gIdx++, "No. Akun & Tipe Akun", "Terisi otomatis dari master GL (VLOOKUP ke sheet Daftar Akun), tetap dapat diubah manual jika perlu."],
      [gIdx++, "Nama Pelanggan/Pemasok", "Opsional: isi nama toko, supplier, atau pelanggan untuk referensi Purchasing & laporan GL."],
      [gIdx++, "Identitas Asset (Otomatis)", "Terisi otomatis khusus untuk Biaya Peralatan Kerja & Biaya Perlengkapan Kantor: Harga Satuan >= Rp " + Math.round(assetThreshold).toLocaleString("id-ID") + " = Asset, < = Non Asset."],
      [gIdx++, "Skip (YA/TIDAK)", "Isi 'TIDAK' jika akun digunakan (wajib isi Nama Item), atau isi 'YA' jika akun tidak digunakan. Baris dengan Nama Item & Nama Akun kosong tidak akan diimpor."],
      [gIdx++, "Bulan (Angka 01 s/d 12)", "Pilih 'setiap_bulan' (dikali 12 bulan otomatis) atau angka bulan 01..12 (01=Jan, 02=Feb, ..., 12=Des)."],
      [gIdx++, "Penanda Compare (LV/MANPOWER)", "Kolom paling akhir terisi rumus identifikasi otomatis: 'LV' untuk Biaya Sewa Kendaraan, 'MANPOWER' untuk Gaji / HR Salary, dan 'UMUM' untuk biaya operasional (AC Part / Electrical). Anda juga dapat memilih/mengetik manual 'LV', 'MANPOWER', atau 'UMUM' agar otomatis ditandai saat Import Excel."],
      [gIdx++, "Import Ulang (Round-Trip)", "File hasil export ini mengikuti format Template Impor Kuesioner, sehingga siap diedit lalu diimpor kembali melalui menu Kuesioner -> Import dari Excel."]
    );
    guideRows.forEach(function (gr) {
      const r = wsGuide.addRow({ no: gr[0], kolom: gr[1], aturan: gr[2] });
      r.alignment = { vertical: "top", wrapText: true };
      r.height = 30;
      r.eachCell(function (c) { c.border = thinBorder; });
    });

    const wsRef = workbook.addWorksheet("Daftar Akun");
    wsRef.columns = [
      { header: "Nama Akun", key: "nama", width: 38 },
      { header: "Kategori", key: "kategori", width: 22 },
      { header: "No. Akun", key: "no_akun", width: 18 },
      { header: "Tipe Akun", key: "tipe_akun", width: 24 }
    ];
    wsRef.getRow(1).font = headerFont;
    wsRef.getRow(1).fill = headerFill;
    wsRef.getRow(1).height = 24;
    akunList.forEach(function (a) {
      const gl = resolveAccountGl(a.nama, departemen);
      const r = wsRef.addRow({
        nama: a.nama,
        kategori: a.kategori || "Lainnya",
        no_akun: gl.no_akun || "",
        tipe_akun: gl.tipe_akun || ""
      });
      r.eachCell(function (c) { c.border = thinBorder; });
    });

    return workbook;
  }

  // --- API: Download Template Excel Kuesioner (Single-Proyek & Multi-Proyek) ---
  if (url === "/api/template-excel" && req.method === "GET") {
    try {
      const query = new URL(req.url, "http://localhost").searchParams;
      const departemen = String(query.get("departemen") || "").trim();
      const mode = String(query.get("mode") || "").trim().toLowerCase();
      const isMultiProyek = mode === "multi_proyek" || mode === "multi";
      const workbook = buildKuesionerWorkbook({
        departemen: departemen,
        multiProyek: isMultiProyek,
        title: isMultiProyek ? "Template Multi-Proyek Kuesioner Budget 2027" : "Template Kuesioner Budget 2027"
      });
      const safeDept = departemen ? "_" + departemen.replace(/[^a-zA-Z0-9_-]/g, "_") : "";
      const filePrefix = isMultiProyek ? "Template_MultiProyek_Budget_2027" : "Template_Budget_2027";
      workbook.xlsx.writeBuffer().then(function (buffer) {
        res.writeHead(200, {
          "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
          "Content-Disposition": "attachment; filename=" + filePrefix + safeDept + ".xlsx"
        });
        res.end(buffer);
      }).catch(function (e) {
        res.writeHead(500, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: e.message }));
      });
    } catch (e) {
      res.writeHead(500, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ error: e.message }));
    }
    return;
  }

  // --- API: Export Data Kuesioner saat ini ke Excel (siap review & import ulang) ---
  if (url === "/api/kuesioner/export-excel" && req.method === "POST") {
    let body = "";
    req.on("data", function (c) { body += c; });
    req.on("end", async function () {
      try {
        const d = JSON.parse(body || "{}");
        const departemen = String(d.departemen || "").trim();
        const proyek = String(d.proyek || "").trim();
        const namaPengisi = String(d.nama_pengisi || "").trim();
        const collected = collectPrefilledTemplateRowsFromSubmissions([d], { includeSkipped: true });

        const workbook = buildKuesionerWorkbook({
          departemen: departemen,
          proyek: proyek,
          nama_pengisi: namaPengisi,
          title: "Export Kuesioner Budget 2027",
          prefilledRows: collected.prefilledRows,
          summaryItems: collected.summaryItems,
          grandTotal: collected.grandTotal
        });
        const buffer = await workbook.xlsx.writeBuffer();
        const safeSuffix = [departemen, proyek].filter(Boolean).join("_").replace(/[^a-zA-Z0-9_-]+/g, "_");
        res.writeHead(200, {
          "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
          "Content-Disposition": "attachment; filename=Kuesioner_Budget_2027" + (safeSuffix ? "_" + safeSuffix : "") + ".xlsx"
        });
        res.end(buffer);
      } catch (e) {
        res.writeHead(400, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: "Gagal mengekspor kuesioner: " + e.message }));
      }
    });
    return;
  }

  // --- API: Export Ringkasan Admin ke Format Template Impor Kuesioner (.xlsx) ---
  // Mendukung: per departemen, per proyek, 1 departemen x banyak proyek, 1 proyek x banyak departemen, atau multi x multi
  if (url === "/api/export-kuesioner-excel" && (req.method === "GET" || req.method === "POST")) {
    const parseExportKuesionerParams = function (rawObj) {
      const parseList = function (v) {
        if (Array.isArray(v)) {
          return Array.from(new Set(v.map(function (x) { return String(x || "").trim(); }).filter(Boolean)));
        }
        if (typeof v === "string" && v.trim()) {
          return Array.from(new Set(v.split(",").map(function (x) { return String(x || "").trim(); }).filter(Boolean)));
        }
        return [];
      };
      const depts = parseList(rawObj.depts !== undefined ? rawObj.depts : rawObj.dept);
      const proyeks = parseList(rawObj.proyeks !== undefined ? rawObj.proyeks : rawObj.proyek);
      const includeSkipped = rawObj.include_skipped === true || rawObj.include_skipped === "1" || rawObj.include_skipped === "true";
      const splitRaw = String(rawObj.split_sheets || "combined").trim().toLowerCase();
      const splitSheets = (splitRaw === "by_proyek" || splitRaw === "by_dept") ? splitRaw : "combined";
      return { depts: depts, proyeks: proyeks, includeSkipped: includeSkipped, splitSheets: splitSheets };
    };

    const runExportKuesionerFromAdmin = async function (params) {
      const deptSet = new Set(params.depts);
      const projSet = new Set(params.proyeks);
      const matchedSubs = submissions.filter(function (s) {
        const okDept = deptSet.size === 0 || deptSet.has(String(s.departemen || "").trim());
        const okProj = projSet.size === 0 || projSet.has(String(s.proyek || "").trim());
        return okDept && okProj;
      });
      if (matchedSubs.length === 0) {
        res.writeHead(404, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: "Tidak ada data pengisian kuesioner yang cocok dengan Departemen & Proyek yang dipilih." }));
        return;
      }

      const matchedDepts = Array.from(new Set(matchedSubs.map(function (s) { return String(s.departemen || "").trim(); }).filter(Boolean)));
      const matchedProyeks = Array.from(new Set(matchedSubs.map(function (s) { return String(s.proyek || "").trim(); }).filter(Boolean)));
      const pengisiNames = Array.from(new Set(matchedSubs.map(function (s) { return String(s.nama_pengisi || "").trim(); }).filter(Boolean)));
      const isSingleDept = matchedDepts.length === 1;
      const isSingleProyek = matchedProyeks.length === 1;
      const includeDepartemenCol = !isSingleDept;
      const isMultiProyek = !(isSingleDept && isSingleProyek);

      const collectedAll = collectPrefilledTemplateRowsFromSubmissions(matchedSubs, { includeSkipped: params.includeSkipped });
      let sheetGroups = null;
      if (params.splitSheets === "by_proyek" && matchedProyeks.length > 0) {
        sheetGroups = matchedProyeks.map(function (pName) {
          const groupSubs = matchedSubs.filter(function (s) { return String(s.proyek || "").trim() === pName; });
          const c = collectPrefilledTemplateRowsFromSubmissions(groupSubs, { includeSkipped: params.includeSkipped });
          const gDepts = Array.from(new Set(groupSubs.map(function (s) { return String(s.departemen || "").trim(); }).filter(Boolean)));
          return {
            sheetName: pName,
            departemen: gDepts.length === 1 ? gDepts[0] : "",
            proyek: pName,
            rows: c.prefilledRows,
            multiProyek: true,
            includeDepartemenCol: includeDepartemenCol
          };
        });
      } else if (params.splitSheets === "by_dept" && matchedDepts.length > 0) {
        sheetGroups = matchedDepts.map(function (dName) {
          const groupSubs = matchedSubs.filter(function (s) { return String(s.departemen || "").trim() === dName; });
          const c = collectPrefilledTemplateRowsFromSubmissions(groupSubs, { includeSkipped: params.includeSkipped });
          const gProyeks = Array.from(new Set(groupSubs.map(function (s) { return String(s.proyek || "").trim(); }).filter(Boolean)));
          return {
            sheetName: dName,
            departemen: dName,
            proyek: gProyeks.length === 1 ? gProyeks[0] : "",
            rows: c.prefilledRows,
            multiProyek: true,
            includeDepartemenCol: includeDepartemenCol
          };
        });
      }

      const deptLabel = isSingleDept ? matchedDepts[0] : (matchedDepts.length + " Departemen (" + matchedDepts.slice(0, 3).join(", ") + (matchedDepts.length > 3 ? ", ..." : "") + ")");
      const projLabel = isSingleProyek ? matchedProyeks[0] : (matchedProyeks.length + " Proyek (" + matchedProyeks.slice(0, 3).join(", ") + (matchedProyeks.length > 3 ? ", ..." : "") + ")");

      const workbook = buildKuesionerWorkbook({
        departemen: isSingleDept ? matchedDepts[0] : "",
        proyek: isSingleProyek ? matchedProyeks[0] : "",
        nama_pengisi: pengisiNames.slice(0, 4).join(", ") + (pengisiNames.length > 4 ? " (+" + (pengisiNames.length - 4) + ")" : ""),
        title: "Export Format Kuesioner Budget 2027 — " + deptLabel + " | " + projLabel,
        summaryTitle: "RINGKASAN BUDGET 2027 — " + (isSingleDept ? matchedDepts[0] : matchedDepts.length + " Dept") + " × " + (isSingleProyek ? matchedProyeks[0] : matchedProyeks.length + " Proyek"),
        scopeMeta: "Departemen: " + deptLabel + "   |   Proyek: " + projLabel + "   |   Pengisian: " + matchedSubs.length + " form",
        multiProyek: isMultiProyek,
        includeDepartemenCol: includeDepartemenCol,
        sheetGroups: sheetGroups,
        prefilledRows: collectedAll.prefilledRows,
        summaryItems: collectedAll.summaryItems,
        grandTotal: collectedAll.grandTotal,
        blankTrailingRows: 10
      });

      const buffer = await workbook.xlsx.writeBuffer();
      const sanitizeSlug = function (s) { return String(s || "").replace(/[^a-zA-Z0-9_-]+/g, "_").replace(/^_+|_+$/g, ""); };
      const dPart = isSingleDept ? sanitizeSlug(matchedDepts[0]) : (matchedDepts.length + "Dept");
      const pPart = isSingleProyek ? sanitizeSlug(matchedProyeks[0]) : (matchedProyeks.length + "Proyek");
      const fname = "Format_Kuesioner_" + dPart + "_" + pPart + ".xlsx";

      res.writeHead(200, {
        "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "Content-Disposition": "attachment; filename=" + fname
      });
      res.end(buffer);
    };

    if (req.method === "GET") {
      try {
        const sp = new URL(req.url, "http://localhost").searchParams;
        const parsed = parseExportKuesionerParams({
          depts: sp.getAll("depts").length > 1 ? sp.getAll("depts") : (sp.get("depts") || sp.get("dept") || ""),
          proyeks: sp.getAll("proyeks").length > 1 ? sp.getAll("proyeks") : (sp.get("proyeks") || sp.get("proyek") || ""),
          include_skipped: sp.get("include_skipped"),
          split_sheets: sp.get("split_sheets")
        });
        await runExportKuesionerFromAdmin(parsed);
      } catch (e) {
        res.writeHead(500, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: "Gagal export format kuesioner: " + e.message }));
      }
      return;
    }

    let body = "";
    req.on("data", function (c) { body += c; });
    req.on("end", async function () {
      try {
        const d = JSON.parse(body || "{}");
        const parsed = parseExportKuesionerParams(d);
        await runExportKuesionerFromAdmin(parsed);
      } catch (e) {
        res.writeHead(500, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: "Gagal export format kuesioner: " + e.message }));
      }
    });
    return;
  }

  // --- API: Import Excel ke Kuesioner (mendukung Single-Proyek 9/13 col, Multi-Proyek 14 col, Multi-Sheet per Proyek, & Admin Export 'Rekap Kebutuhan Item') ---
  if (url === "/api/import-excel" && req.method === "POST") {
    let body = "";
    req.on("data", function (c) { body += c; });
    req.on("end", async function () {
      try {
        const payload = JSON.parse(body);
        if (denyIfKuesionerClosed(req, res)) return;
        const departemen = String(payload.departemen || "").trim();
        const fileBase64 = String(payload.file_base64 || "").trim();
        if (!fileBase64) {
          res.writeHead(400, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ error: "File Excel tidak ditemukan." }));
          return;
        }
        const buffer = Buffer.from(fileBase64, "base64");
        const workbook = new ExcelJS.Workbook();
        await workbook.xlsx.load(buffer);

        const skipSheetNames = new Set([
          "petunjuk pengisian",
          "daftar akun",
          "daftar proyek",
          "daftar departemen",
          "daftar pengisian",
          "master coa gl",
          "resume bulanan per akun",
          "rincian item & akun",
          "detail per akun",
          "ringkasan bulanan",
          "per departemen",
          "per proyek",
          "asset & depresiasi",
          "ringkasan kuesioner"
        ]);
        const dataSheets = workbook.worksheets.filter(function (s) {
          return !skipSheetNames.has(String(s.name || "").trim().toLowerCase());
        });

        if (dataSheets.length === 0 && workbook.worksheets[0]) {
          dataSheets.push(workbook.worksheets[0]);
        }
        if (dataSheets.length === 0) {
          res.writeHead(400, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ error: "Sheet 'Input Budget 2027' tidak ditemukan pada file Excel." }));
          return;
        }

        const allowedNames = (departemen && settings.dept_akun_map && Array.isArray(settings.dept_akun_map[departemen]))
          ? settings.dept_akun_map[departemen]
          : AKUN.map(function (a) { return a.nama; });
        const allowedMap = new Map();
        allowedNames.forEach(function (name) {
          allowedMap.set(name.toLocaleLowerCase("id-ID"), name);
        });

        const deptActiveProyeks = (departemen && settings.dept_proyek_map && Array.isArray(settings.dept_proyek_map[departemen]) && settings.dept_proyek_map[departemen].length > 0)
          ? settings.dept_proyek_map[departemen].slice()
          : (settings.proyek || PROYEK_LIST).slice();
        const deptProyekSet = new Set(deptActiveProyeks);
        const knownProjMap = new Map();
        (settings.proyek || PROYEK_LIST).forEach(function (pName) {
          knownProjMap.set(String(pName || "").trim().toLocaleLowerCase("id-ID"), pName);
        });
        deptActiveProyeks.forEach(function (pName) {
          knownProjMap.set(String(pName || "").trim().toLocaleLowerCase("id-ID"), pName);
        });

        const monthAlias = {
          setiap_bulan: "setiap_bulan", "setiap bulan": "setiap_bulan", "semua bulan": "setiap_bulan", bulanan: "setiap_bulan",
          jan: "jan", januari: "jan", january: "jan", "01": "jan", "1": "jan",
          feb: "feb", februari: "feb", february: "feb", "02": "feb", "2": "feb",
          mar: "mar", maret: "mar", march: "mar", "03": "mar", "3": "mar",
          apr: "apr", april: "apr", "04": "apr", "4": "apr",
          mei: "mei", may: "mei", "05": "mei", "5": "mei",
          jun: "jun", juni: "jun", june: "jun", "06": "jun", "6": "jun",
          jul: "jul", juli: "jul", july: "jul", "07": "jul", "7": "jul",
          ags: "ags", agu: "ags", agustus: "ags", august: "ags", aug: "ags", "08": "ags", "8": "ags",
          sep: "sep", sept: "sep", september: "sep", "09": "sep", "9": "sep",
          okt: "okt", oct: "okt", oktober: "okt", october: "okt", "10": "okt",
          nov: "nov", november: "nov", "11": "nov",
          des: "des", dec: "des", desember: "des", december: "des", "12": "des"
        };

        const extractCellVal = function (rawVal) {
          if (rawVal === null || rawVal === undefined) return "";
          if (rawVal instanceof Date) return rawVal.toISOString().slice(0, 10);
          if (typeof rawVal === "object") {
            if (rawVal.error) return "";
            if (rawVal.result !== undefined) return extractCellVal(rawVal.result);
            if (rawVal.formula !== undefined || rawVal.sharedFormula !== undefined) return "";
            if (Array.isArray(rawVal.richText)) return rawVal.richText.map(function (t) { return t.text || ""; }).join("");
            if (rawVal.text !== undefined) return rawVal.text;
          }
          return rawVal;
        };

        const resolveOneProject = function (nameRaw) {
          const clean = String(nameRaw || "").replace(/\s+/g, " ").trim();
          if (!clean || clean === "-") return null;
          const low = clean.toLocaleLowerCase("id-ID");
          const canonicalKnown = knownProjMap.get(low);
          if (canonicalKnown) {
            return {
              proyek: canonicalKnown,
              exists_in_master: true,
              enabled_for_dept: deptProyekSet.has(canonicalKnown)
            };
          }
          return {
            proyek: clean,
            exists_in_master: false,
            enabled_for_dept: false
          };
        };

        const resolveProjectTargets = function (rawProjCell, sheetFallbackProj) {
          const rawStr = String(rawProjCell || "").replace(/\s+/g, " ").trim();
          const sourceStr = (rawStr && rawStr !== "-") ? rawStr : String(sheetFallbackProj || "").trim();
          if (!sourceStr || sourceStr === "-") return null;
          const low = sourceStr.toLocaleLowerCase("id-ID");
          if (low === "semua proyek" || low === "semua" || low === "all" || low === "all projects") {
            return deptActiveProyeks.map(function (p) {
              return { proyek: p, exists_in_master: true, enabled_for_dept: true };
            });
          }
          if (knownProjMap.has(low)) {
            return [resolveOneProject(sourceStr)];
          }
          if (sourceStr.indexOf(",") >= 0 || sourceStr.indexOf(";") >= 0) {
            const parts = sourceStr.split(/[,;]+/).map(function (s) { return s.trim(); }).filter(Boolean);
            if (parts.length > 0) {
              return parts.map(resolveOneProject).filter(Boolean);
            }
          }
          const single = resolveOneProject(sourceStr);
          return single ? [single] : null;
        };

        const akunItems = {};
        const skippedSet = new Set();
        const projectBuckets = new Map();
        const warnings = [];
        const autoAddedAccounts = [];
        const autoEnabledAccounts = [];
        let settingsModifiedByImport = false;
        let importedCount = 0;
        let anyProyekColumn = false;
        let unassignedCount = 0;

        const getOrCreateBucket = function (targetMeta) {
          const pKey = targetMeta.proyek;
          if (!projectBuckets.has(pKey)) {
            const hasExisting = !!(departemen && submissions.some(function (s) {
              return s.departemen === departemen && String(s.proyek || "").trim().toLocaleLowerCase("id-ID") === pKey.toLocaleLowerCase("id-ID");
            }));
            projectBuckets.set(pKey, {
              proyek: pKey,
              exists_in_master: targetMeta.exists_in_master,
              enabled_for_dept: targetMeta.enabled_for_dept,
              has_existing_submission: hasExisting,
              akun_items: {},
              skippedSet: new Set(),
              imported_count: 0
            });
          }
          return projectBuckets.get(pKey);
        };

        dataSheets.forEach(function (ws) {
          const wsNameTrim = String(ws.name || "").trim();
          const wsNameLow = wsNameTrim.toLowerCase();
          let headerRowNum = 1;
          let colIdxByHeader = {};
          const scanMax = Math.min(10, Math.max(1, ws.rowCount || 1));
          for (let rIdx = 1; rIdx <= scanMax; rIdx++) {
            const candidateMap = {};
            ws.getRow(rIdx).eachCell(function (cell, colNumber) {
              const hdr = String(extractCellVal(cell.value) || "").replace(/\s+/g, " ").trim().toLocaleLowerCase("id-ID");
              if (hdr && !candidateMap[hdr]) candidateMap[hdr] = colNumber;
            });
            const hasHeaderSignal = !!(
              candidateMap["nama akun"] || candidateMap["akun"] ||
              candidateMap["nama item"] || candidateMap["kebutuhan / nama barang"]
            );
            if (hasHeaderSignal) {
              headerRowNum = rIdx;
              colIdxByHeader = candidateMap;
              break;
            }
            if (rIdx === 1) colIdxByHeader = candidateMap;
          }
          if (Object.keys(colIdxByHeader).length === 0) return;

          const findCol = function (aliases, fallback) {
            for (let i = 0; i < aliases.length; i++) {
              if (colIdxByHeader[aliases[i]]) return colIdxByHeader[aliases[i]];
            }
            return fallback || 0;
          };

          const colBudgetId = findCol(["id budget", "id_budget", "budget id", "kode budget"], 0);
          const colNoSumber = findCol(["nomor sumber", "no. sumber", "no sumber", "no_sumber", "source no"], 0);
          const colProyek = findCol(["proyek", "nama proyek", "nama proyek up", "project", "site", "cabang/proyek"], 0);
          if (colProyek > 0) anyProyekColumn = true;
          const colShift = (colBudgetId === 1 ? 1 : 0) + (colNoSumber > 0 && colNoSumber <= 4 ? 1 : 0) + (colProyek > 0 && colProyek <= 3 ? 1 : 0);

          const isAdminRekapFormat = !!colIdxByHeader["kebutuhan / nama barang"] || !!colIdxByHeader["jumlah"];
          const isModernTemplate = !!colIdxByHeader["no. akun"] || !!colIdxByHeader["nama pelanggan/pemasok"] || !!colIdxByHeader["tipe akun"];
          const hasTipePihakCol = !!colIdxByHeader["tipe pelanggan/pemasok"] || !!colIdxByHeader["tipe pihak"];
          const hasAssetCol = !!colIdxByHeader["identitas asset (otomatis)"] || !!colIdxByHeader["identitas asset"];
          const modernBaseSkip = 5 + colShift + (hasTipePihakCol ? 1 : 0) + (hasAssetCol ? 1 : 0);

          const colDept = findCol(["departemen", "dept", "departement"], 0);
          const colAkun = findCol(["nama akun", "akun"], 1 + colShift);
          const colNoAkun = findCol(["no. akun", "no akun"], isModernTemplate ? 2 + colShift : 0);
          const colTipeAkun = findCol(["tipe akun"], isModernTemplate ? 3 + colShift : 0);
          const colNamaPihak = findCol(["nama pelanggan/pemasok", "nama pemasok", "pelanggan/pemasok"], isModernTemplate ? 4 + colShift : 0);
          const colTipePihak = findCol(["tipe pelanggan/pemasok", "tipe pihak"], hasTipePihakCol ? 5 + colShift : 0);
          const colSkip = findCol(["skip (ya/tidak)", "skip"], isAdminRekapFormat ? 0 : (isModernTemplate ? modernBaseSkip : 2 + colShift));
          const colNamaItem = findCol(["nama item", "kebutuhan / nama barang"], isModernTemplate ? modernBaseSkip + 1 : 3 + colShift);
          const colKet = findCol(["keterangan", "spesifikasi / alasan"], isModernTemplate ? modernBaseSkip + 2 : 4 + colShift);
          const colBulan = findCol(["bulan"], isAdminRekapFormat ? 0 : (isModernTemplate ? modernBaseSkip + 3 : 5 + colShift));
          const colTanggal = findCol(["tanggal dibutuhkan (yyyy-mm-dd)", "tanggal dibutuhkan"], 0);
          const colQty = findCol(["qty", "jumlah"], isModernTemplate ? modernBaseSkip + 4 : 6 + colShift);
          const colSatuan = findCol(["satuan"], isModernTemplate ? modernBaseSkip + 5 : 7 + colShift);
          const colHarga = findCol(["harga satuan (rp)", "estimasi harga satuan (rp)", "harga satuan"], isModernTemplate ? modernBaseSkip + 6 : 8 + colShift);
          const colCompareLini = findCol([
            "penanda compare (lv/manpower)",
            "kategori compare (lv/manpower)",
            "budget compare (lv/manpower)",
            "penanda compare",
            "kategori compare",
            "compare lini",
            "compare_lini",
            "lini compare",
            "lv/manpower",
            "budget lv/manpower"
          ], 0);

          // Jika user membuat multi-sheet per nama proyek tanpa kolom Proyek, kenali nama sheet sebagai nama proyek
          const isGenericSheetName = wsNameLow === "input budget 2027" || wsNameLow === "rekap kebutuhan item" || /^sheet\d+$/i.test(wsNameTrim);
          const sheetFallbackProj = (!isGenericSheetName && (knownProjMap.has(wsNameLow) || dataSheets.length > 1))
            ? (knownProjMap.get(wsNameLow) || wsNameTrim)
            : "";

          const rowPrefix = dataSheets.length > 1 ? ("[" + wsNameTrim + "] ") : "";
          let skippedDeptCount = 0;

          ws.eachRow(function (row, rowNumber) {
            if (rowNumber <= headerRowNum) return;
            const cellVal = function (col) {
              if (!col) return "";
              return extractCellVal(row.getCell(col).value);
            };

            const budgetIdRaw = colBudgetId ? String(cellVal(colBudgetId) || "").trim() : "";
            const noSumberRaw = colNoSumber ? String(cellVal(colNoSumber) || "").trim() : "";
            const rawDept = colDept ? String(cellVal(colDept) || "").trim() : "";
            const rawProyek = colProyek ? String(cellVal(colProyek) || "").trim() : "";
            const rawAkun = String(cellVal(colAkun) || "").trim();
            if (/^total\b|^grand total\b|^sub\s*total\b/i.test(budgetIdRaw) ||
                /^total\b|^grand total\b|^sub\s*total\b/i.test(rawDept) ||
                /^total\b|^grand total\b|^sub\s*total\b/i.test(rawProyek) ||
                /^total\b|^grand total\b|^sub\s*total\b/i.test(rawAkun)) return;
            if (departemen && rawDept && rawDept !== "-" && rawDept.toLocaleLowerCase("id-ID") !== departemen.toLocaleLowerCase("id-ID")) {
              skippedDeptCount++;
              return;
            }

            const noAkunRaw = String(cellVal(colNoAkun) || "").trim();
            const tipeAkunRaw = String(cellVal(colTipeAkun) || "").trim();
            const namaPihakRaw = String(cellVal(colNamaPihak) || "").trim();
            const tipePihakRaw = String(cellVal(colTipePihak) || "").trim();
            const rawSkip = colSkip ? String(cellVal(colSkip) || "").trim().toUpperCase() : "TIDAK";
            const namaItem = String(cellVal(colNamaItem) || "").trim();
            const keterangan = String(cellVal(colKet) || "").trim();
            let rawBulan = colBulan ? String(cellVal(colBulan) || "").trim().toLocaleLowerCase("id-ID") : "";
            if (!monthAlias[rawBulan] && rawBulan) {
              const isoB = rawBulan.match(/^\d{4}-(\d{2})-\d{2}/);
              if (isoB && monthAlias[isoB[1]]) {
                rawBulan = isoB[1];
              } else {
                const bPrefix = rawBulan.match(/^(0?[1-9]|1[0-2])(?:\s*[-/].*|\b)/);
                if (bPrefix && monthAlias[bPrefix[1]]) rawBulan = bPrefix[1];
              }
            }
            if (!rawBulan && colTanggal) {
              const tglStr = String(cellVal(colTanggal) || "").trim();
              const mMatch = tglStr.match(/^\d{4}-(\d{2})-\d{2}/);
              if (mMatch) rawBulan = mMatch[1];
            }
            const qty = toNum(cellVal(colQty));
            const satuan = String(cellVal(colSatuan) || "").trim();
            const harga = toNum(cellVal(colHarga));
            const rawCompareLini = colCompareLini ? String(cellVal(colCompareLini) || "").trim() : "";

            if (!rawAkun && !namaItem) return;
            let canonicalAkun = allowedMap.get(rawAkun.toLocaleLowerCase("id-ID"));
            if (!canonicalAkun && rawAkun) {
              // Otomatis tambahkan Nama Akun baru ke database & aktifkan untuk departemen ini!
              const reg = registerOrEnableAccount(rawAkun, {
                no_akun: noAkunRaw === "-" ? "" : noAkunRaw,
                tipe_akun: tipeAkunRaw === "-" ? "" : tipeAkunRaw,
                departemen: departemen,
                enable_all_depts: true
              });
              if (reg && reg.canonical) {
                canonicalAkun = reg.canonical;
                allowedMap.set(rawAkun.toLocaleLowerCase("id-ID"), canonicalAkun);
                allowedMap.set(canonicalAkun.toLocaleLowerCase("id-ID"), canonicalAkun);
                if (reg.changed) settingsModifiedByImport = true;
                if (reg.is_new && !autoAddedAccounts.includes(canonicalAkun)) {
                  autoAddedAccounts.push(canonicalAkun);
                } else if (!reg.is_new && reg.changed && !autoEnabledAccounts.includes(canonicalAkun)) {
                  autoEnabledAccounts.push(canonicalAkun);
                }
              }
            }
            if (!canonicalAkun) {
              warnings.push(rowPrefix + "Baris " + rowNumber + ": Nama Akun kosong dan tidak dapat diidentifikasi.");
              return;
            }

            const targetProjects = resolveProjectTargets(rawProyek, sheetFallbackProj);
            if (rawSkip === "YA" || rawSkip === "YES" || rawSkip === "TRUE") {
              skippedSet.add(canonicalAkun);
              if (targetProjects) {
                targetProjects.forEach(function (tp) {
                  const b = getOrCreateBucket(tp);
                  b.skippedSet.add(canonicalAkun);
                });
              }
              return;
            }

            if (!namaItem && qty === 0 && harga === 0) return;
            if (!namaItem) {
              warnings.push(rowPrefix + "Baris " + rowNumber + ": Nama Item kosong, diisi 'Item Tanpa Nama'.");
            }

            const bulan = monthAlias[rawBulan] || "setiap_bulan";
            if (!monthAlias[rawBulan] && rawBulan) {
              warnings.push(rowPrefix + "Baris " + rowNumber + ": Bulan '" + rawBulan + "' tidak dikenal, diset ke 'setiap_bulan'.");
            }

            const explicitExcelLini = normalizeCompareLiniTagServer(rawCompareLini);
            const inferredAutoLini = inferDefaultCompareLiniServer(canonicalAkun, rawDept || departemen, namaItem);
            let resolvedImportLini = "";
            if (explicitExcelLini === "LV" || explicitExcelLini === "MANPOWER") {
              resolvedImportLini = explicitExcelLini;
            } else if (explicitExcelLini === "UMUM" && inferredAutoLini !== "UMUM") {
              resolvedImportLini = "UMUM";
            } else if (!explicitExcelLini && (inferredAutoLini === "LV" || inferredAutoLini === "MANPOWER")) {
              resolvedImportLini = inferredAutoLini;
            }

            const builtDetail = enrichDetailItemGl({
              budget_id: (budgetIdRaw && budgetIdRaw !== "-") ? budgetIdRaw : "",
              no_sumber: (noSumberRaw && noSumberRaw !== "-") ? noSumberRaw : "",
              nama: namaItem || "Item Tanpa Nama",
              keterangan: keterangan,
              nama_pihak: namaPihakRaw === "-" ? "" : namaPihakRaw,
              tipe_pihak: tipePihakRaw === "-" ? "" : tipePihakRaw,
              no_akun: noAkunRaw === "-" ? "" : noAkunRaw,
              tipe_akun: tipeAkunRaw === "-" ? "" : tipeAkunRaw,
              compare_lini: resolvedImportLini || undefined,
              bulan: bulan,
              qty: qty,
              satuan: satuan || "UNIT",
              harga: harga,
              total: qty * harga
            }, canonicalAkun, { departemen: departemen, forceDeptRule: true });

            if (!akunItems[canonicalAkun]) akunItems[canonicalAkun] = [];
            akunItems[canonicalAkun].push(builtDetail);
            skippedSet.delete(canonicalAkun);
            importedCount++;

            if (targetProjects) {
              targetProjects.forEach(function (tp) {
                const b = getOrCreateBucket(tp);
                if (!b.akun_items[canonicalAkun]) b.akun_items[canonicalAkun] = [];
                b.akun_items[canonicalAkun].push(Object.assign({}, builtDetail));
                b.skippedSet.delete(canonicalAkun);
                b.imported_count++;
              });
            } else if (colProyek > 0) {
              unassignedCount++;
              warnings.push(rowPrefix + "Baris " + rowNumber + " (" + (namaItem || canonicalAkun) + "): Kolom Proyek kosong.");
            }
          });
          if (skippedDeptCount > 0) {
            warnings.push(rowPrefix + skippedDeptCount + " baris dilewati karena kolom Departemen pada Excel berbeda dengan departemen terpilih (" + departemen + ").");
          }
        });

        if (settingsModifiedByImport) {
          await saveSettings();
        }

        const updatedEnrichedAkun = AKUN.map(function (a) {
          const gl = resolveAccountGl(a.nama, departemen);
          return Object.assign({}, a, {
            no_akun: gl.no_akun || a.no_akun || "",
            tipe_akun: gl.tipe_akun || a.tipe_akun || "",
            has_gl_binding: !!gl.no_akun
          });
        });

        const projectGroupsOut = {};
        const detectedProyeks = [];
        projectBuckets.forEach(function (b, pName) {
          detectedProyeks.push(pName);
          if (b.has_existing_submission && departemen) {
            const existingSub = submissions.find(function (s) {
              return s.departemen === departemen && String(s.proyek || "").trim().toLocaleLowerCase("id-ID") === pName.toLocaleLowerCase("id-ID");
            });
            if (existingSub && Array.isArray(existingSub.items)) {
              Object.keys(b.akun_items).forEach(function (akName) {
                const prevAkItem = existingSub.items.find(function (it) { return it.akun === akName && !it.skipped; });
                const prevList = prevAkItem && Array.isArray(prevAkItem.detail_items) ? prevAkItem.detail_items : [];
                const rawList = Array.isArray(b.akun_items[akName]) ? b.akun_items[akName] : [];
                const expInc = expandDetailItemsServer(rawList, akName, departemen);
                const simUp = upsertDetailItemsServer(prevList, expInc, akName, departemen);
                // Map preview actions back onto raw rows sequentially
                let expCursor = 0;
                rawList.forEach(function (di) {
                  const spanLen = String(di && di.bulan || "").toLowerCase() === "setiap_bulan" ? MONTH_KEYS.length : 1;
                  const sliceActions = simUp.actions.slice(expCursor, expCursor + spanLen);
                  expCursor += spanLen;
                  di._preview_action = sliceActions.includes("update") ? "update" : "add";
                });
              });
            }
          }
          projectGroupsOut[pName] = {
            proyek: b.proyek,
            exists_in_master: b.exists_in_master,
            enabled_for_dept: b.enabled_for_dept,
            has_existing_submission: b.has_existing_submission,
            akun_items: b.akun_items,
            skipped_accounts: Array.from(b.skippedSet),
            imported_count: b.imported_count
          };
        });

        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({
          ok: true,
          has_proyek_column: anyProyekColumn,
          is_multi_proyek: detectedProyeks.length > 1 || (anyProyekColumn && detectedProyeks.length >= 1),
          detected_proyeks: detectedProyeks,
          project_groups: projectGroupsOut,
          unassigned_count: unassignedCount,
          akun_items: akunItems,
          skipped_accounts: Array.from(skippedSet),
          imported_count: importedCount,
          auto_added_accounts: autoAddedAccounts,
          auto_enabled_accounts: autoEnabledAccounts,
          updated_akun_list: updatedEnrichedAkun,
          updated_dept_akun_map: settings.dept_akun_map,
          warnings: warnings
        }));
      } catch (e) {
        res.writeHead(400, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: "Gagal membaca file Excel: " + e.message }));
      }
    });
    return;
  }

  // ---------- Helpers & API: Forecast Pendapatan 2027 & Compare Profit / Loss ----------
  function resolveDefaultForecastSiteToProyek(siteName) {
    const clean = String(siteName || "").replace(/\s+/g, " ").trim();
    if (!clean) return "";
    const list = (settings && Array.isArray(settings.proyek) ? settings.proyek : PROYEK_LIST) || [];
    const byLow = new Map(list.map(function (p) { return [String(p || "").trim().toLowerCase(), p]; }));
    const low = clean.toLowerCase();
    if (byLow.has(low)) return byLow.get(low);
    const defKeys = activeCompanyCode === "GMI" ? Object.keys(DEFAULT_FORECAST_SITE_MAP) : []; // peta bawaan = proyek GMI
    for (let i = 0; i < defKeys.length; i++) {
      if (defKeys[i].toLowerCase() === low) {
        const tgt = DEFAULT_FORECAST_SITE_MAP[defKeys[i]];
        return byLow.get(tgt.toLowerCase()) || tgt;
      }
    }
    return "";
  }

  function mapForecastSiteToProyek(siteName) {
    const clean = String(siteName || "").replace(/\s+/g, " ").trim();
    if (!clean) return "";
    const low = clean.toLowerCase();
    const list = (settings && Array.isArray(settings.proyek) ? settings.proyek : PROYEK_LIST) || [];
    const byLow = new Map(list.map(function (p) { return [String(p || "").trim().toLowerCase(), p]; }));
    const customMap = settings && settings.forecast_site_map && typeof settings.forecast_site_map === "object"
      ? settings.forecast_site_map : {};
    const customKeys = Object.keys(customMap);
    for (let i = 0; i < customKeys.length; i++) {
      if (customKeys[i].replace(/\s+/g, " ").trim().toLowerCase() === low) {
        const val = String(customMap[customKeys[i]] || "").trim();
        if (!val || val === "__NONE__") return "";
        return byLow.get(val.toLowerCase()) || val;
      }
    }
    return resolveDefaultForecastSiteToProyek(clean);
  }

  function normalizeForecastPayload(rawObj, opts) {
    const o = rawObj && typeof rawObj === "object" ? rawObj : {};
    const extra = opts && typeof opts === "object" ? opts : {};
    const fixMonthly = function (arr) {
      const m = Array.isArray(arr) ? arr : [];
      return Array.from({ length: 12 }, function (_, i) {
        return Math.round((Number(m[i]) || 0) * 100) / 100;
      });
    };
    const bySite = Array.isArray(o.by_site) ? o.by_site.map(function (r) {
      const m = fixMonthly(r.monthly);
      const sumM = Math.round(m.reduce(function (s, v) { return s + v; }, 0) * 100) / 100;
      const tot = Number.isFinite(Number(r.total)) && Number(r.total) !== 0 ? Math.round(Number(r.total) * 100) / 100 : sumM;
      const siteStr = String(r.site || "-").trim() || "-";
      return {
        part: String(r.part || "Lainnya").trim() || "Lainnya",
        site: siteStr,
        mapped_proyek: mapForecastSiteToProyek(siteStr),
        kategori: String(r.kategori || "-").trim() || "-",
        monthly: m,
        total: tot
      };
    }) : [];
    const byCustomer = Array.isArray(o.by_customer) ? o.by_customer.map(function (r) {
      const m = fixMonthly(r.monthly);
      const sumM = Math.round(m.reduce(function (s, v) { return s + v; }, 0) * 100) / 100;
      const tot = Number.isFinite(Number(r.total)) && Number(r.total) !== 0 ? Math.round(Number(r.total) * 100) / 100 : sumM;
      return {
        pic: String(r.pic || "-").trim() || "-",
        customer: String(r.customer || "-").trim() || "-",
        part: String(r.part || "Lainnya").trim() || "Lainnya",
        kategori: String(r.kategori || "-").trim() || "-",
        monthly: m,
        total: tot
      };
    }) : [];

    const sourceList = bySite.length > 0 ? bySite : byCustomer;
    const partMap = new Map();
    sourceList.forEach(function (r) {
      const pName = String(r.part || "Lainnya").trim() || "Lainnya";
      if (!partMap.has(pName)) partMap.set(pName, { part: pName, monthly: Array(12).fill(0), total: 0 });
      const acc = partMap.get(pName);
      for (let i = 0; i < 12; i++) acc.monthly[i] = Math.round((acc.monthly[i] + r.monthly[i]) * 100) / 100;
      acc.total = Math.round((acc.total + r.total) * 100) / 100;
    });
    const byPart = Array.isArray(o.by_part) && o.by_part.length > 0
      ? o.by_part.map(function (p) {
        const m = fixMonthly(p.monthly);
        return { part: String(p.part || "Lainnya").trim() || "Lainnya", monthly: m, total: Math.round((Number(p.total) || m.reduce(function (s, v) { return s + v; }, 0)) * 100) / 100 };
      })
      : Array.from(partMap.values());
    byPart.sort(function (a, b) { return b.total - a.total; });

    const monthlyTotals = sourceList.length > 0
      ? Array.from({ length: 12 }, function (_, i) {
        return Math.round(sourceList.reduce(function (s, r) { return s + r.monthly[i]; }, 0) * 100) / 100;
      })
      : fixMonthly(o.monthly_totals);
    const totalPendapatan = sourceList.length > 0
      ? Math.round(sourceList.reduce(function (s, r) { return s + r.total; }, 0) * 100) / 100
      : Math.round((Number(o.total_pendapatan) || monthlyTotals.reduce(function (s, v) { return s + v; }, 0)) * 100) / 100;

    return {
      source_file: String(extra.source_file || o.source_file || "Forecast 2027.xlsx"),
      imported_at: String(extra.imported_at || o.imported_at || new Date().toISOString()),
      imported_by: String(extra.imported_by || o.imported_by || "Admin"),
      is_default_seed: extra.is_default_seed !== undefined ? !!extra.is_default_seed : !!o.is_default_seed,
      source_type: (extra.is_default_seed !== undefined ? extra.is_default_seed : o.is_default_seed) ? "default_file" : "uploaded",
      detected_sheets: Array.isArray(o.detected_sheets) ? o.detected_sheets : [],
      monthly_totals: monthlyTotals,
      total_pendapatan: totalPendapatan,
      by_part: byPart,
      by_site: bySite,
      by_customer: byCustomer
    };
  }

  function getActiveForecast() {
    if (forecastOverride && typeof forecastOverride === "object") {
      return normalizeForecastPayload(forecastOverride, { is_default_seed: false });
    }
    if (defaultForecastSeed && typeof defaultForecastSeed === "object") {
      return normalizeForecastPayload(defaultForecastSeed, { is_default_seed: true });
    }
    return normalizeForecastPayload({ source_file: "Belum ada file Forecast diimpor", by_site: [], by_customer: [], by_part: [], monthly_totals: Array(12).fill(0), total_pendapatan: 0 }, { is_default_seed: false });
  }

  async function saveForecastOverride(obj) {
    forecastOverride = normalizeForecastPayload(obj, { is_default_seed: false });
    if (db.isRemote) {
      await db.saveForecast(forecastOverride);
      dbCacheTimestamps.forecast = Date.now();
      return forecastOverride;
    }
    fs.writeFileSync(FORECAST_OVERRIDE_FILE, JSON.stringify(forecastOverride, null, 2), "utf8");
    return forecastOverride;
  }

  async function clearForecastOverride() {
    forecastOverride = null;
    if (db.isRemote) {
      await db.clearForecast();
      dbCacheTimestamps.forecast = Date.now();
      return;
    }
    if (fs.existsSync(FORECAST_OVERRIDE_FILE)) fs.unlinkSync(FORECAST_OVERRIDE_FILE);
  }

  function readZipSelectedServer(rawBuf, predicate) {
    let eocd = -1;
    for (let i = rawBuf.length - 22; i >= Math.max(0, rawBuf.length - 66000); i--) {
      if (rawBuf[i] === 0x50 && rawBuf[i + 1] === 0x4b && rawBuf[i + 2] === 0x05 && rawBuf[i + 3] === 0x06) {
        eocd = i;
        break;
      }
    }
    if (eocd < 0) throw new Error("File bukan arsip Excel (.xlsx) yang valid.");
    const totalEntries = rawBuf.readUInt16LE(eocd + 10);
    const cdOffset = rawBuf.readUInt32LE(eocd + 16);
    const entries = new Map();
    let ptr = cdOffset;
    for (let i = 0; i < totalEntries; i++) {
      if (rawBuf.readUInt32LE(ptr) !== 0x02014b50) break;
      const method = rawBuf.readUInt16LE(ptr + 10);
      const compSize = rawBuf.readUInt32LE(ptr + 20);
      const fnLen = rawBuf.readUInt16LE(ptr + 28);
      const exLen = rawBuf.readUInt16LE(ptr + 30);
      const cmLen = rawBuf.readUInt16LE(ptr + 32);
      const lfhOff = rawBuf.readUInt32LE(ptr + 42);
      const name = rawBuf.slice(ptr + 46, ptr + 46 + fnLen).toString("utf8");
      ptr += 46 + fnLen + exLen + cmLen;
      if (!predicate || predicate(name)) entries.set(name, { method, compSize, lfhOff });
    }
    const out = {};
    entries.forEach(function (info, name) {
      const lo = info.lfhOff;
      const fnLen = rawBuf.readUInt16LE(lo + 26);
      const exLen = rawBuf.readUInt16LE(lo + 28);
      const start = lo + 30 + fnLen + exLen;
      const slice = rawBuf.slice(start, start + info.compSize);
      if (info.method === 0) out[name] = slice.toString("utf8");
      else if (info.method === 8) out[name] = zlib.inflateRawSync(slice).toString("utf8");
    });
    return out;
  }

  function decodeXmlEntitiesServer(s) {
    return String(s || "")
      .replace(/&amp;/g, "&")
      .replace(/&lt;/g, "<")
      .replace(/&gt;/g, ">")
      .replace(/&quot;/g, '"')
      .replace(/&apos;/g, "'")
      .replace(/&#x([0-9a-fA-F]+);/g, function (_, h) { return String.fromCharCode(parseInt(h, 16)); })
      .replace(/&#(\d+);/g, function (_, n) { return String.fromCharCode(Number(n)); });
  }

  function colRefToIdxServer(ref) {
    const letters = String(ref || "").replace(/\d+/g, "");
    let n = 0;
    for (let i = 0; i < letters.length; i++) n = n * 26 + (letters.charCodeAt(i) - 64);
    return Math.max(0, n - 1);
  }

  function parseSheetXmlLinearServer(xml, sharedStrings) {
    const rows = [];
    let pos = 0;
    while (true) {
      const rStart = xml.indexOf("<row", pos);
      if (rStart < 0) break;
      const rTagEnd = xml.indexOf(">", rStart);
      if (rTagEnd < 0) break;
      if (xml[rTagEnd - 1] === "/") { pos = rTagEnd + 1; continue; }
      const rClose = xml.indexOf("</row>", rTagEnd);
      if (rClose < 0) break;
      const rowAttrs = xml.slice(rStart, rTagEnd);
      const rNumM = /\br="(\d+)"/.exec(rowAttrs);
      const rowBody = xml.slice(rTagEnd + 1, rClose);
      pos = rClose + 6;
      const rNum = rNumM ? Number(rNumM[1]) : (rows.length + 1);
      const cells = [];
      let hasAny = false;
      let cPos = 0;
      let autoCol = 0;
      while (true) {
        const cStart = rowBody.indexOf("<c", cPos);
        if (cStart < 0) break;
        const nextCh = rowBody[cStart + 2];
        if (nextCh !== " " && nextCh !== ">" && nextCh !== "/") { cPos = cStart + 2; continue; }
        const cTagEnd = rowBody.indexOf(">", cStart);
        if (cTagEnd < 0) break;
        if (rowBody[cTagEnd - 1] === "/") { cPos = cTagEnd + 1; autoCol++; continue; }
        const cClose = rowBody.indexOf("</c>", cTagEnd);
        if (cClose < 0) break;
        const attrs = rowBody.slice(cStart, cTagEnd);
        const body = rowBody.slice(cTagEnd + 1, cClose);
        cPos = cClose + 4;
        const refM = /\br="([A-Z]+\d+)"/.exec(attrs);
        const tM = /\bt="([^"]+)"/.exec(attrs);
        const cIdx = refM ? colRefToIdxServer(refM[1]) : autoCol;
        autoCol = cIdx + 1;
        const t = tM ? tM[1] : "";
        let val = "";
        if (t === "inlineStr") {
          const parts = [];
          for (const tm of body.matchAll(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g)) parts.push(decodeXmlEntitiesServer(tm[1]));
          val = parts.join("");
        } else {
          const vM = /<v>([\s\S]*?)<\/v>/.exec(body);
          if (vM) {
            if (t === "s") val = sharedStrings[Number(vM[1])] || "";
            else if (t === "str" || t === "b" || t === "e") val = decodeXmlEntitiesServer(vM[1]);
            else val = Number(vM[1]);
          }
        }
        if (val !== "" && val !== null && val !== undefined && !(typeof val === "number" && Number.isNaN(val))) {
          cells[cIdx] = val;
          hasAny = true;
        }
      }
      if (hasAny) rows.push({ rNum, cells });
    }
    return rows;
  }

  function parseForecastWorkbookBuffer(rawBuf, fileName, importedBy) {
    const metaFiles = readZipSelectedServer(rawBuf, function (n) {
      return n === "xl/workbook.xml" || n === "xl/_rels/workbook.xml.rels" || n === "xl/sharedStrings.xml";
    });
    const wbXml = metaFiles["xl/workbook.xml"] || "";
    const relsXml = metaFiles["xl/_rels/workbook.xml.rels"] || "";
    const ssXml = metaFiles["xl/sharedStrings.xml"] || "";
    const ridTarget = {};
    for (const m of relsXml.matchAll(/<Relationship[^>]+>/g)) {
      const idM = /\bId="([^"]+)"/.exec(m[0]);
      const tgtM = /\bTarget="([^"]+)"/.exec(m[0]);
      if (idM && tgtM) {
        const cleanTgt = tgtM[1].replace(/^\/+/, "");
        ridTarget[idM[1]] = cleanTgt.startsWith("xl/") ? cleanTgt : "xl/" + cleanTgt;
      }
    }
    const allSheets = [];
    for (const m of wbXml.matchAll(/<sheet[^>]+>/g)) {
      const nameM = /\bname="([^"]+)"/.exec(m[0]);
      const ridM = /\br:id="([^"]+)"/.exec(m[0]);
      if (nameM && ridM && ridTarget[ridM[1]]) allSheets.push({ name: decodeXmlEntitiesServer(nameM[1]), path: ridTarget[ridM[1]] });
    }
    if (allSheets.length === 0) throw new Error("Tidak ada worksheet ditemukan pada file Excel.");

    const sharedStrings = [];
    for (const m of ssXml.matchAll(/<si\b[^>]*>([\s\S]*?)<\/si>/g)) {
      const parts = [];
      for (const tm of m[1].matchAll(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g)) parts.push(decodeXmlEntitiesServer(tm[1]));
      sharedStrings.push(parts.join(""));
    }

    let targetSheets = allSheets.filter(function (s) { return /^summary/i.test(s.name.trim()); });
    if (targetSheets.length === 0) {
      targetSheets = allSheets.slice(0, 3);
    }
    const targetPathSet = new Set(targetSheets.map(function (s) { return s.path; }));
    const sheetXmls = readZipSelectedServer(rawBuf, function (n) { return targetPathSet.has(n); });
    const parsedSheets = {};
    targetSheets.forEach(function (s) {
      if (sheetXmls[s.path]) parsedSheets[s.name] = parseSheetXmlLinearServer(sheetXmls[s.path], sharedStrings);
    });

    const findMonthColumns = function (headerCells) {
      const mKeys = [
        ["jan", "januari", "january"], ["feb", "februari", "february"], ["mar", "maret", "march"],
        ["apr", "april"], ["mei", "may"], ["jun", "juni", "june"],
        ["jul", "juli", "july"], ["ags", "agt", "agu", "agustus", "august", "aug"],
        ["sep", "sept", "september"], ["okt", "oct", "oktober", "october"], ["nov", "november"],
        ["des", "dec", "desember", "december"]
      ];
      const mCols = [];
      for (let m = 0; m < 12; m++) {
        let foundIdx = -1;
        for (let c = 0; c < headerCells.length; c++) {
          const txt = String(headerCells[c] || "").replace(/\s+/g, " ").trim().toLowerCase();
          if (!txt) continue;
          if (mKeys[m].some(function (alias) { return txt === alias || new RegExp("\\b" + alias + "\\b", "i").test(txt); }) && !txt.includes("jan-des")) {
            foundIdx = c;
            break;
          }
        }
        mCols.push(foundIdx);
      }
      return mCols;
    };

    const byCustomer = [];
    const bySite = [];
    const byPartRaw = [];

    Object.keys(parsedSheets).forEach(function (sName) {
      const rows = parsedSheets[sName];
      if (!rows || rows.length === 0) return;
      let hdrRow = rows[0];
      for (let r = 0; r < Math.min(8, rows.length); r++) {
        const mTest = findMonthColumns(rows[r].cells);
        if (mTest.filter(function (x) { return x >= 0; }).length >= 6) {
          hdrRow = rows[r];
          break;
        }
      }
      const mCols = findMonthColumns(hdrRow.cells);
      if (mCols.filter(function (x) { return x >= 0; }).length < 6) return;

      const hdrLow = hdrRow.cells.map(function (v) { return String(v || "").replace(/\s+/g, " ").trim().toLowerCase(); });
      const findColBy = function (preds) {
        for (let c = 0; c < hdrLow.length; c++) {
          if (preds.some(function (fn) { return fn(hdrLow[c]); })) return c;
        }
        return -1;
      };
      const colPic = findColBy([function (h) { return h === "pic" || h.includes("sales") && !h.includes("sum"); }]);
      const colCust = findColBy([function (h) { return h.includes("customer") || h.includes("client") || h.includes("pelanggan"); }]);
      const colPart = findColBy([function (h) { return h.includes("part") || h.includes("lini") || h.includes("produk"); }]);
      const colSite = findColBy([function (h) { return h === "site" || h.includes("proyek") || h.includes("project") || h.includes("cabang"); }]);
      const colKat = findColBy([function (h) { return h.includes("kategori") || h.includes("category"); }]);
      const colTotal = findColBy([function (h) { return h.includes("total") || h.includes("jan-des"); }]);

      let curPic = "", curCust = "", curPart = "", curSite = "";
      rows.forEach(function (rowObj) {
        if (rowObj.rNum <= hdrRow.rNum) return;
        const c = rowObj.cells;
        const firstNonEmpty = String(c[0] !== undefined ? c[0] : "").trim().toLowerCase();
        const isTotalRow = c.some(function (v, idx) {
          return idx <= 4 && /^(grand\s*total|total\s*keseluruhan|sub\s*total)$/i.test(String(v || "").trim());
        }) || firstNonEmpty === "grand total";
        if (isTotalRow) return;

        if (colPic >= 0 && c[colPic] !== undefined && String(c[colPic]).trim()) { curPic = String(c[colPic]).trim(); curCust = ""; curPart = ""; }
        if (colCust >= 0 && c[colCust] !== undefined && String(c[colCust]).trim()) { curCust = String(c[colCust]).trim(); curPart = ""; }
        if (colSite >= 0 && c[colSite] !== undefined && String(c[colSite]).trim()) { curSite = String(c[colSite]).trim(); }
        if (colPart >= 0 && c[colPart] !== undefined && String(c[colPart]).trim()) { curPart = String(c[colPart]).trim(); if (colSite >= 0 && c[colSite] === undefined) curSite = ""; }
        if (colSite >= 0 && c[colSite] !== undefined && String(c[colSite]).trim()) { curSite = String(c[colSite]).trim(); }

        const kat = colKat >= 0 && c[colKat] !== undefined ? String(c[colKat]).trim() : "";
        const monthly = mCols.map(function (ci) { return ci >= 0 ? Math.round((Number(c[ci]) || 0) * 100) / 100 : 0; });
        const monthSum = Math.round(monthly.reduce(function (s, v) { return s + v; }, 0) * 100) / 100;
        const rawTot = colTotal >= 0 && c[colTotal] !== undefined ? Number(c[colTotal]) : monthSum;
        const total = Math.round((Number.isFinite(rawTot) ? rawTot : monthSum) * 100) / 100;
        if (!kat && !curSite && !curCust && total === 0 && monthly.every(function (v) { return v === 0; })) return;

        if (colCust >= 0 && curCust) {
          byCustomer.push({ pic: curPic || "-", customer: curCust, part: curPart || "Lainnya", kategori: kat || "-", monthly: monthly, total: total });
        }
        if (colSite >= 0 && curSite) {
          bySite.push({ part: curPart || "Lainnya", site: curSite, mapped_proyek: mapForecastSiteToProyek(curSite), kategori: kat || "-", monthly: monthly, total: total });
        }
        if (colCust < 0 && colSite < 0 && colPart >= 0 && curPart) {
          byPartRaw.push({ part: curPart, monthly: monthly, total: total });
        }
      });
    });

    if (byCustomer.length === 0 && bySite.length === 0 && byPartRaw.length === 0) {
      throw new Error("Tidak ditemukan data tabel Forecast bulanan (SUMMARY / SUMMARY (2)) yang valid di dalam file Excel.");
    }
    return normalizeForecastPayload({
      source_file: fileName || "Forecast 2027.xlsx",
      imported_at: new Date().toISOString(),
      imported_by: importedBy || "Admin",
      is_default_seed: false,
      detected_sheets: Object.keys(parsedSheets),
      by_part: bySite.length === 0 && byCustomer.length === 0 ? byPartRaw : undefined,
      by_site: bySite,
      by_customer: byCustomer
    }, { is_default_seed: false });
  }

  if (url === "/api/forecast/sites" && req.method === "GET") {
    const active = getActiveForecast();
    const customMap = normalizeForecastSiteMapObj(settings.forecast_site_map);
    const siteSet = new Map();
    (active.by_site || []).forEach(function (r) {
      const s = String(r.site || "").replace(/\s+/g, " ").trim();
      if (s && s !== "-" && !siteSet.has(s.toLowerCase())) {
        siteSet.set(s.toLowerCase(), { site: s, in_forecast: true });
      }
    });
    Object.keys(customMap).forEach(function (k) {
      const low = k.toLowerCase();
      if (!siteSet.has(low)) {
        siteSet.set(low, { site: k, in_forecast: false });
      }
    });
    const customByLow = new Map(Object.keys(customMap).map(function (k) { return [k.toLowerCase(), customMap[k]]; }));
    const siteRows = Array.from(siteSet.values()).sort(function (a, b) {
      return a.site.localeCompare(b.site, "id-ID");
    }).map(function (item) {
      const cVal = customByLow.get(item.site.toLowerCase());
      const defProj = resolveDefaultForecastSiteToProyek(item.site);
      const resProj = mapForecastSiteToProyek(item.site);
      return {
        site: item.site,
        in_forecast: item.in_forecast,
        default_proyek: defProj,
        custom_value: cVal !== undefined ? cVal : null,
        resolved_proyek: resProj
      };
    });
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify({
      ok: true,
      source_file: active.source_file || "-",
      proyek: settings.proyek || PROYEK_LIST.slice(),
      forecast_site_map: customMap,
      sites: siteRows
    }));
    return;
  }

  if (url === "/api/forecast" && req.method === "GET") {
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ ok: true, forecast: getActiveForecast() }));
    return;
  }

  if (url === "/api/forecast" && req.method === "POST") {
    let body = "";
    req.on("data", function (c) { body += c; });
    req.on("end", async function () {
      try {
        const payload = JSON.parse(body || "{}");
        const src = payload.forecast && typeof payload.forecast === "object" ? payload.forecast : payload;
        if (!Array.isArray(src.by_site) && !Array.isArray(src.by_customer) && !Array.isArray(src.by_part)) {
          res.writeHead(400, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ error: "Payload data Forecast tidak valid." }));
          return;
        }
        const saved = await saveForecastOverride(src);
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ ok: true, forecast: saved }));
      } catch (e) {
        res.writeHead(400, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: "Gagal menyimpan data Forecast: " + e.message }));
      }
    });
    return;
  }

  if (url === "/api/forecast" && req.method === "DELETE") {
    try {
      await clearForecastOverride();
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ ok: true, forecast: getActiveForecast() }));
    } catch (e) {
      res.writeHead(500, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ error: "Gagal mereset data Forecast: " + e.message }));
    }
    return;
  }

  if (url === "/api/forecast/import-excel" && req.method === "POST") {
    let body = "";
    req.on("data", function (c) { body += c; });
    req.on("end", async function () {
      try {
        const payload = JSON.parse(body || "{}");
        const fileBase64 = String(payload.file_base64 || "").trim();
        const fileName = String(payload.file_name || "Forecast_2027.xlsx").trim();
        const importedBy = String(payload.imported_by || "Upload Admin").trim();
        if (!fileBase64) {
          res.writeHead(400, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ error: "File Excel Forecast tidak ditemukan." }));
          return;
        }
        const rawBuf = Buffer.from(fileBase64, "base64");
        const parsedForecast = parseForecastWorkbookBuffer(rawBuf, fileName, importedBy);
        const saved = await saveForecastOverride(parsedForecast);
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ ok: true, forecast: saved }));
      } catch (e) {
        res.writeHead(400, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: "Gagal membaca file Excel Forecast: " + e.message }));
      }
    });
    return;
  }

  if (url === "/api/forecast/template-excel" && req.method === "GET") {
    try {
      const active = getActiveForecast();
      const wb = new ExcelJS.Workbook();
      wb.creator = getCompanyInfo().name;
      wb.title = "Template Budget Forecast Pendapatan 2027";
      const headerFont = { name: "Calibri", bold: true, color: { argb: "FFFFFFFF" }, size: 11 };
      const headerFill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF1E3A8A" } };
      const thinBorder = {
        top: { style: "thin", color: { argb: "FFCBD5E1" } },
        bottom: { style: "thin", color: { argb: "FFCBD5E1" } },
        left: { style: "thin", color: { argb: "FFCBD5E1" } },
        right: { style: "thin", color: { argb: "FFCBD5E1" } }
      };

      // Sheet 1: SUMMARY (2) — per Part II x Site x Kategori
      const ws2 = wb.addWorksheet("SUMMARY (2)", { views: [{ state: "frozen", ySplit: 3 }] });
      ws2.getRow(1).getCell(1).value = "BUDGET FORECAST PENDAPATAN 2027 PER PART & SITE (" + getCompanyInfo().name.toUpperCase() + ")";
      ws2.getRow(1).getCell(1).font = { name: "Calibri", bold: true, size: 12, color: { argb: "FF1E3A8A" } };
      const hdr2 = ["Part II", "Site", "Kategori", "Sum of Sales Jan", "Sum of Sales Feb", "Sum of Sales Mar", "Sum of Sales Apr", "Sum of Sales Mei", "Sum of Sales Jun", "Sum of Sales Jul", "Sum of Sales Ags", "Sum of Sales Sept", "Sum of Sales Okt", "Sum of Sales Nov", "Sum of Sales Des", "Sum of Total Rp Jan-Des"];
      const rH2 = ws2.getRow(3);
      hdr2.forEach(function (h, i) {
        const c = rH2.getCell(i + 1);
        c.value = h; c.font = headerFont; c.fill = headerFill; c.border = thinBorder; c.alignment = { vertical: "middle", horizontal: "center", wrapText: true };
      });
      rH2.height = 28;
      ws2.columns = [
        { width: 16 }, { width: 26 }, { width: 16 },
        ...MONTH_KEYS.map(function () { return { width: 16 }; }),
        { width: 22 }
      ];
      const seedSites = active.by_site && active.by_site.length > 0
        ? active.by_site
        : PROYEK_LIST.map(function (p) { return { part: "Electrical", site: p, kategori: "Supply Only", monthly: Array(12).fill(0), total: 0 }; });
      seedSites.forEach(function (s, idx) {
        const rn = idx + 4;
        const row = ws2.getRow(rn);
        row.getCell(1).value = s.part;
        row.getCell(2).value = s.site;
        row.getCell(3).value = s.kategori || "Supply Only";
        for (let m = 0; m < 12; m++) {
          row.getCell(4 + m).value = Number(s.monthly[m]) || 0;
          row.getCell(4 + m).numFmt = "#,##0";
        }
        row.getCell(16).value = { formula: "SUM(D" + rn + ":O" + rn + ")", result: Number(s.total) || 0 };
        row.getCell(16).numFmt = "#,##0";
        row.eachCell(function (c) { c.border = thinBorder; });
      });

      // Sheet 2: SUMMARY — per PIC x Customer x Part II x Kategori
      const ws1 = wb.addWorksheet("SUMMARY", { views: [{ state: "frozen", ySplit: 3 }] });
      ws1.getRow(1).getCell(1).value = "BUDGET FORECAST PENDAPATAN 2027 PER PIC & CUSTOMER";
      ws1.getRow(1).getCell(1).font = { name: "Calibri", bold: true, size: 12, color: { argb: "FF1E3A8A" } };
      const hdr1 = ["PIC", "Customer / Client", "Part II", "Kategori", "Sum of Sales Jan", "Sum of Sales Feb", "Sum of Sales Mar", "Sum of Sales Apr", "Sum of Sales Mei", "Sum of Sales Jun", "Sum of Sales Jul", "Sum of Sales Ags", "Sum of Sales Sept", "Sum of Sales Okt", "Sum of Sales Nov", "Sum of Sales Des", "Sum of Total Rp Jan-Des"];
      const rH1 = ws1.getRow(3);
      hdr1.forEach(function (h, i) {
        const c = rH1.getCell(i + 1);
        c.value = h; c.font = headerFont; c.fill = headerFill; c.border = thinBorder; c.alignment = { vertical: "middle", horizontal: "center", wrapText: true };
      });
      rH1.height = 28;
      ws1.columns = [
        { width: 22 }, { width: 32 }, { width: 16 }, { width: 16 },
        ...MONTH_KEYS.map(function () { return { width: 16 }; }),
        { width: 22 }
      ];
      (active.by_customer || []).forEach(function (cu, idx) {
        const rn = idx + 4;
        const row = ws1.getRow(rn);
        row.getCell(1).value = cu.pic;
        row.getCell(2).value = cu.customer;
        row.getCell(3).value = cu.part;
        row.getCell(4).value = cu.kategori || "Supply Only";
        for (let m = 0; m < 12; m++) {
          row.getCell(5 + m).value = Number(cu.monthly[m]) || 0;
          row.getCell(5 + m).numFmt = "#,##0";
        }
        row.getCell(17).value = { formula: "SUM(E" + rn + ":P" + rn + ")", result: Number(cu.total) || 0 };
        row.getCell(17).numFmt = "#,##0";
        row.eachCell(function (c) { c.border = thinBorder; });
      });

      const buffer = await wb.xlsx.writeBuffer();
      res.writeHead(200, {
        "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "Content-Disposition": "attachment; filename=Template_Forecast_Pendapatan_2027.xlsx"
      });
      res.end(buffer);
    } catch (e) {
      res.writeHead(500, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ error: "Gagal membuat template Forecast: " + e.message }));
    }
    return;
  }

  if (url === "/api/compare/export-excel" && req.method === "POST") {
    let body = "";
    req.on("data", function (c) { body += c; });
    req.on("end", async function () {
      try {
        const payload = JSON.parse(body || "{}");
        const monthlyRows = Array.isArray(payload.monthly_rows) ? payload.monthly_rows : [];
        const siteRows = Array.isArray(payload.site_rows) ? payload.site_rows : [];
        const partRows = Array.isArray(payload.part_rows) ? payload.part_rows : [];
        const customerRows = Array.isArray(payload.customer_rows) ? payload.customer_rows : [];
        const meta = payload.meta && typeof payload.meta === "object" ? payload.meta : {};

        const wb = new ExcelJS.Workbook();
        wb.creator = getCompanyInfo().name;
        wb.title = "Laporan Compare Budget Biaya vs Forecast Pendapatan 2027";
        const hFont = { name: "Calibri", bold: true, color: { argb: "FFFFFFFF" }, size: 11 };
        const hFill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF1E3A8A" } };
        const thinBorder = {
          top: { style: "thin", color: { argb: "FFCBD5E1" } },
          bottom: { style: "thin", color: { argb: "FFCBD5E1" } },
          left: { style: "thin", color: { argb: "FFCBD5E1" } },
          right: { style: "thin", color: { argb: "FFCBD5E1" } }
        };
        const rpFmt = '"Rp "#,##0';

        // Sheet 1: Compare P&L Bulanan
        const wsPnl = wb.addWorksheet("Compare P&L Bulanan", { views: [{ state: "frozen", ySplit: 4 }] });
        wsPnl.mergeCells("A1:J1");
        wsPnl.getRow(1).getCell(1).value = "COMPARE BUDGET BIAYA KUESIONER VS FORECAST PENDAPATAN 2027 — " + getCompanyInfo().name.toUpperCase();
        wsPnl.getRow(1).getCell(1).font = { name: "Calibri", bold: true, color: { argb: "FFFFFFFF" }, size: 13 };
        wsPnl.getRow(1).getCell(1).fill = hFill;
        wsPnl.getRow(1).height = 28;
        wsPnl.mergeCells("A2:J2");
        wsPnl.getRow(2).getCell(1).value = "Source Forecast: " + (meta.source_file || "-") + "   |   Basis Biaya: " + (meta.cost_mode_label || "Belanja + Depresiasi") + "   |   Simulasi HPP: Rp " + Math.round(Number(meta.cogs_rp) || 0).toLocaleString("id-ID");
        wsPnl.getRow(2).getCell(1).font = { name: "Calibri", bold: true, size: 10, color: { argb: "FF1E3A8A" } };

        const pnlCols = ["Bulan", "Forecast Pendapatan (Rp)", "Biaya Belanja Kuesioner (Rp)", "Depresiasi Otomatis (Rp)", "Simulasi HPP (Rp)", "Total Biaya (Rp)", "Laba / (Rugi) Bersih (Rp)", "Margin (%)", "Laba Kumulatif (Rp)", "Status"];
        const rPnlH = wsPnl.getRow(4);
        pnlCols.forEach(function (lbl, i) {
          const c = rPnlH.getCell(i + 1);
          c.value = lbl; c.font = hFont; c.fill = hFill; c.border = thinBorder; c.alignment = { vertical: "middle", horizontal: "center", wrapText: true };
        });
        rPnlH.height = 28;
        wsPnl.columns = [
          { width: 16 }, { width: 24 }, { width: 24 }, { width: 22 }, { width: 20 },
          { width: 24 }, { width: 24 }, { width: 12 }, { width: 24 }, { width: 16 }
        ];
        monthlyRows.forEach(function (mr, idx) {
          const r = wsPnl.getRow(5 + idx);
          r.getCell(1).value = mr.label || "-";
          r.getCell(2).value = Math.round(Number(mr.revenue) || 0);
          r.getCell(3).value = Math.round(Number(mr.cost_kuesioner) || 0);
          r.getCell(4).value = Math.round(Number(mr.cost_dep) || 0);
          r.getCell(5).value = Math.round(Number(mr.cost_cogs) || 0);
          r.getCell(6).value = Math.round(Number(mr.total_cost) || 0);
          r.getCell(7).value = Math.round(Number(mr.profit) || 0);
          r.getCell(8).value = (Number(mr.margin_pct) || 0) / 100;
          r.getCell(9).value = Math.round(Number(mr.cumulative_profit) || 0);
          r.getCell(10).value = (Number(mr.profit) || 0) >= 0 ? "UNTUNG / SURPLUS" : "RUGI / DEFISIT";
          [2, 3, 4, 5, 6, 7, 9].forEach(function (ci) { r.getCell(ci).numFmt = rpFmt; });
          r.getCell(8).numFmt = "0.0%";
          r.eachCell(function (c) { c.border = thinBorder; });
        });

        // Sheet 2: Compare per Site & Proyek
        const wsSite = wb.addWorksheet("Compare per Site & Proyek", { views: [{ state: "frozen", ySplit: 1 }] });
        const siteHdr = ["Site / Proyek", "Status Mapping Proyek", "Forecast Pendapatan (Rp)", "Biaya Kuesioner (Rp)", "Simulasi HPP (Rp)", "Total Biaya (Rp)", "Laba / (Rugi) (Rp)", "Margin (%)", "Status"];
        siteHdr.forEach(function (lbl, i) {
          const c = wsSite.getRow(1).getCell(i + 1);
          c.value = lbl; c.font = hFont; c.fill = hFill; c.border = thinBorder; c.alignment = { vertical: "middle", horizontal: "center", wrapText: true };
        });
        wsSite.getRow(1).height = 28;
        wsSite.columns = [{ width: 28 }, { width: 24 }, { width: 22 }, { width: 22 }, { width: 20 }, { width: 22 }, { width: 22 }, { width: 12 }, { width: 18 }];
        siteRows.forEach(function (sr, idx) {
          const r = wsSite.getRow(2 + idx);
          r.getCell(1).value = sr.name || "-";
          r.getCell(2).value = sr.mapping_label || "-";
          r.getCell(3).value = Math.round(Number(sr.revenue) || 0);
          r.getCell(4).value = Math.round(Number(sr.cost_kuesioner) || 0);
          r.getCell(5).value = Math.round(Number(sr.cost_cogs) || 0);
          r.getCell(6).value = Math.round(Number(sr.total_cost) || 0);
          r.getCell(7).value = Math.round(Number(sr.profit) || 0);
          r.getCell(8).value = (Number(sr.margin_pct) || 0) / 100;
          r.getCell(9).value = (Number(sr.profit) || 0) >= 0 ? "UNTUNG" : "RUGI / COST CENTER";
          [3, 4, 5, 6, 7].forEach(function (ci) { r.getCell(ci).numFmt = rpFmt; });
          r.getCell(8).numFmt = "0.0%";
          r.eachCell(function (c) { c.border = thinBorder; });
        });

        // Sheet 3: Forecast Customer (SUMMARY)
        const wsCust = wb.addWorksheet("Forecast Customer (SUMMARY)", { views: [{ state: "frozen", ySplit: 1 }] });
        ["PIC", "Customer / Client", "Part II", "Kategori", ...MONTH_LABELS, "Total 2027 (Rp)"].forEach(function (lbl, i) {
          const c = wsCust.getRow(1).getCell(i + 1);
          c.value = lbl; c.font = hFont; c.fill = hFill; c.border = thinBorder;
        });
        wsCust.getRow(1).height = 26;
        wsCust.columns = [{ width: 22 }, { width: 32 }, { width: 15 }, { width: 16 }, ...MONTH_KEYS.map(function () { return { width: 16 }; }), { width: 22 }];
        customerRows.forEach(function (cu, idx) {
          const r = wsCust.getRow(2 + idx);
          r.getCell(1).value = cu.pic || "-";
          r.getCell(2).value = cu.customer || "-";
          r.getCell(3).value = cu.part || "-";
          r.getCell(4).value = cu.kategori || "-";
          for (let m = 0; m < 12; m++) {
            r.getCell(5 + m).value = Math.round(Number(cu.monthly && cu.monthly[m]) || 0);
            r.getCell(5 + m).numFmt = rpFmt;
          }
          r.getCell(17).value = Math.round(Number(cu.total) || 0);
          r.getCell(17).numFmt = rpFmt;
          r.eachCell(function (c) { c.border = thinBorder; });
        });

        // Sheet 4: Forecast Part II
        const wsPart = wb.addWorksheet("Forecast Lini (Part II)", { views: [{ state: "frozen", ySplit: 1 }] });
        ["Part II / Lini Bisnis", ...MONTH_LABELS, "Total 2027 (Rp)"].forEach(function (lbl, i) {
          const c = wsPart.getRow(1).getCell(i + 1);
          c.value = lbl; c.font = hFont; c.fill = hFill; c.border = thinBorder;
        });
        wsPart.getRow(1).height = 26;
        wsPart.columns = [{ width: 22 }, ...MONTH_KEYS.map(function () { return { width: 16 }; }), { width: 22 }];
        partRows.forEach(function (pr, idx) {
          const r = wsPart.getRow(2 + idx);
          r.getCell(1).value = pr.part || "-";
          for (let m = 0; m < 12; m++) {
            r.getCell(2 + m).value = Math.round(Number(pr.monthly && pr.monthly[m]) || 0);
            r.getCell(2 + m).numFmt = rpFmt;
          }
          r.getCell(14).value = Math.round(Number(pr.total) || 0);
          r.getCell(14).numFmt = rpFmt;
          r.eachCell(function (c) { c.border = thinBorder; });
        });

        const buffer = await wb.xlsx.writeBuffer();
        res.writeHead(200, {
          "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
          "Content-Disposition": "attachment; filename=Compare_Budget_vs_Forecast_2027.xlsx"
        });
        res.end(buffer);
      } catch (e) {
        res.writeHead(400, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: "Gagal mengekspor laporan Compare: " + e.message }));
      }
    });
    return;
  }

  if (url === "/api/compare/simulasi-hpp" && req.method === "POST") {
    let body = "";
    req.on("data", function (c) { body += c; });
    req.on("end", async function () {
      try {
        const d = JSON.parse(body || "{}");
        const rawRp = d.cogs_rp !== undefined ? d.cogs_rp : d.compare_cogs_rp;
        const parsed = toNum(rawRp);
        if (rawRp === undefined || rawRp === null || String(rawRp).trim() === "" || !Number.isFinite(parsed) || parsed < 0) {
          res.writeHead(400, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ error: "Nominal simulasi HPP harus berupa angka Rupiah >= 0." }));
          return;
        }
        settings.compare_cogs_rp = normalizeCompareCogsRp(parsed);
        settings.compare_cogs_updated_at = new Date().toISOString();
        await saveSettings();
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({
          ok: true,
          compare_cogs_rp: settings.compare_cogs_rp,
          compare_cogs_updated_at: settings.compare_cogs_updated_at
        }));
      } catch (e) {
        res.writeHead(400, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: "Gagal menyimpan simulasi HPP: " + e.message }));
      }
    });
    return;
  }

  // --- Static file ---
  if (url === "/") url = "/index.html";
  const safeUrl = path.normalize(url).replace(/^(\.\.[\/\\])+/, "");
  const filePath = path.resolve(PUBLIC_DIR, safeUrl.replace(/^[\/\\]+/, ""));
  if (!filePath.startsWith(path.resolve(PUBLIC_DIR) + path.sep)) {
    res.writeHead(403, { "Content-Type": "text/plain" });
    res.end("Forbidden");
    return;
  }
  const ext = path.extname(filePath).toLowerCase();
  const mime = { ".html": "text/html", ".js": "application/javascript", ".css": "text/css", ".json": "application/json", ".png": "image/png", ".webp": "image/webp", ".svg": "image/svg+xml" };

  const notFound = function () {
    res.writeHead(404, { "Content-Type": "text/html" });
    res.end("<h3>404 Tidak ditemukan</h3><p><a href='index.html'>Kembali ke kuesioner</a></p>");
  };
  fs.stat(filePath, function (statErr, info) {
    if (statErr || !info.isFile()) return notFound();
    // Selalu validasi ulang (ETag -> 304 bila tidak berubah) agar browser lama tidak memakai JS/CSS basi.
    const etag = 'W/"' + info.size.toString(16) + "-" + Math.floor(info.mtimeMs).toString(16) + '"';
    const cacheHeaders = { "Cache-Control": "no-cache", "ETag": etag, "Last-Modified": info.mtime.toUTCString() };
    if (req.headers["if-none-match"] === etag) {
      res.writeHead(304, cacheHeaders);
      res.end();
      return;
    }
    fs.readFile(filePath, function (err, content) {
      if (err) return notFound();
      res.writeHead(200, Object.assign({ "Content-Type": mime[ext] || "application/octet-stream" }, cacheHeaders));
      res.end(content);
    });
  });
}

// Jalankan fn untuk satu company di dalam lock yang sama dengan request biasa (tanpa objek response).
function runWithCompanyTask(code, fn) {
  const prev = companyLockTail;
  let release;
  companyLockTail = new Promise(function (resolve) { release = resolve; });
  return prev.then(async function () {
    const timer = setTimeout(release, COMPANY_LOCK_MAX_MS);
    try {
      activateCompany(code);
      return await fn();
    } finally {
      clearTimeout(timer);
      release();
    }
  });
}

// Total pengajuan per departemen (aturan sama dengan /api/summary: item skipped tidak dihitung).
// Dikelompokkan per nama departemen asli + nama efektif (alias) agar klien bisa mencocokkan keduanya.
function computeDeptTotalsForBara() {
  const byDept = {};
  submissions.forEach(function (s) {
    const raw = String(s.departemen || "").replace(/\s+/g, " ").trim();
    if (!raw) return;
    const eff = resolveEffectiveDeptServer(raw, true) || raw;
    const row = byDept[raw] || (byDept[raw] = { departemen: raw, efektif: eff, total: 0, item_count: 0, _akun: new Set(), _proyek: new Set() });
    (s.items || []).forEach(function (it) {
      if (it.skipped) return;
      row.total += Number(it.total) || 0;
      row.item_count += 1;
      if (it.akun) row._akun.add(it.akun);
    });
    if (s.proyek) row._proyek.add(s.proyek);
  });
  return Object.values(byDept).map(function (r) {
    return { departemen: r.departemen, efektif: r.efektif, total: r.total, item_count: r.item_count, akun_count: r._akun.size, proyek_count: r._proyek.size };
  }).sort(function (a, b) { return b.total - a.total; });
}

// --- API: ringkasan budget per departemen untuk Dashboard Smart BARA (read-only, tanpa sesi Budget) ---
// Dipanggil bara.lourdes.cloud dengan access token Supabase user. Akses & company divalidasi sama seperti SSO;
// akun LOURDES mendapat data GMI dan GIS sekaligus. Tidak membuat / mengubah sesi Budget.
function handleBaraDeptTotals(req, res) {
  res.setHeader("X-Frame-Options", "DENY");
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("X-Robots-Tag", "noindex, nofollow");
  res.setHeader("Cache-Control", "no-store");
  const send = function (status, obj) {
    if (res.writableEnded) return;
    res.writeHead(status, { "Content-Type": "application/json" });
    res.end(JSON.stringify(obj));
  };
  if (!isSameOriginRequest(req)) return send(403, { error: "Permintaan ditolak (origin tidak sah)." });
  return new Promise(function (resolve) {
    let body = "";
    let tooLarge = false;
    req.on("data", function (c) {
      body += c;
      if (body.length > 32 * 1024) { tooLarge = true; req.destroy(); }
    });
    req.on("error", function () { resolve(); });
    req.on("end", async function () {
      try {
        if (tooLarge) return;
        let d = {};
        try { d = JSON.parse(body || "{}"); } catch (_) {}
        const authResult = await db.authenticateAccessToken(d.access_token, "");
        const companies = authResult.ok ? authResult.allowed_companies
          : (authResult.code === "choose_company" ? authResult.companies : null);
        if (!companies || !companies.length) {
          return send(authResult.status || 403, { error: authResult.error || "Akun tidak memiliki akses Budget.", companies: [] });
        }
        const result = [];
        for (let i = 0; i < companies.length; i++) {
          const code = companies[i];
          if (!COMPANIES[code]) continue;
          const rows = await runWithCompanyTask(code, async function () {
            await loadDatabaseState({ settings: true, submissions: true }, false);
            return computeDeptTotalsForBara();
          });
          result.push({ company: code, company_name: getCompanyInfo(code).name, by_dept: rows });
        }
        send(200, { generated_at: new Date().toISOString(), companies: result });
      } catch (e) {
        console.error("[bara dept-totals]", e && e.stack || e);
        send(500, { error: "Gagal memuat data budget departemen." });
      } finally {
        resolve();
      }
    });
  });
}

// Pintu masuk: request data (/api/* selain health & auth) berjalan di dalam lock company user.
async function handleRequest(req, res) {
  const rawUrl = String(req.url || "").split("?")[0];
  if (rawUrl === "/api/bara/dept-totals" && req.method === "POST") return handleBaraDeptTotals(req, res);
  if (rawUrl.startsWith("/api/bara/approval/") && req.method === "POST") return handleBaraApproval(req, res, rawUrl);
  const needsCompanyState = rawUrl.startsWith("/api/") && rawUrl !== "/api/health" && !rawUrl.startsWith("/api/auth/");
  const user = needsCompanyState ? getSessionUser(req) : null;
  if (!user) return handleRequestInner(req, res); // tanpa sesi: inner membalas 401 / statis / login
  return runWithCompany(user.company, res, function () { return handleRequestInner(req, res); });
}

// Pengaman: satu error tak tertangani tidak boleh mematikan proses
// (di Node 22 unhandledRejection = crash -> container restart -> 502/503 di Coolify).
function safeHandleRequest(req, res) {
  Promise.resolve()
    .then(function () { return handleRequest(req, res); })
    .catch(function (err) {
      console.error("[request error]", req.method, req.url, err && err.stack || err);
      try {
        if (!res.headersSent) {
          res.writeHead(500, { "Content-Type": "application/json" });
        }
        if (!res.writableEnded) res.end(JSON.stringify({ error: "Terjadi kesalahan server" }));
      } catch (_e) { /* koneksi sudah putus */ }
    });
}

process.on("unhandledRejection", function (reason) {
  console.error("[unhandledRejection]", reason && reason.stack || reason);
});
process.on("uncaughtException", function (err) {
  console.error("[uncaughtException]", err && err.stack || err);
});

if (require.main === module) {
  const server = http.createServer(safeHandleRequest);
  // Samakan dengan idle timeout reverse proxy (Traefik) agar tidak terjadi 502 pada koneksi keep-alive basi
  server.keepAliveTimeout = 65000;
  server.headersTimeout = 66000;
  server.listen(PORT, "0.0.0.0", function () {
    console.log("\n==========================================");
    console.log("  APLIKASI KUESIONER BUDGET 2027");
    console.log("==========================================");
    console.log("  Kuesioner : http://localhost:" + PORT + "/");
    console.log("  Admin     : http://localhost:" + PORT + "/admin.html");
    console.log("==========================================\n");
  });
}

module.exports = safeHandleRequest;
