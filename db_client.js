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

  return {
    mode: "supabase_rest",
    isRemote: true,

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
        return payload;
      } catch (e) {
        return null;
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
      try {
        const profiles = await supaFetchPublic("/profiles?id=eq." + encodeURIComponent(userId) + "&select=id,full_name,email,company,is_active,department:departments(code,name)");
        if (Array.isArray(profiles) && profiles.length > 0) profile = profiles[0];
      } catch (e) {
        console.warn("[AUTH] Gagal memuat profil user: " + e.message);
      }

      if (profile && profile.is_active === false) {
        return { ok: false, error: "Akun Anda berstatus nonaktif. Silakan hubungi administrator." };
      }

      // 3. Ambil role user dari public.app_access untuk app_id = 'budget' atau 'platform'
      let role = null;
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
        console.warn("[AUTH] Gagal memuat app_access: " + e.message);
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
          company: (profile && profile.company) || "",
          department_code: (profile && profile.department && profile.department.code) || "",
          role: role
        }
      };
    },

    async ensureSettingsSeeded(defaultSettings) {
      const existing = await supaFetch("/budget_app_settings?select=payload&id=eq.1", { method: "GET" });
      if (Array.isArray(existing) && existing[0] && existing[0].payload) {
        return existing[0].payload;
      }
      await this.saveSettings(defaultSettings);
      return defaultSettings;
    },

    async loadSettings() {
      const rows = await supaFetch("/budget_app_settings?select=payload&id=eq.1", { method: "GET" });
      return Array.isArray(rows) && rows[0] ? rows[0].payload : null;
    },

    async saveSettings(settingsPayload) {
      await supaFetch("/budget_app_settings?on_conflict=id", {
        method: "POST",
        headers: { Prefer: "resolution=merge-duplicates,return=minimal" },
        body: JSON.stringify([{ id: 1, payload: settingsPayload }])
      });
    },

    async loadSubmissions() {
      const rows = await selectAllPaged("/budget_submissions?select=payload&order=id.asc", 1000);
      return rows.map(r => r.payload);
    },

    async upsertSubmissions(records, conflictCols) {
      const list = Array.isArray(records) ? records.filter(Boolean) : [records].filter(Boolean);
      if (list.length === 0) return;
      const conflict = conflictCols || "departemen,proyek";
      const bodyRows = list.map(r => ({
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
      await supaFetch("/budget_submissions?id=eq." + encodeURIComponent(String(id || "")), {
        method: "DELETE",
        headers: { Prefer: "return=minimal" }
      });
    },

    async deleteAllSubmissions() {
      await supaFetch("/budget_submissions?id=neq.__none__", {
        method: "DELETE",
        headers: { Prefer: "return=minimal" }
      });
    },

    async loadAuditTable(tableName, limit) {
      const rows = await supaFetch(
        "/" + tableName + "?select=id,created_at,undone_at,payload&order=created_at.desc&limit=" + (Number(limit) || 50),
        { method: "GET" }
      );
      return Array.isArray(rows)
        ? rows.map(row => Object.assign({}, row.payload, { id: row.id, created_at: row.created_at, undone_at: row.undone_at }))
        : [];
    },

    async insertAudit(tableName, audit) {
      await supaFetch("/" + tableName + "?on_conflict=id", {
        method: "POST",
        headers: { Prefer: "resolution=merge-duplicates,return=minimal" },
        body: JSON.stringify([{
          id: audit.id,
          created_at: audit.created_at || new Date().toISOString(),
          undone_at: audit.undone_at || null,
          payload: audit
        }])
      });
    },

    async updateAuditPayload(tableName, audit) {
      await supaFetch("/" + tableName + "?id=eq." + encodeURIComponent(audit.id), {
        method: "PATCH",
        headers: { Prefer: "return=minimal" },
        body: JSON.stringify({ payload: audit })
      });
    },

    async markAuditUndone(tableName, auditId, undoneAt) {
      await supaFetch("/" + tableName + "?id=eq." + encodeURIComponent(auditId), {
        method: "PATCH",
        headers: { Prefer: "return=minimal" },
        body: JSON.stringify({ undone_at: undoneAt })
      });
    },

    async replaceAuditTable(tableName, entries) {
      await supaFetch("/" + tableName + "?id=neq.__none__", {
        method: "DELETE",
        headers: { Prefer: "return=minimal" }
      });
      const list = Array.isArray(entries) ? entries.filter(e => e && e.id) : [];
      if (list.length === 0) return;
      const bodyRows = list.map(e => ({
        id: e.id,
        created_at: e.created_at || e.applied_at || new Date().toISOString(),
        undone_at: e.undone_at || null,
        payload: e
      }));
      await supaFetch("/" + tableName + "?on_conflict=id", {
        method: "POST",
        headers: { Prefer: "resolution=merge-duplicates,return=minimal" },
        body: JSON.stringify(bodyRows)
      });
    },

    async loadForecast() {
      const rows = await supaFetch("/budget_forecast_2027?select=payload&id=eq.1", { method: "GET" });
      return Array.isArray(rows) && rows[0] ? rows[0].payload : null;
    },

    async saveForecast(forecastPayload) {
      await supaFetch("/budget_forecast_2027?on_conflict=id", {
        method: "POST",
        headers: { Prefer: "resolution=merge-duplicates,return=minimal" },
        body: JSON.stringify([{ id: 1, payload: forecastPayload }])
      });
    },

    async clearForecast() {
      await supaFetch("/budget_forecast_2027?id=eq.1", {
        method: "DELETE",
        headers: { Prefer: "return=minimal" }
      });
    }
  };
}

module.exports = {
  AUDIT_TABLES,
  createDatabaseClient
};
