const MONTH_KEYS = ["jan","feb","mar","apr","mei","jun","jul","ags","sep","okt","nov","des"];
const MONTH_LABELS = ["Jan","Feb","Mar","Apr","Mei","Jun","Jul","Ags","Sep","Okt","Nov","Des"];
const MONTH_LABELS_LONG = ["Januari","Februari","Maret","April","Mei","Juni","Juli","Agustus","September","Oktober","November","Desember"];

const tbody = document.getElementById("tbodyAkun");
const btnSimpan = document.getElementById("btnSimpan");
const pesan = document.getElementById("pesan");
const validasiEl = document.getElementById("validasi");

let akunData = [];
let deptList = [];
let proyekList = [];
let deptProyekMap = {}; // dept -> [proyek, ...] dari setting
let deptAkunMap = {}; // dept -> [nama akun, ...] yang ditampilkan
let detailItemsMap = {}; // namaAkun -> array of detail items
let accountCompareLiniMap = {}; // namaAkun -> "" | "LV" | "MANPOWER" | "UMUM"
let akunIndexEditing = null;
let detailEditItemIndex = null;
let pendingMoveAllContext = null;
let pendingMoveDeptContext = null;
let securityEnabled = false;
let pendingYesNoAction = null;
let pendingImportPreview = null;
let importPreviewFilter = "all";
let importPreviewProyekFilter = "ALL";
let historyPage = 1;
let historyRequestId = 0;
let historySearchTimer = null;
const HISTORY_PAGE_SIZE = 50;
let editingExisting = false;
let submissionLoadRequestId = 0;
let selectedSubmissionKey = "";
let adminAuthorization = "";
let currentDraftToken = "";
let lastLoadedServerUpdatedAt = "";
let hasUnsavedChanges = false;
let formChangeRevision = 0;
let autoSaveInProgress = false;
let activeAutoSavePromise = null;
let autoSaveDebounceTimer = null;
const DRAFT_STORAGE_PREFIX = "budget2027_draft_v1::";
const LAST_SELECTION_KEY_BASE = "budget2027_last_selection_v1";
// Company aktif (dari sesi server). Draft lokal & pilihan terakhir dipisah per company,
// agar draft GMI tidak ikut terbaca saat login sebagai GIS di browser yang sama.
let draftCompanyCode = "";
function getLastSelectionKey(){
  return LAST_SELECTION_KEY_BASE + "::" + (draftCompanyCode || "_");
}
const SYNC_EVENT_KEY = "budget2027_last_sync_event";
let syncBroadcastChannel = null;
try{
  if(typeof BroadcastChannel === "function"){
    syncBroadcastChannel = new BroadcastChannel("budget2027_sync");
  }
}catch(_e){}

function broadcastSyncEvent(action, info){
  const payload = Object.assign({
    ts: Date.now(),
    nonce: Math.random().toString(36).slice(2, 8),
    source: "kuesioner",
    action: action || "update"
  }, info || {});
  try{
    if(syncBroadcastChannel) syncBroadcastChannel.postMessage(payload);
  }catch(_e){}
  try{
    localStorage.setItem(SYNC_EVENT_KEY, JSON.stringify(payload));
  }catch(_e){}
}

function normalizeKuesionerBulan(bulanVal){
  const raw = String(bulanVal || "").trim().toLowerCase();
  if(!raw) return "";
  if(raw === "setiap_bulan" || raw === "01-12" || raw === "01–12") return "setiap_bulan";
  if(MONTH_KEYS.includes(raw)) return raw;
  const numMatch = raw.match(/^(?:0?([1-9])|(1[0-2]))(?:\b|\s*-)/);
  if(numMatch){
    const mNum = Number(numMatch[1] || numMatch[2]);
    if(mNum >= 1 && mNum <= 12) return MONTH_KEYS[mNum - 1];
  }
  const longIdx = MONTH_LABELS_LONG.findIndex(lbl => lbl.toLowerCase() === raw);
  if(longIdx >= 0) return MONTH_KEYS[longIdx];
  const shortIdx = MONTH_LABELS.findIndex(lbl => lbl.toLowerCase() === raw);
  if(shortIdx >= 0) return MONTH_KEYS[shortIdx];
  const aliasMap = { aug: "ags", agu: "ags", agustus: "ags", may: "mei", oct: "okt", dec: "des", januari: "jan", februari: "feb", maret: "mar", april: "apr", september: "sep", oktober: "okt", november: "nov", desember: "des" };
  return aliasMap[raw] || "";
}

function computeDetailLineTotalClient(di){
  if(!di || typeof di !== "object") return 0;
  const qty = Number(di.qty) || 0;
  const harga = Number(di.harga) || 0;
  if(harga > 0 || (qty > 0 && parseRp(di.total) === 0)) return qty * harga;
  if(qty === 0 && harga === 0) return parseRp(di.total);
  return qty * harga;
}

function normalizeCompareLiniTag(val){
  const raw = String(val || "").trim().toUpperCase().replace(/\s+/g, " ");
  if(!raw) return "";
  if(raw === "LV" || raw === "BUDGET LV" || raw === "SEWA KENDARAAN") return "LV";
  if(raw === "MANPOWER" || raw === "MAN POWER" || raw === "HR SALARY" || raw === "SALARY") return "MANPOWER";
  if(raw === "UMUM" || raw === "OPERASIONAL" || raw === "NON" || raw === "AC PART" || raw === "ELECTRICAL") return "UMUM";
  return "";
}

function inferDefaultCompareLini(akunName, departemen, detailNama){
  const akLow = String(akunName || "").trim().toLowerCase();
  const nmLow = String(detailNama || "").trim().toLowerCase();
  const deptUp = String(departemen || "").trim().toUpperCase();
  if(akLow === "biaya sewa kendaraan") return "LV";
  if(/(\bhr\s*salary\b|\bbiaya\s*gaji\b|\bgaji\b|\bsalary\b|\bupah\b|\bpayroll\b|\bman\s*power\b|\bmanpower\b)/i.test(akLow)) return "MANPOWER";
  if(deptUp === "HR" && /(\bgaji\b|\bsalary\b|\bupah\b|\bpayroll\b|\btunjangan\b|\bman\s*power\b|\bmanpower\b)/i.test(akLow + " " + nmLow)) return "MANPOWER";
  if(/(\bhr\s*salary\b|\bgaji\s*karyawan\b|\bsalary\s*karyawan\b|\bbiaya\s*gaji\b|\bpayroll\b|\bman\s*power\b|\bmanpower\b)/i.test(nmLow)) return "MANPOWER";
  return "UMUM";
}

function getAccountExplicitCompareLini(namaAkun){
  const fromMap = normalizeCompareLiniTag(accountCompareLiniMap && accountCompareLiniMap[namaAkun]);
  if(fromMap) return fromMap;
  const details = (detailItemsMap && detailItemsMap[namaAkun]) || [];
  if(details.length > 0){
    const tags = details.map(d => normalizeCompareLiniTag(d && d.compare_lini)).filter(Boolean);
    if(tags.length === details.length && tags.every(t => t === tags[0])) return tags[0];
  }
  return "";
}

function getEffectiveKuesionerLini(namaAkun, departemen, di){
  const diTag = di ? normalizeCompareLiniTag(di.compare_lini) : "";
  if(diTag) return diTag;
  const accTag = getAccountExplicitCompareLini(namaAkun);
  if(accTag) return accTag;
  return inferDefaultCompareLini(namaAkun, departemen, di && di.nama);
}

function renderCompareLiniBadgeHtml(effectiveLini, isExplicit){
  const suffix = isExplicit ? "" : " (Auto)";
  if(effectiveLini === "LV"){
    return `<span class="badge" style="background:#fef3c7;color:#b45309;border:1px solid #fcd34d;font-size:.71rem;font-weight:700;" title="Biaya ini masuk pembanding Filter Lini Bisnis LV di menu Compare Profit">🚗 Budget LV${suffix}</span>`;
  }
  if(effectiveLini === "MANPOWER"){
    return `<span class="badge" style="background:#dcfce7;color:#15803d;border:1px solid #86efac;font-size:.71rem;font-weight:700;" title="Biaya ini masuk pembanding Filter Lini Bisnis MANPOWER (HR Salary) di menu Compare Profit">👷 Budget Manpower${suffix}</span>`;
  }
  if(isExplicit && effectiveLini === "UMUM"){
    return `<span class="badge" style="background:#e0f2fe;color:#0369a1;border:1px solid #bae6fd;font-size:.71rem;font-weight:700;" title="Biaya ini masuk pembanding AC Part / Electrical di menu Compare Profit">⚙️ Umum (AC Part/Electrical)</span>`;
  }
  return "";
}

function setAccountCompareLini(namaAkun, rawVal){
  if(!namaAkun) return;
  const norm = normalizeCompareLiniTag(rawVal);
  if(!accountCompareLiniMap || typeof accountCompareLiniMap !== "object") accountCompareLiniMap = {};
  if(norm) accountCompareLiniMap[namaAkun] = norm;
  else delete accountCompareLiniMap[namaAkun];

  const list = (detailItemsMap && detailItemsMap[namaAkun]) || [];
  list.forEach(di => {
    if(norm) di.compare_lini = norm;
    else delete di.compare_lini;
  });

  renderTabel();
  if(akunIndexEditing !== null && akunData[akunIndexEditing] && akunData[akunIndexEditing].nama === namaAkun){
    const modalAccSel = document.getElementById("modalAccountCompareLiniSelect");
    if(modalAccSel) modalAccSel.value = norm;
    renderTabelDetailItem(namaAkun);
  }
  markFormChanged();
  const labelMsg = norm === "LV"
    ? "🚗 Budget LV (Sewa Kendaraan)"
    : (norm === "MANPOWER" ? "👷 Budget Manpower (HR Salary)" : (norm === "UMUM" ? "⚙️ Operasional Umum (AC Part / Electrical)" : "Otomatis / Default"));
  showToast(`Penanda Compare akun "${namaAkun}" diubah ke: ${labelMsg}`, "info", 2800);
}

function setAccountCompareLiniByIdx(idx, rawVal){
  const a = akunData[idx];
  if(!a) return;
  setAccountCompareLini(a.nama, rawVal);
}
let globalPriceItemIndex = null;
let globalPriceAuditId = "";

function fmtRp(n){
  n = Math.round(n);
  return n.toLocaleString("id-ID");
}
function parseRp(s){
  if(s === null || s === undefined || s === "") return 0;
  if(typeof s === "number") return Number.isFinite(s) ? s : 0;
  let str = String(s).trim().replace(/[^0-9.,-]/g,"");
  if(!str) return 0;
  const hasDot = str.indexOf(".") >= 0;
  const hasComma = str.indexOf(",") >= 0;
  if(hasDot && hasComma){
    str = str.lastIndexOf(".") < str.lastIndexOf(",")
      ? str.replace(/\./g,"").replace(",",".")
      : str.replace(/,/g,"");
  } else if(hasDot){
    if((str.match(/\./g)||[]).length > 1 || /^-?[1-9]\d{0,2}\.\d{3}$/.test(str)){
      str = str.replace(/\./g,"");
    }
  } else if(hasComma){
    str = (str.match(/,/g)||[]).length > 1 ? str.replace(/,/g,"") : str.replace(",",".");
  }
  const n = parseFloat(str);
  return Number.isFinite(n) ? n : 0;
}

let glMaster = { accounts: [], pihak_list: [], tipe_akun_list: ["Harga Pokok Penjualan", "Beban", "Beban lain-lain", "Pendapatan lain"], tipe_pihak_list: ["Pemasok", "Pelanggan", "Internal / Karyawan", "Lainnya"] };
let glAccountMap = {};
let glByNoAkun = {};
let pihakTipeMap = {};
let akunFilterSearch = "";
let akunFilterMode = "all";

function showToast(msg, type, durationMs){
  const c = document.getElementById("toastContainer");
  if(!c) return;
  const el = document.createElement("div");
  el.className = "toast toast-" + (type || "info");
  el.textContent = msg;
  c.appendChild(el);
  const totalMs = Number(durationMs) > 500 ? Number(durationMs) : 3600;
  setTimeout(()=>{
    if(el.classList) el.classList.add("is-hiding");
  }, Math.max(400, totalMs - 360));
  setTimeout(()=>{ el.remove(); }, totalMs);
}

function isBiayaPeralatanKerjaAccount(namaAkun){
  return String(namaAkun || "").trim().toLowerCase() === "biaya peralatan kerja";
}

function isServiceOrProduksiDept(departemen){
  const norm = String(departemen || "").trim().toLowerCase();
  if(!norm) return false;
  return /\b(service|servis|produksi|production)\b/.test(norm) ||
    norm.includes("service") || norm.includes("produksi") || norm.includes("production");
}

function getCurrentDeptName(){
  const el = document.getElementById("departemen");
  return el ? String(el.value || "").trim() : "";
}

function getDeptSpecificTipeAkun(namaAkun, departemen, fallbackTipe){
  const dpt = String(departemen || "").trim();
  if(isBiayaPeralatanKerjaAccount(namaAkun) && dpt){
    return isServiceOrProduksiDept(dpt) ? "Harga Pokok Penjualan" : "Beban";
  }
  return fallbackTipe;
}

function syncPeralatanKerjaDeptRuleForCurrentForm(deptOverride){
  const dpt = deptOverride !== undefined ? String(deptOverride || "").trim() : getCurrentDeptName();
  if(!dpt || !detailItemsMap || typeof detailItemsMap !== "object") return;
  const expectedTipe = isServiceOrProduksiDept(dpt) ? "Harga Pokok Penjualan" : "Beban";
  Object.keys(detailItemsMap).forEach(akunName => {
    if(!isBiayaPeralatanKerjaAccount(akunName)) return;
    const list = detailItemsMap[akunName];
    if(!Array.isArray(list)) return;
    list.forEach(di => {
      const cur = String(di.tipe_akun || "").trim();
      if(!cur || cur === "Harga Pokok Penjualan" || cur === "Beban"){
        di.tipe_akun = expectedTipe;
      }
    });
  });
}

function getGlForAccount(namaAkun, deptOverride){
  const dpt = deptOverride !== undefined ? String(deptOverride || "").trim() : getCurrentDeptName();
  const g = glAccountMap[namaAkun];
  if(g) return { no_akun: g.no_akun || "", tipe_akun: getDeptSpecificTipeAkun(namaAkun, dpt, g.tipe_akun || "") };
  const a = (akunData || []).find(x => x.nama === namaAkun);
  if(a) return { no_akun: a.no_akun || "", tipe_akun: getDeptSpecificTipeAkun(namaAkun, dpt, a.tipe_akun || "") };
  return { no_akun: "", tipe_akun: getDeptSpecificTipeAkun(namaAkun, dpt, "") };
}

function getTipeAkunBadgeClass(tipe){
  const t = String(tipe || "").toLowerCase();
  if(t.includes("pokok")) return "tipe-hpp";
  if(t.includes("pendapatan")) return "tipe-pendapatan";
  if(t.includes("lain")) return "tipe-beban-lain";
  return "tipe-beban";
}

function renderGlDatalists(){
  glAccountMap = {};
  glByNoAkun = {};
  pihakTipeMap = {};
  const accounts = Array.isArray(glMaster.accounts) ? glMaster.accounts : [];
  accounts.forEach(acc => {
    glAccountMap[acc.nama] = acc;
    if(acc.no_akun && !glByNoAkun[acc.no_akun]){
      glByNoAkun[acc.no_akun] = acc;
    }
  });
  const dlNo = document.getElementById("datalistGlNoAkun");
  if(dlNo){
    dlNo.innerHTML = accounts
      .filter(a => a.no_akun)
      .map(a => `<option value="${escapeHtml(a.no_akun)}">${escapeHtml(a.nama)} (${escapeHtml(a.tipe_akun || "")})</option>`)
      .join("");
  }
  const pihakList = Array.isArray(glMaster.pihak_list) ? glMaster.pihak_list : [];
  pihakList.forEach(p => {
    if(p.nama) pihakTipeMap[p.nama.trim().toLowerCase()] = p.tipe || "Pemasok";
  });
  const dlPihak = document.getElementById("datalistPemasok");
  if(dlPihak){
    dlPihak.innerHTML = pihakList
      .map(p => `<option value="${escapeHtml(p.nama)}">${escapeHtml(p.tipe || "Pemasok")}</option>`)
      .join("");
  }
}

let globalAssetThreshold = 5000000;
let globalDepreciationYears = 5;

function isKuesionerAssetTrackedAccount(akunName){
  const low = String(akunName || "").trim().toLowerCase();
  return low === "biaya peralatan kerja" || low === "biaya perlengkapan kantor";
}

function getKuesionerAssetIdentity(akunName, unitPrice){
  if(!isKuesionerAssetTrackedAccount(akunName)) return "";
  return (Number(unitPrice) || 0) >= globalAssetThreshold ? "Asset" : "Non Asset";
}

// ---- Status penutupan periode & muat data ----
let kuesionerClosedState = { closed: false, admin_unlocked: true, message: "", closed_at: "", admin_password_enabled: false };
let kuesionerFormInitialized = false;

try{
  const cachedAuth = typeof sessionStorage !== "undefined" && sessionStorage.getItem("budget2027_admin_auth");
  if(cachedAuth) adminAuthorization = cachedAuth;
}catch(_e){}

function applyKuesionerClosedUiState(statusObj){
  if(statusObj && typeof statusObj === "object"){
    kuesionerClosedState = Object.assign({}, kuesionerClosedState, statusObj);
  }
  const closed = !!kuesionerClosedState.closed;
  const adminUnlocked = !!kuesionerClosedState.admin_unlocked;
  const isLocked = closed && !adminUnlocked;

  const formCard = document.getElementById("kuesionerMainCardForm");
  const tableCard = document.getElementById("kuesionerMainCardTable");
  const closedCard = document.getElementById("cardKuesionerClosedNotice");
  const adminBanner = document.getElementById("kuesionerAdminModeBanner");
  const msgEl = document.getElementById("kuesionerClosedNoticeMessage");
  const timeEl = document.getElementById("kuesionerClosedNoticeTime");

  if(formCard) formCard.hidden = isLocked;
  if(tableCard) tableCard.hidden = isLocked;
  if(closedCard){
    closedCard.hidden = !isLocked;
    closedCard.style.display = isLocked ? "flex" : "none";
  }
  if(document.body && document.body.classList){
    document.body.classList.toggle("kuesioner-closed-locked", isLocked);
  }
  if(adminBanner) adminBanner.hidden = !(closed && adminUnlocked);

  if(msgEl){
    msgEl.textContent = kuesionerClosedState.message || "Waktu pengisian Kuesioner Budget 2027 sudah ditutup. Silakan hubungi tim Finance / Admin apabila memerlukan akses revisi.";
  }
  if(timeEl){
    if(closed && kuesionerClosedState.closed_at){
      try{
        timeEl.textContent = "Ditutup pada: " + new Date(kuesionerClosedState.closed_at).toLocaleString("id-ID", { dateStyle: "full", timeStyle: "short" });
      }catch(_e){
        timeEl.textContent = "Ditutup pada: " + kuesionerClosedState.closed_at;
      }
    } else {
      timeEl.textContent = "";
    }
  }
  if(isLocked && typeof modalDetail !== "undefined" && modalDetail && modalDetail.style.display === "block"){
    tutupModalDetail({ skipSave: true });
  }
}

function initializeKuesionerWorkspaceIfReady(){
  if(kuesionerFormInitialized) return;
  kuesionerFormInitialized = true;
  initDropdowns();
  renderTabel();
  cekValidasi();
}

function toggleKuesionerAdminPwVisibility(){
  const inp = document.getElementById("inputKuesionerAdminPassword");
  if(inp) inp.type = inp.type === "password" ? "text" : "password";
}

async function unlockKuesionerDenganPasswordAdmin(){
  const inp = document.getElementById("inputKuesionerAdminPassword");
  const errEl = document.getElementById("errKuesionerAdminUnlock");
  const btn = document.getElementById("btnUnlockKuesionerAdmin");
  const password = inp ? String(inp.value || "") : "";
  if(!password){
    if(errEl) errEl.textContent = "❌ Masukkan password akses admin terlebih dahulu.";
    if(inp) inp.focus();
    return;
  }
  if(errEl) errEl.textContent = "";
  if(btn) btn.disabled = true;
  try{
    const res = await fetch("api/kuesioner/admin-unlock", {
      method: "POST",
      cache: "no-store",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ password })
    });
    const data = await res.json().catch(() => ({}));
    if(!res.ok || !data.ok){
      throw new Error(data.error || "Password akses admin salah.");
    }
    adminAuthorization = createAdminAuthorization(password);
    try{
      if(typeof sessionStorage !== "undefined") sessionStorage.setItem("budget2027_admin_auth", adminAuthorization);
    }catch(_e){}
    if(inp) inp.value = "";
    applyKuesionerClosedUiState({
      closed: !!data.closed,
      admin_unlocked: true,
      message: data.message || kuesionerClosedState.message,
      closed_at: data.closed_at || kuesionerClosedState.closed_at
    });
    if(!kuesionerFormInitialized){
      initializeKuesionerWorkspaceIfReady();
    } else {
      await loadSelectedSubmission({ preferServer: true });
    }
    showToast("🔓 Login Admin berhasil — Kuesioner dibuka untuk akses Admin.", "success", 3600);
  }catch(err){
    if(errEl) errEl.textContent = "❌ " + err.message;
    if(inp){ try{ inp.focus(); inp.select(); }catch(_e){} }
  }finally{
    if(btn) btn.disabled = false;
  }
}

function kunciKembaliKuesioner(){
  adminAuthorization = "";
  try{
    if(typeof sessionStorage !== "undefined") sessionStorage.removeItem("budget2027_admin_auth");
  }catch(_e){}
  applyKuesionerClosedUiState({ admin_unlocked: false });
  showToast("🔒 Akses Admin ditutup — halaman kuesioner kembali terkunci.", "info", 3200);
}

const initialAccessHeaders = adminAuthorization ? { Authorization: adminAuthorization } : undefined;
Promise.all([
  fetch("api/akun", { cache: "no-store" }).then(r=>r.json()),
  fetch("api/departemen", { cache: "no-store" }).then(r=>r.json()),
  fetch("api/proyek", { cache: "no-store" }).then(r=>r.json()),
  fetch("api/settings", { cache: "no-store" }).then(r=>r.json()),
  fetch("api/gl-master", { cache: "no-store" }).then(r=>r.ok ? r.json() : null).catch(()=>null),
  fetch("api/security", { cache: "no-store" }).then(r=>r.ok ? r.json() : { password_enabled: false }).catch(()=>({ password_enabled: false })),
  fetch("api/kuesioner/access-status", { cache: "no-store", headers: initialAccessHeaders }).then(r=>r.ok ? r.json() : null).catch(()=>null),
  fetch("api/auth/me", { cache: "no-store" }).then(r=>r.ok ? r.json() : null).catch(()=>null)
]).then(([akunResp, deptResp, proyekResp, settingsResp, glResp, secResp, accessResp, meResp])=>{
  draftCompanyCode = String((meResp && meResp.user && meResp.user.company) || "").trim().toUpperCase();
  securityEnabled = !!(secResp && secResp.password_enabled);
  akunData = Array.isArray(akunResp) ? akunResp : [];
  deptList = Array.isArray(deptResp) ? deptResp : [];
  proyekList = Array.isArray(proyekResp) ? proyekResp : [];
  deptProyekMap = settingsResp.dept_proyek_map || {};
  deptAkunMap = settingsResp.dept_akun_map || {};
  if(settingsResp && Number.isFinite(Number(settingsResp.asset_threshold)) && Number(settingsResp.asset_threshold) >= 0){
    globalAssetThreshold = Number(settingsResp.asset_threshold);
  }
  if(settingsResp && Number.isFinite(Number(settingsResp.depreciation_years)) && Number(settingsResp.depreciation_years) > 0){
    globalDepreciationYears = Number(settingsResp.depreciation_years);
  }
  if(glResp && Array.isArray(glResp.accounts)){
    glMaster = glResp;
  }
  renderGlDatalists();
  const effectiveAccess = accessResp || {
    closed: !!(settingsResp && settingsResp.kuesioner_closed),
    admin_unlocked: !(settingsResp && settingsResp.kuesioner_closed),
    message: (settingsResp && settingsResp.kuesioner_closed_message) || "",
    closed_at: (settingsResp && settingsResp.kuesioner_closed_at) || ""
  };
  applyKuesionerClosedUiState(effectiveAccess);
  if(!(effectiveAccess.closed && !effectiveAccess.admin_unlocked)){
    initializeKuesionerWorkspaceIfReady();
  }
})
.catch(err=>{
  pesan.innerHTML = '<span class="err-msg">Gagal memuat data: '+err.message+'</span>';
  console.error(err);
});

function fmtTimeClock(dateOrIso){
  const d = dateOrIso ? new Date(dateOrIso) : new Date();
  return d.toLocaleTimeString("id-ID", {hour:"2-digit", minute:"2-digit", second:"2-digit"});
}

function setAutoSaveStatus(text, isOk){
  const el = document.getElementById("autoSaveStatus");
  if(!el) return;
  el.textContent = text || "";
  el.style.color = isOk === true ? "var(--success)" : (isOk === false ? "var(--danger)" : "var(--muted)");
}

function getDraftKey(departemen, proyek){
  return DRAFT_STORAGE_PREFIX + (draftCompanyCode || "_") + "::" + departemen + "::" + proyek;
}

function readLocalDraft(departemen, proyek){
  if(!departemen || !proyek || !draftCompanyCode) return null;
  try{
    let raw = localStorage.getItem(getDraftKey(departemen, proyek));
    // Draft lama (sebelum multicompany, kunci tanpa company) adalah milik GMI.
    if(!raw && draftCompanyCode === "GMI"){
      raw = localStorage.getItem(DRAFT_STORAGE_PREFIX + departemen + "::" + proyek);
    }
    return raw ? JSON.parse(raw) : null;
  }catch(_e){
    return null;
  }
}

function saveLocalDraft(markDirty){
  const departemen = document.getElementById("departemen").value.trim();
  const proyek = document.getElementById("proyek").value.trim();
  if(markDirty !== false) hasUnsavedChanges = true;
  if(!departemen || !draftCompanyCode) return;
  try{
    localStorage.setItem(getLastSelectionKey(), JSON.stringify({departemen, proyek}));
    if(!proyek) return;
    const draft = {
      departemen,
      proyek,
      nama_pengisi: document.getElementById("nama_pengisi").value,
      email: document.getElementById("email").value,
      catatan: document.getElementById("catatan").value,
      detailItemsMap,
      accountCompareLiniMap,
      draftToken: currentDraftToken,
      serverUpdatedAt: lastLoadedServerUpdatedAt || "",
      editingExisting,
      dirty: hasUnsavedChanges,
      savedAt: new Date().toISOString()
    };
    localStorage.setItem(getDraftKey(departemen, proyek), JSON.stringify(draft));
    if(hasUnsavedChanges){
      setAutoSaveStatus("🟡 Draft tersimpan otomatis secara lokal pukul " + fmtTimeClock(draft.savedAt));
    }
  }catch(_e){}
}

function markFormChanged(){
  formChangeRevision++;
  saveLocalDraft(true);
  clearTimeout(autoSaveDebounceTimer);
  autoSaveDebounceTimer = setTimeout(()=>{
    runAutoSaveServer(true);
  }, 1200);
}

function initDropdowns(){
  const deptSel = document.getElementById("departemen");
  const proyekSel = document.getElementById("proyek");
  deptList.forEach(x=>{
    const o = document.createElement("option"); o.value=x; o.textContent=x; deptSel.appendChild(o);
  });
  // Saat departemen berubah, filter proyek
  deptSel.addEventListener("change", function(){
    submissionLoadRequestId++;
    selectedSubmissionKey = "";
    resetSubmissionForm(true);
    proyekSel.innerHTML = '<option value="">-- Pilih Proyek --</option>';
    const dpt = this.value;
    const proyeks = deptProyekMap[dpt] || [];
    proyeks.forEach(p=>{
      const o = document.createElement("option"); o.value=p; o.textContent=p; proyekSel.appendChild(o);
    });
    renderHistoryAccountOptions();
    renderTabel();
    if(document.getElementById("modalRiwayat").style.display === "block"){
      historyPage = 1;
      loadHistoryTransactions();
    }
  });
  proyekSel.addEventListener("change", loadSelectedSubmission);
  ["nama_pengisi", "email", "catatan"].forEach(id=>{
    const el = document.getElementById(id);
    if(el) el.addEventListener("input", markFormChanged);
  });

  // Trigger awal (prioritaskan deep-link dari Admin ?dept=...&proyek=...&akun=..., lalu pulihkan pilihan terakhir)
  const deepLink = getDeepLinkEditParams();
  if(deepLink && deepLink.dept && deptList.includes(deepLink.dept)){
    applyDeepLinkNavigationIfNeeded(deepLink);
  } else {
    let savedSel = null;
    try{
      savedSel = JSON.parse(localStorage.getItem(getLastSelectionKey()) || "null");
    }catch(_e){}
    if(savedSel && savedSel.departemen && deptList.includes(savedSel.departemen)){
      deptSel.value = savedSel.departemen;
      deptSel.dispatchEvent(new Event("change"));
      if(savedSel.proyek && (deptProyekMap[savedSel.departemen] || []).includes(savedSel.proyek)){
        proyekSel.value = savedSel.proyek;
        loadSelectedSubmission();
      }
    } else if(deptList.length>0){
      deptSel.dispatchEvent(new Event("change"));
    }
  }

  document.getElementById("searchHistory").addEventListener("input", function(){
    clearTimeout(historySearchTimer);
    historySearchTimer = setTimeout(()=>{
      historyPage = 1;
      loadHistoryTransactions();
    }, 250);
  });
  document.getElementById("filterHistoryAccount").addEventListener("change", function(){
    historyPage = 1;
    loadHistoryTransactions();
  });
  document.getElementById("modalRiwayat").addEventListener("click", function(event){
    if(event.target === this) tutupRiwayatTransaksi();
  });
  document.addEventListener("keydown", function(event){
    if(event.key === "Escape" && document.getElementById("modalRiwayat").style.display === "block"){
      tutupRiwayatTransaksi();
    }
  });
}

function resetSubmissionForm(clearContact){
  detailItemsMap = {};
  accountCompareLiniMap = {};
  editingExisting = false;
  currentDraftToken = "";
  lastLoadedServerUpdatedAt = "";
  hasUnsavedChanges = false;
  btnSimpan.textContent = "💾 Simpan Kuesioner";
  setAutoSaveStatus("");
  if(clearContact){
    document.getElementById("nama_pengisi").value = "";
    document.getElementById("email").value = "";
    document.getElementById("catatan").value = "";
  }
  renderTabel();
}

function collapseRecurringDetailItems(items){
  const groups = new Map();
  items.forEach(item=>{
    const key = JSON.stringify([
      item.nama||"", item.keterangan||"", item.nama_pihak||"", item.tipe_pihak||"",
      item.no_akun||"", item.tipe_akun||"", item.no_sumber||"", normalizeCompareLiniTag(item.compare_lini),
      item.qty||0, item.satuan||"", item.harga||0, item.total||0
    ]);
    if(!groups.has(key)) groups.set(key, []);
    groups.get(key).push(item);
  });
  const result = [];
  groups.forEach(group=>{
    const byMonth = {};
    group.forEach(item=>{
      if(!byMonth[item.bulan]) byMonth[item.bulan] = [];
      byMonth[item.bulan].push(item);
    });
    while(MONTH_KEYS.every(month=>byMonth[month] && byMonth[month].length)){
      const monthlyIds = {};
      MONTH_KEYS.forEach(month=>{
        const popped = byMonth[month].pop();
        if(popped && popped.budget_id) monthlyIds[month] = popped.budget_id;
      });
      const firstId = monthlyIds[MONTH_KEYS[0]] || "";
      result.push(Object.assign({}, group[0], {
        bulan: "setiap_bulan",
        budget_id: firstId || group[0].budget_id || "",
        _monthly_ids: Object.keys(monthlyIds).length ? monthlyIds : undefined
      }));
    }
    Object.values(byMonth).forEach(monthItems=>result.push(...monthItems));
  });
  return result;
}

function applyDraftToForm(draft){
  document.getElementById("nama_pengisi").value = draft.nama_pengisi || "";
  document.getElementById("email").value = draft.email || "";
  document.getElementById("catatan").value = draft.catatan || "";
  detailItemsMap = draft.detailItemsMap && typeof draft.detailItemsMap === "object" ? draft.detailItemsMap : {};
  accountCompareLiniMap = draft.accountCompareLiniMap && typeof draft.accountCompareLiniMap === "object" ? Object.assign({}, draft.accountCompareLiniMap) : {};
  syncPeralatanKerjaDeptRuleForCurrentForm(draft.departemen || getCurrentDeptName());
  if(draft.draftToken) currentDraftToken = draft.draftToken;
  hasUnsavedChanges = !!draft.dirty;
  renderTabel();
}

function buildSubmissionComparableKey(namaPengisi, email, catatan, itemsMap, accLiniMap){
  const normalizedMap = {};
  if(itemsMap && typeof itemsMap === "object"){
    Object.keys(itemsMap).sort().forEach(akunName => {
      const list = Array.isArray(itemsMap[akunName]) ? itemsMap[akunName] : [];
      if(!list.length) return;
      normalizedMap[akunName] = list.map(it => ({
        budget_id: String(it.budget_id || "").trim(),
        no_sumber: String(it.no_sumber || "").trim(),
        nama: String(it.nama || "").trim(),
        keterangan: String(it.keterangan || "").trim(),
        nama_pihak: String(it.nama_pihak || "").trim(),
        tipe_pihak: String(it.tipe_pihak || "").trim(),
        no_akun: String(it.no_akun || "").trim(),
        tipe_akun: String(it.tipe_akun || "").trim(),
        compare_lini: normalizeCompareLiniTag(it.compare_lini),
        bulan: String(it.bulan || "jan").trim(),
        qty: Number(it.qty) || 0,
        satuan: String(it.satuan || "").trim(),
        harga: Number(it.harga) || 0
      }));
    });
  }
  const normalizedLini = {};
  if(accLiniMap && typeof accLiniMap === "object"){
    Object.keys(accLiniMap).sort().forEach(k => {
      const v = normalizeCompareLiniTag(accLiniMap[k]);
      if(v) normalizedLini[k] = v;
    });
  }
  return JSON.stringify({
    nama_pengisi: String(namaPengisi || "").trim(),
    email: String(email || "").trim(),
    catatan: String(catatan || "").trim(),
    detailItemsMap: normalizedMap,
    accountCompareLiniMap: normalizedLini
  });
}

async function refreshSettingsSilently(){
  try{
    const [settingsResp, akunResp, glResp] = await Promise.all([
      fetch("api/settings", { cache: "no-store" }).then(r=>r.json()).catch(()=>null),
      fetch("api/akun", { cache: "no-store" }).then(r=>r.ok ? r.json() : null).catch(()=>null),
      fetch("api/gl-master", { cache: "no-store" }).then(r=>r.ok ? r.json() : null).catch(()=>null)
    ]);
    if(settingsResp && settingsResp.dept_proyek_map) deptProyekMap = settingsResp.dept_proyek_map;
    if(settingsResp && settingsResp.dept_akun_map) deptAkunMap = settingsResp.dept_akun_map;
    if(settingsResp && Number.isFinite(Number(settingsResp.asset_threshold))) globalAssetThreshold = Number(settingsResp.asset_threshold);
    if(settingsResp && Number.isFinite(Number(settingsResp.depreciation_years))) globalDepreciationYears = Number(settingsResp.depreciation_years);
    if(Array.isArray(akunResp) && akunResp.length > 0) akunData = akunResp;
    if(glResp && Array.isArray(glResp.accounts)){
      glMaster = glResp;
      renderGlDatalists();
    }
    renderTabel();
  }catch(_e){}
}

async function loadSelectedSubmission(loadOpts){
  const opts = loadOpts && typeof loadOpts === "object" ? loadOpts : {};
  const departemen = document.getElementById("departemen").value;
  const proyek = document.getElementById("proyek").value;
  if(!departemen || !proyek) return;
  const key = departemen + "||" + proyek;
  if(selectedSubmissionKey && selectedSubmissionKey !== key) resetSubmissionForm(true);
  selectedSubmissionKey = key;
  try{
    localStorage.setItem(getLastSelectionKey(), JSON.stringify({departemen, proyek}));
  }catch(_e){}
  const requestId = ++submissionLoadRequestId;
  const status = document.getElementById("statusSubmission");
  status.textContent = "Memeriksa pengisian tersimpan...";
  const localDraft = readLocalDraft(departemen, proyek);
  await refreshSettingsSilently();
  if(requestId !== submissionLoadRequestId) return;
  try{
    if(!adminAuthorization){
      try{
        const cachedAuth = typeof sessionStorage !== "undefined" && sessionStorage.getItem("budget2027_admin_auth");
        if(cachedAuth) adminAuthorization = cachedAuth;
      }catch(_e){}
    }
    const query = new URLSearchParams({departemen, proyek});
    const url = "api/submission?" + query.toString();
    const fetchOpts = { cache: "no-store" };
    if(adminAuthorization) fetchOpts.headers = { Authorization: adminAuthorization };
    let response = await fetch(url, fetchOpts);
    if(response.status === 401){
      if(!opts.preferServer && localDraft && localDraft.draftToken){
        applyDraftToForm(localDraft);
        lastLoadedServerUpdatedAt = localDraft.serverUpdatedAt || "";
        editingExisting = true;
        btnSimpan.textContent = "💾 Perbarui Kuesioner";
        status.textContent = "Pengisian tersimpan dipulihkan dari sesi browser ini.";
        setAutoSaveStatus("🟡 Draft lokal dipulihkan (" + fmtTimeClock(localDraft.savedAt) + ")");
        if(localDraft.dirty){
          showToast("🔄 Data lokal (pukul " + fmtTimeClock(localDraft.savedAt) + ") dipulihkan & disinkronkan...", "info", 3800);
          setTimeout(()=>{ runAutoSaveServer(true, true); }, 600);
        } else {
          showToast("🔄 Data lokal sesi ini dipulihkan secara otomatis", "info", 3000);
        }
        return;
      }
      if(response.status === 401){
        window.location.href = "/budget-gate.html?next=" + encodeURIComponent(window.location.pathname + window.location.search);
        return;
      }
    }
    const result = await response.json();
    if(requestId !== submissionLoadRequestId) return;
    if(!response.ok) throw new Error(result.error || "Gagal memuat pengisian tersimpan.");
    if(!result.found){
      resetSubmissionForm(false);
      if(localDraft && (localDraft.nama_pengisi || Object.keys(localDraft.detailItemsMap || {}).length > 0)){
        applyDraftToForm(localDraft);
        status.textContent = "Draft isian lokal sebelumnya dipulihkan & disinkronkan ke server.";
        setAutoSaveStatus("🟡 Draft lokal dipulihkan (" + fmtTimeClock(localDraft.savedAt) + ")");
        showToast("🔄 Draft lokal (pukul " + fmtTimeClock(localDraft.savedAt) + ") otomatis dimuat & disinkronkan...", "info", 3800);
        setTimeout(()=>{ runAutoSaveServer(true, true); }, 700);
      } else {
        status.textContent = "Belum ada pengisian untuk kombinasi ini. Form siap untuk pengisian baru.";
      }
      return;
    }
    const submission = result.submission;
    lastLoadedServerUpdatedAt = String(submission.updated_at || submission.timestamp || "");
    document.getElementById("nama_pengisi").value = submission.nama_pengisi || "";
    document.getElementById("email").value = submission.email || "";
    document.getElementById("catatan").value = submission.catatan || "";
    detailItemsMap = {};
    accountCompareLiniMap = {};
    submission.items.forEach(item=>{
      const itemLini = normalizeCompareLiniTag(item.compare_lini);
      if(itemLini) accountCompareLiniMap[item.akun] = itemLini;
      if(!item.skipped || (Array.isArray(item.detail_items) && item.detail_items.length > 0)){
        const collapsed = collapseRecurringDetailItems(item.detail_items || []);
        detailItemsMap[item.akun] = collapsed;
        if(!accountCompareLiniMap[item.akun] && collapsed.length > 0){
          const tags = collapsed.map(d => normalizeCompareLiniTag(d && d.compare_lini)).filter(Boolean);
          if(tags.length === collapsed.length && tags.every(t => t === tags[0])){
            accountCompareLiniMap[item.akun] = tags[0];
          }
        }
      }
    });
    syncPeralatanKerjaDeptRuleForCurrentForm(departemen);
    editingExisting = true;
    if(localDraft && localDraft.draftToken) currentDraftToken = localDraft.draftToken;
    hasUnsavedChanges = false;
    btnSimpan.textContent = "💾 Perbarui Kuesioner";
    status.textContent = "Pengisian tersimpan ditemukan. Perubahan akan memperbarui data yang ada.";
    renderTabel();

    if(localDraft && localDraft.dirty){
      const serverTime = new Date(submission.updated_at || submission.timestamp || 0).getTime();
      const draftTime = new Date(localDraft.savedAt || 0).getTime();
      const draftSnap = buildSubmissionComparableKey(localDraft.nama_pengisi, localDraft.email, localDraft.catatan, localDraft.detailItemsMap);
      const serverSnap = buildSubmissionComparableKey(submission.nama_pengisi, submission.email, submission.catatan, detailItemsMap);
      const serverChangedSinceDraft = !!(localDraft.serverUpdatedAt && lastLoadedServerUpdatedAt && localDraft.serverUpdatedAt !== lastLoadedServerUpdatedAt);

      if(opts.preferServer || serverChangedSinceDraft || draftSnap === serverSnap || draftTime <= serverTime){
        // Server sudah lebih baru / dibuka langsung dari Admin / identik — gunakan data server terbaru agar tidak menimpa
        hasUnsavedChanges = false;
        saveLocalDraft(false);
        setAutoSaveStatus("🟢 Data lokal & server sudah sinkron", true);
        if(!opts.preferServer && serverChangedSinceDraft && draftSnap !== serverSnap){
          showToast("ℹ️ Data terbaru dari server dimuat karena sudah ada pembaruan di server/Admin.", "info", 4200);
        }
      } else {
        // Data lokal memang berasal dari versi server yang sama & memiliki edit yang belum tersimpan
        applyDraftToForm(localDraft);
        hasUnsavedChanges = true;
        setAutoSaveStatus("🔄 Draft lokal (" + fmtTimeClock(localDraft.savedAt) + ") disinkronkan...");
        showToast("🔄 Draft lokal lebih baru (" + fmtTimeClock(localDraft.savedAt) + ") dipulihkan & disinkronkan...", "info", 3800);
        setTimeout(()=>{
          runAutoSaveServer(true, true).then(synced => {
            if(!synced){
              showToast("🟡 Draft lokal dimuat — lengkapi Nama Pengisi / tekan Simpan agar tersinkron ke server", "warn", 4200);
            }
          });
        }, 600);
      }
    }
  }catch(error){
    if(requestId !== submissionLoadRequestId) return;
    if(localDraft && (localDraft.nama_pengisi || Object.keys(localDraft.detailItemsMap || {}).length > 0)){
      applyDraftToForm(localDraft);
      status.textContent = "Gagal menghubungi server (" + error.message + "), tetapi draft lokal berhasil dipulihkan.";
      setAutoSaveStatus("🟡 Draft lokal dipulihkan (" + fmtTimeClock(localDraft.savedAt) + ")", false);
      showToast("🟡 Koneksi bermasalah — draft lokal (pukul " + fmtTimeClock(localDraft.savedAt) + ") dimuat otomatis", "warn", 4000);
    } else {
      status.textContent = error.message;
    }
  }
}

function createAdminAuthorization(password){
  const bytes = new TextEncoder().encode("admin:" + password);
  const binary = Array.from(bytes, byte=>String.fromCharCode(byte)).join("");
  return "Basic " + btoa(binary);
}

function getAllowedAccounts(){
  const department = document.getElementById("departemen").value;
  const configuredNames = deptAkunMap[department];
  if(!Array.isArray(configuredNames)) return akunData;
  const allowedNames = new Set(configuredNames);
  return akunData.filter(a=>allowedNames.has(a.nama));
}

function setAkunFilterSearch(val){
  akunFilterSearch = String(val || "").trim().toLowerCase();
  renderTabel();
}

function setAkunFilterMode(mode){
  akunFilterMode = mode || "all";
  document.querySelectorAll("#filterAkunChips .chip-filter").forEach(btn => {
    btn.classList.toggle("active", btn.dataset.filter === akunFilterMode);
  });
  renderTabel();
}

function updateLiveSummaryStrip(allowedAccounts){
  let grandTotal = 0;
  let totalAssetRp = 0;
  let totalAssetCount = 0;
  let filledCount = 0;
  let totalItemRows = 0;
  let glMappedCount = 0;
  allowedAccounts.forEach(a => {
    const monthly = hitungMonthlyDariDetail(a.nama);
    const rowTotal = monthly.reduce((s,v)=>s+v,0);
    const details = (detailItemsMap && detailItemsMap[a.nama]) || [];
    grandTotal += rowTotal;
    totalItemRows += details.length;
    if(isKuesionerAssetTrackedAccount(a.nama)){
      details.forEach(di => {
        const harga = Number(di.harga) || 0;
        if(harga >= globalAssetThreshold){
          const mult = di.bulan === "setiap_bulan" ? 12 : 1;
          const lineAmt = (Number(di.total) || ((Number(di.qty) || 0) * harga)) * mult;
          totalAssetRp += lineAmt;
          totalAssetCount++;
        }
      });
    }
    if(rowTotal > 0 || details.length > 0) filledCount++;
    const gl = getGlForAccount(a.nama);
    if(gl.no_akun) glMappedCount++;
  });
  const elRp = document.getElementById("liveTotalRp");
  const elAsset = document.getElementById("liveTotalAssetRp");
  const elAk = document.getElementById("liveAkunCount");
  const elIt = document.getElementById("liveItemRows");
  const elGl = document.getElementById("liveGlCoverage");
  if(elRp) elRp.textContent = "Rp " + fmtRp(grandTotal);
  if(elAsset){
    elAsset.textContent = "Rp " + fmtRp(totalAssetRp);
    elAsset.title = `${totalAssetCount} baris Asset (>= Rp ${fmtRp(globalAssetThreshold)})`;
  }
  if(elAk) elAk.textContent = `${filledCount} / ${allowedAccounts.length}`;
  if(elIt) elIt.textContent = `${totalItemRows} baris`;
  if(elGl) elGl.textContent = `${glMappedCount} / ${allowedAccounts.length}`;
}

function renderTabel(){
  tbody.innerHTML = "";
  let lastKategori = null;
  let renderedCount = 0;
  const allowedAccounts = getAllowedAccounts();
  const allowedNames = new Set(allowedAccounts.map(a=>a.nama));
  updateLiveSummaryStrip(allowedAccounts);

  const visibleAccounts = akunData.map((a, idx) => ({ a, idx })).filter(({ a }) => {
    if(!allowedNames.has(a.nama)) return false;
    const gl = getGlForAccount(a.nama);
    const monthly = hitungMonthlyDariDetail(a.nama);
    const rowTotal = monthly.reduce((s,v)=>s+v,0);
    const details = (detailItemsMap && detailItemsMap[a.nama]) || [];
    const isFilled = rowTotal > 0 || details.length > 0;
    if(akunFilterMode === "filled" && !isFilled) return false;
    if(akunFilterMode === "empty" && isFilled) return false;
    if(akunFilterSearch){
      const hay = [a.nama, a.kategori, gl.no_akun, gl.tipe_akun].filter(Boolean).join(" ").toLowerCase();
      if(!hay.includes(akunFilterSearch)) return false;
    }
    return true;
  });

  visibleAccounts.forEach(({ a, idx })=>{
    const isNewGroup = (a.kategori !== lastKategori);
    if(isNewGroup){
      const gtr = document.createElement("tr");
      gtr.className = "group-row";
      gtr.innerHTML = `<td colspan="17">${escapeHtml(a.kategori)}</td>`;
      tbody.appendChild(gtr);
      lastKategori = a.kategori;
    }

    const refTotal = a.bgt_ytd_2026 || 0;
    const refHtml = `
      <div style="font-size:.82rem;">
        <div style="color:var(--muted);">Budget 2026</div>
        <div style="font-weight:700;">Rp ${fmtRp(refTotal)}</div>
        ${a.actual2026_q1 && a.actual2026_q1.length ? `<div style="font-size:.76rem;color:var(--muted);">Actual Q1-26: Rp ${fmtRp(a.actual2026_q1.reduce((x,y)=>x+y,0))}</div>` : ""}
      </div>`;

    const monthly = hitungMonthlyDariDetail(a.nama);
    const rowTotal = monthly.reduce((s,v)=>s+v,0);
    const details = (detailItemsMap && detailItemsMap[a.nama]) || [];
    const gl = getGlForAccount(a.nama);
    const noBadge = gl.no_akun
      ? `<span class="gl-code-badge" title="No. Akun GL terikat">${escapeHtml(gl.no_akun)}</span>`
      : `<span class="gl-missing-badge" title="Isi No. Akun manual di Detail Item">Manual GL</span>`;
    const tipeBadge = gl.tipe_akun
      ? `<span class="tipe-akun-badge ${getTipeAkunBadgeClass(gl.tipe_akun)}">${escapeHtml(gl.tipe_akun)}</span>`
      : "";
    const countPill = details.length > 0 ? `<span class="badge-count-pill">${details.length}</span>` : "";
    const curDept = getCurrentDeptName();
    const explicitAccLini = getAccountExplicitCompareLini(a.nama);
    const effectiveAccLini = getEffectiveKuesionerLini(a.nama, curDept, null);
    const liniBadgeHtml = renderCompareLiniBadgeHtml(effectiveAccLini, !!explicitAccLini);
    const liniSelectHtml = `
      <select title="Tandai akun ini sebagai Budget LV (Sewa Kendaraan) atau Budget Manpower (HR Salary) untuk menu Compare Profit"
        style="width:auto;max-width:170px;padding:2px 6px;font-size:.71rem;border-radius:6px;border:1px solid #cbd5e1;background:#f8fafc;color:#334155;cursor:pointer;"
        onchange="setAccountCompareLiniByIdx(${idx}, this.value)">
        <option value="" ${!explicitAccLini ? "selected" : ""}>🏷️ Compare: Otomatis</option>
        <option value="LV" ${explicitAccLini === "LV" ? "selected" : ""}>🚗 Tandai Budget LV</option>
        <option value="MANPOWER" ${explicitAccLini === "MANPOWER" ? "selected" : ""}>👷 Tandai Budget Manpower</option>
        <option value="UMUM" ${explicitAccLini === "UMUM" ? "selected" : ""}>⚙️ Tandai Umum (AC/Elec)</option>
      </select>`;

    const tr = document.createElement("tr");
    tr.innerHTML = `
      <td style="font-weight:700; color:var(--primary-dark);">
        <div>${escapeHtml(a.nama)}</div>
        <div class="gl-meta-row" style="align-items:center;">${noBadge}${tipeBadge}${liniBadgeHtml}${liniSelectHtml}</div>
      </td>
      <td style="font-size:.8rem; color:var(--muted);">${escapeHtml(a.kategori)}</td>
      ${MONTH_KEYS.map((k,i)=>{
        const v = monthly[i];
        return `<td class="mon calc-cell" id="cell-${idx}-${k}">${v>0?fmtRp(v):"0"}</td>`;
      }).join("")}
      <td class="mon total-col calc-total" id="total-${idx}" style="font-weight:700; color:var(--primary-dark);">${rowTotal>0?fmtRp(rowTotal):"0"}</td>
      <td style="text-align:center;">
        <button class="btn btn-outline btn-sm" onclick="bukaModalDetail(${idx})">Detail Item${countPill}</button>
      </td>
      <td style="font-size:.8rem;">${refHtml}</td>
    `;
    tbody.appendChild(tr);
    renderedCount++;
  });
  if(allowedNames.size === 0){
    const row = document.createElement("tr");
    row.innerHTML = '<td colspan="17" class="muted">Belum ada nama akun aktif untuk departemen ini. Hubungi admin untuk mengatur kuesioner.</td>';
    tbody.appendChild(row);
  } else if(renderedCount === 0){
    const row = document.createElement("tr");
    row.innerHTML = '<td colspan="17" class="muted" style="text-align:center; padding:18px;">Tidak ada akun yang cocok dengan filter pencarian.</td>';
    tbody.appendChild(row);
  }
  cekValidasi();
}

function hitungMonthlyDariDetail(namaAkun){
  const monthly = MONTH_KEYS.map(()=>0);
  if(detailItemsMap && detailItemsMap[namaAkun]){
    detailItemsMap[namaAkun].forEach(di=>{
      const amount = computeDetailLineTotalClient(di);
      const normBulan = normalizeKuesionerBulan(di.bulan) || String(di.bulan || "").trim();
      if(normBulan === "setiap_bulan"){
        MONTH_KEYS.forEach((_,i)=>{ monthly[i] += amount; });
        return;
      }
      const mIdx = MONTH_KEYS.indexOf(normBulan);
      if(mIdx>=0){
        monthly[mIdx] += amount;
      }
    });
  }
  return monthly;
}

function escapeHtml(t){
  return String(t).replace(/[&<>"']/g, c=>({ "&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"})[c]);
}

function hitungGrandTotal(){
  // Digunakan untuk validasi
}

function renderHistoryAccountOptions(){
  const select = document.getElementById("filterHistoryAccount");
  if(!select) return;
  const previous = select.value;
  select.innerHTML = '<option value="">Semua akun aktif</option>';
  getAllowedAccounts().forEach(account=>{
    const option = document.createElement("option");
    option.value = account.nama;
    option.textContent = account.nama;
    select.appendChild(option);
  });
  if([...select.options].some(option=>option.value===previous)) select.value = previous;
}

function bukaRiwayatTransaksi(){
  const modal = document.getElementById("modalRiwayat");
  modal.style.display = "block";
  modal.setAttribute("aria-hidden", "false");
  renderHistoryAccountOptions();
  historyPage = 1;
  loadHistoryTransactions();
  document.getElementById("searchHistory").focus();
}

function tutupRiwayatTransaksi(){
  const modal = document.getElementById("modalRiwayat");
  modal.style.display = "none";
  modal.setAttribute("aria-hidden", "true");
  historyRequestId++;
}

async function loadHistoryTransactions(){
  const department = document.getElementById("departemen").value;
  const account = document.getElementById("filterHistoryAccount").value;
  const search = document.getElementById("searchHistory").value.trim();
  const status = document.getElementById("historyStatus");
  const body = document.getElementById("tbodyHistory");
  const requestId = ++historyRequestId;
  const query = new URLSearchParams({departemen:department, akun:account, q:search, page:String(historyPage), page_size:String(HISTORY_PAGE_SIZE)});
  status.textContent = "Memuat riwayat transaksi...";
  try{
    const response = await fetch("api/transactions-2026?" + query.toString());
    const result = await response.json();
    if(requestId !== historyRequestId) return;
    if(!response.ok) throw new Error(result.error || "Gagal memuat riwayat transaksi.");
    body.innerHTML = "";
    result.transactions.forEach(transaction=>{
      const tr = document.createElement("tr");
      const values = [
        transaction.tanggal, transaction.bulan, transaction.no_akun, transaction.akun,
        transaction.tipe_akun, transaction.keterangan, transaction.sumber,
        transaction.no_sumber, transaction.debit, transaction.kredit,
        transaction.saldo_rp, transaction.saldo, transaction.pihak,
        transaction.departemen, transaction.proyek,
        transaction.nilai_rekonsil
      ];
      tr.innerHTML = values.map(value=>`<td>${escapeHtml(value || "-")}</td>`).join("");
      body.appendChild(tr);
    });
    if(result.transactions.length===0){
      body.innerHTML = '<tr><td colspan="16">Tidak ada transaksi yang cocok.</td></tr>';
    }
    const pageCount = Math.max(1, Math.ceil(result.total / result.page_size));
    status.textContent = `${result.total.toLocaleString("id-ID")} transaksi ditemukan.`;
    document.getElementById("historyPageStatus").textContent = `Halaman ${result.page} dari ${pageCount}`;
    document.getElementById("historyPrev").disabled = result.page <= 1;
    document.getElementById("historyNext").disabled = result.page >= pageCount;
  }catch(error){
    if(requestId !== historyRequestId) return;
    status.textContent = error.message;
    body.innerHTML = '<tr><td colspan="17">Riwayat transaksi tidak dapat dimuat.</td></tr>';
    document.getElementById("historyPageStatus").textContent = "";
    document.getElementById("historyPrev").disabled = true;
    document.getElementById("historyNext").disabled = true;
  }
}

function ubahHalamanRiwayat(delta){
  historyPage = Math.max(1, historyPage + delta);
  loadHistoryTransactions();
}

function expandDetailItems(items, namaAkun){
  const defaultGl = namaAkun ? getGlForAccount(namaAkun) : { no_akun: "", tipe_akun: "" };
  const accLini = namaAkun ? getAccountExplicitCompareLini(namaAkun) : "";
  return (items || []).flatMap(di=>{
    const normBulan = normalizeKuesionerBulan(di.bulan) || String(di.bulan || "").trim() || "jan";
    const isRec = normBulan === "setiap_bulan";
    const months = isRec ? MONTH_KEYS : [MONTH_KEYS.includes(normBulan) ? normBulan : "jan"];
    const unitQty = Number(di.qty) || 0;
    const unitPrice = Number(di.harga) || 0;
    const lineTotal = computeDetailLineTotalClient(di);
    const assetTag = namaAkun ? getKuesionerAssetIdentity(namaAkun, unitPrice) : (di.asset_type || "");
    const itemLini = normalizeCompareLiniTag(di.compare_lini) || accLini;
    return months.map(bulan=>{
      const preservedBudgetId = isRec
        ? ((di._monthly_ids && di._monthly_ids[bulan]) ? String(di._monthly_ids[bulan]).trim() : "")
        : String(di.budget_id || "").trim();
      return {
        budget_id: preservedBudgetId || undefined,
        no_sumber: di.no_sumber ? String(di.no_sumber).trim() : "",
        nama: di.nama||"",
        keterangan: di.keterangan||"",
        nama_pihak: di.nama_pihak||"",
        tipe_pihak: di.tipe_pihak||"",
        no_akun: (di.no_akun !== undefined && di.no_akun !== null && String(di.no_akun).trim() !== "") ? String(di.no_akun).trim() : (defaultGl.no_akun || ""),
        tipe_akun: (di.tipe_akun !== undefined && di.tipe_akun !== null && String(di.tipe_akun).trim() !== "") ? String(di.tipe_akun).trim() : (defaultGl.tipe_akun || ""),
        compare_lini: itemLini || undefined,
        asset_type: assetTag || undefined,
        purchasing_marked: di.purchasing_marked ? true : undefined,
        purchasing_status: di.purchasing_status || undefined,
        purchasing_note: di.purchasing_note || undefined,
        qty: unitQty,
        satuan: di.satuan||"",
        harga: unitPrice,
        bulan: bulan,
        total: lineTotal
      };
    });
  });
}

function bukaConfirmYesNoModal(title, message, yesLabel, onConfirm){
  const modalEl = document.getElementById("modalConfirmYesNo");
  if(!modalEl){
    if(confirm(message)) onConfirm();
    return;
  }
  const titleEl = document.getElementById("judulConfirmYesNo");
  const descEl = document.getElementById("descConfirmYesNo");
  const yesBtn = document.getElementById("btnConfirmYes");
  if(titleEl) titleEl.textContent = title || "⚠️ Konfirmasi";
  if(descEl) descEl.innerHTML = message;
  if(yesBtn) yesBtn.textContent = yesLabel || "Ya (Yes)";
  pendingYesNoAction = typeof onConfirm === "function" ? onConfirm : null;
  modalEl.style.display = "block";
  modalEl.setAttribute("aria-hidden", "false");
  const noBtn = document.getElementById("btnConfirmNo");
  if(noBtn) setTimeout(()=>{ try{ noBtn.focus(); }catch(_e){} }, 40);
}

function resolveConfirmYesNo(accepted){
  const modalEl = document.getElementById("modalConfirmYesNo");
  if(modalEl){
    modalEl.style.display = "none";
    modalEl.setAttribute("aria-hidden", "true");
  }
  const cb = pendingYesNoAction;
  pendingYesNoAction = null;
  if(accepted && typeof cb === "function") cb();
}

function kosongkanSemua(){
  bukaConfirmYesNoModal(
    "⚠️ Konfirmasi Kosongkan Kuesioner",
    "Apakah Anda yakin ingin mengosongkan seluruh item pada semua akun di form ini?",
    "Ya (Yes), Kosongkan",
    () => {
      detailItemsMap = {};
      accountCompareLiniMap = {};
      renderTabel();
      markFormChanged();
      pesan.innerHTML = '<span class="muted">Semua isian dikosongkan.</span>';
      showToast("Semua isian telah dikosongkan", "info");
    }
  );
}

function cekValidasi(){
  let filledCount = 0;
  let emptyCount = 0;
  const allowedNames = new Set(getAllowedAccounts().map(a=>a.nama));
  if(allowedNames.size === 0){
    validasiEl.innerHTML = '<span class="err-msg">Belum ada nama akun aktif untuk departemen ini.</span>';
    btnSimpan.disabled = true;
    return;
  }
  akunData.forEach(a=>{
    if(!allowedNames.has(a.nama)) return;
    const monthly = hitungMonthlyDariDetail(a.nama);
    const total = monthly.reduce((s,v)=>s+v,0);
    if(total > 0 || (detailItemsMap[a.nama] && detailItemsMap[a.nama].length > 0)){
      filledCount++;
    } else {
      emptyCount++;
    }
  });
  btnSimpan.disabled = false;
  validasiEl.innerHTML = `<span class="ok-msg">✅ ${filledCount} akun sudah diisi budget (${emptyCount} akun kosong/tidak digunakan). Data siap disimpan kapan saja.</span>`;
}

// ---------- Modal Detail Item ----------
const modalDetail = document.getElementById("modalDetail");

function renderKuesionerAssetBadgeHtml(akunName, harga){
  const tag = getKuesionerAssetIdentity(akunName, harga);
  if(!tag) return '';
  return tag === "Asset"
    ? `<span class="asset-badge">🏢 Asset (&ge; Rp ${fmtRp(globalAssetThreshold)})</span>`
    : '<span class="non-asset-badge">Non Asset</span>';
}

function bukaModalDetail(idx, moveNotice){
  akunIndexEditing = idx;
  const a = akunData[idx];
  const gl = getGlForAccount(a.nama);
  document.getElementById("modalJudulAkun").textContent = "Detail Item - " + a.nama;
  const glInfoEl = document.getElementById("modalDetailGlInfo");
  if(glInfoEl){
    const noBadge = gl.no_akun
      ? `<span class="gl-code-badge">No. Akun: ${escapeHtml(gl.no_akun)}</span>`
      : `<span class="gl-missing-badge">No. Akun belum terikat (bisa diisi manual)</span>`;
    const tipeBadge = gl.tipe_akun
      ? `<span class="tipe-akun-badge ${getTipeAkunBadgeClass(gl.tipe_akun)}">Tipe Akun: ${escapeHtml(gl.tipe_akun)}</span>`
      : "";
    const assetNotice = isKuesionerAssetTrackedAccount(a.nama)
      ? `<span class="asset-badge">🏢 Otomatis Asset jika 1 barang &ge; Rp ${fmtRp(globalAssetThreshold)} (Depresiasi ${globalDepreciationYears} Thn)</span>`
      : "";
    const deptRuleNotice = isBiayaPeralatanKerjaAccount(a.nama)
      ? `<span class="badge badge-akun" style="font-size:.73rem;">Aturan Dept: SERVICE &amp; PRODUKSI = HPP &bull; Dept Lain = Beban</span>`
      : "";
    const curAccLini = getAccountExplicitCompareLini(a.nama);
    const accLiniCtrl = `
      <span style="display:inline-flex;align-items:center;gap:6px;margin-left:4px;padding:2px 8px;border-radius:8px;background:#f1f5f9;border:1px solid #cbd5e1;">
        <strong style="font-size:.75rem;color:#1e3a8a;">🏷️ Penanda Compare Akun:</strong>
        <select id="modalAccountCompareLiniSelect" style="width:auto;padding:2px 6px;font-size:.75rem;" onchange="setAccountCompareLiniByIdx(${idx}, this.value)">
          <option value="" ${!curAccLini ? "selected" : ""}>Otomatis / Default</option>
          <option value="LV" ${curAccLini === "LV" ? "selected" : ""}>🚗 Budget LV (Sewa Kendaraan)</option>
          <option value="MANPOWER" ${curAccLini === "MANPOWER" ? "selected" : ""}>👷 Budget Manpower (HR Salary)</option>
          <option value="UMUM" ${curAccLini === "UMUM" ? "selected" : ""}>⚙️ Operasional Umum (AC Part / Electrical)</option>
        </select>
      </span>`;
    glInfoEl.innerHTML = `<strong>Master GL Akun:</strong> ${noBadge} ${tipeBadge} ${assetNotice} ${deptRuleNotice} <span class="muted">&bull; Kategori: ${escapeHtml(a.kategori || "-")}</span> ${accLiniCtrl}`;
  }
  const existing = detailItemsMap[a.nama];
  if(Array.isArray(existing) && existing.length > 0){
    existing.forEach(di => {
      if((!di.no_akun || !String(di.no_akun).trim()) && gl.no_akun) di.no_akun = gl.no_akun;
      if(isBiayaPeralatanKerjaAccount(a.nama) && getCurrentDeptName()){
        const curT = String(di.tipe_akun || "").trim();
        if(!curT || curT === "Harga Pokok Penjualan" || curT === "Beban") di.tipe_akun = gl.tipe_akun;
      } else if((!di.tipe_akun || !String(di.tipe_akun).trim()) && gl.tipe_akun){
        di.tipe_akun = gl.tipe_akun;
      }
      const tag = getKuesionerAssetIdentity(a.nama, di.harga);
      if(tag) di.asset_type = tag;
    });
  }
  const statusEl = document.getElementById("statusDetailMove");
  if(statusEl){
    statusEl.innerHTML = moveNotice ? `<span class="ok-msg">${escapeHtml(moveNotice)}</span>` : "";
  }
  detailEditItemIndex = null;
  renderMoveAllAkunOptions(a.nama);
  resetDetailForm(true);
  renderTabelDetailItem(a.nama);
  modalDetail.style.display = "block";
  const focusEl = document.getElementById("newDetailNama");
  if(focusEl) setTimeout(()=>{ try{ focusEl.focus(); }catch(_e){} }, 50);
}

function getMoveAccountChoices(){
  const allowed = getAllowedAccounts();
  return allowed.length > 0 ? allowed : akunData;
}

function renderMoveAllDeptOptions(currentAkun){
  const selDept = document.getElementById("selectMoveAllDept");
  if(!selDept) return;
  const curDept = getCurrentDeptName();
  const prev = selDept.value;
  const otherDepts = (deptList || []).filter(d => d && d !== curDept);
  if(otherDepts.length === 0){
    selDept.innerHTML = '<option value="">Tidak ada dept lain</option>';
    return;
  }
  selDept.innerHTML = '<option value="">-- Dept Tujuan --</option>' +
    otherDepts.map(d => `<option value="${escapeHtml(d)}">${escapeHtml(d)}</option>`).join("");
  if(prev && otherDepts.includes(prev)) selDept.value = prev;
}

function renderMoveAllAkunOptions(currentAkun){
  const sel = document.getElementById("selectMoveAllAkun");
  const bar = document.getElementById("detailMoveBar");
  renderMoveAllDeptOptions(currentAkun);
  if(!sel || !bar) return;
  const choices = getMoveAccountChoices().filter(a => a.nama !== currentAkun);
  const otherDepts = (deptList || []).filter(d => d && d !== getCurrentDeptName());
  const hasItems = (detailItemsMap[currentAkun] || []).length > 0;
  if(choices.length === 0 && otherDepts.length === 0){
    sel.innerHTML = '<option value="">Tidak ada akun lain tersedia</option>';
    bar.hidden = true;
    return;
  }
  bar.hidden = !hasItems;
  sel.innerHTML = '<option value="">-- Pilih Akun Tujuan --</option>' +
    choices.map(a => {
      const g = getGlForAccount(a.nama);
      return `<option value="${escapeHtml(a.nama)}">${escapeHtml(a.nama)}${g.no_akun ? ` [${escapeHtml(g.no_akun)}]` : ""} (${escapeHtml(a.kategori || "-")})</option>`;
    }).join("");
}

function tutupModalDetail(opts){
  modalDetail.style.display = "none";
  akunIndexEditing = null;
  detailEditItemIndex = null;
  if(!(opts && opts.skipSave) && hasUnsavedChanges){
    clearTimeout(autoSaveDebounceTimer);
    runAutoSaveServer(true, true);
  }
}

window.addEventListener("click", function(event){
  if(event.target === modalDetail) tutupModalDetail();
  if(event.target === document.getElementById("modalMoveDept")) tutupModalMoveDept();
  if(event.target === document.getElementById("modalMoveAllDeptKuesioner")) tutupModalMoveAllDept();
});

function buildSelectOptionsHtml(list, currentVal, emptyLabel){
  const cur = String(currentVal || "").trim();
  const baseList = Array.isArray(list) ? [...list] : [];
  if(cur && !baseList.includes(cur)) baseList.push(cur);
  let html = `<option value="">${escapeHtml(emptyLabel)}</option>`;
  baseList.forEach(opt => {
    html += `<option value="${escapeHtml(opt)}" ${opt === cur ? "selected" : ""}>${escapeHtml(opt)}</option>`;
  });
  return html;
}

function getDetailMonthLabel(bulanVal){
  if(bulanVal === "setiap_bulan") return "01–12";
  const idx = MONTH_KEYS.indexOf(bulanVal);
  if(idx >= 0) return String(idx + 1).padStart(2, "0");
  const raw = String(bulanVal || "").trim();
  if(/^(0[1-9]|1[0-2])$/.test(raw)) return raw;
  return "01";
}

function getDetailMonthTitle(bulanVal){
  if(bulanVal === "setiap_bulan") return "Setiap Bulan (01–12)";
  const idx = MONTH_KEYS.indexOf(bulanVal);
  return idx >= 0 ? (String(idx + 1).padStart(2, "0") + " - " + MONTH_LABELS[idx] + " 2027") : (bulanVal || "01 - Jan 2027");
}

function getTipeAkunChoicesList(){
  return Array.isArray(glMaster.tipe_akun_list) && glMaster.tipe_akun_list.length
    ? glMaster.tipe_akun_list
    : ["Harga Pokok Penjualan", "Beban", "Beban lain-lain", "Pendapatan lain"];
}

function populateNewDetailTipeAkunSelect(selectedVal){
  const sel = document.getElementById("newDetailTipeAkun");
  if(!sel) return;
  sel.innerHTML = buildSelectOptionsHtml(getTipeAkunChoicesList(), selectedVal, "-- Pilih Tipe --");
}

function onNewDetailNoAkunInput(){
  const noEl = document.getElementById("newDetailNoAkun");
  if(!noEl) return;
  const glMatch = glByNoAkun[String(noEl.value || "").trim()];
  if(glMatch && glMatch.tipe_akun){
    const selTipe = document.getElementById("newDetailTipeAkun");
    if(selTipe){
      if(![...selTipe.options].some(o => o.value === glMatch.tipe_akun)){
        const opt = document.createElement("option");
        opt.value = glMatch.tipe_akun;
        opt.textContent = glMatch.tipe_akun;
        selTipe.appendChild(opt);
      }
      selTipe.value = glMatch.tipe_akun;
    }
  }
}

function updateDetailFormPreview(){
  const qtyEl = document.getElementById("newDetailQty");
  const hargaEl = document.getElementById("newDetailHarga");
  const bulanEl = document.getElementById("newDetailBulan");
  const hintEl = document.getElementById("newDetailHargaHint");
  const prevEl = document.getElementById("detailFormPreview");
  const assetEl = document.getElementById("newDetailAssetBadge");
  const qty = parseFloat(qtyEl ? qtyEl.value : 0) || 0;
  const harga = parseFloat(hargaEl ? hargaEl.value : 0) || 0;
  const bulan = bulanEl ? bulanEl.value : "jan";
  const monthly = qty * harga;
  const annual = monthly * (bulan === "setiap_bulan" ? 12 : 1);
  if(hintEl) hintEl.textContent = "= Rp " + fmtRp(harga);
  if(prevEl){
    prevEl.innerHTML = `<span class="muted">Per Bulan:</span> <b>Rp ${fmtRp(monthly)}</b> <span style="color:#cbd5e1;">|</span> <span class="muted">Total Tahun:</span> <b style="color:#1d4ed8;">Rp ${fmtRp(annual)}</b>`;
  }
  if(assetEl && akunIndexEditing !== null && akunData[akunIndexEditing]){
    assetEl.innerHTML = renderKuesionerAssetBadgeHtml(akunData[akunIndexEditing].nama, harga);
  }
}

function resetDetailForm(clearInputs){
  detailEditItemIndex = null;
  const panel = document.getElementById("detailAddPanel");
  const titleEl = document.getElementById("detailFormModeTitle");
  const btnSubmit = document.getElementById("btnSubmitDetailForm");
  const btnCancel = document.getElementById("btnCancelEditDetail");
  if(panel) panel.classList.remove("is-editing-mode");
  if(titleEl) titleEl.textContent = "➕ Tambah Item Baru";
  if(btnSubmit){
    btnSubmit.textContent = "➕ Tambahkan ke Daftar";
    btnSubmit.classList.remove("btn-warning");
    btnSubmit.classList.add("btn-primary");
  }
  if(btnCancel) btnCancel.hidden = true;

  const namaAkun = akunIndexEditing !== null && akunData[akunIndexEditing] ? akunData[akunIndexEditing].nama : "";
  const defaultGl = namaAkun ? getGlForAccount(namaAkun) : { no_akun: "", tipe_akun: "" };

  if(clearInputs !== false){
    const elNama = document.getElementById("newDetailNama");
    const elKet = document.getElementById("newDetailKet");
    const elQty = document.getElementById("newDetailQty");
    const elSat = document.getElementById("newDetailSatuan");
    const elHrg = document.getElementById("newDetailHarga");
    const elBln = document.getElementById("newDetailBulan");
    const elPhk = document.getElementById("newDetailPihak");
    const elNoS = document.getElementById("newDetailNoSumber");
    const elNo = document.getElementById("newDetailNoAkun");
    const elLini = document.getElementById("newDetailCompareLini");
    if(elNama) elNama.value = "";
    if(elKet) elKet.value = "";
    if(elQty) elQty.value = 1;
    if(elSat) elSat.value = "UNIT";
    if(elHrg) elHrg.value = 0;
    if(elBln) elBln.value = MONTH_KEYS[0];
    if(elPhk) elPhk.value = "";
    if(elNoS) elNoS.value = "";
    if(elNo) elNo.value = defaultGl.no_akun || "";
    if(elLini) elLini.value = namaAkun ? getAccountExplicitCompareLini(namaAkun) : "";
    populateNewDetailTipeAkunSelect(defaultGl.tipe_akun || "");
  }
  updateDetailFormPreview();
}

function editDetailItem(i){
  if(akunIndexEditing === null || !akunData[akunIndexEditing]) return;
  const namaAkun = akunData[akunIndexEditing].nama;
  const items = detailItemsMap[namaAkun] || [];
  const di = items[i];
  if(!di) return;
  detailEditItemIndex = i;
  const defaultGl = getGlForAccount(namaAkun);

  const panel = document.getElementById("detailAddPanel");
  const titleEl = document.getElementById("detailFormModeTitle");
  const btnSubmit = document.getElementById("btnSubmitDetailForm");
  const btnCancel = document.getElementById("btnCancelEditDetail");
  if(panel) panel.classList.add("is-editing-mode");
  const bidSuffix = di.budget_id ? ` [${di.budget_id}]` : "";
  if(titleEl) titleEl.textContent = `✏️ Edit Item #${i + 1}${bidSuffix}`;
  if(btnSubmit) btnSubmit.textContent = `✅ Simpan Perubahan Item #${i + 1}`;
  if(btnCancel) btnCancel.hidden = false;

  document.getElementById("newDetailNama").value = di.nama || "";
  document.getElementById("newDetailKet").value = di.keterangan || "";
  document.getElementById("newDetailQty").value = Number(di.qty) || 0;
  document.getElementById("newDetailSatuan").value = String(di.satuan || "UNIT").trim().toUpperCase();
  document.getElementById("newDetailHarga").value = Number(di.harga) || 0;
  document.getElementById("newDetailBulan").value = normalizeKuesionerBulan(di.bulan) || MONTH_KEYS[0];
  document.getElementById("newDetailPihak").value = di.nama_pihak || "";
  const elNoS = document.getElementById("newDetailNoSumber");
  if(elNoS) elNoS.value = di.no_sumber || "";
  document.getElementById("newDetailNoAkun").value = di.no_akun || defaultGl.no_akun || "";
  const elLini = document.getElementById("newDetailCompareLini");
  if(elLini) elLini.value = normalizeCompareLiniTag(di.compare_lini) || getAccountExplicitCompareLini(namaAkun) || "";
  populateNewDetailTipeAkunSelect(di.tipe_akun || defaultGl.tipe_akun || "");

  updateDetailFormPreview();
  renderTabelDetailItem(namaAkun);
  const elNama = document.getElementById("newDetailNama");
  if(elNama) elNama.focus();
}

function cancelEditDetailForm(){
  if(akunIndexEditing === null || !akunData[akunIndexEditing]) return;
  const namaAkun = akunData[akunIndexEditing].nama;
  resetDetailForm(true);
  renderTabelDetailItem(namaAkun);
}

function submitDetailForm(){
  if(akunIndexEditing === null || !akunData[akunIndexEditing]) return;
  const namaAkun = akunData[akunIndexEditing].nama;
  const defaultGl = getGlForAccount(namaAkun);
  const nama = String(document.getElementById("newDetailNama").value || "").trim();
  const keterangan = String(document.getElementById("newDetailKet").value || "").trim();
  const qty = parseFloat(document.getElementById("newDetailQty").value) || 0;
  const satuan = String(document.getElementById("newDetailSatuan").value || "").trim();
  const harga = parseFloat(document.getElementById("newDetailHarga").value) || 0;
  const bulan = String(document.getElementById("newDetailBulan").value || MONTH_KEYS[0]).trim();
  const namaPihak = String(document.getElementById("newDetailPihak").value || "").trim();
  const elNoS = document.getElementById("newDetailNoSumber");
  const noSumber = elNoS ? String(elNoS.value || "").trim() : "";
  const noAkun = String(document.getElementById("newDetailNoAkun").value || "").trim() || defaultGl.no_akun || "";
  const tipeAkun = String(document.getElementById("newDetailTipeAkun").value || "").trim() || defaultGl.tipe_akun || "";
  const elLini = document.getElementById("newDetailCompareLini");
  const compareLini = normalizeCompareLiniTag(elLini ? elLini.value : "") || getAccountExplicitCompareLini(namaAkun);

  if(!nama){
    alert("Isi Nama Item / Barang terlebih dahulu.");
    document.getElementById("newDetailNama").focus();
    return;
  }

  if(!detailItemsMap[namaAkun]) detailItemsMap[namaAkun] = [];
  const items = detailItemsMap[namaAkun];
  const suggestedTipePihak = namaPihak ? (pihakTipeMap[namaPihak.toLowerCase()] || "") : "";
  const isEditing = detailEditItemIndex !== null && items[detailEditItemIndex];
  const baseObj = isEditing ? Object.assign({}, items[detailEditItemIndex]) : {};
  const rowObj = Object.assign(baseObj, {
    nama,
    keterangan,
    nama_pihak: namaPihak,
    tipe_pihak: baseObj.tipe_pihak || suggestedTipePihak,
    no_sumber: noSumber,
    no_akun: noAkun,
    tipe_akun: tipeAkun,
    qty,
    satuan,
    harga,
    bulan,
    total: qty * harga
  });
  if(compareLini) rowObj.compare_lini = compareLini;
  else delete rowObj.compare_lini;
  if(bulan !== "setiap_bulan"){
    const monthSpecificId = (baseObj._monthly_ids && baseObj._monthly_ids[bulan]) || baseObj.budget_id || "";
    if(monthSpecificId) rowObj.budget_id = monthSpecificId;
    else delete rowObj.budget_id;
    delete rowObj._monthly_ids;
  } else if(!baseObj._monthly_ids && baseObj.budget_id){
    const origBulan = normalizeKuesionerBulan(baseObj.bulan);
    const holderMonth = MONTH_KEYS.includes(origBulan) ? origBulan : MONTH_KEYS[0];
    rowObj._monthly_ids = { [holderMonth]: baseObj.budget_id };
  }
  const tag = getKuesionerAssetIdentity(namaAkun, harga);
  if(tag) rowObj.asset_type = tag; else delete rowObj.asset_type;

  if(isEditing){
    items[detailEditItemIndex] = rowObj;
    showToast(`Item #${detailEditItemIndex + 1} berhasil diperbarui`, "success");
  } else {
    items.push(rowObj);
    showToast(`"${nama}" ditambahkan ke daftar`, "success");
  }

  resetDetailForm(true);
  renderTabelDetailItem(namaAkun);
  renderTabel();
  markFormChanged();
  const elNama = document.getElementById("newDetailNama");
  if(elNama) elNama.focus();
}

function renderTabelDetailItem(namaAkun){
  const tbodyEl = document.getElementById("tbodyDetailAdded");
  const tfootEl = document.getElementById("tfootDetailAdded");
  if(!tbodyEl) return;
  tbodyEl.innerHTML = "";
  if(tfootEl) tfootEl.innerHTML = "";

  const items = detailItemsMap[namaAkun] || [];
  const countEl = document.getElementById("detailCountSummary");
  if(countEl) countEl.textContent = items.length + " Item";
  const accountChoices = getMoveAccountChoices();
  const defaultGl = getGlForAccount(namaAkun);

  if(items.length === 0){
    tbodyEl.innerHTML = `
      <tr>
        <td colspan="13" class="muted" style="text-align:center; padding:28px 16px;">
          Belum ada item yang ditambahkan di akun <b>${escapeHtml(namaAkun)}</b>. Isi kolom form di atas lalu klik <b>➕ Tambahkan ke Daftar</b>.
        </td>
      </tr>
    `;
    renderMoveAllAkunOptions(namaAkun);
    hitungGrandTotalDetail();
    return;
  }

  let sumMonthly = 0;
  let sumAnnual = 0;

  items.forEach((di, i)=>{
    const curNoAkun = di.no_akun !== undefined && di.no_akun !== null && String(di.no_akun).trim() !== ""
      ? String(di.no_akun).trim()
      : (defaultGl.no_akun || "");
    const curTipeAkun = di.tipe_akun !== undefined && di.tipe_akun !== null && String(di.tipe_akun).trim() !== ""
      ? String(di.tipe_akun).trim()
      : (defaultGl.tipe_akun || "");
    const qtyVal = Number(di.qty) || 0;
    const hargaVal = Number(di.harga) || 0;
    const monthlyTotal = qtyVal * hargaVal;
    const isRecurring = di.bulan === "setiap_bulan";
    const annualTotal = monthlyTotal * (isRecurring ? 12 : 1);
    sumMonthly += monthlyTotal;
    sumAnnual += annualTotal;

    const budgetIdDisplay = di._monthly_ids && di._monthly_ids.jan
      ? `${di._monthly_ids.jan}..12`
      : (di.budget_id || "Auto");
    const budgetIdHtml = di.budget_id || (di._monthly_ids && di._monthly_ids.jan)
      ? `<span class="budget-id-pill">${escapeHtml(budgetIdDisplay)}</span>`
      : `<span class="muted" style="font-size:.73rem;">Auto</span>`;
    const noSumberHtml = di.no_sumber
      ? `<span class="no-sumber-pill">${escapeHtml(di.no_sumber)}</span>`
      : `<span class="muted">-</span>`;
    const assetHtml = renderKuesionerAssetBadgeHtml(namaAkun, hargaVal);
    const pihakHtml = di.nama_pihak
      ? `<span class="vendor-badge">${escapeHtml(di.nama_pihak)}</span>`
      : `<span class="muted">-</span>`;
    const noAkunBadge = curNoAkun
      ? `<span class="gl-code-badge">${escapeHtml(curNoAkun)}</span>`
      : `<span class="gl-missing-badge">-</span>`;
    const tipeAkunBadge = curTipeAkun
      ? `<span class="tipe-akun-badge ${getTipeAkunBadgeClass(curTipeAkun)}">${escapeHtml(curTipeAkun)}</span>`
      : "";
    const monthPill = `<span class="detail-month-pill ${isRecurring ? '' : 'is-single'}" title="${escapeHtml(getDetailMonthTitle(di.bulan))}">${escapeHtml(getDetailMonthLabel(di.bulan))}</span>`;
    const accountOptionsHtml = accountChoices.map(a =>
      `<option value="${escapeHtml(a.nama)}" ${a.nama === namaAkun ? 'selected' : ''}>${escapeHtml(a.nama)}</option>`
    ).join("");

    const tr = document.createElement("tr");
    if(detailEditItemIndex === i) tr.className = "is-editing-row";
    const curItemLini = normalizeCompareLiniTag(di.compare_lini);
    const effItemLini = getEffectiveKuesionerLini(namaAkun, getCurrentDeptName(), di);
    const itemLiniBadge = renderCompareLiniBadgeHtml(effItemLini, !!(curItemLini || getAccountExplicitCompareLini(namaAkun)));
    tr.innerHTML = `
      <td style="text-align:center;">${budgetIdHtml}</td>
      <td class="mon" style="text-align:center; font-weight:700;">${i + 1}</td>
      <td>
        <div style="font-weight:700; color:var(--primary-dark);">${escapeHtml(di.nama || "-")} ${assetHtml} ${itemLiniBadge}</div>
        ${di.keterangan ? `<div class="muted" style="font-size:.76rem; margin-top:2px;">${escapeHtml(di.keterangan)}</div>` : ""}
        <div style="margin-top:4px;">
          <select title="Tandai item ini sebagai Budget LV atau Budget Manpower (HR Salary)"
            style="width:auto;padding:2px 6px;font-size:.71rem;border-radius:6px;border:1px solid #cbd5e1;background:#f8fafc;color:#334155;"
            onchange="updateDetailItem(${i}, 'compare_lini', this.value); renderTabelDetailItem('${escapeHtml(namaAkun).replace(/'/g, "\\'")}')">
            <option value="" ${!curItemLini ? "selected" : ""}>🏷️ Compare: Otomatis</option>
            <option value="LV" ${curItemLini === "LV" ? "selected" : ""}>🚗 Budget LV (Sewa Kendaraan)</option>
            <option value="MANPOWER" ${curItemLini === "MANPOWER" ? "selected" : ""}>👷 Budget Manpower (HR Salary)</option>
            <option value="UMUM" ${curItemLini === "UMUM" ? "selected" : ""}>⚙️ Umum (AC Part / Electrical)</option>
          </select>
        </div>
      </td>
      <td>${pihakHtml}</td>
      <td style="text-align:center;">${noSumberHtml}</td>
      <td><div class="gl-meta-row" style="margin-top:0;">${noAkunBadge}${tipeAkunBadge}</div></td>
      <td style="text-align:center;">${monthPill}</td>
      <td class="mon" style="text-align:right; font-weight:600;">${qtyVal.toLocaleString("id-ID")} <span class="muted" style="font-weight:500;">${escapeHtml(di.satuan || "")}</span></td>
      <td class="mon" style="text-align:right;">Rp ${fmtRp(hargaVal)}</td>
      <td class="mon" style="text-align:right; font-weight:600;">Rp ${fmtRp(monthlyTotal)}</td>
      <td class="mon" style="text-align:right; font-weight:800; color:#1d4ed8;">Rp ${fmtRp(annualTotal)}</td>
      <td>
        <select title="Pindahkan item ini ke akun lain jika salah akun" style="width:100%; padding:5px 7px; font-size:.78rem;" onchange="pindahSatuItemKeAkun(${i}, this.value)">
          ${accountOptionsHtml}
        </select>
      </td>
      <td class="detail-actions">
        <button class="btn btn-outline btn-xs" type="button" title="Edit item di form atas" onclick="editDetailItem(${i})">✏️ Edit</button>
        <button class="btn btn-outline btn-xs" type="button" title="Duplikat baris ini" onclick="duplikatBarisDetail(${i})">📋</button>
        <button class="btn btn-outline btn-xs" type="button" title="Pindahkan item ini ke Departemen lain" onclick="bukaModalMoveDept(${i})">🏢</button>
        <button class="btn btn-outline btn-xs" type="button" title="Terapkan harga ke item serupa pada semua kuesioner" onclick="bukaHargaGlobal(${i})">🌐</button>
        <button class="btn btn-danger btn-xs" type="button" aria-label="Hapus item" title="Hapus item" onclick="hapusDetailItem(${i})">🗑️</button>
      </td>
    `;
    tbodyEl.appendChild(tr);
  });

  if(tfootEl){
    tfootEl.innerHTML = `
      <tr>
        <td colspan="9">TOTAL (${items.length} item di akun ${escapeHtml(namaAkun)})</td>
        <td class="mon" style="text-align:right;">Rp ${fmtRp(sumMonthly)}</td>
        <td class="mon" style="text-align:right; color:#1e3a8a;">Rp ${fmtRp(sumAnnual)}</td>
        <td colspan="2"></td>
      </tr>
    `;
  }

  renderMoveAllAkunOptions(namaAkun);
  hitungGrandTotalDetail();
}

function pindahSatuItemKeAkun(i, targetAkun){
  const sourceAkun = akunData[akunIndexEditing].nama;
  if(!targetAkun || targetAkun === sourceAkun) return;
  const items = detailItemsMap[sourceAkun] || [];
  const item = items[i];
  if(!item) return;

  const moved = Object.assign({}, item);
  const targetGl = getGlForAccount(targetAkun);
  moved.no_akun = targetGl.no_akun || "";
  moved.tipe_akun = targetGl.tipe_akun || "";
  const tag = getKuesionerAssetIdentity(targetAkun, moved.harga);
  if(tag) moved.asset_type = tag; else delete moved.asset_type;
  moved.total = (moved.qty || 0) * (moved.harga || 0);
  if(!detailItemsMap[targetAkun]) detailItemsMap[targetAkun] = [];
  detailItemsMap[targetAkun].push(moved);
  items.splice(i, 1);

  const statusEl = document.getElementById("statusDetailMove");
  if(statusEl){
    const label = moved.nama ? `"${moved.nama}"` : "Item tanpa nama";
    statusEl.innerHTML = `<span class="ok-msg">✅ ${escapeHtml(label)} dipindahkan ke akun <b>${escapeHtml(targetAkun)}</b> (No. Akun &amp; Tipe Akun disesuaikan otomatis).</span>`;
  }
  if(detailEditItemIndex === i){
    resetDetailForm(true);
  } else if(detailEditItemIndex !== null && detailEditItemIndex > i){
    detailEditItemIndex--;
  }
  renderTabelDetailItem(sourceAkun);
  renderTabel();
  markFormChanged();
}

function executeMoveAllItems(sourceAkun, targetAkun){
  const sourceItems = detailItemsMap[sourceAkun] || [];
  if(sourceItems.length === 0) return;
  if(!detailItemsMap[targetAkun]) detailItemsMap[targetAkun] = [];
  const targetGl = getGlForAccount(targetAkun);
  const movedCount = sourceItems.length;
  sourceItems.forEach(item => {
    const clone = Object.assign({}, item);
    clone.no_akun = targetGl.no_akun || "";
    clone.tipe_akun = targetGl.tipe_akun || "";
    const tag = getKuesionerAssetIdentity(targetAkun, clone.harga);
    if(tag) clone.asset_type = tag; else delete clone.asset_type;
    clone.total = (clone.qty || 0) * (clone.harga || 0);
    detailItemsMap[targetAkun].push(clone);
  });
  detailItemsMap[sourceAkun] = [];

  renderTabel();
  markFormChanged();
  showToast(`${movedCount} item dipindahkan ke ${targetAkun}`, "success");
  const targetIdx = akunData.findIndex(a => a.nama === targetAkun);
  if(targetIdx >= 0){
    bukaModalDetail(targetIdx, `✅ ${movedCount} item dipindahkan dari "${sourceAkun}" ke "${targetAkun}" & No. Akun disesuaikan.`);
  } else {
    renderTabelDetailItem(sourceAkun);
  }
}

function tutupModalPasswordMoveAll(){
  const m = document.getElementById("modalPasswordMoveAll");
  if(m){
    m.style.display = "none";
    m.setAttribute("aria-hidden", "true");
  }
  pendingMoveAllContext = null;
}

function toggleMoveAllPasswordVisibility(){
  const inp = document.getElementById("inputMoveAllPassword");
  if(!inp) return;
  inp.type = inp.type === "password" ? "text" : "password";
}

function konfirmasiPasswordMoveAll(){
  const ctx = pendingMoveAllContext;
  tutupModalPasswordMoveAll();
  if(ctx) executeMoveAllItems(ctx.sourceAkun, ctx.targetAkun);
}

function pindahSemuaItemKeAkun(){
  const sourceAkun = akunData[akunIndexEditing].nama;
  const targetSel = document.getElementById("selectMoveAllAkun");
  const targetAkun = targetSel ? targetSel.value : "";
  if(!targetAkun){
    alert("Pilih nama akun tujuan terlebih dahulu.");
    return;
  }
  if(targetAkun === sourceAkun) return;
  const sourceItems = detailItemsMap[sourceAkun] || [];
  if(sourceItems.length === 0) return;

  pendingMoveAllContext = { sourceAkun, targetAkun };
  const descEl = document.getElementById("descPasswordMoveAll");
  const inp = document.getElementById("inputMoveAllPassword");
  const errEl = document.getElementById("errMoveAllPassword");
  const modalEl = document.getElementById("modalPasswordMoveAll");
  if(descEl){
    descEl.innerHTML = `Anda akan memindahkan <b>${sourceItems.length} item</b> dari akun <b>${escapeHtml(sourceAkun)}</b> ke akun <b>${escapeHtml(targetAkun)}</b>.<br>Tindakan ini dilindungi password.`;
  }
  if(inp){ inp.type = "password"; inp.value = ""; }
  if(errEl) errEl.textContent = "";
  if(modalEl){
    modalEl.style.display = "block";
    modalEl.setAttribute("aria-hidden", "false");
    if(inp) setTimeout(()=>{ try{ inp.focus(); }catch(_e){} }, 40);
  }
}

function getMoveDeptSelectedAnnual(items){
  return (items || []).reduce((sum, di) => {
    const qtyVal = Number(di.qty) || 0;
    const hargaVal = Number(di.harga) || 0;
    const mTotal = qtyVal * hargaVal;
    return sum + mTotal * (di.bulan === "setiap_bulan" ? 12 : 1);
  }, 0);
}

function bukaModalMoveDept(itemIdx){
  if(akunIndexEditing === null || !akunData[akunIndexEditing]) return;
  const sourceAkun = akunData[akunIndexEditing].nama;
  const curDept = getCurrentDeptName();
  const proyekEl = document.getElementById("proyek");
  const curProyek = proyekEl ? String(proyekEl.value || "").trim() : "";
  if(!curDept){
    alert("Pilih Departemen asal terlebih dahulu di halaman utama kuesioner.");
    return;
  }
  const list = detailItemsMap[sourceAkun] || [];
  if(list.length === 0){
    alert("Belum ada item untuk dipindahkan.");
    return;
  }
  const isSingle = itemIdx !== null && itemIdx !== undefined && Number.isInteger(Number(itemIdx));
  const indices = isSingle ? [Number(itemIdx)] : list.map((_, idx) => idx);
  const selectedRows = indices.map(idx => list[idx]).filter(Boolean);
  if(selectedRows.length === 0) return;

  const otherDepts = (deptList || []).filter(d => d && d !== curDept);
  if(otherDepts.length === 0){
    alert("Belum ada Departemen lain yang terdaftar pada master pengaturan.");
    return;
  }

  pendingMoveDeptContext = {
    sourceDept: curDept,
    sourceProyek: curProyek,
    sourceAkun,
    indices,
    isSingle
  };

  const infoEl = document.getElementById("infoMoveDept");
  const totalMove = getMoveDeptSelectedAnnual(selectedRows);
  if(infoEl){
    const itemDesc = isSingle
      ? `<b>1 Item:</b> ${escapeHtml(selectedRows[0].nama || "-")} (${escapeHtml(getDetailMonthLabel(selectedRows[0].bulan))})`
      : `<b>Semua ${selectedRows.length} Item</b> di akun ini`;
    infoEl.innerHTML =
      `<div><b>Asal:</b> Dept <b>${escapeHtml(curDept)}</b> &bull; Proyek <b>${escapeHtml(curProyek || "-")}</b> &bull; Akun <b>${escapeHtml(sourceAkun)}</b></div>` +
      `<div style="margin-top:4px;">${itemDesc} &bull; Total Nilai: <b>Rp ${fmtRp(totalMove)}/thn</b></div>`;
  }

  const selTopDept = document.getElementById("selectMoveAllDept");
  const preChosenDept = selTopDept && selTopDept.value && selTopDept.value !== curDept ? selTopDept.value : otherDepts[0];
  const selDept = document.getElementById("selectTargetMoveDept");
  if(selDept){
    selDept.innerHTML = otherDepts.map(d => `<option value="${escapeHtml(d)}"${d === preChosenDept ? " selected" : ""}>${escapeHtml(d)}</option>`).join("");
  }

  const noteInp = document.getElementById("inputMoveDeptNote");
  if(noteInp) noteInp.value = "";
  const errEl = document.getElementById("errMoveDept");
  if(errEl) errEl.textContent = "";
  const pwWrap = document.getElementById("wrapMoveDeptPassword");
  const pwInp = document.getElementById("inputMoveDeptPassword");
  if(pwWrap) pwWrap.hidden = !(securityEnabled && !adminAuthorization);
  if(pwInp){ pwInp.type = "password"; pwInp.value = ""; }

  onTargetMoveDeptChange();

  const modal = document.getElementById("modalMoveDept");
  if(modal){
    modal.style.display = "block";
    modal.setAttribute("aria-hidden", "false");
  }
}

function onTargetMoveDeptChange(){
  if(!pendingMoveDeptContext) return;
  const selDept = document.getElementById("selectTargetMoveDept");
  const targetDept = selDept ? selDept.value : "";

  const selProy = document.getElementById("selectTargetMoveProyek");
  if(selProy){
    const allowedProy = Array.isArray(deptProyekMap[targetDept]) && deptProyekMap[targetDept].length > 0
      ? deptProyekMap[targetDept] : (proyekList || []);
    const allProy = allowedProy.length > 0 ? allowedProy : (proyekList || []);
    const curP = pendingMoveDeptContext.sourceProyek;
    const listToShow = curP && !allProy.includes(curP) ? [curP].concat(allProy) : allProy;
    selProy.innerHTML = listToShow.map(p => `<option value="${escapeHtml(p)}"${p === curP ? " selected" : ""}>${escapeHtml(p)}</option>`).join("");
  }

  const selAkun = document.getElementById("selectTargetMoveDeptAkun");
  if(selAkun){
    const configuredTargetAkun = Array.isArray(deptAkunMap[targetDept]) && deptAkunMap[targetDept].length > 0
      ? deptAkunMap[targetDept] : akunData.map(a => a.nama);
    const activeSet = new Set(configuredTargetAkun);
    const ordered = [];
    akunData.forEach(a => { if(activeSet.has(a.nama)) ordered.push(a); });
    akunData.forEach(a => { if(!activeSet.has(a.nama)) ordered.push(a); });
    const srcAk = pendingMoveDeptContext.sourceAkun;
    selAkun.innerHTML = ordered.map(a => {
      const g = getGlForAccount(a.nama, targetDept);
      const tagNotActive = activeSet.has(a.nama) ? "" : " (Otomatis aktifkan ke dept)";
      return `<option value="${escapeHtml(a.nama)}"${a.nama === srcAk ? " selected" : ""}>${escapeHtml(a.nama)}${g.no_akun ? ` [${escapeHtml(g.no_akun)}]` : ""}${tagNotActive}</option>`;
    }).join("");
  }
  updateMoveDeptPreview();
}

function updateMoveDeptPreview(){
  const box = document.getElementById("previewMoveDept");
  if(!box || !pendingMoveDeptContext) return;
  const targetDept = (document.getElementById("selectTargetMoveDept") || {}).value || "-";
  const targetProy = (document.getElementById("selectTargetMoveProyek") || {}).value || "-";
  const targetAkun = (document.getElementById("selectTargetMoveDeptAkun") || {}).value || pendingMoveDeptContext.sourceAkun;
  const targetGl = getGlForAccount(targetAkun, targetDept);
  const tipeLabel = targetGl.tipe_akun || "Beban";
  const list = detailItemsMap[pendingMoveDeptContext.sourceAkun] || [];
  const selectedRows = pendingMoveDeptContext.indices.map(i => list[i]).filter(Boolean);
  const totalMove = getMoveDeptSelectedAnnual(selectedRows);

  box.innerHTML =
    `<strong>Ringkasan Pemindahan Antar Departemen:</strong><br>` +
    `&bull; <b>${selectedRows.length} item</b> (Total <b>Rp ${fmtRp(totalMove)}/thn</b>) dipindah dari <b>${escapeHtml(pendingMoveDeptContext.sourceDept)}</b> → <b>${escapeHtml(targetDept)}</b> (Proyek: <b>${escapeHtml(targetProy)}</b>)<br>` +
    `&bull; Akun Tujuan: <b>${escapeHtml(targetAkun)}</b> &bull; Aturan GL Dept Tujuan: <b>${escapeHtml(targetGl.no_akun || "Auto")} (${escapeHtml(tipeLabel)})</b><br>` +
    `&bull; Data departemen tujuan langsung tersimpan otomatis ke database (dengan riwayat Undo di Admin).`;
}

function tutupModalMoveDept(){
  const modal = document.getElementById("modalMoveDept");
  if(modal){
    modal.style.display = "none";
    modal.setAttribute("aria-hidden", "true");
  }
  pendingMoveDeptContext = null;
}

function toggleMoveDeptPasswordVisibility(){
  const inp = document.getElementById("inputMoveDeptPassword");
  if(inp) inp.type = inp.type === "password" ? "text" : "password";
}

async function eksekusiMoveDept(){
  if(!pendingMoveDeptContext) return;
  const { sourceDept, sourceProyek, sourceAkun, indices } = pendingMoveDeptContext;
  const targetDept = String((document.getElementById("selectTargetMoveDept") || {}).value || "").trim();
  const targetProyek = String((document.getElementById("selectTargetMoveProyek") || {}).value || sourceProyek).trim();
  const targetAkun = String((document.getElementById("selectTargetMoveDeptAkun") || {}).value || sourceAkun).trim();
  const moveNote = String((document.getElementById("inputMoveDeptNote") || {}).value || "").trim();
  const pwEl = document.getElementById("inputMoveDeptPassword");
  const pwVal = pwEl ? String(pwEl.value || "") : "";
  const errEl = document.getElementById("errMoveDept");
  const btn = document.getElementById("btnConfirmMoveDept");

  if(!targetDept || targetDept === sourceDept){
    if(errEl) errEl.textContent = "❌ Pilih Departemen tujuan yang berbeda dari departemen asal.";
    return;
  }
  if(!targetProyek){
    if(errEl) errEl.textContent = "❌ Pilih Proyek tujuan terlebih dahulu.";
    return;
  }
  if(errEl) errEl.textContent = "";

  const currentList = detailItemsMap[sourceAkun] || [];
  const moveSet = new Set(indices);
  const itemsToMove = [];
  const remainingItems = [];
  currentList.forEach((it, idx) => {
    if(moveSet.has(idx)) itemsToMove.push(Object.assign({}, it));
    else remainingItems.push(Object.assign({}, it));
  });
  if(itemsToMove.length === 0){
    if(errEl) errEl.textContent = "❌ Tidak ada item valid untuk dipindahkan.";
    return;
  }

  const headers = { "Content-Type": "application/json" };
  if(adminAuthorization) headers.Authorization = adminAuthorization;

  if(btn) btn.disabled = true;
  try{
    const response = await fetch("api/kuesioner/move-department", {
      method: "POST",
      headers,
      body: JSON.stringify({
        source_departemen: sourceDept,
        proyek: sourceProyek || targetProyek,
        source_akun: sourceAkun,
        target_departemen: targetDept,
        target_proyek: targetProyek,
        target_akun: targetAkun,
        items_payload: itemsToMove,
        remaining_items_payload: remainingItems,
        nama_pengisi: (document.getElementById("nama_pengisi") || {}).value || "",
        email: (document.getElementById("email") || {}).value || "",
        catatan: moveNote
      })
    });
    const res = await response.json();
    if(response.status === 401){
      const pwWrap = document.getElementById("wrapMoveDeptPassword");
      if(pwWrap) pwWrap.hidden = false;
      throw new Error(res.error || "Masukkan password otorisasi terlebih dahulu.");
    }
    if(!response.ok || !res.ok){
      throw new Error(res.error || "Gagal memindahkan item ke departemen tujuan.");
    }

    detailItemsMap[sourceAkun] = remainingItems;
    detailEditItemIndex = null;
    if(!deptProyekMap[targetDept]) deptProyekMap[targetDept] = [];
    if(!deptProyekMap[targetDept].includes(targetProyek)) deptProyekMap[targetDept].push(targetProyek);
    if(!deptAkunMap[targetDept]) deptAkunMap[targetDept] = [];
    if(!deptAkunMap[targetDept].includes(targetAkun)) deptAkunMap[targetDept].push(targetAkun);

    tutupModalMoveDept();
    renderTabelDetailItem(sourceAkun);
    renderTabel();
    if(sourceDept && sourceProyek) saveLocalDraft(hasUnsavedChanges);
    broadcastSyncEvent("move-department", { departemen: targetDept, proyek: targetProyek, source_departemen: sourceDept, source_proyek: sourceProyek });

    const statusEl = document.getElementById("statusDetailMove");
    if(statusEl){
      statusEl.innerHTML = `<span class="ok-msg">✅ <b>${res.moved_count} item</b> (Rp ${fmtRp(res.moved_total)}) dipindahkan ke Departemen <b>${escapeHtml(targetDept)}</b> &bull; Akun <b>${escapeHtml(targetAkun)}</b> &bull; Proyek <b>${escapeHtml(targetProyek)}</b>.</span>`;
    }
    showToast(`🏢 ${res.moved_count} item dipindahkan ke Dept ${targetDept}!`, "success", 4200);
  }catch(err){
    if(errEl) errEl.textContent = "❌ " + err.message;
  }finally{
    if(btn) btn.disabled = false;
  }
}

let pendingMoveAllDeptContext = null;

function collectFilledAccountsForMoveAllDept(){
  const payload = buildSubmissionPayload();
  return (payload.items || []).filter(it => {
    if(!it || it.skipped) return false;
    const hasDetails = Array.isArray(it.detail_items) && it.detail_items.length > 0;
    const mSum = MONTH_KEYS.reduce((s, k) => s + (Number(it[k]) || 0), 0);
    return hasDetails || mSum > 0;
  }).map(it => {
    const dets = Array.isArray(it.detail_items) ? it.detail_items : [];
    const annual = dets.length > 0
      ? dets.reduce((s, d) => s + ((Number(d.qty) || 0) * (Number(d.harga) || 0)) * (d.bulan === "setiap_bulan" ? 12 : 1), 0)
      : MONTH_KEYS.reduce((s, k) => s + (Number(it[k]) || 0), 0);
    const collapsedCount = (detailItemsMap[it.akun] || []).length || dets.length;
    return {
      akun: it.akun,
      kategori: it.kategori || "Lainnya",
      no_akun: it.no_akun || "",
      tipe_akun: it.tipe_akun || "",
      itemCount: collapsedCount,
      annualTotal: annual,
      itemPayload: it
    };
  });
}

function bukaModalMoveAllDept(){
  const curDept = getCurrentDeptName();
  const proyekEl = document.getElementById("proyek");
  const curProyek = proyekEl ? String(proyekEl.value || "").trim() : "";
  if(!curDept){
    alert("Pilih Departemen asal terlebih dahulu.");
    return;
  }
  if(!curProyek){
    alert("Pilih Proyek asal terlebih dahulu.");
    return;
  }
  const filledAccounts = collectFilledAccountsForMoveAllDept();
  if(filledAccounts.length === 0){
    alert("Belum ada akun atau daftar item yang terisi di kuesioner ini untuk dipindahkan.");
    return;
  }
  const otherDepts = (deptList || []).filter(d => d && d !== curDept);
  if(otherDepts.length === 0){
    alert("Belum ada Departemen lain yang terdaftar pada master pengaturan.");
    return;
  }

  pendingMoveAllDeptContext = {
    sourceDept: curDept,
    sourceProyek: curProyek,
    filledAccounts,
    selectedAkuns: new Set(filledAccounts.map(x => x.akun))
  };

  const totalAnnual = filledAccounts.reduce((s, x) => s + x.annualTotal, 0);
  const totalItems = filledAccounts.reduce((s, x) => s + x.itemCount, 0);
  const infoEl = document.getElementById("infoMoveAllDept");
  if(infoEl){
    infoEl.innerHTML =
      `<div><b>Asal Kuesioner:</b> Dept <b>${escapeHtml(curDept)}</b> &bull; Proyek <b>${escapeHtml(curProyek)}</b></div>` +
      `<div style="margin-top:4px;"><b>Isian Siap Dipindah:</b> <b>${filledAccounts.length} akun</b> (${totalItems} baris item) &bull; Total Nilai: <b>Rp ${fmtRp(totalAnnual)}/thn</b></div>`;
  }

  const selDept = document.getElementById("selectTargetMoveAllDeptAll");
  if(selDept){
    selDept.innerHTML = otherDepts.map(d => `<option value="${escapeHtml(d)}">${escapeHtml(d)}</option>`).join("");
  }
  const noteEl = document.getElementById("inputMoveAllDeptNote");
  if(noteEl) noteEl.value = "";
  const errEl = document.getElementById("errMoveAllDept");
  if(errEl) errEl.textContent = "";

  onTargetMoveAllDeptChange();

  const modal = document.getElementById("modalMoveAllDeptKuesioner");
  if(modal){
    modal.style.display = "block";
    modal.setAttribute("aria-hidden", "false");
  }
}

function onTargetMoveAllDeptChange(){
  if(!pendingMoveAllDeptContext) return;
  const selDept = document.getElementById("selectTargetMoveAllDeptAll");
  const targetDept = selDept ? selDept.value : "";
  const selProy = document.getElementById("selectTargetMoveAllProyekAll");
  if(selProy){
    const allowedProy = Array.isArray(deptProyekMap[targetDept]) && deptProyekMap[targetDept].length > 0
      ? deptProyekMap[targetDept] : (proyekList || []);
    const curP = pendingMoveAllDeptContext.sourceProyek;
    const listToShow = curP && !allowedProy.includes(curP) ? [curP].concat(allowedProy) : allowedProy;
    selProy.innerHTML = listToShow.map(p => `<option value="${escapeHtml(p)}"${p === curP ? " selected" : ""}>${escapeHtml(p)}</option>`).join("");
  }
  renderMoveAllDeptAccountsPreview();
}

function renderMoveAllDeptAccountsPreview(){
  if(!pendingMoveAllDeptContext) return;
  const targetDept = (document.getElementById("selectTargetMoveAllDeptAll") || {}).value || "";
  const configuredTargetSet = new Set(
    Array.isArray(deptAkunMap[targetDept]) && deptAkunMap[targetDept].length > 0
      ? deptAkunMap[targetDept]
      : akunData.map(a => a.nama)
  );
  const container = document.getElementById("listMoveAllDeptAccounts");
  if(container){
    container.innerHTML = pendingMoveAllDeptContext.filledAccounts.map(acc => {
      const checked = pendingMoveAllDeptContext.selectedAkuns.has(acc.akun);
      const existsInTarget = configuredTargetSet.has(acc.akun);
      const badge = existsInTarget
        ? '<span class="badge badge-akun" style="font-size:.72rem;">+ Tambah Item ke Akun</span>'
        : '<span class="badge" style="background:#fef3c7; color:#92400e; font-size:.72rem;">🆕 Pindah Akun + Isi</span>';
      return `<label style="display:flex; align-items:center; justify-content:space-between; gap:10px; padding:8px 12px; border-bottom:1px solid #f1f5f9; cursor:pointer; font-size:.82rem;">
        <span style="display:flex; align-items:center; gap:8px; min-width:0;">
          <input type="checkbox" class="move-all-acc-chk" data-akun="${escapeHtml(acc.akun)}" ${checked ? "checked" : ""} style="width:auto; margin:0;">
          <span style="font-weight:700; color:var(--primary-dark);">${escapeHtml(acc.akun)}</span>
          <span class="muted">(${acc.itemCount} item)</span>
        </span>
        <span style="display:flex; align-items:center; gap:8px; flex-shrink:0;">
          ${badge}
          <span class="mon" style="font-weight:700;">Rp ${fmtRp(acc.annualTotal)}</span>
        </span>
      </label>`;
    }).join("");
    container.querySelectorAll(".move-all-acc-chk").forEach(chk => {
      chk.addEventListener("change", e => {
        const ak = e.target.getAttribute("data-akun");
        if(!ak || !pendingMoveAllDeptContext) return;
        if(e.target.checked) pendingMoveAllDeptContext.selectedAkuns.add(ak);
        else pendingMoveAllDeptContext.selectedAkuns.delete(ak);
        updateMoveAllDeptPreview();
      });
    });
  }
  updateMoveAllDeptPreview();
}

function toggleAllMoveAllDeptAccounts(selectAll){
  if(!pendingMoveAllDeptContext) return;
  if(selectAll) pendingMoveAllDeptContext.selectedAkuns = new Set(pendingMoveAllDeptContext.filledAccounts.map(x => x.akun));
  else pendingMoveAllDeptContext.selectedAkuns.clear();
  renderMoveAllDeptAccountsPreview();
}

function updateMoveAllDeptPreview(){
  const box = document.getElementById("previewMoveAllDept");
  if(!box || !pendingMoveAllDeptContext) return;
  const targetDept = (document.getElementById("selectTargetMoveAllDeptAll") || {}).value || "-";
  const targetProy = (document.getElementById("selectTargetMoveAllProyekAll") || {}).value || "-";
  const configuredTargetSet = new Set(
    Array.isArray(deptAkunMap[targetDept]) && deptAkunMap[targetDept].length > 0
      ? deptAkunMap[targetDept]
      : akunData.map(a => a.nama)
  );
  const selectedList = pendingMoveAllDeptContext.filledAccounts.filter(a => pendingMoveAllDeptContext.selectedAkuns.has(a.akun));
  const mergeCnt = selectedList.filter(a => configuredTargetSet.has(a.akun)).length;
  const addCnt = selectedList.length - mergeCnt;
  const sumRp = selectedList.reduce((s, a) => s + a.annualTotal, 0);
  const sumItems = selectedList.reduce((s, a) => s + a.itemCount, 0);

  box.innerHTML =
    `<strong>Ringkasan Pemindahan Massal Kuesioner:</strong><br>` +
    `&bull; <b>${selectedList.length} akun terpilih</b> (${sumItems} item, Total <b>Rp ${fmtRp(sumRp)}/thn</b>) dipindah dari <b>${escapeHtml(pendingMoveAllDeptContext.sourceDept)}</b> → <b>${escapeHtml(targetDept)}</b> (${escapeHtml(targetProy)})<br>` +
    `&bull; <b>${mergeCnt} akun</b> sudah ada di tujuan (daftar item akan <b>ditambahkan</b> ke akun tersebut) &bull; <b>${addCnt} akun</b> belum ada di tujuan (nama akun + isinya akan <b>dipindahkan &amp; diaktifkan</b> di Dept ${escapeHtml(targetDept)})<br>` +
    `&bull; Setelah berhasil, pengisian pada akun terpilih di Dept asal otomatis dikosongkan dan seluruh riwayat tersimpan (bisa di-Undo di Admin).`;
}

function tutupModalMoveAllDept(){
  const modal = document.getElementById("modalMoveAllDeptKuesioner");
  if(modal){
    modal.style.display = "none";
    modal.setAttribute("aria-hidden", "true");
  }
  pendingMoveAllDeptContext = null;
}


async function eksekusiMoveAllDept(){
  if(!pendingMoveAllDeptContext) return;
  const { sourceDept, sourceProyek, filledAccounts, selectedAkuns } = pendingMoveAllDeptContext;
  const targetDept = String((document.getElementById("selectTargetMoveAllDeptAll") || {}).value || "").trim();
  const targetProyek = String((document.getElementById("selectTargetMoveAllProyekAll") || {}).value || sourceProyek).trim();
  const moveNote = String((document.getElementById("inputMoveAllDeptNote") || {}).value || "").trim();
  const switchAfter = !!(document.getElementById("chkSwitchToTargetDeptAfterMove") || {}).checked;
  const errEl = document.getElementById("errMoveAllDept");
  const btn = document.getElementById("btnConfirmMoveAllDept");

  if(!targetDept || (targetDept === sourceDept && targetProyek === sourceProyek)){
    if(errEl) errEl.textContent = "❌ Pilih Departemen & Proyek tujuan yang berbeda dari asal.";
    return;
  }
  const selectedRows = filledAccounts.filter(a => selectedAkuns.has(a.akun));
  if(selectedRows.length === 0){
    if(errEl) errEl.textContent = "❌ Centang minimal 1 akun untuk dipindahkan.";
    return;
  }
  if(errEl) errEl.textContent = "";

  const headers = { "Content-Type": "application/json" };
  if(adminAuthorization) headers.Authorization = adminAuthorization;

  if(btn) btn.disabled = true;
  try{
    const response = await fetch("api/kuesioner/move-all-department", {
      method: "POST",
      headers,
      body: JSON.stringify({
        source_departemen: sourceDept,
        source_proyek: sourceProyek,
        target_departemen: targetDept,
        target_proyek: targetProyek,
        selected_akuns: selectedRows.map(r => r.akun),
        accounts_payload: selectedRows.map(r => r.itemPayload),
        nama_pengisi: (document.getElementById("nama_pengisi") || {}).value || "",
        email: (document.getElementById("email") || {}).value || "",
        catatan: moveNote,
        password: pwVal
      })
    });
    const res = await response.json();
    if(response.status === 401){
      window.location.href = "/budget-gate.html?next=" + encodeURIComponent(window.location.pathname + window.location.search);
      throw new Error("Sesi login berakhir. Mengalihkan ke login...");
    }
    if(!response.ok || !res.ok){
      throw new Error(res.error || "Gagal memindahkan seluruh isian kuesioner.");
    }

    if(res.dept_akun_map && typeof res.dept_akun_map === "object"){
      deptAkunMap = res.dept_akun_map;
    } else {
      if(!deptAkunMap[targetDept]) deptAkunMap[targetDept] = [];
      selectedRows.forEach(r => { if(!deptAkunMap[targetDept].includes(r.akun)) deptAkunMap[targetDept].push(r.akun); });
    }
    if(res.dept_proyek_map && typeof res.dept_proyek_map === "object"){
      deptProyekMap = res.dept_proyek_map;
    } else {
      if(!deptProyekMap[targetDept]) deptProyekMap[targetDept] = [];
      if(!deptProyekMap[targetDept].includes(targetProyek)) deptProyekMap[targetDept].push(targetProyek);
    }

    selectedRows.forEach(r => { delete detailItemsMap[r.akun]; });
    hasUnsavedChanges = false;
    if(res.source_submission){
      lastLoadedServerUpdatedAt = String(res.source_submission.updated_at || "");
    }
    saveLocalDraft(false);
    tutupModalMoveAllDept();
    renderTabel();
    broadcastSyncEvent("move-department", { departemen: targetDept, proyek: targetProyek, source_departemen: sourceDept, source_proyek: sourceProyek });

    const infoSummary = `${res.moved_accounts_count} akun (${res.moved_count} item, Rp ${fmtRp(res.moved_total)}) dipindahkan ke ${targetDept} (${targetProyek}) — Merge: ${res.merged_accounts_count}, Akun Baru: ${res.added_accounts_count}`;
    if(pesan){
      pesan.innerHTML = `<span class="ok-msg">✅ ${escapeHtml(infoSummary)}</span>`;
    }
    showToast(`🏢 ${infoSummary}`, "success", 5000);

    if(switchAfter){
      const deptSel = document.getElementById("departemen");
      const proySel = document.getElementById("proyek");
      if(deptSel && deptList.includes(targetDept)){
        deptSel.value = targetDept;
        deptSel.dispatchEvent(new Event("change"));
        if(proySel){
          proySel.value = targetProyek;
          loadSelectedSubmission();
        }
      }
    }
  }catch(err){
    if(errEl) errEl.textContent = "❌ " + err.message;
  }finally{
    if(btn) btn.disabled = false;
  }
}

function tambahBarisDetail(){
  resetDetailForm(true);
  const el = document.getElementById("newDetailNama");
  if(el) el.focus();
}

function duplikatBarisDetail(i){
  const namaAkun = akunData[akunIndexEditing].nama;
  const items = detailItemsMap[namaAkun] || [];
  if(!items[i]) return;
  const clone = Object.assign({}, items[i]);
  delete clone.budget_id;
  delete clone._monthly_ids;
  clone.no_sumber = "";
  items.splice(i + 1, 0, clone);
  if(detailEditItemIndex !== null && detailEditItemIndex > i){
    detailEditItemIndex++;
  }
  renderTabelDetailItem(namaAkun);
  markFormChanged();
  setTimeout(()=>renderTabel(), 100);
  showToast("Baris item berhasil diduplikat", "success");
}

function updateDetailItem(i, field, val){
  const namaAkun = akunData[akunIndexEditing].nama;
  const items = detailItemsMap[namaAkun] || [];
  if(items[i]){
    if(field==="qty"||field==="harga"){
      items[i][field] = parseFloat(val)||0;
    } else if(field==="compare_lini"){
      const norm = normalizeCompareLiniTag(val);
      if(norm) items[i].compare_lini = norm;
      else delete items[i].compare_lini;
    } else {
      items[i][field] = val;
    }
    if(field==="qty"||field==="harga"){
      items[i].total = (items[i].qty||0)*(items[i].harga||0);
    }
    if(field === "harga"){
      const tag = getKuesionerAssetIdentity(namaAkun, items[i].harga);
      if(tag) items[i].asset_type = tag;
      const assetCell = document.getElementById("dasset-" + i);
      if(assetCell) assetCell.innerHTML = renderKuesionerAssetBadgeHtml(namaAkun, items[i].harga);
      const cardEl = document.getElementById("detail-card-" + i);
      if(cardEl) cardEl.classList.toggle("is-asset", tag === "Asset");
    }
    if(field === "nama_pihak"){
      const suggestedTipe = pihakTipeMap[String(val || "").trim().toLowerCase()];
      if(suggestedTipe && !items[i].tipe_pihak){
        items[i].tipe_pihak = suggestedTipe;
      }
    }
    if(field === "no_akun"){
      const glMatch = glByNoAkun[String(val || "").trim()];
      if(glMatch && glMatch.tipe_akun){
        items[i].tipe_akun = glMatch.tipe_akun;
        const selTipe = document.getElementById("dtipeakun-" + i);
        if(selTipe){
          if(![...selTipe.options].some(o => o.value === glMatch.tipe_akun)){
            const opt = document.createElement("option");
            opt.value = glMatch.tipe_akun;
            opt.textContent = glMatch.tipe_akun;
            selTipe.appendChild(opt);
          }
          selTipe.value = glMatch.tipe_akun;
        }
      }
    }
  }
  hitungTotalDetail(i);
  markFormChanged();
  // Update main table after a short delay to reflect changes
  setTimeout(()=>renderTabel(), 100);
}

function hitungTotalDetail(i){
  const namaAkun = akunData[akunIndexEditing].nama;
  const items = detailItemsMap[namaAkun] || [];
  if(items[i]){
    const qty = Number(items[i].qty) || 0;
    const harga = Number(items[i].harga) || 0;
    const total = qty * harga;
    const isRecurring = items[i].bulan === "setiap_bulan";
    const annual = total * (isRecurring ? 12 : 1);
    const totalEl = document.getElementById("dtotal-" + i);
    if(totalEl) totalEl.textContent = "Rp " + fmtRp(total);
    const annualEl = document.getElementById("dannual-" + i);
    if(annualEl) annualEl.textContent = "Rp " + fmtRp(annual);
    const hintEl = document.getElementById("dharga-hint-" + i);
    if(hintEl) hintEl.textContent = "= Rp " + fmtRp(harga);
    const monthPillEl = document.getElementById("dmonth-pill-" + i);
    if(monthPillEl){
      monthPillEl.textContent = getDetailMonthLabel(items[i].bulan);
      monthPillEl.classList.toggle("is-single", !isRecurring);
    }
    items[i].total = total;
  }
  hitungGrandTotalDetail();
}

function executeDeleteDetailItem(i){
  const namaAkun = akunData[akunIndexEditing].nama;
  const items = detailItemsMap[namaAkun] || [];
  if(!items[i]) return;
  items.splice(i,1);
  if(detailEditItemIndex === i){
    resetDetailForm(true);
  } else if(detailEditItemIndex !== null && detailEditItemIndex > i){
    detailEditItemIndex--;
  }
  renderTabelDetailItem(namaAkun);
  markFormChanged();
  setTimeout(()=>renderTabel(), 100);
  showToast("Item berhasil dihapus dari daftar", "info");
}

function hapusDetailItem(i){
  const namaAkun = akunData[akunIndexEditing].nama;
  const items = detailItemsMap[namaAkun] || [];
  const item = items[i];
  if(!item) return;
  const annual = (Number(item.qty) || 0) * (Number(item.harga) || 0) * (item.bulan === "setiap_bulan" ? 12 : 1);
  bukaConfirmYesNoModal(
    "⚠️ Konfirmasi Hapus Item",
    `Apakah Anda yakin ingin menghapus <b>Item #${i + 1}: "${escapeHtml(item.nama || "Tanpa Nama")}"</b> (Total Tahun: <b>Rp ${fmtRp(annual)}</b>)?`,
    "Ya (Yes), Hapus",
    () => executeDeleteDetailItem(i)
  );
}

function hitungGrandTotalDetail(){
  const namaAkun = akunData[akunIndexEditing].nama;
  const items = detailItemsMap[namaAkun] || [];
  let gt = 0;
  items.forEach(di=>{ gt += (di.qty||0)*(di.harga||0)*(di.bulan==="setiap_bulan"?12:1); });
  document.getElementById("totalDetail").textContent = "Total Tahunan Akun: Rp "+fmtRp(gt);
}

async function simpanDetailItem(){
  const newNamaEl = document.getElementById("newDetailNama");
  if(newNamaEl && String(newNamaEl.value || "").trim() !== ""){
    submitDetailForm();
  }
  tutupModalDetail({ skipSave: true });
  renderTabel();
  saveLocalDraft(true);
  clearTimeout(autoSaveDebounceTimer);
  const synced = await runAutoSaveServer(false, false);
  if(synced){
    pesan.innerHTML = '<span class="ok-msg">✅ Detail item disimpan &amp; langsung tersinkron ke server / Admin!</span>';
    showToast("✅ Detail item tersimpan & tersinkron ke Admin (" + fmtTimeClock() + ")", "success", 3200);
    return;
  }
  const nama = (document.getElementById("nama_pengisi") || {}).value ? String(document.getElementById("nama_pengisi").value).trim() : "";
  const dept = (document.getElementById("departemen") || {}).value ? String(document.getElementById("departemen").value).trim() : "";
  const proyek = (document.getElementById("proyek") || {}).value ? String(document.getElementById("proyek").value).trim() : "";
  if(!dept || !proyek || !nama){
    pesan.innerHTML = '<span class="muted">📝 Detail item tersimpan di form. Isi <b>Nama Pengisi</b> lalu klik <b>Simpan Kuesioner</b> agar sinkron ke Admin.</span>';
    showToast("Isi Nama Pengisi lalu klik Simpan agar sinkron ke Admin", "warn", 3800);
  } else if(editingExisting && securityEnabled && !adminAuthorization && !currentDraftToken){
    pesan.innerHTML = '<span class="muted">🔒 Detail item tersimpan sementara di form. Klik <b>Perbarui Kuesioner</b> untuk memasukkan password agar sinkron ke Admin.</span>';
    showToast("Klik Perbarui Kuesioner untuk menyimpan perubahan ke server", "warn", 3800);
  } else {
    pesan.innerHTML = '<span class="err-msg">⚠️ Perubahan detail baru tersimpan lokal. Klik <b>Simpan / Perbarui Kuesioner</b> untuk menyinkronkan ke Admin.</span>';
  }
}

function closeHargaGlobal(){
  document.getElementById("modalHargaGlobal").style.display = "none";
  document.getElementById("modalHargaGlobal").setAttribute("aria-hidden", "true");
  globalPriceItemIndex = null;
}

function bukaHargaGlobal(index){
  const namaAkun = akunData[akunIndexEditing].nama;
  const detail = (detailItemsMap[namaAkun] || [])[index];
  if(!detail) return;
  globalPriceItemIndex = index;
  globalPriceAuditId = "";
  document.getElementById("identitasHargaGlobal").textContent = [namaAkun, detail.nama, detail.keterangan, detail.satuan].filter(Boolean).join(" | ");
  document.getElementById("inputHargaGlobal").value = detail.harga || 0;
  document.getElementById("statusHargaGlobal").textContent = "Harga akan dicari berdasarkan akun, nama, keterangan, dan satuan.";
  document.getElementById("ringkasanHargaGlobal").hidden = true;
  document.getElementById("btnApplyHargaGlobal").disabled = true;
  document.getElementById("btnUndoHargaGlobal").hidden = true;
  document.getElementById("modalHargaGlobal").style.display = "block";
  document.getElementById("modalHargaGlobal").setAttribute("aria-hidden", "false");
}

function getGlobalPriceCriteria(){
  const namaAkun = akunData[akunIndexEditing].nama;
  const detail = (detailItemsMap[namaAkun] || [])[globalPriceItemIndex];
  return {
    akun: namaAkun,
    nama: detail.nama,
    keterangan: detail.keterangan,
    satuan: detail.satuan,
    harga: Number(document.getElementById("inputHargaGlobal").value)
  };
}

async function requestGlobalPrice(body){
  let response = await fetch("api/detail-items/global-price", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body)
  });
  if(response.status === 401){
    window.location.href = "/budget-gate.html?next=" + encodeURIComponent(window.location.pathname + window.location.search);
    throw new Error("Sesi login berakhir. Mengalihkan ke login...");
  }
  const result = await response.json();
  if(!response.ok) throw new Error(result.error || "Gagal memproses harga global.");
  return result;
}

function renderGlobalPricePreview(result){
  const summary = document.getElementById("ringkasanHargaGlobal");
  summary.innerHTML = `
    <div>Item cocok<strong>${result.matched_items.toLocaleString("id-ID")}</strong></div>
    <div>Submission terdampak<strong>${result.affected_submissions.toLocaleString("id-ID")}</strong></div>
    <div>Total sebelum<strong>Rp ${fmtRp(result.before_total)}</strong></div>
    <div>Total sesudah<strong>Rp ${fmtRp(result.after_total)}</strong></div>
    <div>Perubahan<strong>Rp ${fmtRp(result.difference)}</strong></div>`;
  summary.hidden = false;
  document.getElementById("btnApplyHargaGlobal").disabled = result.affected_submissions === 0;
}

async function previewHargaGlobal(){
  const status = document.getElementById("statusHargaGlobal");
  const button = document.getElementById("btnPreviewHargaGlobal");
  const harga = document.getElementById("inputHargaGlobal").value;
  if(harga === "" || !Number.isFinite(Number(harga)) || Number(harga) < 0){
    status.textContent = "Masukkan harga baru yang valid.";
    return;
  }
  button.disabled = true;
  document.getElementById("btnApplyHargaGlobal").disabled = true;
  status.textContent = "Menghitung dampak perubahan...";
  try{
    const result = await requestGlobalPrice(Object.assign(getGlobalPriceCriteria(), {mode:"preview"}));
    renderGlobalPricePreview(result);
    status.textContent = result.affected_submissions > 0 ? "Periksa dampak di atas sebelum menerapkan." : "Tidak ada harga berbeda yang perlu diperbarui.";
  }catch(error){
    status.textContent = error.message;
  }finally{
    button.disabled = false;
  }
}

async function applyHargaGlobal(){
  const button = document.getElementById("btnApplyHargaGlobal");
  if(button.disabled || !confirm("Terapkan harga baru ke semua item cocok pada seluruh kuesioner tersimpan?")) return;
  button.disabled = true;
  const status = document.getElementById("statusHargaGlobal");
  status.textContent = "Menerapkan harga ke semua submission...";
  try{
    const result = await requestGlobalPrice(Object.assign(getGlobalPriceCriteria(), {mode:"apply"}));
    globalPriceAuditId = result.audit_id || "";
    status.textContent = result.unchanged ? "Tidak ada perubahan harga." : "Harga global berhasil diterapkan.";
    document.getElementById("btnUndoHargaGlobal").hidden = !globalPriceAuditId;
    renderGlobalPricePreview(result);
    document.getElementById("btnApplyHargaGlobal").disabled = true;
    const namaAkun = akunData[akunIndexEditing].nama;
    detailItemsMap[namaAkun][globalPriceItemIndex].harga = Number(result.new_price);
    hitungTotalDetail(globalPriceItemIndex);
    renderTabelDetailItem(namaAkun);
    renderTabel();
  }catch(error){
    status.textContent = error.message;
    button.disabled = false;
  }
}

async function undoHargaGlobal(){
  if(!globalPriceAuditId) return;
  const status = document.getElementById("statusHargaGlobal");
  status.textContent = "Memulihkan harga sebelumnya...";
  try{
    const result = await requestGlobalPrice({mode:"undo", audit_id:globalPriceAuditId});
    globalPriceAuditId = "";
    document.getElementById("btnUndoHargaGlobal").hidden = true;
    status.textContent = `Harga sebelumnya dipulihkan pada ${result.restored_submissions} submission.`;
  }catch(error){
    status.textContent = error.message;
  }
}

// ---------- Simpan & Auto-Save kuesioner ----------
function buildSubmissionPayload(){
  const departemen = document.getElementById("departemen").value.trim();
  const proyek = document.getElementById("proyek").value.trim();
  const nama = document.getElementById("nama_pengisi").value.trim();
  const email = document.getElementById("email").value.trim();
  const catatan = document.getElementById("catatan").value.trim();
  syncPeralatanKerjaDeptRuleForCurrentForm(departemen);
  const allowedNames = new Set(getAllowedAccounts().map(a=>a.nama));

  const seenAccountNames = new Set();
  const items = [];
  const pushAccountItem = (a) => {
    seenAccountNames.add(a.nama);
    const monthly = hitungMonthlyDariDetail(a.nama);
    const rowTotal = monthly.reduce((s,v)=>s+v,0);
    const detail_items = (detailItemsMap && detailItemsMap[a.nama]) || [];
    const hasValue = rowTotal > 0 || detail_items.length > 0;

    const gl = getGlForAccount(a.nama);
    const accLini = getAccountExplicitCompareLini(a.nama);
    items.push({
      akun: a.nama,
      no_akun: gl.no_akun || "",
      tipe_akun: gl.tipe_akun || "",
      kategori: a.kategori || "Lainnya",
      compare_lini: accLini || undefined,
      skipped: !hasValue,
      jan: hasValue ? monthly[0] : 0, feb: hasValue ? monthly[1] : 0, mar: hasValue ? monthly[2] : 0,
      apr: hasValue ? monthly[3] : 0, mei: hasValue ? monthly[4] : 0, jun: hasValue ? monthly[5] : 0,
      jul: hasValue ? monthly[6] : 0, ags: hasValue ? monthly[7] : 0, sep: hasValue ? monthly[8] : 0,
      okt: hasValue ? monthly[9] : 0, nov: hasValue ? monthly[10] : 0, des: hasValue ? monthly[11] : 0,
      detail_items: hasValue ? expandDetailItems(detail_items, a.nama) : []
    });
  };
  akunData.forEach(a=>{
    if(!allowedNames.has(a.nama)) return;
    pushAccountItem(a);
  });
  Object.keys(detailItemsMap || {}).forEach(akunName => {
    if(seenAccountNames.has(akunName)) return;
    const list = detailItemsMap[akunName];
    if(Array.isArray(list) && list.length > 0){
      pushAccountItem({ nama: akunName, kategori: "Lainnya" });
    }
  });

  return {
    departemen,
    proyek,
    nama_pengisi: nama,
    email,
    catatan,
    items,
    edit_existing: editingExisting,
    draft_token: currentDraftToken || undefined
  };
}

function applyServerSubmissionSnapshotToClient(serverSub){
  if(!serverSub || typeof serverSub !== "object") return;
  lastLoadedServerUpdatedAt = String(serverSub.updated_at || serverSub.timestamp || lastLoadedServerUpdatedAt || "");
  if(akunIndexEditing !== null) return;
  const nextMap = {};
  const nextLiniMap = {};
  (serverSub.items || []).forEach(item => {
    const itemLini = normalizeCompareLiniTag(item.compare_lini);
    if(itemLini) nextLiniMap[item.akun] = itemLini;
    if(!item.skipped || (Array.isArray(item.detail_items) && item.detail_items.length > 0)){
      const collapsed = collapseRecurringDetailItems(item.detail_items || []);
      nextMap[item.akun] = collapsed;
      if(!nextLiniMap[item.akun] && collapsed.length > 0){
        const tags = collapsed.map(d => normalizeCompareLiniTag(d && d.compare_lini)).filter(Boolean);
        if(tags.length === collapsed.length && tags.every(t => t === tags[0])){
          nextLiniMap[item.akun] = tags[0];
        }
      }
    }
  });
  detailItemsMap = nextMap;
  accountCompareLiniMap = nextLiniMap;
  syncPeralatanKerjaDeptRuleForCurrentForm(serverSub.departemen || getCurrentDeptName());
  renderTabel();
}

async function runAutoSaveServer(silent, notifyOnSync){
  if(autoSaveInProgress && activeAutoSavePromise){
    try{ await activeAutoSavePromise; }catch(_e){}
  }
  if(autoSaveInProgress || !hasUnsavedChanges || btnSimpan.disabled) return false;
  const departemen = document.getElementById("departemen").value.trim();
  const proyek = document.getElementById("proyek").value.trim();
  const nama = document.getElementById("nama_pengisi").value.trim();
  if(!departemen || !proyek || !nama){
    if(!silent) saveLocalDraft(true);
    return false;
  }
  if(!(deptProyekMap[departemen] || []).includes(proyek)) return false;
  const allowedNames = new Set(getAllowedAccounts().map(a=>a.nama));
  if(allowedNames.size === 0) return false;

  if(editingExisting && securityEnabled && !adminAuthorization && !currentDraftToken){
    try{
      const cachedAuth = typeof sessionStorage !== "undefined" && sessionStorage.getItem("budget2027_admin_auth");
      if(cachedAuth) adminAuthorization = cachedAuth;
    }catch(_e){}
    if(!adminAuthorization) return false;
  }

  clearTimeout(autoSaveDebounceTimer);
  autoSaveInProgress = true;
  const submitRevision = formChangeRevision;
  const execPromise = (async () => {
    try{
      const payload = buildSubmissionPayload();
      const headers = {"Content-Type":"application/json"};
      if(adminAuthorization) headers.Authorization = adminAuthorization;

      const response = await fetch("api/submit", {
        method: "POST",
        cache: "no-store",
        headers,
        body: JSON.stringify(payload)
      });
      const res = await response.json();
      if(response.status === 403 && res && res.kuesioner_closed){
        applyKuesionerClosedUiState({ closed: true, admin_unlocked: false, message: res.error, closed_at: res.closed_at });
        return false;
      }
      if(response.ok && res.ok){
        editingExisting = true;
        if(res.draft_token) currentDraftToken = res.draft_token;
        if(formChangeRevision === submitRevision){
          hasUnsavedChanges = false;
          if(res.submission) applyServerSubmissionSnapshotToClient(res.submission);
          saveLocalDraft(false);
          setAutoSaveStatus("🟢 Tersimpan & sinkron ke server pukul " + fmtTimeClock(), true);
        } else {
          if(res.submission && res.submission.updated_at){
            lastLoadedServerUpdatedAt = String(res.submission.updated_at);
          }
          saveLocalDraft(true);
        }
        btnSimpan.textContent = "💾 Perbarui Kuesioner";
        document.getElementById("statusSubmission").textContent = "Pengisian tersimpan otomatis. Perubahan berikutnya akan memperbarui data yang sama.";
        broadcastSyncEvent("auto-save", { departemen, proyek });
        if(notifyOnSync){
          showToast("✅ Data lokal berhasil disinkronkan ke server (" + fmtTimeClock() + ")", "success", 3200);
        }
        if(Array.isArray(res.added_missing_accounts) && res.added_missing_accounts.length > 0){
          refreshSettingsSilently();
        }
        if(formChangeRevision !== submitRevision){
          setTimeout(()=>{ runAutoSaveServer(true, notifyOnSync); }, 150);
        }
        return true;
      } else {
        saveLocalDraft(true);
        setAutoSaveStatus("🟡 Tersimpan lokal pukul " + fmtTimeClock() + " (server: " + (res.error || "menunggu simpan ulang") + ")", false);
        pesan.innerHTML = '<span class="err-msg">⚠ Auto-save ke server belum berhasil: ' + escapeHtml(res.error || "menunggu simpan ulang") + '. Data lokal Anda tetap aman.</span>';
        return false;
      }
    }catch(_err){
      saveLocalDraft(true);
      setAutoSaveStatus("🟡 Koneksi terganggu — draft tersimpan lokal pukul " + fmtTimeClock(), false);
      return false;
    }finally{
      autoSaveInProgress = false;
      activeAutoSavePromise = null;
    }
  })();
  activeAutoSavePromise = execPromise;
  return execPromise;
}

function simpan(){
  const departemen = document.getElementById("departemen").value.trim();
  const proyek = document.getElementById("proyek").value.trim();
  const nama = document.getElementById("nama_pengisi").value.trim();

  if(!departemen || !nama || !proyek){
    saveLocalDraft(true);
    pesan.innerHTML = '<span class="err-msg">Departemen, Proyek, dan Nama Pengisi wajib diisi.</span>';
    return;
  }

  if(!(deptProyekMap[departemen] || []).includes(proyek)){
    pesan.innerHTML = '<span class="err-msg">Proyek tersebut tidak tersedia untuk departemen '+departemen+'.</span>';
    return;
  }

  const allowedNames = new Set(getAllowedAccounts().map(a=>a.nama));
  if(allowedNames.size === 0){
    pesan.innerHTML = '<span class="err-msg">Belum ada nama akun yang ditentukan untuk departemen ini.</span>';
    return;
  }

  clearTimeout(autoSaveDebounceTimer);
  const submitRevision = formChangeRevision;
  saveLocalDraft(true);
  btnSimpan.disabled = true;
  btnSimpan.textContent = "Mengirim...";

  const payload = buildSubmissionPayload();
  const headers = {"Content-Type":"application/json"};
  if(adminAuthorization) headers.Authorization = adminAuthorization;

  fetch("api/submit",{
    method:"POST",
    cache:"no-store",
    headers,
    body: JSON.stringify(payload)
  })
  .then(async response=>{
    if(response.status === 401){
      window.location.href = "/budget-gate.html?next=" + encodeURIComponent(window.location.pathname + window.location.search);
      return {ok:false, error:"Sesi login berakhir. Mengalihkan ke login..."};
    }
    return response.json();
  })
  .then(res=>{
    btnSimpan.disabled = false;
    if(res.ok){
      editingExisting = true;
      if(res.draft_token) currentDraftToken = res.draft_token;
      if(formChangeRevision === submitRevision){
        hasUnsavedChanges = false;
        if(res.submission) applyServerSubmissionSnapshotToClient(res.submission);
        saveLocalDraft(false);
        setAutoSaveStatus("🟢 Tersimpan & sinkron ke server pukul " + fmtTimeClock(), true);
      } else {
        if(res.submission && res.submission.updated_at){
          lastLoadedServerUpdatedAt = String(res.submission.updated_at);
        }
        saveLocalDraft(true);
        setTimeout(()=>{ runAutoSaveServer(true, true); }, 150);
      }
      btnSimpan.textContent = "💾 Perbarui Kuesioner";
      broadcastSyncEvent("submit", { departemen, proyek });
      document.getElementById("statusSubmission").textContent = "Pengisian tersimpan. Perubahan berikutnya akan memperbarui data yang sama.";
      pesan.innerHTML = `<span class="ok-msg">✅ ${res.updated?"Perubahan berhasil diperbarui":"Tersimpan"}! Total kebutuhan tahunan: Rp ${fmtRp(res.total)} (ID: ${res.id})</span>`;
      if(Array.isArray(res.added_missing_accounts) && res.added_missing_accounts.length > 0){
        refreshSettingsSilently();
      }
    }else{
      if(res && res.kuesioner_closed){
        applyKuesionerClosedUiState({ closed: true, admin_unlocked: false, message: res.error, closed_at: res.closed_at });
      }
      btnSimpan.textContent = editingExisting ? "💾 Perbarui Kuesioner" : "💾 Simpan Kuesioner";
      pesan.innerHTML = '<span class="err-msg">Gagal menyimpan ke server: '+escapeHtml(res.error||"")+' (Draft lokal Anda tetap aman tersimpan di browser ini)</span>';
    }
  })
  .catch(err=>{
    btnSimpan.disabled = false;
    btnSimpan.textContent = editingExisting ? "💾 Perbarui Kuesioner" : "💾 Simpan Kuesioner";
    saveLocalDraft(true);
    pesan.innerHTML = '<span class="err-msg">Terjadi kesalahan jaringan. Draft lokal Anda tetap aman tersimpan di browser ini.</span>';
    console.error(err);
  });
}

setInterval(()=>{ runAutoSaveServer(true); }, 25000);
window.addEventListener("beforeunload", ()=>{ saveLocalDraft(hasUnsavedChanges); });

function downloadTemplateExcel(){
  const departemen = document.getElementById("departemen").value.trim();
  const query = departemen ? "?departemen=" + encodeURIComponent(departemen) : "";
  window.location.href = "api/template-excel" + query;
  showToast(departemen ? `Mengunduh template Excel untuk ${departemen}` : "Mengunduh template Excel seluruh akun", "info");
}

function downloadTemplateMultiProyekExcel(){
  const departemen = document.getElementById("departemen").value.trim();
  const params = new URLSearchParams();
  if(departemen) params.set("departemen", departemen);
  params.set("mode", "multi_proyek");
  window.location.href = "api/template-excel?" + params.toString();
  showToast(departemen ? `Mengunduh Template Multi-Proyek Excel untuk ${departemen}` : "Mengunduh Template Multi-Proyek Excel", "info");
}

async function exportKuesionerExcel(){
  const payload = buildSubmissionPayload();
  pesan.innerHTML = '<span class="muted">Menyiapkan file Export Kuesioner (.xlsx)...</span>';
  try{
    const response = await fetch("api/kuesioner/export-excel", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload)
    });
    if(!response.ok){
      const errData = await response.json().catch(() => ({}));
      throw new Error(errData.error || "Gagal mengekspor data kuesioner.");
    }
    const blob = await response.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    const safeDept = (payload.departemen || "Semua").replace(/[^a-zA-Z0-9_-]+/g, "_");
    const safeProj = (payload.proyek || "").replace(/[^a-zA-Z0-9_-]+/g, "_");
    a.href = url;
    a.download = `Kuesioner_Budget_2027_${safeDept}${safeProj ? "_" + safeProj : ""}.xlsx`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
    pesan.innerHTML = '<span class="ok-msg">✅ File Export Data Kuesioner (.xlsx) berhasil diunduh. Anda dapat mengeditnya di Excel lalu mengimpor ulang kapan saja.</span>';
    showToast("Export Kuesioner berhasil diunduh!", "success");
  }catch(err){
    pesan.innerHTML = `<span class="err-msg">❌ ${escapeHtml(err.message)}</span>`;
  }
}

function normalizeImportedAccountMap(rawAkunItemsObj, departemen){
  const collapsedMap = {};
  let totalItemRows = 0;
  let totalAssetRows = 0;
  let totalAnnualAmount = 0;

  akunData.forEach(a => {
    const list = rawAkunItemsObj && rawAkunItemsObj[a.nama];
    if(Array.isArray(list) && list.length > 0){
      const collapsed = collapseRecurringDetailItems(list).map(it => {
        const clone = Object.assign({}, it);
        clone.tipe_akun = getDeptSpecificTipeAkun(a.nama, departemen, clone.tipe_akun || a.tipe_akun || "");
        clone.total = (Number(clone.qty) || 0) * (Number(clone.harga) || 0);
        return clone;
      });
      collapsedMap[a.nama] = collapsed;
      collapsed.forEach(it => {
        totalItemRows++;
        if(getKuesionerAssetIdentity(a.nama, it.harga) === "Asset") totalAssetRows++;
        totalAnnualAmount += (Number(it.qty) || 0) * (Number(it.harga) || 0) * (it.bulan === "setiap_bulan" ? 12 : 1);
      });
    }
  });
  return { collapsedMap, totalItemRows, totalAssetRows, totalAnnualAmount };
}

function normImportMatchKey(val){
  return String(val || "").replace(/\s+/g, " ").trim().toLowerCase();
}

function upsertKuesionerDetailItems(prevRawList, incomingRawList, akunName){
  const prevExpanded = expandDetailItems(Array.isArray(prevRawList) ? prevRawList : [], akunName)
    .map(it => Object.assign({}, it));
  const incomingExpanded = expandDetailItems(Array.isArray(incomingRawList) ? incomingRawList : [], akunName);
  const prevIdxByBid = new Map();
  prevExpanded.forEach((it, idx) => {
    const bid = String(it && it.budget_id || "").trim().toUpperCase();
    if(bid && bid !== "-" && !prevIdxByBid.has(bid)){
      prevIdxByBid.set(bid, idx);
    }
  });

  const matchedPrev = new Set();
  const actionsByExpIdx = new Array(incomingExpanded.length);
  const remaining = [];
  let updatedCount = 0;
  let addedCount = 0;

  const mergeRow = (prevRow, incRow) => {
    const merged = Object.assign({}, prevRow, incRow, {
      budget_id: prevRow.budget_id || incRow.budget_id || undefined,
      no_sumber: String(incRow.no_sumber || "").trim() || String(prevRow.no_sumber || "").trim(),
      purchasing_marked: prevRow.purchasing_marked ? true : incRow.purchasing_marked,
      purchasing_status: prevRow.purchasing_status || incRow.purchasing_status,
      purchasing_note: prevRow.purchasing_note || incRow.purchasing_note
    });
    if(!merged.budget_id) delete merged.budget_id;
    return merged;
  };

  incomingExpanded.forEach((inc, incIdx) => {
    const incBid = String(inc && inc.budget_id || "").trim().toUpperCase();
    if(incBid && incBid !== "-" && prevIdxByBid.has(incBid)){
      const tIdx = prevIdxByBid.get(incBid);
      if(!matchedPrev.has(tIdx)){
        matchedPrev.add(tIdx);
        prevExpanded[tIdx] = mergeRow(prevExpanded[tIdx], inc);
        actionsByExpIdx[incIdx] = "update";
        updatedCount++;
        return;
      }
    }
    remaining.push({ inc, incIdx });
  });

  const appended = [];
  remaining.forEach(({ inc, incIdx }) => {
    const nNama = normImportMatchKey(inc.nama);
    const nBulan = normImportMatchKey(inc.bulan);
    const nKet = normImportMatchKey(inc.keterangan);
    let mIdx = -1;
    for(let k = 0; k < prevExpanded.length; k++){
      if(matchedPrev.has(k)) continue;
      if(normImportMatchKey(prevExpanded[k].nama) === nNama &&
         normImportMatchKey(prevExpanded[k].bulan) === nBulan &&
         normImportMatchKey(prevExpanded[k].keterangan) === nKet){
        mIdx = k;
        break;
      }
    }
    if(mIdx < 0){
      for(let k = 0; k < prevExpanded.length; k++){
        if(matchedPrev.has(k)) continue;
        if(normImportMatchKey(prevExpanded[k].nama) === nNama &&
           normImportMatchKey(prevExpanded[k].bulan) === nBulan){
          mIdx = k;
          break;
        }
      }
    }
    if(mIdx >= 0){
      matchedPrev.add(mIdx);
      prevExpanded[mIdx] = mergeRow(prevExpanded[mIdx], inc);
      actionsByExpIdx[incIdx] = "update";
      updatedCount++;
    } else {
      appended.push(Object.assign({}, inc));
      actionsByExpIdx[incIdx] = "add";
      addedCount++;
    }
  });

  const collapsed = collapseRecurringDetailItems(prevExpanded.concat(appended));
  return {
    items: collapsed,
    updatedCount,
    addedCount,
    actions: actionsByExpIdx
  };
}

async function importDariExcel(inputEl){
  const file = inputEl.files && inputEl.files[0];
  if(!file) return;
  const departemen = document.getElementById("departemen").value.trim();
  if(!departemen && deptList.length > 0){
    pesan.innerHTML = '<span class="err-msg">Pilih Departemen terlebih dahulu sebelum mengimpor file Excel.</span>';
    inputEl.value = "";
    return;
  }
  pesan.innerHTML = '<span class="muted">Membaca file Excel untuk preview...</span>';
  try{
    const buffer = await file.arrayBuffer();
    const bytes = new Uint8Array(buffer);
    let binary = "";
    const chunkSize = 0x8000;
    for(let i = 0; i < bytes.length; i += chunkSize){
      binary += String.fromCharCode.apply(null, bytes.subarray(i, chunkSize ? i + chunkSize : bytes.length));
    }
    const fileBase64 = btoa(binary);
    const importHeaders = { "Content-Type": "application/json" };
    if(adminAuthorization) importHeaders.Authorization = adminAuthorization;
    const response = await fetch("api/import-excel", {
      method: "POST",
      cache: "no-store",
      headers: importHeaders,
      body: JSON.stringify({ departemen: departemen, file_base64: fileBase64 })
    });
    const result = await response.json();
    if(response.status === 403 && result && result.kuesioner_closed){
      applyKuesionerClosedUiState({ closed: true, admin_unlocked: false, message: result.error, closed_at: result.closed_at });
      throw new Error(result.error || "Waktu pengisian kuesioner sudah ditutup.");
    }
    if(!response.ok) throw new Error(result.error || "Gagal membaca file Excel.");

    const rawImportedAkunItems = result.akun_items || {};
    const autoAddedAccounts = Array.isArray(result.auto_added_accounts) ? result.auto_added_accounts : [];
    const autoEnabledAccounts = Array.isArray(result.auto_enabled_accounts) ? result.auto_enabled_accounts : [];

    // Sinkronkan master akun & daftar akun departemen bila ada Nama Akun baru yg otomatis masuk database!
    if(Array.isArray(result.updated_akun_list) && result.updated_akun_list.length > 0){
      akunData = result.updated_akun_list;
      renderGlDatalists();
    }
    if(result.updated_dept_akun_map && typeof result.updated_dept_akun_map === "object"){
      deptAkunMap = result.updated_dept_akun_map;
    }
    const registerLocalMissingAccount = (akName, sampleItem) => {
      if(!akunData.some(a => a.nama === akName)){
        const firstIt = sampleItem || {};
        akunData.push({
          nama: akName,
          kategori: firstIt.tipe_akun === "Harga Pokok Penjualan" ? "Harga Pokok Penjualan" : "Beban Operasional",
          no_akun: firstIt.no_akun || "",
          tipe_akun: firstIt.tipe_akun || "Beban",
          is_custom: true
        });
      }
      if(departemen){
        if(!Array.isArray(deptAkunMap[departemen])) deptAkunMap[departemen] = akunData.map(x => x.nama);
        if(!deptAkunMap[departemen].includes(akName)) deptAkunMap[departemen].push(akName);
      }
    };
    Object.keys(rawImportedAkunItems).forEach(akName => {
      registerLocalMissingAccount(akName, (rawImportedAkunItems[akName] || [])[0]);
    });

    const selectedFormProyek = (document.getElementById("proyek") && document.getElementById("proyek").value || "").trim();
    const detectedProyeks = Array.isArray(result.detected_proyeks) ? result.detected_proyeks.filter(Boolean) : [];
    const rawProjectGroups = result.project_groups && typeof result.project_groups === "object" ? result.project_groups : {};
    const sameSingleFormProyek = detectedProyeks.length === 1 && selectedFormProyek &&
      detectedProyeks[0].toLowerCase() === selectedFormProyek.toLowerCase();
    const isMultiProyekMode = detectedProyeks.length > 1 ||
      (detectedProyeks.length === 1 && (!!result.has_proyek_column || !sameSingleFormProyek) &&
      (!selectedFormProyek || !sameSingleFormProyek));

    if(isMultiProyekMode){
      const projectGroups = {};
      let multiTotalItemRows = 0;
      let multiTotalAssetRows = 0;
      let multiTotalAnnualAmount = 0;
      let multiSkipTotal = 0;
      const distinctFilledAccounts = new Set();

      detectedProyeks.forEach(pName => {
        const gRaw = rawProjectGroups[pName] || {};
        const rawMap = gRaw.akun_items || {};
        Object.keys(rawMap).forEach(ak => registerLocalMissingAccount(ak, (rawMap[ak] || [])[0]));
        const norm = normalizeImportedAccountMap(rawMap, departemen);
        const skips = Array.isArray(gRaw.skipped_accounts) ? gRaw.skipped_accounts.filter(Boolean) : [];
        Object.keys(norm.collapsedMap).forEach(ak => distinctFilledAccounts.add(ak));
        multiTotalItemRows += norm.totalItemRows;
        multiTotalAssetRows += norm.totalAssetRows;
        multiTotalAnnualAmount += norm.totalAnnualAmount;
        multiSkipTotal += skips.length;
        projectGroups[pName] = {
          proyek: pName,
          exists_in_master: gRaw.exists_in_master !== false,
          enabled_for_dept: gRaw.enabled_for_dept !== false,
          has_existing_submission: !!gRaw.has_existing_submission,
          akunItems: norm.collapsedMap,
          skippedAccounts: skips,
          rawImportedCount: Number(gRaw.imported_count) || 0,
          totalItemRows: norm.totalItemRows,
          totalAssetRows: norm.totalAssetRows,
          totalAnnualAmount: norm.totalAnnualAmount
        };
      });

      pendingImportPreview = {
        fileName: file.name,
        departemen,
        isMultiProyek: true,
        projectKeys: detectedProyeks,
        projectGroups,
        distinctFilledAccountsCount: distinctFilledAccounts.size,
        rawImportedCount: Number(result.imported_count) || 0,
        unassignedCount: Number(result.unassigned_count) || 0,
        akunItems: {},
        skippedAccounts: [],
        autoAddedAccounts,
        autoEnabledAccounts,
        warnings: Array.isArray(result.warnings) ? result.warnings : [],
        totalItemRows: multiTotalItemRows,
        totalSkipCount: multiSkipTotal,
        totalAssetRows: multiTotalAssetRows,
        totalAnnualAmount: multiTotalAnnualAmount
      };
    } else {
      let targetAkunMap = rawImportedAkunItems;
      let targetSkips = Array.isArray(result.skipped_accounts) ? result.skipped_accounts.filter(Boolean) : [];
      if(detectedProyeks.length === 1 && rawProjectGroups[detectedProyeks[0]]){
        const singleGroup = rawProjectGroups[detectedProyeks[0]];
        targetAkunMap = singleGroup.akun_items || rawImportedAkunItems;
        targetSkips = Array.isArray(singleGroup.skipped_accounts) ? singleGroup.skipped_accounts.filter(Boolean) : targetSkips;
      }
      const norm = normalizeImportedAccountMap(targetAkunMap, departemen);
      const singleProyekName = (detectedProyeks.length === 1 ? detectedProyeks[0] : "") || selectedFormProyek || "";
      pendingImportPreview = {
        fileName: file.name,
        departemen,
        proyek: singleProyekName,
        isMultiProyek: false,
        projectKeys: [],
        projectGroups: {},
        rawImportedCount: Number(result.imported_count) || 0,
        akunItems: norm.collapsedMap,
        skippedAccounts: targetSkips,
        autoAddedAccounts,
        autoEnabledAccounts,
        warnings: Array.isArray(result.warnings) ? result.warnings : [],
        totalItemRows: norm.totalItemRows,
        totalAssetRows: norm.totalAssetRows,
        totalAnnualAmount: norm.totalAnnualAmount
      };
    }

    if(autoAddedAccounts.length > 0){
      renderTabel();
      showToast(`✨ ${autoAddedAccounts.length} Nama Akun baru otomatis ditambahkan ke database!`, "info", 4200);
    }

    const modalEl = document.getElementById("modalPreviewImportExcel");
    if(!modalEl){
      await konfirmasiApplyImportExcel();
      return;
    }
    bukaModalPreviewImport();
  }catch(err){
    pesan.innerHTML = `<span class="err-msg">❌ ${escapeHtml(err.message)}</span>`;
    showToast("Gagal mempreview Excel: " + err.message, "error");
  }finally{
    inputEl.value = "";
  }
}

function appendPreviewAccountRows(akunItemsObj, skippedArr, opts, outRows){
  const mode = opts.mode || "upsert";
  const isUpsertMode = mode === "upsert" || mode === "merge";
  const departemen = opts.departemen || "";
  const proyekName = opts.proyek || "";
  const isNewProyek = !!opts.isNewProyek;
  const projHasExisting = !!opts.projHasExisting;
  const isMulti = !!opts.isMultiProyek;
  const autoAddedList = Array.isArray(opts.autoAddedAccounts) ? opts.autoAddedAccounts : [];

  akunData.forEach(a => {
    const existingCount = isMulti ? 0 : (Array.isArray(detailItemsMap[a.nama]) ? detailItemsMap[a.nama].length : 0);
    const hasExistingTarget = isMulti ? projHasExisting : existingCount > 0;
    const isSkipped = Array.isArray(skippedArr) && skippedArr.includes(a.nama);

    if(isSkipped){
      let skipStatusKind = "skip";
      if(isMulti && mode === "skip_existing" && projHasExisting){
        skipStatusKind = "skip_project";
      }
      outRows.push({
        type: "skip",
        budget_id: "",
        no_sumber: "",
        proyek: proyekName,
        is_new_proyek: isNewProyek,
        proj_has_existing: projHasExisting,
        akun: a.nama,
        no_akun: a.no_akun || "",
        tipe_akun: getDeptSpecificTipeAkun(a.nama, departemen, a.tipe_akun || ""),
        nama_pihak: "",
        asset_identity: "-",
        nama_item: hasExistingTarget && mode === "replace"
          ? `Akun ditandai Skip = YA (${isMulti ? "data proyek tersimpan akun ini akan dikosongkan" : existingCount + " item lama akan dikosongkan"})`
          : "Akun ditandai Skip = YA",
        keterangan: isUpsertMode ? "Data lama dipertahankan pada mode update/tambah" : (skipStatusKind === "skip_project" ? "Proyek dilewati (sudah ada di DB)" : "Akun tidak diisi (0)"),
        bulan: "-",
        qty: 0,
        satuan: "",
        harga: 0,
        total_bulan: 0,
        total_tahun: 0,
        has_existing: hasExistingTarget,
        existing_count: existingCount,
        status_kind: skipStatusKind
      });
    }

    const items = akunItemsObj && akunItemsObj[a.nama];
    if(Array.isArray(items) && items.length > 0){
      let singleSimActions = null;
      if(!isMulti && isUpsertMode && existingCount > 0){
        singleSimActions = upsertKuesionerDetailItems(detailItemsMap[a.nama] || [], items, a.nama).actions;
      }
      let expCursor = 0;

      items.forEach(it => {
        const qty = Number(it.qty) || 0;
        const harga = Number(it.harga) || 0;
        const mult = it.bulan === "setiap_bulan" ? 12 : 1;
        const totalBulan = qty * harga;
        const totalTahun = totalBulan * mult;
        const assetIdentity = getKuesionerAssetIdentity(a.nama, harga) || "-";
        const isAutoNewAccount = autoAddedList.includes(a.nama);

        let matchedAsUpdate = false;
        if(isMulti){
          matchedAsUpdate = !!(projHasExisting && it._preview_action === "update");
        } else if(singleSimActions){
          const spanLen = it.bulan === "setiap_bulan" ? MONTH_KEYS.length : 1;
          const slice = singleSimActions.slice(expCursor, expCursor + spanLen);
          expCursor += spanLen;
          matchedAsUpdate = slice.includes("update");
        }

        let statusKind = "new";
        if(isMulti && mode === "skip_existing" && projHasExisting){
          statusKind = "skip_project";
        } else if(isUpsertMode){
          if(matchedAsUpdate){
            statusKind = "update_existing";
          } else if(isAutoNewAccount){
            statusKind = "new_account";
          } else if(hasExistingTarget){
            statusKind = "add_new";
          } else {
            statusKind = "new";
          }
        } else if(hasExistingTarget){
          statusKind = "overwrite";
        } else if(isAutoNewAccount){
          statusKind = "new_account";
        }

        outRows.push({
          type: "item",
          budget_id: it.budget_id || "",
          no_sumber: it.no_sumber || "",
          proyek: proyekName,
          is_new_proyek: isNewProyek,
          proj_has_existing: projHasExisting,
          akun: a.nama,
          is_auto_new_account: isAutoNewAccount,
          no_akun: it.no_akun || a.no_akun || "",
          tipe_akun: it.tipe_akun || a.tipe_akun || "",
          nama_pihak: it.nama_pihak || "",
          asset_identity: assetIdentity,
          compare_lini: getEffectiveKuesionerLini(a.nama, departemen, it),
          explicit_compare_lini: normalizeCompareLiniTag(it.compare_lini),
          nama_item: it.nama || "-",
          keterangan: it.keterangan || "",
          bulan: it.bulan || "jan",
          qty,
          satuan: it.satuan || "UNIT",
          harga,
          total_bulan: totalBulan,
          total_tahun: totalTahun,
          has_existing: hasExistingTarget,
          existing_count: existingCount,
          status_kind: statusKind
        });
      });
    }
  });
}

function buildImportPreviewFlatRows(){
  if(!pendingImportPreview) return [];
  const modeEl = document.getElementById("selectImportMode");
  const mode = modeEl ? modeEl.value : "replace";
  const rows = [];

  if(pendingImportPreview.isMultiProyek){
    const projKeys = pendingImportPreview.projectKeys || [];
    projKeys.forEach(pName => {
      if(importPreviewProyekFilter !== "ALL" && pName !== importPreviewProyekFilter) return;
      const grp = (pendingImportPreview.projectGroups || {})[pName];
      if(!grp) return;
      appendPreviewAccountRows(grp.akunItems || {}, grp.skippedAccounts || [], {
        mode,
        departemen: pendingImportPreview.departemen,
        proyek: pName,
        isNewProyek: !grp.exists_in_master,
        projHasExisting: !!grp.has_existing_submission,
        isMultiProyek: true,
        autoAddedAccounts: pendingImportPreview.autoAddedAccounts
      }, rows);
    });
    return rows;
  }

  appendPreviewAccountRows(pendingImportPreview.akunItems || {}, pendingImportPreview.skippedAccounts || [], {
    mode,
    departemen: pendingImportPreview.departemen,
    proyek: pendingImportPreview.proyek || "",
    isNewProyek: false,
    projHasExisting: false,
    isMultiProyek: false,
    autoAddedAccounts: pendingImportPreview.autoAddedAccounts
  }, rows);
  return rows;
}

function setImportPreviewProyekFilter(proyekVal){
  importPreviewProyekFilter = proyekVal || "ALL";
  const sel = document.getElementById("selectImportPreviewProyek");
  if(sel && sel.value !== importPreviewProyekFilter) sel.value = importPreviewProyekFilter;
  document.querySelectorAll("[data-impproyek]").forEach(btn => {
    btn.classList.toggle("active", btn.getAttribute("data-impproyek") === importPreviewProyekFilter);
  });
  renderImportPreviewTable();
}

function setImportPreviewFilter(mode){
  importPreviewFilter = mode || "all";
  document.querySelectorAll("[data-impfilter]").forEach(btn => {
    btn.classList.toggle("active", btn.getAttribute("data-impfilter") === importPreviewFilter);
  });
  renderImportPreviewTable();
}

function renderImportPreviewTable(){
  const tbodyEl = document.getElementById("tbodyImportPreview");
  const tfootEl = document.getElementById("tfootImportPreview");
  const countBadge = document.getElementById("importPreviewCountBadge");
  const btnConfirm = document.getElementById("btnConfirmImportExcel");
  if(!tbodyEl || !pendingImportPreview) return;

  const isMulti = !!pendingImportPreview.isMultiProyek;
  const colTotal = isMulti ? 15 : 14;
  const thProj = document.getElementById("thImportPreviewProyek");
  if(thProj){
    thProj.hidden = !isMulti;
    thProj.style.display = isMulti ? "" : "none";
  }

  const allRows = buildImportPreviewFlatRows();
  const searchEl = document.getElementById("importPreviewSearch");
  const q = searchEl ? String(searchEl.value || "").trim().toLowerCase() : "";
  const modeEl = document.getElementById("selectImportMode");
  const curMode = modeEl ? modeEl.value : "upsert";

  const filtered = allRows.filter(r => {
    if(importPreviewFilter === "asset" && r.asset_identity !== "Asset") return false;
    if(importPreviewFilter === "skip" && r.type !== "skip") return false;
    if(importPreviewFilter === "overwrite" && r.status_kind !== "overwrite" && r.status_kind !== "update_existing") return false;
    if(q){
      const hay = `${r.budget_id || ""} ${r.no_sumber || ""} ${r.proyek} ${r.akun} ${r.no_akun} ${r.tipe_akun} ${r.nama_pihak} ${r.nama_item} ${r.keterangan} ${r.bulan} ${getDetailMonthLabel(r.bulan)}`.toLowerCase();
      if(!hay.includes(q)) return false;
    }
    return true;
  });

  if(countBadge){
    countBadge.textContent = filtered.length === allRows.length
      ? `${allRows.length} baris`
      : `${filtered.length} dari ${allRows.length} baris`;
  }

  if(isMulti){
    const projKeys = pendingImportPreview.projectKeys || [];
    const savableProjCount = projKeys.filter(pName => {
      const g = (pendingImportPreview.projectGroups || {})[pName];
      if(!g) return false;
      if(curMode === "skip_existing" && g.has_existing_submission) return false;
      return (g.totalItemRows > 0 || (g.skippedAccounts && g.skippedAccounts.length > 0));
    }).length;
    if(btnConfirm){
      btnConfirm.disabled = savableProjCount === 0;
      btnConfirm.textContent = savableProjCount > 0
        ? `✅ OK, Simpan ${savableProjCount} Proyek (${pendingImportPreview.totalItemRows} Item)`
        : "✅ Tidak Ada Proyek Baru Disimpan";
    }
  } else {
    const applicableCount = pendingImportPreview.totalItemRows + pendingImportPreview.skippedAccounts.length;
    if(btnConfirm){
      btnConfirm.disabled = applicableCount === 0;
      btnConfirm.textContent = pendingImportPreview.totalItemRows > 0
        ? `✅ OK, Terapkan Import (${pendingImportPreview.totalItemRows} Item)`
        : (pendingImportPreview.skippedAccounts.length > 0 ? "✅ OK, Terapkan Skip Akun" : "✅ OK, Terapkan Import");
    }
  }

  if(!filtered.length){
    tbodyEl.innerHTML = `<tr><td colspan="${colTotal}" class="muted" style="text-align:center;padding:24px;">Tidak ada data yang cocok untuk ditampilkan di preview ini.</td></tr>`;
    if(tfootEl) tfootEl.innerHTML = "";
    return;
  }

  tbodyEl.innerHTML = filtered.map((r, idx) => {
    let statusBadge = `<span class="imp-status-pill is-new">✓ Baru Masuk</span>`;
    if(r.status_kind === "skip_project"){
      statusBadge = `<span class="imp-status-pill is-skip">⏭ Lewati Proyek</span>`;
    } else if(r.status_kind === "new_account"){
      statusBadge = `<span class="imp-status-pill is-new" style="background:#dbeafe;color:#1e40af;border:1px solid #93c5fd;">✨ Akun Baru (DB)</span>`;
    } else if(r.status_kind === "update_existing"){
      statusBadge = `<span class="imp-status-pill is-overwrite" title="Item sudah ada sebelumnya dan akan di-update sesuai Excel">🔄 Update Lama</span>`;
    } else if(r.status_kind === "add_new"){
      statusBadge = `<span class="imp-status-pill is-merge" title="Item belum ada sebelumnya dan akan ditambahkan">➕ Tambah Baru</span>`;
    } else if(r.status_kind === "overwrite"){
      const ttl = isMulti ? "Menimpa akun pada data proyek tersimpan" : `Menimpa ${r.existing_count} item lama di akun ini`;
      const lbl = isMulti ? "↻ Timpa Proyek DB" : `↻ Timpa (${r.existing_count} lama)`;
      statusBadge = `<span class="imp-status-pill is-overwrite" title="${escapeHtml(ttl)}">${lbl}</span>`;
    } else if(r.status_kind === "merge"){
      statusBadge = `<span class="imp-status-pill is-merge">+ Gabung</span>`;
    } else if(r.status_kind === "skip"){
      statusBadge = `<span class="imp-status-pill is-skip">⏭ Skip = YA</span>`;
    }

    const projTdHtml = isMulti
      ? `<td><span class="imp-proyek-badge${r.is_new_proyek ? " is-new-proj" : ""}">${r.is_new_proyek ? "✨ " : ""}${escapeHtml(r.proyek || "-")}</span></td>`
      : "";

    const noAkunHtml = r.no_akun
      ? `<span class="gl-code-badge">${escapeHtml(r.no_akun)}</span>`
      : `<span class="gl-missing-badge">Belum GL</span>`;
    const tipeHtml = r.tipe_akun
      ? `<span class="tipe-akun-badge ${getTipeAkunBadgeClass(r.tipe_akun)}">${escapeHtml(r.tipe_akun)}</span>`
      : "";
    const pihakHtml = r.nama_pihak
      ? `<span class="vendor-badge">${escapeHtml(r.nama_pihak)}</span>`
      : `<span class="muted">-</span>`;
    const assetHtml = r.asset_identity === "Asset"
      ? `<span class="asset-badge">Asset</span>`
      : r.asset_identity === "Non Asset"
        ? `<span class="non-asset-badge">Non Asset</span>`
        : `<span class="muted">-</span>`;
    const bulanHtml = r.type === "skip"
      ? `<span class="muted">-</span>`
      : `<span class="detail-month-pill${r.bulan === "setiap_bulan" ? "" : " is-single"}" title="${escapeHtml(getDetailMonthTitle(r.bulan))}">${escapeHtml(getDetailMonthLabel(r.bulan))}</span>`;
    const budgetIdHtml = r.budget_id
      ? `<span class="budget-id-pill">${escapeHtml(r.budget_id)}</span>`
      : `<span class="muted" style="font-size:.73rem;">Auto</span>`;
    const noSumberHtml = r.no_sumber
      ? `<span class="no-sumber-pill">${escapeHtml(r.no_sumber)}</span>`
      : `<span class="muted">-</span>`;

    return `
      <tr class="${r.type === "skip" || r.status_kind === "skip_project" ? "imp-row-skip" : ""}">
        <td style="text-align:center;">${budgetIdHtml}</td>
        <td style="text-align:center;">${idx + 1}</td>
        <td>${statusBadge}</td>
        ${projTdHtml}
        <td style="text-align:center;">${noSumberHtml}</td>
        <td style="font-weight:700;color:#0f172a;">${escapeHtml(r.akun)}</td>
        <td><div style="display:flex;flex-wrap:wrap;gap:4px;align-items:center;">${noAkunHtml}${tipeHtml}</div></td>
        <td>${pihakHtml}</td>
        <td style="text-align:center;">${assetHtml}</td>
        <td>
          <div style="font-weight:600;color:#0f172a;">${escapeHtml(r.nama_item)} ${r.type === "item" ? renderCompareLiniBadgeHtml(r.compare_lini, !!r.explicit_compare_lini) : ""}</div>
          ${r.keterangan ? `<div style="font-size:.74rem;color:var(--muted);">${escapeHtml(r.keterangan)}</div>` : ""}
        </td>
        <td style="text-align:center;">${bulanHtml}</td>
        <td style="text-align:right;font-variant-numeric:tabular-nums;">${r.type === "skip" ? "-" : (fmtRp(r.qty) + " " + escapeHtml(r.satuan))}</td>
        <td style="text-align:right;font-variant-numeric:tabular-nums;">${r.type === "skip" ? "-" : ("Rp " + fmtRp(r.harga))}</td>
        <td style="text-align:right;font-variant-numeric:tabular-nums;">${r.type === "skip" ? "-" : ("Rp " + fmtRp(r.total_bulan))}</td>
        <td style="text-align:right;font-weight:800;color:var(--primary-dark);font-variant-numeric:tabular-nums;">${r.type === "skip" ? "-" : ("Rp " + fmtRp(r.total_tahun))}</td>
      </tr>
    `;
  }).join("");

  if(tfootEl){
    const activeRows = filtered.filter(r => r.type === "item" && r.status_kind !== "skip_project");
    const sumBulan = activeRows.reduce((s, r) => s + (r.total_bulan || 0), 0);
    const sumTahun = activeRows.reduce((s, r) => s + (r.total_tahun || 0), 0);
    tfootEl.innerHTML = `
      <tr>
        <td colspan="${colTotal - 2}" style="text-align:right;">TOTAL PREVIEW (${activeRows.length} Item Aktif):</td>
        <td style="text-align:right;font-variant-numeric:tabular-nums;">Rp ${fmtRp(sumBulan)}</td>
        <td style="text-align:right;font-variant-numeric:tabular-nums;color:#1d4ed8;">Rp ${fmtRp(sumTahun)}</td>
      </tr>
    `;
  }
}

function bukaModalPreviewImport(){
  if(!pendingImportPreview) return;
  const titleEl = document.getElementById("judulPreviewImportExcel");
  const subEl = document.getElementById("subPreviewImportExcel");
  const kpiEl = document.getElementById("importPreviewKpi");
  const warnBox = document.getElementById("importPreviewWarningsBox");
  const modeEl = document.getElementById("selectImportMode");
  const searchEl = document.getElementById("importPreviewSearch");
  const modalEl = document.getElementById("modalPreviewImportExcel");
  const multiBar = document.getElementById("importMultiProyekBar");
  const multiFilterWrap = document.getElementById("importMultiProyekFilterWrap");
  const optSkipExisting = document.getElementById("optImportSkipExisting");
  const footerHintEl = document.getElementById("importPreviewFooterHint");

  const isMulti = !!pendingImportPreview.isMultiProyek;
  importPreviewProyekFilter = "ALL";
  const currentFormProyek = (document.getElementById("proyek") && document.getElementById("proyek").value || "").trim();
  const singleTargetProj = String(pendingImportPreview.proyek || currentFormProyek || "").trim();

  if(titleEl){
    titleEl.textContent = isMulti
      ? "📤 Preview Import Multi-Proyek (1 Departemen → Banyak Proyek)"
      : "📤 Preview Data Import Excel Kuesioner";
  }

  if(subEl){
    subEl.innerHTML = isMulti
      ? `File: <strong>${escapeHtml(pendingImportPreview.fileName)}</strong> &bull; Departemen: <strong>${escapeHtml(pendingImportPreview.departemen || "-")}</strong> &bull; <strong>${pendingImportPreview.projectKeys.length} Proyek</strong> (${pendingImportPreview.rawImportedCount} baris sumber)`
      : `File: <strong>${escapeHtml(pendingImportPreview.fileName)}</strong> &bull; Departemen: <strong>${escapeHtml(pendingImportPreview.departemen || "-")}</strong> &bull; Proyek: <strong>${escapeHtml(singleTargetProj || "Belum dipilih di form")}</strong> &bull; (${pendingImportPreview.rawImportedCount} baris sumber)`;
  }
  if(modeEl) modeEl.value = "upsert";
  if(optSkipExisting){
    optSkipExisting.hidden = !isMulti;
    optSkipExisting.disabled = !isMulti;
  }
  if(searchEl) searchEl.value = "";
  importPreviewFilter = "all";
  document.querySelectorAll("[data-impfilter]").forEach(btn => {
    btn.classList.toggle("active", btn.getAttribute("data-impfilter") === "all");
  });

  if(multiBar){
    multiBar.hidden = !isMulti;
    multiBar.style.display = isMulti ? "flex" : "none";
  }
  if(multiFilterWrap){
    multiFilterWrap.hidden = !isMulti;
    multiFilterWrap.style.display = isMulti ? "flex" : "none";
  }

  const chipsEl = document.getElementById("importMultiProyekChips");
  const selProjEl = document.getElementById("selectImportPreviewProyek");
  if(!isMulti){
    if(chipsEl) chipsEl.innerHTML = "";
    if(selProjEl) selProjEl.innerHTML = "";
  } else {
    const namaEl = document.getElementById("importMultiNamaPengisi");
    const emailEl = document.getElementById("importMultiEmail");
    const catEl = document.getElementById("importMultiCatatan");
    if(namaEl) namaEl.value = (document.getElementById("nama_pengisi") && document.getElementById("nama_pengisi").value || "").trim();
    if(emailEl) emailEl.value = (document.getElementById("email") && document.getElementById("email").value || "").trim();
    if(catEl) catEl.value = (document.getElementById("catatan") && document.getElementById("catatan").value || "").trim();

    const projKeys = pendingImportPreview.projectKeys || [];
    if(chipsEl){
      chipsEl.innerHTML =
        `<button type="button" class="imp-proyek-chip active" data-impproyek="ALL" onclick="setImportPreviewProyekFilter('ALL')">Semua Proyek (${projKeys.length})</button>` +
        projKeys.map(pName => {
          const g = pendingImportPreview.projectGroups[pName] || {};
          const tag = !g.exists_in_master ? "✨ Baru" : (g.has_existing_submission ? "↻ Update" : "✓ Baru");
          return `<button type="button" class="imp-proyek-chip" data-impproyek="${escapeHtml(pName)}" onclick="setImportPreviewProyekFilter(this.getAttribute('data-impproyek'))">${escapeHtml(pName)} <span style="opacity:.78;">(${g.totalItemRows || 0} &bull; ${tag})</span></button>`;
        }).join("");
    }
    if(selProjEl){
      selProjEl.innerHTML =
        `<option value="ALL">Semua Proyek (${projKeys.length})</option>` +
        projKeys.map(pName => {
          const g = pendingImportPreview.projectGroups[pName] || {};
          return `<option value="${escapeHtml(pName)}">${escapeHtml(pName)} (${g.totalItemRows || 0} item • Rp ${fmtRp(g.totalAnnualAmount || 0)})</option>`;
        }).join("");
      selProjEl.value = "ALL";
    }
  }

  if(kpiEl){
    if(isMulti){
      kpiEl.innerHTML = `
        <div class="sync-metric"><div class="v">${fmtRp(pendingImportPreview.totalItemRows)}</div><div class="l">Total Item (${fmtRp(pendingImportPreview.rawImportedCount)} brs Excel)</div></div>
        <div class="sync-metric"><div class="v" style="color:#4338ca;">${fmtRp(pendingImportPreview.projectKeys.length)}</div><div class="l">Proyek Siap Masuk</div></div>
        <div class="sync-metric"><div class="v" style="color:#0369a1;">${fmtRp(pendingImportPreview.distinctFilledAccountsCount || 0)}</div><div class="l">Akun Terpakai</div></div>
        <div class="sync-metric"><div class="v" style="color:#6d28d9;">${fmtRp(pendingImportPreview.totalAssetRows)}</div><div class="l">Item Asset</div></div>
        <div class="sync-metric"><div class="v" style="color:#047857;">Rp ${fmtRp(pendingImportPreview.totalAnnualAmount)}</div><div class="l">Total Seluruh Proyek/Thn</div></div>
      `;
    } else {
      const akunFilledCount = Object.keys(pendingImportPreview.akunItems).length;
      const skipCount = pendingImportPreview.skippedAccounts.length;
      kpiEl.innerHTML = `
        <div class="sync-metric"><div class="v">${fmtRp(pendingImportPreview.totalItemRows)}</div><div class="l">Item Siap Import (${fmtRp(pendingImportPreview.rawImportedCount)} brs Excel)</div></div>
        <div class="sync-metric"><div class="v" style="color:#0369a1;">${fmtRp(akunFilledCount)}</div><div class="l">Akun Terisi</div></div>
        <div class="sync-metric"><div class="v" style="color:${skipCount > 0 ? '#dc2626' : '#475569'};">${fmtRp(skipCount)}</div><div class="l">Akun Skip (YA)</div></div>
        <div class="sync-metric"><div class="v" style="color:#6d28d9;">${fmtRp(pendingImportPreview.totalAssetRows)}</div><div class="l">Item Asset</div></div>
        <div class="sync-metric"><div class="v" style="color:#047857;">Rp ${fmtRp(pendingImportPreview.totalAnnualAmount)}</div><div class="l">Total Estimasi / Tahun</div></div>
      `;
    }
  }

  if(warnBox){
    const autoAdded = pendingImportPreview.autoAddedAccounts || [];
    const autoEnabled = pendingImportPreview.autoEnabledAccounts || [];
    const newProyeks = isMulti
      ? (pendingImportPreview.projectKeys || []).filter(p => !(pendingImportPreview.projectGroups[p] || {}).exists_in_master)
      : [];
    const noticeParts = [];
    if(!isMulti && !singleTargetProj){
      noticeParts.push(`<div style="background:#fff7ed;border:1px solid #fdba74;color:#9a3412;padding:6px 10px;border-radius:6px;margin-bottom:6px;"><strong>ℹ️ Nama Proyek Belum Dipilih di Form:</strong> Item Excel tetap dapat diterapkan ke tabel, namun disarankan memilih <strong>Proyek</strong> di form utama sebelum menyimpan.</div>`);
    }
    if(newProyeks.length > 0){
      noticeParts.push(`<div style="background:#eef2ff;border:1px solid #a5b4fc;color:#312e81;padding:6px 10px;border-radius:6px;margin-bottom:6px;"><strong>✨ ${newProyeks.length} Nama Proyek Baru Akan Otomatis Didaftarkan:</strong> ${newProyeks.map(escapeHtml).join(", ")}</div>`);
    }
    if(autoAdded.length > 0){
      noticeParts.push(`<div style="background:#ecfdf5;border:1px solid #6ee7b7;color:#065f46;padding:6px 10px;border-radius:6px;margin-bottom:6px;"><strong>✨ ${autoAdded.length} Nama Akun Baru Otomatis Masuk ke Database:</strong> ${autoAdded.map(escapeHtml).join(", ")}</div>`);
    }
    if(autoEnabled.length > 0){
      noticeParts.push(`<div style="background:#eff6ff;border:1px solid #93c5fd;color:#1e40af;padding:6px 10px;border-radius:6px;margin-bottom:6px;"><strong>🔗 ${autoEnabled.length} Akun Diaktifkan ke Departemen Ini:</strong> ${autoEnabled.map(escapeHtml).join(", ")}</div>`);
    }
    if(pendingImportPreview.warnings.length > 0){
      noticeParts.push(`<strong>⚠️ ${pendingImportPreview.warnings.length} Catatan dari Pembacaan Excel:</strong><ul style="margin:4px 0 0 18px;padding:0;">` +
        pendingImportPreview.warnings.slice(0, 12).map(w => `<li>${escapeHtml(w)}</li>`).join("") +
        (pendingImportPreview.warnings.length > 12 ? `<li>...dan ${pendingImportPreview.warnings.length - 12} catatan lainnya.</li>` : "") +
        `</ul>`);
    }
    if(noticeParts.length > 0){
      warnBox.hidden = false;
      warnBox.innerHTML = noticeParts.join("");
    } else {
      warnBox.hidden = true;
      warnBox.innerHTML = "";
    }
  }

  if(footerHintEl){
    footerHintEl.textContent = isMulti
      ? `Isi Nama Pengisi di atas lalu klik OK untuk langsung menyimpan seluruh ${pendingImportPreview.projectKeys.length} proyek di departemen ${pendingImportPreview.departemen} ke database.`
      : "Data belum masuk ke kuesioner. Klik OK untuk melanjutkan import.";
  }

  renderImportPreviewTable();

  if(modalEl){
    modalEl.style.display = "block";
    modalEl.setAttribute("aria-hidden", "false");
  }
  pesan.innerHTML = isMulti
    ? `<span class="muted">Menampilkan preview Multi-Proyek: <b>${pendingImportPreview.projectKeys.length} proyek</b> (${pendingImportPreview.totalItemRows} item) untuk departemen <b>${escapeHtml(pendingImportPreview.departemen)}</b>. Klik <b>OK, Simpan Proyek</b> pada modal untuk menyimpan langsung.</span>`
    : `<span class="muted">Menampilkan preview ${pendingImportPreview.totalItemRows} item dari "${escapeHtml(pendingImportPreview.fileName)}". Klik <b>OK, Terapkan Import</b> pada modal untuk memasukkan data.</span>`;
}

function tutupModalPreviewImport(isApplied = false){
  const modalEl = document.getElementById("modalPreviewImportExcel");
  if(modalEl){
    modalEl.style.display = "none";
    modalEl.setAttribute("aria-hidden", "true");
  }
  if(!isApplied){
    pendingImportPreview = null;
    if(typeof pesan !== "undefined" && pesan){
      pesan.innerHTML = '<span class="muted">Import Excel dibatalkan. Data kuesioner tidak diubah.</span>';
    }
  }
}

async function konfirmasiApplyImportExcel(){
  if(!pendingImportPreview) return;
  const preview = pendingImportPreview;
  const modeEl = document.getElementById("selectImportMode");
  const mode = modeEl ? modeEl.value : "replace";

  if(preview.isMultiProyek){
    const namaInputEl = document.getElementById("importMultiNamaPengisi");
    const emailInputEl = document.getElementById("importMultiEmail");
    const catatanInputEl = document.getElementById("importMultiCatatan");
    const namaPengisi = ((namaInputEl && namaInputEl.value) || (document.getElementById("nama_pengisi") && document.getElementById("nama_pengisi").value) || "").trim();
    const email = ((emailInputEl && emailInputEl.value) || (document.getElementById("email") && document.getElementById("email").value) || "").trim();
    const catatan = ((catatanInputEl && catatanInputEl.value) || (document.getElementById("catatan") && document.getElementById("catatan").value) || "").trim();

    if(!namaPengisi){
      showToast("⚠️ Nama Pengisi wajib diisi sebelum menyimpan Multi-Proyek!", "warn", 3800);
      if(namaInputEl) namaInputEl.focus();
      return;
    }

    const draftTokens = {};
    const projectsPayload = (preview.projectKeys || []).map(pName => {
      const grp = preview.projectGroups[pName] || {};
      const localD = readLocalDraft(preview.departemen, pName);
      if(localD && localD.draftToken) draftTokens[pName] = localD.draftToken;
      return {
        proyek: pName,
        akun_items: grp.akunItems || {},
        skipped_accounts: grp.skippedAccounts || []
      };
    });

    const btnConfirm = document.getElementById("btnConfirmImportExcel");
    if(btnConfirm){
      btnConfirm.disabled = true;
      btnConfirm.textContent = "⏳ Menyimpan ke Server...";
    }

    try{
      const bodyJson = JSON.stringify({
        departemen: preview.departemen,
        nama_pengisi: namaPengisi,
        email,
        catatan,
        mode,
        draft_tokens: draftTokens,
        projects: projectsPayload
      });
      const headers = { "Content-Type": "application/json" };
      if(adminAuthorization) headers.Authorization = adminAuthorization;

      let response = await fetch("api/submit-multi-proyek", { method: "POST", headers, body: bodyJson });
      if(response.status === 401){
        window.location.href = "/budget-gate.html?next=" + encodeURIComponent(window.location.pathname + window.location.search);
        throw new Error("Sesi login berakhir. Mengalihkan ke login...");
      }
      const res = await response.json();
      if(!response.ok || !res.ok){
        throw new Error(res.error || "Gagal menyimpan batch multi-proyek ke server.");
      }

      if(Array.isArray(res.updated_akun_list) && res.updated_akun_list.length > 0){
        akunData = res.updated_akun_list;
        renderGlDatalists();
      }
      if(res.settings){
        if(Array.isArray(res.settings.proyek)) proyekList = res.settings.proyek;
        if(res.settings.dept_proyek_map) deptProyekMap = res.settings.dept_proyek_map;
        if(res.settings.dept_akun_map) deptAkunMap = res.settings.dept_akun_map;
      }

      // Perbarui opsi dropdown Proyek untuk departemen ini (termasuk jika ada proyek baru)
      const deptSel = document.getElementById("departemen");
      const proyekSel = document.getElementById("proyek");
      if(deptSel && deptSel.value !== preview.departemen) deptSel.value = preview.departemen;
      if(proyekSel){
        const prevVal = proyekSel.value;
        const proyeks = deptProyekMap[preview.departemen] || [];
        proyekSel.innerHTML = '<option value="">-- Pilih Proyek --</option>';
        proyeks.forEach(p => {
          const o = document.createElement("option");
          o.value = p;
          o.textContent = p;
          proyekSel.appendChild(o);
        });
        if(prevVal && proyeks.includes(prevVal)) proyekSel.value = prevVal;
      }

      // Simpan draft_token ke localStorage untuk setiap proyek yang berhasil disimpan
      const savedList = Array.isArray(res.saved_projects) ? res.saved_projects : [];
      savedList.forEach(sp => {
        try{
          const grp = preview.projectGroups[sp.proyek] || {};
          const prevDraft = readLocalDraft(preview.departemen, sp.proyek);
          const nextMap = (mode === "merge" && prevDraft && prevDraft.detailItemsMap)
            ? prevDraft.detailItemsMap
            : (grp.akunItems || {});
          const nextDraft = {
            departemen: preview.departemen,
            proyek: sp.proyek,
            nama_pengisi: namaPengisi,
            email: email || (prevDraft && prevDraft.email) || "",
            catatan: catatan || (prevDraft && prevDraft.catatan) || "",
            detailItemsMap: nextMap,
            draftToken: sp.draft_token || "",
            editingExisting: true,
            dirty: false,
            savedAt: new Date().toISOString()
          };
          localStorage.setItem(getDraftKey(preview.departemen, sp.proyek), JSON.stringify(nextDraft));
        }catch(_e){}
      });

      if(document.getElementById("nama_pengisi")) document.getElementById("nama_pengisi").value = namaPengisi;
      if(email && document.getElementById("email")) document.getElementById("email").value = email;
      if(catatan && document.getElementById("catatan")) document.getElementById("catatan").value = catatan;

      pendingImportPreview = null;
      tutupModalPreviewImport(true);

      const firstSavedProj = savedList[0] ? savedList[0].proyek : ((preview.projectKeys || [])[0] || "");
      if(proyekSel && firstSavedProj && (deptProyekMap[preview.departemen] || []).includes(firstSavedProj)){
        proyekSel.value = firstSavedProj;
        await loadSelectedSubmission();
      }

      const ringkasanHtml = savedList.map(sp => {
        const upNote = (sp.updated_items_count !== undefined || sp.added_items_count !== undefined)
          ? ` — ${sp.updated_items_count || 0} di-update, ${sp.added_items_count || 0} ditambah`
          : "";
        return `<li><strong>${escapeHtml(sp.proyek)}</strong> (${sp.updated ? "Diperbarui" : "Baru"}): ${sp.filled_accounts} akun / ${sp.detail_rows} baris${upNote} &bull; <b>Rp ${fmtRp(sp.total)}</b></li>`;
      }).join("");
      const skippedCount = Number(res.skipped_existing_count) || 0;
      const skipNote = skippedCount > 0 ? ` <span class="muted">(${skippedCount} proyek yg sudah ada dilewati sesuai pilihan)</span>` : "";
      pesan.innerHTML = `<div class="ok-msg">✅ Berhasil menyimpan langsung <strong>${res.saved_count} Proyek</strong> di departemen <strong>${escapeHtml(preview.departemen)}</strong>!${skipNote}<ul style="margin:6px 0 0 18px;font-size:.83rem;">${ringkasanHtml}</ul></div>`;
      showToast(`✅ ${res.saved_count} proyek (${preview.departemen}) berhasil diimpor & disimpan!`, "success", 4500);
    }catch(err){
      showToast("❌ " + err.message, "error", 4500);
      if(pesan) pesan.innerHTML = `<span class="err-msg">❌ Gagal menyimpan Multi-Proyek: ${escapeHtml(err.message)}</span>`;
      if(btnConfirm) renderImportPreviewTable();
    }
    return;
  }

  const importedAkunItems = preview.akunItems || {};
  const skippedAkuns = new Set(preview.skippedAccounts || []);
  const isUpsertMode = mode === "upsert" || mode === "merge";
  let totalUpdatedItems = 0;
  let totalAddedItems = 0;

  akunData.forEach(a => {
    const incoming = Array.isArray(importedAkunItems[a.nama]) ? importedAkunItems[a.nama] : [];
    if(isUpsertMode){
      if(incoming.length > 0){
        const upRes = upsertKuesionerDetailItems(detailItemsMap[a.nama] || [], incoming, a.nama);
        detailItemsMap[a.nama] = upRes.items;
        totalUpdatedItems += upRes.updatedCount;
        totalAddedItems += upRes.addedCount;
      }
    } else {
      if(skippedAkuns.has(a.nama)){
        delete detailItemsMap[a.nama];
        delete accountCompareLiniMap[a.nama];
      } else if(incoming.length > 0){
        detailItemsMap[a.nama] = incoming.map(it => Object.assign({}, it));
        totalAddedItems += incoming.length;
      }
    }
    const curList = detailItemsMap[a.nama] || [];
    if(curList.length > 0){
      const explicitTags = curList.map(d => normalizeCompareLiniTag(d && d.compare_lini)).filter(Boolean);
      if(explicitTags.length === curList.length && explicitTags.every(t => t === explicitTags[0])){
        accountCompareLiniMap[a.nama] = explicitTags[0];
      }
    }
  });

  syncPeralatanKerjaDeptRuleForCurrentForm(preview.departemen);
  renderTabel();
  cekValidasi();
  markFormChanged();
  saveLocalDraft(true);

  const akunCount = Object.keys(importedAkunItems).length;
  const warnHtml = (preview.warnings && preview.warnings.length > 0)
    ? `<br><span class="muted" style="font-size:.82rem;">Catatan: ${preview.warnings.slice(0, 5).map(escapeHtml).join(" | ")}</span>`
    : "";
  const modeSummary = isUpsertMode
    ? ` (${totalUpdatedItems} item di-update, ${totalAddedItems} item baru ditambahkan)`
    : " (mode timpa penuh akun di Excel)";
  pesan.innerHTML = `<span class="ok-msg">✅ Berhasil mengimpor ${preview.totalItemRows} item (${preview.rawImportedCount} baris Excel) ke ${akunCount} akun${modeSummary}. Periksa data lalu klik Simpan Kuesioner.</span>${warnHtml}`;
  showToast(
    isUpsertMode
      ? `Import selesai: ${totalUpdatedItems} item di-update, ${totalAddedItems} item baru ditambahkan`
      : `Import Excel diterapkan: ${preview.totalItemRows} item masuk ke ${akunCount} akun`,
    "success"
  );

  pendingImportPreview = null;
  tutupModalPreviewImport(true);
}

window.hitungBaris = function(){};
window.downloadTemplateExcel = downloadTemplateExcel;
window.downloadTemplateMultiProyekExcel = downloadTemplateMultiProyekExcel;
window.exportKuesionerExcel = exportKuesionerExcel;
window.importDariExcel = importDariExcel;
window.tutupModalPreviewImport = tutupModalPreviewImport;
window.setImportPreviewProyekFilter = setImportPreviewProyekFilter;
window.setImportPreviewFilter = setImportPreviewFilter;
window.renderImportPreviewTable = renderImportPreviewTable;
window.konfirmasiApplyImportExcel = konfirmasiApplyImportExcel;
window.bukaRiwayatTransaksi = bukaRiwayatTransaksi;
window.tutupRiwayatTransaksi = tutupRiwayatTransaksi;
window.ubahHalamanRiwayat = ubahHalamanRiwayat;
window.kosongkanSemua = kosongkanSemua;
window.simpan = simpan;
window.bukaModalDetail = bukaModalDetail;
window.tutupModalDetail = tutupModalDetail;
window.tambahBarisDetail = tambahBarisDetail;
window.duplikatBarisDetail = duplikatBarisDetail;
window.submitDetailForm = submitDetailForm;
window.editDetailItem = editDetailItem;
window.cancelEditDetailForm = cancelEditDetailForm;
window.resetDetailForm = resetDetailForm;
window.updateDetailFormPreview = updateDetailFormPreview;
window.onNewDetailNoAkunInput = onNewDetailNoAkunInput;
window.setAkunFilterSearch = setAkunFilterSearch;
window.setAkunFilterMode = setAkunFilterMode;
window.updateDetailItem = updateDetailItem;
window.hitungTotalDetail = hitungTotalDetail;
window.hapusDetailItem = hapusDetailItem;
window.simpanDetailItem = simpanDetailItem;
window.pindahSatuItemKeAkun = pindahSatuItemKeAkun;
window.pindahSemuaItemKeAkun = pindahSemuaItemKeAkun;
window.bukaModalMoveDept = bukaModalMoveDept;
window.tutupModalMoveDept = tutupModalMoveDept;
window.onTargetMoveDeptChange = onTargetMoveDeptChange;
window.updateMoveDeptPreview = updateMoveDeptPreview;
window.toggleMoveDeptPasswordVisibility = toggleMoveDeptPasswordVisibility;
window.eksekusiMoveDept = eksekusiMoveDept;
window.bukaModalMoveAllDept = bukaModalMoveAllDept;
window.onTargetMoveAllDeptChange = onTargetMoveAllDeptChange;
window.renderMoveAllDeptAccountsPreview = renderMoveAllDeptAccountsPreview;
window.toggleAllMoveAllDeptAccounts = toggleAllMoveAllDeptAccounts;
window.updateMoveAllDeptPreview = updateMoveAllDeptPreview;
window.tutupModalMoveAllDept = tutupModalMoveAllDept;
window.eksekusiMoveAllDept = eksekusiMoveAllDept;
window.tutupModalPasswordMoveAll = tutupModalPasswordMoveAll;
window.toggleMoveAllPasswordVisibility = toggleMoveAllPasswordVisibility;
window.konfirmasiPasswordMoveAll = konfirmasiPasswordMoveAll;
window.resolveConfirmYesNo = resolveConfirmYesNo;
window.tutupHargaGlobal = closeHargaGlobal;
window.closeHargaGlobal = closeHargaGlobal;

// ---------- Backup All Data (.json) & Restore Data (.json) (Admin Role) ----------
let currentBackupRestoreTab = "backup";
let parsedRestoreBackupPayload = null;

function bukaModalBackupRestore(initialTab = "backup"){
  const modal = document.getElementById("modalBackupRestore");
  if(!modal) return;
  parsedRestoreBackupPayload = null;
  const fileInput = document.getElementById("inputRestoreJsonFile");
  if(fileInput) fileInput.value = "";
  const sumBox = document.getElementById("restoreFileSummaryBox");
  if(sumBox){ sumBox.style.display = "none"; sumBox.innerHTML = ""; }
  const pwInput = document.getElementById("inputBackupRestorePassword");
  if(pwInput){ pwInput.type = "password"; pwInput.value = ""; }
  const errEl = document.getElementById("errBackupRestore");
  if(errEl) errEl.textContent = "";

  switchBackupRestoreTab(initialTab === "restore" ? "restore" : "backup");
  modal.style.display = "block";
  modal.setAttribute("aria-hidden", "false");
  if(pwInput) setTimeout(()=>{ try{ pwInput.focus(); }catch(_e){} }, 40);
}

function tutupModalBackupRestore(){
  const modal = document.getElementById("modalBackupRestore");
  if(!modal) return;
  modal.style.display = "none";
  modal.setAttribute("aria-hidden", "true");
}

function switchBackupRestoreTab(tab){
  currentBackupRestoreTab = tab === "restore" ? "restore" : "backup";
  const btnBackup = document.getElementById("tabBtnBackupMode");
  const btnRestore = document.getElementById("tabBtnRestoreMode");
  const panelBackup = document.getElementById("panelBackupInfo");
  const panelRestore = document.getElementById("panelRestoreInfo");
  const btnSubmit = document.getElementById("btnSubmitBackupRestore");
  const errEl = document.getElementById("errBackupRestore");
  if(errEl) errEl.textContent = "";

  if(btnBackup) btnBackup.classList.toggle("active", currentBackupRestoreTab === "backup");
  if(btnRestore) btnRestore.classList.toggle("active", currentBackupRestoreTab === "restore");
  if(panelBackup) panelBackup.style.display = currentBackupRestoreTab === "backup" ? "block" : "none";
  if(panelRestore) panelRestore.style.display = currentBackupRestoreTab === "restore" ? "block" : "none";
  if(btnSubmit){
    btnSubmit.textContent = currentBackupRestoreTab === "backup"
      ? "💾 Download Backup (.json)"
      : "♻️ Konfirmasi & Restore Data";
    btnSubmit.className = currentBackupRestoreTab === "backup" ? "btn btn-primary" : "btn btn-amber";
  }
}

function toggleBackupRestorePasswordVisibility(){
  const inp = document.getElementById("inputBackupRestorePassword");
  if(!inp) return;
  inp.type = inp.type === "password" ? "text" : "password";
}

async function handleRestoreFilePreview(inputEl){
  const file = inputEl && inputEl.files && inputEl.files[0];
  const sumBox = document.getElementById("restoreFileSummaryBox");
  const errEl = document.getElementById("errBackupRestore");
  if(errEl) errEl.textContent = "";
  parsedRestoreBackupPayload = null;
  if(!file){
    if(sumBox) sumBox.style.display = "none";
    return;
  }
  try{
    const text = await file.text();
    const json = JSON.parse(text);
    const dataNode = (json && json.data && typeof json.data === "object") ? json.data : json;
    if(!dataNode || (!Array.isArray(dataNode.submissions) && !dataNode.settings)){
      throw new Error("File JSON tidak berisi data backup Budget 2027 yang valid.");
    }
    parsedRestoreBackupPayload = json;
    const subCount = Array.isArray(dataNode.submissions) ? dataNode.submissions.length : 0;
    const deptCount = Array.isArray(dataNode.settings && dataNode.settings.departemen) ? dataNode.settings.departemen.length : "-";
    const proyekCount = Array.isArray(dataNode.settings && dataNode.settings.proyek) ? dataNode.settings.proyek.length : "-";
    const createdAt = json.created_at ? new Date(json.created_at).toLocaleString("id-ID") : "-";
    if(sumBox){
      sumBox.style.display = "block";
      sumBox.innerHTML =
        `✅ <strong>File Backup Valid:</strong> ${escapeHtml(file.name)}<br>` +
        `&bull; Waktu Backup: <b>${escapeHtml(createdAt)}</b><br>` +
        `&bull; Isi Data: <b>${subCount}</b> Pengisian Kuesioner &bull; <b>${deptCount}</b> Departemen &bull; <b>${proyekCount}</b> Proyek`;
    }
  }catch(err){
    if(sumBox) sumBox.style.display = "none";
    if(errEl) errEl.textContent = "❌ " + err.message;
  }
}

async function eksekusiBackupRestore(){
  const pwInput = document.getElementById("inputBackupRestorePassword");
  const errEl = document.getElementById("errBackupRestore");
  const btnSubmit = document.getElementById("btnSubmitBackupRestore");
  const password = pwInput ? String(pwInput.value || "") : "";

  if(errEl) errEl.textContent = "";

  if(currentBackupRestoreTab === "backup"){
    if(btnSubmit) btnSubmit.disabled = true;
    try{
      const resp = await fetch("api/backup-all", {
        method: "POST",
        headers: { "Content-Type": "application/json" }
      });
      const res = await resp.json();
      if(!resp.ok || !res.ok) throw new Error(res.error || "Gagal mengambil data backup.");

      const jsonStr = JSON.stringify(res.backup, null, 2);
      const blob = new Blob([jsonStr], { type: "application/json;charset=utf-8" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = res.filename || `Backup_All_Data_Budget_2027_${new Date().toISOString().slice(0, 10)}.json`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      setTimeout(()=>URL.revokeObjectURL(url), 1500);

      tutupModalBackupRestore();
      showToast(`Backup berhasil di-download (${res.backup.summary.submissions_count} kuesioner).`, "success");
    }catch(err){
      if(errEl) errEl.textContent = "❌ " + err.message;
    }finally{
      if(btnSubmit) btnSubmit.disabled = false;
    }
  } else {
    if(!parsedRestoreBackupPayload){
      if(errEl) errEl.textContent = "❌ Pilih file backup (.json) yang valid terlebih dahulu.";
      return;
    }
    const modeSel = document.getElementById("selectRestoreDataMode");
    const mode = modeSel ? modeSel.value : "replace";
    if(btnSubmit) btnSubmit.disabled = true;
    try{
      const resp = await fetch("api/restore-all", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          password,
          mode,
          backup: parsedRestoreBackupPayload
        })
      });
      const res = await resp.json();
      if(!resp.ok || !res.ok) throw new Error(res.error || "Gagal memulihkan data.");

      tutupModalBackupRestore();
      showToast(`Restore berhasil: ${res.restored_submissions} pengisian kuesioner dipulihkan!`, "success");
      await refreshSettingsSilently();
      if(document.getElementById("departemen").value && document.getElementById("proyek").value){
        await loadSelectedSubmission();
      }
    }catch(err){
      if(errEl) errEl.textContent = "❌ " + err.message;
    }finally{
      if(btnSubmit) btnSubmit.disabled = false;
    }
  }
}

function getDeepLinkEditParams(){
  try{
    const rawSearch = (typeof window !== "undefined" && window.location && window.location.search)
      || (typeof location !== "undefined" && location.search) || "";
    if(!rawSearch) return null;
    const sp = new URLSearchParams(rawSearch);
    const dept = String(sp.get("dept") || "").trim();
    if(!dept) return null;
    return {
      dept,
      proyek: String(sp.get("proyek") || "").trim(),
      akun: String(sp.get("akun") || "").trim(),
      bid: String(sp.get("bid") || "").trim(),
      item: String(sp.get("item") || "").trim(),
      bulan: String(sp.get("bulan") || "").trim()
    };
  }catch(_e){
    return null;
  }
}

async function applyDeepLinkNavigationIfNeeded(overrideParams){
  const params = overrideParams || getDeepLinkEditParams();
  if(!params || !params.dept || !deptList.includes(params.dept)) return false;

  const deptSel = document.getElementById("departemen");
  const proyekSel = document.getElementById("proyek");
  if(!deptSel || !proyekSel) return false;

  deptSel.value = params.dept;
  deptSel.dispatchEvent(new Event("change"));

  if(!adminAuthorization){
    try{
      const cachedAuth = typeof sessionStorage !== "undefined" && sessionStorage.getItem("budget2027_admin_auth");
      if(cachedAuth) adminAuthorization = cachedAuth;
    }catch(_e){}
  }

  if(params.proyek){
    const hasOpt = Array.from(proyekSel.options || []).some(o => o.value === params.proyek);
    if(!hasOpt){
      const extraOpt = document.createElement("option");
      extraOpt.value = params.proyek;
      extraOpt.textContent = params.proyek;
      proyekSel.appendChild(extraOpt);
    }
    proyekSel.value = params.proyek;
    await loadSelectedSubmission({ preferServer: true });
  }

  if(params.akun){
    const akIdx = akunData.findIndex(a => String(a.nama || "").trim().toLowerCase() === params.akun.toLowerCase());
    if(akIdx >= 0){
      const namaAkun = akunData[akIdx].nama;
      const items = detailItemsMap[namaAkun] || [];
      let matchedIdx = -1;
      if(params.bid && params.bid !== "-"){
        matchedIdx = items.findIndex(di => {
          if(di.budget_id === params.bid) return true;
          return di._monthly_ids && Object.values(di._monthly_ids).includes(params.bid);
        });
      }
      if(matchedIdx < 0 && params.item){
        const lowItem = params.item.toLowerCase();
        const lowBulan = String(params.bulan || "").toLowerCase();
        matchedIdx = items.findIndex(di =>
          String(di.nama || "").trim().toLowerCase() === lowItem &&
          (!lowBulan || di.bulan === lowBulan || di.bulan === "setiap_bulan")
        );
        if(matchedIdx < 0){
          matchedIdx = items.findIndex(di => String(di.nama || "").trim().toLowerCase() === lowItem);
        }
      }
      const notice = matchedIdx >= 0
        ? `✏️ Siap mengedit item "${items[matchedIdx].nama}" (${params.dept}${params.proyek ? " — " + params.proyek : ""}). Ubah di form atas lalu klik Simpan!`
        : `📑 Membuka rincian akun "${namaAkun}" (${params.dept}${params.proyek ? " — " + params.proyek : ""}).`;
      bukaModalDetail(akIdx, notice);
      if(matchedIdx >= 0){
        editDetailItem(matchedIdx);
        showToast(`✏️ Form Edit Item "${items[matchedIdx].nama}" otomatis dibuka dari Admin`, "info", 4200);
      } else {
        showToast(`📑 Detail Akun "${namaAkun}" dibuka dari Admin`, "info", 3800);
      }
      return true;
    }
  }
  return false;
}

window.bukaModalBackupRestore = bukaModalBackupRestore;
window.tutupModalBackupRestore = tutupModalBackupRestore;
window.switchBackupRestoreTab = switchBackupRestoreTab;
window.toggleBackupRestorePasswordVisibility = toggleBackupRestorePasswordVisibility;
window.handleRestoreFilePreview = handleRestoreFilePreview;
window.eksekusiBackupRestore = eksekusiBackupRestore;
window.getDeepLinkEditParams = getDeepLinkEditParams;
window.applyDeepLinkNavigationIfNeeded = applyDeepLinkNavigationIfNeeded;

async function checkForServerUpdatesSilently(){
  try{
    const accessHeaders = adminAuthorization ? { Authorization: adminAuthorization } : undefined;
    const accessResp = await fetch("api/kuesioner/access-status", { cache: "no-store", headers: accessHeaders }).then(r=>r.ok ? r.json() : null).catch(()=>null);
    if(accessResp){
      applyKuesionerClosedUiState(accessResp);
      if(accessResp.closed && !accessResp.admin_unlocked) return false;
      if(!kuesionerFormInitialized) initializeKuesionerWorkspaceIfReady();
    }
  }catch(_e){}
  if(hasUnsavedChanges || autoSaveInProgress || akunIndexEditing !== null) return false;
  const dept = (document.getElementById("departemen") || {}).value ? String(document.getElementById("departemen").value).trim() : "";
  const proyek = (document.getElementById("proyek") || {}).value ? String(document.getElementById("proyek").value).trim() : "";
  if(!dept || !proyek) return false;
  if(securityEnabled && !adminAuthorization) return false;
  try{
    const query = new URLSearchParams({ departemen: dept, proyek: proyek });
    const opts = { cache: "no-store" };
    if(adminAuthorization) opts.headers = { Authorization: adminAuthorization };
    const r = await fetch("api/submission?" + query.toString(), opts);
    if(!r.ok) return false;
    const res = await r.json();
    if(!res || !res.found || !res.submission) return false;
    const nextStamp = String(res.submission.updated_at || res.submission.timestamp || "");
    if(nextStamp && nextStamp !== lastLoadedServerUpdatedAt){
      await refreshSettingsSilently();
      applyServerSubmissionSnapshotToClient(res.submission);
      document.getElementById("nama_pengisi").value = res.submission.nama_pengisi || "";
      document.getElementById("email").value = res.submission.email || "";
      document.getElementById("catatan").value = res.submission.catatan || "";
      hasUnsavedChanges = false;
      saveLocalDraft(false);
      setAutoSaveStatus("🟢 Data diperbarui otomatis dari server pukul " + fmtTimeClock(), true);
      return true;
    }
  }catch(_e){}
  return false;
}

try{
  if(syncBroadcastChannel){
    syncBroadcastChannel.addEventListener("message", ev => {
      if(ev && ev.data && ev.data.source === "admin"){
        checkForServerUpdatesSilently();
      }
    });
  }
  window.addEventListener("storage", ev => {
    if(ev && ev.key === SYNC_EVENT_KEY && ev.newValue){
      try{
        const msg = JSON.parse(ev.newValue);
        if(msg && msg.source === "admin") checkForServerUpdatesSilently();
      }catch(_e){}
    }
  });
  document.addEventListener("visibilitychange", () => {
    if(document.visibilityState !== "hidden") checkForServerUpdatesSilently();
  });
}catch(_e){}
