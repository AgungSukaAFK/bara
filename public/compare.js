const MONTH_KEYS = ["jan", "feb", "mar", "apr", "mei", "jun", "jul", "ags", "sep", "okt", "nov", "des"];
const MONTH_LABELS = ["Januari", "Februari", "Maret", "April", "Mei", "Juni", "Juli", "Agustus", "September", "Oktober", "November", "Desember"];
const MONTH_SHORT = ["Jan", "Feb", "Mar", "Apr", "Mei", "Jun", "Jul", "Ags", "Sep", "Okt", "Nov", "Des"];

let adminAuthorization = "";
let adminSettings = { departemen: [], proyek: [], asset_threshold: 5000000, depreciation_years: 5 };
let submissions = [];
let forecastData = {
  source_file: "",
  imported_at: "",
  imported_by: "",
  is_default_seed: true,
  source_type: "default_file",
  detected_sheets: [],
  monthly_totals: Array(12).fill(0),
  total_pendapatan: 0,
  by_part: [],
  by_site: [],
  by_customer: []
};
let lastCompareResult = null;
let currentCompareTab = "pnl";
let compareCharts = { monthly: null, cumulative: null, site: null, part: null, costDept: null };

// Mode sensor angka: aktif hanya selama render PDF "versi hide angka".
let compareMaskNumbers = false;
const MASK_TXT = "••••";

function fmtRp(n) {
  if (compareMaskNumbers) return MASK_TXT;
  return Math.round(Number(n) || 0).toLocaleString("id-ID");
}

function fmtSignedRp(n) {
  if (compareMaskNumbers) return "Rp " + MASK_TXT;
  const num = Math.round(Number(n) || 0);
  if (num < 0) return "-Rp " + Math.abs(num).toLocaleString("id-ID");
  return "Rp " + num.toLocaleString("id-ID");
}

function fmtCompactRp(v) {
  if (compareMaskNumbers) return "Rp " + MASK_TXT;
  const n = Number(v) || 0;
  const abs = Math.abs(n);
  const sign = n < 0 ? "-" : "";
  if (abs >= 1e12) return `${sign}Rp ${(abs / 1e12).toFixed(2)} T`;
  if (abs >= 1e9) return `${sign}Rp ${(abs / 1e9).toFixed(2)} M`;
  if (abs >= 1e6) return `${sign}Rp ${(abs / 1e6).toFixed(1)} Jt`;
  if (abs >= 1e3) return `${sign}Rp ${(abs / 1e3).toFixed(0)} Rb`;
  return `${sign}Rp ${Math.round(abs)}`;
}

function escapeHtml(str) {
  return String(str || "").replace(/[&<>"']/g, m => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
  })[m]);
}

function showCompareToast(msg, type) {
  const c = document.getElementById("toastContainer");
  if (!c) return;
  const el = document.createElement("div");
  el.className = "toast toast-" + (type || "info");
  el.textContent = msg;
  c.appendChild(el);
  setTimeout(() => { el.remove(); }, 3800);
}

function createAdminAuthorization(password) {
  const bytes = new TextEncoder().encode("admin:" + password);
  let binary = "";
  bytes.forEach(b => { binary += String.fromCharCode(b); });
  return "Basic " + btoa(binary);
}

async function fetchWithAdminAuth(url, options) {
  const opts = Object.assign({ cache: "no-store" }, options || {});
  opts.headers = Object.assign({}, opts.headers || {});
  let response = await fetch(url, opts);
  if (response.status === 401) {
    window.location.href = "/login.html?next=" + encodeURIComponent(window.location.pathname + window.location.search);
    throw new Error("Sesi login berakhir. Mengalihkan ke login...");
  }
  const ct = response.headers && typeof response.headers.get === "function" ? (response.headers.get("content-type") || "") : "";
  if (ct.includes("application/json")) {
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || "Permintaan gagal.");
    return data;
  }
  return response;
}

// =========================================================
// SELECTIVE CLIENT-SIDE XLSX READER (TANPA OOM & TANPA BATAS 4.5MB)
// =========================================================
function decodeXmlEntitiesClient(s) {
  return String(s || "")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#x([0-9a-fA-F]+);/g, (_, h) => String.fromCharCode(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)));
}

function colRefToIdxClient(ref) {
  const letters = String(ref || "").replace(/\d+/g, "");
  let n = 0;
  for (let i = 0; i < letters.length; i++) n = n * 26 + (letters.charCodeAt(i) - 64);
  return Math.max(0, n - 1);
}

async function inflateRawBytesBrowser(sliceUint8) {
  if (typeof DecompressionStream !== "function") {
    throw new Error("BROWSER_NO_DECOMPRESSION_STREAM");
  }
  const stream = new Blob([sliceUint8]).stream().pipeThrough(new DecompressionStream("deflate-raw"));
  const text = await new Response(stream).text();
  return text;
}

async function readZipEntriesSelective(arrayBuffer, predicate) {
  const bytes = new Uint8Array(arrayBuffer);
  const view = new DataView(arrayBuffer);
  let eocd = -1;
  for (let i = bytes.length - 22; i >= Math.max(0, bytes.length - 66000); i--) {
    if (bytes[i] === 0x50 && bytes[i + 1] === 0x4b && bytes[i + 2] === 0x05 && bytes[i + 3] === 0x06) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) throw new Error("File yang dipilih bukan arsip Excel (.xlsx) yang valid.");

  const totalEntries = view.getUint16(eocd + 10, true);
  const cdOffset = view.getUint32(eocd + 16, true);
  const dec = new TextDecoder("utf-8");
  const matched = [];
  let ptr = cdOffset;

  for (let i = 0; i < totalEntries; i++) {
    if (ptr + 46 > bytes.length || view.getUint32(ptr, true) !== 0x02014b50) break;
    const method = view.getUint16(ptr + 10, true);
    const compSize = view.getUint32(ptr + 20, true);
    const fnLen = view.getUint16(ptr + 28, true);
    const exLen = view.getUint16(ptr + 30, true);
    const cmLen = view.getUint16(ptr + 32, true);
    const lfhOff = view.getUint32(ptr + 42, true);
    const name = dec.decode(bytes.subarray(ptr + 46, ptr + 46 + fnLen));
    ptr += 46 + fnLen + exLen + cmLen;
    if (!predicate || predicate(name)) {
      matched.push({ name, method, compSize, lfhOff });
    }
  }

  const out = {};
  for (let i = 0; i < matched.length; i++) {
    const info = matched[i];
    const lo = info.lfhOff;
    const fnLen = view.getUint16(lo + 26, true);
    const exLen = view.getUint16(lo + 28, true);
    const start = lo + 30 + fnLen + exLen;
    const slice = bytes.subarray(start, start + info.compSize);
    if (info.method === 0) {
      out[info.name] = dec.decode(slice);
    } else if (info.method === 8) {
      out[info.name] = await inflateRawBytesBrowser(slice);
    }
  }
  return out;
}

function parseSheetCellsLinearClient(xml, sharedStrings) {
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
      const cIdx = refM ? colRefToIdxClient(refM[1]) : autoCol;
      autoCol = cIdx + 1;
      const t = tM ? tM[1] : "";
      let val = "";
      if (t === "inlineStr") {
        const parts = [];
        for (const tm of body.matchAll(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g)) parts.push(decodeXmlEntitiesClient(tm[1]));
        val = parts.join("");
      } else {
        const vM = /<v>([\s\S]*?)<\/v>/.exec(body);
        if (vM) {
          if (t === "s") val = sharedStrings[Number(vM[1])] || "";
          else if (t === "str" || t === "b" || t === "e") val = decodeXmlEntitiesClient(vM[1]);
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

function mapForecastSiteToProyekClient(siteName) {
  const clean = String(siteName || "").replace(/\s+/g, " ").trim();
  if (!clean) return "";
  const list = Array.isArray(adminSettings.proyek) ? adminSettings.proyek : [];
  const byLow = new Map(list.map(p => [String(p || "").trim().toLowerCase(), p]));
  const low = clean.toLowerCase();
  if (byLow.has(low)) return byLow.get(low);
  if (low === "ut manado" || low === "manado") return byLow.get("ut-manado") || "UT-Manado";
  if (low === "balikpapan" || low === "branch balikpapan") return byLow.get("branch balikpapan") || "Branch Balikpapan";
  if (low === "tanjung enim" || low === "ptba tanjung enim") return byLow.get("branch tanjung enim") || "Branch Tanjung Enim";
  return "";
}

async function parseForecastWorkbookClient(arrayBuffer, fileName) {
  const metaFiles = await readZipEntriesSelective(arrayBuffer, n =>
    n === "xl/workbook.xml" || n === "xl/_rels/workbook.xml.rels" || n === "xl/sharedStrings.xml"
  );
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
    if (nameM && ridM && ridTarget[ridM[1]]) allSheets.push({ name: decodeXmlEntitiesClient(nameM[1]), path: ridTarget[ridM[1]] });
  }
  if (allSheets.length === 0) throw new Error("Tidak ada worksheet ditemukan dalam file Excel.");

  const sharedStrings = [];
  for (const m of ssXml.matchAll(/<si\b[^>]*>([\s\S]*?)<\/si>/g)) {
    const parts = [];
    for (const tm of m[1].matchAll(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g)) parts.push(decodeXmlEntitiesClient(tm[1]));
    sharedStrings.push(parts.join(""));
  }

  let targetSheets = allSheets.filter(s => /^summary/i.test(s.name.trim()));
  if (targetSheets.length === 0) targetSheets = allSheets.slice(0, 3);
  const targetPathSet = new Set(targetSheets.map(s => s.path));
  const sheetXmls = await readZipEntriesSelective(arrayBuffer, n => targetPathSet.has(n));
  const parsedSheets = {};
  targetSheets.forEach(s => {
    if (sheetXmls[s.path]) parsedSheets[s.name] = parseSheetCellsLinearClient(sheetXmls[s.path], sharedStrings);
  });

  const findMonthColumns = headerCells => {
    const mKeys = [
      ["jan", "januari", "january"], ["feb", "februari", "february"], ["mar", "maret", "march"],
      ["apr", "april"], ["mei", "may"], ["jun", "juni", "june"],
      ["jul", "juli", "july"], ["ags", "agt", "agu", "agustus", "august", "aug"],
      ["sep", "sept", "september"], ["okt", "oct", "oktober", "october"], ["nov", "november"],
      ["des", "dec", "desember", "december"]
    ];
    return mKeys.map(aliases => {
      for (let c = 0; c < headerCells.length; c++) {
        const txt = String(headerCells[c] || "").replace(/\s+/g, " ").trim().toLowerCase();
        if (!txt || txt.includes("jan-des")) continue;
        if (aliases.some(al => txt === al || new RegExp("\\b" + al + "\\b", "i").test(txt))) return c;
      }
      return -1;
    });
  };

  const byCustomer = [];
  const bySite = [];
  const byPartRaw = [];

  Object.keys(parsedSheets).forEach(sName => {
    const rows = parsedSheets[sName];
    if (!rows || rows.length === 0) return;
    let hdrRow = rows[0];
    for (let r = 0; r < Math.min(8, rows.length); r++) {
      if (findMonthColumns(rows[r].cells).filter(x => x >= 0).length >= 6) {
        hdrRow = rows[r];
        break;
      }
    }
    const mCols = findMonthColumns(hdrRow.cells);
    if (mCols.filter(x => x >= 0).length < 6) return;

    const hdrLow = hdrRow.cells.map(v => String(v || "").replace(/\s+/g, " ").trim().toLowerCase());
    const findColBy = preds => {
      for (let c = 0; c < hdrLow.length; c++) {
        if (preds.some(fn => fn(hdrLow[c]))) return c;
      }
      return -1;
    };
    const colPic = findColBy([h => h === "pic" || (h.includes("sales") && !h.includes("sum"))]);
    const colCust = findColBy([h => h.includes("customer") || h.includes("client") || h.includes("pelanggan")]);
    const colPart = findColBy([h => h.includes("part") || h.includes("lini") || h.includes("produk")]);
    const colSite = findColBy([h => h === "site" || h.includes("proyek") || h.includes("project") || h.includes("cabang")]);
    const colKat = findColBy([h => h.includes("kategori") || h.includes("category")]);
    const colTotal = findColBy([h => h.includes("total") || h.includes("jan-des")]);

    let curPic = "", curCust = "", curPart = "", curSite = "";
    rows.forEach(rowObj => {
      if (rowObj.rNum <= hdrRow.rNum) return;
      const c = rowObj.cells;
      const isTotal = c.some((v, idx) => idx <= 4 && /^(grand\s*total|total\s*keseluruhan|sub\s*total)$/i.test(String(v || "").trim()));
      if (isTotal) return;

      if (colPic >= 0 && c[colPic] !== undefined && String(c[colPic]).trim()) { curPic = String(c[colPic]).trim(); curCust = ""; curPart = ""; }
      if (colCust >= 0 && c[colCust] !== undefined && String(c[colCust]).trim()) { curCust = String(c[colCust]).trim(); curPart = ""; }
      if (colSite >= 0 && c[colSite] !== undefined && String(c[colSite]).trim()) { curSite = String(c[colSite]).trim(); }
      if (colPart >= 0 && c[colPart] !== undefined && String(c[colPart]).trim()) {
        curPart = String(c[colPart]).trim();
        if (colSite >= 0 && c[colSite] === undefined) curSite = "";
      }
      if (colSite >= 0 && c[colSite] !== undefined && String(c[colSite]).trim()) { curSite = String(c[colSite]).trim(); }

      const kat = colKat >= 0 && c[colKat] !== undefined ? String(c[colKat]).trim() : "";
      const monthly = mCols.map(ci => ci >= 0 ? Math.round((Number(c[ci]) || 0) * 100) / 100 : 0);
      const sumM = Math.round(monthly.reduce((s, v) => s + v, 0) * 100) / 100;
      const rawTot = colTotal >= 0 && c[colTotal] !== undefined ? Number(c[colTotal]) : sumM;
      const total = Math.round((Number.isFinite(rawTot) ? rawTot : sumM) * 100) / 100;
      if (!kat && !curSite && !curCust && total === 0 && monthly.every(v => v === 0)) return;

      if (colCust >= 0 && curCust) {
        byCustomer.push({ pic: curPic || "-", customer: curCust, part: curPart || "Lainnya", kategori: kat || "-", monthly, total });
      }
      if (colSite >= 0 && curSite) {
        bySite.push({ part: curPart || "Lainnya", site: curSite, mapped_proyek: mapForecastSiteToProyekClient(curSite), kategori: kat || "-", monthly, total });
      }
      if (colCust < 0 && colSite < 0 && colPart >= 0 && curPart) {
        byPartRaw.push({ part: curPart, monthly, total });
      }
    });
  });

  if (byCustomer.length === 0 && bySite.length === 0 && byPartRaw.length === 0) {
    throw new Error("Sheet SUMMARY / tabel Forecast Pendapatan 12 bulan tidak ditemukan di file ini.");
  }

  return {
    source_file: fileName || "Forecast 2027.xlsx",
    imported_at: new Date().toISOString(),
    imported_by: "Upload User",
    is_default_seed: false,
    detected_sheets: Object.keys(parsedSheets),
    by_part: bySite.length === 0 && byCustomer.length === 0 ? byPartRaw : undefined,
    by_site: bySite,
    by_customer: byCustomer
  };
}

// =========================================================
// LOAD DATA & POPULATE FILTER DROPDOWNS
// =========================================================
let compareSyncInProgress = false;
let lastCompareSyncAt = 0;
let compareSecurityEnabled = false;
let savedCogsRp = 0;
let cogsSimInitialized = false;

function parseRpCompareClient(s) {
  if (s === null || s === undefined || s === "") return 0;
  if (typeof s === "number") return Number.isFinite(s) && s >= 0 ? Math.round(s) : 0;
  let str = String(s).trim().replace(/[^0-9.,-]/g, "");
  if (!str) return 0;
  const hasDot = str.indexOf(".") >= 0;
  const hasComma = str.indexOf(",") >= 0;
  if (hasDot && hasComma) {
    str = str.lastIndexOf(".") < str.lastIndexOf(",")
      ? str.replace(/\./g, "").replace(",", ".")
      : str.replace(/,/g, "");
  } else if (hasDot) {
    if ((str.match(/\./g) || []).length > 1 || /^-?\d+\.\d{3}$/.test(str)) {
      str = str.replace(/\./g, "");
    }
  } else if (hasComma) {
    str = (str.match(/,/g) || []).length > 1 ? str.replace(/,/g, "") : str.replace(",", ".");
  }
  const n = parseFloat(str);
  return Number.isFinite(n) && n >= 0 ? Math.round(n) : 0;
}

function allocateTotalByWeights(totalAmount, weights) {
  const total = Math.max(0, Math.round(Number(totalAmount) || 0));
  const len = Array.isArray(weights) ? weights.length : 0;
  if (len === 0) return [];
  const out = Array(len).fill(0);
  if (total === 0) return out;
  const cleanWeights = weights.map(w => Math.max(0, Number(w) || 0));
  const weightSum = cleanWeights.reduce((s, w) => s + w, 0);
  const effectiveWeights = weightSum > 0 ? cleanWeights : Array(len).fill(1);
  const effSum = weightSum > 0 ? weightSum : len;
  let assigned = 0;
  let maxIdx = 0;
  let maxW = -1;
  for (let i = 0; i < len; i++) {
    if (effectiveWeights[i] > maxW) {
      maxW = effectiveWeights[i];
      maxIdx = i;
    }
    const share = Math.round(total * (effectiveWeights[i] / effSum));
    out[i] = share;
    assigned += share;
  }
  const diff = total - assigned;
  if (diff !== 0) {
    out[maxIdx] = Math.max(0, out[maxIdx] + diff);
  }
  return out;
}

function roundArrayToTargetSum(rawValues, exactTargetSum) {
  const arr = Array.isArray(rawValues) ? rawValues.map(v => Number(v) || 0) : [];
  if (arr.length === 0) return [];
  const rawSum = Number.isFinite(Number(exactTargetSum)) && Number(exactTargetSum) > 0
    ? Number(exactTargetSum)
    : arr.reduce((s, v) => s + v, 0);
  const targetTotal = Math.round(rawSum);
  const rounded = arr.map(v => Math.round(v));
  let diff = targetTotal - rounded.reduce((s, v) => s + v, 0);
  if (diff === 0) return rounded;

  const indices = arr.map((v, i) => ({ i, err: v - rounded[i], val: v }))
    .filter(x => x.val > 0)
    .sort((a, b) => diff > 0 ? (b.err - a.err) : (a.err - b.err));

  let ptr = 0;
  while (diff !== 0 && indices.length > 0) {
    const idx = indices[ptr % indices.length].i;
    if (diff > 0) {
      rounded[idx] += 1;
      diff -= 1;
    } else if (rounded[idx] > 0) {
      rounded[idx] -= 1;
      diff += 1;
    } else {
      break;
    }
    ptr++;
    if (ptr > indices.length * 4) break;
  }
  return rounded;
}

function getCurrentCogsInputValue() {
  const nEl = document.getElementById("cfCogsRp");
  if (!nEl) return 0;
  return parseRpCompareClient(nEl.value);
}

function updateCogsSimUiStatus() {
  const badge = document.getElementById("cogsSimSavedBadge");
  const revertBtn = document.getElementById("btnRevertCogsSimulasi");
  const curVal = getCurrentCogsInputValue();
  const isDirty = curVal !== savedCogsRp;
  if (badge) {
    badge.classList.toggle("is-dirty", isDirty);
    badge.classList.toggle("is-saved", !isDirty);
    badge.textContent = isDirty
      ? `✏️ Belum disimpan (Tersimpan: Rp ${fmtRp(savedCogsRp)})`
      : `✅ Tersimpan: Rp ${fmtRp(savedCogsRp)}`;
  }
  if (revertBtn) {
    revertBtn.hidden = !isDirty;
  }
}

async function refreshCompareDataFromServer(silent) {
  if (silent && compareSyncInProgress) return false;
  if (silent && compareSecurityEnabled && !adminAuthorization) return false;
  compareSyncInProgress = true;
  try {
    const [subData, fcResp, settingsResp, secResp] = await Promise.all([
      fetchWithAdminAuth("/api/submissions"),
      fetchWithAdminAuth("/api/forecast"),
      fetch("/api/settings", { cache: "no-store" }).then(r => r.json()),
      fetch("/api/security", { cache: "no-store" }).then(r => r.ok ? r.json() : null).catch(() => null)
    ]);
    if (secResp && typeof secResp.password_enabled === "boolean") {
      compareSecurityEnabled = secResp.password_enabled;
    }
    submissions = Array.isArray(subData) ? subData : [];
    if (fcResp && fcResp.forecast) forecastData = fcResp.forecast;
    if (settingsResp && typeof settingsResp === "object") {
      adminSettings = settingsResp;
      const srvCogsRp = parseRpCompareClient(adminSettings.compare_cogs_rp);
      const nEl = document.getElementById("cfCogsRp");
      const wasDirty = cogsSimInitialized && nEl && getCurrentCogsInputValue() !== savedCogsRp;
      savedCogsRp = srvCogsRp;
      if (!cogsSimInitialized || !wasDirty) {
        if (nEl && (!document.activeElement || document.activeElement !== nEl)) {
          nEl.value = fmtRp(srvCogsRp);
        }
        cogsSimInitialized = true;
      }
      updateCogsSimUiStatus();
    }
    lastCompareSyncAt = Date.now();
    populateCompareFilters();
    recalculateAndRenderCompare();
    return true;
  } catch (err) {
    if (!silent) throw err;
    return false;
  } finally {
    compareSyncInProgress = false;
  }
}

(async function initComparePage() {
  try {
    await refreshCompareDataFromServer(false);
  } catch (err) {
    console.error(err);
    const titleEl = document.getElementById("compareHeroTitle");
    const subEl = document.getElementById("compareHeroSub");
    if (titleEl) titleEl.textContent = "Gagal Memuat";
    if (subEl) subEl.textContent = err.message || "Gagal menghubungi server.";
    showCompareToast("Gagal memuat data Compare: " + err.message, "error");
  }
})();

try {
  if (typeof BroadcastChannel === "function") {
    const ch = new BroadcastChannel("budget2027_sync");
    ch.addEventListener("message", ev => {
      if (ev && ev.data && (ev.data.source === "kuesioner" || ev.data.source === "admin" || ev.data.source === "compare" || ev.data.source === "settings")) {
        refreshCompareDataFromServer(true).catch(() => {});
      }
    });
  }
  window.addEventListener("storage", ev => {
    if (ev && ev.key === "budget2027_last_sync_event" && ev.newValue) {
      refreshCompareDataFromServer(true).catch(() => {});
    }
  });
  const handleCompareFocus = () => {
    if (document.visibilityState === "hidden") return;
    if (Date.now() - lastCompareSyncAt < 2000) return;
    refreshCompareDataFromServer(true).catch(() => {});
  };
  document.addEventListener("visibilitychange", handleCompareFocus);
  window.addEventListener("focus", handleCompareFocus);
} catch (_e) {}

const DEFAULT_COMPARE_SITE_ALIASES = {
  "ut manado": "UT-Manado",
  "manado": "UT-Manado",
  "balikpapan": "Branch Balikpapan",
  "tanjung enim": "Branch Tanjung Enim",
  "ptba tanjung enim": "Branch Tanjung Enim"
};

function resolveForecastSiteToProyek(siteName) {
  const clean = String(siteName || "").replace(/\s+/g, " ").trim();
  if (!clean) return "";
  const low = clean.toLowerCase();
  const proyekList = Array.isArray(adminSettings && adminSettings.proyek) ? adminSettings.proyek : [];
  const byLow = new Map(proyekList.map(p => [String(p || "").trim().toLowerCase(), p]));

  const customMap = (adminSettings && adminSettings.forecast_site_map && typeof adminSettings.forecast_site_map === "object")
    ? adminSettings.forecast_site_map : {};
  const customKeys = Object.keys(customMap);
  for (let i = 0; i < customKeys.length; i++) {
    if (customKeys[i].replace(/\s+/g, " ").trim().toLowerCase() === low) {
      const val = String(customMap[customKeys[i]] || "").trim();
      if (!val || val === "__NONE__") return "";
      return byLow.get(val.toLowerCase()) || val;
    }
  }
  if (byLow.has(low)) return byLow.get(low);
  if (DEFAULT_COMPARE_SITE_ALIASES[low]) {
    const tgt = DEFAULT_COMPARE_SITE_ALIASES[low];
    return byLow.get(tgt.toLowerCase()) || tgt;
  }
  return "";
}

function populateCompareFilters() {
  const cfProyek = document.getElementById("cfProyek");
  const cfPart = document.getElementById("cfPart");
  const cfKategori = document.getElementById("cfKategori");
  const cfDept = document.getElementById("cfDept");

  const proyekSet = new Set();
  (adminSettings.proyek || []).forEach(p => { if (p) proyekSet.add(p); });
  (submissions || []).forEach(s => { if (s.proyek) proyekSet.add(s.proyek); });
  const siteList = Array.isArray(forecastData.by_site) ? forecastData.by_site : [];
  siteList.forEach(r => {
    const label = resolveForecastSiteToProyek(r.site) || r.site;
    if (label) proyekSet.add(label);
  });

  if (cfProyek) {
    const cur = cfProyek.value;
    cfProyek.innerHTML = '<option value="">Semua Proyek &amp; Site</option>';
    Array.from(proyekSet).sort().forEach(p => {
      const opt = document.createElement("option");
      opt.value = p;
      opt.textContent = p;
      cfProyek.appendChild(opt);
    });
    if (cur && proyekSet.has(cur)) cfProyek.value = cur;
  }

  const partSet = new Set();
  (forecastData.by_part || []).forEach(p => { if (p.part) partSet.add(p.part); });
  siteList.forEach(r => { if (r.part) partSet.add(r.part); });
  if (cfPart) {
    const cur = cfPart.value;
    cfPart.innerHTML = '<option value="">Semua Lini (AC PART, Electrical, LV, MANPOWER)</option>';
    Array.from(partSet).sort().forEach(p => {
      const opt = document.createElement("option");
      opt.value = p;
      opt.textContent = p;
      cfPart.appendChild(opt);
    });
    if (cur && partSet.has(cur)) cfPart.value = cur;
  }

  const katSet = new Set();
  siteList.forEach(r => { if (r.kategori && r.kategori !== "-") katSet.add(r.kategori); });
  (forecastData.by_customer || []).forEach(r => { if (r.kategori && r.kategori !== "-") katSet.add(r.kategori); });
  if (cfKategori) {
    const cur = cfKategori.value;
    cfKategori.innerHTML = '<option value="">Semua Kategori</option>';
    Array.from(katSet).sort().forEach(k => {
      const opt = document.createElement("option");
      opt.value = k;
      opt.textContent = k;
      cfKategori.appendChild(opt);
    });
    if (cur && katSet.has(cur)) cfKategori.value = cur;
  }

  const deptSet = new Set();
  (adminSettings.departemen || []).forEach(d => { if (d) deptSet.add(d); });
  (submissions || []).forEach(s => { if (s.departemen) deptSet.add(s.departemen); });
  if (cfDept) {
    const cur = cfDept.value;
    cfDept.innerHTML = '<option value="">Semua Departemen</option>';
    Array.from(deptSet).sort().forEach(d => {
      const opt = document.createElement("option");
      opt.value = d;
      opt.textContent = d;
      cfDept.appendChild(opt);
    });
    if (cur && deptSet.has(cur)) cfDept.value = cur;
  }

  const picSet = new Set();
  (forecastData.by_customer || []).forEach(r => { if (r.pic && r.pic !== "-") picSet.add(r.pic); });
  const fCustPic = document.getElementById("fCustPic");
  if (fCustPic) {
    const cur = fCustPic.value;
    fCustPic.innerHTML = '<option value="">Semua PIC Sales</option>';
    Array.from(picSet).sort().forEach(p => {
      const opt = document.createElement("option");
      opt.value = p;
      opt.textContent = p;
      fCustPic.appendChild(opt);
    });
    if (cur && picSet.has(cur)) fCustPic.value = cur;
  }
}

// =========================================================
// CORE P&L CALCULATION ENGINE (COMPARE BIAYA VS FORECAST)
// =========================================================
function getCompareAssetConfig() {
  const th = Number(adminSettings && adminSettings.asset_threshold);
  const dy = Number(adminSettings && adminSettings.depreciation_years);
  return {
    threshold: Number.isFinite(th) && th >= 0 ? th : 5000000,
    depYears: Number.isFinite(dy) && dy > 0 ? dy : 5
  };
}

function normalizeCompareLiniTag(val) {
  const raw = String(val || "").trim().toUpperCase().replace(/\s+/g, " ");
  if (!raw) return "";
  if (raw === "LV" || raw === "BUDGET LV" || raw === "SEWA KENDARAAN") return "LV";
  if (raw === "MANPOWER" || raw === "MAN POWER" || raw === "HR SALARY" || raw === "SALARY") return "MANPOWER";
  if (raw === "UMUM" || raw === "OPERASIONAL" || raw === "NON" || raw === "AC PART" || raw === "ELECTRICAL") return "UMUM";
  return "";
}

function inferDefaultCompareLini(akunName, departemen, detailNama) {
  const akLow = String(akunName || "").trim().toLowerCase();
  const nmLow = String(detailNama || "").trim().toLowerCase();
  const deptUp = String(departemen || "").trim().toUpperCase();
  if (akLow === "biaya sewa kendaraan") return "LV";
  if (/(\bhr\s*salary\b|\bbiaya\s*gaji\b|\bgaji\b|\bsalary\b|\bupah\b|\bpayroll\b|\bman\s*power\b|\bmanpower\b)/i.test(akLow)) return "MANPOWER";
  if (deptUp === "HR" && /(\bgaji\b|\bsalary\b|\bupah\b|\bpayroll\b|\btunjangan\b|\bman\s*power\b|\bmanpower\b)/i.test(akLow + " " + nmLow)) return "MANPOWER";
  return "UMUM";
}

function getEffectiveCompareLini(akunName, departemen, itemObj, detailObj) {
  const diTag = detailObj ? normalizeCompareLiniTag(detailObj.compare_lini) : "";
  if (diTag) return diTag;
  const itTag = itemObj ? normalizeCompareLiniTag(itemObj.compare_lini) : "";
  if (itTag) return itTag;
  return inferDefaultCompareLini(akunName, departemen, detailObj && detailObj.nama);
}

function getComparePartFilterMode(selPart) {
  const raw = String(selPart || "").trim().toUpperCase().replace(/\s+/g, " ");
  if (!raw) return "ALL";
  if (raw === "LV" || raw === "BUDGET LV") return "LV";
  if (raw === "MANPOWER" || raw === "MAN POWER" || raw === "HR SALARY") return "MANPOWER";
  return "OTHER"; // AC PART, Electrical, dll -> Total biaya dikurangi LV & MANPOWER
}

function shouldIncludeCompareLini(effectiveLini, partFilterMode) {
  if (partFilterMode === "ALL") return true;
  if (partFilterMode === "LV") return effectiveLini === "LV";
  if (partFilterMode === "MANPOWER") return effectiveLini === "MANPOWER";
  return effectiveLini !== "LV" && effectiveLini !== "MANPOWER";
}

function computeSubmissionMonthlyCosts(subList, costBasis, selPart) {
  const { threshold, depYears } = getCompareAssetConfig();
  const partFilterMode = getComparePartFilterMode(selPart);
  const monthlyKuesioner = Array(12).fill(0);
  const monthlyDep = Array(12).fill(0);
  const byDept = {};
  const byProyek = {};
  const liniTotals = { LV: 0, MANPOWER: 0, UMUM: 0 };
  const liniCounts = { LV: 0, MANPOWER: 0, UMUM: 0 };

  (subList || []).forEach(s => {
    const deptKey = String(s.departemen || "(Tanpa Dept)").trim();
    const proyekKey = String(s.proyek || "(Tanpa Proyek)").trim();
    if (!byDept[deptKey]) byDept[deptKey] = { dept: deptKey, kuesioner: 0, dep: 0, total: 0 };
    if (!byProyek[proyekKey]) byProyek[proyekKey] = { proyek: proyekKey, monthly: Array(12).fill(0), total: 0 };

    let subAssetTotalIncluded = 0;
    const subAssetByLini = { LV: 0, MANPOWER: 0, UMUM: 0 };

    (s.items || []).forEach(it => {
      if (it.skipped) return;
      const akunLow = String(it.akun || "").trim().toLowerCase();
      const isAssetTrackable = akunLow === "biaya peralatan kerja" || akunLow === "biaya perlengkapan kantor";
      const details = Array.isArray(it.detail_items) ? it.detail_items : [];
      const itemMonthly = Array(12).fill(0);

      if (details.length > 0) {
        details.forEach(di => {
          const qty = Number(di.qty) || 0;
          const harga = Number(di.harga) || 0;
          const rowTotal = Number(di.total) || (qty * harga);
          const isAsset = isAssetTrackable && harga >= threshold;
          const effLini = getEffectiveCompareLini(it.akun, s.departemen, it, di);
          const includeRow = shouldIncludeCompareLini(effLini, partFilterMode);
          const mult = di.bulan === "setiap_bulan" ? 12 : 1;

          if (isAsset) {
            subAssetByLini[effLini] = (subAssetByLini[effLini] || 0) + (rowTotal * mult);
            if (includeRow) subAssetTotalIncluded += rowTotal * mult;
          }
          if (!(costBasis === "pnl_acc" && isAsset)) {
            liniTotals[effLini] = (liniTotals[effLini] || 0) + (rowTotal * mult);
            if (rowTotal > 0) liniCounts[effLini] = (liniCounts[effLini] || 0) + 1;
          }
          if (!includeRow) return;
          if (costBasis === "pnl_acc" && isAsset) {
            return; // CAPEX tidak dibebankan sekaligus pada basis P&L Akuntansi
          }
          if (di.bulan === "setiap_bulan") {
            for (let m = 0; m < 12; m++) itemMonthly[m] += rowTotal;
          } else {
            const mIdx = MONTH_KEYS.indexOf(String(di.bulan || "").toLowerCase());
            if (mIdx >= 0) itemMonthly[mIdx] += rowTotal;
          }
        });
      } else {
        const effLini = getEffectiveCompareLini(it.akun, s.departemen, it, null);
        const includeAcc = shouldIncludeCompareLini(effLini, partFilterMode);
        let accSum = 0;
        for (let m = 0; m < 12; m++) {
          const v = Number(it[MONTH_KEYS[m]]) || 0;
          accSum += v;
          if (includeAcc) itemMonthly[m] += v;
        }
        liniTotals[effLini] = (liniTotals[effLini] || 0) + accSum;
        if (accSum > 0) liniCounts[effLini] = (liniCounts[effLini] || 0) + 1;
      }

      const itemSum = itemMonthly.reduce((a, b) => a + b, 0);
      byDept[deptKey].kuesioner += itemSum;
      for (let m = 0; m < 12; m++) {
        monthlyKuesioner[m] += itemMonthly[m];
        byProyek[proyekKey].monthly[m] += itemMonthly[m];
        byProyek[proyekKey].total += itemMonthly[m];
      }
    });

    if (costBasis !== "cash_only") {
      ["LV", "MANPOWER", "UMUM"].forEach(lk => {
        if (subAssetByLini[lk] > 0) {
          liniTotals[lk] += (subAssetByLini[lk] / depYears);
        }
      });
    }

    const subDepMonthly = costBasis === "cash_only" ? 0 : (subAssetTotalIncluded / depYears / 12);
    if (subDepMonthly > 0) {
      byDept[deptKey].dep += subDepMonthly * 12;
      for (let m = 0; m < 12; m++) {
        monthlyDep[m] += subDepMonthly;
        byProyek[proyekKey].monthly[m] += subDepMonthly;
        byProyek[proyekKey].total += subDepMonthly;
      }
    }
    byDept[deptKey].total = byDept[deptKey].kuesioner + byDept[deptKey].dep;
  });

  return {
    partFilterMode,
    liniSummary: {
      lv: Math.round(liniTotals.LV),
      manpower: Math.round(liniTotals.MANPOWER),
      umum: Math.round(liniTotals.UMUM),
      total_all: Math.round(liniTotals.LV + liniTotals.MANPOWER + liniTotals.UMUM),
      lv_count: liniCounts.LV,
      manpower_count: liniCounts.MANPOWER,
      umum_count: liniCounts.UMUM
    },
    monthlyKuesioner: monthlyKuesioner.map(v => Math.round(v)),
    monthlyDep: monthlyDep.map(v => Math.round(v)),
    byDept: Object.values(byDept).filter(d => d.total > 0 || partFilterMode === "ALL").sort((a, b) => b.total - a.total),
    byProyek
  };
}

function recalculateAndRenderCompare() {
  const selProyek = (document.getElementById("cfProyek") && document.getElementById("cfProyek").value) || "";
  const selPart = (document.getElementById("cfPart") && document.getElementById("cfPart").value) || "";
  const selKat = (document.getElementById("cfKategori") && document.getElementById("cfKategori").value) || "";
  const selDept = (document.getElementById("cfDept") && document.getElementById("cfDept").value) || "";
  const costBasis = (document.getElementById("cfCostBasis") && document.getElementById("cfCostBasis").value) || "dashboard_std";
  const cogsRp = getCurrentCogsInputValue();

  // 1. Filter Kuesioner Submissions
  const filteredSubs = (submissions || []).filter(s => {
    if (selProyek && String(s.proyek || "").trim().toLowerCase() !== selProyek.toLowerCase()) return false;
    if (selDept && String(s.departemen || "").trim() !== selDept) return false;
    return true;
  });
  const costRes = computeSubmissionMonthlyCosts(filteredSubs, costBasis, selPart);

  // 2. Filter Forecast Rows (SUMMARY 2 -> Site/Part/Kategori, fallback ke by_customer/by_part)
  const rawSites = Array.isArray(forecastData.by_site) ? forecastData.by_site : [];
  const rawCusts = Array.isArray(forecastData.by_customer) ? forecastData.by_customer : [];
  const filteredSites = rawSites.filter(r => {
    const canonProj = resolveForecastSiteToProyek(r.site) || r.site;
    if (selProyek && String(canonProj || "").toLowerCase() !== selProyek.toLowerCase() && String(r.site || "").toLowerCase() !== selProyek.toLowerCase()) return false;
    if (selPart && r.part !== selPart) return false;
    if (selKat && r.kategori !== selKat) return false;
    return true;
  });
  const filteredCustomers = rawCusts.filter(r => {
    if (selPart && r.part !== selPart) return false;
    if (selKat && r.kategori !== selKat) return false;
    return true;
  });

  const revMonthly = Array(12).fill(0);
  let exactRevTotal = 0;
  const partMap = new Map();
  if (rawSites.length > 0) {
    filteredSites.forEach(r => {
      for (let m = 0; m < 12; m++) revMonthly[m] += Number(r.monthly && r.monthly[m]) || 0;
      exactRevTotal += Number(r.total) || 0;
      if (!partMap.has(r.part)) partMap.set(r.part, { part: r.part, monthly: Array(12).fill(0), total: 0 });
      const pm = partMap.get(r.part);
      for (let m = 0; m < 12; m++) pm.monthly[m] += Number(r.monthly && r.monthly[m]) || 0;
      pm.total += Number(r.total) || 0;
    });
  } else if (filteredCustomers.length > 0 && !selProyek) {
    filteredCustomers.forEach(r => {
      for (let m = 0; m < 12; m++) revMonthly[m] += Number(r.monthly && r.monthly[m]) || 0;
      exactRevTotal += Number(r.total) || 0;
      if (!partMap.has(r.part)) partMap.set(r.part, { part: r.part, monthly: Array(12).fill(0), total: 0 });
      const pm = partMap.get(r.part);
      for (let m = 0; m < 12; m++) pm.monthly[m] += Number(r.monthly && r.monthly[m]) || 0;
      pm.total += Number(r.total) || 0;
    });
  } else if (!selProyek && !selKat && Array.isArray(forecastData.by_part)) {
    (forecastData.by_part || []).forEach(p => {
      if (selPart && p.part !== selPart) return;
      for (let m = 0; m < 12; m++) revMonthly[m] += Number(p.monthly && p.monthly[m]) || 0;
      exactRevTotal += Number(p.total) || 0;
      partMap.set(p.part, Object.assign({}, p));
    });
  }

  // 3. Build Monthly P&L Array (Jan..Des) — selaraskan pembulatan bulanan agar total persis sama dengan sum Excel
  const roundedRevMonthly = roundArrayToTargetSum(revMonthly, exactRevTotal);
  const monthlyCogsAlloc = allocateTotalByWeights(cogsRp, revMonthly);
  let cumulativeProfit = 0;
  const monthlyRows = MONTH_LABELS.map((lbl, idx) => {
    const rev = roundedRevMonthly[idx] || 0;
    const ck = costRes.monthlyKuesioner[idx];
    const cd = costRes.monthlyDep[idx];
    const cogs = monthlyCogsAlloc[idx] || 0;
    const totalCost = ck + cd + cogs;
    const profit = rev - totalCost;
    const marginPct = rev > 0 ? (profit / rev) * 100 : (totalCost > 0 ? -100 : 0);
    cumulativeProfit += profit;
    return {
      idx,
      label: lbl,
      short: MONTH_SHORT[idx],
      revenue: rev,
      cost_kuesioner: ck,
      cost_dep: cd,
      cost_cogs: cogs,
      total_cost: totalCost,
      profit,
      margin_pct: marginPct,
      cumulative_profit: cumulativeProfit
    };
  });

  const totRev = monthlyRows.reduce((s, r) => s + r.revenue, 0);
  const totCk = monthlyRows.reduce((s, r) => s + r.cost_kuesioner, 0);
  const totDep = monthlyRows.reduce((s, r) => s + r.cost_dep, 0);
  const totCogs = monthlyRows.reduce((s, r) => s + r.cost_cogs, 0);
  const totCost = totCk + totDep + totCogs;
  const netProfit = totRev - totCost;
  const netMarginPct = totRev > 0 ? (netProfit / totRev) * 100 : (totCost > 0 ? -100 : 0);

  // 4. Build Per Site / Proyek Merge Map
  const siteMergeMap = new Map();
  const appProjSet = new Set((adminSettings.proyek || []).map(p => String(p || "").toLowerCase()));
  filteredSites.forEach(r => {
    const resolvedProj = resolveForecastSiteToProyek(r.site);
    const canon = resolvedProj || r.site || "-";
    const key = canon.toLowerCase();
    if (!siteMergeMap.has(key)) {
      siteMergeMap.set(key, {
        name: canon,
        raw_sites: new Set(),
        is_kuesioner_proyek: appProjSet.has(key) || !!resolvedProj,
        revenue: 0,
        cost_kuesioner: 0
      });
    }
    const entry = siteMergeMap.get(key);
    if (appProjSet.has(key) || resolvedProj) entry.is_kuesioner_proyek = true;
    entry.raw_sites.add(r.site);
    entry.revenue += Number(r.total) || 0;
  });

  Object.keys(costRes.byProyek).forEach(pName => {
    const projCost = costRes.byProyek[pName].total;
    if (costRes.partFilterMode !== "ALL" && projCost <= 0) return;
    const key = pName.toLowerCase();
    if (!siteMergeMap.has(key)) {
      siteMergeMap.set(key, {
        name: pName,
        raw_sites: new Set(),
        is_kuesioner_proyek: true,
        revenue: 0,
        cost_kuesioner: 0
      });
    }
    siteMergeMap.get(key).cost_kuesioner += projCost;
  });

  const siteEntries = Array.from(siteMergeMap.values());
  const exactSiteRevSum = siteEntries.reduce((s, it) => s + (Number(it.revenue) || 0), 0);
  const roundedSiteRevs = roundArrayToTargetSum(siteEntries.map(it => it.revenue), exactSiteRevSum);
  const siteCogsAlloc = allocateTotalByWeights(cogsRp, siteEntries.map(it => it.revenue));
  const siteRows = siteEntries.map((item, sIdx) => {
    const rev = roundedSiteRevs[sIdx] || 0;
    const ck = Math.round(item.cost_kuesioner);
    const cogs = siteCogsAlloc[sIdx] || 0;
    const totalCost = ck + cogs;
    const profit = rev - totalCost;
    const marginPct = rev > 0 ? (profit / rev) * 100 : (totalCost > 0 ? -100 : 0);
    const mergedRawList = Array.from(item.raw_sites).filter(s => s && s.toLowerCase() !== item.name.toLowerCase());
    const mergedNote = mergedRawList.length > 0 ? ` [Site: ${mergedRawList.join(", ")}]` : "";
    let mappingLabel = "Hanya Forecast (Non-Proyek Kuesioner)";
    if (item.is_kuesioner_proyek && rev > 0 && ck > 0) mappingLabel = "Match Proyek & Forecast" + mergedNote;
    else if (item.is_kuesioner_proyek && ck > 0) mappingLabel = "Cost Proyek Kuesioner (Tanpa Forecast)";
    else if (item.is_kuesioner_proyek && rev > 0) mappingLabel = "Terdaftar Proyek (Belum Input Biaya)" + mergedNote;
    return {
      name: item.name,
      is_matched: item.is_kuesioner_proyek,
      mapping_label: mappingLabel,
      revenue: rev,
      cost_kuesioner: ck,
      cost_cogs: cogs,
      total_cost: totalCost,
      profit,
      margin_pct: marginPct
    };
  }).sort((a, b) => Math.abs(b.revenue - b.total_cost) - Math.abs(a.revenue - a.total_cost));

  const partRows = Array.from(partMap.values()).sort((a, b) => b.total - a.total);

  lastCompareResult = {
    filters: { selProyek, selPart, selKat, selDept, costBasis, cogsRp },
    partFilterMode: costRes.partFilterMode,
    liniSummary: costRes.liniSummary,
    totals: {
      revenue: totRev,
      cost_kuesioner: totCk,
      cost_dep: totDep,
      cost_cogs: totCogs,
      total_cost: totCost,
      profit: netProfit,
      margin_pct: netMarginPct
    },
    monthlyRows,
    siteRows,
    partRows,
    costByDept: costRes.byDept,
    customers: filteredCustomers,
    filteredSubCount: filteredSubs.length
  };

  renderCompareHeroAndKpi(lastCompareResult);
  drawCompareCharts();
  renderComparePnlTable();
  renderCompareSiteTable();
  renderCompareCustomerTable();
  renderComparePartTable();
}

function renderCompareHeroAndKpi(res) {
  const { totals, monthlyRows, partRows, filters } = res;
  const isProfit = totals.profit >= 0;
  const hero = document.getElementById("compareHeroBanner");
  const statusPill = document.getElementById("compareStatusPill");
  const heroTitle = document.getElementById("compareHeroTitle");
  const heroSub = document.getElementById("compareHeroSub");
  const btnResetDefault = document.getElementById("btnResetForecastDefault");
  const metaText = document.getElementById("forecastMetaText");

  if (hero) {
    hero.classList.toggle("is-profit", isProfit);
    hero.classList.toggle("is-loss", !isProfit);
  }
  if (statusPill) {
    statusPill.textContent = isProfit
      ? `🟢 PROYEKSI UNTUNG / SURPLUS (${totals.margin_pct.toFixed(1)}% MARGIN)`
      : `🔴 PROYEKSI RUGI / DEFISIT (${totals.margin_pct.toFixed(1)}% MARGIN)`;
  }
  if (heroTitle) heroTitle.textContent = fmtSignedRp(totals.profit);
  if (heroSub) {
    const ratio = totals.total_cost > 0 ? (totals.revenue / totals.total_cost).toFixed(2) + "x" : "∞";
    const fcName = forecastData.source_file || "-";
    const basisTxt = filters.costBasis === "cash_only"
      ? "Cashflow Kuesioner (Tanpa Depresiasi)"
      : (filters.costBasis === "pnl_acc" ? "Akuntansi P&L (Non-CAPEX + Depresiasi)" : "Standar Dashboard (Belanja + Depresiasi)");
    heroSub.innerHTML =
      `Forecast Pendapatan <b>${fmtCompactRp(totals.revenue)}</b> vs Total Biaya <b>${fmtCompactRp(totals.total_cost)}</b> &bull; Rasio Cover Pendapatan: <b>${ratio}</b><br>` +
      `File Forecast: <b>${escapeHtml(fcName)}</b> (${forecastData.by_customer.length} Customer, ${forecastData.by_site.length} Baris Site) &bull; Basis: <b>${escapeHtml(basisTxt)}</b>`;
  }
  if (btnResetDefault) {
    btnResetDefault.hidden = !!(forecastData.is_default_seed || forecastData.source_type === "default_file");
  }
  if (metaText) {
    const impClock = forecastData.imported_at ? new Date(forecastData.imported_at).toLocaleString("id-ID") : "-";
    const tag = (forecastData.is_default_seed || forecastData.source_type === "default_file")
      ? '<span class="badge badge-akun">File Bawaan Project</span>'
      : '<span class="badge" style="background:#dbeafe;color:#1e40af;">Upload Custom Aktif</span>';
    metaText.innerHTML =
      `${tag} <strong>${escapeHtml(forecastData.source_file || "-")}</strong> &bull; Diperbarui: <b>${escapeHtml(impClock)}</b> &bull; Sheet terbaca: <code>${escapeHtml((forecastData.detected_sheets || []).join(", ") || "SUMMARY")}</code>`;
  }

  const kpiGrid = document.getElementById("compareKpiGrid");
  const partRuleBanner = document.getElementById("comparePartRuleBanner");
  const pMode = res.partFilterMode || "ALL";
  const ls = res.liniSummary || { lv: 0, manpower: 0, umum: 0, total_all: 0, lv_count: 0, manpower_count: 0, umum_count: 0 };
  let costLiniRuleLabel = "Semua Lini Bisnis (Total Seluruh Biaya Kuesioner)";
  if (pMode === "LV") {
    costLiniRuleLabel = "🚗 Lini LV: Dibandingkan dengan Biaya Sewa Kendaraan / Budget LV";
  } else if (pMode === "MANPOWER") {
    costLiniRuleLabel = "👷 Lini MANPOWER: Dibandingkan dengan Budget Manpower / HR Salary";
  } else if (pMode === "OTHER") {
    costLiniRuleLabel = `⚙️ Lini ${filters.selPart}: Total Biaya Dikurangi (Budget LV + Budget Manpower)`;
  }
  if (partRuleBanner) {
    let activeRuleHtml = "";
    if (pMode === "LV") {
      activeRuleHtml = `<span>🚗 <strong>Mode Compare Lini LV Aktif:</strong> Pendapatan Forecast <b>LV</b> dibandingkan khusus dengan <b>Biaya Sewa Kendaraan / item bertanda Budget LV</b> (<b>Rp ${fmtRp(totals.cost_kuesioner + totals.cost_dep)}</b> dari ${ls.lv_count} baris item).</span>`;
    } else if (pMode === "MANPOWER") {
      activeRuleHtml = `<span>👷 <strong>Mode Compare Lini MANPOWER Aktif:</strong> Pendapatan Forecast <b>MANPOWER</b> dibandingkan khusus dengan <b>data inputan HR Salary / item bertanda Budget Manpower</b> (<b>Rp ${fmtRp(totals.cost_kuesioner + totals.cost_dep)}</b> dari ${ls.manpower_count} baris item).${ls.manpower === 0 ? ' <em style="color:#b45309;">(Tips: Tandai akun/item Gaji di menu Kuesioner dengan 👷 Budget Manpower)</em>' : ""}</span>`;
    } else if (pMode === "OTHER") {
      activeRuleHtml = `<span>⚙️ <strong>Mode Compare Lini ${escapeHtml(filters.selPart)} Aktif:</strong> Total Biaya Kuesioner (<b>Rp ${fmtRp(ls.total_all)}</b>) dikurangi 2 parameter [🚗 Budget LV <b>Rp ${fmtRp(ls.lv)}</b> + 👷 Budget Manpower <b>Rp ${fmtRp(ls.manpower)}</b>] = <b>Rp ${fmtRp(totals.cost_kuesioner + totals.cost_dep)}</b>.</span>`;
    } else {
      activeRuleHtml = `<span>🧩 <strong>Komposisi Biaya per Parameter Lini:</strong> Total Semua Biaya <b>Rp ${fmtRp(ls.total_all)}</b> &bull; 🚗 Budget LV (Sewa Kendaraan): <b>Rp ${fmtRp(ls.lv)}</b> &bull; 👷 Budget Manpower (HR Salary): <b>Rp ${fmtRp(ls.manpower)}</b> &bull; ⚙️ Operasional AC Part / Electrical: <b>Rp ${fmtRp(ls.umum)}</b></span>`;
    }
    partRuleBanner.innerHTML = `${activeRuleHtml}<a href="index.html" style="font-weight:700;color:#1d4ed8;text-decoration:none;white-space:nowrap;">🏷️ Atur Penanda LV / Manpower di Kuesioner &rarr;</a>`;
  }
  if (kpiGrid) {
    const avgRev = Math.round(totals.revenue / 12);
    const avgCost = Math.round(totals.total_cost / 12);
    const costRatioPct = totals.revenue > 0 ? ((totals.total_cost / totals.revenue) * 100).toFixed(1) : "0.0";
    kpiGrid.innerHTML = `
      <div class="compare-kpi-card is-rev">
        <div class="compare-kpi-title">📈 Forecast Pendapatan 2027</div>
        <div class="compare-kpi-val" style="color:#0369a1;">Rp ${fmtRp(totals.revenue)}</div>
        <div class="compare-kpi-sub">Rata-rata <b>Rp ${fmtRp(avgRev)}/bln</b> &bull; ${partRows.length} lini bisnis</div>
      </div>
      <div class="compare-kpi-card is-cost">
        <div class="compare-kpi-title">💸 Total Beban &amp; Biaya Budget</div>
        <div class="compare-kpi-val" style="color:#c2410c;">Rp ${fmtRp(totals.total_cost)}</div>
        <div class="compare-kpi-sub">Kuesioner: <b>${fmtCompactRp(totals.cost_kuesioner)}</b> &bull; Dep: <b>${fmtCompactRp(totals.cost_dep)}</b>${totals.cost_cogs > 0 ? ` &bull; Simulasi HPP: <b>${fmtCompactRp(totals.cost_cogs)}</b>` : ""}<br><span style="color:#1e40af;font-weight:600;">${escapeHtml(costLiniRuleLabel)}</span></div>
      </div>
      <div class="compare-kpi-card ${isProfit ? "is-profit" : "is-loss"}">
        <div class="compare-kpi-title">${isProfit ? "🏆 Estimasi Keuntungan Bersih" : "⚠️ Estimasi Kerugian Bersih"}</div>
        <div class="compare-kpi-val" style="color:${isProfit ? "#047857" : "#dc2626"};">${fmtSignedRp(totals.profit)}</div>
        <div class="compare-kpi-sub">${isProfit ? "🟢 Surplus aman menutup biaya" : "🔴 Biaya melebihi proyeksi pendapatan"} (${fmtCompactRp(Math.round(totals.profit / 12))}/bln)</div>
      </div>
      <div class="compare-kpi-card is-margin">
        <div class="compare-kpi-title">📊 Net Margin &amp; Cost Ratio</div>
        <div class="compare-kpi-val" style="color:#6d28d9;">${totals.margin_pct.toFixed(1)}% <span style="font-size:.82rem;color:#64748b;font-weight:700;">Net Margin</span></div>
        <div class="compare-kpi-sub">Rasio Biaya / Pendapatan: <b>${costRatioPct}%</b> &bull; ${res.filteredSubCount} pengisian kuesioner terhitung</div>
      </div>
    `;
  }

  const insightsEl = document.getElementById("compareInsightsStrip");
  if (insightsEl) {
    const sortedByProfit = monthlyRows.slice().sort((a, b) => b.profit - a.profit);
    const bestM = sortedByProfit[0];
    const worstM = sortedByProfit[sortedByProfit.length - 1];
    const topPart = partRows[0];
    const topPartPct = totals.revenue > 0 && topPart ? ((topPart.total / totals.revenue) * 100).toFixed(1) : "0.0";
    const topDept = res.costByDept[0];
    insightsEl.innerHTML = `
      <div class="compare-insight-pill" style="border-left-color:#059669;">
        <div class="lbl">🌟 Bulan Paling Untung</div>
        <div class="val">${bestM ? `${bestM.label} (${fmtCompactRp(bestM.profit)})` : "-"}</div>
      </div>
      <div class="compare-insight-pill" style="border-left-color:#d97706;">
        <div class="lbl">🔎 Bulan Margin Terketat</div>
        <div class="val">${worstM ? `${worstM.label} (${worstM.margin_pct.toFixed(1)}%)` : "-"}</div>
      </div>
      <div class="compare-insight-pill" style="border-left-color:#0284c7;">
        <div class="lbl">🧩 Penyumbang Sales Terbesar</div>
        <div class="val">${topPart ? `${escapeHtml(topPart.part)} (${topPartPct}%)` : "-"}</div>
      </div>
      <div class="compare-insight-pill" style="border-left-color:#dc2626;">
        <div class="lbl">🏢 Departemen Biaya Terbesar</div>
        <div class="val">${topDept ? `${escapeHtml(topDept.dept)} (${fmtCompactRp(topDept.total)})` : "Belum ada biaya"}</div>
      </div>
    `;
  }
}

const COMPARE_PALETTE = [
  "#0284c7", "#059669", "#7c3aed", "#f59e0b", "#ec4899", "#14b8a6", "#6366f1", "#ef4444"
];

function drawCompareCharts() {
  if (!lastCompareResult || typeof Chart === "undefined") return;
  const { monthlyRows, siteRows, partRows, costByDept } = lastCompareResult;

  // 1. Combo Chart: Monthly Revenue vs Cost Bars + Net Profit Line
  const c1 = document.getElementById("chartCompareMonthlyPnL");
  if (c1) {
    if (compareCharts.monthly) compareCharts.monthly.destroy();
    compareCharts.monthly = new Chart(c1, {
      type: "bar",
      data: {
        labels: MONTH_SHORT,
        datasets: [
          {
            label: "Forecast Pendapatan",
            data: monthlyRows.map(r => r.revenue),
            backgroundColor: "rgba(16, 185, 129, 0.82)",
            borderColor: "#059669",
            borderWidth: 1,
            borderRadius: 5,
            order: 2
          },
          {
            label: "Total Biaya Budget",
            data: monthlyRows.map(r => r.total_cost),
            backgroundColor: "rgba(249, 115, 22, 0.84)",
            borderColor: "#ea580c",
            borderWidth: 1,
            borderRadius: 5,
            order: 3
          },
          {
            type: "line",
            label: "Laba / (Rugi) Bersih",
            data: monthlyRows.map(r => r.profit),
            borderColor: "#1d4ed8",
            backgroundColor: "#1d4ed8",
            borderWidth: 3,
            pointRadius: 4,
            pointBackgroundColor: monthlyRows.map(r => r.profit >= 0 ? "#1d4ed8" : "#dc2626"),
            tension: 0.25,
            order: 1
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
              title: items => (items && items.length ? MONTH_LABELS[items[0].dataIndex] + " 2027" : ""),
              label: ctx => `${ctx.dataset.label}: ${fmtSignedRp(ctx.raw)}`,
              afterBody: items => {
                if (!items || !items.length) return [];
                const mr = monthlyRows[items[0].dataIndex];
                return [`Net Margin: ${mr.margin_pct.toFixed(1)}%`];
              }
            }
          }
        },
        scales: {
          y: { ticks: { callback: v => (compareMaskNumbers ? "" : fmtCompactRp(v)), font: { size: 10 } } }
        }
      }
    });
  }

  // 2. Cumulative Profit Area Chart
  const c2 = document.getElementById("chartCompareCumulative");
  if (c2) {
    if (compareCharts.cumulative) compareCharts.cumulative.destroy();
    const lastCum = monthlyRows.length ? monthlyRows[monthlyRows.length - 1].cumulative_profit : 0;
    const isPos = lastCum >= 0;
    compareCharts.cumulative = new Chart(c2, {
      type: "line",
      data: {
        labels: MONTH_SHORT,
        datasets: [{
          label: "Akumulasi Laba/(Rugi) 2027",
          data: monthlyRows.map(r => r.cumulative_profit),
          borderColor: isPos ? "#059669" : "#dc2626",
          backgroundColor: isPos ? "rgba(16, 185, 129, 0.18)" : "rgba(220, 38, 38, 0.16)",
          fill: true,
          borderWidth: 3,
          pointRadius: 4,
          tension: 0.25
        }]
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        plugins: {
          legend: { position: "bottom" },
          tooltip: { callbacks: { label: ctx => "Kumulatif: " + fmtSignedRp(ctx.raw) } }
        },
        scales: {
          y: { ticks: { callback: v => (compareMaskNumbers ? "" : fmtCompactRp(v)), font: { size: 10 } } }
        }
      }
    });
  }

  // 3. Site Comparison Chart
  const c3 = document.getElementById("chartCompareSite");
  if (c3) {
    if (compareCharts.site) compareCharts.site.destroy();
    const mode = (document.getElementById("cfSiteChartMode") && document.getElementById("cfSiteChartMode").value) || "matched";
    let picked = siteRows.slice();
    if (mode === "matched") {
      const matchedFirst = picked.filter(s => s.is_matched);
      const others = picked.filter(s => !s.is_matched).sort((a, b) => b.revenue - a.revenue);
      picked = matchedFirst.sort((a, b) => (b.revenue + b.total_cost) - (a.revenue + a.total_cost)).concat(others).slice(0, 10);
    } else if (mode === "top_revenue") {
      picked = picked.sort((a, b) => b.revenue - a.revenue).slice(0, 10);
    } else {
      picked = picked.sort((a, b) => b.profit - a.profit).slice(0, 10);
    }
    compareCharts.site = new Chart(c3, {
      type: "bar",
      data: {
        labels: picked.map(s => s.name),
        datasets: [
          { label: "Pendapatan", data: picked.map(s => s.revenue), backgroundColor: "rgba(2, 132, 199, 0.84)", borderRadius: 4 },
          { label: "Total Biaya", data: picked.map(s => s.total_cost), backgroundColor: "rgba(234, 88, 12, 0.84)", borderRadius: 4 },
          { label: "Laba/(Rugi)", data: picked.map(s => s.profit), backgroundColor: picked.map(s => s.profit >= 0 ? "rgba(5, 150, 105, 0.84)" : "rgba(220, 38, 38, 0.84)"), borderRadius: 4 }
        ]
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        plugins: {
          legend: { position: "bottom", labels: { boxWidth: 11, font: { size: 11 } } },
          tooltip: { callbacks: { label: ctx => `${ctx.dataset.label}: ${fmtSignedRp(ctx.raw)}` } }
        },
        scales: {
          y: { ticks: { callback: v => (compareMaskNumbers ? "" : fmtCompactRp(v)), font: { size: 10 } } },
          x: { ticks: { font: { size: 10 } } }
        }
      }
    });
  }

  // 4. Part II Doughnut
  const c4 = document.getElementById("chartComparePart");
  if (c4) {
    if (compareCharts.part) compareCharts.part.destroy();
    const totalP = partRows.reduce((s, p) => s + p.total, 0);
    compareCharts.part = new Chart(c4, {
      type: "doughnut",
      data: {
        labels: partRows.map(p => p.part),
        datasets: [{
          data: partRows.map(p => p.total),
          backgroundColor: partRows.map((_, i) => COMPARE_PALETTE[i % COMPARE_PALETTE.length]),
          borderWidth: 2,
          borderColor: "#ffffff"
        }]
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        cutout: "56%",
        plugins: {
          legend: { position: "right", labels: { boxWidth: 12, font: { size: 11 } } },
          tooltip: {
            callbacks: {
              label: ctx => {
                const v = Number(ctx.raw) || 0;
                const pct = totalP > 0 ? ((v / totalP) * 100).toFixed(1) : "0.0";
                return `${ctx.label}: Rp ${fmtRp(v)} (${pct}%)`;
              }
            }
          }
        }
      }
    });
  }

  // 5. Kuesioner Cost by Dept Horizontal Bar
  const c5 = document.getElementById("chartCompareCostDept");
  if (c5) {
    if (compareCharts.costDept) compareCharts.costDept.destroy();
    const topDepts = costByDept.slice(0, 10);
    compareCharts.costDept = new Chart(c5, {
      type: "bar",
      data: {
        labels: topDepts.map(d => d.dept),
        datasets: [
          { label: "Belanja Kuesioner", data: topDepts.map(d => Math.round(d.kuesioner)), backgroundColor: "rgba(37, 99, 235, 0.82)", borderRadius: 5 },
          { label: "Depresiasi Otomatis", data: topDepts.map(d => Math.round(d.dep)), backgroundColor: "rgba(124, 58, 237, 0.82)", borderRadius: 5 }
        ]
      },
      options: {
        indexAxis: "y",
        responsive: true,
        maintainAspectRatio: false,
        plugins: {
          legend: { position: "bottom", labels: { boxWidth: 11, font: { size: 11 } } },
          tooltip: { callbacks: { label: ctx => `${ctx.dataset.label}: Rp ${fmtRp(ctx.raw)}` } }
        },
        scales: {
          x: { stacked: true, ticks: { callback: v => (compareMaskNumbers ? "" : fmtCompactRp(v)), font: { size: 10 } } },
          y: { stacked: true, ticks: { font: { size: 11 } } }
        }
      }
    });
  }
}

// =========================================================
// TABBED TABLES RENDERING
// =========================================================
function switchCompareTab(tabName) {
  currentCompareTab = tabName || "pnl";
  const tabs = [
    { key: "pnl", btn: "tabBtnComparePnl", panel: "panelComparePnl" },
    { key: "site", btn: "tabBtnCompareSite", panel: "panelCompareSite" },
    { key: "customer", btn: "tabBtnCompareCustomer", panel: "panelCompareCustomer" },
    { key: "part", btn: "tabBtnComparePart", panel: "panelComparePart" }
  ];
  tabs.forEach(t => {
    const b = document.getElementById(t.btn);
    const p = document.getElementById(t.panel);
    const active = t.key === currentCompareTab;
    if (b) b.classList.toggle("active", active);
    if (p) p.hidden = !active;
  });
}

function renderComparePnlTable() {
  if (!lastCompareResult) return;
  const { monthlyRows, totals } = lastCompareResult;
  const qGrid = document.getElementById("compareQuarterGrid");
  if (qGrid) {
    qGrid.innerHTML = [0, 1, 2, 3].map(qi => {
      const slice = monthlyRows.slice(qi * 3, qi * 3 + 3);
      const qRev = slice.reduce((s, r) => s + r.revenue, 0);
      const qCost = slice.reduce((s, r) => s + r.total_cost, 0);
      const qProf = qRev - qCost;
      const qMarg = qRev > 0 ? ((qProf / qRev) * 100).toFixed(1) : "0.0";
      return `
        <div class="quarter-pill" style="border-left:4px solid ${qProf >= 0 ? "#059669" : "#dc2626"};text-align:left;padding:10px 12px;">
          <div class="ql">Q${qi + 1} (${MONTH_SHORT[qi * 3]}–${MONTH_SHORT[qi * 3 + 2]})</div>
          <div class="qv" style="color:${qProf >= 0 ? "#047857" : "#dc2626"};">${fmtSignedRp(qProf)}</div>
          <div class="qp">Sales ${fmtCompactRp(qRev)} &bull; Biaya ${fmtCompactRp(qCost)} &bull; Margin <b>${qMarg}%</b></div>
        </div>
      `;
    }).join("");
  }

  const tb = document.getElementById("tbodyComparePnl");
  const tf = document.getElementById("tfootComparePnl");
  if (tb) {
    tb.innerHTML = monthlyRows.map(r => {
      const cls = r.profit >= 0 ? "compare-pos" : "compare-neg";
      const badge = r.profit >= 0 ? '<span class="badge-profit">🟢 UNTUNG</span>' : '<span class="badge-loss">🔴 RUGI</span>';
      return `
        <tr>
          <td style="font-weight:700;">${escapeHtml(r.label)}</td>
          <td style="text-align:right;font-variant-numeric:tabular-nums;">Rp ${fmtRp(r.revenue)}</td>
          <td style="text-align:right;font-variant-numeric:tabular-nums;">Rp ${fmtRp(r.cost_kuesioner)}</td>
          <td style="text-align:right;font-variant-numeric:tabular-nums;">Rp ${fmtRp(r.cost_dep)}</td>
          <td style="text-align:right;font-variant-numeric:tabular-nums;">Rp ${fmtRp(r.cost_cogs)}</td>
          <td style="text-align:right;font-weight:700;font-variant-numeric:tabular-nums;">Rp ${fmtRp(r.total_cost)}</td>
          <td style="text-align:right;font-variant-numeric:tabular-nums;" class="${cls}">${fmtSignedRp(r.profit)}</td>
          <td style="text-align:right;font-variant-numeric:tabular-nums;" class="${cls}">${r.margin_pct.toFixed(1)}%</td>
          <td style="text-align:right;font-variant-numeric:tabular-nums;" class="${r.cumulative_profit >= 0 ? "compare-pos" : "compare-neg"}">${fmtSignedRp(r.cumulative_profit)}</td>
          <td style="text-align:center;">${badge}</td>
        </tr>
      `;
    }).join("");
  }
  if (tf) {
    const cls = totals.profit >= 0 ? "compare-pos" : "compare-neg";
    const badge = totals.profit >= 0 ? '<span class="badge-profit">🟢 SURPLUS 2027</span>' : '<span class="badge-loss">🔴 DEFISIT 2027</span>';
    tf.innerHTML = `
      <tr style="background:#e2e8f0;font-weight:800;">
        <td>TOTAL 2027</td>
        <td style="text-align:right;">Rp ${fmtRp(totals.revenue)}</td>
        <td style="text-align:right;">Rp ${fmtRp(totals.cost_kuesioner)}</td>
        <td style="text-align:right;">Rp ${fmtRp(totals.cost_dep)}</td>
        <td style="text-align:right;">Rp ${fmtRp(totals.cost_cogs)}</td>
        <td style="text-align:right;">Rp ${fmtRp(totals.total_cost)}</td>
        <td style="text-align:right;" class="${cls}">${fmtSignedRp(totals.profit)}</td>
        <td style="text-align:right;" class="${cls}">${totals.margin_pct.toFixed(1)}%</td>
        <td style="text-align:right;" class="${cls}">${fmtSignedRp(totals.profit)}</td>
        <td style="text-align:center;">${badge}</td>
      </tr>
    `;
  }
}

function renderCompareSiteTable() {
  if (!lastCompareResult) return;
  const q = ((document.getElementById("searchCompareSite") && document.getElementById("searchCompareSite").value) || "").trim().toLowerCase();
  const mode = (document.getElementById("fSiteStatusFilter") && document.getElementById("fSiteStatusFilter").value) || "all";
  const rows = lastCompareResult.siteRows.filter(r => {
    if (q && !`${r.name} ${r.mapping_label}`.toLowerCase().includes(q)) return false;
    if (mode === "matched" && !r.is_matched) return false;
    if (mode === "forecast_only" && r.is_matched) return false;
    if (mode === "profit" && r.profit < 0) return false;
    if (mode === "loss" && r.profit >= 0) return false;
    return true;
  });

  const tb = document.getElementById("tbodyCompareSite");
  const tf = document.getElementById("tfootCompareSite");
  if (tb) {
    tb.innerHTML = rows.length === 0
      ? '<tr><td colspan="10" class="muted" style="text-align:center;padding:18px;">Tidak ada data Site / Proyek yang cocok.</td></tr>'
      : rows.map((r, idx) => {
        const cls = r.profit >= 0 ? "compare-pos" : "compare-neg";
        const statusBadge = r.revenue === 0 && r.total_cost > 0
          ? '<span class="badge-neutral">Cost Center</span>'
          : (r.profit >= 0 ? '<span class="badge-profit">🟢 UNTUNG</span>' : '<span class="badge-loss">🔴 RUGI</span>');
        const mapBadge = r.is_matched
          ? `<span class="badge badge-akun">${escapeHtml(r.mapping_label)}</span>`
          : `<span class="muted" style="font-size:.78rem;">${escapeHtml(r.mapping_label)}</span>`;
        return `
          <tr>
            <td style="text-align:center;">${idx + 1}</td>
            <td style="font-weight:700;">${escapeHtml(r.name)}</td>
            <td>${mapBadge}</td>
            <td style="text-align:right;font-variant-numeric:tabular-nums;">Rp ${fmtRp(r.revenue)}</td>
            <td style="text-align:right;font-variant-numeric:tabular-nums;">Rp ${fmtRp(r.cost_kuesioner)}</td>
            <td style="text-align:right;font-variant-numeric:tabular-nums;">Rp ${fmtRp(r.cost_cogs)}</td>
            <td style="text-align:right;font-weight:700;font-variant-numeric:tabular-nums;">Rp ${fmtRp(r.total_cost)}</td>
            <td style="text-align:right;font-variant-numeric:tabular-nums;" class="${cls}">${fmtSignedRp(r.profit)}</td>
            <td style="text-align:right;font-variant-numeric:tabular-nums;" class="${cls}">${r.margin_pct.toFixed(1)}%</td>
            <td style="text-align:center;">${statusBadge}</td>
          </tr>
        `;
      }).join("");
  }
  if (tf) {
    const sumRev = rows.reduce((s, r) => s + r.revenue, 0);
    const sumCk = rows.reduce((s, r) => s + r.cost_kuesioner, 0);
    const sumCogs = rows.reduce((s, r) => s + r.cost_cogs, 0);
    const sumTotCost = rows.reduce((s, r) => s + r.total_cost, 0);
    const sumProf = sumRev - sumTotCost;
    const sumMarg = sumRev > 0 ? ((sumProf / sumRev) * 100).toFixed(1) : "0.0";
    tf.innerHTML = `
      <tr style="background:#e2e8f0;font-weight:800;">
        <td colspan="3" style="text-align:right;">TOTAL (${rows.length} Site/Proyek):</td>
        <td style="text-align:right;">Rp ${fmtRp(sumRev)}</td>
        <td style="text-align:right;">Rp ${fmtRp(sumCk)}</td>
        <td style="text-align:right;">Rp ${fmtRp(sumCogs)}</td>
        <td style="text-align:right;">Rp ${fmtRp(sumTotCost)}</td>
        <td style="text-align:right;" class="${sumProf >= 0 ? "compare-pos" : "compare-neg"}">${fmtSignedRp(sumProf)}</td>
        <td style="text-align:right;">${sumMarg}%</td>
        <td></td>
      </tr>
    `;
  }
}

function renderCompareCustomerTable() {
  if (!lastCompareResult) return;
  const q = ((document.getElementById("searchCompareCust") && document.getElementById("searchCompareCust").value) || "").trim().toLowerCase();
  const selPic = (document.getElementById("fCustPic") && document.getElementById("fCustPic").value) || "";
  const allCust = lastCompareResult.customers || [];
  const totalAll = allCust.reduce((s, r) => s + (Number(r.total) || 0), 0);

  const rows = allCust.filter(r => {
    if (selPic && r.pic !== selPic) return false;
    if (q && !`${r.pic} ${r.customer} ${r.part} ${r.kategori}`.toLowerCase().includes(q)) return false;
    return true;
  });

  const tb = document.getElementById("tbodyCompareCustomer");
  const tf = document.getElementById("tfootCompareCustomer");
  if (tb) {
    tb.innerHTML = rows.length === 0
      ? '<tr><td colspan="19" class="muted" style="text-align:center;padding:18px;">Tidak ada data Forecast Customer yang cocok.</td></tr>'
      : rows.map((r, idx) => {
        const share = totalAll > 0 ? ((r.total / totalAll) * 100).toFixed(2) : "0.00";
        return `
          <tr>
            <td style="text-align:center;">${idx + 1}</td>
            <td style="font-weight:600;">${escapeHtml(r.pic)}</td>
            <td style="font-weight:700;color:#0f172a;">${escapeHtml(r.customer)}</td>
            <td><span class="badge badge-akun">${escapeHtml(r.part)}</span></td>
            <td>${escapeHtml(r.kategori)}</td>
            ${r.monthly.map(mv => `<td class="mon" style="text-align:right;font-variant-numeric:tabular-nums;">${mv > 0 ? fmtRp(mv) : "0"}</td>`).join("")}
            <td style="text-align:right;font-weight:800;color:#1e3a8a;font-variant-numeric:tabular-nums;">Rp ${fmtRp(r.total)}</td>
            <td style="text-align:right;font-weight:700;">${share}%</td>
          </tr>
        `;
      }).join("");
  }
  if (tf) {
    const sumM = Array.from({ length: 12 }, (_, m) => rows.reduce((s, r) => s + (Number(r.monthly[m]) || 0), 0));
    const sumT = rows.reduce((s, r) => s + (Number(r.total) || 0), 0);
    tf.innerHTML = `
      <tr style="background:#e2e8f0;font-weight:800;">
        <td colspan="5" style="text-align:right;">TOTAL (${rows.length} Baris):</td>
        ${sumM.map(v => `<td class="mon" style="text-align:right;">${fmtRp(v)}</td>`).join("")}
        <td style="text-align:right;color:#1e3a8a;">Rp ${fmtRp(sumT)}</td>
        <td style="text-align:right;">${totalAll > 0 ? ((sumT / totalAll) * 100).toFixed(1) : "0.0"}%</td>
      </tr>
    `;
  }
}

function renderComparePartTable() {
  if (!lastCompareResult) return;
  const parts = lastCompareResult.partRows || [];
  const totAll = parts.reduce((s, p) => s + p.total, 0);
  const tb = document.getElementById("tbodyComparePart");
  const tf = document.getElementById("tfootComparePart");
  if (tb) {
    tb.innerHTML = parts.length === 0
      ? '<tr><td colspan="15" class="muted" style="text-align:center;padding:18px;">Belum ada data Lini Bisnis Forecast.</td></tr>'
      : parts.map(p => {
        const pct = totAll > 0 ? ((p.total / totAll) * 100).toFixed(1) : "0.0";
        return `
          <tr>
            <td style="font-weight:800;color:#1e3a8a;">${escapeHtml(p.part)}</td>
            ${p.monthly.map(mv => `<td class="mon" style="text-align:right;font-variant-numeric:tabular-nums;">${mv > 0 ? fmtRp(mv) : "0"}</td>`).join("")}
            <td style="text-align:right;font-weight:800;color:#047857;font-variant-numeric:tabular-nums;">Rp ${fmtRp(p.total)}</td>
            <td style="text-align:right;font-weight:700;">${pct}%</td>
          </tr>
        `;
      }).join("");
  }
  if (tf) {
    const sumM = Array.from({ length: 12 }, (_, m) => parts.reduce((s, p) => s + (Number(p.monthly[m]) || 0), 0));
    tf.innerHTML = `
      <tr style="background:#e2e8f0;font-weight:800;">
        <td>GRAND TOTAL</td>
        ${sumM.map(v => `<td class="mon" style="text-align:right;">${fmtRp(v)}</td>`).join("")}
        <td style="text-align:right;color:#1e3a8a;">Rp ${fmtRp(totAll)}</td>
        <td style="text-align:right;">100.0%</td>
      </tr>
    `;
  }
}

// =========================================================
// UPLOAD EXCEL FORECAST, TEMPLATE, RESET & EXPORTS
// =========================================================
function syncCogsSimulation(val) {
  const nEl = document.getElementById("cfCogsRp");
  const parsed = parseRpCompareClient(val);
  if (nEl && document.activeElement !== nEl) {
    nEl.value = fmtRp(parsed);
  }
  updateCogsSimUiStatus();
  recalculateAndRenderCompare();
}

function commitCogsInputFormatting() {
  const nEl = document.getElementById("cfCogsRp");
  const normalized = getCurrentCogsInputValue();
  if (nEl) nEl.value = fmtRp(normalized);
  updateCogsSimUiStatus();
  recalculateAndRenderCompare();
}

function setCogsRp(rp) {
  const nEl = document.getElementById("cfCogsRp");
  const normalized = parseRpCompareClient(rp);
  if (nEl) nEl.value = fmtRp(normalized);
  updateCogsSimUiStatus();
  recalculateAndRenderCompare();
}

function revertCogsToSaved() {
  setCogsRp(savedCogsRp);
  showCompareToast(`Dikembalikan ke angka simulasi tersimpan (Rp ${fmtRp(savedCogsRp)}).`, "info");
}

async function saveCogsSimulationSetting() {
  const btn = document.getElementById("btnSaveCogsSimulasi");
  const nEl = document.getElementById("cfCogsRp");
  const rp = getCurrentCogsInputValue();
  if (nEl) nEl.value = fmtRp(rp);
  if (btn) btn.disabled = true;
  try {
    const res = await fetchWithAdminAuth("/api/compare/simulasi-hpp", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ cogs_rp: rp })
    });
    if (!res || !res.ok) throw new Error((res && res.error) || "Gagal menyimpan simulasi.");
    savedCogsRp = parseRpCompareClient(res.compare_cogs_rp);
    adminSettings.compare_cogs_rp = savedCogsRp;
    cogsSimInitialized = true;
    if (nEl) nEl.value = fmtRp(savedCogsRp);
    updateCogsSimUiStatus();
    recalculateAndRenderCompare();
    try {
      const payload = { ts: Date.now(), source: "compare", action: "simulasi-hpp", cogs_rp: savedCogsRp };
      if (typeof BroadcastChannel === "function") {
        new BroadcastChannel("budget2027_sync").postMessage(payload);
      }
      localStorage.setItem("budget2027_last_sync_event", JSON.stringify(payload));
    } catch (_e) {}
    showCompareToast(`💾 Settingan simulasi HPP (Rp ${fmtRp(savedCogsRp)}) berhasil disimpan!`, "success");
  } catch (err) {
    showCompareToast("Gagal menyimpan simulasi HPP: " + err.message, "error");
  } finally {
    if (btn) btn.disabled = false;
  }
}

function resetCompareFilters() {
  ["cfProyek", "cfPart", "cfKategori", "cfDept"].forEach(id => {
    const el = document.getElementById(id);
    if (el) el.value = "";
  });
  const basisEl = document.getElementById("cfCostBasis");
  if (basisEl) basisEl.value = "dashboard_std";
  setCogsRp(savedCogsRp);
}

function onCompareDragOver(ev) {
  ev.preventDefault();
  const dz = document.getElementById("compareDropzone");
  if (dz) dz.classList.add("is-dragover");
}

function onCompareDragLeave(ev) {
  ev.preventDefault();
  const dz = document.getElementById("compareDropzone");
  if (dz) dz.classList.remove("is-dragover");
}

function onCompareDrop(ev) {
  ev.preventDefault();
  const dz = document.getElementById("compareDropzone");
  if (dz) dz.classList.remove("is-dragover");
  const file = ev.dataTransfer && ev.dataTransfer.files && ev.dataTransfer.files[0];
  if (file) processUploadedForecastFile(file);
}

async function handleForecastExcelFile(inputEl) {
  const file = inputEl && inputEl.files && inputEl.files[0];
  if (!file) return;
  try {
    await processUploadedForecastFile(file);
  } finally {
    inputEl.value = "";
  }
}

async function processUploadedForecastFile(file) {
  const statusEl = document.getElementById("forecastUploadStatus");
  if (statusEl) statusEl.textContent = "⏳ Membaca & menganalisa Excel Forecast...";
  try {
    const buf = await file.arrayBuffer();
    let savedRes;
    try {
      const parsed = await parseForecastWorkbookClient(buf, file.name);
      savedRes = await fetchWithAdminAuth("/api/forecast", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ forecast: parsed })
      });
    } catch (clientErr) {
      if (String(clientErr.message) !== "BROWSER_NO_DECOMPRESSION_STREAM") throw clientErr;
      const bytes = new Uint8Array(buf);
      let binary = "";
      for (let i = 0; i < bytes.length; i += 0x8000) {
        binary += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
      }
      savedRes = await fetchWithAdminAuth("/api/forecast/import-excel", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ file_name: file.name, file_base64: btoa(binary) })
      });
    }
    if (savedRes && savedRes.forecast) {
      forecastData = savedRes.forecast;
      populateCompareFilters();
      recalculateAndRenderCompare();
      if (statusEl) statusEl.textContent = `✅ Berhasil memuat ${file.name} (${fmtCompactRp(forecastData.total_pendapatan)})`;
      showCompareToast(`✅ Forecast "${file.name}" (${fmtCompactRp(forecastData.total_pendapatan)}) berhasil diimpor!`, "success");
    }
  } catch (err) {
    if (statusEl) statusEl.textContent = "❌ " + err.message;
    showCompareToast("Gagal mengimpor Excel Forecast: " + err.message, "error");
  }
}

function downloadForecastTemplateExcel() {
  window.location.href = "/api/forecast/template-excel?" + Date.now();
  showCompareToast("Mengunduh Template Excel Forecast Pendapatan 2027...", "info");
}

async function resetForecastToDefault() {
  if (!window.confirm("Kembalikan sumber Forecast 2027 ke file bawaan project?")) return;
  try {
    const res = await fetchWithAdminAuth("/api/forecast", { method: "DELETE" });
    if (res && res.forecast) forecastData = res.forecast;
    populateCompareFilters();
    recalculateAndRenderCompare();
    showCompareToast("♻️ Data Forecast dikembalikan ke file bawaan project.", "success");
  } catch (err) {
    showCompareToast("Gagal reset Forecast: " + err.message, "error");
  }
}

async function exportCompareExcel() {
  if (!lastCompareResult) return;
  try {
    const costBasisEl = document.getElementById("cfCostBasis");
    const basisLbl = costBasisEl && costBasisEl.options && costBasisEl.selectedIndex >= 0
      ? costBasisEl.options[costBasisEl.selectedIndex].textContent
      : "Standar Dashboard";
    const resp = await fetchWithAdminAuth("/api/compare/export-excel", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        monthly_rows: lastCompareResult.monthlyRows,
        site_rows: lastCompareResult.siteRows,
        part_rows: lastCompareResult.partRows,
        customer_rows: lastCompareResult.customers,
        meta: {
          source_file: forecastData.source_file || "-",
          cost_mode_label: basisLbl,
          cogs_rp: lastCompareResult.filters.cogsRp
        }
      })
    });
    const blob = await resp.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `Compare_Budget_vs_Forecast_2027_${new Date().toISOString().slice(0, 10)}.xlsx`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
    showCompareToast("✅ Laporan Compare Profit & Loss (.xlsx) berhasil diunduh.", "success");
  } catch (err) {
    showCompareToast("Gagal mengekspor Excel Compare: " + err.message, "error");
  }
}

function canvasRoundRectClient(ctx, x, y, w, h, r) {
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

function exportCompareJpg() {
  if (!lastCompareResult) return;
  const canvas = document.createElement("canvas");
  const ctx = canvas && typeof canvas.getContext === "function" ? canvas.getContext("2d") : null;
  if (!ctx || typeof ctx.fillRect !== "function") {
    showCompareToast("Browser tidak mendukung export gambar JPG.", "error");
    return;
  }

  const { totals, monthlyRows, filters } = lastCompareResult;
  const isProfit = totals.profit >= 0;
  const W = 1440;
  const padX = 32;
  const innerW = W - padX * 2;
  const fontFamily = '"Plus Jakarta Sans", "Segoe UI", Arial, sans-serif';

  const chartList = [
    { id: "chartCompareMonthlyPnL", title: "📈 Tren Bulanan: Pendapatan vs Biaya vs Laba/(Rugi)" },
    { id: "chartCompareCumulative", title: "🚀 Trajektori Laba / (Rugi) Kumulatif 2027" },
    { id: "chartCompareSite", title: "📍 Compare Pendapatan vs Biaya per Proyek / Site" },
    { id: "chartComparePart", title: "🍩 Komposisi Forecast Pendapatan per Lini (Part II)" }
  ];

  const bannerH = 96;
  const kpiH = 74;
  const chartGap = 16;
  const chartW = (innerW - chartGap) / 2;
  const chartH = 285;
  const tblHdrH = 38;
  const rowH = 32;
  const H = 24 + bannerH + 14 + kpiH + 18 + chartH * 2 + chartGap + 24 + tblHdrH + (monthlyRows.length + 1) * rowH + 54;

  const scale = H > 5500 ? 1 : 2;
  canvas.width = W * scale;
  canvas.height = H * scale;
  ctx.scale(scale, scale);

  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, W, H);

  let y = 24;
  const grad = ctx.createLinearGradient(padX, y, W - padX, y + bannerH);
  grad.addColorStop(0, isProfit ? "#065f46" : "#991b1b");
  grad.addColorStop(1, isProfit ? "#059669" : "#dc2626");
  ctx.fillStyle = grad;
  canvasRoundRectClient(ctx, padX, y, innerW, bannerH, 12);
  ctx.fill();

  ctx.fillStyle = "#ffffff";
  ctx.textBaseline = "middle";
  ctx.textAlign = "left";
  ctx.font = `800 21px ${fontFamily}`;
  ctx.fillText(`⚖️ Compare Profit & Loss 2027 — ${isProfit ? "SURPLUS / UNTUNG" : "DEFISIT / RUGI"}: ${fmtSignedRp(totals.profit)} (${totals.margin_pct.toFixed(1)}%)`, padX + 22, y + 34);
  ctx.font = `500 12.5px ${fontFamily}`;
  ctx.fillStyle = "rgba(255,255,255,0.92)";
  ctx.fillText(`Forecast: ${forecastData.source_file || "-"}   |   Simulasi HPP: Rp ${fmtRp(filters.cogsRp)}   |   Dicetak: ${new Date().toLocaleDateString("id-ID", { day: "2-digit", month: "short", year: "numeric" })}`, padX + 22, y + 66);

  y += bannerH + 14;
  const boxes = [
    { lbl: "Forecast Pendapatan 2027", val: `Rp ${fmtRp(totals.revenue)}`, fg: "#0369a1", bg: "#eff6ff", br: "#bae6fd" },
    { lbl: "Total Biaya + Simulasi HPP", val: `Rp ${fmtRp(totals.total_cost)}`, fg: "#c2410c", bg: "#fff7ed", br: "#fed7aa" },
    { lbl: isProfit ? "Estimasi Keuntungan Bersih" : "Estimasi Kerugian Bersih", val: fmtSignedRp(totals.profit), fg: isProfit ? "#047857" : "#dc2626", bg: isProfit ? "#ecfdf5" : "#fef2f2", br: isProfit ? "#a7f3d0" : "#fecaca" }
  ];
  const bw = (innerW - 28) / 3;
  boxes.forEach((b, i) => {
    const bx = padX + i * (bw + 14);
    ctx.fillStyle = b.bg;
    canvasRoundRectClient(ctx, bx, y, bw, kpiH, 10);
    ctx.fill();
    ctx.strokeStyle = b.br;
    ctx.lineWidth = 1.4;
    ctx.stroke();
    ctx.fillStyle = "#475569";
    ctx.font = `600 12px ${fontFamily}`;
    ctx.fillText(b.lbl, bx + 16, y + 22);
    ctx.fillStyle = b.fg;
    ctx.font = `800 18.5px ${fontFamily}`;
    ctx.fillText(b.val, bx + 16, y + 49);
  });

  y += kpiH + 18;
  chartList.forEach((cm, ci) => {
    const cx = padX + (ci % 2) * (chartW + chartGap);
    const cy = y + Math.floor(ci / 2) * (chartH + chartGap);
    ctx.fillStyle = "#ffffff";
    canvasRoundRectClient(ctx, cx, cy, chartW, chartH, 10);
    ctx.fill();
    ctx.strokeStyle = "#cbd5e1";
    ctx.lineWidth = 1.2;
    ctx.stroke();

    ctx.textAlign = "left";
    ctx.fillStyle = "#1e3a8a";
    ctx.font = `700 12.5px ${fontFamily}`;
    ctx.fillText(cm.title, cx + 14, cy + 20);

    const src = document.getElementById(cm.id);
    if (src && Number(src.width) > 0 && Number(src.height) > 0 && typeof ctx.drawImage === "function") {
      const boxW = chartW - 24;
      const boxH = chartH - 46;
      const fs = Math.min(boxW / src.width, boxH / src.height);
      const dw = src.width * fs;
      const dh = src.height * fs;
      ctx.drawImage(src, cx + 12 + (boxW - dw) / 2, cy + 36 + (boxH - dh) / 2, dw, dh);
    }
  });

  y += chartH * 2 + chartGap + 24;
  ctx.fillStyle = "#0f172a";
  ctx.fillRect(padX, y, innerW, tblHdrH);
  const cols = [
    { lbl: "Bulan 2027", w: 140, align: "left" },
    { lbl: "Forecast Pendapatan", w: 230, align: "right" },
    { lbl: "Biaya Kuesioner+Dep", w: 230, align: "right" },
    { lbl: "Simulasi HPP", w: 200, align: "right" },
    { lbl: "Total Biaya", w: 220, align: "right" },
    { lbl: "Laba / (Rugi)", w: 236, align: "right" },
    { lbl: "Margin %", w: 120, align: "center" }
  ];
  let hx = padX;
  cols.forEach(c => {
    ctx.fillStyle = "#ffffff";
    ctx.font = `700 12px ${fontFamily}`;
    ctx.textAlign = c.align;
    const tx = c.align === "right" ? hx + c.w - 10 : (c.align === "center" ? hx + c.w / 2 : hx + 12);
    ctx.fillText(c.lbl, tx, y + tblHdrH / 2);
    hx += c.w;
  });
  y += tblHdrH;

  const renderTblRow = (r, isFoot, ri) => {
    ctx.fillStyle = isFoot ? "#e2e8f0" : (ri % 2 === 1 ? "#f8fafc" : "#ffffff");
    ctx.fillRect(padX, y, innerW, rowH);
    const vals = [
      r.label,
      `Rp ${fmtRp(r.revenue)}`,
      `Rp ${fmtRp(r.cost_kuesioner + r.cost_dep)}`,
      `Rp ${fmtRp(r.cost_cogs)}`,
      `Rp ${fmtRp(r.total_cost)}`,
      fmtSignedRp(r.profit),
      `${r.margin_pct.toFixed(1)}%`
    ];
    let rx = padX;
    cols.forEach((c, ci) => {
      ctx.font = `${isFoot || ci >= 4 ? "700" : "500"} 12px ${fontFamily}`;
      ctx.fillStyle = ci === 5 ? (r.profit >= 0 ? "#047857" : "#dc2626") : (isFoot ? "#1e3a8a" : "#0f172a");
      ctx.textAlign = c.align;
      const tx = c.align === "right" ? rx + c.w - 10 : (c.align === "center" ? rx + c.w / 2 : rx + 12);
      ctx.fillText(vals[ci], tx, y + rowH / 2);
      rx += c.w;
    });
    y += rowH;
  };

  monthlyRows.forEach((mr, i) => renderTblRow(mr, false, i));
  renderTblRow(Object.assign({ label: "TOTAL 2027" }, totals), true, 0);

  const fileName = `Compare_Profit_Loss_2027_${new Date().toISOString().slice(0, 10)}.jpg`;
  const trigger = href => {
    const a = document.createElement("a");
    a.href = href;
    a.download = fileName;
    document.body.appendChild(a);
    a.click();
    a.remove();
    showCompareToast("✅ Infografis Compare Profit & Loss (.jpg) berhasil diunduh.", "success");
  };
  if (typeof canvas.toBlob === "function" && typeof URL !== "undefined" && typeof URL.createObjectURL === "function") {
    canvas.toBlob(blob => {
      if (!blob) { trigger(canvas.toDataURL("image/jpeg", 0.94)); return; }
      const u = URL.createObjectURL(blob);
      trigger(u);
      setTimeout(() => { try { URL.revokeObjectURL(u); } catch (_e) {} }, 1500);
    }, "image/jpeg", 0.94);
  } else {
    trigger(canvas.toDataURL("image/jpeg", 0.94));
  }
}

function drawCompareCompactPageHeader(ctx, padX, innerW, title, rightMeta, isProfit, ff) {
  const grad = ctx.createLinearGradient(padX, 26, padX + innerW, 78);
  grad.addColorStop(0, "#0f172a");
  grad.addColorStop(1, isProfit ? "#065f46" : "#991b1b");
  ctx.fillStyle = grad;
  window.BudgetPdfHelper.roundRect(ctx, padX, 26, innerW, 52, 10);
  ctx.fill();

  ctx.textBaseline = "middle";
  ctx.textAlign = "left";
  ctx.fillStyle = "#ffffff";
  ctx.font = `800 17px ${ff}`;
  ctx.fillText(title, padX + 18, 52);

  ctx.textAlign = "right";
  ctx.fillStyle = "rgba(255,255,255,0.9)";
  ctx.font = `600 11.5px ${ff}`;
  ctx.fillText(window.BudgetPdfHelper.truncateText(ctx, rightMeta, 540), padX + innerW - 18, 52);
}

function exportComparePdf() {
  if (!lastCompareResult) {
    showCompareToast("Data analisa Compare belum siap diekspor ke PDF.", "error");
    return;
  }
  const user = (window.BudgetAuth && window.BudgetAuth.getUser()) || null;
  if (!user) {
    showCompareToast("Sesi belum siap, coba lagi sebentar.", "error");
    return;
  }
  if (user.role === "admin") {
    const m = document.getElementById("modalComparePdfMode");
    if (m) { m.style.display = "block"; m.setAttribute("aria-hidden", "false"); return; }
  }
  // Non-admin: lengkap hanya untuk departemen PCS (Purchasing), selain itu hide angka.
  const isPurchasing = String(user.department_code || "").toUpperCase() === "PCS";
  runComparePdfExport(!isPurchasing);
}

function pilihModeComparePdf(hideNumbers) {
  tutupModalComparePdfMode();
  runComparePdfExport(!!hideNumbers);
}

function tutupModalComparePdfMode() {
  const m = document.getElementById("modalComparePdfMode");
  if (!m) return;
  m.style.display = "none";
  m.setAttribute("aria-hidden", "true");
}

function runComparePdfExport(hideNumbers) {
  const prevAnim = (typeof Chart !== "undefined") ? Chart.defaults.animation : null;
  try {
    if (hideNumbers) {
      compareMaskNumbers = true;
      // Gambar ulang grafik tanpa label angka & tanpa animasi supaya canvas langsung final.
      if (typeof Chart !== "undefined") Chart.defaults.animation = false;
      drawCompareCharts();
    }
    buildAndDownloadComparePdf(hideNumbers);
  } finally {
    if (hideNumbers) {
      compareMaskNumbers = false;
      if (typeof Chart !== "undefined") Chart.defaults.animation = prevAnim;
      drawCompareCharts();
    }
  }
}

function buildAndDownloadComparePdf(hideNumbers) {
  if (!lastCompareResult) {
    showCompareToast("Data analisa Compare belum siap diekspor ke PDF.", "error");
    return;
  }
  const pdf = window.BudgetPdfHelper;
  if (!pdf || typeof pdf.createA4LandscapePage !== "function") {
    showCompareToast("Modul Export PDF belum dimuat.", "error");
    return;
  }

  const ff = pdf.DEFAULT_FONT;
  const { totals, monthlyRows, siteRows, partRows, costByDept, filters } = lastCompareResult;
  const isProfit = totals.profit >= 0;
  const costBasisEl = document.getElementById("cfCostBasis");
  const basisLbl = costBasisEl && costBasisEl.options && costBasisEl.selectedIndex >= 0
    ? costBasisEl.options[costBasisEl.selectedIndex].textContent : "Standar Dashboard";
  const nowStr = new Date().toLocaleDateString("id-ID", { day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });
  const filterSummary = `Proyek: ${filters.selProyek || "Semua"}  |  Lini: ${filters.selPart || "Semua"}  |  Basis: ${basisLbl}  |  HPP Sim: ${fmtCompactRp(filters.cogsRp)}`;

  const pages = [];

  // ----- HALAMAN 1: Executive Header, KPI, Insights & 3 Grafik Utama -----
  const p1 = pdf.createA4LandscapePage(2);
  if (!p1) {
    showCompareToast("Browser tidak mendukung rendering halaman PDF.", "error");
    return;
  }
  const { ctx: c1, W: W1, padX, innerW } = p1;
  const heroGrad = c1.createLinearGradient(padX, 26, W1 - padX, 114);
  heroGrad.addColorStop(0, isProfit ? "#065f46" : "#991b1b");
  heroGrad.addColorStop(1, isProfit ? "#059669" : "#dc2626");
  c1.fillStyle = heroGrad;
  pdf.roundRect(c1, padX, 26, innerW, 88, 12);
  c1.fill();

  c1.textBaseline = "middle";
  c1.textAlign = "left";
  c1.fillStyle = "#ffffff";
  c1.font = `800 22px ${ff}`;
  c1.fillText(`⚖️ Laporan Analisa Compare Profit & Loss 2027 — ${isProfit ? "UNTUNG / SURPLUS" : "RUGI / DEFISIT"}: ${fmtSignedRp(totals.profit)}`, padX + 22, 56);
  c1.fillStyle = "rgba(255,255,255,0.92)";
  c1.font = `500 12px ${ff}`;
  c1.fillText(pdf.truncateText(c1, `Forecast: ${forecastData.source_file || "-"}  •  ${filterSummary}  •  Dicetak: ${nowStr}`, innerW - 250), padX + 22, 90);

  c1.fillStyle = "rgba(255,255,255,0.18)";
  pdf.roundRect(c1, W1 - padX - 216, 42, 196, 38, 19);
  c1.fill();
  c1.textAlign = "center";
  c1.fillStyle = "#ffffff";
  c1.font = `800 12px ${ff}`;
  c1.fillText(String(window.BudgetCompanyName || "").toUpperCase(), W1 - padX - 118, 61);

  // 4 KPI Cards
  const avgRev = Math.round(totals.revenue / 12);
  const costRatioPct = totals.revenue > 0 ? ((totals.total_cost / totals.revenue) * 100).toFixed(1) : "0.0";
  const kpiCards = [
    { lbl: "FORECAST PENDAPATAN 2027", val: `Rp ${fmtRp(totals.revenue)}`, sub: `Rata-rata Rp ${fmtRp(avgRev)}/bln • ${partRows.length} lini`, top: "#0284c7", bg: "#f0f9ff", valCol: "#0369a1" },
    { lbl: "TOTAL BIAYA & SIMULASI HPP", val: `Rp ${fmtRp(totals.total_cost)}`, sub: `Kuesioner ${fmtCompactRp(totals.cost_kuesioner)} • Dep ${fmtCompactRp(totals.cost_dep)} • HPP ${fmtCompactRp(totals.cost_cogs)}`, top: "#ea580c", bg: "#fff7ed", valCol: "#c2410c" },
    { lbl: isProfit ? "ESTIMASI KEUNTUNGAN BERSIH" : "ESTIMASI KERUGIAN BERSIH", val: fmtSignedRp(totals.profit), sub: `${isProfit ? "Surplus" : "Defisit"} rata-rata ${fmtCompactRp(Math.round(totals.profit / 12))}/bln`, top: isProfit ? "#059669" : "#dc2626", bg: isProfit ? "#ecfdf5" : "#fef2f2", valCol: isProfit ? "#047857" : "#dc2626" },
    { lbl: "NET MARGIN & COST RATIO", val: `${totals.margin_pct.toFixed(1)}% Margin`, sub: `Rasio Biaya/Sales: ${costRatioPct}% • ${lastCompareResult.filteredSubCount} pengisian`, top: "#7c3aed", bg: "#f5f3ff", valCol: "#6d28d9" }
  ];
  const kpiGap = 14;
  const kpiW = (innerW - kpiGap * 3) / 4;
  kpiCards.forEach((k, i) => {
    const kx = padX + i * (kpiW + kpiGap);
    c1.fillStyle = k.bg;
    pdf.roundRect(c1, kx, 126, kpiW, 82, 10);
    c1.fill();
    c1.strokeStyle = "#cbd5e1";
    c1.lineWidth = 1;
    c1.stroke();
    c1.fillStyle = k.top;
    c1.fillRect(kx + 10, 126, kpiW - 20, 4);

    c1.textAlign = "left";
    c1.fillStyle = "#64748b";
    c1.font = `700 10.5px ${ff}`;
    c1.fillText(k.lbl, kx + 14, 146);
    c1.fillStyle = k.valCol;
    c1.font = `800 17.5px ${ff}`;
    c1.fillText(pdf.truncateText(c1, k.val, kpiW - 28), kx + 14, 171);
    c1.fillStyle = "#475569";
    c1.font = `500 10.5px ${ff}`;
    c1.fillText(pdf.truncateText(c1, k.sub, kpiW - 28), kx + 14, 194);
  });

  // 4 Insight Pills
  const sortedByProfit = monthlyRows.slice().sort((a, b) => b.profit - a.profit);
  const bestM = sortedByProfit[0];
  const worstM = sortedByProfit[sortedByProfit.length - 1];
  const topPart = partRows[0];
  const topPartPct = totals.revenue > 0 && topPart ? ((topPart.total / totals.revenue) * 100).toFixed(1) : "0.0";
  const topDept = costByDept[0];
  const insights = [
    { lbl: "Bulan Paling Untung", val: bestM ? `${bestM.label} (${fmtCompactRp(bestM.profit)})` : "-", col: "#059669" },
    { lbl: "Bulan Margin Terketat", val: worstM ? `${worstM.label} (${worstM.margin_pct.toFixed(1)}%)` : "-", col: "#d97706" },
    { lbl: "Penyumbang Sales Terbesar", val: topPart ? `${topPart.part} (${topPartPct}%)` : "-", col: "#0284c7" },
    { lbl: "Departemen Biaya Terbesar", val: topDept ? `${topDept.dept} (${fmtCompactRp(topDept.total)})` : "Belum ada biaya", col: "#dc2626" }
  ];
  insights.forEach((ins, i) => {
    const ix = padX + i * (kpiW + kpiGap);
    c1.fillStyle = "#f8fafc";
    pdf.roundRect(c1, ix, 218, kpiW, 50, 8);
    c1.fill();
    c1.strokeStyle = "#e2e8f0";
    c1.lineWidth = 1;
    c1.stroke();
    c1.fillStyle = ins.col;
    c1.fillRect(ix, 224, 4, 38);
    c1.fillStyle = "#64748b";
    c1.font = `700 10px ${ff}`;
    c1.fillText(ins.lbl.toUpperCase(), ix + 12, 234);
    c1.fillStyle = "#0f172a";
    c1.font = `700 12px ${ff}`;
    c1.fillText(pdf.truncateText(c1, ins.val, kpiW - 22), ix + 12, 253);
  });

  // Wide Chart + 2 Bottom Charts on Page 1
  pdf.drawChartCard(c1, {
    x: padX, y: 280, w: innerW, h: 360,
    title: "📈 Tren Bulanan 2027: Forecast Pendapatan vs Total Biaya vs Laba/(Rugi) Bersih",
    subtitle: "Januari s/d Desember 2027",
    canvasEl: document.getElementById("chartCompareMonthlyPnL"),
    fontFamily: ff
  });
  const halfW = (innerW - 16) / 2;
  pdf.drawChartCard(c1, {
    x: padX, y: 654, w: halfW, h: 396,
    title: "🚀 Trajektori Laba / (Rugi) Kumulatif",
    subtitle: "Akumulasi Jan–Des",
    canvasEl: document.getElementById("chartCompareCumulative"),
    fontFamily: ff
  });
  pdf.drawChartCard(c1, {
    x: padX + halfW + 16, y: 654, w: halfW, h: 396,
    title: "🍩 Komposisi Pendapatan Forecast per Lini (Part II)",
    subtitle: "Porsi Kontribusi Sales",
    canvasEl: document.getElementById("chartComparePart"),
    fontFamily: ff
  });
  pages.push(p1);

  // ----- HALAMAN 2: Grafik Site & Departemen + Ringkasan Kuartal + Tabel P&L Bulanan -----
  const p2 = pdf.createA4LandscapePage(2);
  const { ctx: c2 } = p2;
  drawCompareCompactPageHeader(c2, padX, innerW, "📊 Compare Profit & Loss 2027 — Site, Departemen & Laporan P&L Bulanan", `${forecastData.source_file || "-"} • HPP ${fmtCompactRp(filters.cogsRp)}`, isProfit, ff);

  pdf.drawChartCard(c2, {
    x: padX, y: 92, w: halfW, h: 295,
    title: "📍 Compare Pendapatan vs Biaya per Proyek / Site",
    subtitle: "Fokus Site Terkait",
    canvasEl: document.getElementById("chartCompareSite"),
    fontFamily: ff
  });
  pdf.drawChartCard(c2, {
    x: padX + halfW + 16, y: 92, w: halfW, h: 295,
    title: "🏢 Breakdown Biaya Kuesioner per Departemen",
    subtitle: "Belanja + Depresiasi",
    canvasEl: document.getElementById("chartCompareCostDept"),
    fontFamily: ff
  });

  // Q1-Q4 Summary Strip
  const qW = (innerW - 14 * 3) / 4;
  for (let qi = 0; qi < 4; qi++) {
    const slice = monthlyRows.slice(qi * 3, qi * 3 + 3);
    const qRev = slice.reduce((s, r) => s + r.revenue, 0);
    const qCost = slice.reduce((s, r) => s + r.total_cost, 0);
    const qProf = qRev - qCost;
    const qMarg = qRev > 0 ? ((qProf / qRev) * 100).toFixed(1) : "0.0";
    const qx = padX + qi * (qW + 14);
    c2.fillStyle = "#f8fafc";
    pdf.roundRect(c2, qx, 400, qW, 58, 8);
    c2.fill();
    c2.strokeStyle = "#cbd5e1";
    c2.lineWidth = 1;
    c2.stroke();
    c2.fillStyle = qProf >= 0 ? "#059669" : "#dc2626";
    c2.fillRect(qx, 406, 4, 46);
    c2.textAlign = "left";
    c2.fillStyle = "#64748b";
    c2.font = `700 10.5px ${ff}`;
    c2.fillText(`KUARTAL Q${qi + 1} (${MONTH_SHORT[qi * 3]}–${MONTH_SHORT[qi * 3 + 2]})`, qx + 12, 415);
    c2.fillStyle = qProf >= 0 ? "#047857" : "#dc2626";
    c2.font = `800 14.5px ${ff}`;
    c2.fillText(fmtSignedRp(qProf), qx + 12, 434);
    c2.fillStyle = "#475569";
    c2.font = `500 10px ${ff}`;
    c2.fillText(`Sales ${fmtCompactRp(qRev)} • Biaya ${fmtCompactRp(qCost)} • Margin ${qMarg}%`, qx + 12, 450);
  }

  // Tabel Laporan P&L Bulanan (Jan-Des + TOTAL 2027)
  let ty = 472;
  c2.textAlign = "left";
  c2.fillStyle = "#0f172a";
  c2.font = `800 14px ${ff}`;
  c2.fillText("📋 Laporan Profit & Loss Bulanan (Januari – Desember 2027)", padX, ty + 10);
  ty += 24;

  const pnlCols = [
    { lbl: "Bulan 2027", w: 120, align: "left" },
    { lbl: "Forecast Pendapatan", w: 190, align: "right" },
    { lbl: "Biaya Kuesioner", w: 170, align: "right" },
    { lbl: "Depresiasi", w: 145, align: "right" },
    { lbl: "Simulasi HPP", w: 165, align: "right" },
    { lbl: "Total Biaya", w: 185, align: "right" },
    { lbl: "Laba / (Rugi) Bersih", w: 205, align: "right" },
    { lbl: "Margin", w: 78, align: "right" },
    { lbl: "Kumulatif", w: 160, align: "right" },
    { lbl: "Status", w: 90, align: "center" }
  ];
  const drawPnlRow = (r, isHead, isFoot, rowY, idx) => {
    const rh = isHead ? 36 : (isFoot ? 38 : 34);
    c2.fillStyle = isHead ? "#0f172a" : (isFoot ? "#e2e8f0" : (idx % 2 === 1 ? "#f8fafc" : "#ffffff"));
    c2.fillRect(padX, rowY, innerW, rh);
    c2.strokeStyle = "#e2e8f0";
    c2.lineWidth = 0.8;
    c2.strokeRect(padX, rowY, innerW, rh);

    const vals = isHead
      ? pnlCols.map(c => c.lbl)
      : [
          r.label,
          `Rp ${fmtRp(r.revenue)}`,
          `Rp ${fmtRp(r.cost_kuesioner)}`,
          `Rp ${fmtRp(r.cost_dep)}`,
          `Rp ${fmtRp(r.cost_cogs)}`,
          `Rp ${fmtRp(r.total_cost)}`,
          fmtSignedRp(r.profit),
          `${Number(r.margin_pct || 0).toFixed(1)}%`,
          fmtSignedRp(isFoot ? r.profit : r.cumulative_profit),
          r.profit >= 0 ? "UNTUNG" : "RUGI"
        ];
    let rx = padX;
    pnlCols.forEach((col, ci) => {
      c2.textBaseline = "middle";
      c2.textAlign = col.align;
      c2.font = `${isHead || isFoot || ci === 0 || ci >= 5 ? "700" : "500"} ${isHead ? "11px" : "11.5px"} ${ff}`;
      if (isHead) c2.fillStyle = "#ffffff";
      else if (ci === 6 || ci === 8) {
        const valCheck = ci === 6 ? r.profit : (isFoot ? r.profit : r.cumulative_profit);
        c2.fillStyle = valCheck >= 0 ? "#047857" : "#dc2626";
      } else if (ci === 9) {
        c2.fillStyle = r.profit >= 0 ? "#047857" : "#dc2626";
      } else {
        c2.fillStyle = isFoot ? "#1e3a8a" : "#0f172a";
      }
      const tx = col.align === "right" ? rx + col.w - 8 : (col.align === "center" ? rx + col.w / 2 : rx + 10);
      c2.fillText(pdf.truncateText(c2, vals[ci], col.w - 14), tx, rowY + rh / 2);
      rx += col.w;
    });
    return rowY + rh;
  };
  ty = drawPnlRow(null, true, false, ty, 0);
  monthlyRows.forEach((mr, i) => { ty = drawPnlRow(mr, false, false, ty, i); });
  drawPnlRow(Object.assign({ label: "TOTAL 2027" }, totals), false, true, ty, 0);
  pages.push(p2);

  // ----- HALAMAN 3+: Ringkasan Lini Bisnis (Part II) & Compare per Proyek / Site (Paginated) -----
  let curPg = pdf.createA4LandscapePage(2);
  let { ctx: cp } = curPg;
  drawCompareCompactPageHeader(cp, padX, innerW, "🧩 Ringkasan Lini Bisnis (Part II) & Compare per Proyek / Site", `${siteRows.length} Site / Proyek • ${nowStr}`, isProfit, ff);
  let y = 92;

  // Ringkasan Part II Table
  cp.textAlign = "left";
  cp.fillStyle = "#0f172a";
  cp.font = `800 13.5px ${ff}`;
  cp.fillText("1. Ringkasan Forecast Pendapatan per Lini Bisnis (Part II)", padX, y + 10);
  y += 24;

  const partCols = [
    { lbl: "Lini Bisnis (Part II)", w: 260, align: "left" },
    { lbl: "Q1 (Jan–Mar)", w: 215, align: "right" },
    { lbl: "Q2 (Apr–Jun)", w: 215, align: "right" },
    { lbl: "Q3 (Jul–Sep)", w: 215, align: "right" },
    { lbl: "Q4 (Okt–Des)", w: 215, align: "right" },
    { lbl: "Total Forecast 2027 (Rp)", w: 268, align: "right" },
    { lbl: "Porsi (%)", w: 120, align: "right" }
  ];
  const totPartAll = partRows.reduce((s, p) => s + (Number(p.total) || 0), 0);
  const drawPartRow = (pr, isHead, isFoot, rowY, idx) => {
    const rh = isHead ? 32 : 30;
    cp.fillStyle = isHead ? "#1e3a8a" : (isFoot ? "#e2e8f0" : (idx % 2 === 1 ? "#f8fafc" : "#ffffff"));
    cp.fillRect(padX, rowY, innerW, rh);
    cp.strokeStyle = "#e2e8f0";
    cp.lineWidth = 0.8;
    cp.strokeRect(padX, rowY, innerW, rh);
    let vals;
    if (isHead) vals = partCols.map(c => c.lbl);
    else {
      const mArr = pr.monthly || Array(12).fill(0);
      const q1 = (mArr[0] || 0) + (mArr[1] || 0) + (mArr[2] || 0);
      const q2 = (mArr[3] || 0) + (mArr[4] || 0) + (mArr[5] || 0);
      const q3 = (mArr[6] || 0) + (mArr[7] || 0) + (mArr[8] || 0);
      const q4 = (mArr[9] || 0) + (mArr[10] || 0) + (mArr[11] || 0);
      const share = totPartAll > 0 ? (((Number(pr.total) || 0) / totPartAll) * 100).toFixed(1) + "%" : "0.0%";
      vals = [pr.part, `Rp ${fmtRp(q1)}`, `Rp ${fmtRp(q2)}`, `Rp ${fmtRp(q3)}`, `Rp ${fmtRp(q4)}`, `Rp ${fmtRp(pr.total)}`, share];
    }
    let rx = padX;
    partCols.forEach((col, ci) => {
      cp.textBaseline = "middle";
      cp.textAlign = col.align;
      cp.font = `${isHead || isFoot || ci === 0 || ci === 5 ? "700" : "500"} 11px ${ff}`;
      cp.fillStyle = isHead ? "#ffffff" : (isFoot ? "#1e3a8a" : (ci === 5 ? "#047857" : "#0f172a"));
      const tx = col.align === "right" ? rx + col.w - 8 : rx + 10;
      cp.fillText(pdf.truncateText(cp, vals[ci], col.w - 14), tx, rowY + rh / 2);
      rx += col.w;
    });
    return rowY + rh;
  };
  y = drawPartRow(null, true, false, y, 0);
  partRows.slice(0, 8).forEach((pr, idx) => { y = drawPartRow(pr, false, false, y, idx); });
  const grandPartM = Array.from({ length: 12 }, (_, m) => partRows.reduce((s, p) => s + (Number(p.monthly && p.monthly[m]) || 0), 0));
  y = drawPartRow({ part: "GRAND TOTAL LINI", monthly: grandPartM, total: totPartAll }, false, true, y, 0);

  y += 22;
  cp.textAlign = "left";
  cp.fillStyle = "#0f172a";
  cp.font = `800 13.5px ${ff}`;
  cp.fillText(`2. Compare Pendapatan vs Biaya per Proyek / Site (${siteRows.length} Entitas)`, padX, y + 10);
  y += 24;

  const siteCols = [
    { lbl: "No", w: 46, align: "center" },
    { lbl: "Site / Proyek", w: 225, align: "left" },
    { lbl: "Keterangan Mapping", w: 275, align: "left" },
    { lbl: "Pendapatan Forecast", w: 182, align: "right" },
    { lbl: "Biaya Kuesioner", w: 165, align: "right" },
    { lbl: "Simulasi HPP", w: 150, align: "right" },
    { lbl: "Total Biaya", w: 175, align: "right" },
    { lbl: "Laba / (Rugi)", w: 185, align: "right" },
    { lbl: "Status", w: 105, align: "center" }
  ];
  const drawSiteHdr = () => {
    cp.fillStyle = "#0f172a";
    cp.fillRect(padX, y, innerW, 34);
    let rx = padX;
    siteCols.forEach(col => {
      cp.textBaseline = "middle";
      cp.textAlign = col.align;
      cp.fillStyle = "#ffffff";
      cp.font = `700 11px ${ff}`;
      const tx = col.align === "right" ? rx + col.w - 8 : (col.align === "center" ? rx + col.w / 2 : rx + 8);
      cp.fillText(col.lbl, tx, y + 17);
      rx += col.w;
    });
    y += 34;
  };
  drawSiteHdr();

  const maxPageY = 1058;
  siteRows.forEach((sr, idx) => {
    const rh = 31;
    if (y + rh > maxPageY) {
      pages.push(curPg);
      curPg = pdf.createA4LandscapePage(2);
      cp = curPg.ctx;
      drawCompareCompactPageHeader(cp, padX, innerW, "📍 Lanjutan Compare Pendapatan vs Biaya per Proyek / Site", `${siteRows.length} Site / Proyek • ${nowStr}`, isProfit, ff);
      y = 92;
      drawSiteHdr();
    }
    cp.fillStyle = idx % 2 === 1 ? "#f8fafc" : "#ffffff";
    cp.fillRect(padX, y, innerW, rh);
    cp.strokeStyle = "#e2e8f0";
    cp.lineWidth = 0.7;
    cp.strokeRect(padX, y, innerW, rh);

    const statusTxt = sr.revenue === 0 && sr.total_cost > 0 ? "Cost Center" : (sr.profit >= 0 ? "UNTUNG" : "RUGI");
    const vals = [
      String(idx + 1),
      sr.name,
      sr.mapping_label,
      `Rp ${fmtRp(sr.revenue)}`,
      `Rp ${fmtRp(sr.cost_kuesioner)}`,
      `Rp ${fmtRp(sr.cost_cogs)}`,
      `Rp ${fmtRp(sr.total_cost)}`,
      fmtSignedRp(sr.profit),
      statusTxt
    ];
    let rx = padX;
    siteCols.forEach((col, ci) => {
      cp.textBaseline = "middle";
      cp.textAlign = col.align;
      cp.font = `${ci === 1 || ci >= 6 ? "700" : "500"} 10.5px ${ff}`;
      if (ci === 7) cp.fillStyle = sr.profit >= 0 ? "#047857" : "#dc2626";
      else if (ci === 8) cp.fillStyle = statusTxt === "UNTUNG" ? "#047857" : (statusTxt === "Cost Center" ? "#475569" : "#dc2626");
      else if (ci === 2) cp.fillStyle = "#475569";
      else cp.fillStyle = "#0f172a";
      const tx = col.align === "right" ? rx + col.w - 8 : (col.align === "center" ? rx + col.w / 2 : rx + 8);
      cp.fillText(pdf.truncateText(cp, vals[ci], col.w - 14), tx, y + rh / 2);
      rx += col.w;
    });
    y += rh;
  });

  // Grand Total row for Site table
  if (y + 36 > maxPageY) {
    pages.push(curPg);
    curPg = pdf.createA4LandscapePage(2);
    cp = curPg.ctx;
    drawCompareCompactPageHeader(cp, padX, innerW, "📍 Ringkasan Total Compare per Proyek / Site", nowStr, isProfit, ff);
    y = 92;
  }
  const sRev = siteRows.reduce((s, r) => s + r.revenue, 0);
  const sCk = siteRows.reduce((s, r) => s + r.cost_kuesioner, 0);
  const sCogs = siteRows.reduce((s, r) => s + r.cost_cogs, 0);
  const sTotC = siteRows.reduce((s, r) => s + r.total_cost, 0);
  const sProf = sRev - sTotC;
  cp.fillStyle = "#e2e8f0";
  cp.fillRect(padX, y, innerW, 34);
  const footVals = ["", "TOTAL KESELURUHAN SITE", `${siteRows.length} Site / Proyek`, `Rp ${fmtRp(sRev)}`, `Rp ${fmtRp(sCk)}`, `Rp ${fmtRp(sCogs)}`, `Rp ${fmtRp(sTotC)}`, fmtSignedRp(sProf), sProf >= 0 ? "UNTUNG" : "RUGI"];
  let frx = padX;
  siteCols.forEach((col, ci) => {
    cp.textBaseline = "middle";
    cp.textAlign = col.align;
    cp.font = `800 11px ${ff}`;
    cp.fillStyle = ci === 7 || ci === 8 ? (sProf >= 0 ? "#047857" : "#dc2626") : "#1e3a8a";
    const tx = col.align === "right" ? frx + col.w - 8 : (col.align === "center" ? frx + col.w / 2 : frx + 8);
    cp.fillText(pdf.truncateText(cp, footVals[ci], col.w - 14), tx, y + 17);
    frx += col.w;
  });
  pages.push(curPg);

  const fileName = `Compare_Profit_Loss_2027_${hideNumbers ? "HIDE_ANGKA_" : ""}${new Date().toISOString().slice(0, 10)}.pdf`;
  const pdfInfo = pdf.finalizeAndDownloadPdf(pages, fileName, `${window.BudgetCompanyName || ""} • Forecast: ${forecastData.source_file || "-"} • HPP Sim: ${fmtCompactRp(filters.cogsRp)}`, ff);
  showCompareToast(`✅ Laporan PDF Compare (${pdfInfo.pageCount} halaman) berhasil diunduh!`, "success");
}

// =========================================================
// BACKUP & RESTORE MODAL (Admin Role)
// =========================================================
let currentBackupRestoreTab = "backup";
let parsedRestoreBackupPayload = null;

function bukaModalBackupRestore(initialTab = "backup") {
  const modal = document.getElementById("modalBackupRestore");
  if (!modal) return;
  parsedRestoreBackupPayload = null;
  const fi = document.getElementById("inputRestoreJsonFile");
  if (fi) fi.value = "";
  const sb = document.getElementById("restoreFileSummaryBox");
  if (sb) { sb.style.display = "none"; sb.innerHTML = ""; }
  const pw = document.getElementById("inputBackupRestorePassword");
  if (pw) { pw.type = "password"; pw.value = ""; }
  const err = document.getElementById("errBackupRestore");
  if (err) err.textContent = "";
  switchBackupRestoreTab(initialTab === "restore" ? "restore" : "backup");
  modal.style.display = "block";
  modal.setAttribute("aria-hidden", "false");
}

function tutupModalBackupRestore() {
  const modal = document.getElementById("modalBackupRestore");
  if (!modal) return;
  modal.style.display = "none";
  modal.setAttribute("aria-hidden", "true");
}

function switchBackupRestoreTab(tab) {
  currentBackupRestoreTab = tab === "restore" ? "restore" : "backup";
  const b1 = document.getElementById("tabBtnBackupMode");
  const b2 = document.getElementById("tabBtnRestoreMode");
  const p1 = document.getElementById("panelBackupInfo");
  const p2 = document.getElementById("panelRestoreInfo");
  const btn = document.getElementById("btnSubmitBackupRestore");
  if (b1) b1.classList.toggle("active", currentBackupRestoreTab === "backup");
  if (b2) b2.classList.toggle("active", currentBackupRestoreTab === "restore");
  if (p1) p1.style.display = currentBackupRestoreTab === "backup" ? "block" : "none";
  if (p2) p2.style.display = currentBackupRestoreTab === "restore" ? "block" : "none";
  if (btn) btn.textContent = currentBackupRestoreTab === "backup" ? "💾 Download Backup (.json)" : "♻️ Konfirmasi & Restore Data";
}

function toggleBackupRestorePasswordVisibility() {
  const inp = document.getElementById("inputBackupRestorePassword");
  if (inp) inp.type = inp.type === "password" ? "text" : "password";
}

async function handleRestoreFilePreview(inputEl) {
  const file = inputEl && inputEl.files && inputEl.files[0];
  const sb = document.getElementById("restoreFileSummaryBox");
  const err = document.getElementById("errBackupRestore");
  if (err) err.textContent = "";
  parsedRestoreBackupPayload = null;
  if (!file) { if (sb) sb.style.display = "none"; return; }
  try {
    const json = JSON.parse(await file.text());
    const d = (json && json.data) ? json.data : json;
    if (!d || (!Array.isArray(d.submissions) && !d.settings)) throw new Error("Format backup JSON tidak valid.");
    parsedRestoreBackupPayload = json;
    if (sb) {
      sb.style.display = "block";
      sb.innerHTML = `✅ <b>${escapeHtml(file.name)}</b> (${Array.isArray(d.submissions) ? d.submissions.length : 0} pengisian)`;
    }
  } catch (e) {
    if (sb) sb.style.display = "none";
    if (err) err.textContent = "❌ " + e.message;
  }
}

async function eksekusiBackupRestore() {
  const err = document.getElementById("errBackupRestore");
  if (err) err.textContent = "";
  try {
    if (currentBackupRestoreTab === "backup") {
      const resp = await fetch("/api/backup-all", { method: "POST", headers: { "Content-Type": "application/json" } });
      const res = await resp.json();
      if (!resp.ok || !res.ok) throw new Error(res.error || "Gagal backup.");
      const url = URL.createObjectURL(new Blob([JSON.stringify(res.backup, null, 2)], { type: "application/json" }));
      const a = document.createElement("a");
      a.href = url;
      a.download = res.filename || "Backup_All_Data_Budget_2027.json";
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      tutupModalBackupRestore();
      showCompareToast("Backup berhasil diunduh.", "success");
    } else {
      if (!parsedRestoreBackupPayload) throw new Error("Pilih file backup JSON dulu.");
      const mode = (document.getElementById("selectRestoreDataMode") && document.getElementById("selectRestoreDataMode").value) || "replace";
      const resp = await fetch("/api/restore-all", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ password: pw, mode, backup: parsedRestoreBackupPayload }) });
      const res = await resp.json();
      if (!resp.ok || !res.ok) throw new Error(res.error || "Gagal restore.");
      tutupModalBackupRestore();
      showCompareToast("Restore berhasil! Memuat ulang...", "success");
      setTimeout(() => { location.reload(); }, 900);
    }
  } catch (e) {
    if (err) err.textContent = "❌ " + e.message;
  }
}

window.recalculateAndRenderCompare = recalculateAndRenderCompare;
window.drawCompareCharts = drawCompareCharts;
window.syncCogsSimulation = syncCogsSimulation;
window.commitCogsInputFormatting = commitCogsInputFormatting;
window.setCogsRp = setCogsRp;
window.revertCogsToSaved = revertCogsToSaved;
window.saveCogsSimulationSetting = saveCogsSimulationSetting;
window.resetCompareFilters = resetCompareFilters;
window.onCompareDragOver = onCompareDragOver;
window.onCompareDragLeave = onCompareDragLeave;
window.onCompareDrop = onCompareDrop;
window.handleForecastExcelFile = handleForecastExcelFile;
window.downloadForecastTemplateExcel = downloadForecastTemplateExcel;
window.resetForecastToDefault = resetForecastToDefault;
window.exportCompareExcel = exportCompareExcel;
window.exportCompareJpg = exportCompareJpg;
window.exportComparePdf = exportComparePdf;
window.pilihModeComparePdf = pilihModeComparePdf;
window.tutupModalComparePdfMode = tutupModalComparePdfMode;
window.switchCompareTab = switchCompareTab;
window.renderCompareSiteTable = renderCompareSiteTable;
window.renderCompareCustomerTable = renderCompareCustomerTable;
window.bukaModalBackupRestore = bukaModalBackupRestore;
window.tutupModalBackupRestore = tutupModalBackupRestore;
window.switchBackupRestoreTab = switchBackupRestoreTab;
window.toggleBackupRestorePasswordVisibility = toggleBackupRestorePasswordVisibility;
window.handleRestoreFilePreview = handleRestoreFilePreview;
window.eksekusiBackupRestore = eksekusiBackupRestore;
