/**
 * auth.js - Helper Autentikasi Lourdes SSO & Manajemen Topbar Budget 2027
 */
(function () {
  "use strict";

  let currentUser = null;

  async function checkAuth() {
    try {
      const res = await fetch("/api/auth/me", { cache: "no-store" });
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
      return currentUser;
    } catch (e) {
      // Jika di halaman selain login.html dan sesi tidak ada, arahkan ke login
      const currentPath = window.location.pathname;
      if (!currentPath.endsWith("/login.html")) {
        const nextTarget = currentPath + window.location.search;
        const why = e && e.reason && e.reason !== "no_session" ? "&reason=" + encodeURIComponent(e.reason) : "";
        window.location.href = "/login.html?next=" + encodeURIComponent(nextTarget) + why;
      }
      return null;
    }
  }

  async function logout() {
    if (!confirm("Apakah Anda yakin ingin keluar dari Aplikasi Budget 2027?")) return;
    try {
      await fetch("/api/auth/logout", { method: "POST" });
    } catch (_) {}
    window.location.href = "/login.html";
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

  function escapeHtml(str) {
    return String(str || "").replace(/[&<>"']/g, function (m) {
      return ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[m];
    });
  }

  window.BudgetAuth = {
    getUser: function () { return currentUser; },
    getCompanyName: function () { return window.BudgetCompanyName || ""; },
    isAdmin: function () { return currentUser && currentUser.role === "admin"; },
    isEditor: function () { return currentUser && (currentUser.role === "admin" || currentUser.role === "editor"); },
    logout: logout,
    checkAuth: checkAuth
  };

  // Jalankan pemeriksaan sesi saat halaman dimuat
  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", checkAuth);
  } else {
    checkAuth();
  }
})();
