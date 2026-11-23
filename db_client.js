"use strict";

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
      body: opts.body !== undefined ? opts.body : undefined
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
