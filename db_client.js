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

// Hanya dua company yang didukung. Akun LOURDES / tanpa company tidak boleh masuk.
const SUPPORTED_COMPANIES = ["GMI", "GIS"];

function normalizeCompany(code) {
  const c = String(code || "").trim().toUpperCase();
  return SUPPORTED_COMPANIES.includes(c) ? c : "";
}

function createDatabaseClient() {
  const supabaseUrl = String(process.env.SUPABASE_URL || "").trim().replace(/\/+$/, "");
  // Lourdes memakai key format baru (sb_secret_…); nama lama tetap diterima.
  const supabaseKey = String(process.env.SUPABASE_SECRET_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY || "").trim();
  // Schema app di Supabase Lourdes (mis. "budget"); kosong = schema default "public".
  const supabaseSchema = String(process.env.SUPABASE_DB_SCHEMA || "").trim();

  // App sudah pindah penuh ke Supabase Lourdes: tanpa env ini server tidak boleh jalan
  // (dulu jatuh ke mode file lokal / Neon dan diam-diam memakai data kosong).
  const missing = [];
  if (!supabaseUrl) missing.push("SUPABASE_URL");
  if (!supabaseKey) missing.push("SUPABASE_SECRET_KEY");
  if (!supabaseSchema) missing.push("SUPABASE_DB_SCHEMA");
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

    async authenticateUser(email, password) {
      const em = String(email || "").trim().toLowerCase();
      const pw = String(password || "");
      if (!em || !pw) {
        return { ok: false, error: "Email dan password wajib diisi." };
      }

      // 1. Verifikasi kredensial ke Supabase Auth
      const authUrl = baseUrl + "/auth/v1/token?grant_type=password";
      const authHeaders = {
        apikey: serviceKey,
        "Content-Type": "application/json"
      };
      if (!/^sb_/.test(serviceKey)) authHeaders.Authorization = "Bearer " + serviceKey;

      let authRes;
      try {
        authRes = await fetch(authUrl, {
          method: "POST",
          headers: authHeaders,
          body: JSON.stringify({ email: em, password: pw }),
          signal: AbortSignal.timeout(20000)
        });
      } catch (e) {
        return { ok: false, error: "Gagal terhubung ke layanan auth Supabase: " + e.message };
      }

      const authText = await authRes.text();
      let authData = {};
      try { authData = JSON.parse(authText); } catch (_) {}

      if (!authRes.ok || !authData.user) {
        const msg = authData.error_description || authData.msg || authData.message || "Email atau password salah.";
        return { ok: false, error: msg };
      }

      const userId = authData.user.id;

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
        return { ok: false, error: "Login ditolak: gagal memuat profil/company akun dari server Lourdes (" + profileError + "). Coba lagi beberapa saat; bila terus berulang, hubungi Platform Admin." };
      }
      if (!profile) {
        return { ok: false, error: "Login ditolak: profil akun tidak ditemukan di Lourdes. Hubungi Platform Admin untuk melengkapi profil dan company (GMI/GIS) akun Anda." };
      }

      if (profile && profile.is_active === false) {
        return { ok: false, error: "Akun Anda berstatus nonaktif. Silakan hubungi administrator." };
      }

      // Sistem ini multicompany TERPISAH: hanya akun GMI atau GIS. Akun LOURDES (lintas company)
      // atau tanpa company diblokir; user harus membuat akun baru dengan company GMI atau GIS.
      const userCompany = normalizeCompany(profile && profile.company);
      if (!userCompany) {
        return {
          ok: false,
          error: "Akun Anda tidak didukung di Aplikasi Budget (company: " +
            ((profile && profile.company) || "tidak diisi") +
            "). Sistem ini hanya untuk akun dengan company GMI atau GIS; akun multicompany/Lourdes tidak didukung. " +
            "Silakan buat akun baru dengan company GMI atau GIS."
        };
      }

      // 3. Ambil role user dari public.app_access untuk app_id = 'budget' atau 'platform'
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
            if (budgetAccess && budgetAccess.role) {
              role = budgetAccess.role;
            }
          }
        }
      } catch (e) {
        accessError = e.message;
        console.warn("[AUTH] Gagal memuat app_access: " + e.message);
      }
      if (accessError) {
        return { ok: false, error: "Login ditolak: gagal memeriksa hak akses Aplikasi Budget (" + accessError + "). Coba lagi beberapa saat; bila terus berulang, hubungi Platform Admin." };
      }

      if (!role) {
        return {
          ok: false,
          error: "Akun Anda belum memiliki izin akses ke Aplikasi Budget. Silakan hubungi Platform Admin di monitoring.lourdes.cloud/pengguna untuk memberikan hak akses."
        };
      }

      return {
        ok: true,
        user: {
          id: userId,
          email: authData.user.email || em,
          full_name: (profile && profile.full_name) || authData.user.email || em,
          company: userCompany,
          department_code: (profile && profile.department && profile.department.code) || "",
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
    }
  };
}

module.exports = {
  AUDIT_TABLES,
  SUPPORTED_COMPANIES,
  normalizeCompany,
  createDatabaseClient
};
