const MONTH_KEYS = ["jan","feb","mar","apr","mei","jun","jul","ags","sep","okt","nov","des"];
const MONTH_LABELS = ["Januari","Februari","Maret","April","Mei","Juni","Juli","Agustus","September","Oktober","November","Desember"];
const MONTH_SHORT = ["Jan","Feb","Mar","Apr","Mei","Jun","Jul","Ags","Sep","Okt","Nov","Des"];

function getAdminMonthNumberStr(bulanVal){
  const s = String(bulanVal || "").trim();
  if(s === "setiap_bulan") return "01–12";
  const idx = MONTH_KEYS.indexOf(s.toLowerCase());
  if(idx >= 0) return String(idx + 1).padStart(2, "0");
  if(/^(0[1-9]|1[0-2])$/.test(s)) return s;
  const num = Number(s);
  if(Number.isInteger(num) && num >= 1 && num <= 12) return String(num).padStart(2, "0");
  return s || "01";
}

let summary = {};
let submissions = [];
let allAkunList = [];
let deptAkunMap = {};
let glMaster = { accounts: [], pihak_list: [], tipe_akun_list: ["Harga Pokok Penjualan", "Beban", "Beban lain-lain", "Pendapatan lain"], tipe_pihak_list: ["Pemasok", "Pelanggan", "Internal / Karyawan", "Lainnya"] };
let glAccountMap = {};
let glByNoAkun = {};
let pihakTipeMap = {};
let filteredAkunList = [];
let selectedAkun = null;
let chartBulan = null;
let chartAkun = null;
let chartDept = null;
let chartProyek = null;
let adminAuthorization = "";
let adminSecurityEnabled = false;
let adminSyncInProgress = false;
let lastAdminSyncAt = 0;
let activeDetailRingkasanContext = null;
const ADMIN_SYNC_EVENT_KEY = "budget2027_last_sync_event";

function computeAdminDetailLineTotal(di){
  if(!di || typeof di !== "object") return 0;
  const qty = Number(di.qty) || 0;
  const harga = Number(di.harga) || 0;
  if(harga > 0 || (qty > 0 && (Number(di.total) || 0) === 0)) return qty * harga;
  if(qty === 0 && harga === 0) return Number(di.total) || 0;
  return qty * harga;
}

function broadcastAdminSyncEvent(action, info){
  const payload = Object.assign({
    ts: Date.now(),
    nonce: Math.random().toString(36).slice(2, 8),
    source: "admin",
    action: action || "update"
  }, info || {});
  try{
    if(typeof BroadcastChannel === "function"){
      const ch = new BroadcastChannel("budget2027_sync");
      ch.postMessage(payload);
      ch.close();
    }
  }catch(_e){}
  try{
    localStorage.setItem(ADMIN_SYNC_EVENT_KEY, JSON.stringify(payload));
  }catch(_e){}
}

function showAdminToast(msg, type){
  const c = document.getElementById("toastContainer");
  if(!c) return;
  const el = document.createElement("div");
  el.className = "toast toast-" + (type || "info");
  el.textContent = msg;
  c.appendChild(el);
  setTimeout(()=>{ el.remove(); }, 3600);
}

function rebuildAdminGlIndexes(){
  glAccountMap = {};
  glByNoAkun = {};
  pihakTipeMap = {};
  (glMaster.accounts || []).forEach(acc => {
    glAccountMap[acc.nama] = acc;
    if(acc.no_akun && !glByNoAkun[acc.no_akun]) glByNoAkun[acc.no_akun] = acc;
  });
  (glMaster.pihak_list || []).forEach(p => {
    if(p.nama) pihakTipeMap[p.nama.trim().toLowerCase()] = p.tipe || "Pemasok";
  });
  const dlP = document.getElementById("adminDatalistPemasok");
  if(dlP){
    dlP.innerHTML = (glMaster.pihak_list || [])
      .map(p => `<option value="${escapeHtml(p.nama)}">${escapeHtml(p.tipe || "Pemasok")}</option>`)
      .join("");
  }
  const dlN = document.getElementById("adminDatalistGlNoAkun");
  if(dlN){
    dlN.innerHTML = (glMaster.accounts || [])
      .filter(a => a.no_akun)
      .map(a => `<option value="${escapeHtml(a.no_akun)}">${escapeHtml(a.nama)} (${escapeHtml(a.tipe_akun || "")})</option>`)
      .join("");
  }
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

function getAdminDeptSpecificTipeAkun(namaAkun, departemen, fallbackTipe){
  const dpt = String(departemen || "").trim();
  if(isBiayaPeralatanKerjaAccount(namaAkun) && dpt){
    return isServiceOrProduksiDept(dpt) ? "Harga Pokok Penjualan" : "Beban";
  }
  return fallbackTipe;
}

function getAdminGlForAccount(namaAkun, departemen){
  const dpt = String(departemen || "").trim();
  const g = glAccountMap[namaAkun];
  if(g) return { no_akun: g.no_akun || "", tipe_akun: getAdminDeptSpecificTipeAkun(namaAkun, dpt, g.tipe_akun || "") };
  const a = (allAkunList || []).find(x => x.nama === namaAkun);
  if(a) return { no_akun: a.no_akun || "", tipe_akun: getAdminDeptSpecificTipeAkun(namaAkun, dpt, a.tipe_akun || "") };
  return { no_akun: "", tipe_akun: getAdminDeptSpecificTipeAkun(namaAkun, dpt, "") };
}

function getTipeAkunBadgeClass(tipe){
  const t = String(tipe || "").toLowerCase();
  if(t.includes("pokok")) return "tipe-hpp";
  if(t.includes("pendapatan")) return "tipe-pendapatan";
  if(t.includes("lain")) return "tipe-beban-lain";
  return "tipe-beban";
}

function renderGlBadgesHtml(noAkun, tipeAkun){
  const n = String(noAkun || "").trim();
  const t = String(tipeAkun || "").trim();
  const noHtml = n
    ? `<span class="gl-code-badge" title="No. Akun GL">${escapeHtml(n)}</span>`
    : `<span class="gl-missing-badge" title="Belum ada No. Akun GL">Tanpa No. Akun</span>`;
  const tipeHtml = t
    ? t.split(/\s*\/\s*/).filter(Boolean).map(tp => `<span class="tipe-akun-badge ${getTipeAkunBadgeClass(tp)}">${escapeHtml(tp)}</span>`).join("")
    : "";
  return `<div class="gl-meta-row">${noHtml}${tipeHtml}</div>`;
}

function fmtRp(n){
  n = Math.round(Number(n)||0);
  return n.toLocaleString("id-ID");
}
function parseRp(s){
  const n = parseFloat(String(s).replace(/[^0-9.,-]/g,"").replace(",","."));
  return isNaN(n)?0:n;
}
function fmtTanggal(iso){
  if(!iso) return "-";
  const d = new Date(iso);
  return d.toLocaleDateString("id-ID",{day:"2-digit",month:"2-digit",year:"numeric",hour:"2-digit",minute:"2-digit"});
}
function createAdminAuthorization(password){
  const bytes = new TextEncoder().encode("admin:" + password);
  let binary = "";
  bytes.forEach(b=>{ binary += String.fromCharCode(b); });
  return "Basic " + btoa(binary);
}
async function fetchWithAdminAuth(url, options){
  const opts = Object.assign({ cache: "no-store" }, options || {});
  opts.headers = Object.assign({}, opts.headers || {});
  let response = await fetch(url, opts);
  if(response.status === 401){
    window.location.href = "/login.html?next=" + encodeURIComponent(window.location.pathname + window.location.search);
    throw new Error("Sesi login berakhir. Mengalihkan ke login...");
  }
  const data = await response.json();
  if(!response.ok) throw new Error(data.error || "Permintaan gagal.");
  return data;
}

function buildKuesionerEditUrl(opts){
  const o = opts || {};
  const params = new URLSearchParams();
  if(o.dept) params.set("dept", String(o.dept).trim());
  if(o.proyek && o.proyek !== "-") params.set("proyek", String(o.proyek).trim());
  if(o.akun) params.set("akun", String(o.akun).trim());
  if(o.bid && o.bid !== "-") params.set("bid", String(o.bid).trim());
  if(o.item) params.set("item", String(o.item).trim());
  if(o.bulan) params.set("bulan", String(o.bulan).trim());
  return "index.html?" + params.toString();
}

function bukaEditDiKuesionerTab(opts){
  try{
    if(adminAuthorization && typeof sessionStorage !== "undefined"){
      sessionStorage.setItem("budget2027_admin_auth", adminAuthorization);
    }
  }catch(_e){}
  const url = buildKuesionerEditUrl(opts);
  if(typeof window !== "undefined" && typeof window.open === "function"){
    window.open(url, "_blank");
  }
  return url;
}

function bukaEditDiKuesionerEncoded(encodedPayload){
  try{
    const opts = JSON.parse(decodeURIComponent(String(encodedPayload || "")));
    return bukaEditDiKuesionerTab(opts);
  }catch(_e){
    return "";
  }
}

// Muat data (sequential agar prompt password cukup 1x jika admin password aktif)
async function fetchAndApplyAdminData(opts){
  const o = opts && typeof opts === "object" ? opts : {};
  const silent = !!o.silent;
  if(silent && adminSyncInProgress) return false;
  if(silent && adminSecurityEnabled && !adminAuthorization){
    try{
      const cached = typeof sessionStorage !== "undefined" && sessionStorage.getItem("budget2027_admin_auth");
      if(cached) adminAuthorization = cached;
    }catch(_e){}
    if(!adminAuthorization) return false;
  }
  adminSyncInProgress = true;
  try{
    const s = await fetchWithAdminAuth("/api/summary");
    const sub = await fetchWithAdminAuth("/api/submissions");
    try{
      const [akunResp, settingsResp, glResp, secResp] = await Promise.all([
        fetch("/api/akun", { cache: "no-store" }).then(r=>r.json()),
        fetch("/api/settings", { cache: "no-store" }).then(r=>r.json()),
        fetch("/api/gl-master", { cache: "no-store" }).then(r=>r.ok ? r.json() : null).catch(()=>null),
        fetch("/api/security", { cache: "no-store" }).then(r=>r.ok ? r.json() : null).catch(()=>null)
      ]);
      if(Array.isArray(akunResp)) allAkunList = akunResp;
      if(settingsResp && typeof settingsResp === "object"){
        adminSettings = settingsResp;
        deptAkunMap = settingsResp.dept_akun_map || {};
      }
      if(glResp && Array.isArray(glResp.accounts)){
        glMaster = glResp;
      }
      if(secResp && typeof secResp.password_enabled === "boolean"){
        adminSecurityEnabled = secResp.password_enabled;
      }
      rebuildAdminGlIndexes();
    }catch(_e){}
    summary = s;
    submissions = Array.isArray(sub) ? sub : [];
    lastAdminSyncAt = Date.now();
    if(o.initial){
      initFilter();
    } else {
      refreshAdminFilterDropdowns();
    }
    renderKPI();
    renderTabelSubmission();
    renderTabelBulan();
    renderTabelAkun();
    drawCharts();

    const showModal = document.getElementById("modalShowSubmission");
    if(showModal && showModal.style.display === "block" && currentShowSubmissionId){
      const updatedSub = submissions.find(x => x.id === currentShowSubmissionId);
      if(updatedSub) bukaShowData(updatedSub);
      else tutupShowData();
    }
    const detailModal = document.getElementById("modalDetailRingkasan");
    if(detailModal && detailModal.style.display === "block" && activeDetailRingkasanContext){
      if(activeDetailRingkasanContext.type === "akun"){
        const byAkun = buildFilteredAkunMap();
        const refreshedAcc = byAkun[activeDetailRingkasanContext.akunNama];
        if(refreshedAcc) bukaDetailAkun(refreshedAcc, activeDetailRingkasanContext.monthIdx);
      } else if(activeDetailRingkasanContext.type === "bulan"){
        bukaDetailBulan(activeDetailRingkasanContext.monthIdx);
      } else if(activeDetailRingkasanContext.type === "kpi"){
        bukaDetailKpi(activeDetailRingkasanContext.kpiKey);
      }
    }
    return true;
  }finally{
    adminSyncInProgress = false;
  }
}

(async function loadAdminData(){
  try{
    await fetchAndApplyAdminData({ initial: true, silent: false });
  }catch(err){
    console.error(err);
    document.getElementById("kpi").innerHTML = '<span class="err-msg">Gagal memuat ringkasan: '+escapeHtml(err.message)+'</span>';
  }
})();

try{
  if(typeof BroadcastChannel === "function"){
    const adminSyncChannel = new BroadcastChannel("budget2027_sync");
    adminSyncChannel.addEventListener("message", ev => {
      if(ev && ev.data && ev.data.source === "kuesioner"){
        fetchAndApplyAdminData({ silent: true }).catch(()=>{});
      }
    });
  }
  window.addEventListener("storage", ev => {
    if(ev && ev.key === ADMIN_SYNC_EVENT_KEY && ev.newValue){
      fetchAndApplyAdminData({ silent: true }).catch(()=>{});
    }
  });
  const handleAdminResumeSync = () => {
    if(document.visibilityState === "hidden") return;
    if(Date.now() - lastAdminSyncAt < 1800) return;
    fetchAndApplyAdminData({ silent: true }).catch(()=>{});
  };
  document.addEventListener("visibilitychange", handleAdminResumeSync);
  window.addEventListener("focus", handleAdminResumeSync);
}catch(_e){}

function refreshAdminFilterDropdowns(){
  const fDept = document.getElementById("fDept");
  const fProyek = document.getElementById("fProyek");
  if(!fDept || !fProyek) return;
  const curDept = fDept.value;
  const curProyek = fProyek.value;
  const rawDepts = [...new Set(submissions.map(s=>s.departemen).filter(Boolean))].sort();
  const effDepts = [...new Set(rawDepts.map(d => getEffectiveAdminDept(d)).filter(Boolean))].sort();
  const proyeks = [...new Set(submissions.map(s=>s.proyek).filter(Boolean))].sort();
  fDept.innerHTML = '<option value="">Semua</option>';
  effDepts.forEach(d=>{
    const o = document.createElement("option");
    o.value = d;
    const rawMembers = rawDepts.filter(rd => getEffectiveAdminDept(rd).toLowerCase() === d.toLowerCase());
    if(rawMembers.length > 1 || (rawMembers.length === 1 && rawMembers[0] !== d)){
      o.textContent = `${d} (Gabungan: ${rawMembers.join(", ")})`;
    } else {
      o.textContent = d;
    }
    fDept.appendChild(o);
  });
  const aliasedRawDepts = rawDepts.filter(rd => !effDepts.includes(rd));
  if(aliasedRawDepts.length > 0){
    const og = document.createElement("optgroup");
    og.label = "Sub-Departemen Kuesioner Asal";
    aliasedRawDepts.forEach(rd => {
      const o = document.createElement("option");
      o.value = rd;
      o.textContent = `${rd} (→ ${getEffectiveAdminDept(rd)})`;
      og.appendChild(o);
    });
    fDept.appendChild(og);
  }
  fProyek.innerHTML = '<option value="">Semua</option>';
  proyeks.forEach(p=>{
    const o=document.createElement("option"); o.value=p; o.textContent=p; fProyek.appendChild(o);
  });
  if(curDept && (effDepts.includes(curDept) || rawDepts.includes(curDept))) fDept.value = curDept;
  if(curProyek && proyeks.includes(curProyek)) fProyek.value = curProyek;
}

function initFilter(){
  const fDept = document.getElementById("fDept");
  const fProyek = document.getElementById("fProyek");
  refreshAdminFilterDropdowns();
  fDept.addEventListener("change", ()=>{ renderTabelSubmission(); renderTabelAkun(); renderTabelBulan(); renderKPI(); drawCharts(); });
  fProyek.addEventListener("change", ()=>{ renderTabelSubmission(); renderTabelAkun(); renderTabelBulan(); renderKPI(); drawCharts(); });
}

function onSearchFilterChange(){
  renderTabelSubmission();
  renderTabelAkun();
  renderTabelBulan();
  renderKPI();
  drawCharts();
}

function resetAdminFilters(){
  document.getElementById("fDept").value = "";
  document.getElementById("fProyek").value = "";
  const searchEl = document.getElementById("fSearchSubmission");
  if(searchEl) searchEl.value = "";
  onSearchFilterChange();
}

function getEffectiveAdminDept(rawDept){
  const d = String(rawDept || "").replace(/\s+/g, " ").trim();
  if(!d) return "";
  const map = (adminSettings && adminSettings.dept_alias_map && typeof adminSettings.dept_alias_map === "object")
    ? adminSettings.dept_alias_map
    : {};
  if(map[d]) return String(map[d]).trim();
  const low = d.toLowerCase();
  const keys = Object.keys(map);
  for(let i = 0; i < keys.length; i++){
    const k = keys[i];
    if(k.toLowerCase() === low && map[k]) return String(map[k]).trim();
  }
  return d;
}

function renderAdminDeptLabelHtml(rawDept){
  const raw = String(rawDept || "-").trim() || "-";
  const eff = getEffectiveAdminDept(raw) || raw;
  if(eff.toLowerCase() !== raw.toLowerCase()){
    return `<strong>${escapeHtml(eff)}</strong> <span class="badge-count-pill" style="font-size:.69rem;background:#e0f2fe;color:#0369a1;" title="Departemen asal di Kuesioner: ${escapeHtml(raw)}">${escapeHtml(raw)}</span>`;
  }
  return escapeHtml(raw);
}

function getFiltered(){
  const d = document.getElementById("fDept").value;
  const p = document.getElementById("fProyek").value;
  const qEl = document.getElementById("fSearchSubmission");
  const q = qEl ? String(qEl.value || "").trim().toLowerCase() : "";
  return submissions.filter(s=>{
    const effDept = getEffectiveAdminDept(s.departemen);
    const okDept = !d || s.departemen === d || effDept === d;
    const okProyek = !p || s.proyek===p;
    if(!okDept || !okProyek) return false;
    if(!q) return true;
    const itemAkuns = (s.items || []).filter(it=>!it.skipped).map(it=>it.akun + " " + (it.no_akun || "")).join(" ");
    const hay = [s.departemen, effDept, s.proyek, s.nama_pengisi, itemAkuns].join(" ").toLowerCase();
    return hay.includes(q);
  });
}

let adminSettings = { asset_threshold: 5000000, depreciation_years: 5 };

function getAdminAssetThreshold(){
  const v = Number(adminSettings && adminSettings.asset_threshold);
  return Number.isFinite(v) && v >= 0 ? v : 5000000;
}

function getAdminDepYears(){
  const v = Number(adminSettings && adminSettings.depreciation_years);
  return Number.isFinite(v) && v > 0 ? v : 5;
}

function isAdminAssetTrackedAccount(akunName){
  const low = String(akunName || "").trim().toLowerCase();
  return low === "biaya peralatan kerja" || low === "biaya perlengkapan kantor";
}

function getAdminAssetIdentity(akunName, unitPrice){
  if(!isAdminAssetTrackedAccount(akunName)) return "";
  return (Number(unitPrice) || 0) >= getAdminAssetThreshold() ? "Asset" : "Non Asset";
}

function allocateIntegerShares(items, targetTotal, weightFn){
  if(!Array.isArray(items) || items.length === 0) return [];
  const totalWeight = items.reduce((s, x) => s + (Number(weightFn(x)) || 0), 0);
  if(totalWeight <= 0 || targetTotal <= 0) return items.map(() => 0);
  const exacts = items.map((x, idx) => {
    const exact = (targetTotal * (Number(weightFn(x)) || 0)) / totalWeight;
    const floor = Math.floor(exact);
    return { idx, floor, rem: exact - floor };
  });
  let residual = targetTotal - exacts.reduce((s, e) => s + e.floor, 0);
  exacts.slice().sort((a, b) => b.rem - a.rem).forEach(e => {
    if(residual > 0){
      exacts[e.idx].floor += 1;
      residual--;
    }
  });
  return exacts.map(e => e.floor);
}

function computeAdminAssetDepreciation(list){
  const threshold = getAdminAssetThreshold();
  const depYears = getAdminDepYears();
  const makeBucket = (sourceAkun, depAkun, depNoAkun, depTipeAkun) => ({
    source_akun: sourceAkun,
    dep_akun: depAkun,
    dep_no_akun: depNoAkun,
    dep_tipe_akun: depTipeAkun,
    asset_total: 0,
    non_asset_total: 0,
    asset_count: 0,
    non_asset_count: 0,
    monthly_dep: 0,
    annual_dep: 0,
    asset_sources: [],
    sub_map: {}
  });
  const buckets = {
    peralatan_kerja: makeBucket("Biaya Peralatan Kerja", "Depresiasi Biaya Peralatan Kerja", "6000,18,03", "Beban"),
    perlengkapan_kantor: makeBucket("Biaya Perlengkapan Kantor", "Depresiasi Perlengkapan Kantor", "6000,18,04", "Beban")
  };

  (list || []).forEach(s => {
    (s.items || []).forEach(it => {
      if(it.skipped) return;
      const low = String(it.akun || "").trim().toLowerCase();
      const k = low === "biaya peralatan kerja" ? "peralatan_kerja" : (low === "biaya perlengkapan kantor" ? "perlengkapan_kantor" : "");
      if(!k) return;
      const b = buckets[k];
      const subKey = `${s.departemen || "-"}||${s.proyek || "-"}||${s.nama_pengisi || "-"}`;
      const ensureSub = () => {
        if(!b.sub_map[subKey]){
          b.sub_map[subKey] = {
            departemen: s.departemen || "-",
            proyek: s.proyek || "-",
            nama_pengisi: s.nama_pengisi || "-",
            asset_total: 0,
            asset_count: 0
          };
        }
        return b.sub_map[subKey];
      };

      const details = Array.isArray(it.detail_items) ? it.detail_items : [];
      if(details.length > 0){
        details.forEach(di => {
          const qty = Number(di.qty) || 0;
          const harga = Number(di.harga) || 0;
          const mult = di.bulan === "setiap_bulan" ? 12 : 1;
          const lineAnnual = computeAdminDetailLineTotal(di) * mult;
          if(!String(di.nama || "").trim() && lineAnnual === 0) return;
          if(harga >= threshold){
            b.asset_total += lineAnnual;
            b.asset_count++;
            const subBucket = ensureSub();
            subBucket.asset_total += lineAnnual;
            subBucket.asset_count++;
            b.asset_sources.push({
              budget_id: di.budget_id || "-",
              no_sumber: di.no_sumber || "",
              departemen: s.departemen || "-",
              proyek: s.proyek || "-",
              nama_pengisi: s.nama_pengisi || "-",
              nama_pihak: di.nama_pihak || "-",
              nama: di.nama || it.akun,
              keterangan: di.keterangan || "",
              bulan: di.bulan || "jan",
              qty,
              satuan: di.satuan || "Unit",
              harga,
              asset_annual_total: lineAnnual
            });
          } else {
            b.non_asset_total += lineAnnual;
            b.non_asset_count++;
          }
        });
      } else if(Number(it.total) > 0){
        MONTH_KEYS.forEach(mk => {
          const v = Number(it[mk]) || 0;
          if(v <= 0) return;
          if(v >= threshold){
            b.asset_total += v;
            b.asset_count++;
            const subBucket = ensureSub();
            subBucket.asset_total += v;
            subBucket.asset_count++;
            b.asset_sources.push({
              departemen: s.departemen || "-",
              proyek: s.proyek || "-",
              nama_pengisi: s.nama_pengisi || "-",
              nama_pihak: "-",
              nama: it.akun,
              keterangan: "Input langsung bulan " + mk.toUpperCase(),
              bulan: mk,
              qty: 1,
              satuan: "PAKET",
              harga: v,
              asset_annual_total: v
            });
          } else {
            b.non_asset_total += v;
            b.non_asset_count++;
          }
        });
      }
    });
  });

  const depAccounts = [buckets.peralatan_kerja, buckets.perlengkapan_kantor].map(b => {
    b.monthly_dep = b.asset_total > 0 ? Math.round(b.asset_total / (depYears * 12)) : 0;
    b.annual_dep = b.monthly_dep * 12;
    const gl = getAdminGlForAccount(b.dep_akun);
    const no_akun = gl.no_akun || b.dep_no_akun;
    const tipe_akun = gl.tipe_akun || b.dep_tipe_akun;
    const monthly = MONTH_KEYS.map(() => b.monthly_dep);

    const subEntries = Object.values(b.sub_map);
    const subMonthlyShares = allocateIntegerShares(subEntries, b.monthly_dep, x => x.asset_total);
    const submissions = subEntries.map((sb, idx) => {
      const mDep = subMonthlyShares[idx] || 0;
      return {
        departemen: sb.departemen,
        proyek: sb.proyek,
        nama_pengisi: `${sb.nama_pengisi} (${sb.asset_count} item Asset: Rp ${fmtRp(sb.asset_total)})`,
        monthly: MONTH_KEYS.map(() => mDep),
        total: mDep * 12
      };
    });

    const itemMonthlyShares = allocateIntegerShares(b.asset_sources, b.monthly_dep, x => x.asset_annual_total);
    const enrichedSources = b.asset_sources.map((src, idx) => {
      const mDep = itemMonthlyShares[idx] || 0;
      return Object.assign({}, src, {
        dep_monthly: mDep,
        dep_annual: mDep * 12
      });
    });

    const detail_items = enrichedSources.map(src => {
      const jadStr = src.bulan === "setiap_bulan"
        ? "Setiap Bln"
        : (MONTH_LABELS[MONTH_KEYS.indexOf(src.bulan)] || src.bulan);
      const specText = [
        src.keterangan ? src.keterangan : "",
        `Asset Rp ${fmtRp(src.asset_annual_total)} (${src.qty.toLocaleString("id-ID")} ${src.satuan} @ Rp ${fmtRp(src.harga)} [${jadStr}]) ÷ ${depYears} thn ÷ 12 bln`
      ].filter(Boolean).join(" • ");
      const depCodePrefix = b.source_akun.toLowerCase().includes("peralatan") ? "DEP-PK" : "DEP-PL";
      return {
        budget_id: src.budget_id || depCodePrefix,
        no_sumber: src.no_sumber || "",
        _departemen: src.departemen,
        _proyek: src.proyek,
        nama_pihak: src.nama_pihak || "-",
        no_akun,
        tipe_akun,
        asset_type: "Depresiasi Otomatis",
        nama: src.nama,
        keterangan: specText,
        qty: 1,
        satuan: "BULAN",
        harga: src.dep_monthly,
        bulan: "setiap_bulan",
        total: src.dep_monthly
      };
    });

    return {
      nama: b.dep_akun,
      source_akun: b.source_akun,
      kategori: "Depresiasi Asset (Otomatis)",
      no_akun,
      tipe_akun,
      is_auto_depreciation: true,
      asset_basis: b.asset_total,
      depreciation_years: depYears,
      asset_threshold: threshold,
      monthly,
      total: b.annual_dep,
      count: b.asset_count,
      submissions,
      detail_items,
      asset_sources: enrichedSources
    };
  });

  return {
    threshold,
    depYears,
    peralatan_kerja: buckets.peralatan_kerja,
    perlengkapan_kantor: buckets.perlengkapan_kantor,
    total_asset: buckets.peralatan_kerja.asset_total + buckets.perlengkapan_kantor.asset_total,
    total_non_asset: buckets.peralatan_kerja.non_asset_total + buckets.perlengkapan_kantor.non_asset_total,
    total_dep_monthly: buckets.peralatan_kerja.monthly_dep + buckets.perlengkapan_kantor.monthly_dep,
    total_dep_annual: buckets.peralatan_kerja.annual_dep + buckets.perlengkapan_kantor.annual_dep,
    depAccounts
  };
}

function renderKPI(){
  const list = getFiltered();
  let purchaseTotal = 0;
  let totalItems = 0;
  let totalDetailRows = 0;
  let detailWithGl = 0;
  const byMonth = MONTH_KEYS.map(()=>0);
  list.forEach(s=>{
    s.items.forEach(it=>{
      if(it.skipped) return;
      purchaseTotal += it.total;
      totalItems++;
      MONTH_KEYS.forEach((k,i)=>{ byMonth[i]+=it[k]; });
      (it.detail_items || []).forEach(di => {
        totalDetailRows++;
        if(di.no_akun && di.tipe_akun) detailWithGl++;
      });
    });
  });

  const assetDep = computeAdminAssetDepreciation(list);
  const totalAssetCount = (assetDep.peralatan_kerja.asset_count || 0) + (assetDep.perlengkapan_kantor.asset_count || 0);
  const grandTotalWithDep = purchaseTotal + assetDep.total_dep_annual;

  const kpiEl = document.getElementById("kpi");
  kpiEl.innerHTML = `
    <div class="box kpi-clickable" data-kpi="submissions" role="button" tabindex="0" title="Klik untuk melihat daftar pengisian kuesioner">
      <div class="v">${list.length}</div>
      <div class="l">Pengisian Kuesioner</div>
      <div class="kpi-hint">🔍 Klik untuk detail</div>
    </div>
    <div class="box kpi-clickable" data-kpi="purchase" role="button" tabindex="0" title="Klik untuk melihat rincian belanja item & jasa">
      <div class="v">Rp ${fmtRp(purchaseTotal)}</div>
      <div class="l">Belanja Item &amp; Jasa</div>
      <div class="kpi-hint">🔍 Klik untuk detail</div>
    </div>
    <div class="box kpi-clickable" data-kpi="asset" role="button" tabindex="0" style="border-top-color:#0284c7;" title="Klik untuk melihat daftar item Asset yang dibeli">
      <div class="v" style="color:#0369a1;">Rp ${fmtRp(assetDep.total_asset)}</div>
      <div class="l">Total Asset yang Dibeli (${totalAssetCount} item)</div>
      <div class="kpi-hint">🔍 Klik untuk detail</div>
    </div>
    <div class="box kpi-clickable" data-kpi="depreciation" role="button" tabindex="0" style="border-top-color:#7c3aed;" title="Klik untuk melihat rincian depresiasi otomatis">
      <div class="v" style="color:#d97706;">Rp ${fmtRp(assetDep.total_dep_annual)}</div>
      <div class="l">Depresiasi Otomatis / Thn (${assetDep.depYears} Thn)</div>
      <div class="kpi-hint">🔍 Klik untuk detail</div>
    </div>
    <div class="box kpi-clickable" data-kpi="grand_total" role="button" tabindex="0" style="border-top-color:#059669;" title="Klik untuk melihat rekapitulasi Total Ringkasan (+ Depresiasi)">
      <div class="v" style="color:#dc2626;">Rp ${fmtRp(grandTotalWithDep)}</div>
      <div class="l">Total Ringkasan (+ Depresiasi)</div>
      <div class="kpi-hint">🔍 Klik untuk detail</div>
    </div>
    <div class="box kpi-clickable" data-kpi="gl_progress" role="button" tabindex="0" title="Klik untuk melihat status kelengkapan No. & Tipe GL">
      <div class="v" style="color:#2563eb;">${detailWithGl} / ${totalDetailRows}</div>
      <div class="l">Item Terisi No. &amp; Tipe GL</div>
      <div class="kpi-hint">🔍 Klik untuk detail</div>
    </div>
  `;
  kpiEl.querySelectorAll(".kpi-clickable[data-kpi]").forEach(box => {
    const key = box.getAttribute("data-kpi");
    box.addEventListener("click", () => bukaDetailKpi(key));
    box.addEventListener("keydown", e => {
      if(e.key === "Enter" || e.key === " "){
        e.preventDefault();
        bukaDetailKpi(key);
      }
    });
  });

  const bannerEl = document.getElementById("assetDepBanner");
  if(bannerEl){
    bannerEl.innerHTML = `
      <div style="display:flex; flex-wrap:wrap; justify-content:space-between; align-items:center; gap:8px;">
        <div>
          <strong style="color:#4c1d95; font-size:.95rem;">🏢 Analisa Asset Otomatis &amp; Akun Depresiasi (${assetDep.depYears} Tahun)</strong>
          <span class="asset-badge" style="margin-left:8px;">Total Asset Dibeli: Rp ${fmtRp(assetDep.total_asset)} (${totalAssetCount} baris)</span>
          <span class="muted" style="font-size:.82rem; margin-left:8px;">Ketentuan: Harga 1 barang &ge; <b>Rp ${fmtRp(assetDep.threshold)}</b> = <b>Asset</b> &bull; Depresiasi Bulanan = <b>Total Asset &divide; ${assetDep.depYears} Thn &divide; 12 Bln</b></span>
        </div>
        <button class="btn btn-outline btn-xs" type="button" onclick="bukaModalAssetDepSetting()">⚙️ Ubah Ketentuan (${assetDep.depYears} Thn / Rp ${fmtRp(assetDep.threshold)})</button>
      </div>
      <div class="asset-dep-grid">
        <div class="asset-dep-card">
          <h4>🔧 Biaya Peralatan Kerja &rarr; Depresiasi Biaya Peralatan Kerja</h4>
          <div style="font-size:.81rem;">Asset (&ge; batas): <b>Rp ${fmtRp(assetDep.peralatan_kerja.asset_total)}</b> (${assetDep.peralatan_kerja.asset_count} baris) &bull; Non Asset: Rp ${fmtRp(assetDep.peralatan_kerja.non_asset_total)}</div>
          <div style="font-size:.83rem; margin-top:4px; color:var(--primary-dark);">Depresiasi Otomatis: <b>Rp ${fmtRp(assetDep.peralatan_kerja.monthly_dep)} / bln</b> &bull; <b>Rp ${fmtRp(assetDep.peralatan_kerja.annual_dep)} / thn</b></div>
        </div>
        <div class="asset-dep-card">
          <h4>🖥️ Biaya Perlengkapan Kantor &rarr; Depresiasi Perlengkapan Kantor</h4>
          <div style="font-size:.81rem;">Asset (&ge; batas): <b>Rp ${fmtRp(assetDep.perlengkapan_kantor.asset_total)}</b> (${assetDep.perlengkapan_kantor.asset_count} baris) &bull; Non Asset: Rp ${fmtRp(assetDep.perlengkapan_kantor.non_asset_total)}</div>
          <div style="font-size:.83rem; margin-top:4px; color:var(--primary-dark);">Depresiasi Otomatis: <b>Rp ${fmtRp(assetDep.perlengkapan_kantor.monthly_dep)} / bln</b> &bull; <b>Rp ${fmtRp(assetDep.perlengkapan_kantor.annual_dep)} / thn</b></div>
        </div>
      </div>
    `;
  }
  renderExecutiveResume(list, assetDep);
}

function renderTabelSubmission(){
  const list = getFiltered().sort((a,b)=>new Date(b.timestamp)-new Date(a.timestamp));
  const tb = document.getElementById("tbodySubmission");
  tb.innerHTML = "";
  list.forEach(s=>{
    const items = s.items || [];
    const skippedCount = items.filter(it=>it.skipped).length;
    const filledCount = items.filter(it=>!it.skipped).length;
    const activeTotal = items.reduce((sum, it)=>sum + (it.skipped ? 0 : (Number(it.total)||0)), 0);
    const skippedTotal = items.reduce((sum, it)=>sum + (it.skipped ? (Number(it.total)||0) : 0), 0);
    const totalCellHtml = skippedTotal > 0
      ? `${fmtRp(activeTotal)}<br><span style="font-size:.75rem; color:var(--danger);" title="Ada nilai di akun yang dicentang Skip">(+${fmtRp(skippedTotal)} di akun skip)</span>`
      : fmtRp(activeTotal);
    const tr = document.createElement("tr");
    tr.innerHTML = `
      <td>${fmtTanggal(s.timestamp)}</td>
      <td>${renderAdminDeptLabelHtml(s.departemen)}</td>
      <td>${escapeHtml(s.proyek||"-")}</td>
      <td>${escapeHtml(s.nama_pengisi)}</td>
      <td style="text-align:right;">${totalCellHtml}</td>
      <td style="text-align:center;"><span class="badge ${filledCount>0?'badge-akun':'badge-skip'}">${filledCount} diisi, ${skippedCount} skip</span></td>
      <td style="text-align:center;">
        <div style="display:flex; gap:6px; justify-content:center; flex-wrap:wrap;">
          <button class="btn btn-outline btn-sm" type="button" data-action="show">Show Data</button>
          <button class="btn btn-danger btn-sm" type="button" data-action="delete" title="Hapus kuesioner ini">🗑️ Hapus</button>
        </div>
      </td>
    `;
    const btnShow = tr.querySelector('[data-action="show"]');
    const btnDel = tr.querySelector('[data-action="delete"]');
    if(btnShow) btnShow.addEventListener("click", () => bukaShowData(s));
    if(btnDel) btnDel.addEventListener("click", () => bukaModalDeleteSubmission(s));
    tb.appendChild(tr);
  });
}

let currentShowSubmissionId = "";
let showDataExpandMonthly = false;
let showDataFilterAkun = "";
let showDataHideEmptySkip = false;
let currentSplitContext = null;
let lastSplitAuditId = "";
let currentMoveContext = null;
let lastMoveAuditId = "";

async function refreshAllAdminViews(opts){
  const o = opts && typeof opts === "object" ? opts : {};
  if(!o.skipFetch){
    try{
      const [s, sub] = await Promise.all([
        fetchWithAdminAuth("/api/summary"),
        o.skipSubmissionsFetch ? Promise.resolve(null) : fetchWithAdminAuth("/api/submissions")
      ]);
      if(s) summary = s;
      if(Array.isArray(sub)) submissions = sub;
      lastAdminSyncAt = Date.now();
    }catch(_e){}
  }
  refreshAdminFilterDropdowns();
  renderKPI();
  renderTabelSubmission();
  renderTabelBulan();
  renderTabelAkun();
  drawCharts();
  if(!o.skipBroadcast){
    broadcastAdminSyncEvent("admin-update");
  }
}

function updateSubmissionInMemory(updatedSub){
  if(!updatedSub || !updatedSub.id) return;
  const idx = submissions.findIndex(x => x.id === updatedSub.id);
  if(idx >= 0){
    submissions[idx] = updatedSub;
  } else {
    submissions.push(updatedSub);
  }
}

async function loadSplitHistoryForSubmission(subId){
  const panel = document.getElementById("splitHistoryPanel");
  if(!panel) return;
  try{
    const res = await fetchWithAdminAuth("/api/submissions/split-history?submission_id=" + encodeURIComponent(subId));
    const list = (res.history || []).filter(h => !h.undone_at);
    if(list.length === 0){
      panel.innerHTML = "";
      panel.hidden = true;
      return;
    }
    panel.hidden = false;
    panel.innerHTML = `
      <div style="border:1px solid #bfdbfe; background:#eff6ff; border-radius:8px; padding:10px 12px; margin-bottom:12px;">
        <strong style="color:var(--primary-dark);">✂️ Riwayat Split Aktif (Bisa di-Undo):</strong>
        <div style="display:flex; flex-direction:column; gap:6px; margin-top:8px;">
          ${list.map(h => `
            <div style="display:flex; flex-wrap:wrap; justify-content:space-between; align-items:center; gap:8px; background:#fff; padding:8px 10px; border:1px solid var(--border); border-radius:6px; font-size:.82rem;">
              <div>
                <strong>${escapeHtml(h.akun)}</strong> &bull;
                Di-split ke ${h.target_months.length} bulan (${h.target_months.map(m=>MONTH_SHORT[MONTH_KEYS.indexOf(m)]||m).join(", ")}) &bull;
                Total: <b>Rp ${fmtRp(h.total)}</b>
                <span class="muted">(${fmtTanggal(h.created_at)})</span>
              </div>
              <button class="btn btn-outline btn-sm btn-undo-split" data-audit-id="${escapeHtml(h.id)}" type="button">↩️ Undo Split</button>
            </div>
          `).join("")}
        </div>
      </div>
    `;
    panel.querySelectorAll(".btn-undo-split").forEach(btn => {
      btn.addEventListener("click", () => undoSplitById(btn.dataset.auditId));
    });
  }catch(_e){
    panel.innerHTML = "";
    panel.hidden = true;
  }
}

async function loadMoveHistoryForSubmission(subId){
  const panel = document.getElementById("moveHistoryPanel");
  if(!panel) return;
  try{
    const res = await fetchWithAdminAuth("/api/submissions/move-history?submission_id=" + encodeURIComponent(subId));
    const list = (res.history || []).filter(h => !h.undone_at);
    if(list.length === 0){
      panel.innerHTML = "";
      panel.hidden = true;
      return;
    }
    panel.hidden = false;
    panel.innerHTML = `
      <div style="border:1px solid #a7f3d0; background:#ecfdf5; border-radius:8px; padding:10px 12px; margin-bottom:12px;">
        <strong style="color:#065f46;">🔄 Riwayat Ubah / Pindah Nama Akun Aktif (Bisa di-Undo):</strong>
        <div style="display:flex; flex-direction:column; gap:6px; margin-top:8px;">
          ${list.map(h => `
            <div style="display:flex; flex-wrap:wrap; justify-content:space-between; align-items:center; gap:8px; background:#fff; padding:8px 10px; border:1px solid var(--border); border-radius:6px; font-size:.82rem;">
              <div>
                ${h.move_type === "department"
                  ? `<strong>🏢 Dept ${escapeHtml(h.source_departemen || "-")} (${escapeHtml(h.source_akun)})</strong> &rarr; <strong>Dept ${escapeHtml(h.target_departemen || "-")} (${escapeHtml(h.target_akun)})</strong>`
                  : `<strong>${escapeHtml(h.source_akun)}</strong> &rarr; <strong>${escapeHtml(h.target_akun)}</strong>`} &bull;
                ${h.moved_count} item &bull; Total: <b>Rp ${fmtRp(h.moved_total)}</b>
                <span class="muted">(${fmtTanggal(h.created_at)})</span>
              </div>
              <button class="btn btn-outline btn-sm btn-undo-move" data-audit-id="${escapeHtml(h.id)}" type="button">↩️ Undo Pindah</button>
            </div>
          `).join("")}
        </div>
      </div>
    `;
    panel.querySelectorAll(".btn-undo-move").forEach(btn => {
      btn.addEventListener("click", () => undoMoveById(btn.dataset.auditId));
    });
  }catch(_e){
    panel.innerHTML = "";
    panel.hidden = true;
  }
}

function renderShowDataDetailsSection(s){
  const host = document.getElementById("showDataDetailTableHost");
  if(!host || !s) return;
  const allDetails = [];
  (s.items || []).forEach(it => {
    const defGl = getAdminGlForAccount(it.akun, s.departemen);
    const effTipe = getAdminDeptSpecificTipeAkun(it.akun, s.departemen, it.tipe_akun || defGl.tipe_akun || "");
    (it.detail_items || []).forEach(di => {
      const assetTag = getAdminAssetIdentity(it.akun, di.harga) || (di.asset_type || "");
      allDetails.push(Object.assign({}, di, {
        _akun: it.akun,
        _raw_nama: di.nama || "",
        _departemen: s.departemen || "",
        _proyek: s.proyek || "",
        no_akun: di.no_akun || it.no_akun || defGl.no_akun || "",
        tipe_akun: getAdminDeptSpecificTipeAkun(it.akun, s.departemen, di.tipe_akun || effTipe || defGl.tipe_akun || ""),
        asset_type: assetTag
      }));
    });
  });

  const filtered = showDataFilterAkun
    ? allDetails.filter(di => di._akun === showDataFilterAkun)
    : allDetails;
  host.innerHTML = buildDetailItemsTableHtml(filtered, showDataExpandMonthly, false, {
    departemen: s.departemen || "",
    proyek: s.proyek || "",
    showAkunCol: true
  });
}

function bukaShowData(subInput){
  const s = submissions.find(x => x.id === subInput.id) || subInput;
  if(currentShowSubmissionId !== s.id){
    showDataFilterAkun = "";
  }
  currentShowSubmissionId = s.id;
  const items = s.items || [];
  const activeTotal = items.reduce((sum, it)=>sum + (it.skipped ? 0 : (Number(it.total)||0)), 0);
  const skippedTotal = items.reduce((sum, it)=>sum + (it.skipped ? (Number(it.total)||0) : 0), 0);
  const totalDetailCount = items.reduce((sum, it) => sum + ((it.detail_items && it.detail_items.length) || 0), 0);
  const accountsWithDetails = items.filter(it => Array.isArray(it.detail_items) && it.detail_items.length > 0).map(it => it.akun);
  if(showDataFilterAkun && !accountsWithDetails.includes(showDataFilterAkun)){
    showDataFilterAkun = "";
  }
  document.getElementById("judulShowSubmission").textContent = `📄 Detail Pengisian: ${s.departemen} - ${s.proyek || "-"}`;

  const visibleItems = showDataHideEmptySkip
    ? items.filter(it => !it.skipped || (Number(it.total)||0) > 0 || (it.detail_items && it.detail_items.length > 0))
    : items;
  const hiddenSkipCount = items.length - visibleItems.length;
  const monthSumActive = MONTH_KEYS.map(k => items.reduce((sum, it) => sum + (it.skipped ? 0 : (Number(it[k]) || 0)), 0));

  let html = `
    <div class="price-global-match" style="margin-top:0;">
      <strong>Pengisi:</strong> ${escapeHtml(s.nama_pengisi)} ${s.email ? `(${escapeHtml(s.email)})` : ""} &nbsp;|&nbsp;
      <strong>Tanggal:</strong> ${fmtTanggal(s.timestamp)} &nbsp;|&nbsp;
      <strong>Total Aktif (Masuk Ringkasan):</strong> Rp ${fmtRp(activeTotal)} &nbsp;|&nbsp;
      <strong>Total Detail Item:</strong> ${totalDetailCount} baris
      ${skippedTotal > 0 ? `<br><span style="color:var(--danger); font-weight:600;">⚠ Ditemukan Rp ${fmtRp(skippedTotal)} pada akun yang statusnya Skip (tidak masuk ke Ringkasan).</span>` : ""}
      ${s.catatan ? `<br><strong>Catatan:</strong> ${escapeHtml(s.catatan)}` : ""}
    </div>
    <div id="splitHistoryPanel" hidden></div>
    <div id="moveHistoryPanel" hidden></div>
    <div style="display:flex; flex-wrap:wrap; justify-content:space-between; align-items:center; gap:8px; margin:10px 0 8px 0;">
      <h4 style="margin:0; color:var(--primary-dark);">📊 1. Ringkasan Akun (Jan–Des 2027)</h4>
      <label style="font-size:.82rem; display:flex; align-items:center; gap:6px; cursor:pointer; color:var(--muted);">
        <input type="checkbox" id="chkShowDataHideEmptySkip" ${showDataHideEmptySkip ? "checked" : ""}>
        Sembunyikan akun Skip tanpa nilai${hiddenSkipCount > 0 ? ` (${hiddenSkipCount})` : ""}
      </label>
    </div>
    <div class="modal-table-scroll">
      <table style="width:100%; border-collapse:collapse; font-size:.84rem;">
        <thead>
          <tr style="background:#eef4fb;">
            <th>Nama Akun</th>
            <th style="text-align:center;">Status</th>
            ${MONTH_SHORT.map(m=>`<th style="text-align:right;">${m}</th>`).join("")}
            <th style="text-align:right;">Total</th>
            <th style="text-align:center;">Aksi</th>
          </tr>
        </thead>
        <tbody>
  `;

  visibleItems.forEach(it=>{
    const total = Number(it.total)||0;
    const detailCount = Array.isArray(it.detail_items) ? it.detail_items.length : 0;
    const isSkippedWithVal = it.skipped && (total > 0 || detailCount > 0);
    const statusBadge = it.skipped
      ? (isSkippedWithVal
          ? `<span class="badge badge-skip">Skip (ada nilai!)</span>`
          : `<span class="badge badge-skip">Skip</span>`)
      : `<span class="badge badge-akun">Diisi</span>`;
    const canModify = !it.skipped && (total > 0 || detailCount > 0);
    const defGl = getAdminGlForAccount(it.akun, s.departemen);
    const itNoAkun = it.no_akun || defGl.no_akun || "";
    const itTipeAkun = getAdminDeptSpecificTipeAkun(it.akun, s.departemen, it.tipe_akun || defGl.tipe_akun || "");
    const itemCountChip = detailCount > 0
      ? ` <button type="button" class="badge-count-pill btn-filter-detail-akun" data-akun="${escapeHtml(it.akun)}" title="Klik untuk memfilter Tabel Detail Item di bawah ke akun ini" style="border:none; cursor:pointer; background:#e0f2fe; color:#0369a1; font-size:.71rem; padding:1px 7px; border-radius:999px; font-weight:700;">📦 ${detailCount} item</button>`
      : "";
    html += `
      <tr style="${it.skipped ? "background:#fafafa; color:var(--muted);" : ""}">
        <td style="font-weight:600; min-width:190px;">
          <div>${escapeHtml(it.akun)}${itemCountChip}</div>
          ${!it.skipped ? renderGlBadgesHtml(itNoAkun, itTipeAkun) : ""}
        </td>
        <td style="text-align:center;">${statusBadge}</td>
        ${MONTH_KEYS.map(k=>`<td style="text-align:right;" class="mon">${fmtRp(Number(it[k])||0)}</td>`).join("")}
        <td style="text-align:right; font-weight:700;" class="mon">${fmtRp(total)}</td>
        <td style="text-align:center; white-space:nowrap;">
          ${canModify ? `
            <button class="btn btn-outline btn-xs btn-edit-kuesioner" data-akun="${escapeHtml(it.akun)}" type="button" style="margin-right:3px;" title="Buka &amp; edit akun ini di Kuesioner (Tab Baru)">📝 Kuesioner</button>
            <button class="btn btn-outline btn-xs btn-edit-gl-akun" data-akun="${escapeHtml(it.akun)}" type="button" style="margin-right:3px;" title="Edit No. Akun, Tipe Akun &amp; Pelanggan/Pemasok">✏️ GL</button>
            <button class="btn btn-outline btn-xs btn-move-akun" data-akun="${escapeHtml(it.akun)}" type="button" style="margin-right:3px;">🔄 Ubah Akun</button>
            <button class="btn btn-primary btn-xs btn-split-akun" data-akun="${escapeHtml(it.akun)}" type="button">✂️ Split</button>
          ` : '<span class="muted">-</span>'}
        </td>
      </tr>
    `;
  });

  html += `
          <tr style="background:#dde7f0; font-weight:800;">
            <td colspan="2">TOTAL AKTIF (${items.filter(it => !it.skipped).length} akun aktif)</td>
            ${monthSumActive.map(v => `<td style="text-align:right;" class="mon">${fmtRp(v)}</td>`).join("")}
            <td style="text-align:right;" class="mon">Rp ${fmtRp(activeTotal)}</td>
            <td></td>
          </tr>
        </tbody>
      </table>
    </div>
    <div style="margin-top:18px; padding-top:14px; border-top:2px solid var(--border);">
      <div style="display:flex; flex-wrap:wrap; justify-content:space-between; align-items:center; gap:10px; margin-bottom:10px;">
        <h4 style="margin:0; color:var(--primary-dark);">📦 2. Tabel Rincian Detail Item (${totalDetailCount} baris)</h4>
        <div style="display:flex; flex-wrap:wrap; align-items:center; gap:12px;">
          <label style="font-size:.82rem; display:flex; align-items:center; gap:6px;">
            <span class="muted">Filter Akun:</span>
            <select id="selShowDataFilterAkun" style="padding:4px 8px; font-size:.81rem;">
              <option value="">Semua Akun (${accountsWithDetails.length})</option>
              ${accountsWithDetails.map(ak => `<option value="${escapeHtml(ak)}" ${ak === showDataFilterAkun ? "selected" : ""}>${escapeHtml(ak)}</option>`).join("")}
            </select>
          </label>
          <label style="font-size:.82rem; display:flex; align-items:center; gap:6px; cursor:pointer;">
            <input type="checkbox" id="chkShowDataExpandMonthly" ${showDataExpandMonthly ? "checked" : ""}>
            Tampilkan rincian tiap bulan (tanpa ringkas 01–12)
          </label>
        </div>
      </div>
      <div id="showDataDetailTableHost"></div>
    </div>
  `;

  const bodyEl = document.getElementById("bodyShowSubmission");
  bodyEl.innerHTML = html;
  renderShowDataDetailsSection(s);

  const chkHideSkip = document.getElementById("chkShowDataHideEmptySkip");
  if(chkHideSkip){
    chkHideSkip.addEventListener("change", e => {
      showDataHideEmptySkip = e.target.checked;
      bukaShowData(s);
    });
  }
  const chkExpand = document.getElementById("chkShowDataExpandMonthly");
  if(chkExpand){
    chkExpand.addEventListener("change", e => {
      showDataExpandMonthly = e.target.checked;
      renderShowDataDetailsSection(s);
    });
  }
  const selAk = document.getElementById("selShowDataFilterAkun");
  if(selAk){
    selAk.addEventListener("change", e => {
      showDataFilterAkun = e.target.value;
      renderShowDataDetailsSection(s);
    });
  }
  bodyEl.querySelectorAll(".btn-filter-detail-akun").forEach(btn => {
    btn.addEventListener("click", () => {
      const targetAkun = btn.dataset.akun || "";
      showDataFilterAkun = (showDataFilterAkun === targetAkun) ? "" : targetAkun;
      const sel = document.getElementById("selShowDataFilterAkun");
      if(sel) sel.value = showDataFilterAkun;
      renderShowDataDetailsSection(s);
      const host = document.getElementById("showDataDetailTableHost");
      if(host && typeof host.scrollIntoView === "function") host.scrollIntoView({ behavior: "smooth", block: "nearest" });
    });
  });
  bodyEl.querySelectorAll(".btn-edit-kuesioner").forEach(btn => {
    btn.addEventListener("click", () => bukaEditDiKuesionerTab({ dept: s.departemen, proyek: s.proyek || "", akun: btn.dataset.akun }));
  });
  bodyEl.querySelectorAll(".btn-edit-gl-akun").forEach(btn => {
    btn.addEventListener("click", () => bukaEditItemGl(s.id, btn.dataset.akun));
  });
  bodyEl.querySelectorAll(".btn-move-akun").forEach(btn => {
    btn.addEventListener("click", () => bukaMoveAccountModal(s.id, btn.dataset.akun));
  });
  bodyEl.querySelectorAll(".btn-split-akun").forEach(btn => {
    btn.addEventListener("click", () => bukaSplitModal(s.id, btn.dataset.akun));
  });
  document.getElementById("modalShowSubmission").style.display = "block";
  document.getElementById("modalShowSubmission").setAttribute("aria-hidden", "false");
  loadSplitHistoryForSubmission(s.id);
  loadMoveHistoryForSubmission(s.id);
}

function tutupShowData(){
  currentShowSubmissionId = "";
  document.getElementById("modalShowSubmission").style.display = "none";
  document.getElementById("modalShowSubmission").setAttribute("aria-hidden", "true");
}

function bukaSplitModal(subId, akunNama){
  const s = submissions.find(x => x.id === subId);
  if(!s) return;
  const item = (s.items || []).find(it => it.akun === akunNama && !it.skipped);
  if(!item) return;

  currentSplitContext = { subId: s.id, akun: akunNama };
  lastSplitAuditId = "";
  document.getElementById("btnUndoSplitQuick").hidden = true;
  document.getElementById("btnApplySplit").disabled = false;
  document.getElementById("statusSplitBudget").textContent = "";

  document.getElementById("splitAccountInfo").innerHTML = `
    <strong>Departemen / Proyek:</strong> ${escapeHtml(s.departemen)} - ${escapeHtml(s.proyek || "-")} &nbsp;|&nbsp;
    <strong>Akun:</strong> ${escapeHtml(akunNama)} &nbsp;|&nbsp;
    <strong>Total Tahunan:</strong> Rp ${fmtRp(item.total)}
  `;

  const sourceSelect = document.getElementById("splitSourceMonth");
  const nonZeroMonths = MONTH_KEYS.filter(k => (Number(item[k]) || 0) > 0);
  sourceSelect.innerHTML = `<option value="all">Semua Bulan (Total Rp ${fmtRp(item.total)})</option>`;
  nonZeroMonths.forEach(k => {
    const idx = MONTH_KEYS.indexOf(k);
    const opt = document.createElement("option");
    opt.value = k;
    opt.textContent = `${MONTH_LABELS[idx]} saja (Rp ${fmtRp(item[k])})`;
    sourceSelect.appendChild(opt);
  });
  if(nonZeroMonths.length === 1){
    sourceSelect.value = nonZeroMonths[0];
  }

  const cbContainer = document.getElementById("splitMonthCheckboxes");
  cbContainer.innerHTML = "";
  MONTH_KEYS.forEach((k, i) => {
    const label = document.createElement("label");
    label.style.cssText = "display:flex; align-items:center; gap:6px; padding:6px 8px; border:1px solid var(--border); border-radius:6px; background:#fff; cursor:pointer; font-size:.85rem;";
    label.innerHTML = `<input type="checkbox" class="split-target-cb" value="${k}" checked> ${MONTH_LABELS[i]}`;
    label.querySelector("input").addEventListener("change", renderSplitPreview);
    cbContainer.appendChild(label);
  });

  document.getElementById("modalSplitBudget").style.display = "block";
  document.getElementById("modalSplitBudget").setAttribute("aria-hidden", "false");
  renderSplitPreview();
}

function tutupSplitModal(){
  document.getElementById("modalSplitBudget").style.display = "none";
  document.getElementById("modalSplitBudget").setAttribute("aria-hidden", "true");
  currentSplitContext = null;
}

function pilihPolaSplit(intervalStr){
  const step = Number(intervalStr) || 1;
  document.querySelectorAll(".split-target-cb").forEach((cb, idx) => {
    cb.checked = (idx % step === 0);
  });
  renderSplitPreview();
}

function getSelectedSplitMonths(){
  return [...document.querySelectorAll(".split-target-cb")]
    .filter(cb => cb.checked)
    .map(cb => cb.value);
}

function renderSplitPreview(){
  if(!currentSplitContext) return;
  const s = submissions.find(x => x.id === currentSplitContext.subId);
  if(!s) return;
  const item = (s.items || []).find(it => it.akun === currentSplitContext.akun && !it.skipped);
  if(!item) return;

  const sourceMonth = document.getElementById("splitSourceMonth").value;
  const targetMonths = getSelectedSplitMonths();
  const previewEl = document.getElementById("splitPreviewBox");
  const btnApply = document.getElementById("btnApplySplit");

  if(targetMonths.length === 0){
    previewEl.innerHTML = '<div class="err-msg">Pilih minimal 1 bulan tujuan split.</div>';
    btnApply.disabled = true;
    return;
  }
  btnApply.disabled = false;

  const currentMonthly = MONTH_KEYS.map(k => Number(item[k]) || 0);
  const splitAmount = sourceMonth === "all"
    ? currentMonthly.reduce((a, b) => a + b, 0)
    : (Number(item[sourceMonth]) || 0);

  const nextMonthly = currentMonthly.map((val, idx) => {
    const k = MONTH_KEYS[idx];
    if(sourceMonth === "all" || k === sourceMonth) return 0;
    return val;
  });

  const n = targetMonths.length;
  const base = Math.floor(splitAmount / n);
  const rem = Math.round(splitAmount - (base * n));
  targetMonths.forEach((mKey, i) => {
    const mIdx = MONTH_KEYS.indexOf(mKey);
    if(mIdx >= 0){
      nextMonthly[mIdx] += base + (i < rem ? 1 : 0);
    }
  });

  const sumBefore = currentMonthly.reduce((a, b) => a + b, 0);
  const sumAfter = nextMonthly.reduce((a, b) => a + b, 0);

  previewEl.innerHTML = `
    <div style="font-size:.85rem; margin-bottom:6px;">
      <strong>Pratinjau Pembagian ke ${n} Bulan</strong> (Total Tahunan tetap sama: <b>Rp ${fmtRp(sumAfter)}</b>):
    </div>
    <div style="overflow-x:auto;">
      <table style="width:100%; border-collapse:collapse; font-size:.8rem;">
        <thead>
          <tr style="background:#eef4fb;">
            <th>Kondisi</th>
            ${MONTH_SHORT.map(m => `<th style="text-align:right;">${m}</th>`).join("")}
            <th style="text-align:right;">Total</th>
          </tr>
        </thead>
        <tbody>
          <tr>
            <td>Sebelum</td>
            ${currentMonthly.map(v => `<td style="text-align:right;">${fmtRp(v)}</td>`).join("")}
            <td style="text-align:right; font-weight:700;">Rp ${fmtRp(sumBefore)}</td>
          </tr>
          <tr style="background:#ecfdf5; font-weight:600;">
            <td>Sesudah Split</td>
            ${nextMonthly.map(v => `<td style="text-align:right; color:${v>0?'var(--success)':'var(--muted)'};">${fmtRp(v)}</td>`).join("")}
            <td style="text-align:right; font-weight:700;">Rp ${fmtRp(sumAfter)}</td>
          </tr>
        </tbody>
      </table>
    </div>
  `;
}

async function applySplitBudget(){
  if(!currentSplitContext) return;
  const targetMonths = getSelectedSplitMonths();
  if(targetMonths.length === 0) return;
  const sourceMonth = document.getElementById("splitSourceMonth").value;
  const btn = document.getElementById("btnApplySplit");
  const statusEl = document.getElementById("statusSplitBudget");

  btn.disabled = true;
  statusEl.textContent = "Menyimpan hasil split ke server...";
  try{
    const res = await fetchWithAdminAuth("/api/submissions/split-account", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        submission_id: currentSplitContext.subId,
        akun: currentSplitContext.akun,
        source_month: sourceMonth,
        target_months: targetMonths
      })
    });
    updateSubmissionInMemory(res.submission);
    lastSplitAuditId = res.audit_id || "";
    document.getElementById("btnUndoSplitQuick").hidden = !lastSplitAuditId;
    statusEl.innerHTML = `<span class="ok-msg">✅ Budget berhasil di-split ke ${targetMonths.length} bulan dan otomatis tersimpan ke database!</span>`;
    await refreshAllAdminViews();
    renderSplitPreview();
    if(currentShowSubmissionId === currentSplitContext.subId){
      bukaShowData(res.submission);
    }
  }catch(err){
    statusEl.innerHTML = `<span class="err-msg">❌ ${escapeHtml(err.message)}</span>`;
    btn.disabled = false;
  }
}

async function undoLastSplitQuick(){
  if(!lastSplitAuditId) return;
  const ok = await undoSplitById(lastSplitAuditId);
  if(ok){
    lastSplitAuditId = "";
    document.getElementById("btnUndoSplitQuick").hidden = true;
    document.getElementById("statusSplitBudget").innerHTML = '<span class="ok-msg">↩️ Split berhasil dibatalkan dan dikembalikan ke nilai semula.</span>';
    renderSplitPreview();
  }
}

async function undoSplitById(auditId){
  if(!auditId || !confirm("Batalkan (Undo) split ini dan kembalikan budget akun ke kondisi sebelum split?")) return false;
  try{
    const res = await fetchWithAdminAuth("/api/submissions/split-undo", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ audit_id: auditId })
    });
    updateSubmissionInMemory(res.submission);
    await refreshAllAdminViews();
    if(currentShowSubmissionId && res.submission && currentShowSubmissionId === res.submission.id){
      bukaShowData(res.submission);
    }
    return true;
  }catch(err){
    alert("Gagal Undo Split: " + err.message);
    return false;
  }
}

function getMoveItemsForSource(item){
  const details = Array.isArray(item.detail_items) ? item.detail_items : [];
  if(details.length > 0){
    return details.map((di, idx) => ({
      index: idx,
      nama: di.nama || item.akun,
      keterangan: di.keterangan || "",
      bulan: di.bulan || "-",
      qty: Number(di.qty)||0,
      satuan: di.satuan || "",
      harga: Number(di.harga)||0,
      total: computeAdminDetailLineTotal(di) * (di.bulan === "setiap_bulan" ? 12 : 1)
    }));
  }
  const synth = [];
  MONTH_KEYS.forEach((mKey, mIdx) => {
    const val = Number(item[mKey])||0;
    if(val > 0){
      synth.push({
        index: synth.length,
        nama: item.akun,
        keterangan: "Nominal bulanan " + MONTH_LABELS[mIdx],
        bulan: mKey,
        qty: 1,
        satuan: "PAKET",
        harga: val,
        total: val
      });
    }
  });
  return synth;
}

function populateAdminMoveTargetAccountOptions(targetDept, sourceAkun){
  const isCrossDept = targetDept && currentMoveContext && targetDept !== currentMoveContext.sourceDept;
  const deptAllowed = Array.isArray(deptAkunMap[targetDept]) ? deptAkunMap[targetDept] : [];
  const masterNames = allAkunList.length > 0
    ? allAkunList.map(a => a.nama)
    : [...new Set((currentMoveContext && currentMoveContext.subItems || []).map(it => it.akun))];
  const allowedSet = new Set(deptAllowed);
  const deptChoices = isCrossDept ? deptAllowed.slice() : deptAllowed.filter(n => n !== sourceAkun);
  const otherChoices = masterNames.filter(n => (isCrossDept || n !== sourceAkun) && !allowedSet.has(n));

  const targetSel = document.getElementById("moveTargetAccount");
  if(!targetSel) return;
  let optHtml = isCrossDept ? "" : '<option value="">-- Pilih Nama Akun Tujuan --</option>';
  if(deptChoices.length > 0){
    optHtml += `<optgroup label="Akun Aktif Departemen (${escapeHtml(targetDept)})">`;
    optHtml += deptChoices.map(n => `<option value="${escapeHtml(n)}"${isCrossDept && n === sourceAkun ? " selected" : ""}>${escapeHtml(n)}</option>`).join("");
    optHtml += `</optgroup>`;
  }
  if(otherChoices.length > 0){
    optHtml += `<optgroup label="${deptChoices.length > 0 ? "Akun Master Lainnya" : "Semua Pilihan Akun"}">`;
    optHtml += otherChoices.map(n => `<option value="${escapeHtml(n)}"${isCrossDept && n === sourceAkun ? " selected" : ""}>${escapeHtml(n)}</option>`).join("");
    optHtml += `</optgroup>`;
  }
  targetSel.innerHTML = optHtml;
  if(isCrossDept && (deptChoices.includes(sourceAkun) || otherChoices.includes(sourceAkun))){
    targetSel.value = sourceAkun;
  }
}

function onAdminMoveTargetDeptChange(){
  if(!currentMoveContext) return;
  const targetDeptEl = document.getElementById("moveTargetDept");
  const targetDept = targetDeptEl ? targetDeptEl.value : currentMoveContext.sourceDept;
  populateAdminMoveTargetAccountOptions(targetDept, currentMoveContext.sourceAkun);
  renderMovePreview();
}

function bukaMoveAccountModal(subId, sourceAkun){
  const s = submissions.find(x => x.id === subId);
  if(!s) return;
  const item = (s.items || []).find(it => it.akun === sourceAkun && !it.skipped);
  if(!item) return;

  const moveItems = getMoveItemsForSource(item);
  currentMoveContext = { subId: s.id, sourceDept: s.departemen, proyek: s.proyek || "", sourceAkun, moveItems, subItems: s.items || [] };
  lastMoveAuditId = "";
  document.getElementById("btnUndoMoveQuick").hidden = true;
  document.getElementById("btnApplyMove").disabled = false;
  document.getElementById("statusMoveAccount").textContent = "";

  document.getElementById("moveAccountInfo").innerHTML = `
    <strong>Departemen / Proyek:</strong> ${escapeHtml(s.departemen)} - ${escapeHtml(s.proyek || "-")} &nbsp;|&nbsp;
    <strong>Akun Asal:</strong> ${escapeHtml(sourceAkun)} &nbsp;|&nbsp;
    <strong>Total Akun:</strong> Rp ${fmtRp(item.total)}
  `;

  const deptSel = document.getElementById("moveTargetDept");
  if(deptSel){
    const masterDepts = Array.isArray(adminSettings && adminSettings.departemen) ? adminSettings.departemen : [];
    const deptChoices = [...new Set([s.departemen, ...masterDepts, ...submissions.map(x => x.departemen)].filter(Boolean))];
    deptSel.innerHTML = deptChoices.map(d =>
      `<option value="${escapeHtml(d)}"${d === s.departemen ? " selected" : ""}>${escapeHtml(d)}${d === s.departemen ? " (Saat Ini)" : " (Pindah Dept)"}</option>`
    ).join("");
    deptSel.value = s.departemen;
  }

  populateAdminMoveTargetAccountOptions(s.departemen, sourceAkun);

  const listEl = document.getElementById("moveItemsList");
  if(moveItems.length === 0){
    listEl.innerHTML = '<div class="muted">Tidak ada item untuk dipindahkan.</div>';
  } else {
    listEl.innerHTML = moveItems.map(mi => `
      <label style="display:flex; align-items:flex-start; gap:8px; padding:6px 8px; border-bottom:1px solid #e2e8f0; cursor:pointer; font-size:.84rem;">
        <input type="checkbox" class="move-item-cb" value="${mi.index}" checked style="width:auto; margin-top:3px;">
        <span style="flex:1;">
          <strong>${escapeHtml(mi.nama)}</strong>
          ${mi.keterangan ? `<span class="muted">(${escapeHtml(mi.keterangan)})</span>` : ""}
          &bull; [${escapeHtml(mi.bulan)}] ${mi.qty} ${escapeHtml(mi.satuan)} @ Rp ${fmtRp(mi.harga)}
          = <b>Rp ${fmtRp(mi.total)}</b>
        </span>
      </label>
    `).join("");
    listEl.querySelectorAll(".move-item-cb").forEach(cb => cb.addEventListener("change", renderMovePreview));
  }

  document.getElementById("modalMoveAccount").style.display = "block";
  document.getElementById("modalMoveAccount").setAttribute("aria-hidden", "false");
  renderMovePreview();
}

function tutupMoveAccountModal(){
  document.getElementById("modalMoveAccount").style.display = "none";
  document.getElementById("modalMoveAccount").setAttribute("aria-hidden", "true");
  currentMoveContext = null;
}

function toggleAllMoveItems(checked){
  document.querySelectorAll(".move-item-cb").forEach(cb => { cb.checked = !!checked; });
  renderMovePreview();
}

function getSelectedMoveIndices(){
  return Array.from(document.querySelectorAll(".move-item-cb:checked")).map(cb => Number(cb.value));
}

function renderMovePreview(){
  const box = document.getElementById("movePreviewBox");
  if(!currentMoveContext || !box) return;
  const targetDeptEl = document.getElementById("moveTargetDept");
  const targetDept = targetDeptEl ? targetDeptEl.value : currentMoveContext.sourceDept;
  const targetAkun = document.getElementById("moveTargetAccount").value;
  const isCrossDept = targetDept && targetDept !== currentMoveContext.sourceDept;
  const selectedSet = new Set(getSelectedMoveIndices());
  const selectedItems = currentMoveContext.moveItems.filter(mi => selectedSet.has(mi.index));
  const selectedTotal = selectedItems.reduce((sum, mi) => sum + mi.total, 0);

  if(selectedItems.length === 0){
    box.innerHTML = '<div class="muted">Centang minimal 1 item yang akan dipindahkan.</div>';
    return;
  }
  const destText = isCrossDept
    ? `ke Departemen <b>${escapeHtml(targetDept)}</b> &bull; Akun <b>${targetAkun ? escapeHtml(targetAkun) : escapeHtml(currentMoveContext.sourceAkun)}</b> (GL &amp; HPP/Beban disesuaikan otomatis)`
    : `ke akun <b>${targetAkun ? escapeHtml(targetAkun) : "(pilih akun tujuan di atas)"}</b>`;
  box.innerHTML = `
    <div style="border:1px solid var(--border); border-radius:8px; padding:10px 12px; background:#f8fafc; font-size:.85rem;">
      <strong>Ringkasan Pemindahan:</strong>
      ${selectedItems.length} dari ${currentMoveContext.moveItems.length} item (total <b>Rp ${fmtRp(selectedTotal)}</b>)
      akan dipindahkan dari <b>Dept ${escapeHtml(currentMoveContext.sourceDept || "-")} (${escapeHtml(currentMoveContext.sourceAkun)})</b>
      ${destText}.
    </div>
  `;
}

async function applyMoveAccount(){
  if(!currentMoveContext) return;
  const targetDeptEl = document.getElementById("moveTargetDept");
  const targetDept = (targetDeptEl && targetDeptEl.value) || currentMoveContext.sourceDept;
  const isCrossDept = targetDept && targetDept !== currentMoveContext.sourceDept;
  const targetAkun = document.getElementById("moveTargetAccount").value || (isCrossDept ? currentMoveContext.sourceAkun : "");
  const indices = getSelectedMoveIndices();
  const statusEl = document.getElementById("statusMoveAccount");
  const btn = document.getElementById("btnApplyMove");
  if(!targetAkun){
    statusEl.innerHTML = '<span class="err-msg">Pilih nama akun tujuan terlebih dahulu.</span>';
    return;
  }
  if(indices.length === 0){
    statusEl.innerHTML = '<span class="err-msg">Pilih minimal 1 item yang ingin dipindahkan.</span>';
    return;
  }

  btn.disabled = true;
  statusEl.textContent = "Memindahkan item dan menyimpan otomatis ke database...";
  try{
    let res;
    if(isCrossDept){
      res = await fetchWithAdminAuth("/api/submissions/move-department", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          submission_id: currentMoveContext.subId,
          source_departemen: currentMoveContext.sourceDept,
          proyek: currentMoveContext.proyek,
          source_akun: currentMoveContext.sourceAkun,
          target_departemen: targetDept,
          target_akun: targetAkun,
          item_indices: indices
        })
      });
      if(res.source_submission) updateSubmissionInMemory(res.source_submission);
      if(res.target_submission) updateSubmissionInMemory(res.target_submission);
      refreshAdminFilterDropdowns();
    } else {
      res = await fetchWithAdminAuth("/api/submissions/move-account", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          submission_id: currentMoveContext.subId,
          source_akun: currentMoveContext.sourceAkun,
          target_akun: targetAkun,
          item_indices: indices
        })
      });
      updateSubmissionInMemory(res.submission);
    }
    lastMoveAuditId = res.audit_id || "";
    document.getElementById("btnUndoMoveQuick").hidden = !lastMoveAuditId;
    statusEl.innerHTML = isCrossDept
      ? `<span class="ok-msg">✅ ${res.moved_count} item (Rp ${fmtRp(res.moved_total)}) dipindahkan ke <b>Dept ${escapeHtml(targetDept)}</b> (${escapeHtml(targetAkun)}) dan tersimpan otomatis.</span>`
      : `<span class="ok-msg">✅ ${res.moved_count} item (Rp ${fmtRp(res.moved_total)}) dipindahkan ke <b>${escapeHtml(targetAkun)}</b> dan tersimpan otomatis.</span>`;
    await refreshAllAdminViews();
    if(currentShowSubmissionId === currentMoveContext.subId){
      bukaShowData(res.source_submission || res.submission);
    }
  }catch(err){
    statusEl.innerHTML = '<span class="err-msg">❌ ' + escapeHtml(err.message) + '</span>';
    btn.disabled = false;
  }
}

async function undoLastMoveQuick(){
  if(!lastMoveAuditId) return;
  const ok = await undoMoveById(lastMoveAuditId);
  if(ok){
    lastMoveAuditId = "";
    document.getElementById("btnUndoMoveQuick").hidden = true;
    document.getElementById("btnApplyMove").disabled = false;
    document.getElementById("statusMoveAccount").innerHTML = '<span class="ok-msg">↩️ Pindah akun/departemen dibatalkan dan data dikembalikan seperti semula.</span>';
  }
}

async function undoMoveById(auditId){
  if(!auditId || !confirm("Batalkan (Undo) pemindahan ini dan kembalikan data seperti semula?")) return false;
  try{
    const res = await fetchWithAdminAuth("/api/submissions/move-undo", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ audit_id: auditId })
    });
    const refreshedSubs = await fetchWithAdminAuth("/api/submissions");
    if(Array.isArray(refreshedSubs)) submissions = refreshedSubs;
    else {
      if(res.submission) updateSubmissionInMemory(res.submission);
      if(res.target_submission) updateSubmissionInMemory(res.target_submission);
    }
    refreshAdminFilterDropdowns();
    await refreshAllAdminViews();
    if(currentShowSubmissionId){
      const foundSub = submissions.find(x => x.id === currentShowSubmissionId) || res.submission;
      if(foundSub) bukaShowData(foundSub);
    }
    return true;
  }catch(err){
    alert("Gagal Undo Pemindahan: " + err.message);
    return false;
  }
}

let detailExpandMonthly = false;

window.addEventListener("click", e => {
  if(e.target === document.getElementById("modalShowSubmission")) tutupShowData();
  if(e.target === document.getElementById("modalDetailRingkasan")) tutupDetailRingkasan();
  if(e.target === document.getElementById("modalSplitBudget")) tutupSplitModal();
  if(e.target === document.getElementById("modalMoveAccount")) tutupMoveAccountModal();
  if(e.target === document.getElementById("modalSyncGl")) tutupModalSyncGl();
  if(e.target === document.getElementById("modalGlMaster")) tutupModalGlMaster();
  if(e.target === document.getElementById("modalEditItemGl")) tutupEditItemGl();
  if(e.target === document.getElementById("modalAssetDepSetting")) tutupModalAssetDepSetting();
  if(e.target === document.getElementById("modalUpdateNoSumber")) tutupModalUpdateNoSumber();
  if(e.target === document.getElementById("modalDeleteSubmission")) tutupModalDeleteSubmission();
  if(e.target === document.getElementById("modalExportTemplateKuesioner")) tutupModalExportTemplateKuesioner();
  if(e.target === document.getElementById("modalExportPdfMode")) tutupModalExportPdfMode();
});

function tutupDetailRingkasan(){
  activeDetailRingkasanContext = null;
  document.getElementById("modalDetailRingkasan").style.display = "none";
  document.getElementById("modalDetailRingkasan").setAttribute("aria-hidden", "true");
}

function renderTabelBulan(){
  const list = getFiltered();
  const byMonthOps = MONTH_KEYS.map(()=>0);
  list.forEach(s=>{
    (s.items||[]).forEach(it=>{
      if(it.skipped) return;
      MONTH_KEYS.forEach((k,i)=>{ byMonthOps[i] += Number(it[k])||0; });
    });
  });
  const assetDep = computeAdminAssetDepreciation(list);
  const depPerMonth = assetDep.total_dep_monthly || 0;
  const tb = document.getElementById("tbodyBulan");
  tb.innerHTML = "";
  byMonthOps.forEach((vOps,i)=>{
    const totalMonth = vOps + depPerMonth;
    const tr = document.createElement("tr");
    tr.style.cursor = "pointer";
    tr.title = "Klik untuk melihat rincian bulan " + MONTH_LABELS[i];
    tr.innerHTML = `
      <td style="font-weight:600; color:var(--primary-dark);">${MONTH_LABELS[i]} 2027</td>
      <td style="text-align:right; font-weight:700;" class="mon">
        Rp ${fmtRp(totalMonth)}
        ${depPerMonth > 0 ? `<div class="muted" style="font-size:.73rem; font-weight:500;">Belanja Rp ${fmtRp(vOps)} + Dep. Rp ${fmtRp(depPerMonth)}</div>` : ""}
      </td>
      <td style="text-align:center;"><button class="btn btn-outline btn-sm" type="button">Detail</button></td>
    `;
    tr.addEventListener("click", () => bukaDetailBulan(i));
    tb.appendChild(tr);
  });
}

function buildFilteredAkunMap(){
  const list = getFiltered();
  const byAkun = {};
  list.forEach(s=>{
    (s.items||[]).forEach(it=>{
      if(it.skipped) return;
      const gl = getAdminGlForAccount(it.akun, s.departemen);
      const effItemTipe = getAdminDeptSpecificTipeAkun(it.akun, s.departemen, it.tipe_akun || gl.tipe_akun || "");
      if(!byAkun[it.akun]){
        byAkun[it.akun] = {
          nama:it.akun,
          no_akun: it.no_akun || gl.no_akun || "",
          tipe_akun: effItemTipe,
          _tipeSet: new Set(),
          kategori:it.kategori||"Lainnya",
          monthly: MONTH_KEYS.map(()=>0),
          total:0,
          count:0,
          submissions:[],
          detail_items:[]
        };
      } else {
        if(!byAkun[it.akun].no_akun && (it.no_akun || gl.no_akun)) byAkun[it.akun].no_akun = it.no_akun || gl.no_akun;
      }
      if(effItemTipe) byAkun[it.akun]._tipeSet.add(effItemTipe);
      MONTH_KEYS.forEach((k,i)=>{ byAkun[it.akun].monthly[i] += Number(it[k])||0; });
      byAkun[it.akun].total += Number(it.total)||0;
      byAkun[it.akun].count += 1;
      byAkun[it.akun].submissions.push({
        departemen: s.departemen,
        proyek: s.proyek || "-",
        nama_pengisi: s.nama_pengisi || "-",
        monthly: MONTH_KEYS.map(k => Number(it[k])||0),
        total: Number(it.total)||0
      });
      if(Array.isArray(it.detail_items)){
        it.detail_items.forEach(di => {
          const assetTag = getAdminAssetIdentity(it.akun, di.harga) || di.asset_type || "";
          byAkun[it.akun].detail_items.push(Object.assign({}, di, {
            budget_id: di.budget_id || "-",
            no_sumber: di.no_sumber || "",
            _akun: it.akun,
            _raw_nama: di.nama || "",
            _departemen: s.departemen,
            _proyek: s.proyek || "-",
            _pengisi: s.nama_pengisi || "-",
            no_akun: di.no_akun || it.no_akun || gl.no_akun || "",
            tipe_akun: getAdminDeptSpecificTipeAkun(it.akun, s.departemen, di.tipe_akun || effItemTipe || gl.tipe_akun || ""),
            nama_pihak: di.nama_pihak || "",
            tipe_pihak: di.tipe_pihak || "",
            asset_type: assetTag
          }));
        });
      }
    });
  });

  Object.values(byAkun).forEach(acc => {
    if(acc._tipeSet && acc._tipeSet.size > 0){
      acc.tipe_akun = Array.from(acc._tipeSet).join(" / ");
    }
    delete acc._tipeSet;
  });

  // Tambahkan otomatis akun ringkasan Depresiasi Biaya Peralatan Kerja & Depresiasi Perlengkapan Kantor
  const assetDep = computeAdminAssetDepreciation(list);
  assetDep.depAccounts.forEach(depAcc => {
    byAkun[depAcc.nama] = depAcc;
  });
  return byAkun;
}

function collapseAdminDetailItems(detailItems, expandMonthly){
  const list = (detailItems || []).filter(di => {
    const t = computeAdminDetailLineTotal(di);
    return (di.nama && String(di.nama).trim() !== "") || t > 0;
  });

  if(expandMonthly){
    const expandedList = [];
    list.forEach(di => {
      if(di.bulan === "setiap_bulan"){
        MONTH_KEYS.forEach((mk, mi) => {
          const fallbackBid = di.budget_id && String(di.budget_id).startsWith("DEP-")
            ? `${di.budget_id}-${String(mi + 1).padStart(2, "0")}`
            : (di.budget_id || "-");
          expandedList.push(Object.assign({}, di, { budget_id: fallbackBid, bulan: mk }));
        });
      } else {
        expandedList.push(di);
      }
    });
    const grouped = {};
    expandedList.forEach(di => {
      const harga = Number(di.harga)||0;
      const qty = Number(di.qty)||0;
      const total = computeAdminDetailLineTotal(di);
      const dept = di._departemen || "";
      const proyek = di._proyek || "";
      const bid = di.budget_id || "-";
      const ns = di.no_sumber || "";
      const np = di.nama_pihak || "";
      const tp = di.tipe_pihak || "";
      const na = di.no_akun || "";
      const ta = di.tipe_akun || "";
      const at = di.asset_type || "";
      const ak = di._akun || "";
      const pur = di.purchasing_status === "Terverifikasi" ? "V" : (di.purchasing_marked || di.purchasing_status === "Ditandai" ? "M" : "");
      const key = [ak, dept, proyek, bid, ns, np, tp, na, ta, at, pur, di.nama||"", di.keterangan||"", di.bulan||"-", di.satuan||"", harga].join("||");
      if(!grouped[key]){
        grouped[key] = {budget_id: bid, edit_budget_id: bid, _akun: ak, _raw_nama: di._raw_nama || di.nama || "", no_sumber: ns, departemen: dept, proyek: proyek, nama_pihak: np, tipe_pihak: tp, no_akun: na, tipe_akun: ta, asset_type: at, purchasing_marked: di.purchasing_marked, purchasing_status: di.purchasing_status, nama:di.nama, keterangan:di.keterangan, bulan:di.bulan, satuan:di.satuan, qty:0, harga:harga, monthlyTotal:0, annualTotal:0, isRecurring: false};
      }
      grouped[key].qty += qty;
      grouped[key].monthlyTotal += total;
      grouped[key].annualTotal += total;
    });
    return Object.values(grouped).sort((x, y)=>String(x._akun||"").localeCompare(String(y._akun||"")) || (MONTH_KEYS.indexOf(x.bulan||"-"))-(MONTH_KEYS.indexOf(y.bulan||"-")) || String(x.budget_id||"").localeCompare(String(y.budget_id||"")));
  }

  // Ringkas item yang identik di 12 bulan (jan..des) menjadi 1 baris "01–12"
  const groups = new Map();
  list.forEach(di => {
    const harga = Number(di.harga)||0;
    const qty = Number(di.qty)||0;
    const total = computeAdminDetailLineTotal(di);
    const dept = di._departemen || "";
    const proyek = di._proyek || "";
    const ns = di.no_sumber || "";
    const np = di.nama_pihak || "";
    const tp = di.tipe_pihak || "";
    const na = di.no_akun || "";
    const ta = di.tipe_akun || "";
    const at = di.asset_type || "";
    const ak = di._akun || "";
    const pur = di.purchasing_status === "Terverifikasi" ? "V" : (di.purchasing_marked || di.purchasing_status === "Ditandai" ? "M" : "");
    const key = [ak, dept, proyek, ns, np, tp, na, ta, at, pur, di.nama||"", di.keterangan||"", qty, di.satuan||"", harga, total].join("||");
    if(!groups.has(key)) groups.set(key, []);
    groups.get(key).push(Object.assign({}, di, {_qty: qty, _harga: harga, _total: total, _dept: dept, _proyek: proyek, _ns: ns, _np: np, _tp: tp, _na: na, _ta: ta, _at: at}));
  });

  const rows = [];
  groups.forEach(group => {
    const byMonth = {};
    const directRecurring = [];
    group.forEach(item => {
      if(item.bulan === "setiap_bulan"){
        directRecurring.push(item);
      } else {
        if(!byMonth[item.bulan]) byMonth[item.bulan] = [];
        byMonth[item.bulan].push(item);
      }
    });
    directRecurring.forEach(item => {
      rows.push({
        budget_id: item.budget_id || "-", edit_budget_id: item.budget_id || "-", _akun: item._akun || "", _raw_nama: item._raw_nama || item.nama || "", no_sumber: item._ns,
        departemen: item._dept, proyek: item._proyek, nama_pihak: item._np, tipe_pihak: item._tp, no_akun: item._na, tipe_akun: item._ta, asset_type: item._at,
        purchasing_marked: item.purchasing_marked, purchasing_status: item.purchasing_status,
        nama: item.nama, keterangan: item.keterangan,
        bulan: "setiap_bulan", satuan: item.satuan, qty: item._qty, harga: item._harga,
        monthlyTotal: item._total, annualTotal: item._total * 12, isRecurring: true
      });
    });
    while(MONTH_KEYS.every(m => byMonth[m] && byMonth[m].length)){
      const poppedList = MONTH_KEYS.map(m => byMonth[m].pop());
      const sample = poppedList[0] || group[0];
      const firstBid = poppedList[0] && poppedList[0].budget_id ? poppedList[0].budget_id : (sample.budget_id || "-");
      const lastBid = poppedList[11] && poppedList[11].budget_id ? poppedList[11].budget_id : "";
      const rangeBid = (firstBid && firstBid !== "-" && lastBid && lastBid !== firstBid)
        ? `${firstBid}..${lastBid.replace(/^BG\d+-/, "")}`
        : firstBid;
      rows.push({
        budget_id: rangeBid, edit_budget_id: firstBid, _akun: sample._akun || "", _raw_nama: sample._raw_nama || sample.nama || "", no_sumber: sample._ns,
        departemen: sample._dept, proyek: sample._proyek, nama_pihak: sample._np, tipe_pihak: sample._tp, no_akun: sample._na, tipe_akun: sample._ta, asset_type: sample._at,
        purchasing_marked: sample.purchasing_marked, purchasing_status: sample.purchasing_status,
        nama: sample.nama, keterangan: sample.keterangan,
        bulan: "setiap_bulan", satuan: sample.satuan, qty: sample._qty, harga: sample._harga,
        monthlyTotal: sample._total, annualTotal: sample._total * 12, isRecurring: true
      });
    }
    Object.values(byMonth).forEach(monthItems => {
      monthItems.forEach(item => {
        rows.push({
          budget_id: item.budget_id || "-", edit_budget_id: item.budget_id || "-", _akun: item._akun || "", _raw_nama: item._raw_nama || item.nama || "", no_sumber: item._ns,
          departemen: item._dept, proyek: item._proyek, nama_pihak: item._np, tipe_pihak: item._tp, no_akun: item._na, tipe_akun: item._ta, asset_type: item._at,
          purchasing_marked: item.purchasing_marked, purchasing_status: item.purchasing_status,
          nama: item.nama, keterangan: item.keterangan,
          bulan: item.bulan, satuan: item.satuan, qty: item._qty, harga: item._harga,
          monthlyTotal: item._total, annualTotal: item._total, isRecurring: false
        });
      });
    });
  });

  return rows.sort((a, b) => {
    if(a.isRecurring !== b.isRecurring) return a.isRecurring ? -1 : 1;
    const akCmp = String(a._akun || "").localeCompare(String(b._akun || ""));
    if(akCmp !== 0) return akCmp;
    const mDiff = MONTH_KEYS.indexOf(a.bulan||"-") - MONTH_KEYS.indexOf(b.bulan||"-");
    if(mDiff !== 0) return mDiff;
    return b.annualTotal - a.annualTotal;
  });
}

function buildDetailItemsTableHtml(detailItems, expandMonthly, showDeptCols, editCtx){
  const items = collapseAdminDetailItems(detailItems, expandMonthly);
  if(items.length === 0){
    return '<p class="muted" style="padding:16px; text-align:center;">Belum ada detail item.</p>';
  }
  const ctx = editCtx && typeof editCtx === "object" ? editCtx : {};
  const showEditCol = !ctx.isAutoDep;
  const showAkunCol = !!ctx.showAkunCol;
  let html = `<div class="modal-table-scroll"><table style="width:100%; border-collapse:collapse; font-size:.82rem;">
    <thead><tr style="background:#eef4fb;">
      <th>ID Budget</th>
      ${showDeptCols ? '<th>Departemen</th><th>Proyek</th>' : ''}
      ${showAkunCol ? '<th>Nama Akun</th>' : ''}
      <th>Pelanggan / Pemasok</th>
      <th>No. Akun</th>
      <th>Nomor Sumber</th>
      <th>Tipe Akun</th>
      <th>Nama Item &amp; Asset</th>
      <th>Keterangan</th>
      <th style="text-align:center;">Bulan</th>
      <th style="text-align:right;">Qty</th>
      <th>Satuan</th>
      <th style="text-align:right;">Harga Satuan</th>
      <th style="text-align:right;">Total/Bulan</th>
      <th style="text-align:right;">Total/Tahun</th>
      ${showEditCol ? '<th style="text-align:center;">Aksi</th>' : ''}
    </tr></thead>
    <tbody>`;
  items.forEach(di => {
    const budgetIdHtml = di.budget_id && di.budget_id !== "-"
      ? `<span class="budget-id-pill">${escapeHtml(di.budget_id)}</span>`
      : `<span class="muted">-</span>`;
    const noSumberHtml = di.no_sumber
      ? `<span class="no-sumber-pill">${escapeHtml(di.no_sumber)}</span>`
      : `<span class="muted">-</span>`;
    const bulanBadge = di.isRecurring
      ? '<span class="badge badge-akun" title="Setiap Bulan (01 s/d 12)">01–12</span>'
      : `<span class="mon" style="font-weight:700;">${escapeHtml(getAdminMonthNumberStr(di.bulan))}</span>`;
    const pihakHtml = di.nama_pihak && di.nama_pihak !== "-" ? `<span class="vendor-badge">${escapeHtml(di.nama_pihak)}</span>` : '<span class="muted">-</span>';
    const noAkunHtml = di.no_akun ? `<span class="gl-code-badge">${escapeHtml(di.no_akun)}</span>` : '<span class="gl-missing-badge">-</span>';
    const tipeAkunHtml = di.tipe_akun ? `<span class="tipe-akun-badge ${getTipeAkunBadgeClass(di.tipe_akun)}">${escapeHtml(di.tipe_akun)}</span>` : '<span class="muted">-</span>';
    const assetHtml = di.asset_type === "Asset"
      ? ` <span class="asset-badge">Asset</span>`
      : (di.asset_type === "Non Asset"
          ? ` <span class="non-asset-badge">Non Asset</span>`
          : (di.asset_type === "Depresiasi Otomatis" ? ` <span class="auto-dep-badge">Otomatis</span>` : ""));
    const purHtml = di.purchasing_status === "Terverifikasi"
      ? ` <span class="purchasing-mark-btn state-verified" style="padding:1px 6px; font-size:.69rem;">✅ Terverifikasi</span>`
      : (di.purchasing_marked || di.purchasing_status === "Ditandai" ? ` <span class="purchasing-mark-btn state-marked" style="padding:1px 6px; font-size:.69rem;">🏷️ Ditandai</span>` : "");
    const targetAkun = di._akun || ctx.akun || "";
    const targetDept = di.departemen || ctx.departemen || "";
    const targetProy = di.proyek || ctx.proyek || "";
    const encodedPayload = encodeURIComponent(JSON.stringify({
      dept: targetDept,
      proyek: targetProy,
      akun: targetAkun,
      bid: di.edit_budget_id || di.budget_id || "",
      item: di._raw_nama || di.nama || "",
      bulan: di.bulan || ""
    }));
    const editBtnHtml = showEditCol
      ? `<td style="text-align:center; white-space:nowrap;">${targetDept && targetAkun ? `<button type="button" class="btn btn-outline btn-xs" onclick="bukaEditDiKuesionerEncoded('${encodedPayload}')" title="Buka Tab Baru ke Kuesioner &amp; langsung Edit item ini">✏️ Edit</button>` : '<span class="muted">-</span>'}</td>`
      : '';
    html += `<tr>
      <td style="text-align:center;">${budgetIdHtml}</td>
      ${showDeptCols ? `<td style="font-weight:600;">${escapeHtml(di.departemen||"-")}</td><td>${escapeHtml(di.proyek||"-")}</td>` : ''}
      ${showAkunCol ? `<td style="font-weight:600; color:var(--primary-dark); white-space:normal; min-width:140px;">${escapeHtml(di._akun || "-")}</td>` : ''}
      <td>${pihakHtml}</td>
      <td>${noAkunHtml}</td>
      <td style="text-align:center;">${noSumberHtml}</td>
      <td>${tipeAkunHtml}</td>
      <td style="font-weight:600; white-space:normal; min-width:150px;">${escapeHtml(di.nama)}${assetHtml}${purHtml}</td>
      <td style="color:var(--muted); white-space:normal; min-width:180px; max-width:340px;">${escapeHtml(di.keterangan||"-")}</td>
      <td style="text-align:center;">${bulanBadge}</td>
      <td style="text-align:right;" class="mon">${di.qty.toLocaleString("id-ID")}</td>
      <td>${escapeHtml(di.satuan||"-")}</td>
      <td style="text-align:right;" class="mon">Rp ${fmtRp(di.harga)}</td>
      <td style="text-align:right;" class="mon">Rp ${fmtRp(di.monthlyTotal)}</td>
      <td style="text-align:right; font-weight:700;" class="mon">Rp ${fmtRp(di.annualTotal)}</td>
      ${editBtnHtml}
    </tr>`;
  });
  const gt = items.reduce((s, d) => s + d.annualTotal, 0);
  const colSpan = 12 + (showDeptCols ? 2 : 0) + (showAkunCol ? 1 : 0);
  html += `<tr style="background:#dde7f0; font-weight:700;"><td colspan="${colSpan}">Total Detail Item</td><td style="text-align:right;" class="mon">Rp ${fmtRp(gt)}</td>${showEditCol ? '<td></td>' : ''}</tr>`;
  html += `</tbody></table></div>`;
  return html;
}

function renderTabelAkun(){
  const byAkun = buildFilteredAkunMap();
  const arr = Object.values(byAkun).sort((a,b)=>b.total-a.total);
  filteredAkunList = arr;
  const tb = document.getElementById("tbodyAkun");
  tb.innerHTML = "";
  arr.forEach(a=>{
    const tr = document.createElement("tr");
    tr.dataset.akun = a.nama;
    tr.style.cursor = "pointer";
    if(a.is_auto_depreciation) tr.className = "row-auto-dep";
    if(selectedAkun === a.nama) tr.style.backgroundColor = "#eef4fb";
    const autoDepBadge = a.is_auto_depreciation
      ? `<span class="auto-dep-badge" title="Dihitung otomatis dari Asset ${escapeHtml(a.source_akun || "")} dibagi ${a.depreciation_years} tahun">🤖 Otomatis &divide; ${a.depreciation_years} Thn</span>`
      : "";
    tr.innerHTML = `
      <td style="font-weight:600;">
        <div>${escapeHtml(a.nama)} ${autoDepBadge}</div>
        ${renderGlBadgesHtml(a.no_akun, a.tipe_akun)}
      </td>
      <td style="font-size:.8rem;color:var(--muted);">${escapeHtml(a.kategori)}</td>
      ${a.monthly.map((v, mIdx)=>`<td class="mon calc-cell month-cell" data-midx="${mIdx}" title="Klik untuk melihat rincian ${escapeHtml(a.nama)} bulan ${MONTH_LABELS[mIdx]}" style="${v>0?'color:var(--primary-dark); text-decoration:underline; cursor:pointer;':''}">${v>0?fmtRp(v):"0"}</td>`).join("")}
      <td class="mon calc-total">${fmtRp(a.total)}</td>
      <td class="mon calc-cell">${a.count}</td>
      <td style="text-align:center;">
        <button class="btn btn-outline btn-sm" type="button">Lihat</button>
      </td>
    `;
    tr.addEventListener("click", () => {
      highlightSelectedAkunRow(a.nama);
      selectedAkun = a.nama;
      renderDetailItemPanel(a);
      bukaDetailAkun(a, null);
    });
    tr.querySelectorAll(".month-cell").forEach(cell => {
      cell.addEventListener("click", e => {
        e.stopPropagation();
        const mIdx = Number(cell.dataset.midx);
        highlightSelectedAkunRow(a.nama);
        selectedAkun = a.nama;
        renderDetailItemPanel(a);
        bukaDetailAkun(a, mIdx);
      });
    });
    tr.querySelector("button").addEventListener("click", e => {
      e.stopPropagation();
      lihatDetailItem(a.nama, true);
    });
    tb.appendChild(tr);
  });
  // Grand total footer
  const gt = MONTH_KEYS.map((_,i)=>arr.reduce((s,a)=>s+a.monthly[i],0));
  const gTotal = arr.reduce((s,a)=>s+a.total,0);
  MONTH_KEYS.forEach((k,i)=>{
    document.getElementById("gt"+k.charAt(0).toUpperCase()+k.slice(1)).textContent = fmtRp(gt[i]);
  });
  document.getElementById("gtTotal").textContent = fmtRp(gTotal);

  if(selectedAkun){
    const current = arr.find(x=>x.nama===selectedAkun);
    if(current){
      renderDetailItemPanel(current);
    }else{
      selectedAkun = null;
      renderDetailItemPanel(null);
    }
  }
}

function highlightSelectedAkunRow(namaAkun){
  document.querySelectorAll("#tbodyAkun tr").forEach(r=>{
    if(r.dataset.akun && r.dataset.akun === namaAkun){
      r.style.backgroundColor="#eef4fb";
    }else{
      r.style.backgroundColor="";
    }
  });
}

function lihatDetailItem(namaAkun, openModal){
  const a = filteredAkunList.find(x=>x.nama===namaAkun) || (summary.by_akun||[]).find(x=>x.nama===namaAkun);
  if(a){
    selectedAkun = namaAkun;
    renderDetailItemPanel(a);
    highlightSelectedAkunRow(namaAkun);
    if(openModal) bukaDetailAkun(a, null);
  }
}

function buildAssetSourceItemsTableHtml(a){
  if(!a || !a.is_auto_depreciation || !Array.isArray(a.asset_sources) || a.asset_sources.length === 0) return "";
  const sources = a.asset_sources;
  const totalAsset = sources.reduce((s, x) => s + (Number(x.asset_annual_total) || 0), 0);
  const totalDepBln = sources.reduce((s, x) => s + (Number(x.dep_monthly) || 0), 0);
  const totalDepThn = sources.reduce((s, x) => s + (Number(x.dep_annual) || 0), 0);
  let rowsHtml = sources.map((src, idx) => {
    const jadLabel = getAdminMonthNumberStr(src.bulan);
    const bidHtml = src.budget_id && src.budget_id !== "-"
      ? `<span class="budget-id-pill">${escapeHtml(src.budget_id)}</span>`
      : `<span class="muted">-</span>`;
    const nsHtml = src.no_sumber
      ? `<span class="no-sumber-pill">${escapeHtml(src.no_sumber)}</span>`
      : `<span class="muted">-</span>`;
    const encodedSrc = encodeURIComponent(JSON.stringify({
      dept: src.departemen,
      proyek: src.proyek,
      akun: a.source_akun || "",
      bid: src.budget_id || "",
      item: src.nama || "",
      bulan: src.bulan || ""
    }));
    return `<tr>
      <td style="text-align:center;">${bidHtml}</td>
      <td class="mon" style="text-align:center;">${idx + 1}</td>
      <td style="font-weight:600;">${escapeHtml(src.departemen)}</td>
      <td>${escapeHtml(src.proyek)}</td>
      <td style="text-align:center;">${nsHtml}</td>
      <td>${src.nama_pihak && src.nama_pihak !== "-" ? `<span class="vendor-badge">${escapeHtml(src.nama_pihak)}</span>` : '<span class="muted">-</span>'}</td>
      <td style="font-weight:700; white-space:normal; min-width:160px;">${escapeHtml(src.nama)} <span class="asset-badge">Asset</span></td>
      <td style="color:var(--muted); white-space:normal; min-width:150px;">${escapeHtml(src.keterangan || "-")}</td>
      <td class="mon" style="text-align:center; font-weight:700;">${escapeHtml(jadLabel)}</td>
      <td class="mon" style="text-align:right;">${Number(src.qty || 0).toLocaleString("id-ID")}</td>
      <td>${escapeHtml(src.satuan || "-")}</td>
      <td class="mon" style="text-align:right;">Rp ${fmtRp(src.harga)}</td>
      <td class="mon" style="text-align:right; font-weight:700; color:#4c1d95;">Rp ${fmtRp(src.asset_annual_total)}</td>
      <td class="mon" style="text-align:right; font-weight:700; color:#1d4ed8;">Rp ${fmtRp(src.dep_monthly)}</td>
      <td class="mon" style="text-align:right; font-weight:800; color:var(--primary-dark);">Rp ${fmtRp(src.dep_annual)}</td>
      <td style="text-align:center; white-space:nowrap;"><button type="button" class="btn btn-outline btn-xs" onclick="bukaEditDiKuesionerEncoded('${encodedSrc}')" title="Edit item Asset ini di Kuesioner (Tab Baru)">✏️ Edit</button></td>
    </tr>`;
  }).join("");

  return `
    <h4 style="margin:16px 0 8px 0; color:#4c1d95;">3. Rincian Barang Sumber Asset (${escapeHtml(a.source_akun || "")} &ge; Rp ${fmtRp(a.asset_threshold || 5000000)})</h4>
    <div class="modal-table-scroll">
      <table style="width:100%; border-collapse:collapse; font-size:.82rem;">
        <thead><tr style="background:#f3e8ff; color:#4c1d95;">
          <th>ID Budget</th>
          <th style="text-align:center;">No</th>
          <th>Departemen</th>
          <th>Proyek</th>
          <th>Nomor Sumber</th>
          <th>Pemasok / Vendor</th>
          <th>Nama Barang Asset</th>
          <th>Spesifikasi / Ket</th>
          <th style="text-align:center;">Bulan</th>
          <th style="text-align:right;">Qty</th>
          <th>Satuan</th>
          <th style="text-align:right;">Harga Satuan Asset</th>
          <th style="text-align:right;">Total Nilai Asset</th>
          <th style="text-align:right;">Depresiasi / Bln</th>
          <th style="text-align:right;">Depresiasi / Thn</th>
          <th style="text-align:center;">Aksi</th>
        </tr></thead>
        <tbody>
          ${rowsHtml}
          <tr style="background:#ede9fe; font-weight:800; color:#4c1d95;">
            <td colspan="12">TOTAL ASSET &amp; DEPRESIASI (${sources.length} item &bull; &divide; ${a.depreciation_years || 5} Thn)</td>
            <td class="mon" style="text-align:right;">Rp ${fmtRp(totalAsset)}</td>
            <td class="mon" style="text-align:right;">Rp ${fmtRp(totalDepBln)}</td>
            <td class="mon" style="text-align:right;">Rp ${fmtRp(totalDepThn)}</td>
            <td></td>
          </tr>
        </tbody>
      </table>
    </div>
  `;
}

function renderDetailItemPanel(a){
  const container = document.getElementById("detailItemContainer");
  const headerHtml = `<h4 style="margin:0 0 12px 0; color:var(--primary-dark); font-weight:800;">📦 Detail Item per Akun (Rencana Pembelian)</h4>`;
  if(!a){
    container.innerHTML = `${headerHtml}<div style="max-height:450px; overflow-y:auto; border:1px solid var(--border); border-radius:10px; background:#fdfdfd; padding:16px;"><p class="muted" style="padding:20px; text-align:center;">Pilih akun di tabel di atas untuk melihat detail item-nya.</p></div>`;
    return;
  }
  if(!a.detail_items || a.detail_items.length===0){
    container.innerHTML = `${headerHtml}<div style="max-height:450px; overflow-y:auto; border:1px solid var(--border); border-radius:10px; background:#fdfdfd; padding:16px;"><p class="muted" style="padding:20px; text-align:center;">Belum ada detail item untuk akun ini.</p></div>`;
    return;
  }
  const tableHtml = buildDetailItemsTableHtml(a.detail_items, detailExpandMonthly, true, { akun: a.is_auto_depreciation ? a.source_akun : a.nama, isAutoDep: !!a.is_auto_depreciation });
  const assetSrcHtml = buildAssetSourceItemsTableHtml(a);
  container.innerHTML = `${headerHtml}<div style="max-height:540px; overflow-y:auto; border:1px solid var(--border); border-radius:10px; background:#fdfdfd; padding:16px;">
    <div style="margin-bottom:12px; display:flex; flex-wrap:wrap; justify-content:space-between; align-items:center; gap:8px;">
      <div><strong style="color:var(--primary-dark);">${escapeHtml(a.nama)}</strong> (${a.count} ${a.is_auto_depreciation ? "item Asset" : "pengisian"} &bull; Total: <b>Rp ${fmtRp(a.total)}</b>)</div>
      <label style="font-size:.82rem; display:flex; align-items:center; gap:6px; cursor:pointer;">
        <input type="checkbox" id="chkExpandMonthlyDetail" ${detailExpandMonthly?"checked":""}>
        Tampilkan rincian tiap bulan (tanpa ringkas Setiap Bulan)
      </label>
    </div>${tableHtml}${assetSrcHtml}</div>`;
  const chk = document.getElementById("chkExpandMonthlyDetail");
  if(chk){
    chk.addEventListener("change", e => {
      detailExpandMonthly = e.target.checked;
      renderDetailItemPanel(a);
    });
  }
}

function bukaDetailAkun(a, monthIdx){
  activeDetailRingkasanContext = { type: "akun", akunNama: a.nama, monthIdx: (monthIdx !== null && monthIdx !== undefined) ? monthIdx : null };
  const mKey = monthIdx !== null && monthIdx !== undefined ? MONTH_KEYS[monthIdx] : null;
  const mLabel = monthIdx !== null && monthIdx !== undefined ? MONTH_LABELS[monthIdx] + " 2027" : "Semua Bulan (Jan–Des 2027)";
  document.getElementById("judulDetailRingkasan").textContent = `📑 Rincian Akun: ${a.nama} — ${mLabel}`;

  const subs = (a.submissions || []).filter(sub => mKey === null || sub.monthly[monthIdx] > 0);
  const filteredDetails = (a.detail_items || []).filter(di => {
    if(mKey === null) return true;
    return di.bulan === mKey || di.bulan === "setiap_bulan";
  });

  const periodTotal = mKey !== null ? a.monthly[monthIdx] : a.total;
  const depMetaNote = a.is_auto_depreciation
    ? ` &nbsp;|&nbsp; <strong>Basis Asset (${escapeHtml(a.source_akun || "")}):</strong> Rp ${fmtRp(a.asset_basis || 0)} (${a.count || 0} item &divide; ${a.depreciation_years || 5} Thn)`
    : "";
  let html = `
    <div class="price-global-match" style="margin-top:0;">
      <strong>Akun:</strong> ${escapeHtml(a.nama)} (${escapeHtml(a.kategori)}) &nbsp;|&nbsp;
      <strong>Periode:</strong> ${escapeHtml(mLabel)} &nbsp;|&nbsp;
      <strong>Total Kebutuhan:</strong> Rp ${fmtRp(periodTotal)}${depMetaNote}
    </div>
    <h4 style="margin:12px 0 8px 0; color:var(--primary-dark);">1. Rincian per Departemen &amp; Proyek</h4>
    <div class="modal-table-scroll" style="margin-bottom:16px;">
      <table style="width:100%; border-collapse:collapse; font-size:.84rem;">
        <thead><tr style="background:#eef4fb;">
          <th>Departemen</th><th>Proyek</th><th>Pengisi</th>
          ${mKey !== null ? `<th style="text-align:right;">${MONTH_SHORT[monthIdx]}</th>` : MONTH_SHORT.map(m=>`<th style="text-align:right;">${m}</th>`).join("")}
          <th style="text-align:right;">Total/Tahun</th>
          <th style="text-align:center;">Aksi</th>
        </tr></thead>
        <tbody>
  `;
  if(subs.length === 0){
    html += `<tr><td colspan="${mKey !== null ? 6 : 17}" class="muted" style="text-align:center;">Tidak ada pengisian pada periode ini.</td></tr>`;
  } else {
    const targetSubAkun = a.is_auto_depreciation ? (a.source_akun || a.nama) : a.nama;
    subs.forEach(sub => {
      const encSub = encodeURIComponent(JSON.stringify({ dept: sub.departemen, proyek: sub.proyek || "", akun: targetSubAkun }));
      html += `<tr>
        <td style="font-weight:600;">${escapeHtml(sub.departemen)}</td>
        <td>${escapeHtml(sub.proyek)}</td>
        <td style="white-space:normal; min-width:160px;">${escapeHtml(sub.nama_pengisi)}</td>
        ${mKey !== null ? `<td style="text-align:right; font-weight:700;">Rp ${fmtRp(sub.monthly[monthIdx])}</td>` : sub.monthly.map(v=>`<td style="text-align:right;">${v>0?fmtRp(v):"0"}</td>`).join("")}
        <td style="text-align:right; font-weight:700;">Rp ${fmtRp(sub.total)}</td>
        <td style="text-align:center; white-space:nowrap;"><button type="button" class="btn btn-outline btn-xs" onclick="bukaEditDiKuesionerEncoded('${encSub}')" title="Buka Tab Baru Kuesioner akun ini">✏️ Edit</button></td>
      </tr>`;
    });
    const subColMonthly = MONTH_KEYS.map((_, mi) => subs.reduce((s, x) => s + (Number(x.monthly[mi]) || 0), 0));
    const subColTotal = subs.reduce((s, x) => s + (Number(x.total) || 0), 0);
    html += `<tr style="background:#dde7f0; font-weight:800;">
      <td colspan="3">TOTAL KESELURUHAN (${subs.length} baris)</td>
      ${mKey !== null ? `<td style="text-align:right;">Rp ${fmtRp(subColMonthly[monthIdx])}</td>` : subColMonthly.map(v=>`<td style="text-align:right;">${fmtRp(v)}</td>`).join("")}
      <td style="text-align:right;">Rp ${fmtRp(subColTotal)}</td>
      <td></td>
    </tr>`;
  }
  html += `</tbody></table></div>`;
  html += `<h4 style="margin:12px 0 8px 0; color:var(--primary-dark);">2. Rincian Detail Item${a.is_auto_depreciation ? " (Beban Depresiasi per Item Asset)" : ""}</h4>`;
  if(mKey !== null){
    const monthItems = filteredDetails.map(di => Object.assign({}, di, {bulan: mKey}));
    html += buildDetailItemsTableHtml(monthItems, true, true, { akun: a.is_auto_depreciation ? a.source_akun : a.nama, isAutoDep: !!a.is_auto_depreciation });
  } else {
    html += buildDetailItemsTableHtml(filteredDetails, false, true, { akun: a.is_auto_depreciation ? a.source_akun : a.nama, isAutoDep: !!a.is_auto_depreciation });
  }
  html += buildAssetSourceItemsTableHtml(a);
  document.getElementById("bodyDetailRingkasan").innerHTML = html;
  document.getElementById("modalDetailRingkasan").style.display = "block";
  document.getElementById("modalDetailRingkasan").setAttribute("aria-hidden", "false");
}

function bukaDetailBulan(monthIdx){
  activeDetailRingkasanContext = { type: "bulan", monthIdx };
  const mKey = MONTH_KEYS[monthIdx];
  const mLabel = MONTH_LABELS[monthIdx] + " 2027";
  const byAkun = buildFilteredAkunMap();
  const akunRows = Object.values(byAkun).filter(a => a.monthly[monthIdx] > 0).sort((a,b) => b.monthly[monthIdx] - a.monthly[monthIdx]);
  const monthGrandTotal = akunRows.reduce((s, a) => s + a.monthly[monthIdx], 0);

  document.getElementById("judulDetailRingkasan").textContent = `💰 Rincian Kebutuhan Bulan ${mLabel}`;
  let html = `
    <div class="price-global-match" style="margin-top:0;">
      <strong>Bulan:</strong> ${escapeHtml(mLabel)} &nbsp;|&nbsp;
      <strong>Akun Aktif:</strong> ${akunRows.length} akun &nbsp;|&nbsp;
      <strong>Total Bulan Ini:</strong> Rp ${fmtRp(monthGrandTotal)}
    </div>
    <h4 style="margin:12px 0 8px 0; color:var(--primary-dark);">1. Rincian per Akun</h4>
    <div class="modal-table-scroll" style="margin-bottom:16px;">
      <table style="width:100%; border-collapse:collapse; font-size:.84rem;">
        <thead><tr style="background:#eef4fb;">
          <th>Nama Akun</th><th>Kategori</th><th style="text-align:center;">Pengisian</th><th style="text-align:right;">Kebutuhan ${MONTH_SHORT[monthIdx]}</th>
        </tr></thead>
        <tbody>
  `;
  const allMonthDetails = [];
  if(akunRows.length === 0){
    html += '<tr><td colspan="4" class="muted" style="text-align:center;">Tidak ada kebutuhan di bulan ini.</td></tr>';
  } else {
    akunRows.forEach(a => {
      html += `<tr>
        <td style="font-weight:600;">${escapeHtml(a.nama)}</td>
        <td style="color:var(--muted);">${escapeHtml(a.kategori)}</td>
        <td style="text-align:center;">${a.count}</td>
        <td style="text-align:right; font-weight:700;">Rp ${fmtRp(a.monthly[monthIdx])}</td>
      </tr>`;
      (a.detail_items || []).forEach(di => {
        if(di.bulan === mKey || di.bulan === "setiap_bulan"){
          allMonthDetails.push(Object.assign({}, di, {
            _akun: a.is_auto_depreciation ? (a.source_akun || a.nama) : a.nama,
            _raw_nama: di._raw_nama || di.nama || "",
            nama: `[${a.nama}] ${di.nama || ""}`,
            bulan: mKey
          }));
        }
      });
    });
    html += `<tr style="background:#dde7f0; font-weight:700;"><td colspan="3">TOTAL ${escapeHtml(mLabel.toUpperCase())}</td><td style="text-align:right;">Rp ${fmtRp(monthGrandTotal)}</td></tr>`;
  }
  html += `</tbody></table></div>`;
  html += `<h4 style="margin:12px 0 8px 0; color:var(--primary-dark);">2. Rincian Seluruh Detail Item di ${escapeHtml(mLabel)}</h4>`;
  html += buildDetailItemsTableHtml(allMonthDetails, true, true, { isAutoDep: false });
  document.getElementById("bodyDetailRingkasan").innerHTML = html;
  document.getElementById("modalDetailRingkasan").style.display = "block";
  document.getElementById("modalDetailRingkasan").setAttribute("aria-hidden", "false");
}

function bukaShowDataById(subId){
  const s = submissions.find(x => x.id === subId);
  if(s) bukaShowData(s);
}

function bukaDetailAkunByNama(akunNama){
  const byAkun = buildFilteredAkunMap();
  const acc = byAkun[akunNama];
  if(acc) bukaDetailAkun(acc, null);
}

function renderKpiBreakdownTable(title, colLabel, rowsMap, totalPurchase, totalDep, grandTotal){
  const rows = Object.entries(rowsMap).map(([name, info]) => {
    const subTotal = info.purchase + info.dep;
    const pct = grandTotal > 0 ? ((subTotal / grandTotal) * 100).toFixed(1) : "0.0";
    return { name, count: info.count, purchase: info.purchase, dep: info.dep, total: subTotal, pct };
  }).sort((a, b) => b.total - a.total);
  const bodyHtml = rows.length === 0
    ? `<tr><td colspan="7" class="muted" style="text-align:center;">Tidak ada data pada filter aktif.</td></tr>`
    : rows.map((r, i) => `<tr>
        <td class="mon" style="text-align:center;">${i + 1}</td>
        <td style="font-weight:700;">${escapeHtml(r.name)}</td>
        <td class="mon" style="text-align:center;">${r.count}</td>
        <td class="mon" style="text-align:right;">Rp ${fmtRp(r.purchase)}</td>
        <td class="mon" style="text-align:right; color:#6d28d9;">Rp ${fmtRp(r.dep)}</td>
        <td class="mon" style="text-align:right; font-weight:800; color:var(--primary-dark);">Rp ${fmtRp(r.total)}</td>
        <td class="mon" style="text-align:right;">${r.pct}%</td>
      </tr>`).join("") + `
      <tr style="background:#dde7f0; font-weight:800;">
        <td colspan="3">TOTAL KESELURUHAN (${rows.length} ${escapeHtml(colLabel.toLowerCase())})</td>
        <td class="mon" style="text-align:right;">Rp ${fmtRp(totalPurchase)}</td>
        <td class="mon" style="text-align:right; color:#6d28d9;">Rp ${fmtRp(totalDep)}</td>
        <td class="mon" style="text-align:right; color:#dc2626;">Rp ${fmtRp(grandTotal)}</td>
        <td class="mon" style="text-align:right;">100%</td>
      </tr>`;
  return `
    <h4 style="margin:14px 0 8px 0; color:var(--primary-dark);">${title}</h4>
    <div class="modal-table-scroll" style="margin-bottom:14px;">
      <table style="width:100%; border-collapse:collapse; font-size:.83rem;">
        <thead><tr style="background:#eef4fb;">
          <th style="text-align:center;">No</th>
          <th>${escapeHtml(colLabel)}</th>
          <th style="text-align:center;">Pengisian</th>
          <th style="text-align:right;">Belanja Item &amp; Jasa</th>
          <th style="text-align:right;">Depresiasi Alokasi</th>
          <th style="text-align:right;">Total Budget (+ Depresiasi)</th>
          <th style="text-align:right;">Porsi (%)</th>
        </tr></thead>
        <tbody>${bodyHtml}</tbody>
      </table>
    </div>`;
}

function buildKpiDetailSubmissions(list){
  const sorted = list.slice().sort((a, b) => new Date(b.timestamp) - new Date(a.timestamp));
  const depts = new Set(sorted.map(s => getEffectiveAdminDept(s.departemen) || s.departemen).filter(Boolean));
  const proyeks = new Set(sorted.map(s => s.proyek).filter(Boolean));
  let totalAktif = 0;
  const rowsHtml = sorted.map((s, idx) => {
    const items = s.items || [];
    const filled = items.filter(it => !it.skipped).length;
    const skipped = items.filter(it => it.skipped).length;
    const subAktif = items.reduce((sum, it) => sum + (it.skipped ? 0 : (Number(it.total) || 0)), 0);
    totalAktif += subAktif;
    const encEdit = encodeURIComponent(JSON.stringify({ dept: s.departemen || "", proyek: s.proyek || "", akun: "" }));
    const idSafe = escapeHtml(s.id || "");
    return `<tr>
      <td class="mon" style="text-align:center;">${idx + 1}</td>
      <td>${escapeHtml(fmtTanggal(s.timestamp))}</td>
      <td style="font-weight:700;">${renderAdminDeptLabelHtml(s.departemen)}</td>
      <td>${escapeHtml(s.proyek || "-")}</td>
      <td>${escapeHtml(s.nama_pengisi || "-")}</td>
      <td style="text-align:center;"><span class="badge ${filled > 0 ? "badge-akun" : "badge-skip"}">${filled} diisi, ${skipped} skip</span></td>
      <td class="mon" style="text-align:right; font-weight:700;">Rp ${fmtRp(subAktif)}</td>
      <td style="text-align:center; white-space:nowrap;">
        <button type="button" class="btn btn-outline btn-xs" onclick="bukaShowDataById('${idSafe}')">📄 Show Data</button>
        <button type="button" class="btn btn-outline btn-xs" onclick="bukaEditDiKuesionerEncoded('${encEdit}')">✏️ Edit</button>
      </td>
    </tr>`;
  }).join("");
  return {
    title: `📋 Rincian Pengisian Kuesioner (${sorted.length} Data)`,
    html: `
      <div class="price-global-match" style="margin-top:0;">
        <strong>Total Pengisian:</strong> ${sorted.length} kuesioner &nbsp;|&nbsp;
        <strong>Departemen:</strong> ${depts.size} dept &nbsp;|&nbsp;
        <strong>Proyek / Site:</strong> ${proyeks.size} site &nbsp;|&nbsp;
        <strong>Total Belanja Aktif:</strong> Rp ${fmtRp(totalAktif)}
      </div>
      <div class="modal-table-scroll">
        <table style="width:100%; border-collapse:collapse; font-size:.83rem;">
          <thead><tr style="background:#eef4fb;">
            <th style="text-align:center;">No</th>
            <th>Waktu Pengisian</th>
            <th>Departemen</th>
            <th>Proyek / Site</th>
            <th>Pengisi</th>
            <th style="text-align:center;">Status Akun</th>
            <th style="text-align:right;">Total Aktif</th>
            <th style="text-align:center;">Aksi</th>
          </tr></thead>
          <tbody>
            ${sorted.length ? rowsHtml : '<tr><td colspan="8" class="muted" style="text-align:center;">Belum ada pengisian kuesioner pada filter aktif.</td></tr>'}
            ${sorted.length ? `<tr style="background:#dde7f0; font-weight:800;"><td colspan="6">TOTAL BELANJA AKTIF (${sorted.length} pengisian)</td><td class="mon" style="text-align:right;">Rp ${fmtRp(totalAktif)}</td><td></td></tr>` : ""}
          </tbody>
        </table>
      </div>`
  };
}

function buildKpiDetailPurchase(list){
  const byAkun = buildFilteredAkunMap();
  const akunList = Object.values(byAkun).filter(a => !a.is_auto_depreciation && a.total > 0).sort((a, b) => b.total - a.total);
  const purchaseTotal = akunList.reduce((s, a) => s + a.total, 0);
  const byMonth = MONTH_KEYS.map(() => 0);
  akunList.forEach(a => MONTH_KEYS.forEach((_, mi) => { byMonth[mi] += a.monthly[mi] || 0; }));
  let totalItemRows = 0;
  list.forEach(s => (s.items || []).forEach(it => { if(!it.skipped) totalItemRows += (it.detail_items || []).length || 1; }));

  const rowsHtml = akunList.map((a, idx) => {
    const pct = purchaseTotal > 0 ? ((a.total / purchaseTotal) * 100).toFixed(1) : "0.0";
    const encAkun = encodeURIComponent(a.nama);
    return `<tr>
      <td class="mon" style="text-align:center;">${idx + 1}</td>
      <td style="font-weight:700;">${escapeHtml(a.nama)}</td>
      <td style="color:var(--muted);">${escapeHtml(a.kategori)}</td>
      <td class="mon" style="text-align:center;">${escapeHtml(a.no_akun || "-")}</td>
      <td style="text-align:center;">${escapeHtml(a.tipe_akun || "-")}</td>
      <td class="mon" style="text-align:center;">${a.count}</td>
      <td class="mon" style="text-align:right; font-weight:700;">Rp ${fmtRp(a.total)}</td>
      <td class="mon" style="text-align:right;">${pct}%</td>
      <td style="text-align:center;"><button type="button" class="btn btn-outline btn-xs" onclick="bukaDetailAkunByNama(decodeURIComponent('${encAkun}'))">📑 Rincian</button></td>
    </tr>`;
  }).join("");

  const monthRows = MONTH_LABELS.map((lbl, mi) => {
    const val = byMonth[mi];
    const pct = purchaseTotal > 0 ? ((val / purchaseTotal) * 100).toFixed(1) : "0.0";
    return `<tr>
      <td style="font-weight:600;">${escapeHtml(lbl)} 2027</td>
      <td class="mon" style="text-align:right; font-weight:700;">Rp ${fmtRp(val)}</td>
      <td class="mon" style="text-align:right;">${pct}%</td>
      <td style="text-align:center;"><button type="button" class="btn btn-outline btn-xs" onclick="bukaDetailBulan(${mi})">📅 Detail Bulan</button></td>
    </tr>`;
  }).join("");

  return {
    title: `💰 Rincian Belanja Item & Jasa (Rp ${fmtRp(purchaseTotal)})`,
    html: `
      <div class="price-global-match" style="margin-top:0;">
        <strong>Total Belanja Item &amp; Jasa:</strong> Rp ${fmtRp(purchaseTotal)} &nbsp;|&nbsp;
        <strong>Akun Aktif:</strong> ${akunList.length} akun &nbsp;|&nbsp;
        <strong>Estimasi Baris Item:</strong> ${totalItemRows} baris &nbsp;|&nbsp;
        <em>(Tidak termasuk Depresiasi Otomatis)</em>
      </div>
      <h4 style="margin:12px 0 8px 0; color:var(--primary-dark);">1. Rekap Belanja per Akun</h4>
      <div class="modal-table-scroll" style="margin-bottom:16px;">
        <table style="width:100%; border-collapse:collapse; font-size:.83rem;">
          <thead><tr style="background:#eef4fb;">
            <th style="text-align:center;">No</th><th>Nama Akun</th><th>Kategori</th>
            <th style="text-align:center;">No. Akun</th><th style="text-align:center;">Tipe</th>
            <th style="text-align:center;">Pengisian</th><th style="text-align:right;">Total / Tahun</th>
            <th style="text-align:right;">Porsi (%)</th><th style="text-align:center;">Aksi</th>
          </tr></thead>
          <tbody>
            ${akunList.length ? rowsHtml + `<tr style="background:#dde7f0; font-weight:800;"><td colspan="6">TOTAL BELANJA ITEM &amp; JASA</td><td class="mon" style="text-align:right;">Rp ${fmtRp(purchaseTotal)}</td><td class="mon" style="text-align:right;">100%</td><td></td></tr>` : '<tr><td colspan="9" class="muted" style="text-align:center;">Tidak ada belanja pada filter aktif.</td></tr>'}
          </tbody>
        </table>
      </div>
      <h4 style="margin:12px 0 8px 0; color:var(--primary-dark);">2. Distribusi Belanja per Bulan (Jan–Des 2027)</h4>
      <div class="modal-table-scroll">
        <table style="width:100%; border-collapse:collapse; font-size:.83rem;">
          <thead><tr style="background:#eef4fb;">
            <th>Bulan</th><th style="text-align:right;">Belanja Item &amp; Jasa</th><th style="text-align:right;">Porsi (%)</th><th style="text-align:center;">Aksi</th>
          </tr></thead>
          <tbody>${monthRows}</tbody>
        </table>
      </div>`
  };
}

function buildKpiDetailAsset(list, assetDep){
  const totalAssetCount = (assetDep.peralatan_kerja.asset_count || 0) + (assetDep.perlengkapan_kantor.asset_count || 0);
  const summaryHtml = `
    <div class="price-global-match" style="margin-top:0; display:flex; flex-wrap:wrap; justify-content:space-between; align-items:center; gap:8px;">
      <div>
        <strong>Total Asset Dibeli:</strong> Rp ${fmtRp(assetDep.total_asset)} (${totalAssetCount} item) &nbsp;|&nbsp;
        <strong>Batas Harga Satuan Asset:</strong> &ge; Rp ${fmtRp(assetDep.threshold)} &nbsp;|&nbsp;
        <strong>Non-Asset Akun Terkait:</strong> Rp ${fmtRp(assetDep.total_non_asset)}
      </div>
      <button type="button" class="btn btn-outline btn-xs" onclick="tutupDetailRingkasan(); bukaModalAssetDepSetting();">⚙️ Ubah Ketentuan Asset</button>
    </div>
    <h4 style="margin:12px 0 8px 0; color:#4c1d95;">1. Ringkasan Kategori Barang Asset vs Non-Asset</h4>
    <div class="modal-table-scroll" style="margin-bottom:14px;">
      <table style="width:100%; border-collapse:collapse; font-size:.83rem;">
        <thead><tr style="background:#f3e8ff; color:#4c1d95;">
          <th>Akun Sumber</th><th style="text-align:center;">Item Asset</th>
          <th style="text-align:right;">Nilai Asset (&ge; Rp ${fmtRp(assetDep.threshold)})</th>
          <th style="text-align:center;">Item Non-Asset</th>
          <th style="text-align:right;">Nilai Non-Asset</th>
          <th style="text-align:right;">Depresiasi / Bln</th>
          <th style="text-align:right;">Depresiasi / Thn</th>
        </tr></thead>
        <tbody>
          <tr>
            <td style="font-weight:700;">🔧 Biaya Peralatan Kerja</td>
            <td class="mon" style="text-align:center;">${assetDep.peralatan_kerja.asset_count}</td>
            <td class="mon" style="text-align:right; font-weight:700; color:#0369a1;">Rp ${fmtRp(assetDep.peralatan_kerja.asset_total)}</td>
            <td class="mon" style="text-align:center;">${assetDep.peralatan_kerja.non_asset_count}</td>
            <td class="mon" style="text-align:right;">Rp ${fmtRp(assetDep.peralatan_kerja.non_asset_total)}</td>
            <td class="mon" style="text-align:right;">Rp ${fmtRp(assetDep.peralatan_kerja.monthly_dep)}</td>
            <td class="mon" style="text-align:right; font-weight:700;">Rp ${fmtRp(assetDep.peralatan_kerja.annual_dep)}</td>
          </tr>
          <tr>
            <td style="font-weight:700;">🖥️ Biaya Perlengkapan Kantor</td>
            <td class="mon" style="text-align:center;">${assetDep.perlengkapan_kantor.asset_count}</td>
            <td class="mon" style="text-align:right; font-weight:700; color:#0369a1;">Rp ${fmtRp(assetDep.perlengkapan_kantor.asset_total)}</td>
            <td class="mon" style="text-align:center;">${assetDep.perlengkapan_kantor.non_asset_count}</td>
            <td class="mon" style="text-align:right;">Rp ${fmtRp(assetDep.perlengkapan_kantor.non_asset_total)}</td>
            <td class="mon" style="text-align:right;">Rp ${fmtRp(assetDep.perlengkapan_kantor.monthly_dep)}</td>
            <td class="mon" style="text-align:right; font-weight:700;">Rp ${fmtRp(assetDep.perlengkapan_kantor.annual_dep)}</td>
          </tr>
          <tr style="background:#ede9fe; font-weight:800; color:#4c1d95;">
            <td>TOTAL ASSET</td>
            <td class="mon" style="text-align:center;">${totalAssetCount}</td>
            <td class="mon" style="text-align:right;">Rp ${fmtRp(assetDep.total_asset)}</td>
            <td class="mon" style="text-align:center;">${assetDep.peralatan_kerja.non_asset_count + assetDep.perlengkapan_kantor.non_asset_count}</td>
            <td class="mon" style="text-align:right;">Rp ${fmtRp(assetDep.total_non_asset)}</td>
            <td class="mon" style="text-align:right;">Rp ${fmtRp(assetDep.total_dep_monthly)}</td>
            <td class="mon" style="text-align:right;">Rp ${fmtRp(assetDep.total_dep_annual)}</td>
          </tr>
        </tbody>
      </table>
    </div>`;
  const srcTables = assetDep.depAccounts.map(acc => buildAssetSourceItemsTableHtml(acc)).join("");
  return {
    title: `🏢 Rincian Total Asset yang Dibeli (${totalAssetCount} Item)`,
    html: summaryHtml + (srcTables || '<p class="muted" style="text-align:center; padding:16px;">Belum ada item barang dengan harga satuan mencapai batas Asset pada filter aktif.</p>')
  };
}

function buildKpiDetailDepreciation(assetDep){
  const totalAssetCount = (assetDep.peralatan_kerja.asset_count || 0) + (assetDep.perlengkapan_kantor.asset_count || 0);
  const accRows = assetDep.depAccounts.map(acc => {
    const encAkun = encodeURIComponent(acc.nama);
    return `<tr>
      <td style="font-weight:700;">${escapeHtml(acc.nama)}</td>
      <td>${escapeHtml(acc.source_akun)}</td>
      <td class="mon" style="text-align:center;">${escapeHtml(acc.no_akun || "-")} (${escapeHtml(acc.tipe_akun || "-")})</td>
      <td class="mon" style="text-align:center;">${acc.count}</td>
      <td class="mon" style="text-align:right;">Rp ${fmtRp(acc.asset_basis)}</td>
      <td class="mon" style="text-align:right; color:#1d4ed8; font-weight:700;">Rp ${fmtRp(acc.monthly[0] || 0)}</td>
      <td class="mon" style="text-align:right; color:#d97706; font-weight:800;">Rp ${fmtRp(acc.total)}</td>
      <td style="text-align:center;"><button type="button" class="btn btn-outline btn-xs" onclick="bukaDetailAkunByNama(decodeURIComponent('${encAkun}'))">📑 Rincian</button></td>
    </tr>`;
  }).join("");

  const allocRows = [];
  assetDep.depAccounts.forEach(acc => {
    (acc.submissions || []).forEach(sub => {
      allocRows.push({ depAkun: acc.nama, departemen: sub.departemen, proyek: sub.proyek, info: sub.nama_pengisi, monthly: sub.monthly[0] || 0, annual: sub.total || 0 });
    });
  });
  const allocBody = allocRows.length === 0
    ? '<tr><td colspan="6" class="muted" style="text-align:center;">Belum ada beban depresiasi otomatis pada filter aktif.</td></tr>'
    : allocRows.map(r => `<tr>
        <td style="font-weight:600;">${escapeHtml(r.depAkun)}</td>
        <td style="font-weight:700;">${escapeHtml(r.departemen)}</td>
        <td>${escapeHtml(r.proyek)}</td>
        <td style="white-space:normal; min-width:170px;">${escapeHtml(r.info)}</td>
        <td class="mon" style="text-align:right;">Rp ${fmtRp(r.monthly)}</td>
        <td class="mon" style="text-align:right; font-weight:800; color:#d97706;">Rp ${fmtRp(r.annual)}</td>
      </tr>`).join("");

  return {
    title: `📉 Rincian Depresiasi Otomatis (${assetDep.depYears} Tahun)`,
    html: `
      <div class="price-global-match" style="margin-top:0; display:flex; flex-wrap:wrap; justify-content:space-between; align-items:center; gap:8px;">
        <div>
          <strong>Total Depresiasi / Tahun:</strong> Rp ${fmtRp(assetDep.total_dep_annual)} &nbsp;|&nbsp;
          <strong>Depresiasi / Bulan:</strong> Rp ${fmtRp(assetDep.total_dep_monthly)} &nbsp;|&nbsp;
          <strong>Basis Nilai Asset:</strong> Rp ${fmtRp(assetDep.total_asset)} (${totalAssetCount} item) &divide; ${assetDep.depYears} Thn
        </div>
        <button type="button" class="btn btn-outline btn-xs" onclick="tutupDetailRingkasan(); bukaModalAssetDepSetting();">⚙️ Atur Masa Manfaat (${assetDep.depYears} Thn)</button>
      </div>
      <h4 style="margin:12px 0 8px 0; color:var(--primary-dark);">1. Akun Depresiasi Otomatis</h4>
      <div class="modal-table-scroll" style="margin-bottom:14px;">
        <table style="width:100%; border-collapse:collapse; font-size:.83rem;">
          <thead><tr style="background:#eef4fb;">
            <th>Akun Depresiasi</th><th>Sumber Asset</th><th style="text-align:center;">GL</th>
            <th style="text-align:center;">Item</th><th style="text-align:right;">Nilai Asset Basis</th>
            <th style="text-align:right;">Depresiasi / Bln</th><th style="text-align:right;">Depresiasi / Thn</th><th style="text-align:center;">Aksi</th>
          </tr></thead>
          <tbody>
            ${accRows}
            <tr style="background:#dde7f0; font-weight:800;">
              <td colspan="4">TOTAL DEPRESIASI OTOMATIS</td>
              <td class="mon" style="text-align:right;">Rp ${fmtRp(assetDep.total_asset)}</td>
              <td class="mon" style="text-align:right;">Rp ${fmtRp(assetDep.total_dep_monthly)}</td>
              <td class="mon" style="text-align:right;">Rp ${fmtRp(assetDep.total_dep_annual)}</td>
              <td></td>
            </tr>
          </tbody>
        </table>
      </div>
      <h4 style="margin:12px 0 8px 0; color:var(--primary-dark);">2. Alokasi Depresiasi per Departemen &amp; Proyek</h4>
      <div class="modal-table-scroll">
        <table style="width:100%; border-collapse:collapse; font-size:.83rem;">
          <thead><tr style="background:#eef4fb;">
            <th>Akun Depresiasi</th><th>Departemen</th><th>Proyek</th><th>Pengisi &amp; Basis Asset</th>
            <th style="text-align:right;">Depresiasi / Bln</th><th style="text-align:right;">Depresiasi / Thn</th>
          </tr></thead>
          <tbody>${allocBody}</tbody>
        </table>
      </div>`
  };
}

function buildKpiDetailGrandTotal(list, assetDep){
  let purchaseTotal = 0;
  const byDept = {};
  const byProyek = {};
  const byTipe = {};
  const touch = (map, key, countInc, purchaseInc, depInc) => {
    const k = key || "-";
    if(!map[k]) map[k] = { count: 0, purchase: 0, dep: 0 };
    map[k].count += countInc;
    map[k].purchase += purchaseInc;
    map[k].dep += depInc;
  };
  list.forEach(s => {
    const subPurchase = (s.items || []).reduce((sum, it) => sum + (it.skipped ? 0 : (Number(it.total) || 0)), 0);
    purchaseTotal += subPurchase;
    const effDept = getEffectiveAdminDept(s.departemen) || s.departemen || "-";
    touch(byDept, effDept, 1, subPurchase, 0);
    touch(byProyek, s.proyek || "-", 1, subPurchase, 0);
    (s.items || []).forEach(it => {
      if(it.skipped) return;
      const gl = getAdminGlForAccount(it.akun, s.departemen);
      const t = getAdminDeptSpecificTipeAkun(it.akun, s.departemen, it.tipe_akun || gl.tipe_akun || "") || "Belum Ditentukan";
      touch(byTipe, t, 0, Number(it.total) || 0, 0);
    });
  });
  assetDep.depAccounts.forEach(acc => {
    (acc.submissions || []).forEach(sub => {
      const effSubDept = getEffectiveAdminDept(sub.departemen) || sub.departemen || "-";
      touch(byDept, effSubDept, 0, 0, Number(sub.total) || 0);
      touch(byProyek, sub.proyek || "-", 0, 0, Number(sub.total) || 0);
    });
    if((Number(acc.total) || 0) > 0){
      touch(byTipe, acc.tipe_akun || "Beban", 0, 0, Number(acc.total) || 0);
    }
  });
  const totalDep = assetDep.total_dep_annual || 0;
  const grandTotal = purchaseTotal + totalDep;
  const pctBuy = grandTotal > 0 ? ((purchaseTotal / grandTotal) * 100).toFixed(1) : "0.0";
  const pctDep = grandTotal > 0 ? ((totalDep / grandTotal) * 100).toFixed(1) : "0.0";
  return {
    title: `📊 Rincian Total Ringkasan Budget (+ Depresiasi) — Rp ${fmtRp(grandTotal)}`,
    html: `
      <div class="price-global-match" style="margin-top:0;">
        <strong>Belanja Item &amp; Jasa:</strong> Rp ${fmtRp(purchaseTotal)} (${pctBuy}%) &nbsp;+&nbsp;
        <strong>Depresiasi Otomatis / Thn:</strong> Rp ${fmtRp(totalDep)} (${pctDep}%) &nbsp;=&nbsp;
        <strong>Total Ringkasan:</strong> <span style="color:#dc2626; font-weight:800;">Rp ${fmtRp(grandTotal)}</span>
      </div>` +
      renderKpiBreakdownTable("1. Rekapitulasi per Departemen", "Departemen", byDept, purchaseTotal, totalDep, grandTotal) +
      renderKpiBreakdownTable("2. Rekapitulasi per Proyek / Site", "Proyek", byProyek, purchaseTotal, totalDep, grandTotal) +
      renderKpiBreakdownTable("3. Komposisi per Tipe Akun GL", "Tipe Akun", byTipe, purchaseTotal, totalDep, grandTotal)
  };
}

function buildKpiDetailGlProgress(list){
  let totalRows = 0;
  let filledRows = 0;
  const byAkunMap = {};
  const missingList = [];
  list.forEach(s => {
    (s.items || []).forEach(it => {
      if(it.skipped) return;
      const details = Array.isArray(it.detail_items) ? it.detail_items : [];
      if(!byAkunMap[it.akun]) byAkunMap[it.akun] = { total: 0, filled: 0, missing: 0, missingNominal: 0 };
      details.forEach(di => {
        totalRows++;
        byAkunMap[it.akun].total++;
        const hasNo = !!String(di.no_akun || "").trim();
        const hasTipe = !!String(di.tipe_akun || "").trim();
        if(hasNo && hasTipe){
          filledRows++;
          byAkunMap[it.akun].filled++;
        } else {
          const lineTotal = computeAdminDetailLineTotal(di) * (di.bulan === "setiap_bulan" ? 12 : 1);
          byAkunMap[it.akun].missing++;
          byAkunMap[it.akun].missingNominal += lineTotal;
          missingList.push({
            budget_id: di.budget_id || "-",
            departemen: s.departemen || "-",
            proyek: s.proyek || "-",
            akun: it.akun,
            nama: di.nama || "-",
            no_akun: di.no_akun || "",
            tipe_akun: di.tipe_akun || "",
            total: lineTotal
          });
        }
      });
    });
  });
  const missingRows = totalRows - filledRows;
  const pct = totalRows > 0 ? ((filledRows / totalRows) * 100).toFixed(1) : "0.0";
  const akunRows = Object.entries(byAkunMap).sort((a, b) => b[1].missing - a[1].missing || b[1].total - a[1].total);
  const akunBody = akunRows.length === 0
    ? '<tr><td colspan="6" class="muted" style="text-align:center;">Tidak ada detail item pada filter aktif.</td></tr>'
    : akunRows.map(([akun, st]) => `<tr>
        <td style="font-weight:700;">${escapeHtml(akun)}</td>
        <td class="mon" style="text-align:center;">${st.total}</td>
        <td class="mon" style="text-align:center; color:#047857; font-weight:700;">${st.filled}</td>
        <td class="mon" style="text-align:center; color:${st.missing > 0 ? "#dc2626" : "#64748b"}; font-weight:700;">${st.missing}</td>
        <td class="mon" style="text-align:right;">Rp ${fmtRp(st.missingNominal)}</td>
        <td style="text-align:center;">${st.missing === 0 ? '<span class="badge badge-akun">Lengkap</span>' : '<span class="badge badge-skip">Perlu Lengkapi</span>'}</td>
      </tr>`).join("");

  const maxShow = 200;
  const shownMissing = missingList.slice(0, maxShow);
  const missingBody = shownMissing.length === 0
    ? '<tr><td colspan="8" style="text-align:center; color:#047857; font-weight:700;">✅ Seluruh detail item pada filter aktif sudah terisi No. &amp; Tipe GL lengkap.</td></tr>'
    : shownMissing.map(m => {
        const enc = encodeURIComponent(JSON.stringify({ dept: m.departemen, proyek: m.proyek, akun: m.akun, bid: m.budget_id !== "-" ? m.budget_id : "", item: m.nama !== "-" ? m.nama : "" }));
        return `<tr>
          <td class="mon" style="text-align:center;">${escapeHtml(m.budget_id)}</td>
          <td style="font-weight:700;">${escapeHtml(m.departemen)}</td>
          <td>${escapeHtml(m.proyek)}</td>
          <td>${escapeHtml(m.akun)}</td>
          <td style="white-space:normal; min-width:150px;">${escapeHtml(m.nama)}</td>
          <td class="mon" style="text-align:center; color:${m.no_akun ? "#047857" : "#dc2626"};">${escapeHtml(m.no_akun || "Kosong")}</td>
          <td style="text-align:center; color:${m.tipe_akun ? "#047857" : "#dc2626"};">${escapeHtml(m.tipe_akun || "Kosong")}</td>
          <td style="text-align:center;"><button type="button" class="btn btn-outline btn-xs" onclick="bukaEditDiKuesionerEncoded('${enc}')">✏️ Edit</button></td>
        </tr>`;
      }).join("");
  const extraNote = missingList.length > maxShow ? `<p class="muted" style="font-size:.8rem; margin-top:6px;">Menampilkan ${maxShow} dari ${missingList.length} item yang belum lengkap GL. Gunakan tombol <b>Lengkapi / Sinkronkan Data GL</b> di atas untuk sinkronisasi massal.</p>` : "";

  return {
    title: `🧾 Status Kelengkapan No. & Tipe GL (${filledRows} / ${totalRows})`,
    html: `
      <div class="price-global-match" style="margin-top:0; display:flex; flex-wrap:wrap; justify-content:space-between; align-items:center; gap:8px;">
        <div>
          <strong>Terisi Lengkap:</strong> ${filledRows} item (${pct}%) &nbsp;|&nbsp;
          <strong>Belum Lengkap:</strong> <span style="color:${missingRows > 0 ? "#dc2626" : "#047857"}; font-weight:800;">${missingRows} item</span> &nbsp;|&nbsp;
          <strong>Total Baris Detail:</strong> ${totalRows} item
        </div>
        <div style="display:flex; gap:6px; flex-wrap:wrap;">
          <button type="button" class="btn btn-amber btn-xs" onclick="tutupDetailRingkasan(); bukaModalSyncGl();">🔄 Lengkapi / Sinkronkan Data GL</button>
          <button type="button" class="btn btn-indigo btn-xs" onclick="tutupDetailRingkasan(); bukaModalGlMaster();">📚 Master Akun GL</button>
        </div>
      </div>
      <h4 style="margin:12px 0 8px 0; color:var(--primary-dark);">1. Rekap Kelengkapan GL per Akun</h4>
      <div class="modal-table-scroll" style="margin-bottom:14px;">
        <table style="width:100%; border-collapse:collapse; font-size:.83rem;">
          <thead><tr style="background:#eef4fb;">
            <th>Nama Akun</th><th style="text-align:center;">Total Item</th><th style="text-align:center;">Lengkap GL</th>
            <th style="text-align:center;">Belum Lengkap</th><th style="text-align:right;">Nominal Belum Lengkap</th><th style="text-align:center;">Status</th>
          </tr></thead>
          <tbody>${akunBody}</tbody>
        </table>
      </div>
      <h4 style="margin:12px 0 8px 0; color:var(--primary-dark);">2. Daftar Item yang Belum Lengkap No. / Tipe GL (${missingList.length} Item)</h4>
      <div class="modal-table-scroll">
        <table style="width:100%; border-collapse:collapse; font-size:.82rem;">
          <thead><tr style="background:#eef4fb;">
            <th>ID Budget</th><th>Departemen</th><th>Proyek</th><th>Akun</th><th>Nama Item</th>
            <th style="text-align:center;">No. Akun</th><th style="text-align:center;">Tipe GL</th><th style="text-align:center;">Aksi</th>
          </tr></thead>
          <tbody>${missingBody}</tbody>
        </table>
      </div>${extraNote}`
  };
}

function bukaDetailKpi(kpiKey){
  activeDetailRingkasanContext = { type: "kpi", kpiKey };
  const list = getFiltered();
  const assetDep = computeAdminAssetDepreciation(list);
  const builders = {
    submissions: () => buildKpiDetailSubmissions(list),
    purchase: () => buildKpiDetailPurchase(list),
    asset: () => buildKpiDetailAsset(list, assetDep),
    depreciation: () => buildKpiDetailDepreciation(assetDep),
    grand_total: () => buildKpiDetailGrandTotal(list, assetDep),
    gl_progress: () => buildKpiDetailGlProgress(list)
  };
  const fn = builders[kpiKey];
  if(!fn) return;
  const view = fn();
  document.getElementById("judulDetailRingkasan").textContent = view.title;
  document.getElementById("bodyDetailRingkasan").innerHTML = view.html;
  document.getElementById("modalDetailRingkasan").style.display = "block";
  document.getElementById("modalDetailRingkasan").setAttribute("aria-hidden", "false");
}

// ---------- Executive Resume & Charts ----------
function fmtCompactRp(v){
  const n = Number(v) || 0;
  if(Math.abs(n) >= 1e9) return "Rp " + (n / 1e9).toFixed(1).replace(/\.0$/, "") + " M";
  if(Math.abs(n) >= 1e6) return "Rp " + (n / 1e6).toFixed(1).replace(/\.0$/, "") + " jt";
  if(Math.abs(n) >= 1e3) return "Rp " + (n / 1e3).toFixed(0) + " rb";
  return "Rp " + Math.round(n).toLocaleString("id-ID");
}

function fmtChartTickShortRp(v){
  const n = Number(v) || 0;
  const abs = Math.abs(n);
  const sign = n < 0 ? "-" : "";
  if(abs >= 1e9) return sign + "Rp " + (abs / 1e9).toFixed(2).replace(/\.?0+$/, "").replace(".", ",") + "M";
  if(abs >= 1e8) return sign + "Rp " + Math.round(abs / 1e6) + "jt";
  if(abs >= 1e6) return sign + "Rp " + (abs / 1e6).toFixed(1).replace(/\.0$/, "").replace(".", ",") + "jt";
  if(abs >= 1e3) return sign + "Rp " + Math.round(abs / 1e3) + "rb";
  return sign + "Rp " + Math.round(abs).toLocaleString("id-ID");
}

function buildDashboardAnalytics(list, assetDep){
  const byMonthPurchase = MONTH_KEYS.map(() => 0);
  const byMonthDep = MONTH_KEYS.map(() => 0);
  const byAkun = buildFilteredAkunMap();
  const byDeptMap = {};
  const byProyekMap = {};
  const byTipeAkunMap = {};
  const byKategoriMap = {};

  let purchaseTotal = 0;
  let totalDetails = 0;
  let glComplete = 0;
  let vendorComplete = 0;
  let markedCount = 0;
  let verifiedCount = 0;
  let missingPriceCount = 0;

  (list || []).forEach(s => {
    const deptLabel = getEffectiveAdminDept(s.departemen) || "(Tanpa Departemen)";
    const proyekLabel = String(s.proyek || "").replace(/\s+/g, " ").trim() || "(Tanpa Proyek)";
    const dept = deptLabel.toLowerCase();
    const proyek = proyekLabel.toLowerCase();
    if(!byDeptMap[dept]) byDeptMap[dept] = { label: deptLabel, purchase: 0, dep: 0, total: 0, count: 0 };
    if(!byProyekMap[proyek]) byProyekMap[proyek] = { label: proyekLabel, purchase: 0, dep: 0, total: 0, count: 0 };
    byDeptMap[dept].count += 1;
    byProyekMap[proyek].count += 1;

    (s.items || []).forEach(it => {
      if(it.skipped) return;
      const tot = Number(it.total) || 0;
      purchaseTotal += tot;
      byDeptMap[dept].purchase += tot;
      byProyekMap[proyek].purchase += tot;
      MONTH_KEYS.forEach((k, i) => { byMonthPurchase[i] += Number(it[k]) || 0; });

      const gl = getAdminGlForAccount(it.akun, s.departemen);
      const tipeAkun = getAdminDeptSpecificTipeAkun(it.akun, s.departemen, it.tipe_akun || gl.tipe_akun || "Lainnya");
      const kategori = it.kategori || "Lainnya";
      if(!byTipeAkunMap[tipeAkun]) byTipeAkunMap[tipeAkun] = { label: tipeAkun, total: 0, akunSet: new Set() };
      byTipeAkunMap[tipeAkun].total += tot;
      byTipeAkunMap[tipeAkun].akunSet.add(it.akun);

      if(!byKategoriMap[kategori]) byKategoriMap[kategori] = { label: kategori, total: 0, akunSet: new Set() };
      byKategoriMap[kategori].total += tot;
      byKategoriMap[kategori].akunSet.add(it.akun);

      (it.detail_items || []).forEach(di => {
        totalDetails++;
        if((di.no_akun || it.no_akun || gl.no_akun) && (di.tipe_akun || it.tipe_akun || gl.tipe_akun)) glComplete++;
        if(String(di.nama_pihak || "").trim()) vendorComplete++;
        if(di.purchasing_status === "Terverifikasi") verifiedCount++;
        else if(di.purchasing_marked || di.purchasing_status === "Ditandai") markedCount++;
        if(!(Number(di.harga) > 0)) missingPriceCount++;
      });
    });

    const subDep = computeAdminAssetDepreciation([s]);
    const subDepAnnual = (subDep.peralatan_kerja.annual_dep || 0) + (subDep.perlengkapan_kantor.annual_dep || 0);
    byDeptMap[dept].dep += subDepAnnual;
    byProyekMap[proyek].dep += subDepAnnual;
  });

  Object.values(byDeptMap).forEach(d => { d.total = d.purchase + d.dep; });
  Object.values(byProyekMap).forEach(p => { p.total = p.purchase + p.dep; });

  (assetDep.depAccounts || []).forEach(depAcc => {
    if(depAcc.total > 0){
      MONTH_KEYS.forEach((_, i) => { byMonthDep[i] += Number(depAcc.monthly[i]) || 0; });
      const depTipe = depAcc.tipe_akun || "Beban";
      if(!byTipeAkunMap[depTipe]) byTipeAkunMap[depTipe] = { label: depTipe, total: 0, akunSet: new Set() };
      byTipeAkunMap[depTipe].total += depAcc.total;
      byTipeAkunMap[depTipe].akunSet.add(depAcc.nama);

      const depKat = "Depresiasi Aset Otomatis";
      if(!byKategoriMap[depKat]) byKategoriMap[depKat] = { label: depKat, total: 0, akunSet: new Set() };
      byKategoriMap[depKat].total += depAcc.total;
      byKategoriMap[depKat].akunSet.add(depAcc.nama);
    }
  });

  const byMonthTotal = byMonthPurchase.map((v, i) => v + byMonthDep[i]);
  const depAnnualTotal = (assetDep.peralatan_kerja.annual_dep || 0) + (assetDep.perlengkapan_kantor.annual_dep || 0);
  const grandTotal = purchaseTotal + depAnnualTotal;

  const quarters = [0, 1, 2, 3].map(qi => {
    const start = qi * 3;
    let qp = 0, qd = 0;
    for(let m = start; m < start + 3; m++){
      qp += byMonthPurchase[m];
      qd += byMonthDep[m];
    }
    return {
      label: `Q${qi + 1} (${MONTH_SHORT[start]}–${MONTH_SHORT[start + 2]})`,
      shortLabel: `Q${qi + 1}`,
      purchase: qp,
      dep: qd,
      total: qp + qd
    };
  });

  return {
    byMonthPurchase,
    byMonthDep,
    byMonthTotal,
    quarters,
    byAkun: Object.values(byAkun).sort((a, b) => b.total - a.total),
    byDept: Object.values(byDeptMap).sort((a, b) => b.total - a.total),
    byProyek: Object.values(byProyekMap).sort((a, b) => b.total - a.total),
    byTipeAkun: Object.values(byTipeAkunMap).sort((a, b) => b.total - a.total),
    byKategori: Object.values(byKategoriMap).sort((a, b) => b.total - a.total),
    health: {
      totalDetails,
      glComplete,
      vendorComplete,
      markedCount,
      verifiedCount,
      missingPriceCount,
      assetCount: (assetDep.peralatan_kerja.asset_count || 0) + (assetDep.perlengkapan_kantor.asset_count || 0),
      assetTotal: (assetDep.peralatan_kerja.asset_total || 0) + (assetDep.perlengkapan_kantor.asset_total || 0),
      depAnnualTotal,
      purchaseTotal,
      grandTotal
    }
  };
}

function renderProgressListHtml(rows, grandTotal, colorClass){
  if(!rows || rows.length === 0){
    return '<div class="muted" style="font-size:.82rem;">Belum ada data pada filter saat ini.</div>';
  }
  return rows.map(r => {
    const pct = grandTotal > 0 ? Math.min(100, Math.round((r.total / grandTotal) * 1000) / 10) : 0;
    return `
      <div class="resume-row">
        <div class="resume-row-top">
          <span class="resume-row-label" title="${escapeHtml(r.label)}">${escapeHtml(r.label)}${r.sub ? ` <span class="muted" style="font-weight:500; font-size:.74rem;">(${escapeHtml(r.sub)})</span>` : ""}</span>
          <span class="resume-row-val">Rp ${fmtRp(r.total)} <span class="muted" style="font-weight:600; font-size:.73rem;">(${pct}%)</span></span>
        </div>
        <div class="progress-track"><div class="progress-fill ${colorClass || ""}" style="width:${Math.max(2, pct)}%;"></div></div>
      </div>
    `;
  }).join("");
}

function renderExecutiveResume(list, assetDep){
  const el = document.getElementById("executiveResumeGrid");
  if(!el) return;
  const an = buildDashboardAnalytics(list, assetDep);
  const gt = an.health.grandTotal;

  const deptRows = an.byDept.slice(0, 5).map(d => ({ label: d.label, total: d.total, sub: `${d.count} form` }));
  const tipeRows = an.byTipeAkun.slice(0, 5).map(t => ({ label: t.label, total: t.total, sub: `${t.akunSet.size} akun` }));

  const qHtml = an.quarters.map(q => {
    const qpPct = gt > 0 ? Math.round((q.total / gt) * 1000) / 10 : 0;
    return `
      <div class="quarter-pill">
        <div class="ql">${escapeHtml(q.label)}</div>
        <div class="qv">Rp ${fmtRp(q.total)}</div>
        <div class="qp">${qpPct}% dari tahun</div>
      </div>
    `;
  }).join("");

  const proyekTopHtml = an.byProyek.slice(0, 3).map(p => {
    const pct = gt > 0 ? Math.round((p.total / gt) * 1000) / 10 : 0;
    return `
      <div class="resume-row-top" style="padding:3px 0; border-bottom:1px dashed #f1f5f9;">
        <span class="resume-row-label">📍 ${escapeHtml(p.label)}</span>
        <span class="resume-row-val">Rp ${fmtRp(p.total)} <span class="muted" style="font-size:.73rem;">(${pct}%)</span></span>
      </div>
    `;
  }).join("");

  const td = Math.max(1, an.health.totalDetails);
  const glPct = an.health.totalDetails > 0 ? Math.round((an.health.glComplete / td) * 100) : 0;
  const venPct = an.health.totalDetails > 0 ? Math.round((an.health.vendorComplete / td) * 100) : 0;
  const verPct = an.health.totalDetails > 0 ? Math.round((an.health.verifiedCount / td) * 100) : 0;

  el.innerHTML = `
    <div class="resume-card">
      <div class="resume-card-head">
        <h3>🏢 Top Departemen</h3>
        <span class="resume-card-sub">${an.byDept.length} departemen aktif</span>
      </div>
      <div class="resume-list">${renderProgressListHtml(deptRows, gt, "")}</div>
    </div>

    <div class="resume-card">
      <div class="resume-card-head">
        <h3>📅 Resume Kuartal &amp; Proyek</h3>
        <span class="resume-card-sub">${an.byProyek.length} proyek</span>
      </div>
      <div class="quarter-mini-grid">${qHtml}</div>
      <div style="margin-top:4px;">${proyekTopHtml || '<span class="muted" style="font-size:.8rem;">Belum ada data proyek.</span>'}</div>
    </div>

    <div class="resume-card">
      <div class="resume-card-head">
        <h3>🏷️ Komposisi Tipe Akun GL</h3>
        <span class="resume-card-sub">${an.byAkun.length} akun aktif</span>
      </div>
      <div class="resume-list">${renderProgressListHtml(tipeRows, gt, "purple")}</div>
    </div>

    <div class="resume-card">
      <div class="resume-card-head">
        <h3>🛡️ Kesehatan Data &amp; Purchasing</h3>
        <span class="resume-card-sub">${an.health.totalDetails} baris detail</span>
      </div>
      <div class="resume-list">
        <div class="resume-row">
          <div class="resume-row-top">
            <span class="resume-row-label">Kelengkapan No. &amp; Tipe Akun GL</span>
            <span class="resume-row-val">${an.health.glComplete}/${an.health.totalDetails} (${glPct}%)</span>
          </div>
          <div class="progress-track"><div class="progress-fill green" style="width:${glPct}%;"></div></div>
        </div>
        <div class="resume-row">
          <div class="resume-row-top">
            <span class="resume-row-label">Kelengkapan Pemasok / Vendor</span>
            <span class="resume-row-val">${an.health.vendorComplete}/${an.health.totalDetails} (${venPct}%)</span>
          </div>
          <div class="progress-track"><div class="progress-fill" style="width:${venPct}%;"></div></div>
        </div>
        <div class="resume-row">
          <div class="resume-row-top">
            <span class="resume-row-label">Verifikasi Harga Purchasing</span>
            <span class="resume-row-val">${an.health.verifiedCount}/${an.health.totalDetails} (${verPct}%)</span>
          </div>
          <div class="progress-track"><div class="progress-fill amber" style="width:${verPct}%;"></div></div>
        </div>
      </div>
      <div style="display:flex; flex-wrap:wrap; gap:6px; font-size:.76rem; color:var(--muted); border-top:1px solid #f1f5f9; padding-top:8px;">
        <span>🏷️ Ditandai: <b style="color:var(--text);">${an.health.markedCount}</b></span> &bull;
        <span>⚠️ Harga Rp 0: <b style="color:${an.health.missingPriceCount > 0 ? '#dc2626' : '#059669'};">${an.health.missingPriceCount}</b></span> &bull;
        <span>🏢 Item Asset: <b style="color:#6d28d9;">${an.health.assetCount}</b></span>
      </div>
    </div>
  `;
}

const CHART_PALETTE = [
  "#1d4ed8", "#0ea5e9", "#10b981", "#7c3aed", "#f59e0b",
  "#ef4444", "#ec4899", "#14b8a6", "#6366f1", "#84cc16"
];

function drawCharts(){
  const list = getFiltered();
  const assetDep = computeAdminAssetDepreciation(list);
  const an = buildDashboardAnalytics(list, assetDep);

  // 1. Chart Bulan (Stacked: Belanja Operasional + Depresiasi Otomatis)
  const ctxBulan = document.getElementById("chartBulan");
  if(ctxBulan){
    if(chartBulan) chartBulan.destroy();
    chartBulan = new Chart(ctxBulan, {
      type: "bar",
      data: {
        labels: MONTH_SHORT,
        datasets: [
          {
            label: "Belanja Operasional",
            data: an.byMonthPurchase,
            backgroundColor: "rgba(37, 99, 235, 0.85)",
            borderColor: "#1d4ed8",
            borderWidth: 1,
            borderRadius: 4
          },
          {
            label: "Depresiasi Otomatis",
            data: an.byMonthDep,
            backgroundColor: "rgba(124, 58, 237, 0.85)",
            borderColor: "#6d28d9",
            borderWidth: 1,
            borderRadius: 4
          }
        ]
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        onClick: (evt, elements) => {
          if(elements && elements.length > 0){
            bukaDetailBulan(elements[0].index);
          }
        },
        plugins: {
          legend: { position: "bottom", labels: { boxWidth: 12, font: { size: 11, weight: "600" } } },
          tooltip: {
            callbacks: {
              title: items => (items && items.length ? MONTH_LABELS[items[0].dataIndex] + " 2027" : ""),
              label: ctx => `${ctx.dataset.label}: Rp ${Math.round(ctx.raw).toLocaleString("id-ID")}`,
              footer: items => {
                if(!items || !items.length) return "";
                const idx = items[0].dataIndex;
                return "Total Bulan: Rp " + Math.round(an.byMonthTotal[idx] || 0).toLocaleString("id-ID");
              }
            }
          }
        },
        scales: {
          x: {
            stacked: true,
            ticks: {
              autoSkip: false,
              maxRotation: 0,
              minRotation: 0,
              padding: 3,
              font: { size: 9.5, weight: "700" },
              color: "#0f295c",
              callback: function(val, index){
                const idx = Number.isFinite(Number(val)) ? Number(val) : index;
                const mLbl = MONTH_SHORT[idx] || "";
                const tot = Number(an.byMonthTotal[idx]) || 0;
                return [mLbl, fmtChartTickShortRp(tot)];
              }
            }
          },
          y: {
            stacked: true,
            beginAtZero: true,
            ticks: { callback: v => fmtCompactRp(v), font: { size: 10 } }
          }
        }
      }
    });
  }

  // 2. Chart Top 10 Akun
  const topAkun = an.byAkun.slice(0, 10).reverse();
  const ctxAkun = document.getElementById("chartAkun");
  if(ctxAkun){
    if(chartAkun) chartAkun.destroy();
    const isNarrowAkun = typeof window !== "undefined" && Number(window.innerWidth) > 0 && Number(window.innerWidth) < 560;
    chartAkun = new Chart(ctxAkun, {
      type: "bar",
      data: {
        labels: topAkun.map(a => a.nama),
        datasets: [{
          label: "Total Kebutuhan (Rp)",
          data: topAkun.map(a => a.total),
          backgroundColor: topAkun.map(a => a.is_auto_depreciation ? "rgba(124, 58, 237, 0.82)" : "rgba(37, 99, 235, 0.78)"),
          borderColor: topAkun.map(a => a.is_auto_depreciation ? "#6d28d9" : "#1d4ed8"),
          borderWidth: 1,
          borderRadius: 6
        }]
      },
      options: {
        indexAxis: "y",
        responsive: true,
        maintainAspectRatio: false,
        layout: { padding: { right: isNarrowAkun ? 66 : 114 } },
        onClick: (evt, elements) => {
          if(elements && elements.length > 0){
            const acc = topAkun[elements[0].index];
            if(acc) bukaDetailAkun(acc, null);
          }
        },
        plugins: {
          legend: { display: false },
          tooltip: {
            callbacks: {
              label: ctx => "Rp " + Math.round(ctx.raw).toLocaleString("id-ID")
            }
          }
        },
        scales: {
          x: { beginAtZero: true, ticks: { callback: v => fmtCompactRp(v), font: { size: 10 } } },
          y: { ticks: { font: { size: 11 } } }
        }
      },
      plugins: [{
        id: "akunBarValueLabels",
        afterDatasetsDraw: function(chart){
          const c = chart && chart.ctx;
          const meta = chart && typeof chart.getDatasetMeta === "function" ? chart.getDatasetMeta(0) : null;
          if(!c || typeof c.fillText !== "function" || !meta || !Array.isArray(meta.data)) return;
          c.save();
          c.font = '700 10px "Plus Jakarta Sans", "Segoe UI", Arial, sans-serif';
          c.fillStyle = "#0f295c";
          c.textAlign = "left";
          c.textBaseline = "middle";
          meta.data.forEach((bar, idx) => {
            const acc = topAkun[idx];
            if(!acc || !bar) return;
            const val = Math.round(Number(acc.total) || 0);
            const lbl = (chart.width && chart.width < 430)
              ? fmtChartTickShortRp(val)
              : ("Rp " + val.toLocaleString("id-ID"));
            c.fillText(lbl, (Number(bar.x) || 0) + 6, Number(bar.y) || 0);
          });
          c.restore();
        }
      }]
    });
  }

  // 3. Chart Distribusi (Doughnut: Departemen / Tipe Akun GL / Kategori)
  const ctxDept = document.getElementById("chartDept");
  if(ctxDept){
    if(chartDept) chartDept.destroy();
    const distModeEl = document.getElementById("chartDistMode");
    const distMode = distModeEl ? distModeEl.value : "dept";
    const sourceArr = distMode === "tipe_akun" ? an.byTipeAkun : (distMode === "kategori" ? an.byKategori : an.byDept);
    const topSlice = sourceArr.slice(0, 9);
    const otherTotal = sourceArr.slice(9).reduce((s, x) => s + x.total, 0);
    if(otherTotal > 0) topSlice.push({ label: "Lainnya", total: otherTotal });
    const distSum = topSlice.reduce((s, x) => s + x.total, 0);

    chartDept = new Chart(ctxDept, {
      type: "doughnut",
      data: {
        labels: topSlice.map(x => x.label),
        datasets: [{
          data: topSlice.map(x => x.total),
          backgroundColor: topSlice.map((_, idx) => CHART_PALETTE[idx % CHART_PALETTE.length]),
          borderWidth: 2,
          borderColor: "#ffffff"
        }]
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        cutout: "56%",
        plugins: {
          legend: {
            position: "right",
            labels: {
              boxWidth: 10,
              padding: 8,
              font: { size: 10, weight: "600" },
              color: "#0f172a",
              generateLabels: function(chart){
                const ds = (chart && chart.data && chart.data.datasets && chart.data.datasets[0]) || {};
                const bgColors = Array.isArray(ds.backgroundColor) ? ds.backgroundColor : [];
                return topSlice.map((sl, i) => {
                  const v = Math.round(Number(sl.total) || 0);
                  const pct = distSum > 0 ? ((v / distSum) * 100).toFixed(1) : "0.0";
                  const isHidden = chart && typeof chart.getDataVisibility === "function" ? !chart.getDataVisibility(i) : false;
                  return {
                    text: `${sl.label} — Rp ${v.toLocaleString("id-ID")} (${pct}%)`,
                    fillStyle: bgColors[i] || CHART_PALETTE[i % CHART_PALETTE.length],
                    strokeStyle: "#ffffff",
                    lineWidth: 2,
                    fontColor: "#0f172a",
                    hidden: isHidden,
                    index: i,
                    datasetIndex: 0
                  };
                });
              }
            }
          },
          tooltip: {
            callbacks: {
              label: ctx => {
                const v = Number(ctx.raw) || 0;
                const pct = distSum > 0 ? ((v / distSum) * 100).toFixed(1) : "0.0";
                return `${ctx.label}: Rp ${Math.round(v).toLocaleString("id-ID")} (${pct}%)`;
              }
            }
          }
        }
      }
    });
  }

  // 4. Chart Proyek & Tren Kuartal Q1-Q4
  const ctxProyek = document.getElementById("chartProyek");
  if(ctxProyek){
    if(chartProyek) chartProyek.destroy();
    const proyekModeEl = document.getElementById("chartProyekMode");
    const proyekMode = proyekModeEl ? proyekModeEl.value : "proyek";

    if(proyekMode === "quarter"){
      chartProyek = new Chart(ctxProyek, {
        type: "bar",
        data: {
          labels: an.quarters.map(q => q.label),
          datasets: [
            {
              label: "Belanja Operasional",
              data: an.quarters.map(q => q.purchase),
              backgroundColor: "rgba(14, 165, 233, 0.85)",
              borderRadius: 6
            },
            {
              label: "Depresiasi Otomatis",
              data: an.quarters.map(q => q.dep),
              backgroundColor: "rgba(124, 58, 237, 0.85)",
              borderRadius: 6
            }
          ]
        },
        options: {
          responsive: true,
          maintainAspectRatio: false,
          plugins: {
            legend: { position: "bottom", labels: { boxWidth: 12, font: { size: 11, weight: "600" } } },
            tooltip: {
              callbacks: {
                label: ctx => `${ctx.dataset.label}: Rp ${Math.round(ctx.raw).toLocaleString("id-ID")}`,
                footer: items => items && items.length
                  ? "Total Kuartal: Rp " + Math.round(an.quarters[items[0].dataIndex].total).toLocaleString("id-ID")
                  : ""
              }
            }
          },
          scales: {
            x: {
              stacked: true,
              ticks: {
                autoSkip: false,
                maxRotation: 0,
                minRotation: 0,
                padding: 4,
                font: { size: 10, weight: "700" },
                color: "#0f295c",
                callback: function(val, index){
                  const idx = Number.isFinite(Number(val)) ? Number(val) : index;
                  const q = an.quarters[idx];
                  if(!q) return "";
                  return [q.label, fmtChartTickShortRp(q.total)];
                }
              }
            },
            y: { stacked: true, beginAtZero: true, ticks: { callback: v => fmtCompactRp(v), font: { size: 10 } } }
          }
        }
      });
    } else {
      const topProyek = an.byProyek.slice(0, 10);
      chartProyek = new Chart(ctxProyek, {
        type: "bar",
        data: {
          labels: topProyek.map(p => p.label),
          datasets: [
            {
              label: "Belanja Operasional",
              data: topProyek.map(p => p.purchase),
              backgroundColor: "rgba(16, 185, 129, 0.85)",
              borderRadius: 5
            },
            {
              label: "Depresiasi Otomatis",
              data: topProyek.map(p => p.dep),
              backgroundColor: "rgba(124, 58, 237, 0.82)",
              borderRadius: 5
            }
          ]
        },
        options: {
          responsive: true,
          maintainAspectRatio: false,
          plugins: {
            legend: { position: "bottom", labels: { boxWidth: 12, font: { size: 11, weight: "600" } } },
            tooltip: {
              callbacks: {
                label: ctx => `${ctx.dataset.label}: Rp ${Math.round(ctx.raw).toLocaleString("id-ID")}`,
                footer: items => items && items.length
                  ? "Total Proyek: Rp " + Math.round(topProyek[items[0].dataIndex].total).toLocaleString("id-ID")
                  : ""
              }
            }
          },
          scales: {
            x: {
              stacked: true,
              ticks: {
                autoSkip: false,
                maxRotation: 0,
                minRotation: 0,
                padding: 3,
                font: { size: 9, weight: "700" },
                color: "#0f295c",
                callback: function(val, index){
                  const idx = Number.isFinite(Number(val)) ? Number(val) : index;
                  const p = topProyek[idx];
                  if(!p) return "";
                  const rawName = String(p.label || "");
                  const shortName = rawName.length > 13 ? rawName.slice(0, 12) + "…" : rawName;
                  return [shortName, fmtChartTickShortRp(p.total)];
                }
              }
            },
            y: { stacked: true, beginAtZero: true, ticks: { callback: v => fmtCompactRp(v), font: { size: 10 } } }
          }
        }
      });
    }
  }
}

// ---------- Export ----------
function escapeHtml(t){
  return String(t).replace(/[&<>"']/g, c=>({ "&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"})[c]);
}

let exportExcelSelectedDepts = new Set();

function getExportExcelDepartmentOptions(mergeSameDept){
  const rawSet = new Set();
  ((adminSettings && adminSettings.departemen) || []).forEach(d => { if(d) rawSet.add(String(d).trim()); });
  (submissions || []).forEach(s => { if(s && s.departemen) rawSet.add(String(s.departemen).trim()); });
  const rawDepts = Array.from(rawSet).filter(Boolean).sort();
  if(!mergeSameDept){
    return rawDepts.map(d => ({ key: d, label: d, rawMembers: [d] }));
  }
  const byEff = new Map();
  rawDepts.forEach(rd => {
    const eff = getEffectiveAdminDept(rd) || rd;
    if(!byEff.has(eff)) byEff.set(eff, []);
    if(!byEff.get(eff).includes(rd)) byEff.get(eff).push(rd);
  });
  return Array.from(byEff.entries()).sort((a, b) => a[0].localeCompare(b[0])).map(([eff, members]) => ({
    key: eff,
    label: members.length > 1 || (members.length === 1 && members[0] !== eff)
      ? `${eff} (${members.join(", ")})`
      : eff,
    rawMembers: members
  }));
}

function bukaModalExportExcelRingkasan(){
  const modal = document.getElementById("modalExportExcelRingkasan");
  if(!modal){
    return eksekusiExportExcelDirect({});
  }
  const selProy = document.getElementById("selExportExcelProyek");
  const curProy = (document.getElementById("fProyek") && document.getElementById("fProyek").value) || "";
  if(selProy){
    const proyeks = getExpTplAllProyeks().sort();
    selProy.innerHTML = '<option value="">Semua Proyek &amp; Site</option>' +
      proyeks.map(p => `<option value="${escapeHtml(p)}">${escapeHtml(p)}</option>`).join("");
    selProy.value = curProy && proyeks.includes(curProy) ? curProy : "";
  }
  const chkMerge = document.getElementById("chkExportExcelMergeSameDept");
  if(chkMerge) chkMerge.checked = true;

  const curDept = (document.getElementById("fDept") && document.getElementById("fDept").value) || "";
  const opts = getExportExcelDepartmentOptions(true);
  exportExcelSelectedDepts.clear();
  if(curDept){
    opts.forEach(o => {
      if(o.key === curDept || o.rawMembers.includes(curDept)) exportExcelSelectedDepts.add(o.key);
    });
  } else {
    opts.forEach(o => {
      const hasSub = submissions.some(s => o.rawMembers.includes(s.departemen));
      if(hasSub) exportExcelSelectedDepts.add(o.key);
    });
    if(exportExcelSelectedDepts.size === 0){
      opts.forEach(o => exportExcelSelectedDepts.add(o.key));
    }
  }

  renderExportExcelDeptCheckboxes();
  modal.style.display = "block";
  modal.setAttribute("aria-hidden", "false");
}

function tutupModalExportExcelRingkasan(){
  const modal = document.getElementById("modalExportExcelRingkasan");
  if(modal){
    modal.style.display = "none";
    modal.setAttribute("aria-hidden", "true");
  }
}

function renderExportExcelDeptCheckboxes(){
  const wrap = document.getElementById("wrapExportExcelDeptCheckboxes");
  const countEl = document.getElementById("exportExcelDeptSelectedCount");
  const chkMerge = document.getElementById("chkExportExcelMergeSameDept");
  const mergeSameDept = chkMerge ? !!chkMerge.checked : true;
  const selProy = document.getElementById("selExportExcelProyek");
  const filterProyek = selProy ? selProy.value : "";

  const opts = getExportExcelDepartmentOptions(mergeSameDept);
  const validKeys = new Set(opts.map(o => o.key));
  const nextSelected = new Set();
  exportExcelSelectedDepts.forEach(k => {
    if(validKeys.has(k)) nextSelected.add(k);
    else {
      opts.forEach(o => {
        if(o.rawMembers.includes(k) || getEffectiveAdminDept(k) === o.key) nextSelected.add(o.key);
      });
    }
  });
  exportExcelSelectedDepts = nextSelected;
  if(countEl) countEl.textContent = `${exportExcelSelectedDepts.size} / ${opts.length}`;

  if(wrap){
    wrap.innerHTML = opts.map(o => {
      const matchingSubs = submissions.filter(s => {
        const okD = o.rawMembers.includes(s.departemen) || (mergeSameDept && getEffectiveAdminDept(s.departemen) === o.key);
        const okP = !filterProyek || (s.proyek || "") === filterProyek;
        return okD && okP;
      });
      let sumRp = 0;
      matchingSubs.forEach(s => {
        (s.items || []).forEach(it => { if(!it.skipped) sumRp += Number(it.total) || 0; });
      });
      const isChecked = exportExcelSelectedDepts.has(o.key);
      return `
        <label style="display:flex;flex-direction:column;gap:3px;padding:8px 10px;border:1px solid ${isChecked ? "#16a34a" : "#e2e8f0"};border-radius:8px;background:${isChecked ? "#f0fdf4" : "#f8fafc"};cursor:pointer;font-size:.81rem;margin:0;text-transform:none;letter-spacing:0;">
          <span style="display:flex;align-items:center;justify-content:space-between;gap:6px;">
            <span style="display:flex;align-items:center;gap:7px;min-width:0;font-weight:${isChecked ? "700" : "600"};color:#0f172a;">
              <input type="checkbox" class="exp-excel-dept-chk" data-key="${escapeHtml(o.key)}" ${isChecked ? "checked" : ""} style="width:auto;margin:0;">
              <span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;" title="${escapeHtml(o.label)}">${escapeHtml(o.label)}</span>
            </span>
            <span class="badge-count-pill" style="font-size:.69rem;background:${matchingSubs.length > 0 ? "#dcfce7" : "#e2e8f0"};color:${matchingSubs.length > 0 ? "#166534" : "#64748b"};">${matchingSubs.length} form</span>
          </span>
          <span style="padding-left:22px;font-size:.75rem;color:${sumRp > 0 ? "#047857" : "var(--muted)"};font-weight:600;">Rp ${fmtRp(sumRp)}</span>
        </label>
      `;
    }).join("");
    wrap.querySelectorAll(".exp-excel-dept-chk").forEach(cb => {
      cb.addEventListener("change", () => {
        const k = cb.getAttribute("data-key");
        if(!k) return;
        if(cb.checked) exportExcelSelectedDepts.add(k);
        else exportExcelSelectedDepts.delete(k);
        renderExportExcelDeptCheckboxes();
      });
    });
  }
  updateExportExcelRingkasanPreview();
}

function selectExportExcelDepts(mode){
  const chkMerge = document.getElementById("chkExportExcelMergeSameDept");
  const mergeSameDept = chkMerge ? !!chkMerge.checked : true;
  const selProy = document.getElementById("selExportExcelProyek");
  const filterProyek = selProy ? selProy.value : "";
  const opts = getExportExcelDepartmentOptions(mergeSameDept);
  exportExcelSelectedDepts.clear();
  if(mode === "all"){
    opts.forEach(o => exportExcelSelectedDepts.add(o.key));
  } else if(mode === "filled"){
    opts.forEach(o => {
      const hasSub = submissions.some(s => {
        const okD = o.rawMembers.includes(s.departemen) || (mergeSameDept && getEffectiveAdminDept(s.departemen) === o.key);
        const okP = !filterProyek || (s.proyek || "") === filterProyek;
        return okD && okP;
      });
      if(hasSub) exportExcelSelectedDepts.add(o.key);
    });
  } else if(mode === "dashboard"){
    const curD = (document.getElementById("fDept") && document.getElementById("fDept").value) || "";
    const curP = (document.getElementById("fProyek") && document.getElementById("fProyek").value) || "";
    if(selProy) selProy.value = curP;
    if(curD){
      opts.forEach(o => {
        if(o.key === curD || o.rawMembers.includes(curD)) exportExcelSelectedDepts.add(o.key);
      });
    } else {
      opts.forEach(o => exportExcelSelectedDepts.add(o.key));
    }
  }
  renderExportExcelDeptCheckboxes();
}

function updateExportExcelRingkasanPreview(){
  const sumEl = document.getElementById("exportExcelLiveSummary");
  const btn = document.getElementById("btnConfirmExportExcelRingkasan");
  const chkMerge = document.getElementById("chkExportExcelMergeSameDept");
  const mergeSameDept = chkMerge ? !!chkMerge.checked : true;
  const selProy = document.getElementById("selExportExcelProyek");
  const filterProyek = selProy ? selProy.value : "";
  const opts = getExportExcelDepartmentOptions(mergeSameDept);
  const pickedOpts = opts.filter(o => exportExcelSelectedDepts.has(o.key));
  const rawPickedSet = new Set();
  pickedOpts.forEach(o => o.rawMembers.forEach(m => rawPickedSet.add(m)));

  const matchedSubs = submissions.filter(s => {
    const okD = rawPickedSet.has(s.departemen) || (mergeSameDept && exportExcelSelectedDepts.has(getEffectiveAdminDept(s.departemen)));
    const okP = !filterProyek || (s.proyek || "") === filterProyek;
    return okD && okP;
  });
  let purchaseTotal = 0;
  matchedSubs.forEach(s => {
    (s.items || []).forEach(it => { if(!it.skipped) purchaseTotal += Number(it.total) || 0; });
  });
  const assetDep = computeAdminAssetDepreciation(matchedSubs);
  const grandTotal = purchaseTotal + (assetDep.total_dep_annual || 0);

  if(btn) btn.disabled = pickedOpts.length === 0;
  if(sumEl){
    if(pickedOpts.length === 0){
      sumEl.innerHTML = `<span class="err-msg">⚠️ Centang minimal 1 departemen untuk mengekspor Ringkasan Excel.</span>`;
    } else {
      sumEl.innerHTML =
        `<strong>Ringkasan Data yang Akan Diekspor:</strong><br>` +
        `&bull; <b>${pickedOpts.length} Departemen Terpilih:</b> ${escapeHtml(pickedOpts.map(o => o.key).join(", "))}<br>` +
        `&bull; <b>Filter Proyek:</b> ${escapeHtml(filterProyek || "Semua Proyek")} &bull; <b>Total Form Kuesioner:</b> ${matchedSubs.length} pengisian<br>` +
        `&bull; <b>Belanja Item &amp; Jasa:</b> Rp ${fmtRp(purchaseTotal)} + <b>Depresiasi:</b> Rp ${fmtRp(assetDep.total_dep_annual || 0)} = <b>Total Rp ${fmtRp(grandTotal)}</b>`;
    }
  }
}

async function eksekusiExportExcelRingkasan(){
  const chkMerge = document.getElementById("chkExportExcelMergeSameDept");
  const mergeSameDept = chkMerge ? !!chkMerge.checked : true;
  const selProy = document.getElementById("selExportExcelProyek");
  const filterProyek = selProy ? selProy.value : "";
  const opts = getExportExcelDepartmentOptions(mergeSameDept);
  const pickedOpts = opts.filter(o => exportExcelSelectedDepts.has(o.key));
  if(pickedOpts.length === 0){
    alert("Centang minimal 1 departemen terlebih dahulu.");
    return;
  }
  const rawPicked = [];
  pickedOpts.forEach(o => {
    o.rawMembers.forEach(m => { if(!rawPicked.includes(m)) rawPicked.push(m); });
  });
  tutupModalExportExcelRingkasan();
  await eksekusiExportExcelDirect({
    depts: rawPicked,
    proyek: filterProyek,
    mergeSameDept,
    allSelected: pickedOpts.length === opts.length,
    pickedLabels: pickedOpts.map(o => o.key)
  });
}

async function eksekusiExportExcelDirect(directOpts){
  const o = directOpts && typeof directOpts === "object" ? directOpts : {};
  const d = o.dept !== undefined ? o.dept : document.getElementById("fDept").value;
  const p = o.proyek !== undefined ? o.proyek : document.getElementById("fProyek").value;
  const qs = new URLSearchParams();
  if(Array.isArray(o.depts) && o.depts.length > 0 && !o.allSelected){
    qs.set("depts", JSON.stringify(o.depts));
  } else if(d && !Array.isArray(o.depts)){
    qs.set("dept", d);
  }
  if(p) qs.set("proyek", p);
  if(o.mergeSameDept === false) qs.set("merge_dept", "0");
  else qs.set("merge_dept", "1");
  qs.set("_t", String(Date.now()));
  const url = "/api/export-excel?" + qs.toString();
  try{
    const res = await fetch(url);
    if(res.status === 401){
      window.location.href = "/login.html?next=" + encodeURIComponent(window.location.pathname + window.location.search);
      return;
    }
    if(!res.ok){
      let errMsg = "Gagal mengekspor Excel.";
      try{ const errJson = await res.json(); errMsg = errJson.error || errMsg; }catch(_e){}
      throw new Error(errMsg);
    }
    const blob = await res.blob();
    const dlUrl = URL.createObjectURL(blob);
    const a = document.createElement("a");
    const deptLabelPart = Array.isArray(o.pickedLabels) && o.pickedLabels.length > 0 && !o.allSelected
      ? (o.pickedLabels.length <= 3 ? o.pickedLabels.join("-") : `${o.pickedLabels.length}Dept`)
      : d;
    const suffix = [deptLabelPart, p].filter(Boolean).join("_").replace(/[^a-zA-Z0-9_-]+/g, "_");
    a.href = dlUrl;
    a.download = "Ringkasan_Budget_2027" + (suffix ? "_" + suffix : "") + ".xlsx";
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(dlUrl);
  }catch(err){
    alert("Gagal Export Excel: " + err.message);
  }
}

async function exportExcel(directOpts){
  if(directOpts && typeof directOpts === "object"){
    return eksekusiExportExcelDirect(directOpts);
  }
  bukaModalExportExcelRingkasan();
}
function exportCSV(){
  window.location.href = "/api/export.csv?"+new Date().getTime();
}

// ======================================================
// EXPORT FORMAT TEMPLATE IMPOR KUESIONER (PER DEPT / PROYEK / MULTI)
// ======================================================
let expTplMode = "dept_multi_proyek";
let expTplCheckedDepts = new Set();
let expTplCheckedProyeks = new Set();

function getExpTplAllDepts(){
  const set = new Set();
  ((adminSettings && adminSettings.departemen) || []).forEach(d => { if(d) set.add(String(d).trim()); });
  (submissions || []).forEach(s => { if(s && s.departemen) set.add(String(s.departemen).trim()); });
  return Array.from(set).filter(Boolean);
}

function getExpTplAllProyeks(){
  const set = new Set();
  ((adminSettings && adminSettings.proyek) || []).forEach(p => { if(p) set.add(String(p).trim()); });
  (submissions || []).forEach(s => { if(s && s.proyek) set.add(String(s.proyek).trim()); });
  return Array.from(set).filter(Boolean);
}

function toggleExpTplCheckboxValue(kind, val, checked){
  const targetSet = kind === "dept" ? expTplCheckedDepts : expTplCheckedProyeks;
  if(checked) targetSet.add(String(val || "").trim());
  else targetSet.delete(String(val || "").trim());
  updateExpTplLiveSummary();
}

function getExpTplSelection(){
  let depts = [];
  let proyeks = [];
  if(expTplMode === "dept_multi_proyek"){
    const singleD = (document.getElementById("selExpTplSingleDept") || {}).value || "";
    if(singleD) depts = [String(singleD).trim()];
    proyeks = Array.from(expTplCheckedProyeks);
  } else if(expTplMode === "proyek_multi_dept"){
    const singleP = (document.getElementById("selExpTplSingleProyek") || {}).value || "";
    if(singleP) proyeks = [String(singleP).trim()];
    depts = Array.from(expTplCheckedDepts);
  } else {
    depts = Array.from(expTplCheckedDepts);
    proyeks = Array.from(expTplCheckedProyeks);
  }
  return { depts, proyeks };
}

function renderExpTplSelectorsAndCheckboxes(preselectDepts, preselectProyeks){
  const allDepts = getExpTplAllDepts();
  const allProyeks = getExpTplAllProyeks();

  if(Array.isArray(preselectDepts)){
    expTplCheckedDepts = new Set(preselectDepts.map(x => String(x || "").trim()).filter(Boolean));
  }
  if(Array.isArray(preselectProyeks)){
    expTplCheckedProyeks = new Set(preselectProyeks.map(x => String(x || "").trim()).filter(Boolean));
  }

  const selSingleD = document.getElementById("selExpTplSingleDept");
  if(selSingleD){
    const prevD = (preselectDepts && preselectDepts[0]) || selSingleD.value || "";
    selSingleD.innerHTML = allDepts.map(d => {
      const cnt = submissions.filter(s => s.departemen === d).length;
      return `<option value="${escapeHtml(d)}">${escapeHtml(d)} (${cnt} proyek terisi)</option>`;
    }).join("");
    if(prevD && allDepts.includes(prevD)) selSingleD.value = prevD;
    else {
      const firstFilled = allDepts.find(d => submissions.some(s => s.departemen === d)) || allDepts[0] || "";
      if(firstFilled) selSingleD.value = firstFilled;
    }
  }

  const selSingleP = document.getElementById("selExpTplSingleProyek");
  if(selSingleP){
    const prevP = (preselectProyeks && preselectProyeks[0]) || selSingleP.value || "";
    selSingleP.innerHTML = allProyeks.map(p => {
      const cnt = submissions.filter(s => (s.proyek || "") === p).length;
      return `<option value="${escapeHtml(p)}">${escapeHtml(p)} (${cnt} dept terisi)</option>`;
    }).join("");
    if(prevP && allProyeks.includes(prevP)) selSingleP.value = prevP;
    else {
      const firstFilled = allProyeks.find(p => submissions.some(s => (s.proyek || "") === p)) || allProyeks[0] || "";
      if(firstFilled) selSingleP.value = firstFilled;
    }
  }

  const activeSingleD = selSingleD ? selSingleD.value : "";
  const activeSingleP = selSingleP ? selSingleP.value : "";

  const wrapDept = document.getElementById("wrapExpTplDeptCheckboxes");
  if(wrapDept){
    wrapDept.innerHTML = "";
    allDepts.forEach(d => {
      const matchCnt = expTplMode === "proyek_multi_dept" && activeSingleP
        ? submissions.filter(s => s.departemen === d && (s.proyek || "") === activeSingleP).length
        : submissions.filter(s => s.departemen === d).length;
      const isChecked = expTplCheckedDepts.has(d);
      const lbl = document.createElement("label");
      lbl.style.cssText = `display:flex; align-items:center; gap:6px; padding:4px 7px; border:1px solid #e2e8f0; border-radius:7px; background:${matchCnt > 0 ? '#f0fdf4' : '#f8fafc'}; cursor:pointer; font-size:.8rem; margin:0; text-transform:none; letter-spacing:0;`;
      const cb = document.createElement("input");
      cb.type = "checkbox";
      cb.value = d;
      cb.checked = isChecked;
      cb.style.cssText = "width:auto; margin:0;";
      cb.addEventListener("change", () => toggleExpTplCheckboxValue("dept", d, cb.checked));
      const spanName = document.createElement("span");
      spanName.style.cssText = "overflow:hidden; text-overflow:ellipsis; white-space:nowrap;";
      spanName.textContent = d;
      const spanBadge = document.createElement("span");
      spanBadge.style.cssText = matchCnt > 0 ? "color:#047857; font-weight:700; font-size:.71rem;" : "color:var(--muted); font-size:.71rem;";
      spanBadge.textContent = `(${matchCnt})`;
      lbl.appendChild(cb);
      lbl.appendChild(spanName);
      lbl.appendChild(spanBadge);
      wrapDept.appendChild(lbl);
    });
  }

  const wrapProj = document.getElementById("wrapExpTplProyekCheckboxes");
  if(wrapProj){
    wrapProj.innerHTML = "";
    allProyeks.forEach(p => {
      const matchCnt = expTplMode === "dept_multi_proyek" && activeSingleD
        ? submissions.filter(s => s.departemen === activeSingleD && (s.proyek || "") === p).length
        : submissions.filter(s => (s.proyek || "") === p).length;
      const isChecked = expTplCheckedProyeks.has(p);
      const lbl = document.createElement("label");
      lbl.style.cssText = `display:flex; align-items:center; gap:6px; padding:4px 7px; border:1px solid #e2e8f0; border-radius:7px; background:${matchCnt > 0 ? '#f0fdf4' : '#f8fafc'}; cursor:pointer; font-size:.8rem; margin:0; text-transform:none; letter-spacing:0;`;
      const cb = document.createElement("input");
      cb.type = "checkbox";
      cb.value = p;
      cb.checked = isChecked;
      cb.style.cssText = "width:auto; margin:0;";
      cb.addEventListener("change", () => toggleExpTplCheckboxValue("proyek", p, cb.checked));
      const spanName = document.createElement("span");
      spanName.style.cssText = "overflow:hidden; text-overflow:ellipsis; white-space:nowrap;";
      spanName.textContent = p;
      const spanBadge = document.createElement("span");
      spanBadge.style.cssText = matchCnt > 0 ? "color:#047857; font-weight:700; font-size:.71rem;" : "color:var(--muted); font-size:.71rem;";
      spanBadge.textContent = `(${matchCnt})`;
      lbl.appendChild(cb);
      lbl.appendChild(spanName);
      lbl.appendChild(spanBadge);
      wrapProj.appendChild(lbl);
    });
  }
}

function selectExpTplCheckboxes(kind, action){
  const allList = kind === "dept" ? getExpTplAllDepts() : getExpTplAllProyeks();
  const targetSet = kind === "dept" ? expTplCheckedDepts : expTplCheckedProyeks;
  const selSingleD = (document.getElementById("selExpTplSingleDept") || {}).value || "";
  const selSingleP = (document.getElementById("selExpTplSingleProyek") || {}).value || "";

  targetSet.clear();
  if(action === "all"){
    allList.forEach(val => targetSet.add(val));
  } else if(action === "filled"){
    allList.forEach(val => {
      if(kind === "proyek"){
        if(expTplMode === "dept_multi_proyek" && selSingleD){
          if(submissions.some(s => s.departemen === selSingleD && (s.proyek || "") === val)) targetSet.add(val);
        } else if(expTplMode === "custom_multi" && expTplCheckedDepts.size > 0){
          if(submissions.some(s => expTplCheckedDepts.has(s.departemen) && (s.proyek || "") === val)) targetSet.add(val);
        } else {
          if(submissions.some(s => (s.proyek || "") === val)) targetSet.add(val);
        }
      } else {
        if(expTplMode === "proyek_multi_dept" && selSingleP){
          if(submissions.some(s => (s.proyek || "") === selSingleP && s.departemen === val)) targetSet.add(val);
        } else if(expTplMode === "custom_multi" && expTplCheckedProyeks.size > 0){
          if(submissions.some(s => expTplCheckedProyeks.has(s.proyek || "") && s.departemen === val)) targetSet.add(val);
        } else {
          if(submissions.some(s => s.departemen === val)) targetSet.add(val);
        }
      }
    });
  }
  renderExpTplSelectorsAndCheckboxes();
  updateExpTplLiveSummary();
}

function setExportKuesionerMode(mode, initOpts){
  expTplMode = (mode === "proyek_multi_dept" || mode === "custom_multi") ? mode : "dept_multi_proyek";
  const opts = initOpts && typeof initOpts === "object" ? initOpts : {};

  [
    { id: "btnExpModeDept", mode: "dept_multi_proyek" },
    { id: "btnExpModeProyek", mode: "proyek_multi_dept" },
    { id: "btnExpModeCustom", mode: "custom_multi" }
  ].forEach(item => {
    const btn = document.getElementById(item.id);
    if(!btn) return;
    const active = item.mode === expTplMode;
    btn.classList.toggle("btn-primary", active);
    btn.classList.toggle("btn-outline", !active);
  });

  const pSingleD = document.getElementById("expTplSingleDeptPanel");
  const pSingleP = document.getElementById("expTplSingleProyekPanel");
  const pMultiD = document.getElementById("expTplDeptPanel");
  const pMultiP = document.getElementById("expTplProyekPanel");
  if(pSingleD) pSingleD.hidden = expTplMode !== "dept_multi_proyek";
  if(pSingleP) pSingleP.hidden = expTplMode !== "proyek_multi_dept";
  if(pMultiD) pMultiD.hidden = expTplMode === "dept_multi_proyek";
  if(pMultiP) pMultiP.hidden = expTplMode === "proyek_multi_dept";

  renderExpTplSelectorsAndCheckboxes(opts.depts, opts.proyeks);
  if(opts.depts === undefined && opts.proyeks === undefined){
    if(expTplMode === "dept_multi_proyek"){
      selectExpTplCheckboxes("proyek", "filled");
    } else if(expTplMode === "proyek_multi_dept"){
      selectExpTplCheckboxes("dept", "filled");
    } else {
      selectExpTplCheckboxes("dept", "filled");
      selectExpTplCheckboxes("proyek", "filled");
    }
    return;
  }
  updateExpTplLiveSummary();
}

function onChangeExpTplSingleDept(){
  renderExpTplSelectorsAndCheckboxes(undefined, []);
  selectExpTplCheckboxes("proyek", "filled");
}

function onChangeExpTplSingleProyek(){
  renderExpTplSelectorsAndCheckboxes([], undefined);
  selectExpTplCheckboxes("dept", "filled");
}

function syncExportKuesionerFromActiveFilter(){
  const d = (document.getElementById("fDept") || {}).value || "";
  const p = (document.getElementById("fProyek") || {}).value || "";
  if(d && !p){
    const matchedProys = submissions.filter(s => s.departemen === d).map(s => s.proyek || "").filter(Boolean);
    setExportKuesionerMode("dept_multi_proyek", { depts: [d], proyeks: matchedProys });
  } else if(!d && p){
    const matchedDepts = submissions.filter(s => (s.proyek || "") === p).map(s => s.departemen).filter(Boolean);
    setExportKuesionerMode("proyek_multi_dept", { depts: matchedDepts, proyeks: [p] });
  } else if(d && p){
    setExportKuesionerMode("dept_multi_proyek", { depts: [d], proyeks: [p] });
  } else {
    setExportKuesionerMode("custom_multi");
  }
}

function updateExpTplLiveSummary(){
  const sel = getExpTplSelection();
  const cntD = document.getElementById("expTplDeptCount");
  const cntP = document.getElementById("expTplProyekCount");
  if(cntD) cntD.textContent = String(sel.depts.length);
  if(cntP) cntP.textContent = String(sel.proyeks.length);

  const summaryEl = document.getElementById("expTplLiveSummary");
  const btn = document.getElementById("btnConfirmExportKuesioner");
  const statusEl = document.getElementById("expTplStatus");
  if(statusEl) statusEl.innerHTML = "";

  if(sel.depts.length === 0 || sel.proyeks.length === 0){
    if(summaryEl){
      summaryEl.innerHTML = `<span class="err-msg">Pilih minimal <b>1 Departemen</b> dan <b>1 Proyek / Site</b> terlebih dahulu.</span>`;
    }
    if(btn) btn.disabled = true;
    return;
  }

  const deptSet = new Set(sel.depts);
  const projSet = new Set(sel.proyeks);
  const includeSkipped = !!(document.getElementById("chkExpTplIncludeSkipped") && document.getElementById("chkExpTplIncludeSkipped").checked);
  const splitSheets = (document.getElementById("selExpTplSplitSheets") || {}).value || "combined";

  const matchedSubs = submissions.filter(s => deptSet.has(s.departemen) && projSet.has(s.proyek || ""));
  if(matchedSubs.length === 0){
    if(summaryEl){
      summaryEl.innerHTML = `<span class="err-msg">Belum ada pengisian kuesioner untuk kombinasi Departemen &amp; Proyek yang dicentang.</span>`;
    }
    if(btn) btn.disabled = true;
    return;
  }

  const matchedDepts = Array.from(new Set(matchedSubs.map(s => s.departemen).filter(Boolean)));
  const matchedProyeks = Array.from(new Set(matchedSubs.map(s => s.proyek || "").filter(Boolean)));
  let detailRowsCount = 0;
  let totalRp = 0;
  matchedSubs.forEach(s => {
    (s.items || []).forEach(it => {
      if(it.skipped){
        if(includeSkipped) detailRowsCount++;
        return;
      }
      totalRp += Number(it.total) || 0;
      const dList = Array.isArray(it.detail_items) ? it.detail_items : [];
      if(dList.length > 0){
        detailRowsCount += dList.length;
      } else {
        MONTH_KEYS.forEach(mk => { if((Number(it[mk]) || 0) > 0) detailRowsCount++; });
      }
    });
  });

  let formatLabel = "";
  if(splitSheets === "by_proyek"){
    formatLabel = `Multi-Sheet dipisah per Proyek (${matchedProyeks.length} sheet proyek, kolom Format Kuesioner)`;
  } else if(splitSheets === "by_dept"){
    formatLabel = `Multi-Sheet dipisah per Departemen (${matchedDepts.length} sheet departemen, kolom Format Kuesioner)`;
  } else if(matchedDepts.length === 1 && matchedProyeks.length === 1){
    formatLabel = `Template Single-Proyek Kuesioner (16 kolom, 1 sheet 'Input Budget 2027') — Siap Impor Single-Proyek`;
  } else if(matchedDepts.length === 1){
    formatLabel = `Template Multi-Proyek Kuesioner (17 kolom: +Proyek di 'Input Budget 2027') — Siap Impor Multi-Proyek`;
  } else {
    formatLabel = `Template Multi-Departemen &amp; Proyek (18 kolom: +Departemen &amp; +Proyek di 'Input Budget 2027')`;
  }

  const pills = matchedSubs.slice(0, 8).map(s =>
    `<span class="badge badge-akun" style="margin:2px 3px 0 0;">${escapeHtml(s.departemen)} &bull; ${escapeHtml(s.proyek || "-")}</span>`
  ).join("") + (matchedSubs.length > 8 ? ` <span class="muted">+${matchedSubs.length - 8} lainnya</span>` : "");

  if(summaryEl){
    summaryEl.innerHTML = `
      <div><b>✅ Siap Diunduh:</b> ${matchedSubs.length} pengisian (${matchedDepts.length} Dept &times; ${matchedProyeks.length} Proyek) &bull; <b>${detailRowsCount}</b> baris template &bull; Total Belanja: <b>Rp ${fmtRp(totalRp)}</b></div>
      <div style="margin-top:4px; color:var(--primary-dark);"><b>Format File:</b> ${formatLabel}</div>
      <div style="margin-top:6px;">${pills}</div>
    `;
  }
  if(btn) btn.disabled = false;
}

function bukaModalExportTemplateKuesioner(){
  const modal = document.getElementById("modalExportTemplateKuesioner");
  if(!modal) return;
  syncExportKuesionerFromActiveFilter();
  modal.style.display = "block";
  modal.setAttribute("aria-hidden", "false");
}

function tutupModalExportTemplateKuesioner(){
  const modal = document.getElementById("modalExportTemplateKuesioner");
  if(!modal) return;
  modal.style.display = "none";
  modal.setAttribute("aria-hidden", "true");
}

async function eksekusiExportTemplateKuesioner(){
  const sel = getExpTplSelection();
  if(sel.depts.length === 0 || sel.proyeks.length === 0) return;
  const includeSkipped = !!(document.getElementById("chkExpTplIncludeSkipped") && document.getElementById("chkExpTplIncludeSkipped").checked);
  const splitSheets = (document.getElementById("selExpTplSplitSheets") || {}).value || "combined";
  const btn = document.getElementById("btnConfirmExportKuesioner");
  const statusEl = document.getElementById("expTplStatus");
  if(btn) btn.disabled = true;
  if(statusEl) statusEl.innerHTML = '<span class="muted">Menyiapkan file Excel format Template Impor Kuesioner...</span>';

  try{
    if(!adminAuthorization){
      try{
        const cached = typeof sessionStorage !== "undefined" && sessionStorage.getItem("budget2027_admin_auth");
        if(cached) adminAuthorization = cached;
      }catch(_e){}
    }
    const headers = { "Content-Type": "application/json" };
    if(adminAuthorization) headers.Authorization = adminAuthorization;
    const payload = JSON.stringify({
      depts: sel.depts,
      proyeks: sel.proyeks,
      include_skipped: includeSkipped,
      split_sheets: splitSheets
    });
    let res = await fetch("/api/export-kuesioner-excel", {
      method: "POST",
      cache: "no-store",
      headers: { "Content-Type": "application/json" },
      body: payload
    });
    if(res.status === 401){
      window.location.href = "/login.html?next=" + encodeURIComponent(window.location.pathname + window.location.search);
      return;
    }
    if(!res.ok){
      let errMsg = "Gagal mengekspor Excel format kuesioner.";
      try{ const errJson = await res.json(); errMsg = errJson.error || errMsg; }catch(_e){}
      throw new Error(errMsg);
    }

    let filename = "Format_Kuesioner_Budget_2027.xlsx";
    const disp = res.headers && typeof res.headers.get === "function" ? (res.headers.get("content-disposition") || "") : "";
    const fnMatch = disp.match(/filename="?([^";]+)"?/i);
    if(fnMatch && fnMatch[1]) filename = fnMatch[1].trim();

    const blob = await res.blob();
    const dlUrl = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = dlUrl;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(dlUrl);
    if(statusEl) statusEl.innerHTML = `<span class="ok-msg">✅ Berhasil diunduh: <b>${escapeHtml(filename)}</b></span>`;
    showAdminToast("📥 Download " + filename + " berhasil!", "success", 3600);
  }catch(err){
    if(statusEl) statusEl.innerHTML = `<span class="err-msg">❌ ${escapeHtml(err.message)}</span>`;
    showAdminToast("Gagal export format kuesioner: " + err.message, "error");
  }finally{
    updateExpTplLiveSummary();
  }
}


// ======================================================
// GL MASTER, SINKRONISASI DATA LAMA & EDIT GL ITEM
// ======================================================
let lastSyncGlAuditId = "";
let glMasterTab = "accounts";
let glMasterFilterMode = "all";
let currentEditGlContext = null;

async function reloadGlMasterAdmin(){
  try{
    const res = await fetch("/api/gl-master").then(r => r.json());
    if(res && Array.isArray(res.accounts)){
      glMaster = res;
      rebuildAdminGlIndexes();
    }
  }catch(_e){}
}

// ---------- Modal Sinkronisasi GL ----------
async function bukaModalSyncGl(){
  lastSyncGlAuditId = "";
  const undoBtn = document.getElementById("btnUndoSyncGlQuick");
  if(undoBtn) undoBtn.hidden = true;
  document.getElementById("modalSyncGl").style.display = "block";
  document.getElementById("modalSyncGl").setAttribute("aria-hidden", "false");
  await Promise.all([previewSyncGlFields(), loadSyncGlHistory()]);
}

function tutupModalSyncGl(){
  document.getElementById("modalSyncGl").style.display = "none";
  document.getElementById("modalSyncGl").setAttribute("aria-hidden", "true");
}

function collectSyncCustomBindings(){
  const bindings = {};
  document.querySelectorAll(".sync-custom-row").forEach(row => {
    const akun = row.dataset.akun;
    const noAkun = (row.querySelector(".sync-custom-no").value || "").trim();
    const tipeAkun = (row.querySelector(".sync-custom-tipe").value || "").trim();
    if(akun && (noAkun || tipeAkun)){
      bindings[akun] = { no_akun: noAkun, tipe_akun: tipeAkun };
    }
  });
  return bindings;
}

function getSyncGlOptionsPayload(mode){
  return {
    mode,
    detect_vendors: !!document.getElementById("syncOptDetectVendors").checked,
    override_existing: !!document.getElementById("syncOptOverrideExisting").checked,
    fill_default_tipe_pihak: (document.getElementById("syncOptDefaultTipePihak") ? document.getElementById("syncOptDefaultTipePihak").value : "Pemasok") || "",
    custom_bindings: collectSyncCustomBindings()
  };
}

async function previewSyncGlFields(){
  const statusEl = document.getElementById("statusSyncGl");
  const sumEl = document.getElementById("syncPreviewSummary");
  const unmappedEl = document.getElementById("syncUnmappedContainer");
  const btnApply = document.getElementById("btnApplySyncGl");
  statusEl.innerHTML = '<span class="muted">Memindai seluruh pengisian di database...</span>';
  btnApply.disabled = true;
  try{
    const res = await fetchWithAdminAuth("/api/submissions/sync-gl-fields", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(getSyncGlOptionsPayload("preview"))
    });
    sumEl.innerHTML = `
      <div class="sync-metric"><div class="v">${Number(res.affected_submissions||0)} / ${Number(res.total_submissions||0)}</div><div class="l">Pengisian Terdampak</div></div>
      <div class="sync-metric"><div class="v">${Number(res.updated_item_rows||0)} / ${Number(res.total_active_items||0)}</div><div class="l">Akun Akan Dilengkapi</div></div>
      <div class="sync-metric"><div class="v">${Number(res.updated_detail_rows||0)} / ${Number(res.total_detail_rows||0)}</div><div class="l">Baris Item Akan Di-update</div></div>
      <div class="sync-metric"><div class="v">${Number(res.detected_vendors||0)}</div><div class="l">Pemasok Terdeteksi Otomatis</div></div>
    `;

    const unmapped = Array.isArray(res.unmapped_accounts) ? res.unmapped_accounts : [];
    if(unmapped.length > 0){
      const tipeOpts = glMaster.tipe_akun_list || ["Harga Pokok Penjualan", "Beban", "Beban lain-lain", "Pendapatan lain"];
      unmappedEl.innerHTML = `
        <div style="margin-top:12px; border:1px solid #fde68a; background:#fffbeb; border-radius:10px; padding:12px;">
          <div style="font-weight:700; color:#92400e; margin-bottom:6px;">⚠️ ${unmapped.length} Akun di Data Tersimpan Belum Memiliki No. Akun GL di <code>bara gl.xlsx</code></div>
          <p class="muted" style="margin:0 0 8px 0; font-size:.82rem;">Isi manual No. Akun &amp; Tipe Akun di bawah bila ingin sekaligus melengkapinya (juga akan disimpan ke Master Akun GL):</p>
          <div style="display:flex; flex-direction:column; gap:6px;">
            ${unmapped.map(u => {
              const cur = getAdminGlForAccount(u.akun);
              return `
                <div class="sync-custom-row" data-akun="${escapeHtml(u.akun)}" style="display:flex; flex-wrap:wrap; align-items:center; gap:8px; background:#fff; padding:8px 10px; border:1px solid #fcd34d; border-radius:8px; font-size:.82rem;">
                  <div style="flex:1; min-width:200px;"><b>${escapeHtml(u.akun)}</b> <span class="muted">(${Number(u.count||0)} pengisian)</span></div>
                  <input type="text" class="sync-custom-no" list="adminDatalistGlNoAkun" value="${escapeHtml(cur.no_akun || "")}" placeholder="Isi No. Akun (opsional)" style="width:165px;">
                  <select class="sync-custom-tipe" style="width:185px;">
                    ${tipeOpts.map(t => `<option value="${escapeHtml(t)}" ${(cur.tipe_akun || u.tipe_akun) === t ? "selected" : ""}>${escapeHtml(t)}</option>`).join("")}
                  </select>
                </div>
              `;
            }).join("")}
          </div>
          <label style="display:flex; align-items:center; gap:6px; margin-top:8px; font-size:.82rem; font-weight:600; cursor:pointer;">
            <input type="checkbox" id="syncSaveCustomBindingsToMaster" checked>
            Simpan mapping di atas ke Master Akun GL agar pengisian berikutnya otomatis terisi
          </label>
        </div>
      `;
    } else {
      unmappedEl.innerHTML = '<div style="margin-top:10px; padding:8px 12px; background:#f0fdf4; border:1px solid #bbf7d0; border-radius:8px; font-size:.83rem; color:#166534;">✅ Seluruh akun pada pengisian yang tersimpan sudah memiliki binding Master GL!</div>';
    }

    const totalChanges = (res.updated_item_rows || 0) + (res.updated_detail_rows || 0);
    btnApply.disabled = totalChanges === 0 && Object.keys(collectSyncCustomBindings()).length === 0;
    statusEl.innerHTML = totalChanges > 0
      ? `<span class="ok-msg">Siap memperbarui ${res.updated_item_rows} akun dan ${res.updated_detail_rows} baris detail item pada ${res.affected_submissions} pengisian.</span>`
      : '<span class="muted">Semua data pengisian yang tersimpan sudah lengkap atau tidak ada perubahan baru yang diperlukan.</span>';
  }catch(err){
    statusEl.innerHTML = '<span class="err-msg">❌ ' + escapeHtml(err.message) + '</span>';
  }
}

async function applySyncGlFields(){
  const customBindings = collectSyncCustomBindings();
  const payload = getSyncGlOptionsPayload("apply");
  if(!confirm("Terapkan kelengkapan No. Akun, Tipe Akun & Pelanggan/Pemasok ke semua data pengisian yang terdampak di database?")) return;
  const btn = document.getElementById("btnApplySyncGl");
  const statusEl = document.getElementById("statusSyncGl");
  btn.disabled = true;
  statusEl.innerHTML = '<span class="muted">Menyimpan kelengkapan data GL ke database...</span>';
  try{
    const saveMasterChk = document.getElementById("syncSaveCustomBindingsToMaster");
    if(saveMasterChk && saveMasterChk.checked && Object.keys(customBindings).length > 0){
      const gmRes = await fetchWithAdminAuth("/api/gl-master/custom", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ bindings: customBindings })
      });
      if(gmRes && gmRes.gl_master){
        glMaster = gmRes.gl_master;
        rebuildAdminGlIndexes();
      }
    }

    const res = await fetchWithAdminAuth("/api/submissions/sync-gl-fields", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload)
    });
    lastSyncGlAuditId = res.audit_id || "";
    const undoBtn = document.getElementById("btnUndoSyncGlQuick");
    if(undoBtn) undoBtn.hidden = !lastSyncGlAuditId;

    const latestSubs = await fetchWithAdminAuth("/api/submissions");
    if(Array.isArray(latestSubs)) submissions = latestSubs;
    await refreshAllAdminViews();
    if(currentShowSubmissionId){
      const curSub = submissions.find(x => x.id === currentShowSubmissionId);
      if(curSub) bukaShowData(curSub);
    }
    await Promise.all([previewSyncGlFields(), loadSyncGlHistory()]);
    statusEl.innerHTML = `<span class="ok-msg">✅ Berhasil melengkapi ${res.updated_item_rows} akun &amp; ${res.updated_detail_rows} detail item pada ${res.affected_submissions} pengisian!</span>`;
    showAdminToast("Sinkronisasi data GL berhasil diterapkan!", "success");
  }catch(err){
    statusEl.innerHTML = '<span class="err-msg">❌ ' + escapeHtml(err.message) + '</span>';
    btn.disabled = false;
  }
}

async function loadSyncGlHistory(){
  const listEl = document.getElementById("syncGlHistoryList");
  if(!listEl) return;
  try{
    const res = await fetchWithAdminAuth("/api/submissions/sync-gl-history");
    const list = res.history || [];
    if(list.length === 0){
      listEl.innerHTML = '<div class="muted" style="font-size:.82rem;">Belum ada riwayat sinkronisasi data GL.</div>';
      return;
    }
    listEl.innerHTML = list.slice(0, 10).map(h => {
      const s = h.summary || {};
      const isUndone = !!h.undone_at;
      return `
        <div style="display:flex; flex-wrap:wrap; justify-content:space-between; align-items:center; gap:8px; background:${isUndone ? '#f8fafc' : '#fff'}; border:1px solid var(--border); border-radius:8px; padding:8px 10px; font-size:.81rem; opacity:${isUndone ? '0.65' : '1'};">
          <div>
            <b>${fmtTanggal(h.created_at)}</b> &bull;
            ${Number(s.affected_submissions||0)} pengisian, ${Number(s.updated_detail_rows||0)} detail item
            ${isUndone ? ` &bull; <span class="badge badge-skip">Sudah di-Undo (${fmtTanggal(h.undone_at)})</span>` : ""}
          </div>
          ${!isUndone ? `<button class="btn btn-outline btn-xs" type="button" onclick="undoSyncGlById('${escapeHtml(h.id)}')">↩️ Undo</button>` : ""}
        </div>
      `;
    }).join("");
  }catch(_e){
    listEl.innerHTML = '<div class="muted" style="font-size:.82rem;">Riwayat sinkronisasi tidak tersedia.</div>';
  }
}

async function undoLastSyncGlQuick(){
  if(!lastSyncGlAuditId) return;
  const ok = await undoSyncGlById(lastSyncGlAuditId);
  if(ok){
    lastSyncGlAuditId = "";
    const undoBtn = document.getElementById("btnUndoSyncGlQuick");
    if(undoBtn) undoBtn.hidden = true;
  }
}

async function undoSyncGlById(auditId){
  if(!auditId || !confirm("Batalkan (Undo) hasil sinkronisasi GL ini dan kembalikan data seperti sebelumnya?")) return false;
  try{
    const res = await fetchWithAdminAuth("/api/submissions/sync-gl-fields/undo", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ audit_id: auditId })
    });
    const latestSubs = await fetchWithAdminAuth("/api/submissions");
    if(Array.isArray(latestSubs)) submissions = latestSubs;
    await refreshAllAdminViews();
    if(currentShowSubmissionId){
      const curSub = submissions.find(x => x.id === currentShowSubmissionId);
      if(curSub) bukaShowData(curSub);
    }
    await Promise.all([previewSyncGlFields(), loadSyncGlHistory()]);
    showAdminToast(`Sinkronisasi dibatalkan (${res.restored_submissions} pengisian dipulihkan)`, "warn");
    return true;
  }catch(err){
    alert("Gagal Undo Sinkronisasi: " + err.message);
    return false;
  }
}

// ---------- Modal Master Akun GL ----------
async function bukaModalGlMaster(){
  document.getElementById("modalGlMaster").style.display = "block";
  document.getElementById("modalGlMaster").setAttribute("aria-hidden", "false");
  await reloadGlMasterAdmin();
  const mappedCount = (glMaster.accounts || []).filter(a => a.no_akun).length;
  document.getElementById("glMasterStatus").innerHTML = `Sumber: <b>${escapeHtml(glMaster.source || "bara gl.xlsx")}</b> &bull; Total <b>${(glMaster.accounts||[]).length}</b> Akun GL (${mappedCount} punya No. Akun) &bull; <b>${(glMaster.pihak_list||[]).length}</b> Pelanggan/Pemasok.`;
  switchGlMasterTab(glMasterTab);
}

function tutupModalGlMaster(){
  document.getElementById("modalGlMaster").style.display = "none";
  document.getElementById("modalGlMaster").setAttribute("aria-hidden", "true");
}

function switchGlMasterTab(tab){
  glMasterTab = tab === "pihak" ? "pihak" : "accounts";
  document.getElementById("glTabAccounts").hidden = glMasterTab !== "accounts";
  document.getElementById("glTabPihak").hidden = glMasterTab !== "pihak";
  document.getElementById("tabBtnGlAccounts").classList.toggle("active", glMasterTab === "accounts");
  document.getElementById("tabBtnGlPihak").classList.toggle("active", glMasterTab === "pihak");
  if(glMasterTab === "accounts") renderGlMasterAccountsTable();
  else renderGlMasterPihakTable();
}

function setGlMasterFilter(mode){
  glMasterFilterMode = mode || "all";
  document.querySelectorAll("[data-glfilter]").forEach(btn => {
    btn.classList.toggle("active", btn.dataset.glfilter === glMasterFilterMode);
  });
  renderGlMasterAccountsTable();
}

function renderGlMasterAccountsTable(){
  const tb = document.getElementById("tbodyGlMasterAccounts");
  if(!tb) return;
  const q = String((document.getElementById("searchGlMasterAccount") || {}).value || "").trim().toLowerCase();
  const tipeOpts = glMaster.tipe_akun_list || ["Harga Pokok Penjualan", "Beban", "Beban lain-lain", "Pendapatan lain"];
  const list = (glMaster.accounts || []).filter(a => {
    if(glMasterFilterMode === "questionnaire" && !a.in_questionnaire) return false;
    if(glMasterFilterMode === "missing" && a.no_akun) return false;
    if(q){
      const hay = [a.nama, a.no_akun, a.tipe_akun, a.kategori].filter(Boolean).join(" ").toLowerCase();
      if(!hay.includes(q)) return false;
    }
    return true;
  });
  tb.innerHTML = "";
  if(list.length === 0){
    tb.innerHTML = '<tr><td colspan="6" class="muted" style="text-align:center; padding:16px;">Tidak ada akun yang cocok.</td></tr>';
    return;
  }
  list.forEach(a => {
    const tr = document.createElement("tr");
    const statusLabel = a.custom_override
      ? '<span class="badge badge-akun">Custom</span>'
      : (a.no_akun ? '<span class="gl-code-badge">GL Valid</span>' : '<span class="gl-missing-badge">Belum Ada</span>');
    const ruleHint = isBiayaPeralatanKerjaAccount(a.nama)
      ? `<div style="font-size:.72rem; color:#0369a1; font-weight:500; margin-top:2px;">Aturan Dept: SERVICE &amp; PRODUKSI = HPP &bull; Dept Lain = Beban</div>`
      : "";
    tr.innerHTML = `
      <td style="font-weight:600;">${escapeHtml(a.nama)} ${a.in_questionnaire ? '<span class="badge-count-pill">Kuesioner</span>' : ""}${ruleHint}</td>
      <td><input type="text" class="gl-row-no" value="${escapeHtml(a.no_akun || "")}" placeholder="No. Akun" style="width:140px; padding:4px 7px; font-size:.8rem;"></td>
      <td><select class="gl-row-tipe" style="width:175px; padding:4px 7px; font-size:.8rem;">
        ${buildGlSelectOpts(tipeOpts, a.tipe_akun)}
      </select></td>
      <td style="color:var(--muted);">${escapeHtml(a.kategori || "-")}</td>
      <td style="text-align:center;">${statusLabel}</td>
      <td style="text-align:center;"><button class="btn btn-outline btn-xs" type="button">💾 Simpan</button></td>
    `;
    tr.querySelector("button").addEventListener("click", async () => {
      const no_akun = tr.querySelector(".gl-row-no").value.trim();
      const tipe_akun = tr.querySelector(".gl-row-tipe").value.trim();
      await simpanCustomGlBinding(a.nama, no_akun, tipe_akun);
    });
    tb.appendChild(tr);
  });
}

function buildGlSelectOpts(list, currentVal){
  const cur = String(currentVal || "").trim();
  const arr = [...(list || [])];
  if(cur && !arr.includes(cur)) arr.push(cur);
  return '<option value="">-- Pilih Tipe --</option>' +
    arr.map(t => `<option value="${escapeHtml(t)}" ${t === cur ? "selected" : ""}>${escapeHtml(t)}</option>`).join("");
}

async function simpanCustomGlBinding(namaAkun, noAkun, tipeAkun){
  try{
    const res = await fetchWithAdminAuth("/api/gl-master/custom", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ bindings: { [namaAkun]: { no_akun: noAkun, tipe_akun: tipeAkun } } })
    });
    if(res && res.gl_master){
      glMaster = res.gl_master;
      rebuildAdminGlIndexes();
      renderGlMasterAccountsTable();
      renderTabelAkun();
      showAdminToast(`Binding GL "${namaAkun}" berhasil disimpan`, "success");
    }
  }catch(err){
    alert("Gagal menyimpan binding GL: " + err.message);
  }
}

function renderGlMasterPihakTable(){
  const tb = document.getElementById("tbodyGlMasterPihak");
  if(!tb) return;
  const list = glMaster.pihak_list || [];
  tb.innerHTML = "";
  if(list.length === 0){
    tb.innerHTML = '<tr><td colspan="4" class="muted" style="text-align:center; padding:16px;">Belum ada daftar Pelanggan/Pemasok.</td></tr>';
    return;
  }
  list.forEach(p => {
    const tr = document.createElement("tr");
    tr.innerHTML = `
      <td style="font-weight:600;">${escapeHtml(p.nama)}</td>
      <td><span class="tipe-pihak-badge">${escapeHtml(p.tipe || "Pemasok")}</span></td>
      <td style="color:var(--muted); font-size:.8rem;">${escapeHtml((p.akun_terkait || []).slice(0, 4).join(", ") || "-")}</td>
      <td style="text-align:center;" class="mon">${Number(p.ref_count || 0)}</td>
    `;
    tb.appendChild(tr);
  });
}

async function tambahPihakMasterGl(){
  const nama = (document.getElementById("inputNewPihakNama").value || "").trim();
  const tipe = document.getElementById("inputNewPihakTipe").value || "Pemasok";
  if(!nama){
    alert("Masukkan nama Pelanggan / Pemasok terlebih dahulu.");
    return;
  }
  try{
    const res = await fetchWithAdminAuth("/api/gl-master/custom", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ add_pihak: { nama, tipe } })
    });
    if(res && res.gl_master){
      glMaster = res.gl_master;
      rebuildAdminGlIndexes();
      renderGlMasterPihakTable();
      document.getElementById("inputNewPihakNama").value = "";
      showAdminToast(`"${nama}" ditambahkan ke database Pelanggan/Pemasok`, "success");
    }
  }catch(err){
    alert("Gagal menambahkan Pelanggan/Pemasok: " + err.message);
  }
}

// ---------- Modal Edit GL & Pemasok Item pada Submission ----------
function bukaEditItemGl(subId, akunNama){
  const s = submissions.find(x => x.id === subId);
  if(!s) return;
  const item = (s.items || []).find(it => it.akun === akunNama);
  if(!item) return;
  currentEditGlContext = { subId: s.id, akun: akunNama };

  const defGl = getAdminGlForAccount(akunNama, s.departemen);
  const itemNoAkun = item.no_akun || defGl.no_akun || "";
  const itemTipeAkun = getAdminDeptSpecificTipeAkun(akunNama, s.departemen, item.tipe_akun || defGl.tipe_akun || "");

  document.getElementById("editItemGlHeaderInfo").innerHTML = `
    <strong>Departemen / Proyek:</strong> ${escapeHtml(s.departemen)} - ${escapeHtml(s.proyek || "-")} &nbsp;|&nbsp;
    <strong>Akun:</strong> ${escapeHtml(akunNama)} &nbsp;|&nbsp;
    <strong>Jumlah Baris Detail:</strong> ${(item.detail_items || []).length}
  `;
  document.getElementById("editAccountNoAkun").value = itemNoAkun;
  document.getElementById("editAccountTipeAkun").value = itemTipeAkun;
  document.getElementById("statusEditItemGl").textContent = "";

  const tipeAkunList = glMaster.tipe_akun_list || ["Harga Pokok Penjualan", "Beban", "Beban lain-lain", "Pendapatan lain"];
  const tb = document.getElementById("tbodyEditItemGl");
  tb.innerHTML = "";
  const details = Array.isArray(item.detail_items) ? item.detail_items : [];
  if(details.length === 0){
    tb.innerHTML = '<tr><td colspan="6" class="muted" style="text-align:center; padding:14px;">Akun ini tidak memiliki baris detail item; pengubahan No. Akun/Tipe Akun akan disimpan di level akun.</td></tr>';
  } else {
    details.forEach((di, idx) => {
      const tr = document.createElement("tr");
      tr.className = "edit-gl-detail-row";
      tr.dataset.idx = String(idx);
      tr.innerHTML = `
        <td class="mon">${idx + 1}</td>
        <td style="font-weight:600;">${escapeHtml(di.nama || "-")}${di.keterangan ? `<br><span class="muted" style="font-size:.75rem;">${escapeHtml(di.keterangan)}</span>` : ""}</td>
        <td>${escapeHtml(di.bulan || "-")}</td>
        <td><input type="text" class="egl-nama-pihak" list="adminDatalistPemasok" value="${escapeHtml(di.nama_pihak || "")}" placeholder="Nama Pemasok/Pelanggan" style="width:100%; padding:4px 7px; font-size:.8rem;"></td>
        <td><input type="text" class="egl-no-akun" list="adminDatalistGlNoAkun" value="${escapeHtml(di.no_akun || itemNoAkun)}" placeholder="No. Akun" style="width:100%; padding:4px 7px; font-size:.8rem;"></td>
        <td><select class="egl-tipe-akun" style="width:100%; padding:4px 7px; font-size:.8rem;">${buildGlSelectOpts(tipeAkunList, di.tipe_akun || itemTipeAkun)}</select></td>
      `;
      tb.appendChild(tr);
    });
  }

  document.getElementById("modalEditItemGl").style.display = "block";
  document.getElementById("modalEditItemGl").setAttribute("aria-hidden", "false");
}

function tutupEditItemGl(){
  document.getElementById("modalEditItemGl").style.display = "none";
  document.getElementById("modalEditItemGl").setAttribute("aria-hidden", "true");
  currentEditGlContext = null;
}

function applyGlDefaultToAllEditedRows(){
  const noVal = document.getElementById("editAccountNoAkun").value.trim();
  const tipeVal = document.getElementById("editAccountTipeAkun").value.trim();
  document.querySelectorAll(".edit-gl-detail-row").forEach(tr => {
    if(noVal) tr.querySelector(".egl-no-akun").value = noVal;
    if(tipeVal) tr.querySelector(".egl-tipe-akun").value = tipeVal;
  });
}

async function simpanEditItemGl(){
  if(!currentEditGlContext) return;
  const btn = document.getElementById("btnSaveEditItemGl");
  const statusEl = document.getElementById("statusEditItemGl");
  btn.disabled = true;
  statusEl.textContent = "Menyimpan perubahan data GL item...";
  const detail_updates = [];
  document.querySelectorAll(".edit-gl-detail-row").forEach(tr => {
    detail_updates.push({
      index: Number(tr.dataset.idx),
      nama_pihak: tr.querySelector(".egl-nama-pihak").value.trim(),
      no_akun: tr.querySelector(".egl-no-akun").value.trim(),
      tipe_akun: tr.querySelector(".egl-tipe-akun").value.trim()
    });
  });

  try{
    const res = await fetchWithAdminAuth("/api/submissions/update-item-gl", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        submission_id: currentEditGlContext.subId,
        akun: currentEditGlContext.akun,
        item_no_akun: document.getElementById("editAccountNoAkun").value.trim(),
        item_tipe_akun: document.getElementById("editAccountTipeAkun").value.trim(),
        detail_updates
      })
    });
    updateSubmissionInMemory(res.submission);
    await refreshAllAdminViews();
    if(currentShowSubmissionId === currentEditGlContext.subId){
      bukaShowData(res.submission);
    }
    tutupEditItemGl();
    showAdminToast("Data GL & Pelanggan/Pemasok item berhasil diperbarui", "success");
  }catch(err){
    statusEl.innerHTML = '<span class="err-msg">❌ ' + escapeHtml(err.message) + '</span>';
  }finally{
    btn.disabled = false;
  }
}

window.onSearchFilterChange = onSearchFilterChange;
window.resetAdminFilters = resetAdminFilters;
window.bukaModalSyncGl = bukaModalSyncGl;
window.tutupModalSyncGl = tutupModalSyncGl;
window.previewSyncGlFields = previewSyncGlFields;
window.applySyncGlFields = applySyncGlFields;
window.undoLastSyncGlQuick = undoLastSyncGlQuick;
window.undoSyncGlById = undoSyncGlById;
window.bukaModalGlMaster = bukaModalGlMaster;
window.tutupModalGlMaster = tutupModalGlMaster;
window.switchGlMasterTab = switchGlMasterTab;
window.setGlMasterFilter = setGlMasterFilter;
window.renderGlMasterAccountsTable = renderGlMasterAccountsTable;
window.tambahPihakMasterGl = tambahPihakMasterGl;
window.bukaEditItemGl = bukaEditItemGl;
window.tutupEditItemGl = tutupEditItemGl;
window.applyGlDefaultToAllEditedRows = applyGlDefaultToAllEditedRows;
window.simpanEditItemGl = simpanEditItemGl;


// ---------- Modal Pengaturan Global Batas Asset & Umur Depresiasi ----------
function bukaModalAssetDepSetting(){
  document.getElementById("admAssetThreshold").value = getAdminAssetThreshold();
  document.getElementById("admDepYears").value = getAdminDepYears();
  document.getElementById("statusAssetDepSetting").textContent = "";
  document.getElementById("modalAssetDepSetting").style.display = "block";
  document.getElementById("modalAssetDepSetting").setAttribute("aria-hidden", "false");
}

function tutupModalAssetDepSetting(){
  document.getElementById("modalAssetDepSetting").style.display = "none";
  document.getElementById("modalAssetDepSetting").setAttribute("aria-hidden", "true");
}

async function simpanModalAssetDepSetting(){
  const btn = document.getElementById("btnSaveAssetDep");
  const statusEl = document.getElementById("statusAssetDepSetting");
  const thr = Number(document.getElementById("admAssetThreshold").value);
  const yr = Number(document.getElementById("admDepYears").value);
  if(!Number.isFinite(thr) || thr < 0){
    statusEl.innerHTML = '<span class="err-msg">Batas nominal Asset harus >= 0.</span>';
    return;
  }
  if(!Number.isFinite(yr) || yr <= 0 || yr > 100){
    statusEl.innerHTML = '<span class="err-msg">Umur depresiasi (tahun) harus antara 1 sampai 100.</span>';
    return;
  }
  btn.disabled = true;
  statusEl.innerHTML = '<span class="muted">Menyimpan pengaturan global &amp; memperbarui ringkasan...</span>';
  try{
    const res = await fetchWithAdminAuth("/api/settings/asset-depreciation", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ asset_threshold: thr, depreciation_years: yr })
    });
    adminSettings.asset_threshold = res.asset_threshold;
    adminSettings.depreciation_years = res.depreciation_years;
    const latestSubs = await fetchWithAdminAuth("/api/submissions");
    if(Array.isArray(latestSubs)) submissions = latestSubs;
    await refreshAllAdminViews();
    if(currentShowSubmissionId){
      const curSub = submissions.find(x => x.id === currentShowSubmissionId);
      if(curSub) bukaShowData(curSub);
    }
    tutupModalAssetDepSetting();
    showAdminToast(`Ketentuan Asset (>= Rp ${fmtRp(res.asset_threshold)}) & Depresiasi (${res.depreciation_years} Thn) diperbarui!`, "success");
  }catch(err){
    statusEl.innerHTML = `<span class="err-msg">❌ ${escapeHtml(err.message)}</span>`;
  }finally{
    btn.disabled = false;
  }
}

window.bukaModalAssetDepSetting = bukaModalAssetDepSetting;
window.tutupModalAssetDepSetting = tutupModalAssetDepSetting;
window.simpanModalAssetDepSetting = simpanModalAssetDepSetting;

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
      const resp = await fetch("/api/backup-all", {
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
      showAdminToast(`Backup berhasil di-download (${res.backup.summary.submissions_count} kuesioner).`, "success");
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
      const resp = await fetch("/api/restore-all", {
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
      showAdminToast(`Restore berhasil: ${res.restored_submissions} pengisian kuesioner dipulihkan!`, "success");
      setTimeout(()=>location.reload(), 900);
    }catch(err){
      if(errEl) errEl.textContent = "❌ " + err.message;
    }finally{
      if(btnSubmit) btnSubmit.disabled = false;
    }
  }
}

window.bukaModalBackupRestore = bukaModalBackupRestore;
window.tutupModalBackupRestore = tutupModalBackupRestore;
window.switchBackupRestoreTab = switchBackupRestoreTab;
window.toggleBackupRestorePasswordVisibility = toggleBackupRestorePasswordVisibility;
window.handleRestoreFilePreview = handleRestoreFilePreview;
window.eksekusiBackupRestore = eksekusiBackupRestore;

// ---------- Update Nomor Sumber Realisasi (By ID Budget) ----------
let currentNoSumberTab = "manual";
let pendingNoSumberEdits = {};
let checkedNoSumberIds = new Set();
let pendingNoSumberImportState = null;

function getAllNoSumberCandidateRows(){
  const out = [];
  (submissions || []).forEach(sub => {
    (sub.items || []).forEach(it => {
      if(it.skipped || !Array.isArray(it.detail_items)) return;
      it.detail_items.forEach(di => {
        const bid = String(di && di.budget_id || "").trim();
        if(!bid || bid === "-") return;
        const mNum = getAdminMonthNumberStr(di.bulan);
        const qty = Number(di.qty) || 0;
        const harga = Number(di.harga) || 0;
        const total = computeAdminDetailLineTotal(di) * (di.bulan === "setiap_bulan" ? 12 : 1);
        out.push({
          budget_id: bid,
          submission_id: sub.id,
          departemen: sub.departemen || "-",
          proyek: sub.proyek || "-",
          akun: it.akun || "-",
          nama: di.nama || it.akun || "-",
          keterangan: di.keterangan || "",
          bulan: di.bulan || "jan",
          monthNum: mNum === "01–12" ? "01" : mNum,
          orig_no_sumber: String(di.no_sumber || "").trim(),
          total: total
        });
      });
    });
  });
  return out.sort((a, b) => a.budget_id.localeCompare(b.budget_id));
}

function getEffectiveNoSumberValue(row){
  if(Object.prototype.hasOwnProperty.call(pendingNoSumberEdits, row.budget_id)){
    return pendingNoSumberEdits[row.budget_id];
  }
  return row.orig_no_sumber;
}

function getDirtyNoSumberUpdates(){
  const allRows = getAllNoSumberCandidateRows();
  const updates = [];
  allRows.forEach(r => {
    if(Object.prototype.hasOwnProperty.call(pendingNoSumberEdits, r.budget_id)){
      const nextVal = String(pendingNoSumberEdits[r.budget_id] || "").trim();
      if(nextVal !== r.orig_no_sumber){
        updates.push({ budget_id: r.budget_id, no_sumber: nextVal });
      }
    }
  });
  return updates;
}

function populateNoSumberDeptSelect(){
  const sel = document.getElementById("selFilterNoSumberDept");
  if(!sel) return;
  const curVal = sel.value;
  const depts = Array.from(new Set((submissions || []).map(s => s.departemen).filter(Boolean))).sort();
  sel.innerHTML = '<option value="">Semua Dept</option>' +
    depts.map(d => `<option value="${escapeHtml(d)}">${escapeHtml(d)}</option>`).join("");
  const activeDeptFilter = (document.getElementById("fDept") || {}).value || "";
  if(curVal && depts.includes(curVal)) sel.value = curVal;
  else if(activeDeptFilter && depts.includes(activeDeptFilter)) sel.value = activeDeptFilter;
}

async function bukaModalUpdateNoSumber(){
  const modal = document.getElementById("modalUpdateNoSumber");
  if(!modal) return;
  pendingNoSumberEdits = {};
  checkedNoSumberIds = new Set();
  pendingNoSumberImportState = null;

  const fileEl = document.getElementById("inputNoSumberExcelFile");
  if(fileEl) fileEl.value = "";
  const pasteEl = document.getElementById("txtPasteNoSumber");
  if(pasteEl) pasteEl.value = "";
  const prevWrap = document.getElementById("noSumberImportPreviewWrap");
  if(prevWrap) prevWrap.hidden = true;
  const bulkEl = document.getElementById("inpBulkNoSumberVal");
  if(bulkEl) bulkEl.value = "";

  try{
    const latestSubs = await fetchWithAdminAuth("/api/submissions");
    if(Array.isArray(latestSubs)) submissions = latestSubs;
  }catch(_e){}

  populateNoSumberDeptSelect();
  switchUpdateNoSumberTab("manual");
  renderNoSumberTable();
  loadNoSumberHistory();
  modal.style.display = "block";
  modal.setAttribute("aria-hidden", "false");
}

function tutupModalUpdateNoSumber(){
  const modal = document.getElementById("modalUpdateNoSumber");
  if(!modal) return;
  modal.style.display = "none";
  modal.setAttribute("aria-hidden", "true");
}

function switchUpdateNoSumberTab(tab){
  currentNoSumberTab = tab === "import" ? "import" : "manual";
  const btnManual = document.getElementById("tabBtnNoSumberManual");
  const btnImport = document.getElementById("tabBtnNoSumberImport");
  const panelManual = document.getElementById("panelNoSumberManual");
  const panelImport = document.getElementById("panelNoSumberImport");
  if(btnManual) btnManual.className = currentNoSumberTab === "manual" ? "btn btn-primary btn-sm" : "btn btn-outline btn-sm";
  if(btnImport) btnImport.className = currentNoSumberTab === "import" ? "btn btn-primary btn-sm" : "btn btn-outline btn-sm";
  if(panelManual) panelManual.style.display = currentNoSumberTab === "manual" ? "block" : "none";
  if(panelImport) panelImport.style.display = currentNoSumberTab === "import" ? "block" : "none";
}

function renderNoSumberKpi(allRows, filteredRows){
  const el = document.getElementById("noSumberKpiStrip");
  if(!el) return;
  const filledCount = allRows.filter(r => r.orig_no_sumber !== "").length;
  const emptyCount = allRows.length - filledCount;
  const dirtyCount = getDirtyNoSumberUpdates().length;
  el.innerHTML = `
    <div class="box"><div class="v">${allRows.length}</div><div class="l">Total Item (ID Budget)</div></div>
    <div class="box"><div class="v" style="color:#059669;">${filledCount}</div><div class="l">Sudah Realisasi (Ada No. Sumber)</div></div>
    <div class="box"><div class="v" style="color:#d97706;">${emptyCount}</div><div class="l">Belum Ada No. Sumber</div></div>
    <div class="box"><div class="v" style="color:#1d4ed8;">${filteredRows.length}${dirtyCount > 0 ? ` (${dirtyCount} ubah)` : ""}</div><div class="l">Baris Tampil</div></div>
  `;
}

function getFilteredNoSumberRows(){
  const allRows = getAllNoSumberCandidateRows();
  const q = String((document.getElementById("inpSearchNoSumber") || {}).value || "").trim().toLowerCase();
  const st = String((document.getElementById("selFilterNoSumberStatus") || {}).value || "all");
  const dp = String((document.getElementById("selFilterNoSumberDept") || {}).value || "");
  const bln = String((document.getElementById("selFilterNoSumberBulan") || {}).value || "");
  const filtered = allRows.filter(r => {
    const eff = getEffectiveNoSumberValue(r);
    if(st === "empty" && eff !== "") return false;
    if(st === "filled" && eff === "") return false;
    if(dp && r.departemen !== dp) return false;
    if(bln && r.monthNum !== bln) return false;
    if(q){
      const hay = `${r.budget_id} ${r.orig_no_sumber} ${eff} ${r.departemen} ${r.proyek} ${r.akun} ${r.nama} ${r.keterangan} ${r.monthNum}`.toLowerCase();
      if(!hay.includes(q)) return false;
    }
    return true;
  });
  return { allRows, filtered };
}

function updateNoSumberDirtyIndicator(){
  const dirty = getDirtyNoSumberUpdates();
  const statusEl = document.getElementById("noSumberDirtyStatus");
  const btn = document.getElementById("btnSimpanNoSumberManual");
  if(statusEl){
    statusEl.innerHTML = dirty.length > 0
      ? `<span style="color:#0f766e;">✅ <b>${dirty.length}</b> baris Nomor Sumber siap disimpan (${checkedNoSumberIds.size} tercentang).</span>`
      : `Belum ada perubahan Nomor Sumber${checkedNoSumberIds.size > 0 ? ` (${checkedNoSumberIds.size} baris tercentang)` : ""}.`;
  }
  if(btn) btn.disabled = dirty.length === 0;
}

function renderNoSumberTable(){
  const tb = document.getElementById("tbodyUpdateNoSumber");
  if(!tb) return;
  const { allRows, filtered } = getFilteredNoSumberRows();
  renderNoSumberKpi(allRows, filtered);

  if(filtered.length === 0){
    tb.innerHTML = '<tr><td colspan="8" class="muted" style="text-align:center; padding:22px;">Tidak ada item budget yang cocok dengan filter ini.</td></tr>';
    const chkAll = document.getElementById("chkAllNoSumberRows");
    if(chkAll) chkAll.checked = false;
    updateNoSumberDirtyIndicator();
    return;
  }

  const maxShow = 250;
  const visible = filtered.slice(0, maxShow);
  tb.innerHTML = visible.map(r => {
    const curVal = getEffectiveNoSumberValue(r);
    const isDirty = curVal !== r.orig_no_sumber;
    const isChecked = checkedNoSumberIds.has(r.budget_id);
    return `
      <tr style="${isDirty ? "background:#ecfdf5;" : ""}">
        <td style="text-align:center;"><input type="checkbox" class="ns-row-chk" data-bid="${escapeHtml(r.budget_id)}" ${isChecked ? "checked" : ""}></td>
        <td><span class="budget-id-pill">${escapeHtml(r.budget_id)}</span></td>
        <td class="mon" style="text-align:center; font-weight:700;">${escapeHtml(r.monthNum)}</td>
        <td>
          <div style="font-weight:700; color:var(--primary-dark);">${escapeHtml(r.departemen)}</div>
          <div class="muted" style="font-size:.73rem;">${escapeHtml(r.proyek)}</div>
        </td>
        <td>
          <input type="text" class="ns-inline-input mon" data-bid="${escapeHtml(r.budget_id)}" value="${escapeHtml(curVal)}" placeholder="Cth: GMI-A23988" style="width:100%; padding:5px 8px; border:1px solid ${isDirty ? "#059669" : "#cbd5e1"}; border-radius:7px; font-size:.81rem; font-weight:700; background:${isDirty ? "#fff" : "#f8fafc"};">
        </td>
        <td style="font-weight:600;">${escapeHtml(r.akun)}</td>
        <td>
          <div style="font-weight:600;">${escapeHtml(r.nama)}</div>
          ${r.keterangan ? `<div class="muted" style="font-size:.73rem;">${escapeHtml(r.keterangan)}</div>` : ""}
        </td>
        <td class="mon" style="text-align:right; font-weight:700;">Rp ${fmtRp(r.total)}</td>
      </tr>
    `;
  }).join("") + (filtered.length > maxShow ? `<tr><td colspan="8" class="muted" style="text-align:center; padding:8px;">Menampilkan ${maxShow} dari ${filtered.length} baris. Gunakan Cari Cepat / Filter untuk menyaring lebih spesifik.</td></tr>` : "");

  tb.querySelectorAll(".ns-row-chk").forEach(chk => {
    chk.addEventListener("change", () => {
      const bid = chk.dataset.bid;
      if(chk.checked) checkedNoSumberIds.add(bid);
      else checkedNoSumberIds.delete(bid);
      updateNoSumberDirtyIndicator();
    });
  });

  tb.querySelectorAll(".ns-inline-input").forEach(inp => {
    inp.addEventListener("input", () => {
      const bid = inp.dataset.bid;
      onNoSumberInlineEdit(bid, inp.value, inp.closest("tr"), inp);
    });
  });

  const chkAll = document.getElementById("chkAllNoSumberRows");
  if(chkAll){
    chkAll.checked = visible.length > 0 && visible.every(r => checkedNoSumberIds.has(r.budget_id));
  }
  updateNoSumberDirtyIndicator();
}

function onNoSumberInlineEdit(budgetId, rawVal, trEl, inpEl){
  const nextVal = String(rawVal || "").trim();
  const origRow = getAllNoSumberCandidateRows().find(r => r.budget_id === budgetId);
  if(origRow && nextVal === origRow.orig_no_sumber){
    delete pendingNoSumberEdits[budgetId];
  } else {
    pendingNoSumberEdits[budgetId] = nextVal;
  }
  const isDirty = origRow ? nextVal !== origRow.orig_no_sumber : true;
  if(trEl) trEl.style.background = isDirty ? "#ecfdf5" : "";
  if(inpEl){
    inpEl.style.borderColor = isDirty ? "#059669" : "#cbd5e1";
    inpEl.style.background = isDirty ? "#fff" : "#f8fafc";
  }
  updateNoSumberDirtyIndicator();
}

function toggleAllNoSumberRows(checked){
  const { filtered } = getFilteredNoSumberRows();
  const visible = filtered.slice(0, 250);
  visible.forEach(r => {
    if(checked) checkedNoSumberIds.add(r.budget_id);
    else checkedNoSumberIds.delete(r.budget_id);
  });
  renderNoSumberTable();
}

function applyBulkNoSumberToChecked(){
  const val = String((document.getElementById("inpBulkNoSumberVal") || {}).value || "").trim();
  if(checkedNoSumberIds.size === 0){
    showAdminToast("Centang minimal 1 baris ID Budget terlebih dahulu.", "warn");
    return;
  }
  checkedNoSumberIds.forEach(bid => {
    pendingNoSumberEdits[bid] = val;
  });
  renderNoSumberTable();
  showAdminToast(`Nomor Sumber diterapkan ke ${checkedNoSumberIds.size} baris terpilih. Klik Simpan untuk menyimpan.`, "success");
}

async function applyAfterNoSumberMutation(){
  pendingNoSumberEdits = {};
  checkedNoSumberIds = new Set();
  const latestSubs = await fetchWithAdminAuth("/api/submissions");
  if(Array.isArray(latestSubs)) submissions = latestSubs;
  await refreshAllAdminViews();
  if(currentShowSubmissionId){
    const curSub = submissions.find(x => x.id === currentShowSubmissionId);
    if(curSub) bukaShowData(curSub);
  }
  renderNoSumberTable();
  loadNoSumberHistory();
}

async function simpanUpdateNoSumberManual(){
  const updates = getDirtyNoSumberUpdates();
  if(updates.length === 0){
    showAdminToast("Tidak ada perubahan Nomor Sumber untuk disimpan.", "warn");
    return;
  }
  const btn = document.getElementById("btnSimpanNoSumberManual");
  if(btn) btn.disabled = true;
  try{
    const res = await fetchWithAdminAuth("/api/submissions/no-sumber-update", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ mode: "apply", updates, source: "Input Langsung / Massal Admin" })
    });
    if(!res || !res.ok) throw new Error((res && res.error) || "Gagal menyimpan Nomor Sumber.");
    await applyAfterNoSumberMutation();
    showAdminToast(`Nomor Sumber berhasil disimpan (${res.changed_count || updates.length} baris diupdate)!`, "success");
  }catch(err){
    alert("Gagal menyimpan Nomor Sumber: " + err.message);
  }finally{
    updateNoSumberDirtyIndicator();
  }
}

function renderNoSumberImportPreviewResult(res, importMeta){
  pendingNoSumberImportState = Object.assign({ preview: res }, importMeta);
  const wrap = document.getElementById("noSumberImportPreviewWrap");
  const sumEl = document.getElementById("noSumberImportSummary");
  const tb = document.getElementById("tbodyNoSumberImportPreview");
  const btnApply = document.getElementById("btnApplyNoSumberImport");
  if(!wrap || !tb) return;

  wrap.hidden = false;
  const rows = Array.isArray(res.preview_rows) ? res.preview_rows : [];
  const notFound = Array.isArray(res.not_found_ids) ? res.not_found_ids : [];
  if(sumEl){
    sumEl.innerHTML = `
      <strong>Sumber:</strong> ${escapeHtml(res.source || "-")} &bull;
      <strong>Cocok:</strong> ${res.matched_count || 0} baris &bull;
      <strong style="color:#059669;">Akan Berubah:</strong> ${res.changed_count || 0} baris &bull;
      <strong>Sama/Tetap:</strong> ${res.unchanged_count || 0} baris
      ${notFound.length > 0 ? `<br><span style="color:#dc2626;">⚠ ${notFound.length} ID Budget tidak ditemukan di database: ${escapeHtml(notFound.slice(0, 8).join(", "))}${notFound.length > 8 ? "..." : ""}</span>` : ""}
    `;
  }
  if(rows.length === 0){
    tb.innerHTML = '<tr><td colspan="7" class="muted" style="text-align:center; padding:16px;">Tidak ada ID Budget yang cocok di database.</td></tr>';
  } else {
    tb.innerHTML = rows.slice(0, 200).map(r => `
      <tr style="${r.changed ? "background:#ecfdf5;" : ""}">
        <td><span class="budget-id-pill">${escapeHtml(r.budget_id)}</span></td>
        <td class="mon" style="text-align:center; font-weight:700;">${escapeHtml(r.bulan_angka || "01")}</td>
        <td><b>${escapeHtml(r.departemen)}</b> <span class="muted">${escapeHtml(r.proyek)}</span></td>
        <td><b>${escapeHtml(r.akun)}</b><br><span class="muted">${escapeHtml(r.nama)}</span></td>
        <td class="mon">${escapeHtml(r.no_sumber_lama || "-")}</td>
        <td class="mon" style="font-weight:700; color:#065f46;">${escapeHtml(r.no_sumber_baru || "-")}</td>
        <td>${r.changed ? '<span class="badge badge-akun">✓ Update</span>' : '<span class="muted">Sama</span>'}</td>
      </tr>
    `).join("");
  }
  if(btnApply) btnApply.disabled = !(Number(res.changed_count) > 0);
}

async function previewNoSumberExcelFile(inputEl){
  const file = inputEl && inputEl.files && inputEl.files[0];
  if(!file) return;
  try{
    const base64 = await new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => {
        const str = String(reader.result || "");
        const comma = str.indexOf(",");
        resolve(comma >= 0 ? str.slice(comma + 1) : str);
      };
      reader.onerror = () => reject(new Error("Gagal membaca file Excel."));
      reader.readAsDataURL(file);
    });
    const res = await fetchWithAdminAuth("/api/submissions/no-sumber-import-excel", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ mode: "preview", file_base64: base64 })
    });
    if(!res || !res.ok) throw new Error((res && res.error) || "Gagal membaca file Excel.");
    renderNoSumberImportPreviewResult(res, { kind: "excel", file_base64: base64 });
  }catch(err){
    alert("Gagal mempreview file Excel: " + err.message);
  }
}

async function previewNoSumberPasteText(){
  const raw = String((document.getElementById("txtPasteNoSumber") || {}).value || "").trim();
  if(!raw){
    showAdminToast("Paste daftar ID Budget & Nomor Sumber terlebih dahulu.", "warn");
    return;
  }
  const updates = [];
  raw.split(/\r?\n/).forEach(line => {
    const trimmed = line.trim();
    if(!trimmed) return;
    let parts = trimmed.split(/\t/);
    if(parts.length < 2) parts = trimmed.split(/[;,]/);
    if(parts.length < 2) parts = trimmed.split(/\s{2,}/);
    if(parts.length >= 2){
      const bid = String(parts[0] || "").trim();
      const src = String(parts.slice(1).join(" ") || "").trim();
      if(bid && !/^id[\s_]?budget$/i.test(bid)){
        updates.push({ budget_id: bid, no_sumber: src });
      }
    }
  });
  if(updates.length === 0){
    alert("Format paste tidak dikenali. Gunakan 2 kolom dari Excel: ID Budget [Tab/Koma] Nomor Sumber.");
    return;
  }
  try{
    const res = await fetchWithAdminAuth("/api/submissions/no-sumber-update", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ mode: "preview", updates, source: "Paste 2-Kolom Excel" })
    });
    if(!res || !res.ok) throw new Error((res && res.error) || "Gagal mempreview data paste.");
    renderNoSumberImportPreviewResult(res, { kind: "paste", updates });
  }catch(err){
    alert("Gagal mempreview data paste: " + err.message);
  }
}

async function applyNoSumberImport(){
  if(!pendingNoSumberImportState) return;
  const btn = document.getElementById("btnApplyNoSumberImport");
  if(btn) btn.disabled = true;
  try{
    let res;
    if(pendingNoSumberImportState.kind === "excel"){
      res = await fetchWithAdminAuth("/api/submissions/no-sumber-import-excel", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ mode: "apply", file_base64: pendingNoSumberImportState.file_base64 })
      });
    } else {
      res = await fetchWithAdminAuth("/api/submissions/no-sumber-update", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ mode: "apply", updates: pendingNoSumberImportState.updates, source: "Paste 2-Kolom Excel" })
      });
    }
    if(!res || !res.ok) throw new Error((res && res.error) || "Gagal menerapkan update Nomor Sumber.");
    const prevWrap = document.getElementById("noSumberImportPreviewWrap");
    if(prevWrap) prevWrap.hidden = true;
    const pasteEl = document.getElementById("txtPasteNoSumber");
    if(pasteEl) pasteEl.value = "";
    const fileEl = document.getElementById("inputNoSumberExcelFile");
    if(fileEl) fileEl.value = "";
    pendingNoSumberImportState = null;

    await applyAfterNoSumberMutation();
    showAdminToast(`Berhasil memperbarui ${res.changed_count || 0} Nomor Sumber!`, "success");
  }catch(err){
    alert("Gagal menerapkan update Nomor Sumber: " + err.message);
  }finally{
    if(btn) btn.disabled = false;
  }
}

async function loadNoSumberHistory(){
  const listEl = document.getElementById("noSumberHistoryList");
  if(!listEl) return;
  try{
    const res = await fetchWithAdminAuth("/api/submissions/no-sumber-history");
    const list = (res && res.history) || [];
    if(list.length === 0){
      listEl.innerHTML = '<div class="muted" style="font-size:.8rem;">Belum ada riwayat update Nomor Sumber.</div>';
      return;
    }
    listEl.innerHTML = list.slice(0, 8).map(h => {
      const s = h.summary || {};
      const isUndone = !!h.undone_at;
      return `
        <div style="display:flex; flex-wrap:wrap; justify-content:space-between; align-items:center; gap:8px; background:${isUndone ? '#f8fafc' : '#fff'}; border:1px solid var(--border); border-radius:8px; padding:7px 10px; font-size:.8rem; opacity:${isUndone ? '0.65' : '1'};">
          <div>
            <b>${fmtTanggal(h.created_at)}</b> &bull; ${escapeHtml(s.source || "Update No. Sumber")} &bull;
            ${Number(s.changed_count || 0)} baris diubah
            ${isUndone ? ` &bull; <span class="badge badge-skip">Sudah di-Undo (${fmtTanggal(h.undone_at)})</span>` : ""}
          </div>
          ${!isUndone ? `<button class="btn btn-outline btn-xs" type="button" onclick="undoNoSumberAuditById('${escapeHtml(h.id)}')">↩️ Undo</button>` : ""}
        </div>
      `;
    }).join("");
  }catch(_e){
    listEl.innerHTML = '<div class="muted" style="font-size:.8rem;">Riwayat update tidak tersedia.</div>';
  }
}

async function undoNoSumberAuditById(auditId){
  if(!auditId) return;
  if(!window.confirm("Batalkan (Undo) perubahan Nomor Sumber pada batch ini?")) return;
  try{
    const res = await fetchWithAdminAuth("/api/submissions/no-sumber-undo", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ audit_id: auditId })
    });
    if(!res || !res.ok) throw new Error((res && res.error) || "Gagal melakukan Undo.");
    await applyAfterNoSumberMutation();
    showAdminToast("Perubahan Nomor Sumber berhasil dibatalkan (Undo).", "success");
  }catch(err){
    alert("Gagal Undo Nomor Sumber: " + err.message);
  }
}

function buildSubmissionExportRows(list, opts){
  const mergeSameDept = !opts || opts.mergeSameDept !== false;
  const sorted = (Array.isArray(list) ? list.slice() : []).sort((a, b) => new Date(b.timestamp) - new Date(a.timestamp));
  const rawRows = sorted.map((s, idx) => {
    const items = Array.isArray(s.items) ? s.items : [];
    const skippedCount = items.filter(it => it.skipped).length;
    const filledCount = items.filter(it => !it.skipped).length;
    const activeTotal = items.reduce((sum, it) => sum + (it.skipped ? 0 : (Number(it.total) || 0)), 0);
    const skippedTotal = items.reduce((sum, it) => sum + (it.skipped ? (Number(it.total) || 0) : 0), 0);
    const rawDeptName = String(s.departemen || "-").replace(/\s+/g, " ").trim() || "-";
    const effDeptName = mergeSameDept ? (getEffectiveAdminDept(rawDeptName) || rawDeptName) : rawDeptName;
    return {
      no: idx + 1,
      ts: new Date(s.timestamp || 0).getTime() || 0,
      tanggal: fmtTanggal(s.timestamp),
      departemen: effDeptName,
      proyek: String(s.proyek || "-").replace(/\s+/g, " ").trim() || "-",
      pengisi: String(s.nama_pengisi || "-").replace(/\s+/g, " ").trim() || "-",
      activeTotal,
      skippedTotal,
      filledCount,
      skippedCount,
      formCount: 1,
      statusText: `${filledCount} diisi, ${skippedCount} skip`
    };
  });

  if(!mergeSameDept) return rawRows;

  const groupedMap = new Map();
  rawRows.forEach(r => {
    const key = r.departemen.toLowerCase();
    if(!groupedMap.has(key)){
      groupedMap.set(key, {
        label: r.departemen,
        maxTs: r.ts,
        latestTanggal: r.tanggal,
        proyeks: [],
        pengisis: [],
        activeTotal: 0,
        skippedTotal: 0,
        filledCount: 0,
        skippedCount: 0,
        formCount: 0
      });
    }
    const g = groupedMap.get(key);
    if(r.ts > g.maxTs){
      g.maxTs = r.ts;
      g.latestTanggal = r.tanggal;
    }
    if(r.proyek && r.proyek !== "-" && !g.proyeks.some(p => p.toLowerCase() === r.proyek.toLowerCase())){
      g.proyeks.push(r.proyek);
    }
    if(r.pengisi && r.pengisi !== "-" && !g.pengisis.some(u => u.toLowerCase() === r.pengisi.toLowerCase())){
      g.pengisis.push(r.pengisi);
    }
    g.activeTotal += r.activeTotal;
    g.skippedTotal += r.skippedTotal;
    g.filledCount += r.filledCount;
    g.skippedCount += r.skippedCount;
    g.formCount += 1;
  });

  return Array.from(groupedMap.values())
    .sort((a, b) => b.maxTs - a.maxTs)
    .map((g, idx) => {
      const proyekText = g.proyeks.length > 1
        ? `${g.proyeks.length} Proyek: ${g.proyeks.join(", ")}`
        : (g.proyeks[0] || "-");
      const pengisiText = g.pengisis.length > 0 ? g.pengisis.join(", ") : "-";
      const statusText = g.formCount > 1
        ? `${g.formCount} form • ${g.filledCount} diisi`
        : `${g.filledCount} diisi, ${g.skippedCount} skip`;
      return {
        no: idx + 1,
        ts: g.maxTs,
        tanggal: g.latestTanggal,
        departemen: g.label,
        proyek: proyekText,
        pengisi: pengisiText,
        activeTotal: g.activeTotal,
        skippedTotal: g.skippedTotal,
        filledCount: g.filledCount,
        skippedCount: g.skippedCount,
        formCount: g.formCount,
        statusText
      };
    });
}

function getDashboardChartCardsMeta(){
  const distModeEl = document.getElementById("chartDistMode");
  const distMode = distModeEl ? distModeEl.value : "dept";
  const distTitle = distMode === "tipe_akun"
    ? "🍩 Komposisi Distribusi Budget (Per Tipe Akun GL)"
    : (distMode === "kategori"
      ? "🍩 Komposisi Distribusi Budget (Per Kategori Kuesioner)"
      : "🍩 Komposisi Distribusi Budget (Per Departemen)");
  const proyekModeEl = document.getElementById("chartProyekMode");
  const proyekMode = proyekModeEl ? proyekModeEl.value : "proyek";
  const proyekTitle = proyekMode === "quarter"
    ? "📊 Tren Kebutuhan Budget per Kuartal (Q1–Q4)"
    : "📊 Perbandingan Budget per Proyek (Top 10)";
  return [
    { id: "chartBulan", title: "📅 Belanja Operasional vs Depresiasi per Bulan (2027)" },
    { id: "chartAkun", title: "🏆 Top 10 Akun Berbobot Tertinggi (Rp)" },
    { id: "chartDept", title: distTitle },
    { id: "chartProyek", title: proyekTitle }
  ];
}

function getMissingDeptProyekCombos(filterDept, filterProyek, searchQuery){
  const map = adminSettings && adminSettings.dept_proyek_map;
  if(!map || typeof map !== "object") return [];
  const submittedSet = new Set(
    (submissions || []).map(s => `${String(s.departemen || "").trim().toLowerCase()}||${String(s.proyek || "").trim().toLowerCase()}`)
  );
  const q = String(searchQuery || "").trim().toLowerCase();
  const missing = [];
  Object.keys(map).sort().forEach(dept => {
    if(filterDept && dept !== filterDept) return;
    const proyeks = Array.isArray(map[dept]) ? map[dept] : [];
    proyeks.forEach(proyek => {
      if(filterProyek && proyek !== filterProyek) return;
      const key = `${dept.trim().toLowerCase()}||${String(proyek || "").trim().toLowerCase()}`;
      if(submittedSet.has(key)) return;
      if(q && !`${dept} ${proyek}`.toLowerCase().includes(q)) return;
      missing.push({ departemen: dept, proyek: String(proyek || "-") });
    });
  });
  return missing;
}

function canvasRoundRect(ctx, x, y, w, h, r){
  const rad = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + rad, y);
  ctx.lineTo(x + w - rad, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + rad);
  ctx.lineTo(x + w, y + h - rad);
  ctx.quadraticCurveTo(x + w, y + h, x + w - rad, y + h);
  ctx.lineTo(x + rad, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - rad);
  ctx.lineTo(x, y + rad);
  ctx.quadraticCurveTo(x, y, x + rad, y);
  ctx.closePath();
}

function wrapCanvasLines(ctx, text, maxW, maxLines){
  const raw = String(text || "-").replace(/\s+/g, " ").trim() || "-";
  if(!ctx || typeof ctx.measureText !== "function") return [raw];
  const words = raw.split(" ");
  const lines = [];
  let cur = "";
  const fitEllipsis = str => {
    let s = str;
    while(s.length > 1 && ctx.measureText(s + "...").width > maxW) s = s.slice(0, -1);
    return s + "...";
  };
  for(let i = 0; i < words.length; i++){
    const word = words[i];
    const test = cur ? `${cur} ${word}` : word;
    if(ctx.measureText(test).width <= maxW){
      cur = test;
    } else if(!cur){
      lines.push(fitEllipsis(word));
      cur = "";
      if(lines.length >= maxLines) break;
    } else {
      lines.push(cur);
      if(lines.length >= maxLines){
        lines[lines.length - 1] = fitEllipsis(lines[lines.length - 1]);
        cur = "";
        break;
      }
      cur = ctx.measureText(word).width <= maxW ? word : fitEllipsis(word);
    }
  }
  if(cur && lines.length < maxLines) lines.push(cur);
  else if(cur && lines.length >= maxLines){
    lines[lines.length - 1] = fitEllipsis(lines[lines.length - 1]);
  }
  return lines.length ? lines : ["-"];
}

function exportDaftarPengisianJpg(){
  const dept = (document.getElementById("fDept") && document.getElementById("fDept").value) || "";
  const proyek = (document.getElementById("fProyek") && document.getElementById("fProyek").value) || "";
  const searchEl = document.getElementById("fSearchSubmission");
  const searchQ = searchEl ? String(searchEl.value || "").trim() : "";
  const chkMerge = document.getElementById("chkExportSubMergeDept");
  const mergeSameDept = chkMerge ? !!chkMerge.checked : true;
  const chkMissing = document.getElementById("chkExportSubIncludeMissing");
  const includeMissing = !!(chkMissing && chkMissing.checked);

  const filteredList = getFiltered();
  const rows = buildSubmissionExportRows(filteredList, { mergeSameDept });
  const missingList = includeMissing ? getMissingDeptProyekCombos(dept, proyek, searchQ) : [];
  if(rows.length === 0 && missingList.length === 0){
    showAdminToast("Tidak ada data pada Daftar Pengisian Kuesioner untuk diekspor.", "error");
    return;
  }

  const canvas = document.createElement("canvas");
  const ctx = canvas && typeof canvas.getContext === "function" ? canvas.getContext("2d") : null;
  if(!ctx || typeof ctx.fillRect !== "function"){
    showAdminToast("Browser tidak mendukung render gambar JPG.", "error");
    return;
  }

  const assetDep = computeAdminAssetDepreciation(filteredList);
  const totalAssetVal = Number(assetDep && assetDep.total_asset) || 0;
  const totalAssetItems = ((assetDep && assetDep.peralatan_kerja && assetDep.peralatan_kerja.asset_count) || 0) +
    ((assetDep && assetDep.perlengkapan_kantor && assetDep.perlengkapan_kantor.asset_count) || 0);
  const purchaseGrandTotal = rows.reduce((s, r) => s + r.activeTotal, 0);
  const depAnnualTotal = Number(assetDep && assetDep.total_dep_annual) || 0;
  const summaryTotalWithDep = purchaseGrandTotal + depAnnualTotal;

  const W = 1440;
  const padX = 32;
  const tableW = W - padX * 2;
  const fontFamily = '"Plus Jakarta Sans", "Segoe UI", Arial, sans-serif';
  const cols = [
    { key: "no", label: "No", w: 54, align: "center" },
    { key: "tanggal", label: mergeSameDept ? "Update Terakhir" : "Tanggal", w: 170, align: "left" },
    { key: "departemen", label: "Departemen", w: 165, align: "left" },
    { key: "proyek", label: mergeSameDept ? "Proyek (Gabungan Dept)" : "Proyek", w: 280, align: "left" },
    { key: "pengisi", label: "Pengisi", w: 235, align: "left" },
    { key: "total", label: "Total / Tahun (Rp)", w: 232, align: "right" },
    { key: "status", label: "Status", w: 240, align: "center" }
  ];

  // Pre-measure wrapped lines for exact dynamic row heights
  ctx.font = `600 13px ${fontFamily}`;
  const measuredRows = rows.map(r => {
    const deptLines = wrapCanvasLines(ctx, r.departemen, cols[2].w - 20, 2);
    const proyekLines = wrapCanvasLines(ctx, r.proyek, cols[3].w - 20, mergeSameDept ? 3 : 2);
    const pengisiLines = wrapCanvasLines(ctx, r.pengisi, cols[4].w - 20, 3);
    const maxLineCount = Math.max(deptLines.length, proyekLines.length, pengisiLines.length, r.skippedTotal > 0 ? 2 : 1);
    const rowH = Math.max(42, 18 + maxLineCount * 18);
    return Object.assign({}, r, { deptLines, proyekLines, pengisiLines, rowH });
  });

  // Dashboard 2x2 Charts Grid Dimensions
  const chartMeta = getDashboardChartCardsMeta();
  const chartSectionTitleH = 34;
  const chartGap = 16;
  const chartCardW = (tableW - chartGap) / 2;
  const chartCardH = 290;
  const chartGridH = chartSectionTitleH + chartCardH * 2 + chartGap;

  const bannerH = 92;
  const kpiH = 74;
  const tableSectionTitleH = 32;
  const tblHeaderH = 42;
  const rowsTotalH = measuredRows.length > 0 ? measuredRows.reduce((s, r) => s + r.rowH, 0) : 52;
  const tblFooterH = 44;
  const missingColsCount = 3;
  const missingRowRows = missingList.length > 0 ? Math.ceil(missingList.length / missingColsCount) : 0;
  const missingSectionH = includeMissing
    ? (missingList.length > 0 ? 58 + missingRowRows * 34 + 16 : 64)
    : 0;
  const footerNoteH = 38;
  const H = 24 + bannerH + 14 + kpiH + 18 + chartGridH + 22 + tableSectionTitleH + tblHeaderH + rowsTotalH + tblFooterH + (missingSectionH ? 18 + missingSectionH : 0) + footerNoteH + 20;

  const scale = H > 5500 ? 1 : 2;
  canvas.width = W * scale;
  canvas.height = H * scale;
  ctx.scale(scale, scale);

  // Solid white canvas backdrop (mandatory for JPEG)
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, W, H);

  let curY = 24;

  // Header Banner
  const grad = ctx.createLinearGradient(padX, curY, W - padX, curY + bannerH);
  grad.addColorStop(0, "#1e3a8a");
  grad.addColorStop(1, "#1d4ed8");
  ctx.fillStyle = grad;
  canvasRoundRect(ctx, padX, curY, tableW, bannerH, 12);
  ctx.fill();

  ctx.fillStyle = "#ffffff";
  ctx.font = `800 22px ${fontFamily}`;
  ctx.textBaseline = "middle";
  ctx.textAlign = "left";
  ctx.fillText("📊 Ringkasan Dashboard & Daftar Pengisian Budget 2027", padX + 24, curY + 34);

  const nowStr = new Date().toLocaleDateString("id-ID", { day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });
  const mergeTag = mergeSameDept ? "Mode: Gabung per Departemen" : "Mode: Per Proyek";
  const filterDesc = `Departemen: ${dept || "Semua"}   |   Proyek: ${proyek || "Semua"}${searchQ ? `   |   Cari: "${searchQ}"` : ""}   |   ${mergeTag}   |   Dicetak: ${nowStr}`;
  ctx.fillStyle = "rgba(255,255,255,0.9)";
  ctx.font = `500 12.5px ${fontFamily}`;
  ctx.fillText(filterDesc, padX + 24, curY + 66);

  ctx.fillStyle = "rgba(255,255,255,0.18)";
  canvasRoundRect(ctx, W - padX - 245, curY + 24, 222, 40, 20);
  ctx.fill();
  ctx.fillStyle = "#ffffff";
  ctx.font = `700 12px ${fontFamily}`;
  ctx.textAlign = "center";
  ctx.fillText("PT. GARUDA MART INDONESIA", W - padX - 134, curY + 44);

  curY += bannerH + 14;

  // Summary Strip (4 boxes including Total Asset yang Dibeli)
  const totalMissingCount = getMissingDeptProyekCombos(dept, proyek, searchQ).length;
  const kpiBoxes = [
    {
      label: mergeSameDept ? "Departemen & Total Pengisian" : "Total Pengisian Masuk",
      val: mergeSameDept ? `${measuredRows.length} Dept (${filteredList.length} Form)` : `${filteredList.length} Pengisian`,
      sub: `Rata-rata Rp ${fmtRp(filteredList.length ? Math.round(purchaseGrandTotal / filteredList.length) : 0)} / form`,
      accent: "#1d4ed8", bg: "#eff6ff", border: "#bfdbfe"
    },
    {
      label: "Total Asset yang Dibeli",
      val: `Rp ${fmtRp(totalAssetVal)}`,
      sub: `${totalAssetItems} item Asset • Dep: Rp ${fmtRp(depAnnualTotal)}/thn`,
      accent: "#0369a1", bg: "#f0f9ff", border: "#bae6fd"
    },
    {
      label: "Total Ringkasan Budget (+ Depresiasi)",
      val: `Rp ${fmtRp(summaryTotalWithDep)}`,
      sub: `Belanja: Rp ${fmtRp(purchaseGrandTotal)} • Depresiasi: Rp ${fmtRp(depAnnualTotal)}`,
      accent: "#047857", bg: "#ecfdf5", border: "#a7f3d0"
    },
    {
      label: "Dept x Proyek Belum Mengisi",
      val: `${totalMissingCount} Belum Mengisi`,
      sub: totalMissingCount > 0 ? "Centang 'Sertakan yg Belum Mengisi' untuk rincian" : "Semua kombinasi Dept x Proyek masuk",
      accent: totalMissingCount > 0 ? "#b45309" : "#047857",
      bg: totalMissingCount > 0 ? "#fffbeb" : "#f0fdf4",
      border: totalMissingCount > 0 ? "#fde68a" : "#bbf7d0"
    }
  ];
  const boxGap = 12;
  const boxW = (tableW - boxGap * 3) / 4;
  kpiBoxes.forEach((b, i) => {
    const bx = padX + i * (boxW + boxGap);
    ctx.fillStyle = b.bg;
    canvasRoundRect(ctx, bx, curY, boxW, kpiH, 10);
    ctx.fill();
    ctx.strokeStyle = b.border;
    ctx.lineWidth = 1.5;
    ctx.stroke();

    ctx.textAlign = "left";
    ctx.fillStyle = "#475569";
    ctx.font = `600 11px ${fontFamily}`;
    ctx.fillText(b.label, bx + 14, curY + 19);
    ctx.fillStyle = b.accent;
    ctx.font = `800 16.5px ${fontFamily}`;
    ctx.fillText(b.val, bx + 14, curY + 41);
    ctx.fillStyle = "#64748b";
    ctx.font = `500 10.5px ${fontFamily}`;
    let subTxt = String(b.sub || "");
    if(typeof ctx.measureText === "function"){
      while(ctx.measureText(subTxt).width > boxW - 24 && subTxt.length > 8){
        subTxt = subTxt.slice(0, -4) + "...";
      }
    }
    ctx.fillText(subTxt, bx + 14, curY + 60);
  });

  curY += kpiH + 18;

  // Section 1: Dashboard Charts Only (2x2 Grid)
  ctx.textAlign = "left";
  ctx.fillStyle = "#0f172a";
  ctx.font = `800 15.5px ${fontFamily}`;
  ctx.fillText("📈 Grafik Analitik Dashboard Budget 2027", padX, curY + 14);
  curY += chartSectionTitleH;

  chartMeta.forEach((cm, ci) => {
    const colI = ci % 2;
    const rowI = Math.floor(ci / 2);
    const cx = padX + colI * (chartCardW + chartGap);
    const cy = curY + rowI * (chartCardH + chartGap);

    ctx.fillStyle = "#ffffff";
    canvasRoundRect(ctx, cx, cy, chartCardW, chartCardH, 10);
    ctx.fill();
    ctx.strokeStyle = "#cbd5e1";
    ctx.lineWidth = 1.3;
    ctx.stroke();

    // Card title bar
    ctx.fillStyle = "#f8fafc";
    canvasRoundRect(ctx, cx + 1, cy + 1, chartCardW - 2, 36, 9);
    ctx.fill();
    ctx.strokeStyle = "#e2e8f0";
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(cx, cy + 37);
    ctx.lineTo(cx + chartCardW, cy + 37);
    ctx.stroke();

    ctx.textAlign = "left";
    ctx.fillStyle = "#1e3a8a";
    ctx.font = `700 13px ${fontFamily}`;
    ctx.fillText(cm.title, cx + 14, cy + 19);

    const srcCanvas = document.getElementById(cm.id);
    const innerPad = 14;
    const drawBoxX = cx + innerPad;
    const drawBoxY = cy + 44;
    const drawBoxW = chartCardW - innerPad * 2;
    const drawBoxH = chartCardH - 54;

    if(srcCanvas && Number(srcCanvas.width) > 0 && Number(srcCanvas.height) > 0 && typeof ctx.drawImage === "function"){
      const fitScale = Math.min(drawBoxW / srcCanvas.width, drawBoxH / srcCanvas.height);
      const dw = srcCanvas.width * fitScale;
      const dh = srcCanvas.height * fitScale;
      const dx = drawBoxX + (drawBoxW - dw) / 2;
      const dy = drawBoxY + (drawBoxH - dh) / 2;
      ctx.drawImage(srcCanvas, dx, dy, dw, dh);
    } else {
      ctx.fillStyle = "#94a3b8";
      ctx.font = `500 12px ${fontFamily}`;
      ctx.textAlign = "center";
      ctx.fillText("(Grafik belum tersedia)", cx + chartCardW / 2, drawBoxY + drawBoxH / 2);
    }
  });

  curY += chartCardH * 2 + chartGap + 22;

  // Section 2: Daftar Pengisian Kuesioner Table Header
  ctx.textAlign = "left";
  ctx.fillStyle = "#0f172a";
  ctx.font = `800 15.5px ${fontFamily}`;
  ctx.fillText(
    mergeSameDept
      ? "📋 Ringkasan Daftar Pengisian Kuesioner (Digabung per Departemen)"
      : "📋 Daftar Pengisian Kuesioner Budget 2027",
    padX,
    curY + 12
  );
  curY += tableSectionTitleH;

  // Table Outer Border & Header Row
  const tableStartY = curY;
  ctx.fillStyle = "#0f172a";
  canvasRoundRect(ctx, padX, curY, tableW, tblHeaderH, 0);
  ctx.fill();

  let colX = padX;
  cols.forEach(c => {
    ctx.fillStyle = "#ffffff";
    ctx.font = `700 13px ${fontFamily}`;
    ctx.textBaseline = "middle";
    if(c.align === "center"){
      ctx.textAlign = "center";
      ctx.fillText(c.label, colX + c.w / 2, curY + tblHeaderH / 2);
    } else if(c.align === "right"){
      ctx.textAlign = "right";
      ctx.fillText(c.label, colX + c.w - 12, curY + tblHeaderH / 2);
    } else {
      ctx.textAlign = "left";
      ctx.fillText(c.label, colX + 12, curY + tblHeaderH / 2);
    }
    colX += c.w;
  });
  curY += tblHeaderH;

  // Table Data Rows
  if(measuredRows.length === 0){
    ctx.fillStyle = "#f8fafc";
    ctx.fillRect(padX, curY, tableW, 52);
    ctx.fillStyle = "#64748b";
    ctx.font = `600 13px ${fontFamily}`;
    ctx.textAlign = "center";
    ctx.fillText("Belum ada pengisian kuesioner yang cocok dengan filter aktif.", W / 2, curY + 26);
    curY += 52;
  } else {
    measuredRows.forEach((r, idx) => {
      ctx.fillStyle = idx % 2 === 1 ? "#f8fafc" : "#ffffff";
      ctx.fillRect(padX, curY, tableW, r.rowH);
      ctx.strokeStyle = "#e2e8f0";
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(padX, curY + r.rowH);
      ctx.lineTo(W - padX, curY + r.rowH);
      ctx.stroke();

      let x = padX;
      const midY = curY + r.rowH / 2;

      // No
      ctx.fillStyle = "#64748b";
      ctx.font = `700 12.5px ${fontFamily}`;
      ctx.textAlign = "center";
      ctx.fillText(String(r.no), x + cols[0].w / 2, midY);
      x += cols[0].w;

      // Tanggal
      ctx.fillStyle = "#334155";
      ctx.font = `500 12.5px ${fontFamily}`;
      ctx.textAlign = "left";
      ctx.fillText(r.tanggal, x + 12, midY);
      x += cols[1].w;

      // Departemen
      ctx.fillStyle = "#0f172a";
      ctx.font = `700 13px ${fontFamily}`;
      const dTop = midY - ((r.deptLines.length - 1) * 9);
      r.deptLines.forEach((ln, li) => ctx.fillText(ln, x + 12, dTop + li * 18));
      x += cols[2].w;

      // Proyek
      ctx.fillStyle = "#1e293b";
      ctx.font = `600 12.5px ${fontFamily}`;
      const pTop = midY - ((r.proyekLines.length - 1) * 9);
      r.proyekLines.forEach((ln, li) => ctx.fillText(ln, x + 12, pTop + li * 18));
      x += cols[3].w;

      // Pengisi
      ctx.fillStyle = "#334155";
      ctx.font = `500 12.5px ${fontFamily}`;
      const uTop = midY - ((r.pengisiLines.length - 1) * 9);
      r.pengisiLines.forEach((ln, li) => ctx.fillText(ln, x + 12, uTop + li * 18));
      x += cols[4].w;

      // Total / Tahun
      ctx.textAlign = "right";
      if(r.skippedTotal > 0){
        ctx.fillStyle = "#0f172a";
        ctx.font = `700 13px ${fontFamily}`;
        ctx.fillText(`Rp ${fmtRp(r.activeTotal)}`, x + cols[5].w - 12, midY - 8);
        ctx.fillStyle = "#dc2626";
        ctx.font = `600 11px ${fontFamily}`;
        ctx.fillText(`(+Rp ${fmtRp(r.skippedTotal)} skip)`, x + cols[5].w - 12, midY + 10);
      } else {
        ctx.fillStyle = "#0f172a";
        ctx.font = `700 13px ${fontFamily}`;
        ctx.fillText(`Rp ${fmtRp(r.activeTotal)}`, x + cols[5].w - 12, midY);
      }
      x += cols[5].w;

      // Status pill
      const pillW = 180;
      const pillH = 24;
      const pillX = x + (cols[6].w - pillW) / 2;
      const pillY = midY - pillH / 2;
      ctx.fillStyle = r.filledCount > 0 ? "#dbeafe" : "#fee2e2";
      canvasRoundRect(ctx, pillX, pillY, pillW, pillH, 12);
      ctx.fill();
      ctx.fillStyle = r.filledCount > 0 ? "#1e40af" : "#991b1b";
      ctx.font = `700 11.5px ${fontFamily}`;
      ctx.textAlign = "center";
      ctx.fillText(r.statusText, x + cols[6].w / 2, midY + 0.5);

      curY += r.rowH;
    });
  }

  // Table Footer Row (Total)
  ctx.fillStyle = "#e2e8f0";
  ctx.fillRect(padX, curY, tableW, tblFooterH);
  ctx.fillStyle = "#1e3a8a";
  ctx.font = `800 13.5px ${fontFamily}`;
  ctx.textAlign = "right";
  const labelRightX = padX + cols[0].w + cols[1].w + cols[2].w + cols[3].w + cols[4].w - 12;
  const totalRightX = labelRightX + cols[5].w;
  const totalCountLbl = mergeSameDept
    ? `TOTAL (${measuredRows.length} Departemen • ${filteredList.length} Form):`
    : `TOTAL (${measuredRows.length} Pengisian):`;
  ctx.fillText(totalCountLbl, labelRightX, curY + tblFooterH / 2);
  ctx.fillText(`Rp ${fmtRp(purchaseGrandTotal)}`, totalRightX, curY + tblFooterH / 2);
  curY += tblFooterH;

  // Vertical column dividers & outer border
  ctx.strokeStyle = "#cbd5e1";
  ctx.lineWidth = 1.2;
  ctx.strokeRect(padX, tableStartY, tableW, curY - tableStartY);

  // Optional Section: Daftar Dept - Proyek yg Belum Mengisi (Follow-up)
  if(includeMissing){
    curY += 18;
    ctx.fillStyle = missingList.length > 0 ? "#fffbeb" : "#f0fdf4";
    canvasRoundRect(ctx, padX, curY, tableW, missingSectionH, 10);
    ctx.fill();
    ctx.strokeStyle = missingList.length > 0 ? "#f59e0b" : "#22c55e";
    ctx.lineWidth = 1.5;
    ctx.stroke();

    ctx.textAlign = "left";
    ctx.fillStyle = missingList.length > 0 ? "#92400e" : "#166534";
    ctx.font = `800 14px ${fontFamily}`;
    if(missingList.length === 0){
      ctx.fillText("✅ Seluruh kombinasi Departemen & Proyek pada filter ini sudah mengisi kuesioner!", padX + 18, curY + 32);
    } else {
      ctx.fillText(`⚠️ Daftar Departemen & Proyek yang Belum Mengisi (${missingList.length} kombinasi untuk Follow-up):`, padX + 18, curY + 26);
      const cellW = (tableW - 36 - 24) / missingColsCount;
      missingList.forEach((m, mi) => {
        const colI = mi % missingColsCount;
        const rowI = Math.floor(mi / missingColsCount);
        const mx = padX + 18 + colI * (cellW + 12);
        const my = curY + 48 + rowI * 34;
        ctx.fillStyle = "#ffffff";
        canvasRoundRect(ctx, mx, my, cellW, 26, 6);
        ctx.fill();
        ctx.strokeStyle = "#fcd34d";
        ctx.lineWidth = 1;
        ctx.stroke();

        ctx.fillStyle = "#78350f";
        ctx.font = `700 12px ${fontFamily}`;
        const label = wrapCanvasLines(ctx, `${mi + 1}. ${m.departemen} — ${m.proyek}`, cellW - 18, 1)[0];
        ctx.fillText(label, mx + 9, my + 13.5);
      });
    }
    curY += missingSectionH;
  }

  // Footer Caption
  ctx.textAlign = "left";
  ctx.fillStyle = "#64748b";
  ctx.font = `500 11.5px ${fontFamily}`;
  ctx.fillText("Dokumen ringkasan dashboard & daftar pengisian ini dibuat otomatis dari Dashboard Admin Budget 2027 (" + (window.BudgetCompanyName || "") + ").", padX, curY + 24);

  const datePart = new Date().toISOString().slice(0, 10);
  const suffixParts = [dept, proyek].filter(Boolean).map(s => s.replace(/[^a-zA-Z0-9_-]+/g, "_"));
  const fileName = `Ringkasan_Dashboard_Budget_2027${suffixParts.length ? "_" + suffixParts.join("_") : ""}_${datePart}.jpg`;
  const triggerDownload = href => {
    const a = document.createElement("a");
    a.href = href;
    a.download = fileName;
    document.body.appendChild(a);
    a.click();
    a.remove();
    showAdminToast(`✅ Gambar JPG Ringkasan + Grafik (${measuredRows.length} ${mergeSameDept ? "departemen" : "baris"}) berhasil diunduh.`, "success");
  };

  if(typeof canvas.toBlob === "function" && typeof URL !== "undefined" && typeof URL.createObjectURL === "function"){
    canvas.toBlob(blob => {
      if(!blob){
        triggerDownload(canvas.toDataURL("image/jpeg", 0.94));
        return;
      }
      const objUrl = URL.createObjectURL(blob);
      triggerDownload(objUrl);
      setTimeout(() => { try{ URL.revokeObjectURL(objUrl); }catch(_e){} }, 1500);
    }, "image/jpeg", 0.94);
  } else {
    triggerDownload(canvas.toDataURL("image/jpeg", 0.94));
  }
}

let pendingDeleteSub = null;

function bukaModalDeleteSubmission(sub){
  if(!sub) return;
  pendingDeleteSub = sub;
  const modal = document.getElementById("modalDeleteSubmission");
  const infoEl = document.getElementById("infoDeleteSubmission");
  const pwInput = document.getElementById("inputDeleteSubPassword");
  const errEl = document.getElementById("errDeleteSubmission");
  const btnConfirm = document.getElementById("btnConfirmDeleteSubmission");

  const activeTotal = (sub.items || []).reduce((sum, it) => sum + (it.skipped ? 0 : (Number(it.total) || 0)), 0);
  if(infoEl){
    infoEl.innerHTML =
      `<div><b>Departemen:</b> ${escapeHtml(sub.departemen || "-")}</div>` +
      `<div><b>Proyek:</b> ${escapeHtml(sub.proyek || "-")}</div>` +
      `<div><b>Pengisi:</b> ${escapeHtml(sub.nama_pengisi || "-")} (${escapeHtml(fmtTanggal(sub.timestamp))})</div>` +
      `<div><b>Total / Tahun:</b> Rp ${fmtRp(activeTotal)}</div>`;
  }
  if(pwInput){
    pwInput.type = "password";
    pwInput.value = "";
  }
  if(errEl) errEl.textContent = "";
  if(btnConfirm){
    btnConfirm.disabled = false;
    btnConfirm.textContent = "🗑️ Hapus Permanen";
  }
  if(modal){
    modal.style.display = "block";
    modal.setAttribute("aria-hidden", "false");
  }
  if(pwInput) setTimeout(() => { try{ pwInput.focus(); }catch(_e){} }, 40);
}

function tutupModalDeleteSubmission(){
  pendingDeleteSub = null;
  const modal = document.getElementById("modalDeleteSubmission");
  if(!modal) return;
  modal.style.display = "none";
  modal.setAttribute("aria-hidden", "true");
}

function toggleDeleteSubPasswordVisibility(){
  const inp = document.getElementById("inputDeleteSubPassword");
  if(!inp) return;
  inp.type = inp.type === "password" ? "text" : "password";
}

async function konfirmasiDeleteSubmission(){
  if(!pendingDeleteSub) return;
  const pwInput = document.getElementById("inputDeleteSubPassword");
  const errEl = document.getElementById("errDeleteSubmission");
  const btnConfirm = document.getElementById("btnConfirmDeleteSubmission");
  const password = pwInput ? String(pwInput.value || "") : "";

  if(errEl) errEl.textContent = "";
  if(btnConfirm){
    btnConfirm.disabled = true;
    btnConfirm.textContent = "⏳ Menghapus...";
  }

  const target = pendingDeleteSub;
  try{
    const res = await fetchWithAdminAuth("/api/submissions/delete", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        id: target.id,
        departemen: target.departemen,
        proyek: target.proyek
      })
    });
    if(!res || !res.ok){
      throw new Error((res && res.error) || "Gagal menghapus kuesioner.");
    }
    submissions = submissions.filter(s => !(
      (target.id && s.id === target.id) ||
      (!target.id && s.departemen === target.departemen && s.proyek === target.proyek)
    ));
    tutupModalDeleteSubmission();
    refreshAdminFilterDropdowns();
    await refreshAllAdminViews();
    showAdminToast(`🗑️ Kuesioner ${target.departemen || "-"} (${target.proyek || "-"}) berhasil dihapus.`, "success");
  }catch(err){
    if(errEl) errEl.textContent = "❌ " + err.message;
  }finally{
    if(btnConfirm){
      btnConfirm.disabled = false;
      btnConfirm.textContent = "🗑️ Hapus Permanen";
    }
  }
}

function bukaModalExportPdfMode(){
  const modal = document.getElementById("modalExportPdfMode");
  if(!modal){
    exportDashboardPdf({ hideRowDetails: false });
    return;
  }
  modal.style.display = "block";
  modal.setAttribute("aria-hidden", "false");
}

function tutupModalExportPdfMode(){
  const modal = document.getElementById("modalExportPdfMode");
  if(!modal) return;
  modal.style.display = "none";
  modal.setAttribute("aria-hidden", "true");
}

function eksekusiExportDashboardPdfMode(hideRowDetails){
  tutupModalExportPdfMode();
  exportDashboardPdf({ hideRowDetails: !!hideRowDetails });
}

function exportDashboardPdf(opts){
  const hideRowDetails = !!(opts && opts.hideRowDetails);
  const pdf = window.BudgetPdfHelper;
  if(!pdf || typeof pdf.createA4LandscapePage !== "function"){
    showAdminToast("Modul Export PDF belum dimuat.", "error");
    return;
  }
  const dept = (document.getElementById("fDept") && document.getElementById("fDept").value) || "";
  const proyek = (document.getElementById("fProyek") && document.getElementById("fProyek").value) || "";
  const searchEl = document.getElementById("fSearchSubmission");
  const searchQ = searchEl ? String(searchEl.value || "").trim() : "";
  const chkMerge = document.getElementById("chkExportSubMergeDept");
  const mergeSameDept = chkMerge ? !!chkMerge.checked : true;
  const chkMissing = document.getElementById("chkExportSubIncludeMissing");
  const includeMissing = !!(chkMissing && chkMissing.checked);

  const filteredList = getFiltered();
  const rows = buildSubmissionExportRows(filteredList, { mergeSameDept });
  const missingList = includeMissing ? getMissingDeptProyekCombos(dept, proyek, searchQ) : [];
  if(rows.length === 0 && missingList.length === 0){
    showAdminToast("Tidak ada data pada Daftar Pengisian Kuesioner untuk diekspor.", "error");
    return;
  }

  const p1 = pdf.createA4LandscapePage(2);
  if(!p1){
    showAdminToast("Browser tidak mendukung render halaman PDF.", "error");
    return;
  }

  const ff = pdf.DEFAULT_FONT;
  const assetDep = computeAdminAssetDepreciation(filteredList);
  const totalAssetVal = Number(assetDep && assetDep.total_asset) || 0;
  const totalAssetItems = ((assetDep && assetDep.peralatan_kerja && assetDep.peralatan_kerja.asset_count) || 0) +
    ((assetDep && assetDep.perlengkapan_kantor && assetDep.perlengkapan_kantor.asset_count) || 0);
  const purchaseGrandTotal = rows.reduce((s, r) => s + r.activeTotal, 0);
  const depAnnualTotal = Number(assetDep && assetDep.total_dep_annual) || 0;
  const summaryTotalWithDep = purchaseGrandTotal + depAnnualTotal;
  const totalMissingCount = getMissingDeptProyekCombos(dept, proyek, searchQ).length;
  const nowStr = new Date().toLocaleDateString("id-ID", { day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });
  const mergeTag = mergeSameDept ? "Mode: Gabung per Departemen" : "Mode: Per Proyek";
  const filterDesc = `Departemen: ${dept || "Semua"}   |   Proyek: ${proyek || "Semua"}${searchQ ? `   |   Cari: "${searchQ}"` : ""}   |   ${mergeTag}   |   Dicetak: ${nowStr}`;

  // ----- HALAMAN 1: Header + 3 KPI + Grid 2x2 Semua 4 Grafik Dashboard -----
  const { ctx: c1, W: W1, padX, innerW } = p1;
  const grad = c1.createLinearGradient(padX, 24, W1 - padX, 110);
  grad.addColorStop(0, "#1e3a8a");
  grad.addColorStop(1, "#1d4ed8");
  c1.fillStyle = grad;
  pdf.roundRect(c1, padX, 24, innerW, 86, 12);
  c1.fill();

  c1.textBaseline = "middle";
  c1.textAlign = "left";
  c1.fillStyle = "#ffffff";
  c1.font = `800 22px ${ff}`;
  c1.fillText("📊 Ringkasan Dashboard & Daftar Pengisian Budget 2027", padX + 22, 53);
  c1.fillStyle = "rgba(255,255,255,0.9)";
  c1.font = `500 12px ${ff}`;
  c1.fillText(pdf.truncateText(c1, filterDesc, innerW - 250), padX + 22, 86);

  c1.fillStyle = "rgba(255,255,255,0.18)";
  pdf.roundRect(c1, W1 - padX - 220, 42, 200, 38, 19);
  c1.fill();
  c1.textAlign = "center";
  c1.fillStyle = "#ffffff";
  c1.font = `700 11.5px ${ff}`;
  c1.fillText("PT. GARUDA MART INDONESIA", W1 - padX - 120, 61);

  const boxGap = 12;
  const boxW = (innerW - boxGap * 3) / 4;
  const kpiBoxes = [
    {
      label: mergeSameDept ? "Departemen & Total Pengisian" : "Total Pengisian Masuk",
      val: mergeSameDept ? `${rows.length} Dept (${filteredList.length} Form)` : `${filteredList.length} Pengisian`,
      sub: `Rata-rata Rp ${fmtRp(filteredList.length ? Math.round(purchaseGrandTotal / filteredList.length) : 0)} / form`,
      accent: "#1d4ed8", bg: "#eff6ff", border: "#bfdbfe"
    },
    {
      label: "Total Asset yang Dibeli",
      val: `Rp ${fmtRp(totalAssetVal)}`,
      sub: `${totalAssetItems} item Asset • Dep: Rp ${fmtRp(depAnnualTotal)}/thn`,
      accent: "#0369a1", bg: "#f0f9ff", border: "#bae6fd"
    },
    {
      label: "Total Ringkasan Budget (+ Depresiasi)",
      val: `Rp ${fmtRp(summaryTotalWithDep)}`,
      sub: `Belanja: Rp ${fmtRp(purchaseGrandTotal)} • Depresiasi: Rp ${fmtRp(depAnnualTotal)}`,
      accent: "#047857", bg: "#ecfdf5", border: "#a7f3d0"
    },
    {
      label: "Dept x Proyek Belum Mengisi",
      val: `${totalMissingCount} Belum Mengisi`,
      sub: totalMissingCount > 0 ? "Status kelengkapan kombinasi Departemen & Proyek" : "Semua kombinasi sudah mengisi",
      accent: totalMissingCount > 0 ? "#b45309" : "#047857",
      bg: totalMissingCount > 0 ? "#fffbeb" : "#f0fdf4",
      border: totalMissingCount > 0 ? "#fde68a" : "#bbf7d0"
    }
  ];
  kpiBoxes.forEach((b, i) => {
    const bx = padX + i * (boxW + boxGap);
    c1.fillStyle = b.bg;
    pdf.roundRect(c1, bx, 122, boxW, 74, 10);
    c1.fill();
    c1.strokeStyle = b.border;
    c1.lineWidth = 1.4;
    c1.stroke();
    c1.textAlign = "left";
    c1.fillStyle = "#475569";
    c1.font = `600 11.5px ${ff}`;
    c1.fillText(b.label, bx + 16, 141);
    c1.fillStyle = b.accent;
    c1.font = `800 18px ${ff}`;
    c1.fillText(b.val, bx + 16, 163);
    c1.fillStyle = "#64748b";
    c1.font = `500 11px ${ff}`;
    c1.fillText(pdf.truncateText(c1, b.sub, boxW - 32), bx + 16, 182);
  });

  const chartMeta = getDashboardChartCardsMeta();
  const cGap = 16;
  const cW = (innerW - cGap) / 2;
  const cH = 408;
  chartMeta.forEach((cm, ci) => {
    const colI = ci % 2;
    const rowI = Math.floor(ci / 2);
    pdf.drawChartCard(c1, {
      x: padX + colI * (cW + cGap),
      y: 212 + rowI * (cH + cGap),
      w: cW,
      h: cH,
      title: cm.title,
      subtitle: "Analitik Budget 2027",
      canvasEl: document.getElementById(cm.id),
      fontFamily: ff
    });
  });

  const pages = [p1];

  // ----- HALAMAN 2+: Tabel Daftar Pengisian Kuesioner (Paginated Rapi) -----
  let curPg = pdf.createA4LandscapePage(2);
  let { ctx: cp } = curPg;
  const drawSubPageHdr = (titleText) => {
    const hg = cp.createLinearGradient(padX, 26, padX + innerW, 78);
    hg.addColorStop(0, "#0f172a");
    hg.addColorStop(1, "#1e3a8a");
    cp.fillStyle = hg;
    pdf.roundRect(cp, padX, 26, innerW, 52, 10);
    cp.fill();
    cp.textBaseline = "middle";
    cp.textAlign = "left";
    cp.fillStyle = "#ffffff";
    cp.font = `800 17px ${ff}`;
    cp.fillText(titleText, padX + 18, 52);
    cp.textAlign = "right";
    cp.fillStyle = "rgba(255,255,255,0.9)";
    cp.font = `600 11.5px ${ff}`;
    cp.fillText(pdf.truncateText(cp, filterDesc, 620), padX + innerW - 18, 52);
  };
  drawSubPageHdr(mergeSameDept ? "📋 Daftar Pengisian Kuesioner Budget 2027 (Digabung per Departemen)" : "📋 Daftar Pengisian Kuesioner Budget 2027");

  const cols = [
    { key: "no", label: "No", w: 54, align: "center" },
    { key: "tanggal", label: mergeSameDept ? "Update Terakhir" : "Tanggal", w: 175, align: "left" },
    { key: "departemen", label: "Departemen", w: 175, align: "left" },
    { key: "proyek", label: mergeSameDept ? "Proyek (Gabungan Dept)" : "Proyek", w: 340, align: "left" },
    { key: "pengisi", label: "Pengisi", w: 250, align: "left" },
    { key: "total", label: "Total / Tahun (Rp)", w: 244, align: "right" },
    { key: "status", label: "Status", w: 270, align: "center" }
  ];
  let y = 94;
  const drawTblHdr = () => {
    cp.fillStyle = "#0f172a";
    cp.fillRect(padX, y, innerW, 38);
    let cx = padX;
    cols.forEach(c => {
      cp.textBaseline = "middle";
      cp.textAlign = c.align;
      cp.fillStyle = "#ffffff";
      cp.font = `700 12px ${ff}`;
      const tx = c.align === "right" ? cx + c.w - 10 : (c.align === "center" ? cx + c.w / 2 : cx + 10);
      cp.fillText(c.label, tx, y + 19);
      cx += c.w;
    });
    y += 38;
  };
  drawTblHdr();

  const maxY = 1058;
  rows.forEach((r, idx) => {
    cp.font = `600 11.5px ${ff}`;
    const dLines = pdf.wrapLines(cp, r.departemen, cols[2].w - 18, 2);
    const pLines = pdf.wrapLines(cp, r.proyek, cols[3].w - 18, mergeSameDept ? 3 : 2);
    const uLines = pdf.wrapLines(cp, r.pengisi, cols[4].w - 18, 3);
    const lineCnt = Math.max(dLines.length, pLines.length, uLines.length, (!hideRowDetails && r.skippedTotal > 0) ? 2 : 1);
    const rh = Math.max(36, 16 + lineCnt * 17);

    if(y + rh > maxY){
      pages.push(curPg);
      curPg = pdf.createA4LandscapePage(2);
      cp = curPg.ctx;
      drawSubPageHdr("📋 Lanjutan Daftar Pengisian Kuesioner Budget 2027");
      y = 94;
      drawTblHdr();
    }

    cp.fillStyle = idx % 2 === 1 ? "#f8fafc" : "#ffffff";
    cp.fillRect(padX, y, innerW, rh);
    cp.strokeStyle = "#e2e8f0";
    cp.lineWidth = 0.8;
    cp.strokeRect(padX, y, innerW, rh);

    const midY = y + rh / 2;
    let x = padX;
    cp.textBaseline = "middle";
    cp.textAlign = "center";
    cp.fillStyle = "#64748b";
    cp.font = `700 11.5px ${ff}`;
    cp.fillText(String(r.no), x + cols[0].w / 2, midY);
    x += cols[0].w;

    cp.textAlign = "left";
    cp.fillStyle = "#334155";
    cp.font = `500 11.5px ${ff}`;
    cp.fillText(pdf.truncateText(cp, r.tanggal, cols[1].w - 16), x + 10, midY);
    x += cols[1].w;

    cp.fillStyle = "#0f172a";
    cp.font = `700 12px ${ff}`;
    const dTop = midY - ((dLines.length - 1) * 8.5);
    dLines.forEach((ln, li) => cp.fillText(ln, x + 10, dTop + li * 17));
    x += cols[2].w;

    cp.fillStyle = "#1e293b";
    cp.font = `600 11.5px ${ff}`;
    const pTop = midY - ((pLines.length - 1) * 8.5);
    pLines.forEach((ln, li) => cp.fillText(ln, x + 10, pTop + li * 17));
    x += cols[3].w;

    cp.fillStyle = "#334155";
    cp.font = `500 11.5px ${ff}`;
    const uTop = midY - ((uLines.length - 1) * 8.5);
    uLines.forEach((ln, li) => cp.fillText(ln, x + 10, uTop + li * 17));
    x += cols[4].w;

    if(!hideRowDetails){
      cp.textAlign = "right";
      cp.fillStyle = "#0f172a";
      cp.font = `700 12px ${ff}`;
      cp.fillText(`Rp ${fmtRp(r.activeTotal)}`, x + cols[5].w - 10, r.skippedTotal > 0 ? midY - 7 : midY);
      if(r.skippedTotal > 0){
        cp.fillStyle = "#dc2626";
        cp.font = `600 10.5px ${ff}`;
        cp.fillText(`(+Rp ${fmtRp(r.skippedTotal)} skip)`, x + cols[5].w - 10, midY + 9);
      }
    }
    x += cols[5].w;

    cp.textAlign = "center";
    cp.fillStyle = "#047857";
    cp.font = `700 11px ${ff}`;
    cp.fillText(pdf.truncateText(cp, r.status, cols[6].w - 16), x + cols[6].w / 2, midY);
    y += rh;
  });

  if(y + 42 > maxY){
    pages.push(curPg);
    curPg = pdf.createA4LandscapePage(2);
    cp = curPg.ctx;
    drawSubPageHdr("📋 Ringkasan Total Budget Kuesioner 2027");
    y = 94;
  }
  cp.fillStyle = "#e2e8f0";
  cp.fillRect(padX, y, innerW, 40);
  cp.textBaseline = "middle";
  cp.textAlign = "left";
  cp.fillStyle = "#1e3a8a";
  cp.font = `800 12.5px ${ff}`;
  cp.fillText(`TOTAL (${rows.length} Baris): Belanja Rp ${fmtRp(purchaseGrandTotal)} + Depresiasi Rp ${fmtRp(depAnnualTotal)}`, padX + 14, y + 20);
  cp.textAlign = "right";
  cp.fillStyle = "#047857";
  cp.font = `800 13.5px ${ff}`;
  cp.fillText(`Rp ${fmtRp(summaryTotalWithDep)}`, padX + innerW - 14, y + 20);
  y += 56;

  if(includeMissing && missingList.length > 0){
    if(y + 70 > maxY){
      pages.push(curPg);
      curPg = pdf.createA4LandscapePage(2);
      cp = curPg.ctx;
      drawSubPageHdr("⏳ Daftar Departemen x Proyek yang Belum Mengisi (Follow-up)");
      y = 94;
    }
    cp.textAlign = "left";
    cp.fillStyle = "#b45309";
    cp.font = `800 13.5px ${ff}`;
    cp.fillText(`⏳ Daftar Dept x Proyek yang Belum Mengisi (${missingList.length})`, padX, y + 10);
    y += 26;
    const mGap = 10;
    const mCols = 3;
    const mW = (innerW - mGap * (mCols - 1)) / mCols;
    for(let i = 0; i < missingList.length; i += mCols){
      if(y + 34 > maxY){
        pages.push(curPg);
        curPg = pdf.createA4LandscapePage(2);
        cp = curPg.ctx;
        drawSubPageHdr("⏳ Lanjutan Daftar yang Belum Mengisi");
        y = 94;
      }
      for(let c = 0; c < mCols && i + c < missingList.length; c++){
        const mItem = missingList[i + c];
        const mx = padX + c * (mW + mGap);
        cp.fillStyle = "#fffbeb";
        pdf.roundRect(cp, mx, y, mW, 28, 6);
        cp.fill();
        cp.strokeStyle = "#fde68a";
        cp.lineWidth = 1;
        cp.stroke();
        cp.fillStyle = "#92400e";
        cp.font = `700 11px ${ff}`;
        cp.textAlign = "left";
        cp.fillText(pdf.truncateText(cp, `${i + c + 1}. ${mItem.departemen} — ${mItem.proyek}`, mW - 18), mx + 9, y + 14);
      }
      y += 33;
    }
  }

  pages.push(curPg);
  const fileName = `Ringkasan_Dashboard_Budget_2027${hideRowDetails ? "_Hide" : ""}_${new Date().toISOString().slice(0, 10)}.pdf`;
  const pdfInfo = pdf.finalizeAndDownloadPdf(pages, fileName, `${window.BudgetCompanyName || ""} • Dashboard Konsolidasi Budget 2027${hideRowDetails ? " (Mode Hide Rincian)" : ""}`, ff);
  showAdminToast(`✅ PDF Ringkasan Dashboard (${hideRowDetails ? "Mode Hide Rincian, " : ""}${pdfInfo.pageCount} halaman) berhasil diunduh!`, "success");
}

window.bukaModalExportPdfMode = bukaModalExportPdfMode;
window.tutupModalExportPdfMode = tutupModalExportPdfMode;
window.eksekusiExportDashboardPdfMode = eksekusiExportDashboardPdfMode;

window.bukaModalDeleteSubmission = bukaModalDeleteSubmission;
window.tutupModalDeleteSubmission = tutupModalDeleteSubmission;
window.toggleDeleteSubPasswordVisibility = toggleDeleteSubPasswordVisibility;
window.konfirmasiDeleteSubmission = konfirmasiDeleteSubmission;
window.buildSubmissionExportRows = buildSubmissionExportRows;
window.getMissingDeptProyekCombos = getMissingDeptProyekCombos;
window.getDashboardChartCardsMeta = getDashboardChartCardsMeta;
window.exportDaftarPengisianJpg = exportDaftarPengisianJpg;
window.exportDashboardPdf = exportDashboardPdf;
window.onAdminMoveTargetDeptChange = onAdminMoveTargetDeptChange;
window.buildKuesionerEditUrl = buildKuesionerEditUrl;
window.bukaEditDiKuesionerTab = bukaEditDiKuesionerTab;
window.bukaEditDiKuesionerEncoded = bukaEditDiKuesionerEncoded;
window.bukaModalUpdateNoSumber = bukaModalUpdateNoSumber;
window.tutupModalUpdateNoSumber = tutupModalUpdateNoSumber;
window.switchUpdateNoSumberTab = switchUpdateNoSumberTab;
window.renderNoSumberTable = renderNoSumberTable;
window.toggleAllNoSumberRows = toggleAllNoSumberRows;
window.applyBulkNoSumberToChecked = applyBulkNoSumberToChecked;
window.simpanUpdateNoSumberManual = simpanUpdateNoSumberManual;
window.previewNoSumberExcelFile = previewNoSumberExcelFile;
window.previewNoSumberPasteText = previewNoSumberPasteText;
window.applyNoSumberImport = applyNoSumberImport;
window.undoNoSumberAuditById = undoNoSumberAuditById;
