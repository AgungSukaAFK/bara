let submissions = [];
let catalogItems = [];
let priceHistory = [];
let selectedItem = null;
let lastAuditId = "";
let adminAuthorization = "";
let analisaMatches = [];
let analisaStats = { avg: 0, weighted: 0 };
let autoGroups = [];

function fmtRp(n) {
  return Math.round(Number(n) || 0).toLocaleString("id-ID");
}

function fmtTanggal(iso) {
  if (!iso) return "-";
  const d = new Date(iso);
  return d.toLocaleDateString("id-ID", { day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" });
}

function escapeHtml(t) {
  return String(t || "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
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
  if (adminAuthorization) opts.headers.Authorization = adminAuthorization;
  let response = await fetch(url, opts);
  if (response.status === 401) {
    const password = window.prompt("Masukkan password admin:");
    if (!password) throw new Error("Autentikasi admin diperlukan.");
    adminAuthorization = createAdminAuthorization(password);
    opts.headers.Authorization = adminAuthorization;
    response = await fetch(url, opts);
  }
  const data = await response.json();
  if (!response.ok) {
    const err = new Error(data.error || "Permintaan gagal.");
    err.status = response.status;
    err.data = data;
    throw err;
  }
  return data;
}

async function checkSecurityBanner() {
  try {
    const res = await fetch("/api/security").then(r => r.json());
    document.getElementById("securityWarning").style.display = res.password_enabled ? "none" : "block";
  } catch (e) {
    console.error(e);
  }
}

async function loadAllData() {
  try {
    await checkSecurityBanner();
    const [subs, histResp] = await Promise.all([
      fetchWithAdminAuth("/api/submissions"),
      fetchWithAdminAuth("/api/detail-items/global-price/history")
    ]);
    submissions = Array.isArray(subs) ? subs : [];
    priceHistory = Array.isArray(histResp.history) ? histResp.history : [];
    buildCatalog();
    populateAkunFilter();
    renderKPI();
    renderCatalogTable();
    renderHistoryTable();
    runAutoAnalysis();
  } catch (err) {
    console.error(err);
    document.getElementById("tbodyKatalogHarga").innerHTML = `<tr><td colspan="8" class="err-msg" style="text-align:center;">${escapeHtml(err.message)}</td></tr>`;
  }
}

function buildCatalog() {
  const map = new Map();
  submissions.forEach(sub => {
    (sub.items || []).forEach(it => {
      if (it.skipped || !Array.isArray(it.detail_items)) return;
      it.detail_items.forEach(di => {
        const namaRaw = String(di.nama || "").trim();
        const ketRaw = String(di.keterangan || "").trim();
        const satRaw = String(di.satuan || "").trim();
        if (!namaRaw || !satRaw) return;

        const normNama = namaRaw.toLocaleLowerCase("id-ID");
        const normKet = ketRaw.toLocaleLowerCase("id-ID");
        const normSat = satRaw.toLocaleLowerCase("id-ID");
        const key = [it.akun, normNama, normKet, normSat].join("||");

        if (!map.has(key)) {
          map.set(key, {
            key,
            akun: it.akun,
            nama: namaRaw,
            keterangan: ketRaw,
            satuan: satRaw,
            normNama,
            normKet,
            normSat,
            submissionIds: new Set(),
            prices: new Set(),
            minPrice: Infinity,
            maxPrice: -Infinity,
            totalQty: 0,
            totalBudget: 0,
            rowCount: 0,
            usages: []
          });
        }
        const entry = map.get(key);
        const harga = Number(di.harga) || 0;
        const qty = Number(di.qty) || 0;
        const mult = di.bulan === "setiap_bulan" ? 12 : 1;
        const lineTotal = (Number(di.total) || (qty * harga)) * mult;

        entry.submissionIds.add(sub.id);
        entry.prices.add(harga);
        if (harga < entry.minPrice) entry.minPrice = harga;
        if (harga > entry.maxPrice) entry.maxPrice = harga;
        entry.totalQty += qty * mult;
        entry.totalBudget += lineTotal;
        entry.rowCount += 1;
        entry.usages.push({
          departemen: sub.departemen,
          proyek: sub.proyek || "-",
          nama_pengisi: sub.nama_pengisi || "-",
          bulan: di.bulan || "-",
          qty: qty * mult,
          satuan: satRaw,
          harga: harga,
          total: lineTotal,
          keterangan: ketRaw
        });
      });
    });
  });

  catalogItems = Array.from(map.values()).map(entry => Object.assign({}, entry, {
    submissionCount: entry.submissionIds.size,
    hasDiffPrices: entry.minPrice !== entry.maxPrice
  })).sort((a, b) => b.totalBudget - a.totalBudget);
}

function populateAkunFilter() {
  const akuns = [...new Set(catalogItems.map(x => x.akun))].sort();
  ["filterAkun", "analisaAkun", "autoFilterAkun"].forEach(id => {
    const select = document.getElementById(id);
    if (!select) return;
    const current = select.value;
    select.innerHTML = '<option value="">Semua Akun</option>';
    akuns.forEach(akun => {
      const opt = document.createElement("option");
      opt.value = akun;
      opt.textContent = akun;
      select.appendChild(opt);
    });
    if (akuns.includes(current)) select.value = current;
  });
}

function renderKPI() {
  const diffCount = catalogItems.filter(x => x.hasDiffPrices).length;
  const totalRows = catalogItems.reduce((s, x) => s + x.rowCount, 0);
  const activeHistory = priceHistory.filter(h => !h.undone_at).length;
  document.getElementById("kpiPrices").innerHTML = `
    <div class="box"><div class="v">${catalogItems.length}</div><div class="l">Item Unik</div></div>
    <div class="box"><div class="v" style="color:${diffCount > 0 ? "var(--danger)" : "var(--success)"};">${diffCount}</div><div class="l">Item Harga Berbeda</div></div>
    <div class="box"><div class="v">${totalRows}</div><div class="l">Total Baris Item</div></div>
    <div class="box"><div class="v">${activeHistory}</div><div class="l">Perubahan Harga Aktif</div></div>
  `;
}

function getFilteredCatalog() {
  const q = document.getElementById("searchItem").value.trim().toLocaleLowerCase("id-ID");
  const akunFilter = document.getElementById("filterAkun").value;
  const diffOnly = document.getElementById("filterDiffOnly").checked;
  return catalogItems.filter(item => {
    if (akunFilter && item.akun !== akunFilter) return false;
    if (diffOnly && !item.hasDiffPrices) return false;
    if (q) {
      const hay = [item.akun, item.nama, item.keterangan, item.satuan].join(" ").toLocaleLowerCase("id-ID");
      if (!hay.includes(q)) return false;
    }
    return true;
  });
}

function renderCatalogTable() {
  const list = getFilteredCatalog();
  const tbody = document.getElementById("tbodyKatalogHarga");
  tbody.innerHTML = "";
  if (list.length === 0) {
    tbody.innerHTML = '<tr><td colspan="8" class="muted" style="text-align:center; padding:20px;">Tidak ada item yang sesuai filter.</td></tr>';
    return;
  }
  list.forEach(item => {
    const tr = document.createElement("tr");
    const priceHtml = item.hasDiffPrices
      ? `<span class="badge badge-skip" style="margin-bottom:4px;">Harga Berbeda</span><br>Rp ${fmtRp(item.minPrice)} – Rp ${fmtRp(item.maxPrice)}`
      : `Rp ${fmtRp(item.minPrice)}`;
    tr.innerHTML = `
      <td style="font-weight:600;">${escapeHtml(item.akun)}</td>
      <td>${escapeHtml(item.nama)}</td>
      <td style="color:var(--muted);">${escapeHtml(item.keterangan || "-")}</td>
      <td>${escapeHtml(item.satuan)}</td>
      <td style="text-align:center;">
        <button class="btn btn-outline btn-sm" type="button" title="Klik untuk melihat detail kuesioner pemakai" style="width:100%; line-height:1.3;">
          <strong>${item.submissionCount} kuesioner</strong><br>
          <span style="font-size:.75rem;">(${item.totalQty.toLocaleString("id-ID")} ${escapeHtml(item.satuan)}) 🔍</span>
        </button>
      </td>
      <td style="text-align:right; font-weight:600;">${priceHtml}</td>
      <td style="text-align:right; font-weight:700; color:var(--primary-dark);">Rp ${fmtRp(item.totalBudget)}</td>
      <td style="text-align:center; white-space:nowrap;">
        <button class="btn btn-primary btn-sm btn-ubah" type="button">Ubah</button>
        <button class="btn btn-outline btn-sm btn-mirip" type="button" title="Analisa item yang mirip dengan item ini">Mirip</button>
      </td>
    `;
    tr.querySelector("td:nth-child(5) button").addEventListener("click", () => bukaModalPemakai(item));
    tr.querySelector(".btn-ubah").addEventListener("click", () => bukaModalHarga(item));
    tr.querySelector(".btn-mirip").addEventListener("click", () => {
      const words = item.nama.trim().split(/\s+/).slice(0, 2).join(" ");
      bukaAnalisaMirip(item.akun, words || item.nama, item.satuan);
    });
    tbody.appendChild(tr);
  });
}

function bukaModalPemakai(item) {
  document.getElementById("judulDetailPemakai").textContent = `📋 Detail Pemakai: ${item.nama}`;
  const usages = item.usages || [];
  let html = `
    <div class="price-global-match" style="margin-top:0;">
      <strong>Akun:</strong> ${escapeHtml(item.akun)} &nbsp;|&nbsp;
      <strong>Item:</strong> ${escapeHtml(item.nama)} ${item.keterangan ? `(${escapeHtml(item.keterangan)})` : ""} &nbsp;|&nbsp;
      <strong>Satuan:</strong> ${escapeHtml(item.satuan)} &nbsp;|&nbsp;
      <strong>Total:</strong> ${item.submissionCount} kuesioner (${item.totalQty.toLocaleString("id-ID")} ${escapeHtml(item.satuan)})
    </div>
    <div style="overflow-x:auto;">
      <table style="width:100%; border-collapse:collapse; font-size:.85rem;">
        <thead>
          <tr>
            <th>Departemen</th>
            <th>Proyek</th>
            <th>Pengisi</th>
            <th>Bulan</th>
            <th style="text-align:right;">Qty</th>
            <th style="text-align:right;">Harga Satuan</th>
            <th style="text-align:right;">Total</th>
          </tr>
        </thead>
        <tbody>
  `;
  usages.forEach(u => {
    html += `
      <tr>
        <td style="font-weight:600;">${escapeHtml(u.departemen)}</td>
        <td>${escapeHtml(u.proyek)}</td>
        <td>${escapeHtml(u.nama_pengisi)}</td>
        <td>${escapeHtml(u.bulan)}</td>
        <td style="text-align:right;">${u.qty.toLocaleString("id-ID")} ${escapeHtml(u.satuan)}</td>
        <td style="text-align:right;">Rp ${fmtRp(u.harga)}</td>
        <td style="text-align:right; font-weight:700;">Rp ${fmtRp(u.total)}</td>
      </tr>
    `;
  });
  html += `<tr style="background:#dde7f0; font-weight:700;">
    <td colspan="4">TOTAL</td>
    <td style="text-align:right;">${item.totalQty.toLocaleString("id-ID")} ${escapeHtml(item.satuan)}</td>
    <td></td>
    <td style="text-align:right;">Rp ${fmtRp(item.totalBudget)}</td>
  </tr>`;
  html += `</tbody></table></div>`;
  document.getElementById("bodyDetailPemakai").innerHTML = html;
  document.getElementById("modalDetailPemakai").style.display = "block";
  document.getElementById("modalDetailPemakai").setAttribute("aria-hidden", "false");
}

function tutupModalPemakai() {
  document.getElementById("modalDetailPemakai").style.display = "none";
  document.getElementById("modalDetailPemakai").setAttribute("aria-hidden", "true");
}

// ---------- Analisa Kemiripan Item & Harga Ideal ----------
function normalizeText(s) {
  return String(s || "").toLocaleLowerCase("id-ID").replace(/[^a-z0-9\s]/g, " ").replace(/\s+/g, " ").trim();
}

function getBigrams(str) {
  const s = str.replace(/\s+/g, "");
  const set = new Set();
  for (let i = 0; i < s.length - 1; i++) set.add(s.slice(i, i + 2));
  return set;
}

function computeSimilarity(query, targetName, targetKet) {
  const qNorm = normalizeText(query);
  const tNorm = normalizeText(targetName);
  const fullTarget = normalizeText(targetName + " " + (targetKet || ""));
  if (!qNorm) return 0;
  if (tNorm === qNorm) return 1;
  if (tNorm.includes(qNorm) || qNorm.includes(tNorm)) return 0.9;

  const qCompact = qNorm.replace(/\s+/g, "");
  const tCompact = tNorm.replace(/\s+/g, "");
  if (tCompact.includes(qCompact) || qCompact.includes(tCompact)) return 0.88;

  const qTokens = qNorm.split(" ").filter(Boolean);
  const tTokens = fullTarget.split(" ").filter(Boolean);
  const matchedTokens = qTokens.filter(qt => tTokens.some(tt => tt.includes(qt) || qt.includes(tt)));
  const tokenScore = qTokens.length > 0 ? matchedTokens.length / qTokens.length : 0;

  const b1 = getBigrams(qNorm);
  const b2 = getBigrams(tNorm);
  let intersect = 0;
  b1.forEach(bg => { if (b2.has(bg)) intersect++; });
  const diceScore = (b1.size + b2.size) > 0 ? (2 * intersect) / (b1.size + b2.size) : 0;

  return Math.max(tokenScore * 0.85, diceScore);
}

function populateAnalisaSatuan(selectedAkun, preferredSatuan) {
  const select = document.getElementById("analisaSatuan");
  if (!select) return;
  const current = preferredSatuan !== undefined ? preferredSatuan : select.value;
  const unitsMap = new Map();
  catalogItems
    .filter(it => !selectedAkun || it.akun === selectedAkun)
    .forEach(it => {
      if (it.normSat && !unitsMap.has(it.normSat)) {
        unitsMap.set(it.normSat, it.satuan);
      }
    });
  const units = Array.from(unitsMap.entries()).sort((a, b) => a[1].localeCompare(b[1]));
  select.innerHTML = '<option value="">Semua Satuan</option>';
  units.forEach(([norm, label]) => {
    const opt = document.createElement("option");
    opt.value = norm;
    opt.textContent = label;
    select.appendChild(opt);
  });
  const normCurrent = String(current || "").trim().toLocaleLowerCase("id-ID");
  select.value = unitsMap.has(normCurrent) ? normCurrent : "";
}

function onAnalisaAkunChange() {
  const akun = document.getElementById("analisaAkun").value;
  populateAnalisaSatuan(akun);
  jalankanAnalisaMirip();
}

function bukaAnalisaMirip(defaultAkun, defaultKeyword, defaultSatuan) {
  document.getElementById("analisaAkun").value = defaultAkun || "";
  populateAnalisaSatuan(defaultAkun || "", defaultSatuan || "");
  document.getElementById("analisaKeyword").value = defaultKeyword || "";
  document.getElementById("analisaHargaIdeal").value = "";
  document.getElementById("previewAnalisaMirip").hidden = true;
  document.getElementById("btnApplyAnalisa").disabled = true;
  document.getElementById("statusAnalisaMirip").textContent = "";
  document.getElementById("modalAnalisaMirip").style.display = "block";
  document.getElementById("modalAnalisaMirip").setAttribute("aria-hidden", "false");
  jalankanAnalisaMirip();
}

function tutupAnalisaMirip() {
  document.getElementById("modalAnalisaMirip").style.display = "none";
  document.getElementById("modalAnalisaMirip").setAttribute("aria-hidden", "true");
}

function jalankanAnalisaMirip() {
  const akun = document.getElementById("analisaAkun").value;
  const satuan = document.getElementById("analisaSatuan").value;
  const keyword = document.getElementById("analisaKeyword").value.trim();
  const tbody = document.getElementById("tbodyAnalisaMirip");
  const statBox = document.getElementById("analisaStatBox");
  document.getElementById("previewAnalisaMirip").hidden = true;
  document.getElementById("btnApplyAnalisa").disabled = true;
  document.getElementById("analisaHargaIdeal").value = "";

  if (!keyword && !akun && !satuan) {
    analisaMatches = [];
    tbody.innerHTML = '<tr><td colspan="8" class="muted" style="text-align:center; padding:16px;">Pilih Nama Akun, Satuan, atau ketik Nama Item untuk mulai analisa kemiripan.</td></tr>';
    statBox.hidden = true;
    document.getElementById("btnPakaiAvg").disabled = true;
    document.getElementById("btnPakaiWeighted").disabled = true;
    document.getElementById("btnPreviewAnalisa").disabled = true;
    return;
  }

  analisaMatches = catalogItems
    .filter(item => (!akun || item.akun === akun) && (!satuan || item.normSat === satuan))
    .map(item => {
      const score = keyword ? computeSimilarity(keyword, item.nama, item.keterangan) : 1;
      return { item, score, checked: true };
    })
    .filter(x => !keyword || x.score >= 0.45)
    .sort((a, b) => b.score - a.score || b.item.totalBudget - a.item.totalBudget);

  const checkAll = document.getElementById("analisaCheckAll");
  if (checkAll) checkAll.checked = analisaMatches.length > 0;
  renderAnalisaTable();
  updateAnalisaStats();
}

function renderAnalisaTable() {
  const tbody = document.getElementById("tbodyAnalisaMirip");
  tbody.innerHTML = "";
  if (analisaMatches.length === 0) {
    tbody.innerHTML = '<tr><td colspan="8" class="muted" style="text-align:center; padding:16px;">Tidak ditemukan item yang mirip.</td></tr>';
    return;
  }
  analisaMatches.forEach((m, idx) => {
    const it = m.item;
    const pct = Math.round(m.score * 100);
    const priceText = it.hasDiffPrices
      ? `Rp ${fmtRp(it.minPrice)} – Rp ${fmtRp(it.maxPrice)}`
      : `Rp ${fmtRp(it.minPrice)}`;
    const tr = document.createElement("tr");
    tr.innerHTML = `
      <td style="text-align:center;"><input type="checkbox" ${m.checked ? "checked" : ""}></td>
      <td style="font-weight:600;">${escapeHtml(it.akun)}</td>
      <td>${escapeHtml(it.nama)}</td>
      <td style="color:var(--muted);">${escapeHtml(it.keterangan || "-")}</td>
      <td>${escapeHtml(it.satuan)}</td>
      <td style="text-align:center;"><span class="badge badge-akun">${pct}%</span></td>
      <td style="text-align:center;">${it.submissionCount} kuesioner (${it.totalQty.toLocaleString("id-ID")})</td>
      <td style="text-align:right; font-weight:600;">${priceText}</td>
    `;
    tr.querySelector("input").addEventListener("change", e => {
      analisaMatches[idx].checked = e.target.checked;
      updateAnalisaStats();
      document.getElementById("btnApplyAnalisa").disabled = true;
    });
    tbody.appendChild(tr);
  });
}

function toggleAllAnalisa(checked) {
  analisaMatches.forEach(m => { m.checked = checked; });
  renderAnalisaTable();
  updateAnalisaStats();
  document.getElementById("btnApplyAnalisa").disabled = true;
}

function updateAnalisaStats() {
  const selected = analisaMatches.filter(m => m.checked);
  const statBox = document.getElementById("analisaStatBox");
  const statusEl = document.getElementById("statusAnalisaMirip");
  if (selected.length === 0) {
    statBox.hidden = true;
    document.getElementById("btnPakaiAvg").disabled = true;
    document.getElementById("btnPakaiWeighted").disabled = true;
    document.getElementById("btnPreviewAnalisa").disabled = true;
    statusEl.textContent = "";
    return;
  }

  const unitLabels = new Map();
  selected.forEach(m => {
    if (!unitLabels.has(m.item.normSat)) unitLabels.set(m.item.normSat, m.item.satuan);
  });
  const hasMixedUnits = unitLabels.size > 1;

  let sumPrices = 0;
  let priceCount = 0;
  let totalBudget = 0;
  let totalQty = 0;
  let minP = Infinity;
  let maxP = -Infinity;

  selected.forEach(m => {
    (m.item.usages || []).forEach(u => {
      sumPrices += u.harga;
      priceCount++;
      totalBudget += u.total;
      totalQty += u.qty;
      if (u.harga < minP) minP = u.harga;
      if (u.harga > maxP) maxP = u.harga;
    });
  });

  const avg = priceCount > 0 ? Math.round(sumPrices / priceCount) : 0;
  const weighted = totalQty > 0 ? Math.round(totalBudget / totalQty) : avg;
  analisaStats = { avg, weighted, hasMixedUnits };

  const unitListText = Array.from(unitLabels.values()).join(", ");
  statBox.innerHTML = `
    <div>Item terpilih<strong>${selected.length} variasi</strong></div>
    <div>Satuan terpilih<strong style="color:${hasMixedUnits ? "var(--danger)" : "var(--primary-dark)"};">${escapeHtml(unitListText)}</strong></div>
    <div>Rentang harga<strong>Rp ${fmtRp(minP)} – Rp ${fmtRp(maxP)}</strong></div>
    <div>Rata-Rata Ideal<strong>${hasMixedUnits ? "Satuan campur" : "Rp " + fmtRp(avg)}</strong></div>
    <div>Rata-Rata Tertimbang Qty<strong>${hasMixedUnits ? "Satuan campur" : "Rp " + fmtRp(weighted)}</strong></div>
  `;
  statBox.hidden = false;
  document.getElementById("btnPakaiAvg").disabled = hasMixedUnits;
  document.getElementById("btnPakaiWeighted").disabled = hasMixedUnits;
  document.getElementById("btnPreviewAnalisa").disabled = hasMixedUnits;
  if (hasMixedUnits) {
    document.getElementById("btnApplyAnalisa").disabled = true;
    document.getElementById("previewAnalisaMirip").hidden = true;
    statusEl.innerHTML = `<span class="err-msg">⚠ Perhatian: Item terpilih memiliki satuan berbeda (${escapeHtml(unitListText)}). Pilih satu Satuan pada dropdown atau centang item dengan satuan yang sama agar perhitungan rata-rata ideal akurat.</span>`;
  } else {
    statusEl.textContent = "";
    document.getElementById("analisaHargaIdeal").value = weighted;
  }
}

function pakaiHargaRata(mode) {
  if (analisaStats.hasMixedUnits) return;
  document.getElementById("analisaHargaIdeal").value = mode === "weighted" ? analisaStats.weighted : analisaStats.avg;
  document.getElementById("btnApplyAnalisa").disabled = true;
}

function getSelectedAnalisaTargets() {
  return analisaMatches.filter(m => m.checked).map(m => ({
    akun: m.item.akun,
    nama: m.item.nama,
    keterangan: m.item.keterangan,
    satuan: m.item.satuan
  }));
}

async function previewAnalisaMirip() {
  const targets = getSelectedAnalisaTargets();
  const harga = document.getElementById("analisaHargaIdeal").value;
  const status = document.getElementById("statusAnalisaMirip");
  if (targets.length === 0) {
    status.textContent = "Pilih minimal satu item pada daftar di bawah.";
    return;
  }
  const uniqueUnits = new Set(targets.map(t => String(t.satuan || "").trim().toLocaleLowerCase("id-ID")));
  if (uniqueUnits.size > 1) {
    status.innerHTML = '<span class="err-msg">⚠ Tidak bisa menyeragamkan item dengan satuan yang berbeda sekaligus. Filter satu satuan terlebih dahulu.</span>';
    return;
  }
  if (harga === "" || !Number.isFinite(Number(harga)) || Number(harga) < 0) {
    status.textContent = "Masukkan harga ideal yang valid.";
    return;
  }
  const btn = document.getElementById("btnPreviewAnalisa");
  btn.disabled = true;
  document.getElementById("btnApplyAnalisa").disabled = true;
  status.textContent = "Menghitung pratinjau dampak perubahan...";
  try {
    const result = await fetchWithAdminAuth("/api/detail-items/global-price", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        mode: "preview_batch",
        targets: targets,
        harga: Number(harga)
      })
    });
    const box = document.getElementById("previewAnalisaMirip");
    box.innerHTML = `
      <div>Baris item cocok<strong>${Number(result.matched_items || 0).toLocaleString("id-ID")}</strong></div>
      <div>Kuesioner terdampak<strong>${Number(result.affected_submissions || 0).toLocaleString("id-ID")}</strong></div>
      <div>Total sebelum<strong>Rp ${fmtRp(result.before_total)}</strong></div>
      <div>Total sesudah<strong>Rp ${fmtRp(result.after_total)}</strong></div>
      <div>Selisih<strong>Rp ${fmtRp(result.difference)}</strong></div>
    `;
    box.hidden = false;
    document.getElementById("btnApplyAnalisa").disabled = (result.affected_submissions || 0) === 0;
    status.textContent = result.affected_submissions > 0 ? "Pratinjau siap. Klik Terapkan untuk menyeragamkan harga." : "Semua item terpilih sudah memiliki harga tersebut.";
  } catch (err) {
    status.textContent = err.message;
  } finally {
    btn.disabled = false;
  }
}

async function applyAnalisaMirip() {
  const targets = getSelectedAnalisaTargets();
  const harga = Number(document.getElementById("analisaHargaIdeal").value);
  const keyword = document.getElementById("analisaKeyword").value.trim();
  const btn = document.getElementById("btnApplyAnalisa");
  if (btn.disabled || targets.length === 0) return;
  if (!confirm(`Terapkan harga Rp ${fmtRp(harga)} ke ${targets.length} item mirip pada seluruh kuesioner?`)) return;

  btn.disabled = true;
  const status = document.getElementById("statusAnalisaMirip");
  status.textContent = "Menerapkan harga ideal ke semua item terpilih...";
  try {
    const result = await fetchWithAdminAuth("/api/detail-items/global-price", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        mode: "apply_batch",
        targets: targets,
        harga: harga,
        label_nama: keyword ? `Item mirip "${keyword}" (${targets.length} variasi)` : `${targets.length} item terpilih`,
        label_keterangan: "Analisa & penyeragaman harga ideal"
      })
    });
    status.innerHTML = `<span class="ok-msg">✅ Berhasil menyeragamkan harga pada ${result.affected_submissions} kuesioner (${result.changed_items} baris item).</span>`;
    await loadAllData();
    jalankanAnalisaMirip();
  } catch (err) {
    status.textContent = err.message;
    btn.disabled = false;
  }
}

// ---------- Riwayat & Undo ----------
function renderHistoryTable() {
  const tbody = document.getElementById("tbodyRiwayatHarga");
  tbody.innerHTML = "";
  if (priceHistory.length === 0) {
    tbody.innerHTML = '<tr><td colspan="7" class="muted" style="text-align:center; padding:20px;">Belum ada riwayat perubahan harga global.</td></tr>';
    return;
  }
  priceHistory.forEach(entry => {
    const m = entry.match || {};
    const s = entry.summary || {};
    const diff = Number(s.difference) || 0;
    const isUndone = !!entry.undone_at;
    const tr = document.createElement("tr");
    tr.style.cursor = "pointer";
    tr.title = "Klik untuk melihat detail item yang berubah";
    tr.innerHTML = `
      <td>${fmtTanggal(entry.applied_at || entry.created_at)}</td>
      <td><strong>${escapeHtml(m.nama || "-")}</strong><br><span class="muted" style="font-size:.8rem;">${escapeHtml(m.akun || "-")} ${m.keterangan ? "| " + escapeHtml(m.keterangan) : ""} (${escapeHtml(m.satuan || "-")})</span></td>
      <td style="text-align:right; font-weight:700;">Rp ${fmtRp(s.new_price)}</td>
      <td style="text-align:center;"><span style="color:var(--primary); font-weight:600; text-decoration:underline;">${s.affected_submissions || 0} kuesioner / ${s.matched_items || 0} item 🔍</span></td>
      <td style="text-align:right; color:${diff >= 0 ? "var(--danger)" : "var(--success)"}; font-weight:600;">${diff >= 0 ? "+" : ""}Rp ${fmtRp(diff)}</td>
      <td style="text-align:center;"><span class="badge ${isUndone ? "badge-skip" : "badge-akun"}">${isUndone ? "Dibatalkan" : "Diterapkan"}</span></td>
      <td style="text-align:center; white-space:nowrap;">
        <button class="btn btn-outline btn-sm btn-hist-detail" type="button">Detail</button>
        ${isUndone ? "" : '<button class="btn btn-outline btn-sm btn-hist-undo" type="button">Kembalikan Harga</button>'}
      </td>
    `;
    tr.addEventListener("click", () => bukaDetailRiwayat(entry.id));
    tr.querySelector(".btn-hist-detail").addEventListener("click", e => {
      e.stopPropagation();
      bukaDetailRiwayat(entry.id);
    });
    const undoBtn = tr.querySelector(".btn-hist-undo");
    if (undoBtn) {
      undoBtn.addEventListener("click", e => {
        e.stopPropagation();
        undoFromHistory(entry.id);
      });
    }
    tbody.appendChild(tr);
  });
}

async function bukaDetailRiwayat(auditId) {
  const body = document.getElementById("bodyDetailRiwayat");
  const undoBtn = document.getElementById("btnUndoDetailRiwayat");
  undoBtn.hidden = true;
  undoBtn.onclick = null;
  body.innerHTML = '<p class="muted" style="padding:20px; text-align:center;">Memuat detail perubahan harga...</p>';
  document.getElementById("modalDetailRiwayat").style.display = "block";
  document.getElementById("modalDetailRiwayat").setAttribute("aria-hidden", "false");

  try {
    const data = await fetchWithAdminAuth("/api/detail-items/global-price/history?id=" + encodeURIComponent(auditId));
    const m = data.match || {};
    const s = data.summary || {};
    const changes = Array.isArray(data.changes) ? data.changes : [];
    const diff = Number(s.difference) || 0;
    const isUndone = !!data.undone_at;

    document.getElementById("judulDetailRiwayat").textContent = `🕒 Detail Riwayat: ${m.nama || "-"}`;
    let html = `
      <div class="price-global-match" style="margin-top:0;">
        <strong>Waktu:</strong> ${fmtTanggal(data.applied_at || data.created_at)} &nbsp;|&nbsp;
        <strong>Akun:</strong> ${escapeHtml(m.akun || "-")} &nbsp;|&nbsp;
        <strong>Status:</strong> ${isUndone ? "Dibatalkan pada " + fmtTanggal(data.undone_at) : "Diterapkan"}
        <div class="price-global-summary" style="margin-top:10px;">
          <div>Harga Baru<strong>Rp ${fmtRp(s.new_price)}</strong></div>
          <div>Total Sebelum<strong>Rp ${fmtRp(s.before_total)}</strong></div>
          <div>Total Sesudah<strong>Rp ${fmtRp(s.after_total)}</strong></div>
          <div>Selisih<strong>${diff >= 0 ? "+" : ""}Rp ${fmtRp(diff)}</strong></div>
        </div>
      </div>
      <div style="overflow-x:auto;">
        <table style="width:100%; border-collapse:collapse; font-size:.84rem;">
          <thead>
            <tr>
              <th>Departemen</th>
              <th>Proyek</th>
              <th>Nama Item</th>
              <th>Keterangan</th>
              <th>Bulan</th>
              <th style="text-align:right;">Qty</th>
              <th style="text-align:right;">Harga Lama</th>
              <th style="text-align:right;">Total Lama</th>
              <th style="text-align:right;">Harga Baru</th>
              <th style="text-align:right;">Total Baru</th>
              <th style="text-align:right;">Selisih</th>
            </tr>
          </thead>
          <tbody>
    `;
    if (changes.length === 0) {
      html += '<tr><td colspan="11" class="muted" style="text-align:center; padding:16px;">Tidak ada rincian item berubah.</td></tr>';
    } else {
      let sumQty = 0;
      let sumOldTotal = 0;
      let sumNewTotal = 0;
      let sumDiff = 0;
      changes.forEach(c => {
        const qtyVal = Number(c.qty || 0);
        const oldTotal = Number(c.old_total || 0);
        const newTotal = Number(c.new_total || 0);
        const d = Number(c.diff_total) || 0;
        sumQty += qtyVal;
        sumOldTotal += oldTotal;
        sumNewTotal += newTotal;
        sumDiff += d;
        html += `
          <tr>
            <td style="font-weight:600;">${escapeHtml(c.departemen)}</td>
            <td>${escapeHtml(c.proyek)}</td>
            <td>${escapeHtml(c.nama)}</td>
            <td style="color:var(--muted);">${escapeHtml(c.keterangan || "-")}</td>
            <td>${escapeHtml(c.bulan)}</td>
            <td style="text-align:right;">${qtyVal.toLocaleString("id-ID")} ${escapeHtml(c.satuan)}</td>
            <td style="text-align:right;">Rp ${fmtRp(c.old_price)}</td>
            <td style="text-align:right;">Rp ${fmtRp(oldTotal)}</td>
            <td style="text-align:right; font-weight:700;">Rp ${fmtRp(c.new_price)}</td>
            <td style="text-align:right; font-weight:700;">Rp ${fmtRp(newTotal)}</td>
            <td style="text-align:right; font-weight:600; color:${d >= 0 ? "var(--danger)" : "var(--success)"};">${d >= 0 ? "+" : ""}Rp ${fmtRp(d)}</td>
          </tr>
        `;
      });
      html += `
        <tr style="background:#dde7f0; font-weight:700;">
          <td colspan="5">TOTAL</td>
          <td style="text-align:right;">${sumQty.toLocaleString("id-ID")}</td>
          <td></td>
          <td style="text-align:right;">Rp ${fmtRp(sumOldTotal)}</td>
          <td></td>
          <td style="text-align:right;">Rp ${fmtRp(sumNewTotal)}</td>
          <td style="text-align:right; color:${sumDiff >= 0 ? "var(--danger)" : "var(--success)"};">${sumDiff >= 0 ? "+" : ""}Rp ${fmtRp(sumDiff)}</td>
        </tr>
      `;
    }
    html += `</tbody></table></div>`;
    body.innerHTML = html;

    if (!isUndone) {
      undoBtn.hidden = false;
      undoBtn.onclick = async () => {
        tutupDetailRiwayat();
        await undoFromHistory(data.id);
      };
    }
  } catch (err) {
    body.innerHTML = `<p class="err-msg" style="padding:20px; text-align:center;">${escapeHtml(err.message)}</p>`;
  }
}

function tutupDetailRiwayat() {
  document.getElementById("modalDetailRiwayat").style.display = "none";
  document.getElementById("modalDetailRiwayat").setAttribute("aria-hidden", "true");
}

function bukaModalHarga(item) {
  selectedItem = item;
  lastAuditId = "";
  document.getElementById("identitasHargaGlobal").textContent = [item.akun, item.nama, item.keterangan, item.satuan].filter(Boolean).join(" | ");
  document.getElementById("inputHargaGlobal").value = item.maxPrice >= 0 ? item.maxPrice : 0;
  document.getElementById("statusHargaGlobal").textContent = "Klik Hitung Pratinjau untuk melihat dampak perubahan ke semua kuesioner.";
  document.getElementById("ringkasanHargaGlobal").hidden = true;
  document.getElementById("btnApplyHargaGlobal").disabled = true;
  document.getElementById("btnUndoHargaGlobal").hidden = true;
  document.getElementById("modalHargaGlobal").style.display = "block";
  document.getElementById("modalHargaGlobal").setAttribute("aria-hidden", "false");
}

function tutupModalHarga() {
  document.getElementById("modalHargaGlobal").style.display = "none";
  document.getElementById("modalHargaGlobal").setAttribute("aria-hidden", "true");
  selectedItem = null;
}

function renderGlobalPricePreview(result) {
  const summary = document.getElementById("ringkasanHargaGlobal");
  summary.innerHTML = `
    <div>Item cocok<strong>${Number(result.matched_items || 0).toLocaleString("id-ID")}</strong></div>
    <div>Submission terdampak<strong>${Number(result.affected_submissions || 0).toLocaleString("id-ID")}</strong></div>
    <div>Total sebelum<strong>Rp ${fmtRp(result.before_total)}</strong></div>
    <div>Total sesudah<strong>Rp ${fmtRp(result.after_total)}</strong></div>
    <div>Perubahan<strong>Rp ${fmtRp(result.difference)}</strong></div>`;
  summary.hidden = false;
  document.getElementById("btnApplyHargaGlobal").disabled = (result.affected_submissions || 0) === 0;
}

async function previewHargaGlobal() {
  if (!selectedItem) return;
  const status = document.getElementById("statusHargaGlobal");
  const button = document.getElementById("btnPreviewHargaGlobal");
  const harga = document.getElementById("inputHargaGlobal").value;
  if (harga === "" || !Number.isFinite(Number(harga)) || Number(harga) < 0) {
    status.textContent = "Masukkan harga baru yang valid.";
    return;
  }
  button.disabled = true;
  document.getElementById("btnApplyHargaGlobal").disabled = true;
  status.textContent = "Menghitung dampak perubahan...";
  try {
    const result = await fetchWithAdminAuth("/api/detail-items/global-price", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        mode: "preview",
        akun: selectedItem.akun,
        nama: selectedItem.nama,
        keterangan: selectedItem.keterangan,
        satuan: selectedItem.satuan,
        harga: Number(harga)
      })
    });
    renderGlobalPricePreview(result);
    status.textContent = result.affected_submissions > 0 ? "Periksa dampak di atas sebelum menerapkan." : "Tidak ada harga berbeda yang perlu diperbarui.";
  } catch (err) {
    status.textContent = err.message;
  } finally {
    button.disabled = false;
  }
}

async function applyHargaGlobal() {
  if (!selectedItem) return;
  const button = document.getElementById("btnApplyHargaGlobal");
  if (button.disabled || !confirm("Terapkan harga baru ke semua item cocok pada seluruh kuesioner tersimpan?")) return;
  button.disabled = true;
  const status = document.getElementById("statusHargaGlobal");
  status.textContent = "Menerapkan harga ke semua submission...";
  try {
    const harga = Number(document.getElementById("inputHargaGlobal").value);
    const result = await fetchWithAdminAuth("/api/detail-items/global-price", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        mode: "apply",
        akun: selectedItem.akun,
        nama: selectedItem.nama,
        keterangan: selectedItem.keterangan,
        satuan: selectedItem.satuan,
        harga: harga
      })
    });
    lastAuditId = result.audit_id || "";
    status.textContent = result.unchanged ? "Tidak ada perubahan harga." : "Harga global berhasil diterapkan.";
    document.getElementById("btnUndoHargaGlobal").hidden = !lastAuditId;
    renderGlobalPricePreview(result);
    document.getElementById("btnApplyHargaGlobal").disabled = true;
    await loadAllData();
  } catch (err) {
    status.textContent = err.message;
    button.disabled = false;
  }
}

async function undoHargaGlobalModal() {
  if (!lastAuditId) return;
  const status = document.getElementById("statusHargaGlobal");
  status.textContent = "Memulihkan harga sebelumnya...";
  try {
    const result = await fetchWithAdminAuth("/api/detail-items/global-price", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ mode: "undo", audit_id: lastAuditId })
    });
    lastAuditId = "";
    document.getElementById("btnUndoHargaGlobal").hidden = true;
    status.textContent = `Harga sebelumnya dipulihkan pada ${result.restored_submissions} submission.`;
    await loadAllData();
  } catch (err) {
    status.textContent = err.message;
  }
}

async function undoFromHistory(auditId) {
  if (!confirm("Kembalikan harga item pada perubahan ini ke harga semula?")) return;
  const statusEl = document.getElementById("statusRiwayat");
  statusEl.textContent = "Memulihkan harga semula...";
  try {
    const result = await fetchWithAdminAuth("/api/detail-items/global-price", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ mode: "undo", audit_id: auditId })
    });
    statusEl.innerHTML = `<span class="ok-msg">✅ Harga semula berhasil dipulihkan pada ${result.restored_submissions} submission.</span>`;
    await loadAllData();
  } catch (err) {
    if (err.status === 409 && err.data && err.data.can_force) {
      if (confirm(err.message)) {
        try {
          const forced = await fetchWithAdminAuth("/api/detail-items/global-price", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ mode: "undo", audit_id: auditId, force: true })
          });
          statusEl.innerHTML = `<span class="ok-msg">✅ Harga item terkait berhasil dikembalikan ke harga semula pada ${forced.restored_submissions} submission.</span>`;
          await loadAllData();
          return;
        } catch (forceErr) {
          statusEl.innerHTML = `<span class="err-msg">❌ ${escapeHtml(forceErr.message)}</span>`;
          return;
        }
      }
    }
    statusEl.innerHTML = `<span class="err-msg">❌ ${escapeHtml(err.message)}</span>`;
  }
}

// ---------- Analisa Otomatis Kemiripan Item & Rekomendasi Harga Ideal ----------
function extractBaseStem(nama) {
  let s = normalizeText(nama);
  s = s
    .replace(/\b[a-z]{1,2}\s*\d{3,4}\s*[a-z]{1,3}\b/g, " ")
    .replace(/\b[a-z]{1,2}\s*\d{4}\b/g, " ")
    .replace(/\b(?:no|unit|kode)\s+\d+\b/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  return s || normalizeText(nama);
}

function buildAutoAnalysisClusters() {
  const buckets = new Map();
  catalogItems.forEach(item => {
    const bKey = item.akun + "||" + item.normSat;
    if (!buckets.has(bKey)) buckets.set(bKey, []);
    buckets.get(bKey).push(item);
  });

  const clusters = [];
  buckets.forEach(items => {
    const entries = items.map(item => {
      const stem = extractBaseStem(item.nama);
      return { item, stem, tokens: stem.split(" ").filter(Boolean) };
    });

    const groups = [];
    entries.forEach(entry => {
      let targetGroup = null;
      for (const g of groups) {
        const rep = g.entries[0];
        if (entry.stem === rep.stem && entry.stem.length >= 3) {
          targetGroup = g;
          break;
        }
        if (entry.tokens[0] && rep.tokens[0] && entry.tokens[0] === rep.tokens[0]) {
          const sim = computeSimilarity(rep.stem, entry.stem, "");
          if (sim >= 0.7) {
            targetGroup = g;
            break;
          }
        }
      }
      if (targetGroup) {
        targetGroup.entries.push(entry);
      } else {
        groups.push({ entries: [entry] });
      }
    });

    groups.forEach((g, idx) => {
      const hasMultiVariations = g.entries.length > 1;
      const singleHasDiff = g.entries.length === 1 && g.entries[0].item.hasDiffPrices;
      if (!hasMultiVariations && !singleHasDiff) return;

      const labelSource = g.entries.slice().sort((a, b) => a.stem.length - b.stem.length)[0].stem;
      const groupObj = {
        id: g.entries[0].item.akun + "||" + g.entries[0].item.normSat + "||" + idx + "||" + labelSource,
        akun: g.entries[0].item.akun,
        satuan: g.entries[0].item.satuan,
        normSat: g.entries[0].item.normSat,
        label: labelSource.toUpperCase(),
        members: g.entries.map(e => ({ item: e.item, checked: true })),
        customPrice: null,
        preview: null,
        statusMsg: ""
      };
      recomputeGroupStats(groupObj);
      clusters.push(groupObj);
    });
  });

  return clusters.sort((a, b) => {
    if (a.hasDiffPrices !== b.hasDiffPrices) return a.hasDiffPrices ? -1 : 1;
    return Math.abs(b.maxPrice - b.minPrice) - Math.abs(a.maxPrice - a.minPrice) || b.currentBudget - a.currentBudget;
  });
}

function recomputeGroupStats(group) {
  const active = group.members.filter(m => m.checked);
  const subIds = new Set();
  let sumPrices = 0;
  let priceCount = 0;
  let totalQty = 0;
  let currentBudget = 0;
  let minP = Infinity;
  let maxP = -Infinity;

  active.forEach(m => {
    (m.item.submissionIds || []).forEach(id => subIds.add(id));
    (m.item.usages || []).forEach(u => {
      sumPrices += u.harga;
      priceCount++;
      totalQty += u.qty;
      currentBudget += u.total;
      if (u.harga < minP) minP = u.harga;
      if (u.harga > maxP) maxP = u.harga;
    });
  });

  const avg = priceCount > 0 ? Math.round(sumPrices / priceCount) : 0;
  const weighted = totalQty > 0 ? Math.round(currentBudget / totalQty) : avg;
  const mode = document.getElementById("autoPriceMode") ? document.getElementById("autoPriceMode").value : "weighted";
  const autoPrice = mode === "avg" ? avg : (mode === "min" ? (minP === Infinity ? 0 : minP) : weighted);

  group.activeCount = active.length;
  group.submissionCount = subIds.size;
  group.totalQty = totalQty;
  group.currentBudget = currentBudget;
  group.minPrice = minP === Infinity ? 0 : minP;
  group.maxPrice = maxP === -Infinity ? 0 : maxP;
  group.hasDiffPrices = active.length > 0 && group.minPrice !== group.maxPrice;
  group.avg = avg;
  group.weighted = weighted;
  if (group.customPrice === null) {
    group.idealPrice = autoPrice;
  } else {
    group.idealPrice = group.customPrice;
  }
  group.idealBudget = totalQty * group.idealPrice;
  group.diffBudget = group.idealBudget - currentBudget;
}

function runAutoAnalysis() {
  autoGroups = buildAutoAnalysisClusters();
  renderAutoAnalysis();
}

function onAutoPriceModeChange() {
  autoGroups.forEach(g => {
    g.customPrice = null;
    g.preview = null;
    recomputeGroupStats(g);
  });
  renderAutoAnalysis();
}

function getFilteredAutoGroups() {
  const akun = document.getElementById("autoFilterAkun").value;
  const diffOnly = document.getElementById("autoDiffOnly").checked;
  return autoGroups.filter(g => {
    if (akun && g.akun !== akun) return false;
    if (diffOnly && !g.hasDiffPrices) return false;
    return true;
  });
}

function renderAutoAnalysis() {
  const diffGroups = autoGroups.filter(g => g.hasDiffPrices);
  const totalDiffImpact = diffGroups.reduce((s, g) => s + g.diffBudget, 0);
  const totalVariations = diffGroups.reduce((s, g) => s + g.members.length, 0);

  document.getElementById("kpiAutoAnalisa").innerHTML = `
    <div class="box"><div class="v">${autoGroups.length}</div><div class="l">Total Grup Mirip</div></div>
    <div class="box"><div class="v" style="color:${diffGroups.length > 0 ? "var(--danger)" : "var(--success)"};">${diffGroups.length}</div><div class="l">Grup Beda Harga</div></div>
    <div class="box"><div class="v">${totalVariations}</div><div class="l">Item Terdeteksi</div></div>
    <div class="box"><div class="v" style="color:${totalDiffImpact < 0 ? "var(--success)" : "var(--primary-dark)"};">${totalDiffImpact >= 0 ? "+" : ""}Rp ${fmtRp(totalDiffImpact)}</div><div class="l">Estimasi Selisih Total</div></div>
  `;

  document.getElementById("btnApplyAllAuto").disabled = diffGroups.length === 0;

  const list = getFilteredAutoGroups();
  const container = document.getElementById("autoAnalysisContainer");
  container.innerHTML = "";

  if (list.length === 0) {
    container.innerHTML = `<div class="muted" style="text-align:center; padding:24px; border:1px dashed var(--border); border-radius:10px;">${
      autoGroups.length === 0
        ? "Belum ditemukan kelompok item mirip pada data saat ini."
        : "Semua kelompok item mirip pada filter ini sudah memiliki harga yang seragam ✅"
    }</div>`;
    return;
  }

  list.forEach(group => {
    const spreadPct = group.minPrice > 0 ? Math.round(((group.maxPrice - group.minPrice) / group.minPrice) * 100) : 0;
    const card = document.createElement("div");
    card.style.cssText = "border:1px solid var(--border); border-radius:10px; padding:14px; background:#fff;";

    card.innerHTML = `
      <div style="display:flex; flex-wrap:wrap; justify-content:space-between; align-items:flex-start; gap:8px;">
        <div>
          <strong style="color:var(--primary-dark); font-size:1rem;">${escapeHtml(group.label)}</strong>
          <span class="badge badge-akun" style="margin-left:6px;">${escapeHtml(group.akun)}</span>
          <span class="badge" style="background:#475569; margin-left:4px;">Satuan: ${escapeHtml(group.satuan)}</span>
          ${group.hasDiffPrices
            ? `<span class="badge badge-skip" style="margin-left:4px;">Beda Harga ${spreadPct > 0 ? "(" + spreadPct + "%)" : ""}</span>`
            : `<span class="badge" style="background:var(--success); margin-left:4px;">Seragam</span>`}
          <div class="muted" style="font-size:.82rem; margin-top:4px;">
            ${group.activeCount}/${group.members.length} variasi dipilih &bull;
            ${group.submissionCount} kuesioner &bull;
            Total ${group.totalQty.toLocaleString("id-ID")} ${escapeHtml(group.satuan)} &bull;
            Rentang: <b>Rp ${fmtRp(group.minPrice)} – Rp ${fmtRp(group.maxPrice)}</b>
          </div>
        </div>
        <div style="text-align:right; font-size:.82rem;">
          <div>Rata-rata biasa: <b>Rp ${fmtRp(group.avg)}</b></div>
          <div>Rata-rata tertimbang: <b>Rp ${fmtRp(group.weighted)}</b></div>
        </div>
      </div>

      <div style="margin-top:10px; overflow-x:auto;">
        <table style="width:100%; border-collapse:collapse; font-size:.82rem;">
          <thead>
            <tr style="background:#f8fafc;">
              <th style="width:36px; text-align:center;">Pilih</th>
              <th>Nama Item</th>
              <th>Keterangan</th>
              <th style="text-align:center;">Dipakai</th>
              <th style="text-align:right;">Harga Satuan</th>
              <th style="text-align:right;">Harga Total</th>
            </tr>
          </thead>
          <tbody>
            ${group.members.map((m, mIdx) => {
              const it = m.item;
              const pText = it.hasDiffPrices ? `Rp ${fmtRp(it.minPrice)} – Rp ${fmtRp(it.maxPrice)}` : `Rp ${fmtRp(it.minPrice)}`;
              return `<tr>
                <td style="text-align:center;"><input type="checkbox" data-midx="${mIdx}" ${m.checked ? "checked" : ""}></td>
                <td>${escapeHtml(it.nama)}</td>
                <td style="color:var(--muted);">${escapeHtml(it.keterangan || "-")}</td>
                <td style="text-align:center;">${it.submissionCount} kuesioner (${it.totalQty.toLocaleString("id-ID")} ${escapeHtml(it.satuan)})</td>
                <td style="text-align:right; font-weight:600;">${pText}</td>
                <td style="text-align:right; font-weight:700; color:var(--primary-dark);">Rp ${fmtRp(it.totalBudget)}</td>
              </tr>`;
            }).join("")}
            <tr style="background:#f1f5f9; font-weight:700;">
              <td colspan="3">Total Terpilih</td>
              <td style="text-align:center;">${group.totalQty.toLocaleString("id-ID")} ${escapeHtml(group.satuan)}</td>
              <td></td>
              <td style="text-align:right; color:var(--primary-dark);">Rp ${fmtRp(group.currentBudget)}</td>
            </tr>
          </tbody>
        </table>
      </div>

      <div style="display:flex; flex-wrap:wrap; align-items:center; justify-content:space-between; gap:10px; margin-top:12px; padding-top:10px; border-top:1px solid var(--border);">
        <div style="display:flex; flex-wrap:wrap; align-items:center; gap:8px;">
          <label style="font-size:.85rem; font-weight:700;">Harga Ideal (Rp):</label>
          <input type="number" min="0" step="1000" class="auto-price-input" value="${group.idealPrice}" style="width:160px; padding:6px 10px; border:1px solid var(--border); border-radius:8px;">
          <button class="btn btn-outline btn-sm btn-use-weighted" type="button">Tertimbang (Rp ${fmtRp(group.weighted)})</button>
          <button class="btn btn-outline btn-sm btn-use-avg" type="button">Rata-Rata (Rp ${fmtRp(group.avg)})</button>
        </div>
        <div style="display:flex; gap:8px; flex-wrap:wrap;">
          <button class="btn btn-outline btn-sm btn-auto-preview" type="button">Hitung Pratinjau</button>
          <button class="btn btn-danger btn-sm btn-auto-apply" type="button" ${group.activeCount === 0 ? "disabled" : ""}>Terapkan Grup Ini</button>
        </div>
      </div>

      <div class="auto-group-status muted" style="margin-top:8px; font-size:.82rem;">${group.statusMsg ? escapeHtml(group.statusMsg) : ""}</div>
      ${group.preview ? `
        <div class="price-global-summary" style="margin-top:8px;">
          <div>Item cocok<strong>${Number(group.preview.matched_items || 0).toLocaleString("id-ID")}</strong></div>
          <div>Kuesioner terdampak<strong>${Number(group.preview.affected_submissions || 0).toLocaleString("id-ID")}</strong></div>
          <div>Total sebelum<strong>Rp ${fmtRp(group.preview.before_total)}</strong></div>
          <div>Total sesudah<strong>Rp ${fmtRp(group.preview.after_total)}</strong></div>
          <div>Selisih<strong>Rp ${fmtRp(group.preview.difference)}</strong></div>
        </div>` : ""}
    `;

    card.querySelectorAll("input[data-midx]").forEach(cb => {
      cb.addEventListener("change", e => {
        const idx = Number(cb.dataset.midx);
        group.members[idx].checked = e.target.checked;
        group.preview = null;
        recomputeGroupStats(group);
        renderAutoAnalysis();
      });
    });

    const priceInput = card.querySelector(".auto-price-input");
    priceInput.addEventListener("input", () => {
      group.customPrice = Number(priceInput.value) || 0;
      group.preview = null;
      recomputeGroupStats(group);
    });

    card.querySelector(".btn-use-weighted").addEventListener("click", () => {
      group.customPrice = group.weighted;
      group.preview = null;
      recomputeGroupStats(group);
      renderAutoAnalysis();
    });
    card.querySelector(".btn-use-avg").addEventListener("click", () => {
      group.customPrice = group.avg;
      group.preview = null;
      recomputeGroupStats(group);
      renderAutoAnalysis();
    });
    card.querySelector(".btn-auto-preview").addEventListener("click", () => previewAutoGroup(group));
    card.querySelector(".btn-auto-apply").addEventListener("click", () => applyAutoGroup(group));

    container.appendChild(card);
  });
}

function getGroupTargets(group) {
  return group.members.filter(m => m.checked).map(m => ({
    akun: m.item.akun,
    nama: m.item.nama,
    keterangan: m.item.keterangan,
    satuan: m.item.satuan
  }));
}

async function previewAutoGroup(group) {
  const targets = getGroupTargets(group);
  if (targets.length === 0) {
    group.statusMsg = "Pilih minimal satu item pada grup ini.";
    renderAutoAnalysis();
    return;
  }
  try {
    group.statusMsg = "Menghitung pratinjau...";
    renderAutoAnalysis();
    const res = await fetchWithAdminAuth("/api/detail-items/global-price", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        mode: "preview_batch",
        targets,
        harga: Number(group.idealPrice)
      })
    });
    group.preview = res;
    group.statusMsg = res.affected_submissions > 0
      ? `Pratinjau siap: ${res.affected_submissions} kuesioner akan diperbarui ke Rp ${fmtRp(group.idealPrice)}/${group.satuan}.`
      : "Semua item pada grup ini sudah memiliki harga tersebut.";
    renderAutoAnalysis();
  } catch (err) {
    group.statusMsg = "Error: " + err.message;
    renderAutoAnalysis();
  }
}

async function applyAutoGroup(group) {
  const targets = getGroupTargets(group);
  const harga = Number(group.idealPrice);
  if (targets.length === 0 || !Number.isFinite(harga) || harga < 0) return;
  if (!confirm(`Seragamkan ${targets.length} item mirip "${group.label}" (${group.satuan}) menjadi Rp ${fmtRp(harga)}?`)) return;

  const statusEl = document.getElementById("statusAutoAnalisa");
  statusEl.textContent = `Menerapkan harga ideal untuk "${group.label}"...`;
  try {
    const res = await fetchWithAdminAuth("/api/detail-items/global-price", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        mode: "apply_batch",
        targets,
        harga,
        label_nama: `Analisa Otomatis: ${group.label} (${targets.length} variasi)`,
        label_keterangan: `Seragamkan ${group.satuan}`
      })
    });
    statusEl.innerHTML = `<span class="ok-msg">✅ Grup "${escapeHtml(group.label)}" diseragamkan ke Rp ${fmtRp(harga)}/${escapeHtml(group.satuan)} (${res.affected_submissions || 0} kuesioner diperbarui).</span>`;
    await loadAllData();
  } catch (err) {
    statusEl.innerHTML = `<span class="err-msg">❌ ${escapeHtml(err.message)}</span>`;
  }
}

async function applyAllAutoGroups() {
  const targetGroups = getFilteredAutoGroups().filter(g => g.hasDiffPrices && g.members.some(m => m.checked));
  if (targetGroups.length === 0) return;
  if (!confirm(`Terapkan harga ideal rata-rata ke ${targetGroups.length} grup item yang berbeda harga? Setiap grup tercatat terpisah di riwayat sehingga bisa dikembalikan satu per satu.`)) return;

  const btn = document.getElementById("btnApplyAllAuto");
  const statusEl = document.getElementById("statusAutoAnalisa");
  btn.disabled = true;
  let updatedGroups = 0;
  let totalChangedRows = 0;
  try {
    for (let i = 0; i < targetGroups.length; i++) {
      const g = targetGroups[i];
      const targets = getGroupTargets(g);
      if (targets.length === 0) continue;
      statusEl.textContent = `Memproses grup ${i + 1} dari ${targetGroups.length}: ${g.label}...`;
      const res = await fetchWithAdminAuth("/api/detail-items/global-price", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          mode: "apply_batch",
          targets,
          harga: Number(g.idealPrice),
          label_nama: `Analisa Otomatis: ${g.label} (${targets.length} variasi)`,
          label_keterangan: `Seragamkan ${g.satuan}`
        })
      });
      if (!res.unchanged && res.changed_items > 0) {
        updatedGroups++;
        totalChangedRows += res.changed_items;
      }
    }
    statusEl.innerHTML = `<span class="ok-msg">✅ Selesai! ${updatedGroups} grup item (${totalChangedRows} baris item) berhasil diseragamkan ke harga ideal.</span>`;
    await loadAllData();
  } catch (err) {
    statusEl.innerHTML = `<span class="err-msg">❌ Terhenti saat memproses: ${escapeHtml(err.message)}</span>`;
    await loadAllData();
  }
}

document.getElementById("searchItem").addEventListener("input", renderCatalogTable);
document.getElementById("filterAkun").addEventListener("change", renderCatalogTable);
document.getElementById("filterDiffOnly").addEventListener("change", renderCatalogTable);
window.addEventListener("click", e => {
  if (e.target === document.getElementById("modalHargaGlobal")) tutupModalHarga();
  if (e.target === document.getElementById("modalDetailPemakai")) tutupModalPemakai();
  if (e.target === document.getElementById("modalAnalisaMirip")) tutupAnalisaMirip();
  if (e.target === document.getElementById("modalDetailRiwayat")) tutupDetailRiwayat();
});

loadAllData();
