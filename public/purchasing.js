const MONTH_KEYS = ["jan","feb","mar","apr","mei","jun","jul","ags","sep","okt","nov","des"];
const MONTH_LABELS = ["Januari","Februari","Maret","April","Mei","Juni","Juli","Agustus","September","Oktober","November","Desember"];

let submissions = [];
let settings = { asset_threshold: 5000000, depreciation_years: 5 };
let glMaster = { accounts: [], pihak_list: [], tipe_pihak_list: ["Pemasok", "Pelanggan", "Internal / Karyawan", "Lainnya"] };
let pihakTipeMap = {};
let glAccountMap = {};
let purchasingRows = [];
let purchasingRowMap = new Map(); // rowKey -> row (O(1) lookup)
let pendingChanges = new Map(); // rowKey -> { nama_pihak, tipe_pihak, harga, purchasing_marked, purchasing_status, purchasing_note }
let selectedRowKeys = new Set();
let adminAuthorization = "";
let lastPurchasingAuditId = "";
let purchasingCurrentPage = 1;
let purchasingPageSize = 100;
let purchasingSearchTimer = null;
let purchasingKpiTimer = null;
let purchasingDelegationReady = false;

function fmtRp(n) {
  return Math.round(Number(n) || 0).toLocaleString("id-ID");
}

function escapeHtml(t) {
  return String(t || "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
}

function showToast(msg, type) {
  const c = document.getElementById("toastContainer");
  if (!c) return;
  const el = document.createElement("div");
  el.className = "toast toast-" + (type || "info");
  el.textContent = msg;
  c.appendChild(el);
  setTimeout(() => el.remove(), 3500);
}

function createAdminAuthorization(password) {
  const bytes = new TextEncoder().encode("admin:" + password);
  let binary = "";
  bytes.forEach(b => { binary += String.fromCharCode(b); });
  return "Basic " + btoa(binary);
}

async function fetchWithAdminAuth(url, options) {
  const opts = Object.assign({}, options || {});
  opts.headers = Object.assign({}, opts.headers || {});
  let response = await fetch(url, opts);
  if (response.status === 401) {
    window.location.href = "/login.html?next=" + encodeURIComponent(window.location.pathname + window.location.search);
    throw new Error("Sesi login berakhir. Mengalihkan ke login...");
  }
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || "Permintaan gagal.");
  return data;
}

function getAssetThreshold() {
  const v = Number(settings.asset_threshold);
  return Number.isFinite(v) && v >= 0 ? v : 5000000;
}

function isAssetTrackedAccount(akunName) {
  const low = String(akunName || "").trim().toLowerCase();
  return low === "biaya peralatan kerja" || low === "biaya perlengkapan kantor";
}

function getAssetTypeForRow(akunName, unitPrice) {
  if (!isAssetTrackedAccount(akunName)) return "";
  return (Number(unitPrice) || 0) >= getAssetThreshold() ? "Asset" : "Non Asset";
}

async function loadPurchasingData() {
  const statusEl = document.getElementById("statusPurchasing");
  if (statusEl) statusEl.innerHTML = '<span class="muted">Memuat seluruh data pengisian &amp; master pemasok...</span>';
  initPurchasingTableDelegation();
  try {
    const [subs, settingsResp, glResp] = await Promise.all([
      fetchWithAdminAuth("/api/submissions"),
      fetch("/api/settings").then(r => r.json()).catch(() => ({})),
      fetch("/api/gl-master").then(r => r.json()).catch(() => null)
    ]);
    submissions = Array.isArray(subs) ? subs : [];
    if (settingsResp && typeof settingsResp === "object") settings = settingsResp;
    if (glResp && Array.isArray(glResp.accounts)) glMaster = glResp;

    pihakTipeMap = {};
    glAccountMap = {};
    (glMaster.accounts || []).forEach(a => { glAccountMap[a.nama] = a; });
    (glMaster.pihak_list || []).forEach(p => {
      if (p.nama) pihakTipeMap[p.nama.trim().toLowerCase()] = p.tipe || "Pemasok";
    });
    const dl = document.getElementById("purchasingDatalistPemasok");
    if (dl) {
      dl.innerHTML = (glMaster.pihak_list || []).map(p => `<option value="${escapeHtml(p.nama)}">${escapeHtml(p.tipe || "Pemasok")}</option>`).join("");
    }

    pendingChanges.clear();
    selectedRowKeys.clear();
    populatePurchasingFilters();
    rebuildPurchasingRows();
    renderPurchasingKPI();
    renderPurchasingTable();
    updateDirtyBar();
    if (statusEl) statusEl.textContent = "";
  } catch (err) {
    console.error(err);
    if (statusEl) statusEl.innerHTML = `<span class="err-msg">❌ ${escapeHtml(err.message)}</span>`;
  }
}

function populatePurchasingFilters() {
  const fillSelect = (id, vals, defaultLabel) => {
    const sel = document.getElementById(id);
    if (!sel) return;
    const prev = sel.value;
    sel.innerHTML = `<option value="">${escapeHtml(defaultLabel)}</option>` +
      vals.map(v => `<option value="${escapeHtml(v)}">${escapeHtml(v)}</option>`).join("");
    if (vals.includes(prev)) sel.value = prev;
  };
  fillSelect("fPurDept", [...new Set(submissions.map(s => s.departemen).filter(Boolean))].sort(), "Semua");
  fillSelect("fPurProyek", [...new Set(submissions.map(s => s.proyek).filter(Boolean))].sort(), "Semua");
  const akuns = new Set();
  submissions.forEach(s => (s.items || []).forEach(it => { if (!it.skipped && it.akun) akuns.add(it.akun); }));
  fillSelect("fPurAkun", [...akuns].sort(), "Semua Akun");
}

function isBiayaPeralatanKerjaAccount(akunName) {
  return String(akunName || "").trim().toLowerCase() === "biaya peralatan kerja";
}

function isServiceOrProduksiDept(departemen) {
  const norm = String(departemen || "").trim().toLowerCase();
  if (!norm) return false;
  return /\b(service|servis|produksi|production)\b/.test(norm) ||
    norm.includes("service") || norm.includes("produksi") || norm.includes("production");
}

function getPurchasingDeptTipeAkun(akunName, departemen, fallbackTipe) {
  const dpt = String(departemen || "").trim();
  if (isBiayaPeralatanKerjaAccount(akunName) && dpt) {
    return isServiceOrProduksiDept(dpt) ? "Harga Pokok Penjualan" : "Beban";
  }
  return fallbackTipe;
}

function getPurchasingTipeBadgeClass(tipe) {
  const t = String(tipe || "").toLowerCase();
  if (t.includes("pokok")) return "tipe-hpp";
  if (t.includes("pendapatan")) return "tipe-pendapatan";
  if (t.includes("lain")) return "tipe-beban-lain";
  return "tipe-beban";
}

function rebuildPurchasingRows() {
  const groupRecurring = !document.getElementById("chkGroupRecurring") || document.getElementById("chkGroupRecurring").checked;
  const rows = [];

  submissions.forEach(sub => {
    (sub.items || []).forEach(it => {
      if (it.skipped || !Array.isArray(it.detail_items)) return;
      const details = it.detail_items;
      const gl = glAccountMap[it.akun] || {};
      const resolveTipe = rawTipe => getPurchasingDeptTipeAkun(it.akun, sub.departemen, rawTipe || it.tipe_akun || gl.tipe_akun || "");

      const fmtBulanNum = bVal => {
        if (bVal === "setiap_bulan") return "01–12";
        const idxM = MONTH_KEYS.indexOf(String(bVal || "").toLowerCase());
        return idxM >= 0 ? String(idxM + 1).padStart(2, "0") : (bVal || "01");
      };

      if (!groupRecurring) {
        details.forEach((di, idx) => {
          const nama = String(di.nama || "").trim();
          const qty = Number(di.qty) || 0;
          const harga = Number(di.harga) || 0;
          if (!nama && qty === 0 && harga === 0) return;
          const mult = di.bulan === "setiap_bulan" ? 12 : 1;
          rows.push({
            rowKey: `${sub.id}||${it.akun}||single||${idx}`,
            budget_id: di.budget_id || "",
            no_sumber: di.no_sumber || "",
            submission_id: sub.id,
            departemen: sub.departemen || "-",
            proyek: sub.proyek || "-",
            nama_pengisi: sub.nama_pengisi || "-",
            akun: it.akun,
            no_akun: di.no_akun || it.no_akun || gl.no_akun || "",
            tipe_akun: resolveTipe(di.tipe_akun),
            detail_indices: [idx],
            bulan: di.bulan || "jan",
            bulanLabel: fmtBulanNum(di.bulan || "jan"),
            mult,
            nama: nama || "Item Tanpa Nama",
            keterangan: String(di.keterangan || "").trim(),
            qty,
            satuan: String(di.satuan || "UNIT").trim() || "UNIT",
            origHarga: harga,
            origNamaPihak: String(di.nama_pihak || "").trim(),
            origTipePihak: String(di.tipe_pihak || "").trim(),
            origMarked: !!di.purchasing_marked,
            origStatus: String(di.purchasing_status || "").trim(),
            origNote: String(di.purchasing_note || "").trim()
          });
        });
        return;
      }

      // Gabungkan item yang identik lintas bulan saat bulan adalah 12 bulan terpisah
      const groups = new Map();
      details.forEach((di, idx) => {
        const nama = String(di.nama || "").trim();
        const qty = Number(di.qty) || 0;
        const harga = Number(di.harga) || 0;
        if (!nama && qty === 0 && harga === 0) return;
        if (di.bulan === "setiap_bulan") {
          rows.push({
            rowKey: `${sub.id}||${it.akun}||rec||${idx}`,
            budget_id: di.budget_id || "",
            no_sumber: di.no_sumber || "",
            submission_id: sub.id,
            departemen: sub.departemen || "-",
            proyek: sub.proyek || "-",
            nama_pengisi: sub.nama_pengisi || "-",
            akun: it.akun,
            no_akun: di.no_akun || it.no_akun || gl.no_akun || "",
            tipe_akun: resolveTipe(di.tipe_akun),
            detail_indices: [idx],
            bulan: "setiap_bulan",
            bulanLabel: "01–12",
            mult: 12,
            nama: nama || "Item Tanpa Nama",
            keterangan: String(di.keterangan || "").trim(),
            qty,
            satuan: String(di.satuan || "UNIT").trim() || "UNIT",
            origHarga: harga,
            origNamaPihak: String(di.nama_pihak || "").trim(),
            origTipePihak: String(di.tipe_pihak || "").trim(),
            origMarked: !!di.purchasing_marked,
            origStatus: String(di.purchasing_status || "").trim(),
            origNote: String(di.purchasing_note || "").trim()
          });
          return;
        }
        const gKey = [
          nama, String(di.keterangan || "").trim(), String(di.no_sumber || "").trim(),
          String(di.nama_pihak || "").trim(), String(di.tipe_pihak || "").trim(),
          qty, String(di.satuan || "").trim(), harga,
          !!di.purchasing_marked, String(di.purchasing_status || "").trim(), String(di.purchasing_note || "").trim()
        ].join("||");
        if (!groups.has(gKey)) groups.set(gKey, []);
        groups.get(gKey).push({ di, idx });
      });

      groups.forEach((entryList, gKey) => {
        const monthsPresent = new Set(entryList.map(e => e.di.bulan));
        const allTwelve = MONTH_KEYS.every(m => monthsPresent.has(m)) && entryList.length >= 12;
        if (allTwelve && entryList.length % 12 === 0) {
          // Pecah per set 12 bulan (biasanya 1 set)
          const byM = {};
          entryList.forEach(e => {
            if (!byM[e.di.bulan]) byM[e.di.bulan] = [];
            byM[e.di.bulan].push(e);
          });
          while (MONTH_KEYS.every(m => byM[m] && byM[m].length > 0)) {
            const batch = MONTH_KEYS.map(m => byM[m].shift());
            const rep = batch[0].di;
            const lastRep = batch[11] && batch[11].di;
            const firstBid = rep.budget_id || "";
            const lastBid = (lastRep && lastRep.budget_id) || "";
            const rangeBid = (firstBid && lastBid && lastBid !== firstBid)
              ? `${firstBid}..${lastBid.replace(/^BG\d+-/, "")}`
              : firstBid;
            const repIdxList = batch.map(b => b.idx);
            rows.push({
              rowKey: `${sub.id}||${it.akun}||set12||${repIdxList[0]}`,
              budget_id: rangeBid,
              no_sumber: rep.no_sumber || "",
              submission_id: sub.id,
              departemen: sub.departemen || "-",
              proyek: sub.proyek || "-",
              nama_pengisi: sub.nama_pengisi || "-",
              akun: it.akun,
              no_akun: rep.no_akun || it.no_akun || gl.no_akun || "",
              tipe_akun: resolveTipe(rep.tipe_akun),
              detail_indices: repIdxList,
              bulan: "setiap_bulan",
              bulanLabel: "01–12",
              mult: 12,
              nama: String(rep.nama || "Item Tanpa Nama").trim(),
              keterangan: String(rep.keterangan || "").trim(),
              qty: Number(rep.qty) || 0,
              satuan: String(rep.satuan || "UNIT").trim() || "UNIT",
              origHarga: Number(rep.harga) || 0,
              origNamaPihak: String(rep.nama_pihak || "").trim(),
              origTipePihak: String(rep.tipe_pihak || "").trim(),
              origMarked: !!rep.purchasing_marked,
              origStatus: String(rep.purchasing_status || "").trim(),
              origNote: String(rep.purchasing_note || "").trim()
            });
          }
          // Sisa bila > 12x
          Object.values(byM).flat().forEach(({ di, idx }) => {
            rows.push({
              rowKey: `${sub.id}||${it.akun}||rem||${idx}`,
              budget_id: di.budget_id || "",
              no_sumber: di.no_sumber || "",
              submission_id: sub.id,
              departemen: sub.departemen || "-",
              proyek: sub.proyek || "-",
              nama_pengisi: sub.nama_pengisi || "-",
              akun: it.akun,
              no_akun: di.no_akun || it.no_akun || gl.no_akun || "",
              tipe_akun: resolveTipe(di.tipe_akun),
              detail_indices: [idx],
              bulan: di.bulan || "jan",
              bulanLabel: fmtBulanNum(di.bulan || "jan"),
              mult: 1,
              nama: String(di.nama || "Item Tanpa Nama").trim(),
              keterangan: String(di.keterangan || "").trim(),
              qty: Number(di.qty) || 0,
              satuan: String(di.satuan || "UNIT").trim() || "UNIT",
              origHarga: Number(di.harga) || 0,
              origNamaPihak: String(di.nama_pihak || "").trim(),
              origTipePihak: String(di.tipe_pihak || "").trim(),
              origMarked: !!di.purchasing_marked,
              origStatus: String(di.purchasing_status || "").trim(),
              origNote: String(di.purchasing_note || "").trim()
            });
          });
        } else {
          entryList.forEach(({ di, idx }) => {
            rows.push({
              rowKey: `${sub.id}||${it.akun}||one||${idx}`,
              budget_id: di.budget_id || "",
              no_sumber: di.no_sumber || "",
              submission_id: sub.id,
              departemen: sub.departemen || "-",
              proyek: sub.proyek || "-",
              nama_pengisi: sub.nama_pengisi || "-",
              akun: it.akun,
              no_akun: di.no_akun || it.no_akun || gl.no_akun || "",
              tipe_akun: resolveTipe(di.tipe_akun),
              detail_indices: [idx],
              bulan: di.bulan || "jan",
              bulanLabel: fmtBulanNum(di.bulan || "jan"),
              mult: 1,
              nama: String(di.nama || "Item Tanpa Nama").trim(),
              keterangan: String(di.keterangan || "").trim(),
              qty: Number(di.qty) || 0,
              satuan: String(di.satuan || "UNIT").trim() || "UNIT",
              origHarga: Number(di.harga) || 0,
              origNamaPihak: String(di.nama_pihak || "").trim(),
              origTipePihak: String(di.tipe_pihak || "").trim(),
              origMarked: !!di.purchasing_marked,
              origStatus: String(di.purchasing_status || "").trim(),
              origNote: String(di.purchasing_note || "").trim()
            });
          });
        }
      });
    });
  });

  purchasingRows = rows.sort((a, b) => {
    const dCmp = a.departemen.localeCompare(b.departemen);
    if (dCmp !== 0) return dCmp;
    const pCmp = a.proyek.localeCompare(b.proyek);
    if (pCmp !== 0) return pCmp;
    return a.akun.localeCompare(b.akun) || a.nama.localeCompare(b.nama);
  });

  purchasingRowMap = new Map();
  purchasingRows.forEach(r => {
    r._baseSearchHay = [
      r.budget_id, r.no_sumber, r.departemen, r.proyek, r.akun, r.no_akun, r.nama, r.keterangan
    ].filter(Boolean).join(" ").toLowerCase();
    purchasingRowMap.set(r.rowKey, r);
  });
  purchasingCurrentPage = 1;
}

function getEffectiveRow(row) {
  const ed = pendingChanges.get(row.rowKey);
  const nama_pihak = ed && ed.nama_pihak !== undefined ? ed.nama_pihak : row.origNamaPihak;
  const tipe_pihak = ed && ed.tipe_pihak !== undefined ? ed.tipe_pihak : row.origTipePihak;
  const harga = ed && ed.harga !== undefined ? ed.harga : row.origHarga;
  const purchasing_marked = ed && ed.purchasing_marked !== undefined ? ed.purchasing_marked : row.origMarked;
  const purchasing_status = ed && ed.purchasing_status !== undefined ? ed.purchasing_status : row.origStatus;
  const purchasing_note = ed && ed.purchasing_note !== undefined ? ed.purchasing_note : row.origNote;
  const annualTotal = row.qty * harga * row.mult;
  const asset_type = getAssetTypeForRow(row.akun, harga);
  return {
    nama_pihak,
    tipe_pihak,
    harga,
    purchasing_marked,
    purchasing_status,
    purchasing_note,
    annualTotal,
    asset_type,
    isDirty: !!ed
  };
}

function schedulePurchasingKpiRefresh() {
  if (purchasingKpiTimer) clearTimeout(purchasingKpiTimer);
  purchasingKpiTimer = setTimeout(() => {
    purchasingKpiTimer = null;
    renderPurchasingKPI();
  }, 180);
}

function setRowFieldChange(rowKey, patch, opts) {
  const row = purchasingRowMap.get(rowKey);
  if (!row) return;
  const current = Object.assign({}, pendingChanges.get(rowKey) || {});
  Object.assign(current, patch);

  const sameVendor = (current.nama_pihak === undefined || current.nama_pihak === row.origNamaPihak) &&
    (current.tipe_pihak === undefined || current.tipe_pihak === row.origTipePihak);
  const sameHarga = current.harga === undefined || Number(current.harga) === Number(row.origHarga);
  const sameMark = (current.purchasing_marked === undefined || !!current.purchasing_marked === row.origMarked) &&
    (current.purchasing_status === undefined || current.purchasing_status === row.origStatus);
  const sameNote = current.purchasing_note === undefined || current.purchasing_note === row.origNote;

  if (sameVendor && sameHarga && sameMark && sameNote) {
    pendingChanges.delete(rowKey);
  } else {
    pendingChanges.set(rowKey, current);
  }
  if (!opts || !opts.skipUiRefresh) {
    updateDirtyBar();
    if (opts && opts.immediateKpi) renderPurchasingKPI();
    else schedulePurchasingKpiRefresh();
  }
}

function rebuildAndRenderPurchasing() {
  if (pendingChanges.size > 0 && !confirm("Mengubah tampilan pengelompokan akan mereset editan yang belum disimpan. Lanjutkan?")) {
    const chk = document.getElementById("chkGroupRecurring");
    chk.checked = !chk.checked;
    return;
  }
  pendingChanges.clear();
  selectedRowKeys.clear();
  rebuildPurchasingRows();
  renderPurchasingKPI();
  renderPurchasingTable();
  updateDirtyBar();
}

function getFilteredPurchasingRows() {
  const q = String((document.getElementById("fPurSearch") || {}).value || "").trim().toLowerCase();
  const fDept = (document.getElementById("fPurDept") || {}).value || "";
  const fProyek = (document.getElementById("fPurProyek") || {}).value || "";
  const fAkun = (document.getElementById("fPurAkun") || {}).value || "";
  const fStatus = (document.getElementById("fPurStatus") || {}).value || "";

  return purchasingRows.filter(row => {
    if (fDept && row.departemen !== fDept) return false;
    if (fProyek && row.proyek !== fProyek) return false;
    if (fAkun && row.akun !== fAkun) return false;
    const eff = getEffectiveRow(row);
    if (fStatus === "no_vendor" && eff.nama_pihak) return false;
    if (fStatus === "zero_price" && eff.harga > 0) return false;
    if (fStatus === "incomplete" && eff.nama_pihak && eff.harga > 0) return false;
    if (fStatus === "marked" && !eff.purchasing_marked && eff.purchasing_status !== "Ditandai") return false;
    if (fStatus === "verified" && eff.purchasing_status !== "Terverifikasi") return false;
    if (fStatus === "asset" && eff.asset_type !== "Asset") return false;
    if (fStatus === "non_asset" && eff.asset_type !== "Non Asset") return false;
    if (fStatus === "dirty" && !eff.isDirty) return false;

    if (q) {
      const matchBase = row._baseSearchHay ? row._baseSearchHay.includes(q) : false;
      if (!matchBase) {
        const dynHay = [eff.nama_pihak, eff.purchasing_note, eff.asset_type].filter(Boolean).join(" ").toLowerCase();
        if (!dynHay.includes(q)) return false;
      }
    }
    return true;
  });
}

function onPurchasingSearchInput() {
  if (purchasingSearchTimer) clearTimeout(purchasingSearchTimer);
  purchasingSearchTimer = setTimeout(() => {
    purchasingSearchTimer = null;
    purchasingCurrentPage = 1;
    renderPurchasingTable();
  }, 180);
}

function onPurchasingFilterChange() {
  purchasingCurrentPage = 1;
  renderPurchasingTable();
}

function setPurchasingPage(page) {
  purchasingCurrentPage = Math.max(1, Number(page) || 1);
  renderPurchasingTable();
}

function setPurchasingPageSize(size) {
  const n = Number(size) || 100;
  purchasingPageSize = Math.max(25, n);
  purchasingCurrentPage = 1;
  renderPurchasingTable();
}

function renderPurchasingKPI() {
  let noVendor = 0;
  let zeroPrice = 0;
  let markedOrVerified = 0;
  let assetCount = 0;
  let totalAssetRp = 0;
  let totalBudget = 0;

  purchasingRows.forEach(row => {
    const eff = getEffectiveRow(row);
    if (!eff.nama_pihak) noVendor++;
    if (eff.harga <= 0) zeroPrice++;
    if (eff.purchasing_marked || eff.purchasing_status === "Terverifikasi" || eff.purchasing_status === "Ditandai") markedOrVerified++;
    if (eff.asset_type === "Asset") {
      assetCount++;
      totalAssetRp += eff.annualTotal;
    }
    totalBudget += eff.annualTotal;
  });

  document.getElementById("kpiPurchasing").innerHTML = `
    <div class="box"><div class="v">${purchasingRows.length}</div><div class="l">Total Baris Item</div></div>
    <div class="box" style="border-top-color:#d97706;"><div class="v">${noVendor}</div><div class="l">Belum Ada Pemasok</div></div>
    <div class="box" style="border-top-color:#dc2626;"><div class="v">${zeroPrice}</div><div class="l">Harga Masih Rp 0</div></div>
    <div class="box" style="border-top-color:#059669;"><div class="v">${markedOrVerified}</div><div class="l">Ditandai / Terverifikasi</div></div>
    <div class="box" style="border-top-color:#7c3aed;"><div class="v">${assetCount} (Rp ${fmtRp(totalAssetRp)})</div><div class="l">Asset (&ge; Rp ${fmtRp(getAssetThreshold())})</div></div>
    <div class="box"><div class="v">Rp ${fmtRp(totalBudget)}</div><div class="l">Total Estimasi Budget</div></div>
  `;
}

function renderStatusPillHtml(eff) {
  if (eff.purchasing_status === "Terverifikasi") {
    return '<button type="button" class="purchasing-mark-btn state-verified" title="Klik untuk ubah status">✅ Terverifikasi</button>';
  }
  if (eff.purchasing_marked || eff.purchasing_status === "Ditandai") {
    return '<button type="button" class="purchasing-mark-btn state-marked" title="Klik untuk ubah status">🏷️ Ditandai</button>';
  }
  return '<button type="button" class="purchasing-mark-btn" title="Klik untuk tandai / verifikasi">⬜ Belum Tandai</button>';
}

function renderPurchasingPagination(totalCount, totalPages, startIdx, endIdx) {
  const topEl = document.getElementById("purchasingPaginationTop");
  const botEl = document.getElementById("purchasingPaginationBottom");
  if (!topEl && !botEl) return;

  const selCount = selectedRowKeys.size;
  const infoText = totalCount === 0
    ? "0 item tampil"
    : `Menampilkan <b>${(startIdx + 1).toLocaleString("id-ID")}–${endIdx.toLocaleString("id-ID")}</b> dari <b>${totalCount.toLocaleString("id-ID")}</b> baris (Hal. ${purchasingCurrentPage}/${totalPages})` +
      (selCount > 0 ? ` &bull; <span style="color:var(--primary); font-weight:700;">${selCount.toLocaleString("id-ID")} dipilih</span>` : "");

  const makeControls = (withSizeSelect) => {
    if (totalCount === 0) return "";
    const prevDis = purchasingCurrentPage <= 1 ? "disabled" : "";
    const nextDis = purchasingCurrentPage >= totalPages ? "disabled" : "";
    const sizeSelect = withSizeSelect
      ? `<label style="font-size:.78rem; color:var(--muted); margin:0 4px 0 0;">Baris/hal:</label>
         <select aria-label="Jumlah baris per halaman" onchange="setPurchasingPageSize(this.value)">
           ${[50, 100, 200, 500].map(n => `<option value="${n}" ${purchasingPageSize === n ? "selected" : ""}>${n}</option>`).join("")}
         </select>`
      : "";
    return `<div class="purchasing-pagination-controls">
      ${sizeSelect}
      <button type="button" class="btn btn-outline btn-xs" ${prevDis} onclick="setPurchasingPage(1)">⏮</button>
      <button type="button" class="btn btn-outline btn-xs" ${prevDis} onclick="setPurchasingPage(${purchasingCurrentPage - 1})">◀ Prev</button>
      <span style="font-weight:700; padding:0 6px;">${purchasingCurrentPage} / ${totalPages}</span>
      <button type="button" class="btn btn-outline btn-xs" ${nextDis} onclick="setPurchasingPage(${purchasingCurrentPage + 1})">Next ▶</button>
      <button type="button" class="btn btn-outline btn-xs" ${nextDis} onclick="setPurchasingPage(${totalPages})">⏭</button>
    </div>`;
  };

  if (topEl) topEl.innerHTML = `<div>${infoText}</div>${makeControls(true)}`;
  if (botEl) botEl.innerHTML = `<div>${infoText}</div>${makeControls(false)}`;
}

function initPurchasingTableDelegation() {
  if (purchasingDelegationReady) return;
  const tb = document.getElementById("tbodyPurchasing");
  if (!tb || typeof tb.addEventListener !== "function") return;
  purchasingDelegationReady = true;

  tb.addEventListener("change", e => {
    const chk = e.target && e.target.closest ? e.target.closest(".pur-row-chk") : null;
    if (!chk) return;
    const tr = chk.closest("tr");
    const rowKey = tr && tr.dataset ? tr.dataset.rowKey : "";
    if (!rowKey) return;
    if (chk.checked) selectedRowKeys.add(rowKey);
    else selectedRowKeys.delete(rowKey);
  });

  tb.addEventListener("click", e => {
    const statusCell = e.target && e.target.closest ? e.target.closest(".pur-status-cell") : null;
    if (!statusCell) return;
    const tr = statusCell.closest("tr");
    const rowKey = tr && tr.dataset ? tr.dataset.rowKey : "";
    const row = purchasingRowMap.get(rowKey);
    if (!row) return;

    const curEff = getEffectiveRow(row);
    let nextMarked = true;
    let nextStatus = "Ditandai";
    if (!curEff.purchasing_marked && !curEff.purchasing_status) {
      nextMarked = true;
      nextStatus = "Ditandai";
    } else if (curEff.purchasing_status === "Ditandai" || (curEff.purchasing_marked && curEff.purchasing_status !== "Terverifikasi")) {
      nextMarked = true;
      nextStatus = "Terverifikasi";
    } else {
      nextMarked = false;
      nextStatus = "";
    }
    setRowFieldChange(rowKey, { purchasing_marked: nextMarked, purchasing_status: nextStatus });
    const newEff = getEffectiveRow(row);
    statusCell.innerHTML = renderStatusPillHtml(newEff);
    tr.classList.toggle("purchasing-dirty-row", newEff.isDirty);
  });

  tb.addEventListener("input", e => {
    const target = e.target;
    if (!target || !target.classList || !target.closest) return;
    const tr = target.closest("tr");
    const rowKey = tr && tr.dataset ? tr.dataset.rowKey : "";
    const row = purchasingRowMap.get(rowKey);
    if (!row) return;

    if (target.classList.contains("pur-inp-pihak")) {
      const val = target.value.trim();
      const patch = { nama_pihak: val };
      const known = pihakTipeMap[val.toLowerCase()];
      if (known) patch.tipe_pihak = known;
      setRowFieldChange(rowKey, patch);
      tr.classList.toggle("purchasing-dirty-row", pendingChanges.has(rowKey));
    } else if (target.classList.contains("pur-inp-harga")) {
      const val = Number(target.value) || 0;
      setRowFieldChange(rowKey, { harga: val });
      const newEff = getEffectiveRow(row);
      const totalCell = tr.querySelector(".pur-total-cell");
      if (totalCell) totalCell.textContent = "Rp " + fmtRp(newEff.annualTotal);
      if (isAssetTrackedAccount(row.akun)) {
        const assetBadge = tr.querySelector(".pur-asset-badge");
        if (assetBadge) {
          assetBadge.className = "pur-asset-badge " + (newEff.asset_type === "Asset" ? "asset-badge" : "non-asset-badge");
          assetBadge.textContent = newEff.asset_type === "Asset" ? "🏢 Asset (>=5Jt)" : "Non Asset";
        }
      }
      tr.classList.toggle("purchasing-dirty-row", newEff.isDirty);
    } else if (target.classList.contains("pur-inp-note")) {
      setRowFieldChange(rowKey, { purchasing_note: target.value.trim() });
      tr.classList.toggle("purchasing-dirty-row", pendingChanges.has(rowKey));
    }
  });
}

function renderPurchasingTable() {
  initPurchasingTableDelegation();
  const list = getFilteredPurchasingRows();
  const tb = document.getElementById("tbodyPurchasing");

  if (list.length === 0) {
    tb.innerHTML = '<tr><td colspan="10" class="muted" style="text-align:center; padding:24px;">Tidak ada item yang cocok dengan filter saat ini.</td></tr>';
    renderPurchasingPagination(0, 1, 0, 0);
    return;
  }

  const pageSize = Math.max(25, Number(purchasingPageSize) || 100);
  const totalPages = Math.max(1, Math.ceil(list.length / pageSize));
  if (purchasingCurrentPage > totalPages) purchasingCurrentPage = totalPages;
  if (purchasingCurrentPage < 1) purchasingCurrentPage = 1;

  const startIdx = (purchasingCurrentPage - 1) * pageSize;
  const endIdx = Math.min(list.length, startIdx + pageSize);
  const pageRows = list.slice(startIdx, endIdx);

  const htmlChunks = pageRows.map(row => {
    const eff = getEffectiveRow(row);
    const assetHtml = eff.asset_type
      ? (eff.asset_type === "Asset"
          ? `<span class="pur-asset-badge asset-badge">🏢 Asset (&ge;5Jt)</span>`
          : `<span class="pur-asset-badge non-asset-badge">Non Asset</span>`)
      : "";
    return `<tr data-row-key="${escapeHtml(row.rowKey)}"${eff.isDirty ? ' class="purchasing-dirty-row"' : ""}>
      <td style="text-align:center;"><input type="checkbox" class="pur-row-chk" ${selectedRowKeys.has(row.rowKey) ? "checked" : ""}></td>
      <td style="text-align:center;" class="pur-status-cell">${renderStatusPillHtml(eff)}</td>
      <td style="font-size:.8rem;">
        ${row.budget_id ? `<div style="margin-bottom:2px;"><span class="budget-id-pill">${escapeHtml(row.budget_id)}</span></div>` : ""}
        <div style="font-weight:700; color:var(--primary-dark);">${escapeHtml(row.departemen)}</div>
        <div class="muted">${escapeHtml(row.proyek)}</div>
      </td>
      <td style="font-size:.8rem;">
        ${row.no_sumber ? `<div style="margin-bottom:2px;"><span class="no-sumber-pill">${escapeHtml(row.no_sumber)}</span></div>` : ""}
        <div style="font-weight:600;">${escapeHtml(row.akun)}</div>
        <div class="gl-meta-row">
          ${row.no_akun ? `<span class="gl-code-badge">${escapeHtml(row.no_akun)}</span>` : `<span class="gl-missing-badge">Manual GL</span>`}
          ${row.tipe_akun ? `<span class="tipe-akun-badge ${getPurchasingTipeBadgeClass(row.tipe_akun)}">${escapeHtml(row.tipe_akun)}</span>` : ""}
          ${assetHtml}
        </div>
      </td>
      <td style="font-size:.82rem;">
        <div style="font-weight:600;">${escapeHtml(row.nama)}</div>
        ${row.keterangan ? `<div class="muted" style="font-size:.76rem;">${escapeHtml(row.keterangan)}</div>` : ""}
      </td>
      <td style="font-size:.79rem;">
        <div><b>${escapeHtml(row.bulanLabel)}</b></div>
        <div class="muted mon">${row.qty.toLocaleString("id-ID")} ${escapeHtml(row.satuan)}</div>
      </td>
      <td><input type="text" class="pur-inp-pihak" list="purchasingDatalistPemasok" value="${escapeHtml(eff.nama_pihak)}" placeholder="Isi nama pemasok..." style="width:100%; padding:5px 7px; font-size:.81rem;"></td>
      <td><input type="number" class="pur-inp-harga mon" min="0" step="1000" value="${eff.harga}" style="width:100%; padding:5px 7px; font-size:.82rem; text-align:right; font-weight:700;"></td>
      <td class="mon pur-total-cell" style="text-align:right; font-weight:700; color:var(--primary-dark);">Rp ${fmtRp(eff.annualTotal)}</td>
      <td><input type="text" class="pur-inp-note" value="${escapeHtml(eff.purchasing_note)}" placeholder="Catatan tim purchasing..." style="width:100%; padding:5px 7px; font-size:.8rem;"></td>
    </tr>`;
  });

  tb.innerHTML = htmlChunks.join("");
  renderPurchasingPagination(list.length, totalPages, startIdx, endIdx);
}

function toggleSelectAllPurchasing(checked) {
  const list = getFilteredPurchasingRows();
  list.forEach(r => {
    if (checked) selectedRowKeys.add(r.rowKey);
    else selectedRowKeys.delete(r.rowKey);
  });
  renderPurchasingTable();
}

function applyBulkToSelected() {
  if (selectedRowKeys.size === 0) {
    alert("Centang minimal 1 baris di tabel terlebih dahulu.");
    return;
  }
  const namaPihak = document.getElementById("bulkPurPihak").value.trim();
  const hargaStr = document.getElementById("bulkPurHarga").value;
  if (!namaPihak && hargaStr === "") {
    alert("Isi minimal salah satu: Pemasok atau Harga Satuan.");
    return;
  }
  const patch = {};
  if (namaPihak) patch.nama_pihak = namaPihak;
  if (namaPihak && pihakTipeMap[namaPihak.toLowerCase()]) patch.tipe_pihak = pihakTipeMap[namaPihak.toLowerCase()];
  if (hargaStr !== "") patch.harga = Math.max(0, Number(hargaStr) || 0);

  let count = 0;
  selectedRowKeys.forEach(k => {
    setRowFieldChange(k, patch, { skipUiRefresh: true });
    count++;
  });
  updateDirtyBar();
  renderPurchasingKPI();
  renderPurchasingTable();
  showToast(`Diterapkan ke ${count} baris (klik Simpan Perubahan untuk mengirim ke database)`, "success");
}

function markSelectedRows(statusStr, markedBool) {
  if (selectedRowKeys.size === 0) {
    alert("Centang minimal 1 baris terlebih dahulu.");
    return;
  }
  selectedRowKeys.forEach(k => {
    setRowFieldChange(k, { purchasing_marked: markedBool, purchasing_status: statusStr }, { skipUiRefresh: true });
  });
  updateDirtyBar();
  renderPurchasingKPI();
  renderPurchasingTable();
  showToast(`${selectedRowKeys.size} baris diperbarui status tandanya`, "info");
}

function autoFillVendors() {
  // Kumpulkan referensi pemasok dari baris yang sudah terisi
  const itemVendorMap = new Map();
  purchasingRows.forEach(r => {
    const eff = getEffectiveRow(r);
    if (!eff.nama_pihak) return;
    const key = [r.akun, r.nama.toLowerCase(), r.satuan.toLowerCase()].join("||");
    if (!itemVendorMap.has(key)) itemVendorMap.set(key, { nama_pihak: eff.nama_pihak, tipe_pihak: eff.tipe_pihak || "Pemasok" });
  });

  const vendorMatchers = (glMaster.pihak_list || [])
    .filter(p => p.nama && p.nama.length >= 4)
    .map(p => {
      const shortTokens = p.nama.replace(/,?\s*\b(PT|CV|TBK|ID)\b\.?/gi, "").replace(/[^a-zA-Z0-9\s]/g, " ").replace(/\s+/g, " ").trim();
      const twoWords = shortTokens.split(" ").slice(0, 2).join(" ");
      return {
        nama: p.nama,
        tipe: p.tipe || "Pemasok",
        needleFull: p.nama.toLowerCase(),
        needleCore: shortTokens.length >= 5 ? shortTokens.toLowerCase() : "",
        needlePrefix: twoWords.length >= 10 ? twoWords.toLowerCase() : ""
      };
    });

  const targets = getFilteredPurchasingRows();
  let matchedCount = 0;
  targets.forEach(r => {
    const eff = getEffectiveRow(r);
    if (eff.nama_pihak) return;
    const itemKey = [r.akun, r.nama.toLowerCase(), r.satuan.toLowerCase()].join("||");
    const refVendor = itemVendorMap.get(itemKey);
    if (refVendor) {
      setRowFieldChange(r.rowKey, { nama_pihak: refVendor.nama_pihak, tipe_pihak: refVendor.tipe_pihak || "Pemasok", purchasing_marked: true, purchasing_status: eff.purchasing_status || "Ditandai" }, { skipUiRefresh: true });
      matchedCount++;
      return;
    }
    const hay = (r.nama + " " + r.keterangan).toLowerCase();
    const glVendor = vendorMatchers.find(vm => hay.includes(vm.needleFull) || (vm.needleCore && hay.includes(vm.needleCore)) || (vm.needlePrefix && hay.includes(vm.needlePrefix)));
    if (glVendor) {
      setRowFieldChange(r.rowKey, { nama_pihak: glVendor.nama, tipe_pihak: glVendor.tipe, purchasing_marked: true, purchasing_status: eff.purchasing_status || "Ditandai" }, { skipUiRefresh: true });
      matchedCount++;
    }
  });

  updateDirtyBar();
  renderPurchasingKPI();
  renderPurchasingTable();
  document.getElementById("statusPurchasing").innerHTML = matchedCount > 0
    ? `<span class="ok-msg">🤖 ${matchedCount} baris otomatis diisi Nama Pemasok &amp; ditandai. Periksa lalu klik Simpan Perubahan ke Database.</span>`
    : '<span class="muted">Tidak ditemukan kecocokan pemasok baru untuk baris tampil yang masih kosong.</span>';
}

function autoFillPricesFromSimilar() {
  const bestRefByKey = new Map();
  purchasingRows.forEach(r => {
    const eff = getEffectiveRow(r);
    if (eff.harga <= 0) return;
    const key = [r.akun, r.nama.toLowerCase(), r.satuan.toLowerCase()].join("||");
    const isVerified = eff.purchasing_status === "Terverifikasi";
    const existing = bestRefByKey.get(key);
    if (!existing || (isVerified && !existing.verified)) {
      bestRefByKey.set(key, {
        harga: eff.harga,
        nama_pihak: eff.nama_pihak,
        tipe_pihak: eff.tipe_pihak,
        verified: isVerified
      });
    }
  });

  const targets = getFilteredPurchasingRows();
  let updated = 0;
  targets.forEach(r => {
    const eff = getEffectiveRow(r);
    const key = [r.akun, r.nama.toLowerCase(), r.satuan.toLowerCase()].join("||");
    const ref = bestRefByKey.get(key);
    if (!ref) return;
    if (eff.harga <= 0 || (!eff.nama_pihak && ref.nama_pihak)) {
      const patch = {};
      if (eff.harga <= 0 && ref.harga > 0) patch.harga = ref.harga;
      if (!eff.nama_pihak && ref.nama_pihak) {
        patch.nama_pihak = ref.nama_pihak;
        patch.tipe_pihak = ref.tipe_pihak || "Pemasok";
      }
      if (Object.keys(patch).length > 0) {
        patch.purchasing_marked = true;
        if (!eff.purchasing_status) patch.purchasing_status = "Ditandai";
        setRowFieldChange(r.rowKey, patch, { skipUiRefresh: true });
        updated++;
      }
    }
  });

  updateDirtyBar();
  renderPurchasingKPI();
  renderPurchasingTable();
  document.getElementById("statusPurchasing").innerHTML = updated > 0
    ? `<span class="ok-msg">⚡ ${updated} baris diisi otomatis berdasarkan harga &amp; pemasok item sejenis. Klik Simpan Perubahan untuk menyimpan.</span>`
    : '<span class="muted">Semua item sejenis sudah terisi atau belum ada item pembanding dengan harga > 0.</span>';
}

function updateDirtyBar() {
  const n = pendingChanges.size;
  const infoEl = document.getElementById("purchasingDirtyInfo");
  const btnSave = document.getElementById("btnSavePurchasing");
  const btnDiscard = document.getElementById("btnDiscardPurChanges");
  if (infoEl) {
    infoEl.textContent = n > 0
      ? `🟡 ${n} baris telah diubah (belum disimpan ke database)`
      : "✅ Semua data tersinkronisasi (0 perubahan tertunda)";
  }
  if (btnSave) btnSave.disabled = n === 0;
  if (btnDiscard) btnDiscard.disabled = n === 0;
}

function discardPurchasingChanges() {
  if (pendingChanges.size === 0 || !confirm("Batalkan semua perubahan lokal yang belum disimpan?")) return;
  pendingChanges.clear();
  renderPurchasingKPI();
  renderPurchasingTable();
  updateDirtyBar();
}

async function savePurchasingChanges() {
  if (pendingChanges.size === 0) return;
  const updates = [];
  pendingChanges.forEach((patch, rowKey) => {
    const row = purchasingRowMap.get(rowKey);
    if (!row) return;
    updates.push(Object.assign({
      submission_id: row.submission_id,
      akun: row.akun,
      detail_indices: row.detail_indices
    }, patch));
  });
  if (updates.length === 0) return;

  const btn = document.getElementById("btnSavePurchasing");
  const statusEl = document.getElementById("statusPurchasing");
  btn.disabled = true;
  statusEl.innerHTML = '<span class="muted">Menyimpan perubahan Purchasing &amp; menghitung ulang total budget serta Asset...</span>';
  try {
    const res = await fetchWithAdminAuth("/api/submissions/purchasing-update", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ updates })
    });
    lastPurchasingAuditId = res.audit_id || "";
    const undoBtn = document.getElementById("btnUndoLastPur");
    if (undoBtn) undoBtn.hidden = !lastPurchasingAuditId;
    await loadPurchasingData();
    statusEl.innerHTML = `<span class="ok-msg">✅ Tersimpan! ${res.updated_detail_rows} detail item pada ${res.updated_submissions} kuesioner diperbarui.</span>`;
    showToast("Perubahan Purchasing berhasil disimpan!", "success");
  } catch (err) {
    statusEl.innerHTML = `<span class="err-msg">❌ ${escapeHtml(err.message)}</span>`;
    btn.disabled = false;
  }
}

async function undoLastPurchasingQuick() {
  if (!lastPurchasingAuditId) return;
  await undoPurchasingById(lastPurchasingAuditId);
}

async function undoPurchasingById(auditId) {
  if (!auditId || !confirm("Batalkan (Undo) perubahan Purchasing ini dan kembalikan data semula?")) return;
  try {
    const res = await fetchWithAdminAuth("/api/submissions/purchasing-undo", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ audit_id: auditId })
    });
    if (auditId === lastPurchasingAuditId) {
      lastPurchasingAuditId = "";
      document.getElementById("btnUndoLastPur").hidden = true;
    }
    tutupModalRiwayatPurchasing();
    await loadPurchasingData();
    showToast(`Undo berhasil: ${res.restored_submissions} pengisian dikembalikan`, "warn");
  } catch (err) {
    alert("Gagal Undo: " + err.message);
  }
}

async function bukaModalRiwayatPurchasing() {
  const modal = document.getElementById("modalRiwayatPurchasing");
  const body = document.getElementById("bodyRiwayatPurchasing");
  modal.style.display = "block";
  modal.setAttribute("aria-hidden", "false");
  body.innerHTML = '<p class="muted">Memuat riwayat update Purchasing...</p>';
  try {
    const res = await fetchWithAdminAuth("/api/submissions/purchasing-history");
    const list = res.history || [];
    if (list.length === 0) {
      body.innerHTML = '<p class="muted">Belum ada riwayat perubahan Purchasing.</p>';
      return;
    }
    body.innerHTML = list.map(h => {
      const s = h.summary || {};
      const dateStr = new Date(h.created_at).toLocaleDateString("id-ID", { day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" });
      return `
        <div style="display:flex; flex-wrap:wrap; justify-content:space-between; align-items:center; gap:8px; padding:10px 12px; border:1px solid var(--border); border-radius:8px; margin-bottom:8px; background:${h.undone_at ? '#f8fafc' : '#fff'};">
          <div>
            <strong>${dateStr}</strong> &bull;
            ${Number(s.updated_submissions || 0)} pengisian, ${Number(s.updated_detail_rows || 0)} item diubah
            (Harga: ${Number(s.price_changed_rows || 0)}, Pemasok: ${Number(s.vendor_changed_rows || 0)}, Tandai: ${Number(s.marked_rows || 0)})
            ${h.undone_at ? ' &bull; <span class="badge badge-skip">Sudah di-Undo</span>' : ''}
          </div>
          ${!h.undone_at ? `<button class="btn btn-outline btn-xs" type="button" onclick="undoPurchasingById('${escapeHtml(h.id)}')">↩️ Undo</button>` : ''}
        </div>
      `;
    }).join("");
  } catch (err) {
    body.innerHTML = `<p class="err-msg">${escapeHtml(err.message)}</p>`;
  }
}

function tutupModalRiwayatPurchasing() {
  const modal = document.getElementById("modalRiwayatPurchasing");
  modal.style.display = "none";
  modal.setAttribute("aria-hidden", "true");
}

window.addEventListener("click", e => {
  if (e.target === document.getElementById("modalRiwayatPurchasing")) tutupModalRiwayatPurchasing();
});

window.loadPurchasingData = loadPurchasingData;
window.bukaModalRiwayatPurchasing = bukaModalRiwayatPurchasing;
window.tutupModalRiwayatPurchasing = tutupModalRiwayatPurchasing;
window.renderPurchasingTable = renderPurchasingTable;
window.onPurchasingSearchInput = onPurchasingSearchInput;
window.onPurchasingFilterChange = onPurchasingFilterChange;
window.setPurchasingPage = setPurchasingPage;
window.setPurchasingPageSize = setPurchasingPageSize;
window.rebuildAndRenderPurchasing = rebuildAndRenderPurchasing;
window.toggleSelectAllPurchasing = toggleSelectAllPurchasing;
window.autoFillVendors = autoFillVendors;
window.autoFillPricesFromSimilar = autoFillPricesFromSimilar;
window.applyBulkToSelected = applyBulkToSelected;
window.markSelectedRows = markSelectedRows;
window.discardPurchasingChanges = discardPurchasingChanges;
window.savePurchasingChanges = savePurchasingChanges;
window.undoLastPurchasingQuick = undoLastPurchasingQuick;
window.undoPurchasingById = undoPurchasingById;

loadPurchasingData();
