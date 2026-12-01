/**
 * auth.js - Helper Autentikasi Lourdes SSO & Manajemen Topbar Budget 2027
 */
(function () {
  "use strict";

  let currentUser = null;

  // App ini disajikan di bara.lourdes.cloud/budget/; halaman berikut milik Smart BARA (path absolut).
  const BARA_HOME = "/index.html";
  const BARA_LOGIN = "/login.html";
  const BARA_GATE = "/budget-gate.html";

  async function checkAuth() {
    try {
      const res = await fetch("api/auth/me", { cache: "no-store" });
      const data = await res.json().catch(function () { return {}; });
      if (!res.ok) {
        const err = new Error(data.error || "Sesi tidak valid");
        err.reason = data.reason || "";
        throw err;
      }
      if (!data || !data.user) {
        throw new Error("User kosong");
      }
      currentUser = data.user;
      applyCompanyBranding(currentUser);
      renderTopbarUser(currentUser);
      loadApprovalStatus().then(renderApprovalUi);
      return currentUser;
    } catch (e) {
      // Sesi Budget tidak ada / habis: kembali lewat gerbang SSO Smart BARA (satu pintu login).
      const nextTarget = window.location.pathname + window.location.search;
      window.location.href = BARA_GATE + "?next=" + encodeURIComponent(nextTarget);
      return null;
    }
  }

  async function logout() {
    if (!confirm("Apakah Anda yakin ingin keluar? Anda juga akan keluar dari Smart BARA.")) return;
    try {
      await fetch("api/auth/logout", { method: "POST" });
    } catch (_) {}
    // Logout juga dari Smart BARA (sesi Supabase-nya dihapus di halaman login BARA).
    window.location.href = BARA_LOGIN + "?logout=1";
  }

  function renderTopbarUser(user) {
    if (!user) return;
    const topbar = document.querySelector(".topbar");
    if (!topbar) return;

    let userBox = document.getElementById("topbarUserBox");
    if (!userBox) {
      userBox = document.createElement("div");
      userBox.id = "topbarUserBox";
      userBox.className = "topbar-user-box";
      topbar.appendChild(userBox);
    }

    const roleName = String(user.role || "viewer").toUpperCase();
    const roleColors = {
      ADMIN: { bg: "#dc2626", text: "#ffffff" },
      EDITOR: { bg: "#059669", text: "#ffffff" },
      VIEWER: { bg: "#475569", text: "#ffffff" }
    };
    const roleStyle = roleColors[roleName] || roleColors.VIEWER;

    userBox.innerHTML = `
      <div style="display:flex; align-items:center; gap:10px; margin-left:auto; font-size:.85rem;">
        ${hasBaraAccess() ? `<a href="${BARA_HOME}" id="btnBackToBara" title="Kembali ke Smart BARA" style="background:rgba(255,255,255,.18); color:#fff; border:1px solid rgba(255,255,255,.3); padding:5px 12px; border-radius:8px; font-size:.78rem; font-weight:700; text-decoration:none; white-space:nowrap;">&larr; Kembali ke Smart BARA</a>` : ""}
        <span style="background:${roleStyle.bg}; color:${roleStyle.text}; font-size:.72rem; font-weight:800; padding:3px 8px; border-radius:6px; letter-spacing:.4px;">
          ${roleName}
        </span>
        <span style="color:#ffffff; font-weight:600; max-width:180px; overflow:hidden; text-overflow:ellipsis; white-space:nowrap;" title="${escapeHtml(user.email)}">
          ${escapeHtml(user.full_name || user.email)}
        </span>
        <button id="btnTopLogout" onclick="BudgetAuth.logout()" style="background:rgba(255,255,255,.18); color:#fff; border:1px solid rgba(255,255,255,.3); padding:5px 12px; border-radius:8px; cursor:pointer; font-size:.78rem; font-weight:700; transition:all .2s;" onmouseover="this.style.background='rgba(239,68,68,.8)'" onmouseout="this.style.background='rgba(255,255,255,.18)'">
          Keluar
        </button>
      </div>
    `;
  }

  // Nama company dinamis (GMI / GIS) dari sesi: tidak ada nama perusahaan hardcode di halaman.
  function applyCompanyBranding(user) {
    const name = String((user && user.company_name) || "").trim();
    window.BudgetCompanyName = name;
    window.BudgetCompanyCode = String((user && user.company) || "").trim();
    if (!name) return;
    document.querySelectorAll("[data-company-name]").forEach(function (el) { el.textContent = name; });
    document.querySelectorAll("[data-company-code]").forEach(function (el) { el.textContent = window.BudgetCompanyCode; });
    if (document.title.indexOf("{company}") >= 0) document.title = document.title.replace("{company}", name);
    else if (!document.title.includes(name)) document.title = document.title + " - " + name;
  }

  // Diset oleh budget-gate.html Smart BARA: "1" bila akun juga punya akses modul Smart BARA.
  // User yang hanya punya akses Budget tidak diberi tombol kembali (BARA akan mengarahkan balik ke sini).
  function hasBaraAccess() {
    try { return localStorage.getItem("budget_has_bara") === "1"; } catch (_) { return false; }
  }

  function escapeHtml(str) {
    return String(str || "").replace(/[&<>"']/g, function (m) {
      return ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[m];
    });
  }

  // =====================================================================
  // Approval BOD: Budget GMI + GIS terkunci setelah disetujui.
  // Server membalas 423 {approval_locked} untuk setiap perubahan data tanpa password master yang benar.
  // Pembungkus fetch di bawah meminta password master lalu mengulang request yang sama
  // (password diminta di SETIAP penyimpanan, tidak diingat).
  // =====================================================================
  const APPROVAL_HEADER = "X-Budget-Master-Password";
  let approvalStatus = null;

  function fmtDateTime(iso) {
    if (!iso) return "-";
    const d = new Date(iso);
    if (isNaN(d.getTime())) return String(iso);
    return d.toLocaleString("id-ID", { day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });
  }

  function injectApprovalStyles() {
    if (document.getElementById("approvalStyles")) return;
    const st = document.createElement("style");
    st.id = "approvalStyles";
    st.textContent = `
      .approval-banner{ display:flex; align-items:center; gap:12px; flex-wrap:wrap; background:#fef3c7; color:#78350f;
        border-bottom:1px solid #f59e0b; padding:10px 20px; font-size:.88rem; }
      .approval-banner b{ color:#713f12; }
      .approval-banner .approval-banner-actions{ margin-left:auto; }
      .approval-dialog{ max-width:460px !important; margin:10vh auto !important; }
      .approval-panel{ max-width:820px !important; }
      .approval-dialog label, .approval-panel label{ display:block; font-weight:700; font-size:.85rem; margin:12px 0 4px; }
      .approval-dialog textarea, .approval-panel textarea{ width:100%; padding:8px 10px; border:1px solid var(--border); border-radius:8px; background:#fafafa; font:inherit; }
      .approval-msg{ min-height:20px; margin-top:10px; font-size:.86rem; font-weight:600; }
      .approval-msg.err{ color:var(--danger); }
      .approval-msg.ok{ color:var(--success); }
      .approval-status-box{ border-radius:12px; padding:14px 16px; font-size:.9rem; line-height:1.5; }
      .approval-status-box.locked{ background:#fef3c7; border:1px solid #f59e0b; color:#78350f; }
      .approval-status-box.open{ background:#ecfdf5; border:1px solid #10b981; color:#065f46; }
      .approval-panel .modal-body table{ min-width:0; font-size:.82rem; }
      .approval-panel .modal-body td{ white-space:normal; }
      .approval-hint{ color:var(--muted); font-size:.8rem; margin-top:4px; }
    `;
    document.head.appendChild(st);
  }

  // Modal sederhana; resolve(nilai) / resolve(null) bila dibatalkan.
  function openModal(opts) {
    injectApprovalStyles();
    const wrap = document.createElement("div");
    wrap.className = "modal";
    wrap.style.display = "block";
    wrap.style.zIndex = "3000";
    wrap.innerHTML = `
      <div class="modal-content ${opts.className || ""}">
        <div class="modal-header"><h3>${escapeHtml(opts.title)}</h3><button type="button" class="close" aria-label="Tutup">&times;</button></div>
        <div class="modal-body">${opts.bodyHtml}</div>
        ${opts.footerHtml ? `<div class="modal-footer">${opts.footerHtml}</div>` : ""}
      </div>`;
    document.body.appendChild(wrap);
    const close = function () {
      document.removeEventListener("keydown", onKey, true);
      wrap.remove();
      if (opts.onClose) opts.onClose();
    };
    const onKey = function (e) {
      if (e.key === "Escape") { e.stopPropagation(); close(); }
    };
    document.addEventListener("keydown", onKey, true);
    wrap.querySelector(".close").addEventListener("click", close);
    wrap.addEventListener("mousedown", function (e) { if (e.target === wrap) close(); });
    return { el: wrap, close: close };
  }

  function askMasterPassword(message, info) {
    return new Promise(function (resolve) {
      let settled = false;
      const finish = function (v) { if (settled) return; settled = true; resolve(v); };
      const by = info && info.approved_by_name
        ? `<p style="margin:0 0 8px;">Budget 2027 (GMI &amp; GIS) disetujui oleh <b>${escapeHtml(info.approved_by_name)}</b> pada ${escapeHtml(fmtDateTime(info.approved_at))}.</p>`
        : "";
      const m = openModal({
        title: "🔒 Password Master Diperlukan",
        className: "approval-dialog",
        bodyHtml: `
          ${by}
          <p style="margin:0;">Data Budget sudah dikunci. Masukkan password master BOD untuk menyimpan perubahan ini.</p>
          <form id="approvalPwForm" autocomplete="off">
            <label for="approvalPwInput">Password master</label>
            <input type="password" id="approvalPwInput" autocomplete="new-password" required>
            <div class="approval-msg ${message ? "err" : ""}" id="approvalPwMsg">${escapeHtml(message || "")}</div>
          </form>`,
        footerHtml: `
          <button type="button" class="btn btn-outline btn-sm" id="approvalPwCancel">Batal</button>
          <button type="submit" form="approvalPwForm" class="btn btn-primary btn-sm">Simpan Perubahan</button>`,
        onClose: function () { finish(null); }
      });
      const input = m.el.querySelector("#approvalPwInput");
      setTimeout(function () { input.focus(); }, 30);
      m.el.querySelector("#approvalPwCancel").addEventListener("click", m.close);
      m.el.querySelector("#approvalPwForm").addEventListener("submit", function (e) {
        e.preventDefault();
        const v = input.value;
        if (!v) return;
        finish(v);
        m.close();
      });
    });
  }

  async function readLockedBody(res) {
    if (!res || res.status !== 423) return null;
    try {
      const data = await res.clone().json();
      return data && data.approval_locked ? data : null;
    } catch (_) { return null; }
  }

  const nativeFetch = window.fetch.bind(window);
  window.fetch = async function (input, init) {
    const res = await nativeFetch(input, init);
    let locked = await readLockedBody(res);
    if (!locked || locked.reason === "too_many_attempts") return res;
    let last = res;
    let msg = locked.reason === "wrong_password" ? locked.error : "";
    while (true) {
      const pw = await askMasterPassword(msg, locked);
      if (pw === null) return last; // batal: pemanggil menerima 423 & menampilkan pesannya
      const headers = new Headers((init && init.headers) || (input instanceof Request ? input.headers : undefined));
      headers.set(APPROVAL_HEADER, encodeURIComponent(pw));
      last = await nativeFetch(input, Object.assign({}, init || {}, { headers: headers }));
      const again = await readLockedBody(last);
      if (!again) return last;
      locked = again;
      if (again.reason === "too_many_attempts") { alert(again.error); return last; }
      msg = again.error || "Password master salah.";
    }
  };

  async function loadApprovalStatus() {
    try {
      const r = await nativeFetch("api/approval/status", { cache: "no-store" });
      if (!r.ok) return null;
      approvalStatus = await r.json();
      return approvalStatus;
    } catch (_) { return null; }
  }

  function renderApprovalUi(status) {
    injectApprovalStyles();
    const topbar = document.querySelector(".topbar");
    let banner = document.getElementById("approvalBanner");
    if (status && status.locked) {
      if (!banner) {
        banner = document.createElement("div");
        banner.id = "approvalBanner";
        banner.className = "approval-banner";
        if (topbar && topbar.parentNode) topbar.parentNode.insertBefore(banner, topbar.nextSibling);
        else document.body.insertBefore(banner, document.body.firstChild);
      }
      banner.innerHTML = `
        <span>🔒 <b>Budget 2027 GMI &amp; GIS telah disetujui BOD</b> oleh ${escapeHtml(status.approved_by_name || "-")}
        pada ${escapeHtml(fmtDateTime(status.approved_at))}. Data hanya bisa dibaca; perubahan memerlukan password master.</span>
        ${status.can_approve ? `<span class="approval-banner-actions"><button type="button" class="btn btn-outline btn-sm" data-approval-open>Kelola Approval</button></span>` : ""}`;
    } else if (banner) {
      banner.remove();
    }

    // Tombol Approval di topbar khusus akun BOD.
    const userBox = document.getElementById("topbarUserBox");
    let btn = document.getElementById("btnApprovalBod");
    if (status && status.can_approve && userBox) {
      if (!btn) {
        btn = document.createElement("button");
        btn.id = "btnApprovalBod";
        btn.type = "button";
        btn.setAttribute("data-approval-open", "");
        btn.style.cssText = "background:#f59e0b; color:#1f2937; border:0; padding:6px 12px; border-radius:8px; cursor:pointer; font-size:.78rem; font-weight:800; white-space:nowrap; margin-right:10px;";
        userBox.insertBefore(btn, userBox.firstChild);
      }
      btn.textContent = status.locked ? "🔒 Approval BOD" : "✅ Approval BOD";
    } else if (btn) {
      btn.remove();
    }
  }

  document.addEventListener("click", function (e) {
    const t = e.target && e.target.closest && e.target.closest("[data-approval-open]");
    if (t) { e.preventDefault(); openApprovalPanel(); }
  });

  async function openApprovalPanel() {
    const status = await loadApprovalStatus();
    if (!status || !status.can_approve) { alert("Hanya akun departemen BOD yang dapat mengelola approval Budget."); return; }
    const locked = !!status.locked;
    const formHtml = locked
      ? `<form id="approvalForm" autocomplete="off">
           <p style="margin:16px 0 0;">Mencabut approval membuka kembali seluruh data Budget GMI &amp; GIS untuk diubah tanpa password.
           Setelah dicabut, approval berikutnya membuat password master baru.</p>
           <label for="apPw">Password master</label>
           <input type="password" id="apPw" autocomplete="new-password" required>
           <label for="apNote">Alasan (opsional)</label>
           <textarea id="apNote" rows="2" maxlength="500"></textarea>
           <div class="approval-msg" id="apMsg"></div>
         </form>`
      : `<form id="approvalForm" autocomplete="off">
           <p style="margin:16px 0 0;">Menyetujui akan <b>mengunci seluruh data Budget 2027 GMI dan GIS</b>. Setelah itu setiap perubahan data
           (oleh siapa pun) wajib memasukkan password master yang Anda buat di bawah. Fitur baca, analisa, dan export tetap bisa dipakai.</p>
           <label for="apPw">Buat password master</label>
           <input type="password" id="apPw" autocomplete="new-password" minlength="8" required>
           <div class="approval-hint">Minimal 8 karakter. Simpan baik-baik: password ini tidak bisa dilihat atau dipulihkan.</div>
           <label for="apPw2">Ulangi password master</label>
           <input type="password" id="apPw2" autocomplete="new-password" minlength="8" required>
           <label for="apNote">Catatan approval (opsional)</label>
           <textarea id="apNote" rows="2" maxlength="500"></textarea>
           <div class="approval-msg" id="apMsg"></div>
         </form>`;
    const m = openModal({
      title: "Approval Budget 2027 (BOD)",
      className: "approval-panel",
      bodyHtml: `
        <div class="approval-status-box ${locked ? "locked" : "open"}">
          ${locked
            ? `🔒 <b>Terkunci</b> sejak ${escapeHtml(fmtDateTime(status.approved_at))} oleh <b>${escapeHtml(status.approved_by_name || "-")}</b>.
               ${status.note ? `<br>Catatan: ${escapeHtml(status.note)}` : ""}`
            : `🟢 <b>Belum disetujui.</b> Data Budget GMI &amp; GIS masih bisa diubah.`}
        </div>
        ${formHtml}
        <h4 style="margin:22px 0 4px;">Riwayat approval &amp; perubahan dengan password master</h4>
        <div id="apLog" class="muted" style="font-size:.85rem;">Memuat…</div>`,
      footerHtml: `
        <button type="button" class="btn btn-outline btn-sm" id="apCancel">Tutup</button>
        <button type="submit" form="approvalForm" class="btn ${locked ? "btn-danger" : "btn-success"} btn-sm" id="apSubmit">
          ${locked ? "Cabut Approval" : "Setujui &amp; Kunci Budget"}</button>`
    });
    m.el.querySelector("#apCancel").addEventListener("click", m.close);
    loadApprovalLog(m.el.querySelector("#apLog"));

    m.el.querySelector("#approvalForm").addEventListener("submit", async function (e) {
      e.preventDefault();
      const msgEl = m.el.querySelector("#apMsg");
      const submitBtn = m.el.querySelector("#apSubmit");
      const pw = m.el.querySelector("#apPw").value;
      const note = m.el.querySelector("#apNote").value;
      msgEl.className = "approval-msg";
      msgEl.textContent = "";
      const body = { password: pw, note: note };
      if (!locked) {
        body.password_confirm = m.el.querySelector("#apPw2").value;
        if (pw.length < 8) { msgEl.className = "approval-msg err"; msgEl.textContent = "Password master minimal 8 karakter."; return; }
        if (pw !== body.password_confirm) { msgEl.className = "approval-msg err"; msgEl.textContent = "Konfirmasi password master tidak sama."; return; }
        if (!confirm("Setujui dan kunci seluruh data Budget 2027 GMI & GIS sekarang?")) return;
      } else if (!confirm("Cabut approval dan buka kembali data Budget GMI & GIS untuk diubah?")) {
        return;
      }
      submitBtn.disabled = true;
      try {
        const r = await nativeFetch(locked ? "api/approval/revoke" : "api/approval/approve", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body)
        });
        const d = await r.json().catch(function () { return {}; });
        if (!r.ok) throw new Error(d.error || "Gagal memproses approval.");
        m.close();
        renderApprovalUi(await loadApprovalStatus());
        alert(locked ? "Approval dicabut. Data Budget GMI & GIS bisa diubah kembali." : "Budget 2027 GMI & GIS disetujui dan dikunci.");
      } catch (err) {
        msgEl.className = "approval-msg err";
        msgEl.textContent = err.message;
      } finally {
        submitBtn.disabled = false;
      }
    });
  }

  async function loadApprovalLog(el) {
    const labels = { approve: "Approve & kunci", revoke: "Cabut approval", edit: "Ubah data (password master)", wrong_password: "Password salah" };
    try {
      const r = await nativeFetch("api/approval/log", { cache: "no-store" });
      const d = await r.json().catch(function () { return {}; });
      if (!r.ok) throw new Error(d.error || "Gagal memuat riwayat.");
      const rows = d.log || [];
      if (!rows.length) { el.textContent = "Belum ada riwayat."; return; }
      el.classList.remove("muted");
      el.innerHTML = `<table><thead><tr><th>Waktu</th><th>Aksi</th><th>Oleh</th><th>Company</th><th>Detail</th></tr></thead><tbody>${
        rows.map(function (x) {
          return `<tr><td>${escapeHtml(fmtDateTime(x.created_at))}</td><td>${escapeHtml(labels[x.action] || x.action)}</td>` +
            `<td>${escapeHtml(x.user_name || "-")}</td><td>${escapeHtml(x.company_code || "-")}</td><td>${escapeHtml(x.detail || "")}</td></tr>`;
        }).join("")
      }</tbody></table>`;
    } catch (err) {
      el.textContent = err.message;
    }
  }

  window.BudgetAuth = {
    getUser: function () { return currentUser; },
    getCompanyName: function () { return window.BudgetCompanyName || ""; },
    isAdmin: function () { return currentUser && currentUser.role === "admin"; },
    isEditor: function () { return currentUser && (currentUser.role === "admin" || currentUser.role === "editor"); },
    logout: logout,
    checkAuth: checkAuth,
    getApprovalStatus: function () { return approvalStatus; },
    openApprovalPanel: openApprovalPanel
  };

  // Jalankan pemeriksaan sesi saat halaman dimuat
  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", checkAuth);
  } else {
    checkAuth();
  }
})();
