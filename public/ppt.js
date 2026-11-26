/**
 * ppt.js - Generate PowerPoint Budget 2027 per Departemen (PptxGenJS, di browser).
 * Sumber data: GET /api/ppt/department-data?departemen=X
 *  - Akun   : mapping akun departemen (settings.dept_akun_map) + master data akun
 *  - Angka  : pengisian kuesioner departemen tsb (nilai bulanan, detail item, aset)
 *  - Ref 2026: master data akun (bgt_ytd_2026 & actual Q1)
 * Tema mengikuti company sesi: GMI = aksen biru, GIS = aksen hijau tua.
 */
(function () {
  "use strict";

  const MONTHS = ["Jan", "Feb", "Mar", "Apr", "Mei", "Jun", "Jul", "Ags", "Sep", "Okt", "Nov", "Des"];
  const MONTHS_LONG = ["Januari", "Februari", "Maret", "April", "Mei", "Juni", "Juli", "Agustus", "September", "Oktober", "November", "Desember"];

  const THEMES = {
    GMI: {
      name: "Biru (GMI)",
      primary: "0B1F7A", dark: "081457", accent: "2563EB", soft: "EEF2FF", softer: "F5F7FF",
      palette: ["0B1F7A", "2563EB", "60A5FA", "1E40AF", "93C5FD", "3B82F6", "0EA5E9", "BFDBFE", "64748B", "CBD5E1"],
      logoSquare: "gmi-logo.webp", logoWide: "gmi-landscape-stroke.webp"
    },
    GIS: {
      name: "Hijau tua (GIS)",
      primary: "14532D", dark: "0B3A1E", accent: "2E9B47", soft: "ECFDF3", softer: "F4FBF6",
      palette: ["14532D", "2E9B47", "6CC47F", "166534", "A7DDB2", "3FAF5A", "65A30D", "D1F0D8", "64748B", "CBD5E1"],
      logoSquare: "gis-logo.webp", logoWide: "gis-landscape.webp"
    }
  };
  const NEUTRAL = { text: "0F172A", muted: "64748B", line: "E2E8F0", zebra: "F8FAFC", ref: "94A3B8", up: "B91C1C", down: "15803D" };
  const FONT = "Calibri";
  const ASSET_ACCOUNTS = {
    "biaya peralatan kerja": { key: "peralatan_kerja", dep: "Depresiasi Peralatan Kerja" },
    "biaya perlengkapan kantor": { key: "perlengkapan_kantor", dep: "Depresiasi Perlengkapan Kantor" }
  };

  const SLIDES = [
    { id: "cover", label: "Cover", desc: "Logo perusahaan, nama departemen, judul & penyusun", def: true, exec: true },
    { id: "agenda", label: "Daftar Isi", desc: "Daftar slide yang dibuat", def: true, exec: false },
    { id: "ringkasan", label: "Ringkasan Eksekutif", desc: "KPI utama + poin insight otomatis", def: true, exec: true },
    { id: "bulanan", label: "Tren Bulanan & Kuartal 2027", desc: "Grafik Jan–Des + ringkasan Q1–Q4", def: true, exec: true },
    { id: "kategori", label: "Komposisi Kategori & Tipe Akun", desc: "Dua grafik donat proporsi budget", def: true, exec: false },
    { id: "top_akun", label: "Top Akun", desc: "Grafik akun dengan nilai terbesar", def: true, exec: true },
    { id: "banding", label: "Perbandingan 2026 vs 2027", desc: "Ref. budget 2026 vs kebutuhan 2027 per akun", def: true, exec: false },
    { id: "proyek", label: "Distribusi per Proyek / Site", desc: "Grafik + tabel nilai per proyek", def: true, exec: true },
    { id: "tabel_akun", label: "Tabel Rincian per Akun", desc: "No. akun, kategori, 2026, 2027, selisih (otomatis multi-slide)", def: true, exec: false },
    { id: "tabel_bulanan", label: "Matriks Bulanan per Akun", desc: "Nilai Jan–Des per akun (otomatis multi-slide)", def: false, exec: false },
    { id: "per_akun", label: "Satu Slide per Akun", desc: "Grafik bulanan + item teratas untuk tiap akun terisi", def: false, exec: false },
    { id: "detail_item", label: "Top Item Kebutuhan", desc: "Barang/jasa dengan nilai terbesar", def: true, exec: false },
    { id: "aset", label: "Aset & Depresiasi", desc: "Muncul bila akun peralatan/perlengkapan dipilih & terisi", def: true, exec: false },
    { id: "status", label: "Status Pengisian Kuesioner", desc: "Proyek sudah/belum mengisi, pengisi, tanggal", def: true, exec: false },
    { id: "penutup", label: "Penutup", desc: "Slide terima kasih", def: true, exec: true }
  ];

  const state = {
    user: null,
    data: null,
    selectedAkun: new Set(),
    selectedProyek: new Set(),
    images: {}
  };

  const $ = function (id) { return document.getElementById(id); };

  // ---------- Util ----------
  function escapeHtml(str) {
    return String(str == null ? "" : str).replace(/[&<>"']/g, function (m) {
      return ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[m];
    });
  }
  function num(v) { const n = Number(v); return Number.isFinite(n) ? n : 0; }
  function sum(arr) { return (arr || []).reduce(function (s, v) { return s + num(v); }, 0); }
  function fmtRp(v) { return "Rp " + Math.round(num(v)).toLocaleString("id-ID"); }
  function fmtCompact(v) {
    const n = num(v), a = Math.abs(n);
    if (a >= 1e9) return "Rp " + (n / 1e9).toLocaleString("id-ID", { maximumFractionDigits: 2 }) + " M";
    if (a >= 1e6) return "Rp " + (n / 1e6).toLocaleString("id-ID", { maximumFractionDigits: 1 }) + " jt";
    return fmtRp(n);
  }
  function pct(part, whole) { return whole ? (part / whole) * 100 : 0; }
  function fmtPct(v, digits) { return num(v).toLocaleString("id-ID", { maximumFractionDigits: digits == null ? 1 : digits, minimumFractionDigits: 0 }) + "%"; }
  function truncate(s, n) { s = String(s || ""); return s.length > n ? s.slice(0, n - 1) + "…" : s; }
  function fmtDate(d) {
    const dt = d instanceof Date ? d : new Date(d);
    if (isNaN(dt.getTime())) return "-";
    return dt.getDate() + " " + MONTHS_LONG[dt.getMonth()] + " " + dt.getFullYear();
  }
  function setStatus(msg, kind) {
    const el = $("pptStatus");
    el.textContent = msg || "";
    el.className = "ppt-status" + (kind ? " " + kind : "");
  }

  function getUnit() {
    const u = num($("optUnit").value) || 1;
    const labels = { 1: "Rp", 1000: "Rp ribu", 1000000: "Rp juta", 1000000000: "Rp miliar" };
    const decimals = { 1: 0, 1000: 0, 1000000: 1, 1000000000: 2 };
    return {
      div: u,
      label: labels[u] || "Rp",
      decimals: decimals[u] || 0,
      fmt: function (v) {
        return (num(v) / u).toLocaleString("id-ID", { minimumFractionDigits: decimals[u] || 0, maximumFractionDigits: decimals[u] || 0 });
      },
      code: (decimals[u] || 0) > 0 ? "#,##0." + "0".repeat(decimals[u]) : "#,##0",
      scale: function (v) { return Math.round((num(v) / u) * Math.pow(10, decimals[u] || 0)) / Math.pow(10, decimals[u] || 0); }
    };
  }

  function getTheme() {
    const code = (state.data && state.data.company && state.data.company.code) || (state.user && state.user.company) || "GMI";
    return THEMES[code] || THEMES.GMI;
  }

  // ---------- Gambar (webp -> PNG data URL agar kompatibel di semua versi PowerPoint) ----------
  function loadImageAsPng(src, maxPx) {
    return new Promise(function (resolve) {
      const img = new Image();
      img.onload = function () {
        const ratio = Math.min(1, (maxPx || 1200) / Math.max(img.naturalWidth, img.naturalHeight));
        const w = Math.max(1, Math.round(img.naturalWidth * ratio));
        const h = Math.max(1, Math.round(img.naturalHeight * ratio));
        const canvas = document.createElement("canvas");
        canvas.width = w; canvas.height = h;
        canvas.getContext("2d").drawImage(img, 0, 0, w, h);
        try {
          resolve({ data: canvas.toDataURL("image/png"), w: w, h: h });
        } catch (_e) { resolve(null); }
      };
      img.onerror = function () { resolve(null); };
      img.src = src;
    });
  }
  async function ensureImages() {
    const theme = getTheme();
    const want = { square: theme.logoSquare, wide: theme.logoWide, lourdes: "lourdes.png" };
    const out = {};
    for (const k of Object.keys(want)) {
      const key = want[k];
      if (!state.images[key]) state.images[key] = await loadImageAsPng(key, k === "square" ? 600 : 1200);
      out[k] = state.images[key];
    }
    return out;
  }
  function fitImage(img, x, y, maxW, maxH, align) {
    if (!img) return null;
    const r = img.w / img.h;
    let w = maxW, h = maxW / r;
    if (h > maxH) { h = maxH; w = maxH * r; }
    let ox = x;
    if (align === "right") ox = x + (maxW - w);
    else if (align === "center") ox = x + (maxW - w) / 2;
    return { data: img.data, x: ox, y: y + (maxH - h) / 2, w: w, h: h };
  }

  // ---------- Agregasi ----------
  function isAssetAccount(nama) { return Object.prototype.hasOwnProperty.call(ASSET_ACCOUNTS, String(nama || "").trim().toLocaleLowerCase("id-ID")); }

  function computeModel(opts) {
    const d = state.data;
    const o = opts || {};
    const akunSel = o.akun || state.selectedAkun;
    const proyekSel = o.proyek || state.selectedProyek;
    const akunInfo = {};
    d.akun.forEach(function (a) { akunInfo[a.nama] = a; });
    const rows = {};
    const ensureRow = function (nama) {
      if (!rows[nama]) {
        const info = akunInfo[nama] || { nama: nama, kategori: "Lainnya", no_akun: "", tipe_akun: "", budget_2026: 0, actual_q1_2026: 0 };
        rows[nama] = {
          nama: nama, kategori: info.kategori || "Lainnya", no_akun: info.no_akun || "", tipe_akun: info.tipe_akun || "-",
          budget_2026: num(info.budget_2026), actual_q1_2026: num(info.actual_q1_2026),
          monthly: MONTHS.map(function () { return 0; }), total: 0, details: [], proyekSet: new Set(), skippedCount: 0, auto: false
        };
      }
      return rows[nama];
    };
    akunSel.forEach(function (n) { ensureRow(n); });

    const byProyek = {};
    const assetBuckets = {
      peralatan_kerja: { source: "Biaya Peralatan Kerja", dep: "Depresiasi Peralatan Kerja", asset_total: 0, non_asset_total: 0, asset_count: 0 },
      perlengkapan_kantor: { source: "Biaya Perlengkapan Kantor", dep: "Depresiasi Perlengkapan Kantor", asset_total: 0, non_asset_total: 0, asset_count: 0 }
    };
    const subsUsed = d.submissions.filter(function (s) { return proyekSel.has(s.proyek); });
    subsUsed.forEach(function (s) {
      s.items.forEach(function (it) {
        if (!akunSel.has(it.akun)) return;
        const r = ensureRow(it.akun);
        if (it.skipped) { r.skippedCount += 1; return; }
        it.monthly.forEach(function (v, i) { r.monthly[i] += num(v); });
        r.total += num(it.total);
        if (num(it.total) > 0) r.proyekSet.add(s.proyek);
        byProyek[s.proyek] = (byProyek[s.proyek] || 0) + num(it.total);
        it.details.forEach(function (di) { r.details.push(Object.assign({ akun: it.akun, proyek: s.proyek }, di)); });
      });
      Object.keys(ASSET_ACCOUNTS).forEach(function (low) {
        const cfg = ASSET_ACCOUNTS[low];
        const selected = Array.from(akunSel).some(function (n) { return n.toLocaleLowerCase("id-ID") === low; });
        if (!selected || !s.asset || !s.asset[cfg.key]) return;
        assetBuckets[cfg.key].asset_total += num(s.asset[cfg.key].asset_total);
        assetBuckets[cfg.key].non_asset_total += num(s.asset[cfg.key].non_asset_total);
        assetBuckets[cfg.key].asset_count += num(s.asset[cfg.key].asset_count);
      });
    });

    const years = num(d.depreciation_years) || 5;
    let depAnnual = 0;
    Object.values(assetBuckets).forEach(function (b) {
      b.monthly_dep = b.asset_total > 0 ? Math.round(b.asset_total / (years * 12)) : 0;
      b.annual_dep = b.monthly_dep * 12;
      depAnnual += b.annual_dep;
    });
    if (o.includeDep) {
      Object.values(assetBuckets).forEach(function (b) {
        if (!b.annual_dep) return;
        // Baris terpisah agar tidak menimpa akun depresiasi yang diisi manual di kuesioner
        const r = ensureRow(b.dep + " (Otomatis)");
        r.no_akun = (akunInfo[b.dep] && akunInfo[b.dep].no_akun) || r.no_akun;
        r.kategori = "Depresiasi Asset (Otomatis)";
        r.auto = true;
        r.monthly = MONTHS.map(function () { return b.monthly_dep; });
        r.total = b.annual_dep;
        r.budget_2026 = 0;
      });
    }

    const akunRows = Object.values(rows).sort(function (a, b) { return b.total - a.total || a.nama.localeCompare(b.nama); });
    const monthly = MONTHS.map(function (_m, i) { return sum(akunRows.map(function (r) { return r.monthly[i]; })); });
    const total = sum(monthly);
    const budget2026 = sum(akunRows.map(function (r) { return r.budget_2026; }));
    const group = function (field) {
      const g = {};
      akunRows.forEach(function (r) { if (r.total > 0) g[r[field] || "-"] = (g[r[field] || "-"] || 0) + r.total; });
      return Object.entries(g).map(function (e) { return { name: e[0], value: e[1] }; }).sort(function (a, b) { return b.value - a.value; });
    };
    const details = [];
    akunRows.forEach(function (r) { r.details.forEach(function (x) { details.push(x); }); });
    details.sort(function (a, b) { return b.total - a.total; });
    const quarters = [0, 1, 2, 3].map(function (q) { return sum(monthly.slice(q * 3, q * 3 + 3)); });

    return {
      akunRows: akunRows,
      filledRows: akunRows.filter(function (r) { return r.total > 0; }),
      monthly: monthly,
      quarters: quarters,
      total: total,
      budget2026: budget2026,
      byKategori: group("kategori"),
      byTipe: group("tipe_akun"),
      byProyek: Object.entries(byProyek).filter(function (e) { return e[1] > 0; })
        .map(function (e) { return { name: e[0], value: e[1] }; }).sort(function (a, b) { return b.value - a.value; }),
      details: details,
      assetBuckets: assetBuckets,
      depAnnual: depAnnual,
      depYears: years,
      subsUsed: subsUsed
    };
  }

  // ---------- UI ----------
  function readSelectedSlides() {
    return SLIDES.filter(function (s) { const el = $("slide_" + s.id); return el && el.checked; }).map(function (s) { return s.id; });
  }

  function renderSlideList() {
    $("slideList").innerHTML = SLIDES.map(function (s) {
      return '<label class="ppt-slide-opt"><input type="checkbox" id="slide_' + s.id + '"' + (s.def ? " checked" : "") + '>' +
        "<div><b>" + escapeHtml(s.label) + "</b><span>" + escapeHtml(s.desc) + "</span></div></label>";
    }).join("");
    $("slideList").addEventListener("change", updateGenerateInfo);
  }

  function applySlidePreset(kind) {
    SLIDES.forEach(function (s) {
      const el = $("slide_" + s.id);
      if (!el) return;
      el.checked = kind === "all" ? true : (kind === "exec" ? !!s.exec : !!s.def);
    });
    updateGenerateInfo();
  }

  function akunTotalsAllProyek() {
    const totals = {};
    state.data.submissions.forEach(function (s) {
      if (!state.selectedProyek.has(s.proyek)) return;
      s.items.forEach(function (it) { if (!it.skipped) totals[it.akun] = (totals[it.akun] || 0) + num(it.total); });
    });
    return totals;
  }

  function renderAkunList() {
    const d = state.data;
    const totals = akunTotalsAllProyek();
    const info = {};
    d.akun.forEach(function (a) { info[a.nama] = a; });
    const names = d.akun.map(function (a) { return a.nama; });
    names.sort(function (a, b) {
      const ka = info[a].kategori || "", kb = info[b].kategori || "";
      return ka.localeCompare(kb) || (totals[b] || 0) - (totals[a] || 0) || a.localeCompare(b);
    });
    if (!names.length) {
      $("akunList").innerHTML = '<div class="ppt-empty">Departemen ini belum memiliki mapping akun. Atur di menu ⚙️ Setting.</div>';
      return;
    }
    let lastKat = null;
    let html = '<table><thead><tr><th style="width:34px;"></th><th>Akun</th><th class="num">2027 (dipilih)</th><th class="num">Ref. Budget 2026</th></tr></thead><tbody>';
    names.forEach(function (n, idx) {
      const a = info[n];
      if (a.kategori !== lastKat) {
        html += '<tr class="group"><td colspan="4">' + escapeHtml(a.kategori || "Lainnya") + "</td></tr>";
        lastKat = a.kategori;
      }
      const t = totals[n] || 0;
      const tag = a.in_dept_map ? "" : ' <span class="muted" style="font-size:.72rem;">(di luar mapping)</span>';
      html += '<tr class="' + (t > 0 ? "" : "is-empty") + '"><td><input type="checkbox" data-akun-idx="' + idx + '"' + (state.selectedAkun.has(n) ? " checked" : "") + "></td>" +
        "<td>" + escapeHtml(n) + tag + (a.no_akun ? '<div class="muted" style="font-size:.72rem;">' + escapeHtml(a.no_akun) + " · " + escapeHtml(a.tipe_akun || "-") + "</div>" : "") + "</td>" +
        '<td class="num">' + (t > 0 ? fmtRp(t) : "–") + "</td>" +
        '<td class="num">' + (a.budget_2026 > 0 ? fmtRp(a.budget_2026) : "–") + "</td></tr>";
    });
    html += "</tbody></table>";
    $("akunList").innerHTML = html;
    $("akunList").querySelectorAll("input[data-akun-idx]").forEach(function (el) {
      el.addEventListener("change", function () {
        const n = names[Number(el.getAttribute("data-akun-idx"))];
        if (el.checked) state.selectedAkun.add(n); else state.selectedAkun.delete(n);
        renderSummary();
      });
    });
  }

  function renderProyekList() {
    const d = state.data;
    const totals = {}, pengisi = {};
    d.submissions.forEach(function (s) {
      totals[s.proyek] = (totals[s.proyek] || 0) + sum(s.items.map(function (it) { return it.skipped ? 0 : it.total; }));
      pengisi[s.proyek] = s.nama_pengisi;
    });
    const list = allProyek();
    if (!list.length) {
      $("proyekList").innerHTML = '<div class="ppt-empty">Belum ada proyek untuk departemen ini.</div>';
      return;
    }
    let html = '<table><thead><tr><th style="width:34px;"></th><th>Proyek / Site</th><th>Pengisi</th><th class="num">Total 2027</th></tr></thead><tbody>';
    list.forEach(function (p, idx) {
      const filled = Object.prototype.hasOwnProperty.call(totals, p);
      html += '<tr class="' + (filled ? "" : "is-empty") + '"><td><input type="checkbox" data-proyek-idx="' + idx + '"' + (state.selectedProyek.has(p) ? " checked" : "") + (filled ? "" : " disabled") + "></td>" +
        "<td>" + escapeHtml(p) + "</td><td>" + (filled ? escapeHtml(pengisi[p] || "-") : '<span class="muted">Belum mengisi</span>') + "</td>" +
        '<td class="num">' + (filled ? fmtRp(totals[p]) : "–") + "</td></tr>";
    });
    html += "</tbody></table>";
    $("proyekList").innerHTML = html;
    $("proyekList").querySelectorAll("input[data-proyek-idx]").forEach(function (el) {
      el.addEventListener("change", function () {
        const p = list[Number(el.getAttribute("data-proyek-idx"))];
        if (el.checked) state.selectedProyek.add(p); else state.selectedProyek.delete(p);
        renderAkunList();
        renderSummary();
      });
    });
  }

  function allProyek() {
    const d = state.data;
    const seen = new Set();
    const list = [];
    (d.proyek_list || []).concat(d.submissions.map(function (s) { return s.proyek; })).forEach(function (p) {
      if (p && !seen.has(p)) { seen.add(p); list.push(p); }
    });
    return list;
  }

  function renderSummary() {
    if (!state.data) return;
    const m = computeModel({ includeDep: $("optDep").checked });
    const proyekAktif = allProyek().length;
    const proyekIsi = new Set(state.data.submissions.map(function (s) { return s.proyek; })).size;
    const stats = [
      ["Total Budget 2027", fmtCompact(m.total)],
      ["Ref. Budget 2026", fmtCompact(m.budget2026)],
      ["Akun dipilih / terisi", state.selectedAkun.size + " / " + m.filledRows.length],
      ["Proyek mengisi", proyekIsi + " / " + proyekAktif],
      ["Detail item", m.details.length.toLocaleString("id-ID")]
    ];
    $("deptSummary").innerHTML = stats.map(function (s) {
      return '<div class="ppt-stat"><small>' + escapeHtml(s[0]) + "</small><strong>" + escapeHtml(s[1]) + "</strong></div>";
    }).join("");
    $("deptSummary").hidden = false;
    updateGenerateInfo();
  }

  function updateGenerateInfo() {
    if (!state.data) return;
    const plan = planSlides(computeModel({ includeDep: $("optDep").checked }), readSelectedSlides());
    $("generateInfo").textContent = plan.length + " slide akan dibuat · " + state.selectedAkun.size + " akun · " + state.selectedProyek.size + " proyek";
    $("btnGenerate").disabled = plan.length === 0;
  }

  function applyAkunPreset(kind) {
    const totals = akunTotalsAllProyek();
    state.selectedAkun = new Set();
    state.data.akun.forEach(function (a) {
      if (kind === "all" && a.in_dept_map) state.selectedAkun.add(a.nama);
      if (kind === "filled" && (totals[a.nama] || 0) > 0) state.selectedAkun.add(a.nama);
    });
    renderAkunList();
    renderSummary();
  }

  function applyProyekPreset(kind) {
    const filled = new Set(state.data.submissions.map(function (s) { return s.proyek; }));
    state.selectedProyek = kind === "all" ? filled : new Set();
    renderProyekList();
    renderAkunList();
    renderSummary();
  }

  function applyBranding() {
    const theme = getTheme();
    const d = state.data;
    $("brandLogo").src = theme.logoWide;
    $("brandLogo").alt = d.company.name;
    $("brandName").textContent = d.company.name;
    $("brandSwatch").style.background = "#" + theme.primary;
    $("brandTheme").textContent = "Tema " + theme.name;
    $("brandBox").hidden = false;
  }

  async function loadDepartment(dept) {
    state.data = null;
    $("pptBody").hidden = true;
    $("generateBar").hidden = true;
    $("deptSummary").hidden = true;
    if (!dept) { setStatus(""); return; }
    setStatus("Memuat data departemen " + dept + "…");
    try {
      const res = await fetch("/api/ppt/department-data?departemen=" + encodeURIComponent(dept), { cache: "no-store" });
      const data = await res.json().catch(function () { return {}; });
      if (!res.ok) throw new Error(data.error || ("HTTP " + res.status));
      state.data = data;
    } catch (e) {
      setStatus("Gagal memuat data: " + e.message, "err");
      return;
    }
    // Default otomatis mengikuti departemen: semua proyek yang sudah mengisi + akun yang terisi
    state.selectedProyek = new Set(state.data.submissions.map(function (s) { return s.proyek; }));
    const totals = akunTotalsAllProyek();
    state.selectedAkun = new Set(state.data.akun.filter(function (a) { return (totals[a.nama] || 0) > 0; }).map(function (a) { return a.nama; }));
    if (!state.selectedAkun.size) state.selectedAkun = new Set(state.data.akun.filter(function (a) { return a.in_dept_map; }).map(function (a) { return a.nama; }));
    const user = state.user || {};
    $("optTitle").value = "Rencana Anggaran (Budget) 2027 — Departemen " + dept;
    if (!$("optPresenter").value) $("optPresenter").value = user.full_name || "";
    applyBranding();
    renderProyekList();
    renderAkunList();
    renderSummary();
    $("pptBody").hidden = false;
    $("generateBar").hidden = false;
    if (!state.data.submissions.length) setStatus("Departemen " + dept + " belum memiliki pengisian kuesioner. PPT tetap bisa dibuat, tetapi angka 2027 akan kosong.", "err");
    else setStatus("");
  }

  // ---------- Rencana slide (dipakai juga untuk hitung jumlah & daftar isi) ----------
  const AKUN_ROWS_PER_SLIDE = 12;
  const MATRIX_ROWS_PER_SLIDE = 13;

  function chunk(arr, n) {
    const out = [];
    for (let i = 0; i < arr.length; i += n) out.push(arr.slice(i, i + n));
    return out;
  }

  function planSlides(m, selected) {
    const plan = [];
    const has = function (id) { return selected.indexOf(id) >= 0; };
    if (has("cover")) plan.push({ id: "cover" });
    if (has("agenda")) plan.push({ id: "agenda" });
    if (has("ringkasan")) plan.push({ id: "ringkasan", title: "Ringkasan Eksekutif" });
    if (has("bulanan")) plan.push({ id: "bulanan", title: "Tren Bulanan & Kuartal 2027" });
    if (has("kategori")) plan.push({ id: "kategori", title: "Komposisi Budget per Kategori & Tipe Akun" });
    if (has("top_akun")) plan.push({ id: "top_akun", title: "Akun dengan Kebutuhan Terbesar" });
    if (has("banding")) plan.push({ id: "banding", title: "Perbandingan Ref. Budget 2026 vs Budget 2027" });
    if (has("proyek")) plan.push({ id: "proyek", title: "Distribusi Budget per Proyek / Site" });
    if (has("tabel_akun")) {
      const pages = chunk(m.akunRows, AKUN_ROWS_PER_SLIDE);
      if (!pages.length) pages.push([]);
      pages.forEach(function (rows, i) { plan.push({ id: "tabel_akun", title: "Rincian Budget per Akun", rows: rows, page: i + 1, pages: pages.length, last: i === pages.length - 1 }); });
    }
    if (has("tabel_bulanan")) {
      const pages = chunk(m.filledRows, MATRIX_ROWS_PER_SLIDE);
      if (!pages.length) pages.push([]);
      pages.forEach(function (rows, i) { plan.push({ id: "tabel_bulanan", title: "Matriks Bulanan per Akun 2027", rows: rows, page: i + 1, pages: pages.length, last: i === pages.length - 1 }); });
    }
    if (has("per_akun")) {
      m.filledRows.forEach(function (r, i) { plan.push({ id: "per_akun", title: r.nama, row: r, idx: i + 1, count: m.filledRows.length }); });
    }
    if (has("detail_item")) plan.push({ id: "detail_item", title: "Item Kebutuhan dengan Nilai Terbesar" });
    if (has("aset")) {
      const anyAsset = Object.values(m.assetBuckets).some(function (b) { return b.asset_total + b.non_asset_total > 0; });
      if (anyAsset) plan.push({ id: "aset", title: "Aset & Depresiasi" });
    }
    if (has("status")) plan.push({ id: "status", title: "Status Pengisian Kuesioner" });
    if (has("penutup")) plan.push({ id: "penutup" });
    return plan;
  }

  // ---------- Builder PPT ----------
  async function generate() {
    if (!state.data) return;
    if (typeof window.PptxGenJS !== "function") { setStatus("Library PowerPoint gagal dimuat. Muat ulang halaman.", "err"); return; }
    const btn = $("btnGenerate");
    btn.disabled = true;
    const oldLabel = btn.textContent;
    btn.textContent = "⏳ Membuat PowerPoint…";
    try {
      const imgs = await ensureImages();
      const theme = getTheme();
      const unit = getUnit();
      const ctx = {
        d: state.data,
        m: computeModel({ includeDep: $("optDep").checked }),
        theme: theme,
        unit: unit,
        imgs: imgs,
        topN: num($("optTopN").value) || 10,
        compare: $("optCompare").value !== "none",
        includeDep: $("optDep").checked,
        title: $("optTitle").value.trim() || ("Budget 2027 — Departemen " + state.data.departemen),
        presenter: $("optPresenter").value.trim(),
        date: new Date()
      };
      const plan = planSlides(ctx.m, readSelectedSlides());
      if (!plan.length) throw new Error("Pilih minimal satu slide.");

      const pptx = new window.PptxGenJS();
      pptx.layout = "LAYOUT_WIDE"; // 13.333 x 7.5 in
      pptx.author = ctx.presenter || ctx.d.company.name;
      pptx.company = ctx.d.company.name;
      pptx.title = ctx.title;
      pptx.subject = "Budget 2027 Departemen " + ctx.d.departemen;
      defineMasters(pptx, ctx);

      plan.forEach(function (p) {
        const fn = BUILDERS[p.id];
        if (fn) fn(pptx, ctx, p, plan);
      });

      const stamp = ctx.date.toISOString().slice(0, 10).replace(/-/g, "");
      const safeDept = String(ctx.d.departemen).replace(/[^A-Za-z0-9_-]+/g, "_");
      await pptx.writeFile({ fileName: "Budget2027_" + ctx.d.company.code + "_" + safeDept + "_" + stamp + ".pptx" });
      setStatus("PowerPoint berhasil dibuat (" + plan.length + " slide).", "ok");
    } catch (e) {
      console.error(e);
      setStatus("Gagal membuat PowerPoint: " + (e && e.message ? e.message : e), "err");
    } finally {
      btn.disabled = false;
      btn.textContent = oldLabel;
    }
  }

  function defineMasters(pptx, ctx) {
    const t = ctx.theme;
    const objects = [
      { rect: { x: 0, y: 0, w: 0.14, h: 7.5, fill: { color: t.primary } } },
      { rect: { x: 0.14, y: 0, w: 0.05, h: 7.5, fill: { color: t.accent } } },
      { line: { x: 0.55, y: 6.98, w: 12.3, h: 0, line: { color: NEUTRAL.line, width: 0.75 } } },
      { text: { text: ctx.d.company.name + "  ·  Departemen " + ctx.d.departemen + "  ·  Budget 2027", options: { x: 1.45, y: 7.02, w: 8.5, h: 0.32, fontFace: FONT, fontSize: 9, color: NEUTRAL.muted, valign: "middle" } } }
    ];
    const lourdes = fitImage(ctx.imgs.lourdes, 0.55, 7.03, 0.8, 0.3, "left");
    if (lourdes) objects.push({ image: lourdes });
    const wide = fitImage(ctx.imgs.wide, 10.15, 0.32, 2.7, 0.55, "right");
    if (wide) objects.push({ image: wide });
    pptx.defineSlideMaster({
      title: "CONTENT",
      background: { color: "FFFFFF" },
      objects: objects,
      slideNumber: { x: 12.35, y: 7.02, w: 0.5, h: 0.32, fontFace: FONT, fontSize: 9, color: NEUTRAL.muted, align: "right" }
    });
  }

  function contentSlide(pptx, ctx, title, subtitle) {
    const s = pptx.addSlide({ masterName: "CONTENT" });
    s.addText(title, { x: 0.55, y: 0.3, w: 9.4, h: 0.6, fontFace: FONT, fontSize: 24, bold: true, color: ctx.theme.dark, valign: "middle", fit: "shrink" });
    if (subtitle) s.addText(subtitle, { x: 0.55, y: 0.88, w: 9.4, h: 0.36, fontFace: FONT, fontSize: 12, color: NEUTRAL.muted, valign: "middle" });
    return s;
  }

  function emptyNote(s, ctx, x, y, w, h, msg) {
    s.addShape("rect", { x: x, y: y, w: w, h: h, fill: { color: NEUTRAL.zebra }, line: { color: NEUTRAL.line, width: 0.75, dashType: "dash" } });
    s.addText(msg || "Belum ada data untuk ditampilkan.", { x: x, y: y, w: w, h: h, align: "center", valign: "middle", fontFace: FONT, fontSize: 13, color: NEUTRAL.muted });
  }

  function kpiCard(s, ctx, x, y, w, h, label, value, sub, highlight) {
    const t = ctx.theme;
    s.addShape("rect", { x: x, y: y, w: w, h: h, fill: { color: highlight ? t.primary : t.softer }, line: { color: highlight ? t.primary : t.soft, width: 0.75 } });
    s.addShape("rect", { x: x, y: y, w: 0.07, h: h, fill: { color: t.accent }, line: { color: t.accent, width: 0 } });
    s.addText(label, { x: x + 0.22, y: y + 0.12, w: w - 0.35, h: 0.32, fontFace: FONT, fontSize: 11, color: highlight ? "FFFFFF" : NEUTRAL.muted, bold: true });
    s.addText(value, { x: x + 0.22, y: y + 0.44, w: w - 0.35, h: 0.6, fontFace: FONT, fontSize: 22, bold: true, color: highlight ? "FFFFFF" : t.dark, fit: "shrink" });
    if (sub) s.addText(sub, { x: x + 0.22, y: y + h - 0.42, w: w - 0.35, h: 0.32, fontFace: FONT, fontSize: 10, color: highlight ? "E2E8F0" : NEUTRAL.muted });
  }

  function headerCell(text, ctx, align) {
    return { text: text, options: { bold: true, color: "FFFFFF", fill: { color: ctx.theme.primary }, align: align || "left", valign: "middle" } };
  }
  function cell(text, opts) { return { text: String(text == null ? "" : text), options: opts || {} }; }

  function tableOpts(ctx, colW, extra) {
    return Object.assign({
      x: 0.55, y: 1.45, w: sum(colW), colW: colW, fontFace: FONT, fontSize: 10, color: NEUTRAL.text,
      border: { type: "solid", pt: 0.5, color: NEUTRAL.line }, valign: "middle", margin: [0.03, 0.06, 0.03, 0.06], rowH: 0.34
    }, extra || {});
  }

  function zebra(rows) {
    rows.forEach(function (r, i) {
      if (i % 2 === 1) r.forEach(function (c) { c.options = Object.assign({ fill: { color: NEUTRAL.zebra } }, c.options); });
    });
    return rows;
  }

  function barChartOpts(ctx, extra) {
    return Object.assign({
      barDir: "col", chartColors: [ctx.theme.primary], showValue: true, dataLabelFormatCode: ctx.unit.code,
      dataLabelFontSize: 9, dataLabelColor: NEUTRAL.text, dataLabelPosition: "outEnd", dataLabelFontFace: FONT,
      catAxisLabelFontSize: 10, catAxisLabelFontFace: FONT, catAxisLabelColor: NEUTRAL.text,
      valAxisLabelFontSize: 9, valAxisLabelFormatCode: ctx.unit.code, valAxisLabelColor: NEUTRAL.muted,
      valGridLine: { color: "EEF2F6", size: 0.5 }, catAxisLineShow: true, valAxisLineShow: false,
      barGapWidthPct: 55, showLegend: false
    }, extra || {});
  }

  function unitNote(ctx) { return "Nilai dalam " + ctx.unit.label; }
  function selisihText(ctx, b26, b27) {
    if (!ctx.compare || !b26) return "-";
    const diff = b27 - b26;
    return (diff >= 0 ? "▲ " : "▼ ") + fmtPct(Math.abs(pct(diff, b26)));
  }

  const BUILDERS = {
    cover: function (pptx, ctx) {
      const t = ctx.theme;
      const s = pptx.addSlide();
      s.background = { color: "FFFFFF" };
      // Panel kanan berwarna
      s.addShape("rect", { x: 8.75, y: 0, w: 4.583, h: 7.5, fill: { color: t.primary }, line: { color: t.primary, width: 0 } });
      s.addShape("rect", { x: 8.55, y: 0, w: 0.2, h: 7.5, fill: { color: t.accent }, line: { color: t.accent, width: 0 } });
      s.addText("2027", { x: 8.95, y: 1.6, w: 4.2, h: 1.6, fontFace: FONT, fontSize: 96, bold: true, color: "FFFFFF", align: "left" });
      s.addText("RENCANA ANGGARAN", { x: 9.05, y: 3.15, w: 4.1, h: 0.45, fontFace: FONT, fontSize: 16, bold: true, color: "FFFFFF", charSpacing: 2 });
      s.addText("Departemen " + ctx.d.departemen, { x: 9.05, y: 3.6, w: 4.1, h: 0.45, fontFace: FONT, fontSize: 14, color: "E2E8F0" });
      s.addText(fmtCompact(ctx.m.total), { x: 9.05, y: 5.4, w: 4.1, h: 0.6, fontFace: FONT, fontSize: 26, bold: true, color: "FFFFFF" });
      s.addText("Total kebutuhan budget 2027", { x: 9.05, y: 5.95, w: 4.1, h: 0.35, fontFace: FONT, fontSize: 11, color: "E2E8F0" });
      // Kiri: logo company + judul
      const wide = fitImage(ctx.imgs.wide, 0.7, 0.6, 5.6, 1.05, "left");
      if (wide) s.addImage(wide);
      s.addText("BUDGET 2027  ·  " + ctx.d.company.code, { x: 0.7, y: 2.35, w: 7.5, h: 0.4, fontFace: FONT, fontSize: 13, bold: true, color: t.accent, charSpacing: 2 });
      s.addText("Departemen " + ctx.d.departemen, { x: 0.7, y: 2.75, w: 7.6, h: 1.0, fontFace: FONT, fontSize: 40, bold: true, color: t.dark, fit: "shrink" });
      s.addText(ctx.title, { x: 0.7, y: 3.75, w: 7.5, h: 0.9, fontFace: FONT, fontSize: 17, color: NEUTRAL.muted, valign: "top", fit: "shrink" });
      s.addShape("rect", { x: 0.7, y: 4.85, w: 1.2, h: 0.06, fill: { color: t.accent }, line: { color: t.accent, width: 0 } });
      const meta = [];
      if (ctx.presenter) meta.push({ text: "Disusun oleh: " + ctx.presenter, options: { breakLine: true } });
      meta.push({ text: "Tanggal: " + fmtDate(ctx.date), options: { breakLine: true } });
      meta.push({ text: ctx.d.company.name });
      s.addText(meta, { x: 0.7, y: 5.05, w: 7.5, h: 1.0, fontFace: FONT, fontSize: 12, color: NEUTRAL.text, valign: "top", paraSpaceAfter: 3 });
      const lourdes = fitImage(ctx.imgs.lourdes, 0.7, 6.55, 1.5, 0.6, "left");
      if (lourdes) s.addImage(lourdes);
    },

    agenda: function (pptx, ctx, _p, plan) {
      const s = contentSlide(pptx, ctx, "Daftar Isi", "Departemen " + ctx.d.departemen);
      const seen = new Set();
      const items = [];
      plan.forEach(function (p) {
        if (p.id === "cover" || p.id === "agenda" || p.id === "penutup" || seen.has(p.id)) return;
        seen.add(p.id);
        const def = SLIDES.find(function (x) { return x.id === p.id; });
        items.push(def ? def.label : p.id);
      });
      const perCol = Math.ceil(items.length / 2) || 1;
      [items.slice(0, perCol), items.slice(perCol)].forEach(function (col, ci) {
        col.forEach(function (label, i) {
          const n = ci * perCol + i + 1;
          const y = 1.6 + i * 0.68;
          const x = 0.75 + ci * 6.2;
          s.addShape("ellipse", { x: x, y: y, w: 0.5, h: 0.5, fill: { color: ctx.theme.primary }, line: { color: ctx.theme.primary, width: 0 } });
          s.addText(String(n).padStart(2, "0"), { x: x, y: y, w: 0.5, h: 0.5, align: "center", valign: "middle", fontFace: FONT, fontSize: 12, bold: true, color: "FFFFFF" });
          s.addText(label, { x: x + 0.7, y: y, w: 5.2, h: 0.5, valign: "middle", fontFace: FONT, fontSize: 16, color: NEUTRAL.text });
        });
      });
    },

    ringkasan: function (pptx, ctx, p) {
      const m = ctx.m;
      const s = contentSlide(pptx, ctx, p.title, "Departemen " + ctx.d.departemen + " · " + ctx.d.company.name);
      const proyekIsi = new Set(m.subsUsed.map(function (x) { return x.proyek; })).size;
      const totalProyek = allProyek().length;
      const diff = m.total - m.budget2026;
      const cards = [
        ["Total Budget 2027", fmtCompact(m.total), ctx.includeDep ? "Termasuk depresiasi otomatis" : "Belanja operasional", true],
        ctx.compare
          ? ["Ref. Budget 2026", fmtCompact(m.budget2026), m.budget2026 ? ((diff >= 0 ? "Naik " : "Turun ") + fmtPct(Math.abs(pct(diff, m.budget2026))) + " vs 2026") : "Tidak ada referensi", false]
          : ["Rata-rata per Bulan", fmtCompact(m.total / 12), "Total ÷ 12 bulan", false],
        ["Akun Terisi", m.filledRows.length + " akun", "dari " + m.akunRows.length + " akun dipilih", false],
        ["Proyek Mengisi", proyekIsi + " / " + totalProyek, "proyek/site departemen", false]
      ];
      const cw = 2.92, gap = 0.2;
      cards.forEach(function (c, i) { kpiCard(s, ctx, 0.55 + i * (cw + gap), 1.45, cw, 1.45, c[0], c[1], c[2], c[3]); });

      const bullets = [];
      bullets.push("Total kebutuhan budget 2027 Departemen " + ctx.d.departemen + " sebesar " + fmtRp(m.total) + " untuk " + m.filledRows.length + " akun di " + proyekIsi + " proyek/site.");
      if (ctx.compare && m.budget2026 > 0) bullets.push("Dibanding referensi budget 2026 (" + fmtRp(m.budget2026) + "), kebutuhan 2027 " + (diff >= 0 ? "naik " : "turun ") + fmtPct(Math.abs(pct(diff, m.budget2026))) + " (" + fmtRp(Math.abs(diff)) + ").");
      if (m.total > 0) {
        let hi = 0, lo = 0;
        m.monthly.forEach(function (v, i) { if (v > m.monthly[hi]) hi = i; if (v < m.monthly[lo]) lo = i; });
        bullets.push("Kebutuhan tertinggi di bulan " + MONTHS_LONG[hi] + " (" + fmtCompact(m.monthly[hi]) + "), terendah di " + MONTHS_LONG[lo] + " (" + fmtCompact(m.monthly[lo]) + ").");
        const top = m.filledRows[0];
        if (top) bullets.push("Akun terbesar: " + top.nama + " — " + fmtCompact(top.total) + " (" + fmtPct(pct(top.total, m.total)) + " dari total).");
        const top3 = m.filledRows.slice(0, 3);
        if (top3.length === 3) bullets.push("3 akun teratas menyerap " + fmtPct(pct(sum(top3.map(function (r) { return r.total; })), m.total)) + " dari total budget departemen.");
        if (m.byProyek[0]) bullets.push("Proyek/site dengan kebutuhan terbesar: " + m.byProyek[0].name + " — " + fmtCompact(m.byProyek[0].value) + " (" + fmtPct(pct(m.byProyek[0].value, m.total)) + ").");
        if (m.depAnnual > 0) bullets.push("Pembelian aset ≥ " + fmtRp(ctx.d.asset_threshold) + " menghasilkan depresiasi otomatis " + fmtCompact(m.depAnnual) + "/tahun (umur " + m.depYears + " tahun).");
      } else {
        bullets.push("Belum ada nilai kebutuhan 2027 untuk akun & proyek yang dipilih.");
      }
      s.addText("Poin Utama", { x: 0.55, y: 3.15, w: 6, h: 0.4, fontFace: FONT, fontSize: 15, bold: true, color: ctx.theme.dark });
      s.addText(bullets.map(function (b) { return { text: b, options: { bullet: { indent: 18 }, breakLine: true } }; }),
        { x: 0.55, y: 3.55, w: 12.3, h: 3.25, fontFace: FONT, fontSize: 13, color: NEUTRAL.text, valign: "top", paraSpaceAfter: 7, fit: "shrink" });
      if (ctx.compare) s.addText("Ref. Budget 2026 diambil dari master data akun (nilai per akun, tidak dipecah per departemen).", { x: 0.55, y: 6.62, w: 12.3, h: 0.3, fontFace: FONT, fontSize: 9, italic: true, color: NEUTRAL.muted });
    },

    bulanan: function (pptx, ctx, p) {
      const m = ctx.m;
      const s = contentSlide(pptx, ctx, p.title, unitNote(ctx));
      if (m.total <= 0) { emptyNote(s, ctx, 0.55, 1.45, 12.3, 5.3); return; }
      s.addChart(pptx.ChartType.bar, [{ name: "Budget 2027", labels: MONTHS, values: m.monthly.map(ctx.unit.scale) }],
        barChartOpts(ctx, { x: 0.45, y: 1.4, w: 8.9, h: 5.45 }));
      const qx = 9.6, qw = 3.25;
      ["Q1 (Jan–Mar)", "Q2 (Apr–Jun)", "Q3 (Jul–Sep)", "Q4 (Okt–Des)"].forEach(function (lbl, i) {
        const y = 1.5 + i * 1.3;
        s.addShape("rect", { x: qx, y: y, w: qw, h: 1.15, fill: { color: i % 2 ? ctx.theme.softer : ctx.theme.soft }, line: { color: ctx.theme.soft, width: 0.5 } });
        s.addText(lbl, { x: qx + 0.18, y: y + 0.08, w: qw - 0.3, h: 0.3, fontFace: FONT, fontSize: 11, bold: true, color: NEUTRAL.muted });
        s.addText(fmtCompact(m.quarters[i]), { x: qx + 0.18, y: y + 0.38, w: qw - 0.3, h: 0.45, fontFace: FONT, fontSize: 19, bold: true, color: ctx.theme.dark });
        s.addText(fmtPct(pct(m.quarters[i], m.total)) + " dari total", { x: qx + 0.18, y: y + 0.8, w: qw - 0.3, h: 0.28, fontFace: FONT, fontSize: 10, color: NEUTRAL.muted });
      });
    },

    kategori: function (pptx, ctx, p) {
      const m = ctx.m;
      const s = contentSlide(pptx, ctx, p.title, "Proporsi terhadap total budget 2027 · " + fmtRp(m.total));
      if (m.total <= 0) { emptyNote(s, ctx, 0.55, 1.45, 12.3, 5.3); return; }
      const donut = function (list, x, label) {
        const top = list.slice(0, 7);
        const rest = list.slice(7);
        if (rest.length) top.push({ name: "Lainnya (" + rest.length + ")", value: sum(rest.map(function (r) { return r.value; })) });
        s.addText(label, { x: x, y: 1.4, w: 6, h: 0.4, fontFace: FONT, fontSize: 15, bold: true, color: ctx.theme.dark });
        s.addChart(pptx.ChartType.doughnut, [{ name: label, labels: top.map(function (r) { return truncate(r.name, 34); }), values: top.map(function (r) { return ctx.unit.scale(r.value); }) }], {
          x: x, y: 1.8, w: 6, h: 5.0, holeSize: 55, chartColors: ctx.theme.palette, showPercent: true, showValue: false, showLabel: false,
          dataLabelColor: "FFFFFF", dataLabelFontSize: 10, dataLabelFontFace: FONT, showLegend: true, legendPos: "b", legendFontSize: 10, legendFontFace: FONT
        });
      };
      donut(m.byKategori, 0.55, "Per Kategori Akun");
      donut(m.byTipe, 6.85, "Per Tipe Akun GL");
    },

    top_akun: function (pptx, ctx, p) {
      const m = ctx.m;
      const rows = m.filledRows.slice(0, ctx.topN);
      const s = contentSlide(pptx, ctx, p.title, "Top " + rows.length + " akun · " + unitNote(ctx));
      if (!rows.length) { emptyNote(s, ctx, 0.55, 1.45, 12.3, 5.3); return; }
      const rev = rows.slice().reverse();
      s.addChart(pptx.ChartType.bar, [{ name: "Budget 2027", labels: rev.map(function (r) { return truncate(r.nama, 40); }), values: rev.map(function (r) { return ctx.unit.scale(r.total); }) }],
        barChartOpts(ctx, { x: 0.45, y: 1.4, w: 8.6, h: 5.45, barDir: "bar", catAxisLabelFontSize: rows.length > 10 ? 9 : 10, chartColors: [ctx.theme.accent] }));
      const share = sum(rows.map(function (r) { return r.total; }));
      kpiCard(s, ctx, 9.35, 1.5, 3.5, 1.45, "Porsi Top " + rows.length, fmtPct(pct(share, m.total)), "dari total budget 2027", true);
      const list = rows.slice(0, 5).map(function (r, i) {
        return { text: (i + 1) + ". " + truncate(r.nama, 30) + " — " + fmtPct(pct(r.total, m.total)), options: { breakLine: true } };
      });
      s.addText("Kontribusi terbesar", { x: 9.35, y: 3.2, w: 3.5, h: 0.35, fontFace: FONT, fontSize: 12, bold: true, color: ctx.theme.dark });
      s.addText(list, { x: 9.35, y: 3.55, w: 3.5, h: 3.2, fontFace: FONT, fontSize: 11, color: NEUTRAL.text, valign: "top", paraSpaceAfter: 6 });
    },

    banding: function (pptx, ctx, p) {
      const m = ctx.m;
      const rows = m.akunRows.filter(function (r) { return !r.auto && (r.total > 0 || r.budget_2026 > 0); })
        .sort(function (a, b) { return Math.max(b.total, b.budget_2026) - Math.max(a.total, a.budget_2026); }).slice(0, ctx.topN);
      const s = contentSlide(pptx, ctx, p.title, "Top " + rows.length + " akun · " + unitNote(ctx));
      if (!rows.length) { emptyNote(s, ctx, 0.55, 1.45, 12.3, 5.3); return; }
      const rev = rows.slice().reverse();
      const labels = rev.map(function (r) { return truncate(r.nama, 36); });
      s.addChart(pptx.ChartType.bar, [
        { name: "Ref. Budget 2026", labels: labels, values: rev.map(function (r) { return ctx.unit.scale(r.budget_2026); }) },
        { name: "Budget 2027", labels: labels, values: rev.map(function (r) { return ctx.unit.scale(r.total); }) }
      ], barChartOpts(ctx, { x: 0.45, y: 1.4, w: 8.6, h: 5.25, barDir: "bar", chartColors: [NEUTRAL.ref, ctx.theme.primary], showLegend: true, legendPos: "t", legendFontSize: 10, dataLabelFontSize: 8, barGapWidthPct: 40, catAxisLabelFontSize: 9 }));
      const tRows = [[headerCell("Akun", ctx), headerCell("Δ", ctx, "right")]];
      rows.forEach(function (r) {
        const diff = r.total - r.budget_2026;
        const txt = r.budget_2026 ? ((diff >= 0 ? "▲ " : "▼ ") + fmtPct(Math.abs(pct(diff, r.budget_2026)), 0)) : "baru";
        tRows.push([cell(truncate(r.nama, 26)), cell(txt, { align: "right", color: !r.budget_2026 ? NEUTRAL.muted : (diff >= 0 ? NEUTRAL.up : NEUTRAL.down), bold: true })]);
      });
      s.addTable(zebra(tRows), tableOpts(ctx, [2.55, 0.95], { x: 9.35, y: 1.5, fontSize: 9, rowH: 0.3 }));
      s.addText("Ref. Budget 2026 dari master data akun (tidak dipecah per departemen).", { x: 0.55, y: 6.62, w: 12.3, h: 0.3, fontFace: FONT, fontSize: 9, italic: true, color: NEUTRAL.muted });
    },

    proyek: function (pptx, ctx, p) {
      const m = ctx.m;
      const s = contentSlide(pptx, ctx, p.title, unitNote(ctx));
      if (!m.byProyek.length) { emptyNote(s, ctx, 0.55, 1.45, 12.3, 5.3); return; }
      const list = m.byProyek.slice(0, 14);
      const rev = list.slice().reverse();
      s.addChart(pptx.ChartType.bar, [{ name: "Budget 2027", labels: rev.map(function (r) { return truncate(r.name, 30); }), values: rev.map(function (r) { return ctx.unit.scale(r.value); }) }],
        barChartOpts(ctx, { x: 0.45, y: 1.4, w: 7.3, h: 5.45, barDir: "bar", catAxisLabelFontSize: list.length > 10 ? 9 : 10 }));
      const rows = [[headerCell("Proyek / Site", ctx), headerCell(ctx.unit.label, ctx, "right"), headerCell("%", ctx, "right")]];
      m.byProyek.slice(0, 13).forEach(function (r) {
        rows.push([cell(truncate(r.name, 28)), cell(ctx.unit.fmt(r.value), { align: "right" }), cell(fmtPct(pct(r.value, m.total)), { align: "right" })]);
      });
      zebra(rows.slice(1));
      rows.push([cell("Total", { bold: true, fill: { color: ctx.theme.soft } }), cell(ctx.unit.fmt(m.total), { align: "right", bold: true, fill: { color: ctx.theme.soft } }), cell("100%", { align: "right", bold: true, fill: { color: ctx.theme.soft } })]);
      s.addTable(rows, tableOpts(ctx, [2.6, 1.55, 0.85], { x: 7.85, y: 1.5, fontSize: 9.5, rowH: 0.3 }));
    },

    tabel_akun: function (pptx, ctx, p) {
      const m = ctx.m;
      const sub = unitNote(ctx) + (p.pages > 1 ? " · Halaman " + p.page + " dari " + p.pages : "");
      const s = contentSlide(pptx, ctx, p.title, sub);
      const head = [headerCell("No", ctx, "center"), headerCell("No. Akun", ctx), headerCell("Nama Akun", ctx), headerCell("Kategori", ctx)];
      if (ctx.compare) head.push(headerCell("Ref. 2026", ctx, "right"));
      head.push(headerCell("Budget 2027", ctx, "right"), headerCell("% Total", ctx, "right"));
      if (ctx.compare) head.push(headerCell("vs 2026", ctx, "right"));
      const startNo = (p.page - 1) * AKUN_ROWS_PER_SLIDE;
      const body = p.rows.map(function (r, i) {
        const row = [cell(startNo + i + 1, { align: "center" }), cell(r.no_akun || "-"), cell(truncate(r.nama, 40), { bold: r.total > 0 }), cell(truncate(r.kategori, 26), { color: NEUTRAL.muted })];
        if (ctx.compare) row.push(cell(r.budget_2026 ? ctx.unit.fmt(r.budget_2026) : "-", { align: "right", color: NEUTRAL.muted }));
        row.push(cell(r.total ? ctx.unit.fmt(r.total) : "-", { align: "right", bold: true }), cell(r.total ? fmtPct(pct(r.total, m.total)) : "-", { align: "right" }));
        if (ctx.compare) {
          const diff = r.total - r.budget_2026;
          row.push(cell(selisihText(ctx, r.budget_2026, r.total), { align: "right", color: !r.budget_2026 ? NEUTRAL.muted : (diff >= 0 ? NEUTRAL.up : NEUTRAL.down) }));
        }
        return row;
      });
      zebra(body);
      const rows = [head].concat(body);
      if (p.last) {
        const tf = { bold: true, fill: { color: ctx.theme.soft } };
        const tr = [cell("", tf), cell("", tf), cell("TOTAL", tf), cell("", tf)];
        if (ctx.compare) tr.push(cell(ctx.unit.fmt(m.budget2026), Object.assign({ align: "right" }, tf)));
        tr.push(cell(ctx.unit.fmt(m.total), Object.assign({ align: "right" }, tf)), cell("100%", Object.assign({ align: "right" }, tf)));
        if (ctx.compare) tr.push(cell(selisihText(ctx, m.budget2026, m.total), Object.assign({ align: "right" }, tf)));
        rows.push(tr);
      }
      const colW = ctx.compare ? [0.45, 1.1, 3.6, 2.2, 1.35, 1.45, 0.9, 1.25] : [0.5, 1.25, 4.6, 2.75, 1.85, 1.35];
      if (!p.rows.length) { emptyNote(s, ctx, 0.55, 1.45, 12.3, 5.3, "Tidak ada akun yang dipilih."); return; }
      s.addTable(rows, tableOpts(ctx, colW, { fontSize: 10 }));
    },

    tabel_bulanan: function (pptx, ctx, p) {
      const sub = unitNote(ctx) + (p.pages > 1 ? " · Halaman " + p.page + " dari " + p.pages : "");
      const s = contentSlide(pptx, ctx, p.title, sub);
      if (!p.rows.length) { emptyNote(s, ctx, 0.55, 1.45, 12.3, 5.3); return; }
      const head = [headerCell("Nama Akun", ctx)].concat(MONTHS.map(function (mm) { return headerCell(mm, ctx, "right"); })).concat([headerCell("Total", ctx, "right")]);
      const body = p.rows.map(function (r) {
        return [cell(truncate(r.nama, 28), { bold: true })]
          .concat(r.monthly.map(function (v) { return cell(v ? ctx.unit.fmt(v) : "-", { align: "right", color: v ? NEUTRAL.text : NEUTRAL.ref }); }))
          .concat([cell(ctx.unit.fmt(r.total), { align: "right", bold: true })]);
      });
      zebra(body);
      const rows = [head].concat(body);
      if (p.last) {
        const tf = { bold: true, fill: { color: ctx.theme.soft }, align: "right" };
        rows.push([cell("TOTAL", { bold: true, fill: { color: ctx.theme.soft } })].concat(ctx.m.monthly.map(function (v) { return cell(ctx.unit.fmt(v), tf); })).concat([cell(ctx.unit.fmt(ctx.m.total), tf)]));
      }
      s.addTable(rows, tableOpts(ctx, [2.5].concat(MONTHS.map(function () { return 0.72; })).concat([1.16]), { fontSize: 8, rowH: 0.32, margin: [0.02, 0.04, 0.02, 0.04] }));
    },

    per_akun: function (pptx, ctx, p) {
      const r = p.row, m = ctx.m;
      const s = contentSlide(pptx, ctx, truncate(r.nama, 60), (r.no_akun ? r.no_akun + " · " : "") + r.kategori + " · Akun " + p.idx + " dari " + p.count + " · " + unitNote(ctx));
      const cards = [
        ["Budget 2027", fmtCompact(r.total), fmtPct(pct(r.total, m.total)) + " dari total dept", true],
        ctx.compare ? ["Ref. Budget 2026", r.budget_2026 ? fmtCompact(r.budget_2026) : "-", r.budget_2026 ? selisihText(ctx, r.budget_2026, r.total) + " vs 2026" : "Tidak ada referensi", false] : ["Rata-rata / bulan", fmtCompact(r.total / 12), "", false],
        ["Proyek / Item", r.proyekSet.size + " proyek", r.details.length + " detail item", false]
      ];
      cards.forEach(function (c, i) { kpiCard(s, ctx, 0.55 + i * 2.75, 1.45, 2.6, 1.3, c[0], c[1], c[2], c[3]); });
      s.addChart(pptx.ChartType.bar, [{ name: r.nama, labels: MONTHS, values: r.monthly.map(ctx.unit.scale) }],
        barChartOpts(ctx, { x: 0.45, y: 2.95, w: 8.2, h: 3.9, dataLabelFontSize: 8 }));
      const items = r.details.slice().sort(function (a, b) { return b.total - a.total; }).slice(0, 9);
      s.addText("Item teratas", { x: 8.9, y: 1.45, w: 3.95, h: 0.35, fontFace: FONT, fontSize: 13, bold: true, color: ctx.theme.dark });
      if (!items.length) { emptyNote(s, ctx, 8.9, 1.85, 3.95, 4.9, "Tanpa detail item"); return; }
      const rows = [[headerCell("Item", ctx), headerCell(ctx.unit.label, ctx, "right")]];
      items.forEach(function (it) {
        const label = [
          { text: truncate(it.nama || it.keterangan || "-", 30), options: { breakLine: true } },
          { text: truncate(it.proyek, 18) + " · " + num(it.qty).toLocaleString("id-ID") + " " + (it.satuan || ""), options: { fontSize: 8, color: NEUTRAL.muted } }
        ];
        rows.push([{ text: label, options: {} }, cell(ctx.unit.fmt(it.total), { align: "right", bold: true })]);
      });
      zebra(rows.slice(1));
      s.addTable(rows, tableOpts(ctx, [2.75, 1.2], { x: 8.9, y: 1.85, fontSize: 9, rowH: 0.48 }));
    },

    detail_item: function (pptx, ctx, p) {
      const m = ctx.m;
      const n = Math.min(ctx.topN, 12);
      const items = m.details.slice(0, n);
      const s = contentSlide(pptx, ctx, p.title, "Top " + items.length + " dari " + m.details.length.toLocaleString("id-ID") + " detail item · " + unitNote(ctx));
      if (!items.length) { emptyNote(s, ctx, 0.55, 1.45, 12.3, 5.3, "Belum ada detail item pada akun & proyek yang dipilih."); return; }
      const head = [headerCell("No", ctx, "center"), headerCell("Item / Keterangan", ctx), headerCell("Akun", ctx), headerCell("Proyek", ctx), headerCell("Bulan", ctx, "center"),
        headerCell("Qty", ctx, "right"), headerCell("Harga Satuan", ctx, "right"), headerCell("Total (" + ctx.unit.label + ")", ctx, "right")];
      const monthLabel = function (b) {
        if (b === "setiap_bulan") return "Tiap bln";
        const keys = ["jan", "feb", "mar", "apr", "mei", "jun", "jul", "ags", "sep", "okt", "nov", "des"];
        const i = keys.indexOf(String(b || "").toLowerCase());
        return i >= 0 ? MONTHS[i] : (b || "-");
      };
      const body = items.map(function (it, i) {
        return [cell(i + 1, { align: "center" }), cell(truncate(it.nama || it.keterangan || "-", 38), { bold: true }), cell(truncate(it.akun, 24), { color: NEUTRAL.muted }),
          cell(truncate(it.proyek, 18)), cell(monthLabel(it.bulan), { align: "center" }),
          cell(num(it.qty).toLocaleString("id-ID") + " " + truncate(it.satuan || "", 6), { align: "right" }),
          cell(fmtRp(it.harga), { align: "right" }), cell(ctx.unit.fmt(it.total), { align: "right", bold: true })];
      });
      zebra(body);
      s.addTable([head].concat(body), tableOpts(ctx, [0.45, 3.35, 2.15, 1.65, 0.75, 1.05, 1.5, 1.4], { fontSize: 9.5, rowH: 0.36 }));
    },

    aset: function (pptx, ctx, p) {
      const m = ctx.m;
      const s = contentSlide(pptx, ctx, p.title, "Ambang aset ≥ " + fmtRp(ctx.d.asset_threshold) + " per unit · Umur depresiasi " + m.depYears + " tahun");
      const buckets = Object.values(m.assetBuckets).filter(function (b) { return b.asset_total + b.non_asset_total > 0; });
      const assetTotal = sum(buckets.map(function (b) { return b.asset_total; }));
      const nonAsset = sum(buckets.map(function (b) { return b.non_asset_total; }));
      kpiCard(s, ctx, 0.55, 1.45, 2.95, 1.35, "Pembelian Aset", fmtCompact(assetTotal), sum(buckets.map(function (b) { return b.asset_count; })) + " item aset", true);
      kpiCard(s, ctx, 3.65, 1.45, 2.95, 1.35, "Non-Aset", fmtCompact(nonAsset), "dibebankan langsung", false);
      kpiCard(s, ctx, 6.75, 1.45, 2.95, 1.35, "Depresiasi / Tahun", fmtCompact(m.depAnnual), fmtCompact(m.depAnnual / 12) + " per bulan", false);
      kpiCard(s, ctx, 9.85, 1.45, 3.0, 1.35, "Status di Total", ctx.includeDep ? "Termasuk" : "Terpisah", ctx.includeDep ? "depresiasi ditambahkan" : "tidak ditambah ke total", false);
      const rows = [[headerCell("Akun Sumber", ctx), headerCell("Aset", ctx, "right"), headerCell("Non-Aset", ctx, "right"), headerCell("Akun Depresiasi", ctx), headerCell("Depr./Bulan", ctx, "right"), headerCell("Depr./Tahun", ctx, "right")]];
      buckets.forEach(function (b) {
        rows.push([cell(b.source, { bold: true }), cell(fmtRp(b.asset_total), { align: "right" }), cell(fmtRp(b.non_asset_total), { align: "right" }), cell(b.dep), cell(fmtRp(b.monthly_dep), { align: "right" }), cell(fmtRp(b.annual_dep), { align: "right", bold: true })]);
      });
      zebra(rows.slice(1));
      s.addTable(rows, tableOpts(ctx, [2.6, 1.9, 1.9, 2.6, 1.6, 1.7], { y: 3.05, fontSize: 10 }));
      const assetItems = m.details.filter(function (x) { return x.asset_type === "Asset"; }).slice(0, 6);
      if (assetItems.length) {
        s.addText("Item aset terbesar", { x: 0.55, y: 4.25, w: 6, h: 0.35, fontFace: FONT, fontSize: 13, bold: true, color: ctx.theme.dark });
        const ir = [[headerCell("Item", ctx), headerCell("Akun", ctx), headerCell("Proyek", ctx), headerCell("Qty", ctx, "right"), headerCell("Harga Satuan", ctx, "right"), headerCell("Total", ctx, "right")]];
        assetItems.forEach(function (it) {
          ir.push([cell(truncate(it.nama || "-", 40), { bold: true }), cell(truncate(it.akun, 26), { color: NEUTRAL.muted }), cell(truncate(it.proyek, 20)), cell(num(it.qty).toLocaleString("id-ID"), { align: "right" }), cell(fmtRp(it.harga), { align: "right" }), cell(fmtRp(it.total), { align: "right", bold: true })]);
        });
        zebra(ir.slice(1));
        s.addTable(ir, tableOpts(ctx, [3.6, 2.4, 1.9, 0.8, 1.8, 1.8], { y: 4.62, fontSize: 9, rowH: 0.3 }));
      }
    },

    status: function (pptx, ctx, p) {
      const d = ctx.d;
      const bySub = {};
      d.submissions.forEach(function (s) { bySub[s.proyek] = s; });
      const list = allProyek();
      const done = list.filter(function (x) { return bySub[x]; }).length;
      const s = contentSlide(pptx, ctx, p.title, done + " dari " + list.length + " proyek/site sudah mengisi kuesioner (" + fmtPct(pct(done, list.length), 0) + ")");
      if (!list.length) { emptyNote(s, ctx, 0.55, 1.45, 12.3, 5.3); return; }
      const shown = list.slice(0, 13);
      const rows = [[headerCell("No", ctx, "center"), headerCell("Proyek / Site", ctx), headerCell("Status", ctx, "center"), headerCell("Pengisi", ctx), headerCell("Update Terakhir", ctx), headerCell("Total 2027 (" + ctx.unit.label + ")", ctx, "right"), headerCell("Di PPT", ctx, "center")]];
      shown.forEach(function (pr, i) {
        const sub = bySub[pr];
        const tot = sub ? sum(sub.items.map(function (it) { return it.skipped ? 0 : it.total; })) : 0;
        rows.push([cell(i + 1, { align: "center" }), cell(pr, { bold: true }),
          cell(sub ? "✔ Sudah" : "✖ Belum", { align: "center", bold: true, color: sub ? NEUTRAL.down : NEUTRAL.up }),
          cell(sub ? (sub.nama_pengisi || "-") : "-"), cell(sub && sub.updated_at ? fmtDate(sub.updated_at) : "-"),
          cell(sub ? ctx.unit.fmt(tot) : "-", { align: "right" }),
          cell(state.selectedProyek.has(pr) ? "Ya" : "–", { align: "center", color: NEUTRAL.muted })]);
      });
      zebra(rows.slice(1));
      s.addTable(rows, tableOpts(ctx, [0.5, 3.0, 1.35, 2.6, 1.9, 1.95, 1.0], { fontSize: 10, rowH: 0.36 }));
      if (list.length > shown.length) s.addText("+" + (list.length - shown.length) + " proyek lainnya tidak ditampilkan.", { x: 0.55, y: 6.62, w: 12, h: 0.3, fontFace: FONT, fontSize: 9, italic: true, color: NEUTRAL.muted });
    },

    penutup: function (pptx, ctx) {
      const t = ctx.theme;
      const s = pptx.addSlide();
      s.background = { color: t.primary };
      s.addShape("rect", { x: 0, y: 6.2, w: 13.333, h: 1.3, fill: { color: "FFFFFF" }, line: { color: "FFFFFF", width: 0 } });
      s.addShape("rect", { x: 0, y: 6.12, w: 13.333, h: 0.08, fill: { color: t.accent }, line: { color: t.accent, width: 0 } });
      s.addText("Terima Kasih", { x: 0.8, y: 1.9, w: 11.7, h: 1.3, fontFace: FONT, fontSize: 54, bold: true, color: "FFFFFF" });
      s.addText("Budget 2027 · Departemen " + ctx.d.departemen + " · " + ctx.d.company.name, { x: 0.8, y: 3.2, w: 11.7, h: 0.5, fontFace: FONT, fontSize: 18, color: "E2E8F0" });
      s.addText("Total kebutuhan: " + fmtRp(ctx.m.total), { x: 0.8, y: 3.8, w: 11.7, h: 0.5, fontFace: FONT, fontSize: 16, color: "FFFFFF", bold: true });
      const wide = fitImage(ctx.imgs.wide, 0.8, 6.4, 5.0, 0.9, "left");
      if (wide) s.addImage(wide);
      const lourdes = fitImage(ctx.imgs.lourdes, 10.9, 6.4, 1.9, 0.9, "right");
      if (lourdes) s.addImage(lourdes);
    }
  };

  // ---------- Init ----------
  async function loadDepartments() {
    try {
      const res = await fetch("/api/departemen", { cache: "no-store" });
      const list = await res.json();
      if (!res.ok) throw new Error((list && list.error) || ("HTTP " + res.status));
      const sel = $("selDept");
      sel.innerHTML = '<option value="">— Pilih departemen —</option>' + (Array.isArray(list) ? list : []).map(function (d) {
        return '<option value="' + escapeHtml(d) + '">' + escapeHtml(d) + "</option>";
      }).join("");
      const qp = new URLSearchParams(location.search).get("departemen");
      if (qp && list.indexOf(qp) >= 0) { sel.value = qp; loadDepartment(qp); }
    } catch (e) {
      setStatus("Gagal memuat daftar departemen: " + e.message, "err");
    }
  }

  async function init() {
    renderSlideList();
    if (window.BudgetAuth) state.user = await window.BudgetAuth.checkAuth();
    if (!state.user) return;
    $("selDept").addEventListener("change", function () { loadDepartment(this.value); });
    $("btnReload").addEventListener("click", function () { loadDepartment($("selDept").value); });
    $("btnGenerate").addEventListener("click", generate);
    ["optUnit", "optTopN", "optCompare"].forEach(function (id) { $(id).addEventListener("change", updateGenerateInfo); });
    $("optDep").addEventListener("change", renderSummary);
    document.querySelectorAll("[data-akun-preset]").forEach(function (b) { b.addEventListener("click", function () { if (state.data) applyAkunPreset(b.getAttribute("data-akun-preset")); }); });
    document.querySelectorAll("[data-proyek-preset]").forEach(function (b) { b.addEventListener("click", function () { if (state.data) applyProyekPreset(b.getAttribute("data-proyek-preset")); }); });
    document.querySelectorAll("[data-slide-preset]").forEach(function (b) { b.addEventListener("click", function () { applySlidePreset(b.getAttribute("data-slide-preset")); }); });
    loadDepartments();
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
  else init();
})();
