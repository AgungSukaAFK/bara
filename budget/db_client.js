"use strict";

const crypto = require("crypto");

const AUDIT_TABLES = {
  price: "budget_price_change_audit",
  split: "budget_split_audit",
  move: "budget_move_audit",
  gl_sync: "budget_gl_sync_audit",
  purchasing: "budget_purchasing_audit",
  no_sumber: "budget_no_sumber_audit"
};

// Data hanya untuk dua company: GMI dan GIS (terpisah). Akun dengan profil company LOURDES
// boleh memilih salah satunya per sesi (lewat menu Smart BARA); company tetap divalidasi server.
const SUPPORTED_COMPANIES = ["GMI", "GIS"];
const MULTI_COMPANY_PROFILE = "LOURDES";

function normalizeCompany(code) {
  const c = String(code || "").trim().toUpperCase();
  return SUPPORTED_COMPANIES.includes(c) ? c : "";
}

function createDatabaseClient() {
  const supabaseUrl = String(process.env.SUPABASE_URL || "").trim().replace(/\/+$/, "");
  // Lourdes memakai key format baru (sb_secret_…); nama lama tetap diterima.
  const supabaseKey = String(process.env.SUPABASE_SECRET_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY || "").trim();
  // Schema app Budget di Supabase Lourdes. Tetap "budget" (env SUPABASE_DB_SCHEMA tidak dipakai lagi karena
  // Budget kini berjalan di proses yang sama dengan Smart BARA yang memakai schema smartbara).
  const supabaseSchema = "budget";

  // App sudah pindah penuh ke Supabase Lourdes: tanpa env ini server tidak boleh jalan
  // (dulu jatuh ke mode file lokal / Neon dan diam-diam memakai data kosong).
  const missing = [];
  if (!supabaseUrl) missing.push("SUPABASE_URL");
  if (!supabaseKey) missing.push("SUPABASE_SECRET_KEY");
  if (missing.length > 0) {
    throw new Error("Env database Supabase Lourdes belum diisi: " + missing.join(", ") +
      ". Isi di .env.lourdes (lokal) atau env hosting.");
  }
  return createSupabaseRestClient(supabaseUrl, supabaseKey, supabaseSchema);
}

function createSupabaseRestClient(baseUrl, serviceKey, schema) {
  const restRoot = baseUrl + "/rest/v1";
  const baseHeaders = { apikey: serviceKey, "Content-Type": "application/json" };
  // Key format baru (sb_…) bukan JWT: cukup di header apikey, gateway yang menerjemahkan.
  if (!/^sb_/.test(serviceKey)) baseHeaders.Authorization = "Bearer " + serviceKey;
  if (schema) {
    baseHeaders["Accept-Profile"] = schema;
    baseHeaders["Content-Profile"] = schema;
  }

  async function supaFetch(relPath, options) {
    const opts = options || {};
    const headers = Object.assign({}, baseHeaders, opts.headers || {});
    const res = await fetch(restRoot + relPath, {
      method: opts.method || "GET",
      headers,
      body: opts.body !== undefined ? opts.body : undefined,
      signal: AbortSignal.timeout(20000)
    });
    const text = await res.text();
    if (!res.ok) {
      throw new Error("Supabase REST (" + res.status + "): " + (text || res.statusText));
    }
    if (!text) return null;
    try {
      return JSON.parse(text);
    } catch (_e) {
      return text;
    }
  }

  async function supaFetchPublic(relPath, options) {
    const opts = options || {};
    const headers = Object.assign({}, baseHeaders, {
      "Accept-Profile": "public",
      "Content-Profile": "public"
    }, opts.headers || {});
    const res = await fetch(restRoot + relPath, {
      method: opts.method || "GET",
      headers,
      body: opts.body !== undefined ? opts.body : undefined,
      signal: AbortSignal.timeout(20000)
    });
    const text = await res.text();
    if (!res.ok) {
      throw new Error("Supabase REST Public (" + res.status + "): " + (text || res.statusText));
    }
    if (!text) return null;
    try {
      return JSON.parse(text);
    } catch (_e) {
      return text;
    }
  }

  async function selectAllPaged(baseQuery, pageSize) {
    const step = pageSize || 1000;
    const rows = [];
    let offset = 0;
    while (true) {
      const sep = baseQuery.includes("?") ? "&" : "?";
      const batch = await supaFetch(baseQuery + sep + "limit=" + step + "&offset=" + offset, { method: "GET" });
      if (!Array.isArray(batch) || batch.length === 0) break;
      for (let i = 0; i < batch.length; i++) rows.push(batch[i]);
      if (batch.length < step) break;
      offset += step;
    }
    return rows;
  }

  // Company aktif untuk query data. Diset server per request (di dalam lock) lewat setCompany().
  // Fail-closed: tanpa company valid, semua query data melempar error (tidak ada fallback).
  let activeCompany = "";
  function co() {
    if (!activeCompany) throw new Error("Company aktif belum diset (hanya GMI / GIS yang didukung).");
    return activeCompany;
  }
  function coFilter() { return "company_code=eq." + encodeURIComponent(co()); }
  function scopeConflict(cols) {
    return "company_code," + String(cols || "id");
  }

  return {
    mode: "supabase_rest",
    isRemote: true,
    SUPPORTED_COMPANIES,

    setCompany(code) {
      const c = normalizeCompany(code);
      if (!c) throw new Error("Company tidak didukung: " + String(code || "(kosong)"));
      activeCompany = c;
    },
    getCompany() { return activeCompany; },

    createSessionToken(user) {
      const payload = {
        id: user.id,
        email: user.email,
        full_name: user.full_name || user.email,
        role: user.role || "viewer",
        company: user.company || "",
        can_switch_company: !!user.can_switch_company,
        department_code: user.department_code || "",
        exp: Date.now() + (7 * 24 * 60 * 60 * 1000) // 7 hari sesi
      };
      const jsonStr = JSON.stringify(payload);
      const str = Buffer.from(jsonStr).toString("base64url");
      const sig = crypto.createHmac("sha256", serviceKey).update(str).digest("base64url");
      return str + "." + sig;
    },

    verifySessionToken(token) {
      if (!token || typeof token !== "string" || !token.includes(".")) return null;
      const parts = token.split(".");
      if (parts.length !== 2) return null;
      const [str, sig] = parts;
      const expectedSig = crypto.createHmac("sha256", serviceKey).update(str).digest("base64url");
      if (sig !== expectedSig) return null;
      try {
        const payload = JSON.parse(Buffer.from(str, "base64url").toString("utf8"));
        if (payload.exp && payload.exp < Date.now()) return null;
        payload.company = normalizeCompany(payload.company);
        if (!payload.company) return null; // sesi lama / akun Lourdes: wajib login ulang
        return payload;
      } catch (e) {
        return null;
      }
    },

    // Alasan sebuah token sesi ditolak (untuk diberitahukan ke user, bukan diam-diam logout).
    // null = token valid.
    diagnoseSessionToken(token) {
      if (!token || typeof token !== "string" || !token.includes(".")) return null;
      const parts = token.split(".");
      if (parts.length !== 2) return "invalid";
      const expectedSig = crypto.createHmac("sha256", serviceKey).update(parts[0]).digest("base64url");
      if (parts[1] !== expectedSig) return "invalid";
      try {
        const payload = JSON.parse(Buffer.from(parts[0], "base64url").toString("utf8"));
        if (payload.exp && payload.exp < Date.now()) return "expired";
        if (!normalizeCompany(payload.company)) return "company_unsupported";
        return null;
      } catch (e) {
        return "invalid";
      }
    },

    // SSO dari Smart BARA (satu gerbang login di bara.lourdes.cloud). Tidak ada login password di app ini.
    // accessToken = access token Supabase Auth Lourdes milik user (dari sesi Smart BARA).
    // requestedCompany = company yang dipilih di menu BARA ("Budget GMI" / "Budget GIS").
    // Aturan company (divalidasi di sini, bukan di klien):
    //  - profil GMI/GIS  -> terkunci ke company profil; memilih company lain ditolak.
    //  - profil LOURDES  -> boleh memilih GMI atau GIS dan berpindah kapan saja.
    //  - company lain / kosong -> ditolak.
    async authenticateAccessToken(accessToken, requestedCompany) {
      const token = String(accessToken || "").trim();
      if (!token) return { ok: false, status: 401, error: "Sesi Smart BARA tidak ditemukan. Silakan login kembali." };

      // 1. Verifikasi token ke Supabase Auth
      const authHeaders = { apikey: serviceKey, Authorization: "Bearer " + token };
      let authRes;
      try {
        authRes = await fetch(baseUrl + "/auth/v1/user", { method: "GET", headers: authHeaders, signal: AbortSignal.timeout(20000) });
      } catch (e) {
        return { ok: false, status: 502, error: "Gagal terhubung ke layanan auth Supabase: " + e.message };
      }
      const authText = await authRes.text();
      let authUser = null;
      try { authUser = JSON.parse(authText); } catch (_) {}
      if (!authRes.ok || !authUser || !authUser.id) {
        return { ok: false, status: 401, error: "Sesi Smart BARA tidak valid atau sudah berakhir. Silakan login kembali." };
      }
      const userId = authUser.id;
      const em = String(authUser.email || "").toLowerCase();

      // 2. Ambil profil user dari public.profiles
      let profile = null;
      let profileError = "";
      try {
        const profiles = await supaFetchPublic("/profiles?id=eq." + encodeURIComponent(userId) + "&select=id,full_name,email,company,is_active,department:departments(code,name)");
        if (Array.isArray(profiles) && profiles.length > 0) profile = profiles[0];
      } catch (e) {
        profileError = e.message;
        console.warn("[AUTH] Gagal memuat profil user: " + e.message);
      }
      if (profileError) {
        return { ok: false, status: 502, error: "Akses ditolak: gagal memuat profil/company akun dari server Lourdes (" + profileError + "). Coba lagi beberapa saat; bila terus berulang, hubungi Platform Admin." };
      }
      if (!profile) {
        return { ok: false, status: 403, error: "Akses ditolak: profil akun tidak ditemukan di Lourdes. Hubungi Platform Admin untuk melengkapi profil dan company akun Anda." };
      }
      if (profile.is_active === false) {
        return { ok: false, status: 403, error: "Akun Anda berstatus nonaktif. Silakan hubungi administrator." };
      }

      // 3. Role dari public.app_access untuk app_id = 'budget' atau 'platform' (sama seperti sebelumnya)
      let role = null;
      let accessError = "";
      try {
        const accessRows = await supaFetchPublic("/app_access?user_id=eq." + encodeURIComponent(userId) + "&app_id=in.(budget,platform)&select=app_id,role");
        if (Array.isArray(accessRows)) {
          const isPlatformAdmin = accessRows.some(function (r) { return r.app_id === "platform" && r.role === "admin"; });
          if (isPlatformAdmin) {
            role = "admin";
          } else {
            const budgetAccess = accessRows.find(function (r) { return r.app_id === "budget"; });
            if (budgetAccess && budgetAccess.role) role = budgetAccess.role;
          }
        }
      } catch (e) {
        accessError = e.message;
        console.warn("[AUTH] Gagal memuat app_access: " + e.message);
      }
      if (accessError) {
        return { ok: false, status: 502, error: "Akses ditolak: gagal memeriksa hak akses Aplikasi Budget (" + accessError + "). Coba lagi beberapa saat; bila terus berulang, hubungi Platform Admin." };
      }
      if (!role) {
        return { ok: false, status: 403, code: "no_budget_access", error: "Akun Anda belum memiliki izin akses ke Aplikasi Budget. Silakan hubungi Platform Admin di monitoring.lourdes.cloud/pengguna untuk memberikan hak akses." };
      }

      // 4. Tentukan company sesi
      const profileCompanyRaw = String(profile.company || "").trim().toUpperCase();
      const homeCompany = normalizeCompany(profileCompanyRaw);
      const multiCompany = !homeCompany && profileCompanyRaw === MULTI_COMPANY_PROFILE;
      const allowedCompanies = homeCompany ? [homeCompany] : (multiCompany ? SUPPORTED_COMPANIES.slice() : []);
      if (!allowedCompanies.length) {
        return { ok: false, status: 403, error: "Akun Anda tidak didukung di Aplikasi Budget (company: " + (profile.company || "tidak diisi") + "). Hanya akun company GMI, GIS, atau LOURDES yang didukung." };
      }
      const reqRaw = String(requestedCompany || "").trim();
      const wanted = reqRaw ? normalizeCompany(reqRaw) : "";
      if (reqRaw && !wanted) {
        return { ok: false, status: 400, error: "Company tidak didukung: " + reqRaw + ". Pilih GMI atau GIS." };
      }
      let company = "";
      if (wanted) {
        if (!allowedCompanies.includes(wanted)) {
          return { ok: false, status: 403, error: "Akun Anda terdaftar di company " + homeCompany + " dan tidak dapat membuka Budget company " + wanted + "." };
        }
        company = wanted;
      } else if (allowedCompanies.length === 1) {
        company = allowedCompanies[0];
      } else {
        return { ok: false, status: 409, code: "choose_company", companies: allowedCompanies, error: "Pilih company (GMI atau GIS) yang ingin dibuka." };
      }

      return {
        ok: true,
        allowed_companies: allowedCompanies,
        user: {
          id: userId,
          email: authUser.email || em,
          full_name: profile.full_name || authUser.email || em,
          company: company,
          can_switch_company: allowedCompanies.length > 1,
          department_code: (profile.department && profile.department.code) || "",
          role: role
        }
      };
    },

    async ensureSettingsSeeded(defaultSettings) {
      const existing = await supaFetch("/budget_app_settings?select=payload&" + coFilter(), { method: "GET" });
      if (Array.isArray(existing) && existing[0] && existing[0].payload) {
        return existing[0].payload;
      }
      await this.saveSettings(defaultSettings);
      return defaultSettings;
    },

    async loadSettings() {
      const rows = await supaFetch("/budget_app_settings?select=payload&" + coFilter(), { method: "GET" });
      return Array.isArray(rows) && rows[0] ? rows[0].payload : null;
    },

    async saveSettings(settingsPayload) {
      await supaFetch("/budget_app_settings?on_conflict=company_code", {
        method: "POST",
        headers: { Prefer: "resolution=merge-duplicates,return=minimal" },
        body: JSON.stringify([{ company_code: co(), payload: settingsPayload }])
      });
    },

    async loadSubmissions() {
      const rows = await selectAllPaged("/budget_submissions?select=payload&" + coFilter() + "&order=id.asc", 1000);
      return rows.map(r => r.payload);
    },

    async upsertSubmissions(records, conflictCols) {
      const list = Array.isArray(records) ? records.filter(Boolean) : [records].filter(Boolean);
      if (list.length === 0) return;
      const company = co();
      const conflict = scopeConflict(conflictCols || "departemen,proyek");
      const bodyRows = list.map(r => ({
        company_code: company,
        id: r.id,
        departemen: r.departemen,
        proyek: r.proyek,
        payload: r
      }));
      await supaFetch("/budget_submissions?on_conflict=" + encodeURIComponent(conflict), {
        method: "POST",
        headers: { Prefer: "resolution=merge-duplicates,return=minimal" },
        body: JSON.stringify(bodyRows)
      });
    },

    async deleteSubmissionById(id) {
      await supaFetch("/budget_submissions?" + coFilter() + "&id=eq." + encodeURIComponent(String(id || "")), {
        method: "DELETE",
        headers: { Prefer: "return=minimal" }
      });
    },

    async deleteAllSubmissions() {
      await supaFetch("/budget_submissions?" + coFilter(), {
        method: "DELETE",
        headers: { Prefer: "return=minimal" }
      });
    },

    async loadAuditTable(tableName, limit) {
      const rows = await supaFetch(
        "/" + tableName + "?select=id,created_at,undone_at,payload&" + coFilter() + "&order=created_at.desc&limit=" + (Number(limit) || 50),
        { method: "GET" }
      );
      return Array.isArray(rows)
        ? rows.map(row => Object.assign({}, row.payload, { id: row.id, created_at: row.created_at, undone_at: row.undone_at }))
        : [];
    },

    async insertAudit(tableName, audit) {
      await supaFetch("/" + tableName + "?on_conflict=company_code,id", {
        method: "POST",
        headers: { Prefer: "resolution=merge-duplicates,return=minimal" },
        body: JSON.stringify([{
          company_code: co(),
          id: audit.id,
          created_at: audit.created_at || new Date().toISOString(),
          undone_at: audit.undone_at || null,
          payload: audit
        }])
      });
    },

    async updateAuditPayload(tableName, audit) {
      await supaFetch("/" + tableName + "?" + coFilter() + "&id=eq." + encodeURIComponent(audit.id), {
        method: "PATCH",
        headers: { Prefer: "return=minimal" },
        body: JSON.stringify({ payload: audit })
      });
    },

    async markAuditUndone(tableName, auditId, undoneAt) {
      await supaFetch("/" + tableName + "?" + coFilter() + "&id=eq." + encodeURIComponent(auditId), {
        method: "PATCH",
        headers: { Prefer: "return=minimal" },
        body: JSON.stringify({ undone_at: undoneAt })
      });
    },

    async replaceAuditTable(tableName, entries) {
      const company = co();
      await supaFetch("/" + tableName + "?" + coFilter(), {
        method: "DELETE",
        headers: { Prefer: "return=minimal" }
      });
      const list = Array.isArray(entries) ? entries.filter(e => e && e.id) : [];
      if (list.length === 0) return;
      const bodyRows = list.map(e => ({
        company_code: company,
        id: e.id,
        created_at: e.created_at || e.applied_at || new Date().toISOString(),
        undone_at: e.undone_at || null,
        payload: e
      }));
      await supaFetch("/" + tableName + "?on_conflict=company_code,id", {
        method: "POST",
        headers: { Prefer: "resolution=merge-duplicates,return=minimal" },
        body: JSON.stringify(bodyRows)
      });
    },

    async loadForecast() {
      const rows = await supaFetch("/budget_forecast_2027?select=payload&" + coFilter(), { method: "GET" });
      return Array.isArray(rows) && rows[0] ? rows[0].payload : null;
    },

    async saveForecast(forecastPayload) {
      await supaFetch("/budget_forecast_2027?on_conflict=company_code", {
        method: "POST",
        headers: { Prefer: "resolution=merge-duplicates,return=minimal" },
        body: JSON.stringify([{ company_code: co(), payload: forecastPayload }])
      });
    },

    async clearForecast() {
      await supaFetch("/budget_forecast_2027?" + coFilter(), {
        method: "DELETE",
        headers: { Prefer: "return=minimal" }
      });
    },

    // --- Approval BOD: satu baris global (GMI + GIS), sengaja tanpa company_code ---
    // Verifikasi token Smart BARA tanpa syarat akses Budget (card Approval Dashboard dilihat semua staf).
    async verifyStaffToken(accessToken) {
      const token = String(accessToken || "").trim();
      if (!token) return { ok: false, status: 401, error: "Sesi Smart BARA tidak ditemukan. Silakan login kembali." };
      let authUser = null;
      try {
        const r = await fetch(baseUrl + "/auth/v1/user", { headers: { apikey: serviceKey, Authorization: "Bearer " + token }, signal: AbortSignal.timeout(20000) });
        if (r.ok) authUser = await r.json();
      } catch (e) {
        return { ok: false, status: 502, error: "Gagal terhubung ke layanan auth: " + e.message };
      }
      if (!authUser || !authUser.id) return { ok: false, status: 401, error: "Sesi Smart BARA tidak valid atau sudah berakhir." };
      const rows = await supaFetchPublic("/profiles?id=eq." + encodeURIComponent(authUser.id) + "&select=id,full_name,email,is_active,department:departments(code)");
      const p = Array.isArray(rows) && rows[0];
      if (!p || !p.is_active) return { ok: false, status: 403, error: "Profil akun tidak aktif." };
      return {
        ok: true,
        user: {
          id: p.id,
          email: p.email || authUser.email || "",
          full_name: p.full_name || "",
          department_code: String((p.department && p.department.code) || "").trim().toUpperCase()
        }
      };
    },

    async loadApproval() {
      const rows = await supaFetch("/budget_approval?id=eq.1&select=status,is_locked,approved_by,approved_by_name,approved_at,password_hash,note,updated_at", { method: "GET" });
      return Array.isArray(rows) && rows[0] ? rows[0] : null;
    },

    async saveApproval(row) {
      await supaFetch("/budget_approval?on_conflict=id", {
        method: "POST",
        headers: { Prefer: "resolution=merge-duplicates,return=minimal" },
        body: JSON.stringify([Object.assign({ id: 1, updated_at: new Date().toISOString() }, row)])
      });
    },

    async addApprovalLog(entry) {
      await supaFetch("/budget_approval_log", {
        method: "POST",
        headers: { Prefer: "return=minimal" },
        body: JSON.stringify([{
          action: entry.action,
          user_id: entry.user_id || null,
          user_name: entry.user_name || null,
          company_code: entry.company_code || null,
          detail: entry.detail || null
        }])
      });
    },

    // Kode departemen terkini dari public.profiles (dipakai cek approver BOD; tidak bergantung isi token sesi).
    async getProfileDepartmentCode(userId) {
      if (!userId) return "";
      const rows = await supaFetchPublic("/profiles?id=eq." + encodeURIComponent(userId) + "&is_active=eq.true&select=department:departments(code)");
      const p = Array.isArray(rows) && rows[0];
      return String((p && p.department && p.department.code) || "").trim().toUpperCase();
    },

    async listApprovalLog(limit) {
      const n = Math.max(1, Math.min(500, Number(limit) || 100));
      const rows = await supaFetch("/budget_approval_log?select=id,created_at,action,user_name,company_code,detail&order=created_at.desc&limit=" + n, { method: "GET" });
      return Array.isArray(rows) ? rows : [];
    }
  };
}

module.exports = {
  AUDIT_TABLES,
  SUPPORTED_COMPANIES,
  normalizeCompany,
  createDatabaseClient
};
