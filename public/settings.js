const inputDept = document.getElementById("inputDept");
const inputProyek = document.getElementById("inputProyek");
const msgDept = document.getElementById("msgDept");
const msgProyek = document.getElementById("msgProyek");
const mappingContainer = document.getElementById("mappingContainer");
const activeContainer = document.getElementById("activeContainer");
let accountNames = [];
let allAccountRecords = [];
let accountMetaMap = {};
let editingAkunOldNama = "";
let securityEnabled = false;
let adminAuthorization = "";
try{
  const cachedAuth = typeof sessionStorage !== "undefined" && sessionStorage.getItem("budget2027_admin_auth");
  if(cachedAuth) adminAuthorization = cachedAuth;
}catch(_e){}

async function fetchMutateWithAuth(url, options){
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

const DEFAULT_KUESIONER_CLOSED_MSG = "Waktu pengisian Kuesioner Budget 2027 sudah ditutup. Silakan hubungi tim Finance / Admin apabila memerlukan akses revisi.";

function broadcastSettingsSync(action){
  const payload = { ts: Date.now(), source: "admin", action: action || "settings" };
  try{
    if(typeof BroadcastChannel === "function"){
      const ch = new BroadcastChannel("budget2027_sync");
      ch.postMessage(payload);
      ch.close();
    }
  }catch(_e){}
  try{
    localStorage.setItem("budget2027_last_sync_event", JSON.stringify(payload));
  }catch(_e){}
}

let settings = {
  departemen: [],
  proyek: [],
  dept_proyek_map: {},
  dept_akun_map: {},
  active_combinations: [],
  forecast_site_map: {},
  dept_alias_map: {}
};
let selectedMergeDepts = new Set();
let editingDeptMergeOldTarget = "";
let forecastSitesMeta = [];
let forecastSourceFileLabel = "-";

// Muat setting
Promise.all([
  fetch("/api/settings").then(r=>r.json()),
  fetch("/api/akun").then(r=>r.json()),
  fetch("/api/security").then(r=>r.json()),
  fetch("/api/forecast/sites").then(r=>r.json()).catch(()=>({ sites: [] }))
])
  .then(([d, akun, security, fcSites])=>{
    settings = d;
    if(!settings.forecast_site_map || typeof settings.forecast_site_map !== "object") settings.forecast_site_map = {};
    if(!settings.dept_alias_map || typeof settings.dept_alias_map !== "object") settings.dept_alias_map = {};
    forecastSitesMeta = Array.isArray(fcSites && fcSites.sites) ? fcSites.sites : [];
    forecastSourceFileLabel = (fcSites && fcSites.source_file) || "-";
    syncAccountStateFromList(akun);
    securityEnabled = !!security.password_enabled;
    renderMapping();
    renderDeptMergeControls();
    renderSiteMapping();
    renderMasterAkunList();
    renderAktif();
    renderSecurityControls();
    renderAssetDepRuleControls();
    renderKuesionerPeriodControls();
  })
  .catch(err=>{
    console.error(err);
    alert("Gagal memuat setting: "+err.message);
  });

function syncAccountStateFromList(akun){
  allAccountRecords = Array.isArray(akun) ? akun.filter(a => a && a.nama) : [];
  accountMetaMap = {};
  allAccountRecords.forEach(a => { accountMetaMap[a.nama] = a; });
  accountNames = [...new Set(allAccountRecords.map(a => String(a.nama || "")).filter(Boolean))];
}

function showMsg(el, text, type){
  el.innerHTML = '<span class="'+ (type==="ok"?'ok-msg':'err-msg') +'">'+text+'</span>';
  setTimeout(()=>{ el.innerHTML = ""; }, 5000);
}

async function reloadSettingsUI(){
  const [d, akun, fcSites] = await Promise.all([
    fetch("/api/settings").then(r=>r.json()),
    fetch("/api/akun").then(r=>r.json()),
    fetch("/api/forecast/sites").then(r=>r.json()).catch(()=>({ sites: forecastSitesMeta }))
  ]);
  settings = d;
  if(!settings.forecast_site_map || typeof settings.forecast_site_map !== "object") settings.forecast_site_map = {};
  if(!settings.dept_alias_map || typeof settings.dept_alias_map !== "object") settings.dept_alias_map = {};
  if(Array.isArray(fcSites && fcSites.sites)) forecastSitesMeta = fcSites.sites;
  if(fcSites && fcSites.source_file) forecastSourceFileLabel = fcSites.source_file;
  syncAccountStateFromList(akun);
  renderMapping();
  renderDeptMergeControls();
  renderSiteMapping();
  renderMasterAkunList();
  renderAktif();
  renderKuesionerPeriodControls();
}

function renderMasterAkunList(){
  const tbody = document.getElementById("tbodyMasterAkun");
  const badge = document.getElementById("masterAkunTotalBadge");
  if(badge) badge.textContent = `${allAccountRecords.length} akun`;
  if(!tbody) return;
  const searchEl = document.getElementById("searchMasterAkun");
  const q = searchEl ? String(searchEl.value || "").trim().toLowerCase() : "";

  const filtered = allAccountRecords.filter(a => {
    if(!q) return true;
    const hay = `${a.nama} ${a.no_akun || ""} ${a.tipe_akun || ""} ${a.kategori || ""}`.toLowerCase();
    return hay.includes(q);
  });

  if(!filtered.length){
    tbody.innerHTML = `<tr><td colspan="6" class="muted" style="text-align:center;padding:18px;">Tidak ada nama akun yang cocok.</td></tr>`;
    return;
  }

  tbody.innerHTML = filtered.map((a, idx) => `
    <tr>
      <td style="text-align:center;">${idx + 1}</td>
      <td>
        <span style="font-weight:700;color:#0f172a;">${escapeHtml(a.nama)}</span>
        ${a.is_custom ? '<span class="badge-count-pill" style="background:#dcfce7;color:#166534;">Custom/Baru</span>' : ""}
      </td>
      <td>${a.no_akun ? `<span class="gl-code-badge">${escapeHtml(a.no_akun)}</span>` : '<span class="gl-missing-badge">Belum GL</span>'}</td>
      <td>${a.tipe_akun ? `<span class="tipe-akun-badge">${escapeHtml(a.tipe_akun)}</span>` : "-"}</td>
      <td style="font-size:.81rem;color:var(--muted);">${escapeHtml(a.kategori || "Beban Operasional")}</td>
      <td style="text-align:center;white-space:nowrap;">
        <button class="btn btn-outline btn-xs" type="button" onclick="editMasterAkun('${encodeURIComponent(a.nama)}')">✏️ Edit</button>
        <button class="btn btn-danger btn-xs" type="button" onclick="hapusMasterAkun('${encodeURIComponent(a.nama)}')">🗑️ Hapus</button>
      </td>
    </tr>
  `).join("");
}

function editMasterAkun(encodedNama){
  const nama = decodeURIComponent(encodedNama);
  const acc = accountMetaMap[nama];
  if(!acc) return;
  editingAkunOldNama = nama;
  document.getElementById("inputAkunNama").value = acc.nama || "";
  document.getElementById("inputAkunNoGl").value = acc.no_akun || "";
  document.getElementById("inputAkunTipe").value = acc.tipe_akun || "Beban";
  document.getElementById("inputAkunKategori").value = acc.kategori || "Beban Operasional";
  document.getElementById("btnCancelEditAkun").hidden = false;
  document.getElementById("btnSaveMasterAkun").textContent = "✅ Simpan Perubahan Akun";
  document.getElementById("inputAkunNama").focus();
}

function batalEditMasterAkun(){
  editingAkunOldNama = "";
  document.getElementById("inputAkunNama").value = "";
  document.getElementById("inputAkunNoGl").value = "";
  document.getElementById("inputAkunTipe").value = "Beban";
  document.getElementById("inputAkunKategori").value = "Beban Operasional";
  document.getElementById("btnCancelEditAkun").hidden = true;
  document.getElementById("btnSaveMasterAkun").textContent = "💾 Tambah Nama Akun";
}

async function simpanMasterAkun(){
  const msgEl = document.getElementById("msgMasterAkun");
  const nama = String(document.getElementById("inputAkunNama").value || "").trim();
  const noAkun = String(document.getElementById("inputAkunNoGl").value || "").trim();
  const tipeAkun = String(document.getElementById("inputAkunTipe").value || "Beban");
  const kategori = String(document.getElementById("inputAkunKategori").value || "Beban Operasional");
  const enableAll = !!(document.getElementById("inputAkunEnableAll") || { checked: true }).checked;

  if(!nama){
    showMsg(msgEl, "Nama Akun wajib diisi.", "err");
    return;
  }

  try{
    const res = await fetchMutateWithAuth("/api/settings/akun", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        old_nama: editingAkunOldNama,
        nama,
        no_akun: noAkun,
        tipe_akun: tipeAkun,
        kategori,
        enable_all_depts: enableAll
      })
    });
    if(res.settings) settings = res.settings;
    if(Array.isArray(res.akun)) syncAccountStateFromList(res.akun);
    renderMasterAkunList();
    renderAktif();
    const actionTxt = editingAkunOldNama ? `Nama akun '${nama}' berhasil diperbarui.` : `Nama akun '${nama}' berhasil ditambahkan ke database.`;
    batalEditMasterAkun();
    showMsg(msgEl, "✅ " + actionTxt, "ok");
  }catch(err){
    showMsg(msgEl, "❌ " + (err.message || "Gagal menyimpan nama akun."), "err");
  }
}

async function hapusMasterAkun(encodedNama){
  const nama = decodeURIComponent(encodedNama);
  if(!confirm(`Yakin ingin menghapus Master Nama Akun '${nama}'? (Akun yang sudah memiliki isian item di kuesioner tidak bisa dihapus)`)) return;
  const msgEl = document.getElementById("msgMasterAkun");
  try{
    const res = await fetchMutateWithAuth("/api/settings/akun/" + encodeURIComponent(nama), {
      method: "DELETE"
    });
    if(res.settings) settings = res.settings;
    if(Array.isArray(res.akun)) syncAccountStateFromList(res.akun);
    if(editingAkunOldNama === nama) batalEditMasterAkun();
    renderMasterAkunList();
    renderAktif();
    showMsg(msgEl, `✅ Nama akun '${nama}' berhasil dihapus.`, "ok");
  }catch(err){
    showMsg(msgEl, "❌ " + (err.message || "Gagal menghapus nama akun."), "err");
  }
}

window.renderMasterAkunList = renderMasterAkunList;
window.simpanMasterAkun = simpanMasterAkun;
window.editMasterAkun = editMasterAkun;
window.batalEditMasterAkun = batalEditMasterAkun;
window.hapusMasterAkun = hapusMasterAkun;

async function tambahDepartemen(){
  const nama = inputDept.value.trim();
  if(!nama){
    showMsg(msgDept, "Nama departemen wajib diisi", "err");
    return;
  }
  try{
    await fetchMutateWithAuth("/api/settings/departemen",{
      method:"POST",
      headers:{"Content-Type":"application/json"},
      body: JSON.stringify({nama: nama})
    });
    inputDept.value = "";
    showMsg(msgDept, "Departemen '" + nama + "' berhasil ditambahkan", "ok");
    await reloadSettingsUI();
  }catch(err){
    showMsg(msgDept, err.message || "Gagal menambahkan departemen", "err");
  }
}

async function tambahProyek(){
  const nama = inputProyek.value.trim();
  if(!nama){
    showMsg(msgProyek, "Nama proyek wajib diisi", "err");
    return;
  }
  try{
    await fetchMutateWithAuth("/api/settings/proyek",{
      method:"POST",
      headers:{"Content-Type":"application/json"},
      body: JSON.stringify({nama: nama})
    });
    inputProyek.value = "";
    showMsg(msgProyek, "Proyek '" + nama + "' berhasil ditambahkan", "ok");
    await reloadSettingsUI();
  }catch(err){
    showMsg(msgProyek, err.message || "Gagal menambahkan proyek", "err");
  }
}

async function renameDepartemen(oldNama){
  const input = window.prompt("Masukkan nama departemen baru untuk '" + oldNama + "':", oldNama);
  if(input === null) return;
  const newNama = input.trim();
  if(!newNama){
    alert("Nama departemen baru tidak boleh kosong.");
    return;
  }
  if(newNama === oldNama) return;
  if(!confirm(`Ubah nama departemen '${oldNama}' menjadi '${newNama}'? Semua mapping proyek, pilihan akun, dan kuesioner tersimpan milik departemen ini akan ikut diperbarui.`)){
    return;
  }
  try{
    const res = await fetchMutateWithAuth("/api/settings/departemen/rename", {
      method: "POST",
      headers: {"Content-Type": "application/json"},
      body: JSON.stringify({old_nama: oldNama, new_nama: newNama})
    });
    await reloadSettingsUI();
    showMsg(msgDept, `Departemen '${oldNama}' berhasil diubah menjadi '${newNama}' (${res.updated_submissions || 0} pengisian diperbarui).`, "ok");
  }catch(err){
    alert(err.message || "Gagal mengubah nama departemen.");
  }
}

async function hapusDepartemen(nama){
  if(!confirm("Yakin ingin menghapus departemen '" + nama + "'?")) return;
  try{
    await fetchMutateWithAuth("/api/settings/departemen/"+encodeURIComponent(nama),{method:"DELETE"});
    await reloadSettingsUI();
  }catch(err){
    alert(err.message || "Gagal menghapus departemen");
  }
}

function getDeptAliasGroups(){
  const aliasMap = (settings && settings.dept_alias_map && typeof settings.dept_alias_map === "object")
    ? settings.dept_alias_map
    : {};
  const byTarget = new Map();
  Object.keys(aliasMap).forEach(rawDept => {
    const target = String(aliasMap[rawDept] || "").trim();
    if(!target) return;
    if(!byTarget.has(target)) byTarget.set(target, []);
    if(!byTarget.get(target).includes(rawDept)) byTarget.get(target).push(rawDept);
  });
  // Pastikan jika target sendiri adalah nama departemen di master dan belum masuk ke array anggota, ikut ditampilkan
  byTarget.forEach((members, target) => {
    if((settings.departemen || []).includes(target) && !members.includes(target)){
      members.unshift(target);
    }
  });
  return Array.from(byTarget.entries()).map(([target, members]) => ({ target, members }));
}

function renderDeptMergeControls(){
  const wrap = document.getElementById("wrapDeptMergeCheckboxes");
  const countEl = document.getElementById("deptMergeCheckedCount");
  const badgeEl = document.getElementById("deptMergeSummaryBadge");
  const listEl = document.getElementById("listActiveDeptMergeGroups");
  const allDepts = Array.isArray(settings.departemen) ? settings.departemen : [];
  const aliasMap = (settings.dept_alias_map && typeof settings.dept_alias_map === "object") ? settings.dept_alias_map : {};

  // Bersihkan pilihan yang sudah tidak ada di daftar departemen
  Array.from(selectedMergeDepts).forEach(d => {
    if(!allDepts.includes(d)) selectedMergeDepts.delete(d);
  });
  if(countEl) countEl.textContent = String(selectedMergeDepts.size);

  const groups = getDeptAliasGroups();
  if(badgeEl){
    badgeEl.textContent = groups.length > 0
      ? `${groups.length} gabungan aktif (${Object.keys(aliasMap).length} dept)`
      : "Belum ada gabungan";
  }

  if(wrap){
    wrap.innerHTML = allDepts.map(d => {
      const isChecked = selectedMergeDepts.has(d);
      const currentTarget = aliasMap[d] || "";
      const mappedPill = currentTarget
        ? `<span class="badge-count-pill" style="background:#dbeafe;color:#1e40af;font-size:.69rem;" title="Saat ini digabung ke '${escapeHtml(currentTarget)}'">&rarr; ${escapeHtml(currentTarget)}</span>`
        : "";
      return `
        <label style="display:flex;align-items:center;justify-content:space-between;gap:6px;padding:7px 10px;border:1px solid ${isChecked ? "#2563eb" : "#cbd5e1"};border-radius:8px;background:${isChecked ? "#eff6ff" : "#ffffff"};cursor:pointer;font-size:.82rem;font-weight:${isChecked ? "700" : "500"};margin:0;text-transform:none;letter-spacing:0;">
          <span style="display:flex;align-items:center;gap:7px;min-width:0;">
            <input type="checkbox" class="dept-merge-chk" data-dept="${escapeHtml(d)}" ${isChecked ? "checked" : ""} style="width:auto;margin:0;">
            <span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${escapeHtml(d)}</span>
          </span>
          ${mappedPill}
        </label>
      `;
    }).join("");
    wrap.querySelectorAll(".dept-merge-chk").forEach(cb => {
      cb.addEventListener("change", () => {
        const d = cb.getAttribute("data-dept");
        if(!d) return;
        if(cb.checked) selectedMergeDepts.add(d);
        else selectedMergeDepts.delete(d);
        const targetInp = document.getElementById("inputDeptMergeTargetName");
        if(targetInp && !String(targetInp.value || "").trim() && selectedMergeDepts.size === 1){
          targetInp.value = d;
        }
        renderDeptMergeControls();
      });
    });
  }

  if(listEl){
    if(groups.length === 0){
      listEl.innerHTML = `<div class="muted" style="padding:10px 12px;border:1px dashed #cbd5e1;border-radius:8px;font-size:.83rem;">Belum ada departemen yang digabungkan. Centang departemen di atas (misal: <b>GA</b>, <b>GA-BUILDING</b>, <b>GA-EXPEDITOR</b>) lalu isi nama gabungan (misal: <b>GA</b>) dan klik Simpan.</div>`;
    } else {
      listEl.innerHTML = `<div style="display:flex;flex-direction:column;gap:8px;">` + groups.map(g => {
        const encTarget = encodeURIComponent(g.target);
        const membersBadges = g.members.map(m => `<span class="badge badge-akun" style="font-size:.76rem;">${escapeHtml(m)}</span>`).join(" + ");
        return `
          <div style="display:flex;flex-wrap:wrap;justify-content:space-between;align-items:center;gap:10px;padding:10px 14px;background:#f0fdf4;border:1px solid #86efac;border-radius:10px;">
            <div style="font-size:.85rem;">
              <span style="color:#166534;font-weight:800;">🏢 Nama Tampil di Grafik, Resume &amp; Ringkasan: <code style="font-size:.92rem;background:#dcfce7;padding:2px 8px;border-radius:6px;color:#14532d;">${escapeHtml(g.target)}</code></span>
              <div style="margin-top:5px;color:#334155;font-size:.81rem;">Menggabungkan <b>${g.members.length} departemen</b> Kuesioner: ${membersBadges}</div>
            </div>
            <div style="display:flex;gap:6px;align-items:center;">
              <button type="button" class="btn btn-outline btn-xs" onclick="editGrupDepartemenSama(decodeURIComponent('${encTarget}'))">✏️ Edit Ceklis / Nama</button>
              <button type="button" class="btn btn-danger btn-xs" onclick="hapusGrupDepartemenSama(decodeURIComponent('${encTarget}'))">🗑️ Pisahkan Kembali</button>
            </div>
          </div>
        `;
      }).join("") + `</div>`;
    }
  }
}

function pilihPresetDepartemenGA(){
  const allDepts = Array.isArray(settings.departemen) ? settings.departemen : [];
  selectedMergeDepts.clear();
  allDepts.forEach(d => {
    const up = String(d || "").trim().toUpperCase();
    if(up === "GA" || up.startsWith("GA-") || up.startsWith("GA ")){
      selectedMergeDepts.add(d);
    }
  });
  const inp = document.getElementById("inputDeptMergeTargetName");
  if(inp && !String(inp.value || "").trim()) inp.value = "GA";
  renderDeptMergeControls();
}

function resetPilihanGrupDepartemen(){
  selectedMergeDepts.clear();
  editingDeptMergeOldTarget = "";
  const inp = document.getElementById("inputDeptMergeTargetName");
  if(inp) inp.value = "";
  renderDeptMergeControls();
}

function editGrupDepartemenSama(targetName){
  const groups = getDeptAliasGroups();
  const found = groups.find(g => g.target.toLowerCase() === String(targetName || "").trim().toLowerCase());
  if(!found) return;
  editingDeptMergeOldTarget = found.target;
  selectedMergeDepts = new Set(found.members);
  const inp = document.getElementById("inputDeptMergeTargetName");
  if(inp){
    inp.value = found.target;
    inp.focus();
  }
  renderDeptMergeControls();
}

async function simpanGrupDepartemenSama(){
  const msgEl = document.getElementById("msgDeptMerge");
  const inp = document.getElementById("inputDeptMergeTargetName");
  const targetName = String((inp && inp.value) || "").replace(/\s+/g, " ").trim();
  const picked = Array.from(selectedMergeDepts);
  if(picked.length < 2){
    showMsg(msgEl, "Centang minimal 2 departemen yang ingin digabungkan sebagai departemen yang sama (contoh: GA, GA-BUILDING, GA-EXPEDITOR).", "err");
    return;
  }
  if(!targetName){
    showMsg(msgEl, "Masukkan Nama Departemen Gabungan terlebih dahulu (contoh: GA).", "err");
    if(inp) inp.focus();
    return;
  }
  const nextMap = Object.assign({}, (settings.dept_alias_map && typeof settings.dept_alias_map === "object") ? settings.dept_alias_map : {});
  const oldLow = String(editingDeptMergeOldTarget || "").trim().toLowerCase();
  const newLow = targetName.toLowerCase();
  Object.keys(nextMap).forEach(k => {
    const vLow = String(nextMap[k] || "").trim().toLowerCase();
    if((oldLow && vLow === oldLow) || vLow === newLow){
      delete nextMap[k];
    }
  });
  picked.forEach(d => { nextMap[d] = targetName; });
  try{
    const res = await fetchMutateWithAuth("/api/settings/dept-alias-map", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ dept_alias_map: nextMap })
    });
    settings.dept_alias_map = (res && res.dept_alias_map) || nextMap;
    selectedMergeDepts.clear();
    editingDeptMergeOldTarget = "";
    if(inp) inp.value = "";
    renderDeptMergeControls();
    broadcastSettingsSync("dept-alias-map");
    showMsg(msgEl, `✅ ${picked.length} departemen (${picked.join(", ")}) berhasil digabung menjadi '${targetName}' untuk Grafik, Resume & Ringkasan!`, "ok");
  }catch(err){
    showMsg(msgEl, "❌ " + (err.message || "Gagal menyimpan penggabungan departemen."), "err");
  }
}

async function hapusGrupDepartemenSama(targetName){
  const tLow = String(targetName || "").trim().toLowerCase();
  if(!tLow) return;
  const msgEl = document.getElementById("msgDeptMerge");
  const nextMap = Object.assign({}, (settings.dept_alias_map && typeof settings.dept_alias_map === "object") ? settings.dept_alias_map : {});
  Object.keys(nextMap).forEach(k => {
    if(String(nextMap[k] || "").trim().toLowerCase() === tLow){
      delete nextMap[k];
    }
  });
  try{
    const res = await fetchMutateWithAuth("/api/settings/dept-alias-map", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ dept_alias_map: nextMap })
    });
    settings.dept_alias_map = (res && res.dept_alias_map) || nextMap;
    renderDeptMergeControls();
    broadcastSettingsSync("dept-alias-map");
    showMsg(msgEl, `✅ Penggabungan departemen '${targetName}' telah dipisahkan kembali.`, "ok");
  }catch(err){
    showMsg(msgEl, "❌ " + (err.message || "Gagal menghapus penggabungan departemen."), "err");
  }
}

async function hapusProyek(nama){
  if(!confirm("Yakin ingin menghapus proyek '" + nama + "'?")) return;
  try{
    await fetchMutateWithAuth("/api/settings/proyek/"+encodeURIComponent(nama),{method:"DELETE"});
    await reloadSettingsUI();
  }catch(err){
    alert(err.message || "Gagal menghapus proyek");
  }
}

function ensureNormalizedSettingsMaps(){
  if(!settings.dept_proyek_map || typeof settings.dept_proyek_map !== "object") settings.dept_proyek_map = {};
  if(!settings.dept_akun_map || typeof settings.dept_akun_map !== "object") settings.dept_akun_map = {};
  (settings.departemen || []).forEach(dept => {
    if(!Array.isArray(settings.dept_proyek_map[dept])) settings.dept_proyek_map[dept] = [];
    if(!Array.isArray(settings.dept_akun_map[dept])) settings.dept_akun_map[dept] = [...accountNames];
  });
}

function populateDeptFilterSelect(selectId, selectedPrev){
  const sel = document.getElementById(selectId);
  if(!sel) return "";
  const prev = selectedPrev !== undefined ? selectedPrev : sel.value;
  const depts = settings.departemen || [];
  sel.innerHTML = '<option value="">Semua Departemen (' + depts.length + ')</option>' +
    depts.map(d => `<option value="${escapeHtml(d)}">${escapeHtml(d)}</option>`).join("");
  if(prev && depts.includes(prev)){
    sel.value = prev;
    return prev;
  }
  sel.value = "";
  return "";
}

function toggleDeptProyekValue(dept, proyek, checked){
  ensureNormalizedSettingsMaps();
  const list = settings.dept_proyek_map[dept] || [];
  const idx = list.indexOf(proyek);
  if(checked && idx < 0) list.push(proyek);
  if(!checked && idx >= 0) list.splice(idx, 1);
  settings.dept_proyek_map[dept] = list;
}

function toggleDeptAkunValue(dept, akun, checked){
  ensureNormalizedSettingsMaps();
  const list = settings.dept_akun_map[dept] || [];
  const idx = list.indexOf(akun);
  if(checked && idx < 0) list.push(akun);
  if(!checked && idx >= 0) list.splice(idx, 1);
  settings.dept_akun_map[dept] = list;
}

function renderMapping(){
  ensureNormalizedSettingsMaps();
  const prevScrollTop = mappingContainer.scrollTop || 0;
  const prevScrollLeft = mappingContainer.scrollLeft || 0;

  const focusDept = populateDeptFilterSelect("filterMappingDept");
  const allDepts = settings.departemen || [];
  const allProyeks = settings.proyek || [];
  const badge = document.getElementById("mappingSummaryBadge");
  if(badge) badge.textContent = `${allDepts.length} dept • ${allProyeks.length} proyek`;

  const searchEl = document.getElementById("searchMappingMatrix");
  const q = searchEl ? String(searchEl.value || "").trim().toLowerCase() : "";

  let visibleDepts = focusDept ? allDepts.filter(d => d === focusDept) : allDepts.slice();
  let visibleProyeks = allProyeks.slice();
  if(q){
    const matchedDepts = visibleDepts.filter(d => d.toLowerCase().includes(q));
    const matchedProyeks = allProyeks.filter(p => p.toLowerCase().includes(q));
    if(matchedDepts.length > 0 && matchedProyeks.length === 0){
      visibleDepts = matchedDepts;
    } else if(matchedProyeks.length > 0 && matchedDepts.length === 0){
      visibleProyeks = matchedProyeks;
    } else {
      visibleDepts = matchedDepts;
      visibleProyeks = matchedProyeks;
    }
  }

  if(!allDepts.length){
    mappingContainer.innerHTML = '<p class="muted" style="padding:18px;text-align:center;">Belum ada data Departemen.</p>';
    return;
  }
  if(!visibleDepts.length || !visibleProyeks.length){
    mappingContainer.innerHTML = '<p class="muted" style="padding:18px;text-align:center;">Tidak ada Departemen atau Proyek yang cocok dengan pencarian.</p>';
    return;
  }

  const colHeadersHtml = visibleProyeks.map(p => {
    const checkedCount = visibleDepts.filter(d => (settings.dept_proyek_map[d] || []).includes(p)).length;
    const allChecked = visibleDepts.length > 0 && checkedCount === visibleDepts.length;
    return `
      <th style="min-width:110px;text-align:center;vertical-align:bottom;">
        <div style="display:flex;align-items:flex-start;justify-content:center;gap:2px;">
          <label class="matrix-col-hdr-label" title="Centang / batal semua untuk proyek ${escapeHtml(p)}">
            <input type="checkbox" class="map-col-toggle" data-proyek="${escapeHtml(p)}" ${allChecked ? "checked" : ""}>
            <span style="white-space:normal;max-width:105px;">${escapeHtml(p)}</span>
            <span class="matrix-col-sub">${checkedCount}/${visibleDepts.length}</span>
          </label>
          <button type="button" class="matrix-hdr-del" data-del-proyek="${escapeHtml(p)}" title="Hapus proyek ${escapeHtml(p)} dari master">&times;</button>
        </div>
      </th>
    `;
  }).join("");

  const bodyHtml = visibleDepts.map((dept, idx) => {
    const proyeks = settings.dept_proyek_map[dept] || [];
    const selectedCount = proyeks.length;
    const cellsHtml = visibleProyeks.map(p => {
      const checked = proyeks.includes(p) ? "checked" : "";
      return `
        <td style="text-align:center;">
          <input type="checkbox" class="settings-matrix-chk map-cell-chk" data-dept="${escapeHtml(dept)}" data-proyek="${escapeHtml(p)}" ${checked} title="${escapeHtml(dept)} ↔ ${escapeHtml(p)}">
        </td>
      `;
    }).join("");
    return `
      <tr>
        <td class="sticky-col-1" style="width:44px;text-align:center;font-weight:700;">${idx + 1}</td>
        <td class="sticky-col-2" style="min-width:165px;font-weight:700;color:var(--primary-dark);">
          <div style="display:flex;align-items:center;justify-content:space-between;gap:6px;">
            <span>${escapeHtml(dept)}</span>
            <span class="badge-count-pill" style="font-size:.7rem;">${selectedCount}/${allProyeks.length}</span>
          </div>
        </td>
        ${cellsHtml}
        <td style="text-align:center;white-space:nowrap;">
          <button class="btn btn-outline btn-xs map-row-all" data-dept="${escapeHtml(dept)}" type="button" title="Tandai semua proyek tampil untuk ${escapeHtml(dept)}">✅</button>
          <button class="btn btn-outline btn-xs map-row-none" data-dept="${escapeHtml(dept)}" type="button" title="Kosongkan semua proyek tampil untuk ${escapeHtml(dept)}">❌</button>
          <button class="btn btn-outline btn-xs map-row-rename" data-dept="${escapeHtml(dept)}" type="button" title="Ubah Nama Departemen">✏️</button>
          <button class="btn btn-danger btn-xs map-row-del" data-dept="${escapeHtml(dept)}" type="button" title="Hapus Departemen">🗑️</button>
        </td>
      </tr>
    `;
  }).join("");

  mappingContainer.innerHTML = `
    <table id="tabelMappingProyek" class="conv-map-table settings-matrix-table">
      <thead>
        <tr>
          <th class="sticky-col-1" style="width:44px;text-align:center;">No</th>
          <th class="sticky-col-2" style="min-width:165px;text-align:left;">Departemen</th>
          ${colHeadersHtml}
          <th style="min-width:145px;text-align:center;">Aksi Dept</th>
        </tr>
      </thead>
      <tbody>${bodyHtml}</tbody>
    </table>
  `;

  mappingContainer.querySelectorAll(".map-cell-chk").forEach(cb => {
    cb.addEventListener("change", () => {
      toggleDeptProyekValue(cb.dataset.dept, cb.dataset.proyek, cb.checked);
      renderMapping();
    });
  });
  mappingContainer.querySelectorAll(".map-col-toggle").forEach(cb => {
    cb.addEventListener("change", () => {
      const p = cb.dataset.proyek;
      visibleDepts.forEach(d => toggleDeptProyekValue(d, p, cb.checked));
      renderMapping();
    });
  });
  mappingContainer.querySelectorAll("[data-del-proyek]").forEach(btn => {
    btn.addEventListener("click", () => hapusProyek(btn.dataset.delProyek));
  });
  mappingContainer.querySelectorAll(".map-row-all").forEach(btn => {
    btn.addEventListener("click", () => {
      visibleProyeks.forEach(p => toggleDeptProyekValue(btn.dataset.dept, p, true));
      renderMapping();
    });
  });
  mappingContainer.querySelectorAll(".map-row-none").forEach(btn => {
    btn.addEventListener("click", () => {
      visibleProyeks.forEach(p => toggleDeptProyekValue(btn.dataset.dept, p, false));
      renderMapping();
    });
  });
  mappingContainer.querySelectorAll(".map-row-rename").forEach(btn => {
    btn.addEventListener("click", () => renameDepartemen(btn.dataset.dept));
  });
  mappingContainer.querySelectorAll(".map-row-del").forEach(btn => {
    btn.addEventListener("click", () => hapusDepartemen(btn.dataset.dept));
  });

  mappingContainer.scrollTop = prevScrollTop;
  mappingContainer.scrollLeft = prevScrollLeft;
}

function renderAktif(){
  ensureNormalizedSettingsMaps();
  const prevScrollTop = activeContainer.scrollTop || 0;
  const prevScrollLeft = activeContainer.scrollLeft || 0;

  const focusDept = populateDeptFilterSelect("filterAktifDept");
  const allDepts = settings.departemen || [];
  const visibleDepts = focusDept ? allDepts.filter(d => d === focusDept) : allDepts.slice();

  const badge = document.getElementById("aktifSummaryBadge");
  if(badge) badge.textContent = `${allAccountRecords.length} akun • ${allDepts.length} dept`;

  const searchEl = document.getElementById("searchAktifAkun");
  const q = searchEl ? String(searchEl.value || "").trim().toLowerCase() : "";
  const statusFilter = (document.getElementById("filterAktifStatus") || { value: "all" }).value || "all";

  const filteredAkuns = allAccountRecords.filter(acc => {
    if(q){
      const hay = `${acc.nama} ${acc.no_akun || ""} ${acc.tipe_akun || ""} ${acc.kategori || ""}`.toLowerCase();
      if(!hay.includes(q)) return false;
    }
    if(statusFilter === "checked"){
      return visibleDepts.some(d => (settings.dept_akun_map[d] || []).includes(acc.nama));
    }
    if(statusFilter === "unchecked"){
      return visibleDepts.some(d => !(settings.dept_akun_map[d] || []).includes(acc.nama));
    }
    return true;
  });

  if(!allDepts.length || !allAccountRecords.length){
    activeContainer.innerHTML = '<p class="muted" style="padding:18px;text-align:center;">Belum ada data departemen atau akun.</p>';
    return;
  }
  if(!filteredAkuns.length){
    activeContainer.innerHTML = '<p class="muted" style="padding:18px;text-align:center;">Tidak ada nama akun yang cocok dengan filter atau pencarian.</p>';
    return;
  }

  const deptHeadersHtml = visibleDepts.map(dept => {
    const activeSet = new Set(settings.dept_akun_map[dept] || []);
    const checkedVisible = filteredAkuns.filter(a => activeSet.has(a.nama)).length;
    const allCheckedVisible = filteredAkuns.length > 0 && checkedVisible === filteredAkuns.length;
    const totalActiveDept = allAccountRecords.filter(a => activeSet.has(a.nama)).length;
    return `
      <th style="min-width:96px;text-align:center;vertical-align:bottom;">
        <label class="matrix-col-hdr-label" title="Centang / batal semua akun tampil untuk ${escapeHtml(dept)}">
          <input type="checkbox" class="aktif-col-toggle" data-dept="${escapeHtml(dept)}" ${allCheckedVisible ? "checked" : ""}>
          <span style="white-space:normal;max-width:96px;">${escapeHtml(dept)}</span>
          <span class="matrix-col-sub">${totalActiveDept}/${allAccountRecords.length}</span>
        </label>
      </th>
    `;
  }).join("");

  const bodyHtml = filteredAkuns.map((acc, idx) => {
    const deptCellsHtml = visibleDepts.map(dept => {
      const checked = (settings.dept_akun_map[dept] || []).includes(acc.nama) ? "checked" : "";
      return `
        <td style="text-align:center;">
          <input type="checkbox" class="settings-matrix-chk aktif-cell-chk" data-akun-dept="${escapeHtml(dept)}" data-akun="${escapeHtml(acc.nama)}" ${checked} title="${escapeHtml(acc.nama)} di ${escapeHtml(dept)}">
        </td>
      `;
    }).join("");

    const allRowChecked = visibleDepts.length > 0 && visibleDepts.every(d => (settings.dept_akun_map[d] || []).includes(acc.nama));
    return `
      <tr>
        <td class="sticky-col-1" style="width:44px;text-align:center;font-weight:700;">${idx + 1}</td>
        <td class="sticky-col-2" style="min-width:240px;">
          <div style="font-weight:700;color:#0f172a;">${escapeHtml(acc.nama)}</div>
          <div style="display:flex;flex-wrap:wrap;gap:4px;align-items:center;margin-top:2px;">
            ${acc.no_akun ? `<span class="gl-code-badge" style="font-size:.69rem;padding:1px 6px;">${escapeHtml(acc.no_akun)}</span>` : ""}
            ${acc.tipe_akun ? `<span class="muted" style="font-size:.71rem;">${escapeHtml(acc.tipe_akun)}</span>` : ""}
          </div>
        </td>
        ${deptCellsHtml}
        <td style="text-align:center;white-space:nowrap;">
          <button type="button" class="btn btn-outline btn-xs aktif-row-toggle" data-akun="${escapeHtml(acc.nama)}" data-next="${allRowChecked ? "0" : "1"}" title="${allRowChecked ? "Matikan di semua dept tampil" : "Aktifkan di semua dept tampil"}">
            ${allRowChecked ? "❌ Semua" : "✅ Semua"}
          </button>
        </td>
      </tr>
    `;
  }).join("");

  activeContainer.innerHTML = `
    <table id="tabelAktifAkun" class="conv-map-table settings-matrix-table">
      <thead>
        <tr>
          <th class="sticky-col-1" style="width:44px;text-align:center;">No</th>
          <th class="sticky-col-2" style="min-width:240px;text-align:left;">Nama Akun &amp; No. GL</th>
          ${deptHeadersHtml}
          <th style="width:92px;text-align:center;">Baris</th>
        </tr>
      </thead>
      <tbody>${bodyHtml}</tbody>
    </table>
  `;

  activeContainer.querySelectorAll(".aktif-cell-chk").forEach(cb => {
    cb.addEventListener("change", () => {
      toggleDeptAkunValue(cb.dataset.akunDept, cb.dataset.akun, cb.checked);
      renderAktif();
    });
  });
  activeContainer.querySelectorAll(".aktif-col-toggle").forEach(cb => {
    cb.addEventListener("change", () => {
      const d = cb.dataset.dept;
      filteredAkuns.forEach(a => toggleDeptAkunValue(d, a.nama, cb.checked));
      renderAktif();
    });
  });
  activeContainer.querySelectorAll(".aktif-row-toggle").forEach(btn => {
    btn.addEventListener("click", () => {
      const nextChecked = btn.dataset.next === "1";
      visibleDepts.forEach(d => toggleDeptAkunValue(d, btn.dataset.akun, nextChecked));
      renderAktif();
    });
  });

  activeContainer.scrollTop = prevScrollTop;
  activeContainer.scrollLeft = prevScrollLeft;
}

function renderSecurityControls(){
  document.getElementById("adminPasswordEnabled").checked = securityEnabled;
  document.getElementById("securityStatus").textContent = securityEnabled ? "Password admin aktif." : "Password admin tidak aktif.";
  togglePasswordFields();
}

function togglePasswordFields(){
  const enabled = document.getElementById("adminPasswordEnabled").checked;
  const fields = document.getElementById("adminPasswordFields");
  const currentField = document.getElementById("currentPasswordField");
  const newPassword = document.getElementById("newAdminPassword");
  fields.hidden = !enabled && !securityEnabled;
  currentField.hidden = !securityEnabled;
  newPassword.parentElement.hidden = !enabled;
}

function renderKuesionerPeriodControls(){
  const chk = document.getElementById("chkKuesionerClosed");
  const inpMsg = document.getElementById("inputKuesionerClosedMessage");
  if(chk) chk.checked = !!(settings && settings.kuesioner_closed);
  if(inpMsg) inpMsg.value = String((settings && settings.kuesioner_closed_message) || DEFAULT_KUESIONER_CLOSED_MSG);
  previewKuesionerPeriodControls();
}

function previewKuesionerPeriodControls(){
  const chk = document.getElementById("chkKuesionerClosed");
  const inpMsg = document.getElementById("inputKuesionerClosedMessage");
  const badge = document.getElementById("kuesionerPeriodStatusBadge");
  const preview = document.getElementById("kuesionerPeriodPreviewBox");
  const closed = !!(chk && chk.checked);
  const customMsg = (inpMsg && String(inpMsg.value || "").trim()) || DEFAULT_KUESIONER_CLOSED_MSG;
  if(badge){
    badge.textContent = closed ? "🔒 Ditutup (Khusus Admin)" : "🟢 Terbuka";
    badge.style.background = closed ? "#fee2e2" : "#dcfce7";
    badge.style.color = closed ? "#b91c1c" : "#15803d";
  }
  if(preview){
    if(closed){
      const closedTimeStr = (settings && settings.kuesioner_closed && settings.kuesioner_closed_at)
        ? ` (ditutup sejak ${new Date(settings.kuesioner_closed_at).toLocaleString("id-ID")})`
        : "";
      const adminRuleHint = securityEnabled
        ? "Pengisi yang login memakai <b>Password Admin</b> tetap dapat membuka &amp; mengedit kuesioner."
        : "Password Admin saat ini belum diaktifkan di bagian bawah — gunakan password akses admin default atau aktifkan Password Admin agar lebih aman.";
      preview.innerHTML = `<span style="color:#b91c1c;font-weight:700;">🔒 Kuesioner DITUTUP${escapeHtml(closedTimeStr)}</span><br>` +
        `<span style="font-size:.83rem;">Pemberitahuan yang ditampilkan: <i>"${escapeHtml(customMsg)}"</i></span><br>` +
        `<span class="muted" style="font-size:.8rem;">${adminRuleHint}</span>`;
    } else {
      preview.innerHTML = `<span style="color:#15803d;font-weight:700;">🟢 Periode Pengisian TERBUKA</span><br>` +
        `<span class="muted" style="font-size:.82rem;">Semua departemen &amp; proyek dapat mengakses dan mengisi formulir kuesioner seperti biasa.</span>`;
    }
  }
}

async function simpanStatusPeriodeKuesioner(){
  const chk = document.getElementById("chkKuesionerClosed");
  const inpMsg = document.getElementById("inputKuesionerClosedMessage");
  const msgEl = document.getElementById("msgKuesionerPeriod");
  const btn = document.getElementById("btnSaveKuesionerPeriod");
  const nextClosed = !!(chk && chk.checked);
  const nextMsg = (inpMsg && String(inpMsg.value || "").trim()) || DEFAULT_KUESIONER_CLOSED_MSG;
  if(btn) btn.disabled = true;
  try{
    const res = await fetchMutateWithAuth("/api/settings/kuesioner-status", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ closed: nextClosed, message: nextMsg })
    });
    settings.kuesioner_closed = !!res.kuesioner_closed;
    settings.kuesioner_closed_message = res.kuesioner_closed_message || nextMsg;
    settings.kuesioner_closed_at = res.kuesioner_closed_at || "";
    renderKuesionerPeriodControls();
    broadcastSettingsSync("kuesioner-status");
    if(msgEl){
      showMsg(msgEl, settings.kuesioner_closed
        ? "🔒 Periode pengisian kuesioner berhasil DITUTUP (khusus akses Admin)."
        : "🟢 Periode pengisian kuesioner berhasil DIBUKA kembali.", "ok");
    }
  }catch(err){
    if(msgEl) showMsg(msgEl, "❌ Error: " + err.message, "err");
    else alert("Error: " + err.message);
  }finally{
    if(btn) btn.disabled = false;
  }
}

function basicAuthHeader(password){
  const bytes = new TextEncoder().encode("admin:" + password);
  const binary = Array.from(bytes, byte=>String.fromCharCode(byte)).join("");
  return "Basic " + btoa(binary);
}

function simpanPasswordAdmin(){
  const enabled = document.getElementById("adminPasswordEnabled").checked;
  const currentPassword = document.getElementById("currentAdminPassword").value;
  const newPassword = document.getElementById("newAdminPassword").value;
  const status = document.getElementById("securityStatus");
  if(enabled && newPassword.length < 8){
    status.textContent = "Password baru harus memiliki minimal 8 karakter.";
    return;
  }
  const headers = {"Content-Type":"application/json"};
  if(securityEnabled) headers.Authorization = basicAuthHeader(currentPassword);
  fetch("/api/security",{
    method:"POST",
    headers,
    body:JSON.stringify({enabled, password:newPassword})
  })
  .then(async response=>({ok:response.ok, result:await response.json()}))
  .then(({ok, result})=>{
    if(!ok) throw new Error(result.error||"Gagal menyimpan pengaturan password.");
    securityEnabled = result.password_enabled;
    if(enabled && newPassword){
      adminAuthorization = basicAuthHeader(newPassword);
      try{
        if(typeof sessionStorage !== "undefined") sessionStorage.setItem("budget2027_admin_auth", adminAuthorization);
      }catch(_e){}
    } else if(!enabled){
      adminAuthorization = "";
      try{
        if(typeof sessionStorage !== "undefined") sessionStorage.removeItem("budget2027_admin_auth");
      }catch(_e){}
    }
    document.getElementById("currentAdminPassword").value = "";
    document.getElementById("newAdminPassword").value = "";
    renderSecurityControls();
    previewKuesionerPeriodControls();
  })
  .catch(error=>{ status.textContent = error.message; });
}

async function simpanMapping(){
  ensureNormalizedSettingsMaps();
  const msgEl = document.getElementById("msgMapping");
  try{
    await fetchMutateWithAuth("/api/settings",{
      method:"POST",
      headers:{"Content-Type":"application/json"},
      body: JSON.stringify(settings)
    });
    if(msgEl) showMsg(msgEl, "✅ Mapping Departemen ↔ Proyek berhasil disimpan!", "ok");
  }catch(err){
    if(msgEl) showMsg(msgEl, "❌ Error: " + err.message, "err");
    else alert("Error: " + err.message);
  }
}

async function simpanAktif(){
  ensureNormalizedSettingsMaps();
  const msgEl = document.getElementById("msgAktif");
  try{
    await fetchMutateWithAuth("/api/settings",{
      method:"POST",
      headers:{"Content-Type":"application/json"},
      body: JSON.stringify(settings)
    });
    if(msgEl) showMsg(msgEl, "✅ Pilihan nama akun per departemen berhasil disimpan!", "ok");
  }catch(err){
    if(msgEl) showMsg(msgEl, "❌ Error: " + err.message, "err");
    else alert("Error: " + err.message);
  }
}

function pilihSemuaMapping(){
  ensureNormalizedSettingsMaps();
  const focusDept = (document.getElementById("filterMappingDept") || {}).value || "";
  const targetDepts = focusDept ? [focusDept] : (settings.departemen || []);
  targetDepts.forEach(d => {
    settings.dept_proyek_map[d] = [...(settings.proyek || [])];
  });
  renderMapping();
}

function kosongkanSemuaMapping(){
  ensureNormalizedSettingsMaps();
  const focusDept = (document.getElementById("filterMappingDept") || {}).value || "";
  const targetDepts = focusDept ? [focusDept] : (settings.departemen || []);
  targetDepts.forEach(d => {
    settings.dept_proyek_map[d] = [];
  });
  renderMapping();
}

function pilihSemua(){
  ensureNormalizedSettingsMaps();
  const focusDept = (document.getElementById("filterAktifDept") || {}).value || "";
  const targetDepts = focusDept ? [focusDept] : (settings.departemen || []);
  targetDepts.forEach(d => {
    settings.dept_akun_map[d] = [...accountNames];
  });
  renderAktif();
}

function kosongkanSemuaAktif(){
  ensureNormalizedSettingsMaps();
  const focusDept = (document.getElementById("filterAktifDept") || {}).value || "";
  const targetDepts = focusDept ? [focusDept] : (settings.departemen || []);
  targetDepts.forEach(d => {
    settings.dept_akun_map[d] = [];
  });
  renderAktif();
}

function escapeHtml(t){
  return String(t).replace(/[&<>"']/g, c=>({ "&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"})[c]);
}

// Enter key to submit
inputDept.addEventListener("keypress", function(e){
  if(e.key === "Enter") tambahDepartemen();
});
inputProyek.addEventListener("keypress", function(e){
  if(e.key === "Enter") tambahProyek();
});

function renderAssetDepRuleControls(){
  const thrInput = document.getElementById("inputAssetThreshold");
  const yrInput = document.getElementById("inputDepreciationYears");
  if(!thrInput || !yrInput) return;
  const thr = Number(settings.asset_threshold);
  const yr = Number(settings.depreciation_years);
  thrInput.value = Number.isFinite(thr) && thr >= 0 ? thr : 5000000;
  yrInput.value = Number.isFinite(yr) && yr > 0 ? yr : 5;
  updateAssetDepRulePreview();
  thrInput.oninput = updateAssetDepRulePreview;
  yrInput.oninput = updateAssetDepRulePreview;
}

function updateAssetDepRulePreview(){
  const prev = document.getElementById("assetDepRulePreview");
  const thr = Number(document.getElementById("inputAssetThreshold").value) || 0;
  const yr = Math.max(1, Number(document.getElementById("inputDepreciationYears").value) || 5);
  if(prev){
    prev.innerHTML = `Ketentuan saat ini: 1 barang &ge; <b>Rp ${Math.round(thr).toLocaleString("id-ID")}</b> di akun <i>Biaya Peralatan Kerja</i> &amp; <i>Biaya Perlengkapan Kantor</i> = <b>Asset</b> &bull; Depresiasi Bulanan Otomatis = <b>Total Asset &divide; ${yr} Tahun &divide; 12 Bulan</b>`;
  }
}

async function simpanAturanAssetDepresiasi(){
  const msgEl = document.getElementById("msgAssetDep");
  const thr = Number(document.getElementById("inputAssetThreshold").value);
  const yr = Number(document.getElementById("inputDepreciationYears").value);
  if(!Number.isFinite(thr) || thr < 0){
    showMsg(msgEl, "Batas nominal Asset harus angka >= 0.", "err");
    return;
  }
  if(!Number.isFinite(yr) || yr <= 0 || yr > 100){
    showMsg(msgEl, "Umur depresiasi (tahun) harus antara 1 sampai 100.", "err");
    return;
  }
  try{
    const res = await fetchMutateWithAuth("/api/settings/asset-depreciation", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ asset_threshold: thr, depreciation_years: yr })
    });
    settings.asset_threshold = res.asset_threshold;
    settings.depreciation_years = res.depreciation_years;
    updateAssetDepRulePreview();
    showMsg(msgEl, `✅ Pengaturan global disimpan (Batas Asset: Rp ${Math.round(res.asset_threshold).toLocaleString("id-ID")}, Depresiasi: ${res.depreciation_years} tahun).`, "ok");
  }catch(err){
    showMsg(msgEl, "❌ " + err.message, "err");
  }
}
window.simpanAturanAssetDepresiasi = simpanAturanAssetDepresiasi;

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
      alert(`Backup berhasil di-download (${res.backup.summary.submissions_count} kuesioner).`);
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
      alert(`Restore berhasil: ${res.restored_submissions} pengisian kuesioner dipulihkan!`);
      location.reload();
    }catch(err){
      if(errEl) errEl.textContent = "❌ " + err.message;
    }finally{
      if(btnSubmit) btnSubmit.disabled = false;
    }
  }
}

const DEFAULT_SITE_ALIASES_CLIENT = {
  "ut manado": "UT-Manado",
  "manado": "UT-Manado",
  "balikpapan": "Branch Balikpapan",
  "tanjung enim": "Branch Tanjung Enim",
  "ptba tanjung enim": "Branch Tanjung Enim"
};

function getCustomSiteMapEntry(siteName){
  const mapObj = settings && settings.forecast_site_map && typeof settings.forecast_site_map === "object"
    ? settings.forecast_site_map : {};
  const low = String(siteName || "").replace(/\s+/g, " ").trim().toLowerCase();
  const keys = Object.keys(mapObj);
  for(let i = 0; i < keys.length; i++){
    if(keys[i].replace(/\s+/g, " ").trim().toLowerCase() === low){
      return { key: keys[i], val: String(mapObj[keys[i]] || "").trim() };
    }
  }
  return null;
}

function getDefaultProyekForSiteClient(siteName){
  const clean = String(siteName || "").replace(/\s+/g, " ").trim();
  if(!clean) return "";
  const low = clean.toLowerCase();
  const list = settings.proyek || [];
  const exact = list.find(p => String(p || "").trim().toLowerCase() === low);
  if(exact) return exact;
  if(DEFAULT_SITE_ALIASES_CLIENT[low]){
    const tgt = DEFAULT_SITE_ALIASES_CLIENT[low];
    return list.find(p => String(p || "").trim().toLowerCase() === tgt.toLowerCase()) || tgt;
  }
  return "";
}

function resolveEffectiveSiteMapping(siteName){
  const defProj = getDefaultProyekForSiteClient(siteName);
  const customEntry = getCustomSiteMapEntry(siteName);
  if(customEntry){
    if(!customEntry.val || customEntry.val === "__NONE__"){
      return { resolved: "", customVal: "__NONE__", defProj, mode: "custom_unmapped" };
    }
    const canon = (settings.proyek || []).find(p => p.toLowerCase() === customEntry.val.toLowerCase()) || customEntry.val;
    return { resolved: canon, customVal: canon, defProj, mode: "custom" };
  }
  if(defProj){
    return { resolved: defProj, customVal: null, defProj, mode: "auto" };
  }
  return { resolved: "", customVal: null, defProj: "", mode: "unmapped" };
}

function setCustomSiteMappingKey(siteName, targetVal){
  if(!settings.forecast_site_map || typeof settings.forecast_site_map !== "object") settings.forecast_site_map = {};
  const cleanSite = String(siteName || "").replace(/\s+/g, " ").trim();
  if(!cleanSite) return;
  const existing = getCustomSiteMapEntry(cleanSite);
  if(existing && existing.key !== cleanSite) delete settings.forecast_site_map[existing.key];
  const defProj = getDefaultProyekForSiteClient(cleanSite);
  if(!targetVal){
    if(defProj) settings.forecast_site_map[cleanSite] = "__NONE__";
    else delete settings.forecast_site_map[cleanSite];
  } else if(defProj && defProj.toLowerCase() === targetVal.toLowerCase()){
    delete settings.forecast_site_map[cleanSite];
  } else {
    settings.forecast_site_map[cleanSite] = targetVal;
  }
}

function buildCombinedSiteRowList(){
  const byLow = new Map();
  (forecastSitesMeta || []).forEach(m => {
    const s = String(m.site || "").replace(/\s+/g, " ").trim();
    if(s) byLow.set(s.toLowerCase(), { site: s, inForecast: !!m.in_forecast });
  });
  const mapObj = (settings && settings.forecast_site_map) || {};
  Object.keys(mapObj).forEach(k => {
    const s = String(k || "").replace(/\s+/g, " ").trim();
    if(s && !byLow.has(s.toLowerCase())) byLow.set(s.toLowerCase(), { site: s, inForecast: false });
  });
  return Array.from(byLow.values()).sort((a, b) => a.site.localeCompare(b.site, "id-ID")).map(item => {
    const info = resolveEffectiveSiteMapping(item.site);
    return Object.assign({}, item, info);
  });
}

function populateManualProyekDropdown(){
  const sel = document.getElementById("selectManualBudgetProyek");
  if(!sel) return;
  const prev = sel.value;
  const list = settings.proyek || [];
  sel.innerHTML = '<option value="">-- Pilih Proyek Budget --</option>' +
    list.map(p => `<option value="${escapeHtml(p)}">${escapeHtml(p)}</option>`).join("");
  if(prev && list.includes(prev)) sel.value = prev;
}

function renderSiteMapping(){
  const tbody = document.getElementById("tbodyForecastSiteMap");
  const badge = document.getElementById("siteMappingSummaryBadge");
  populateManualProyekDropdown();
  const allRows = buildCombinedSiteRowList();
  const mappedCnt = allRows.filter(r => !!r.resolved).length;
  const customCnt = allRows.filter(r => r.mode === "custom" || r.mode === "custom_unmapped").length;
  if(badge){
    badge.textContent = `${allRows.length} site Forecast • ${mappedCnt} terpetakan • ${customCnt} custom`;
  }
  if(!tbody) return;

  const q = String((document.getElementById("searchSiteMapping") || {}).value || "").trim().toLowerCase();
  const statusF = (document.getElementById("filterSiteMappingStatus") || { value: "all" }).value || "all";

  const filtered = allRows.filter(r => {
    if(q && !`${r.site} ${r.resolved} ${r.defProj}`.toLowerCase().includes(q)) return false;
    if(statusF === "mapped" && !r.resolved) return false;
    if(statusF === "unmapped" && r.resolved) return false;
    if(statusF === "custom" && r.mode !== "custom" && r.mode !== "custom_unmapped") return false;
    return true;
  });

  if(!filtered.length){
    tbody.innerHTML = '<tr><td colspan="5" class="muted" style="text-align:center;padding:18px;">Tidak ada data Site Forecast yang cocok dengan pencarian/filter.</td></tr>';
    return;
  }

  const proyekOpts = settings.proyek || [];
  tbody.innerHTML = filtered.map((r, idx) => {
    const encSite = encodeURIComponent(r.site);
    let statusBadge = '<span class="badge-neutral">Khusus Forecast</span>';
    if(r.mode === "custom"){
      statusBadge = '<span class="badge-profit">✅ Disamakan (Custom)</span>';
    } else if(r.mode === "custom_unmapped"){
      statusBadge = '<span class="badge-loss">⛔ Dipisah Manual</span>';
    } else if(r.mode === "auto"){
      statusBadge = '<span class="badge badge-akun">🤖 Cocok Otomatis</span>';
    }
    const optsHtml = `<option value="">— Khusus Forecast (Tidak Digabung) —</option>` +
      proyekOpts.map(p => `<option value="${escapeHtml(p)}"${r.resolved && r.resolved.toLowerCase() === p.toLowerCase() ? " selected" : ""}>${escapeHtml(p)}</option>`).join("");

    const delBtn = (r.mode === "custom" || r.mode === "custom_unmapped")
      ? `<button class="btn btn-outline btn-xs" type="button" onclick="hapusRuleSiteMapping('${encSite}')" title="Reset ke default otomatis">↺</button>`
      : `<span class="muted" style="font-size:.75rem;">Auto</span>`;

    return `
      <tr>
        <td style="text-align:center;">${idx + 1}</td>
        <td>
          <div style="font-weight:700;color:#0f172a;">${escapeHtml(r.site)}</div>
          ${!r.inForecast ? '<span class="muted" style="font-size:.72rem;">Aturan manual tambahan</span>' : ""}
        </td>
        <td>
          <select class="site-map-select" onchange="onSiteMappingSelectChange('${encSite}', this.value)">
            ${optsHtml}
          </select>
        </td>
        <td style="text-align:center;">${statusBadge}</td>
        <td style="text-align:center;">${delBtn}</td>
      </tr>
    `;
  }).join("");
}

function onSiteMappingSelectChange(encodedSite, targetVal){
  const siteName = decodeURIComponent(encodedSite);
  setCustomSiteMappingKey(siteName, targetVal);
  renderSiteMapping();
}

function hapusRuleSiteMapping(encodedSite){
  const siteName = decodeURIComponent(encodedSite);
  const existing = getCustomSiteMapEntry(siteName);
  if(existing) delete settings.forecast_site_map[existing.key];
  renderSiteMapping();
}

function tambahRuleSiteMappingManual(){
  const inp = document.getElementById("inputManualForecastSite");
  const sel = document.getElementById("selectManualBudgetProyek");
  const msgEl = document.getElementById("msgSiteMapping");
  const siteName = String(inp && inp.value || "").replace(/\s+/g, " ").trim();
  const targetProyek = String(sel && sel.value || "").trim();
  if(!siteName){
    showMsg(msgEl, "Isi Nama Site dari Excel Forecast terlebih dahulu.", "err");
    return;
  }
  if(!targetProyek){
    showMsg(msgEl, "Pilih Nama Proyek Budget tujuan terlebih dahulu.", "err");
    return;
  }
  setCustomSiteMappingKey(siteName, targetProyek);
  if(inp) inp.value = "";
  renderSiteMapping();
  showMsg(msgEl, `Aturan '${siteName}' → '${targetProyek}' ditambahkan. Klik Simpan Penyamaan Site untuk menyimpan permanen.`, "ok");
}

function autoSuggestSiteMapping(){
  const msgEl = document.getElementById("msgSiteMapping");
  const allRows = buildCombinedSiteRowList();
  const proyekList = settings.proyek || [];
  let suggested = 0;

  allRows.forEach(r => {
    if(r.resolved || r.mode === "custom_unmapped") return;
    const sLow = r.site.toLowerCase();
    let cand = "";
    if(sLow === "ho" || sLow.startsWith("ho ")) cand = proyekList.find(p => p.toLowerCase() === "jakarta") || "";
    else if(sLow === "site ba") cand = proyekList.find(p => p.toLowerCase() === "ppa bukit asam") || "";
    else {
      cand = proyekList.find(p => {
        const pLow = p.toLowerCase();
        return sLow.length >= 4 && (pLow.includes(sLow) || sLow.includes(pLow.replace(/^(amm|ppa|branch|ut-)\s*/i, "").trim()));
      }) || "";
    }
    if(cand){
      setCustomSiteMappingKey(r.site, cand);
      suggested++;
    }
  });
  renderSiteMapping();
  if(suggested > 0){
    showMsg(msgEl, `🪄 ${suggested} kemiripan Site → Proyek ditemukan! Tinjau hasil di tabel lalu klik Simpan Penyamaan Site.`, "ok");
  } else {
    showMsg(msgEl, "Tidak ada kemiripan otomatis tambahan yang terdeteksi — Anda dapat memilihnya secara manual di dropdown.", "ok");
  }
}

function resetSiteMappingOverrides(){
  if(!confirm("Hapus semua penyamaan site custom dan kembalikan ke pencocokan otomatis bawaan?")) return;
  settings.forecast_site_map = {};
  renderSiteMapping();
  showMsg(document.getElementById("msgSiteMapping"), "Daftar reset di layar. Klik Simpan Penyamaan Site untuk menerapkan ke database.", "ok");
}

async function simpanSiteMapping(){
  const msgEl = document.getElementById("msgSiteMapping");
  try{
    const res = await fetchMutateWithAuth("/api/settings/forecast-site-map", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ forecast_site_map: settings.forecast_site_map || {} })
    });
    if(res && res.forecast_site_map) settings.forecast_site_map = res.forecast_site_map;
    await reloadSettingsUI();
    showMsg(msgEl, "✅ Penyamaan Nama Site Forecast ↔ Proyek Budget berhasil disimpan permanen!", "ok");
  }catch(err){
    showMsg(msgEl, "❌ Error: " + (err.message || "Gagal menyimpan penyamaan site."), "err");
  }
}

window.renderMapping = renderMapping;
window.renderAktif = renderAktif;
window.renderSiteMapping = renderSiteMapping;
window.onSiteMappingSelectChange = onSiteMappingSelectChange;
window.hapusRuleSiteMapping = hapusRuleSiteMapping;
window.tambahRuleSiteMappingManual = tambahRuleSiteMappingManual;
window.autoSuggestSiteMapping = autoSuggestSiteMapping;
window.resetSiteMappingOverrides = resetSiteMappingOverrides;
window.simpanSiteMapping = simpanSiteMapping;
window.simpanMapping = simpanMapping;
window.pilihSemuaMapping = pilihSemuaMapping;
window.kosongkanSemuaMapping = kosongkanSemuaMapping;
window.simpanAktif = simpanAktif;
window.pilihSemua = pilihSemua;
window.kosongkanSemuaAktif = kosongkanSemuaAktif;
window.bukaModalBackupRestore = bukaModalBackupRestore;
window.tutupModalBackupRestore = tutupModalBackupRestore;
window.switchBackupRestoreTab = switchBackupRestoreTab;
window.toggleBackupRestorePasswordVisibility = toggleBackupRestorePasswordVisibility;
window.handleRestoreFilePreview = handleRestoreFilePreview;
window.eksekusiBackupRestore = eksekusiBackupRestore;
