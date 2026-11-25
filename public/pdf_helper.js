(function (globalScope) {
  "use strict";

  const A4_LANDSCAPE_W = 841.89;
  const A4_LANDSCAPE_H = 595.28;
  const DEFAULT_FONT = '"Plus Jakarta Sans", "Segoe UI", Arial, sans-serif';

  function base64ToUint8Array(b64) {
    const clean = String(b64 || "").replace(/^data:image\/[a-zA-Z+]+;base64,/, "").trim();
    const bin = atob(clean);
    const len = bin.length;
    const out = new Uint8Array(len);
    for (let i = 0; i < len; i++) {
      out[i] = bin.charCodeAt(i) & 0xff;
    }
    return out;
  }

  /**
   * Builds a multi-page A4 Landscape PDF 1.4 Blob directly from rendered canvases/JPEGs
   * with byte-exact xref offsets and proportional fit margins.
   */
  function buildPdfBlobFromJpegs(pageImages, options) {
    const list = Array.isArray(pageImages) ? pageImages.filter(p => p && p.dataUrl) : [];
    if (list.length === 0) {
      throw new Error("Tidak ada halaman grafik/tabel yang siap diekspor ke PDF.");
    }
    const opts = options || {};
    const pageW = Number(opts.pageWidthPt) || A4_LANDSCAPE_W;
    const pageH = Number(opts.pageHeightPt) || A4_LANDSCAPE_H;
    const marginPt = Number.isFinite(Number(opts.marginPt)) ? Number(opts.marginPt) : 14;
    const enc = new TextEncoder();

    const chunks = [];
    let totalBytes = 0;
    const pushBytes = u8 => {
      chunks.push(u8);
      totalBytes += u8.byteLength;
    };
    const pushStr = s => {
      pushBytes(enc.encode(s));
    };

    // Binary PDF header comment
    pushBytes(new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x34, 0x0a, 0x25, 0xe2, 0xe3, 0xcf, 0xd3, 0x0a]));

    const objCount = 2 + list.length * 3;
    const offsets = new Array(objCount + 1).fill(0);

    // 1: Catalog
    offsets[1] = totalBytes;
    pushStr("1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n");

    // 2: Pages
    const kidRefs = list.map((_, idx) => `${3 + idx * 3} 0 R`).join(" ");
    offsets[2] = totalBytes;
    pushStr(`2 0 obj\n<< /Type /Pages /Kids [ ${kidRefs} ] /Count ${list.length} >>\nendobj\n`);

    list.forEach((pg, idx) => {
      const pageObj = 3 + idx * 3;
      const contentObj = pageObj + 1;
      const imgObj = pageObj + 2;
      const imgBytes = base64ToUint8Array(pg.dataUrl);
      const imgW = Math.max(1, Math.round(Number(pg.width) || 1588));
      const imgH = Math.max(1, Math.round(Number(pg.height) || 1123));

      const availW = pageW - marginPt * 2;
      const availH = pageH - marginPt * 2;
      const scale = Math.min(availW / imgW, availH / imgH);
      const drawW = imgW * scale;
      const drawH = imgH * scale;
      const offX = (pageW - drawW) / 2;
      const offY = (pageH - drawH) / 2;
      const streamCmd = `q\n${drawW.toFixed(2)} 0 0 ${drawH.toFixed(2)} ${offX.toFixed(2)} ${offY.toFixed(2)} cm\n/Im${idx + 1} Do\nQ\n`;

      offsets[pageObj] = totalBytes;
      pushStr(
        `${pageObj} 0 obj\n` +
        `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${pageW.toFixed(2)} ${pageH.toFixed(2)}] ` +
        `/Resources << /XObject << /Im${idx + 1} ${imgObj} 0 R >> >> /Contents ${contentObj} 0 R >>\nendobj\n`
      );

      offsets[contentObj] = totalBytes;
      pushStr(
        `${contentObj} 0 obj\n<< /Length ${streamCmd.length} >>\nstream\n${streamCmd}endstream\nendobj\n`
      );

      offsets[imgObj] = totalBytes;
      pushStr(
        `${imgObj} 0 obj\n` +
        `<< /Type /XObject /Subtype /Image /Width ${imgW} /Height ${imgH} ` +
        `/ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${imgBytes.byteLength} >>\nstream\n`
      );
      pushBytes(imgBytes);
      pushStr("\nendstream\nendobj\n");
    });

    const xrefOffset = totalBytes;
    pushStr(`xref\n0 ${objCount + 1}\n0000000000 65535 f \n`);
    for (let i = 1; i <= objCount; i++) {
      const off = String(offsets[i]).padStart(10, "0");
      pushStr(`${off} 00000 n \n`);
    }
    pushStr(`trailer\n<< /Size ${objCount + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`);

    return new Blob(chunks, { type: "application/pdf" });
  }

  function createA4LandscapePage(scaleOpt) {
    const doc = (typeof document !== "undefined" ? document : null) || globalScope.document;
    const W = 1588;
    const H = 1123;
    const scale = Number(scaleOpt) || 2;
    const canvas = doc.createElement("canvas");
    const ctx = canvas && typeof canvas.getContext === "function" ? canvas.getContext("2d") : null;
    if (!ctx || typeof ctx.fillRect !== "function") return null;
    canvas.width = W * scale;
    canvas.height = H * scale;
    ctx.scale(scale, scale);
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, W, H);
    return {
      canvas,
      ctx,
      W,
      H,
      padX: 40,
      innerW: W - 80,
      scale
    };
  }

  function roundRect(ctx, x, y, w, h, r) {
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

  function truncateText(ctx, text, maxW) {
    const str = String(text || "");
    if (!maxW || maxW <= 0 || typeof ctx.measureText !== "function") return str;
    if (ctx.measureText(str).width <= maxW) return str;
    const ell = "…";
    let lo = 0;
    let hi = str.length;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (ctx.measureText(str.slice(0, mid) + ell).width <= maxW) lo = mid;
      else hi = mid - 1;
    }
    return str.slice(0, lo) + ell;
  }

  function wrapLines(ctx, text, maxW, maxLines) {
    const words = String(text || "-").split(/\s+/).filter(Boolean);
    if (!words.length) return ["-"];
    const lines = [];
    let cur = words[0];
    for (let i = 1; i < words.length; i++) {
      const next = cur + " " + words[i];
      if (typeof ctx.measureText === "function" && ctx.measureText(next).width > maxW) {
        lines.push(cur);
        cur = words[i];
      } else {
        cur = next;
      }
    }
    lines.push(cur);
    if (maxLines && lines.length > maxLines) {
      const kept = lines.slice(0, maxLines);
      kept[maxLines - 1] = truncateText(ctx, kept[maxLines - 1] + " …", maxW);
      return kept;
    }
    return lines;
  }

  function drawChartCard(ctx, opts) {
    const { x, y, w, h, title, subtitle, canvasEl, fontFamily } = opts;
    const ff = fontFamily || DEFAULT_FONT;
    ctx.fillStyle = "#ffffff";
    roundRect(ctx, x, y, w, h, 10);
    ctx.fill();
    ctx.strokeStyle = "#cbd5e1";
    ctx.lineWidth = 1.2;
    ctx.stroke();

    ctx.fillStyle = "#f8fafc";
    roundRect(ctx, x, y, w, 38, 10);
    ctx.fill();
    ctx.fillRect(x, y + 24, w, 14);
    ctx.beginPath();
    ctx.moveTo(x, y + 38);
    ctx.lineTo(x + w, y + 38);
    ctx.strokeStyle = "#e2e8f0";
    ctx.lineWidth = 1;
    ctx.stroke();

    ctx.textBaseline = "middle";
    ctx.textAlign = "left";
    ctx.fillStyle = "#1e3a8a";
    ctx.font = `700 13px ${ff}`;
    ctx.fillText(truncateText(ctx, title || "", w - 180), x + 14, y + 19);

    if (subtitle) {
      ctx.textAlign = "right";
      ctx.fillStyle = "#64748b";
      ctx.font = `500 10.5px ${ff}`;
      ctx.fillText(truncateText(ctx, subtitle, 210), x + w - 14, y + 19);
    }

    if (canvasEl && Number(canvasEl.width) > 0 && Number(canvasEl.height) > 0 && typeof ctx.drawImage === "function") {
      const boxW = w - 24;
      const boxH = h - 50;
      const fit = Math.min(boxW / canvasEl.width, boxH / canvasEl.height);
      const dw = canvasEl.width * fit;
      const dh = canvasEl.height * fit;
      ctx.drawImage(canvasEl, x + 12 + (boxW - dw) / 2, y + 43 + (boxH - dh) / 2, dw, dh);
    } else {
      ctx.textAlign = "center";
      ctx.fillStyle = "#94a3b8";
      ctx.font = `600 12px ${ff}`;
      ctx.fillText("Grafik belum tersedia", x + w / 2, y + h / 2 + 12);
    }
  }

  function drawPageFooter(ctx, W, H, pageNum, totalPages, leftNote, fontFamily) {
    const ff = fontFamily || DEFAULT_FONT;
    const padX = 40;
    const yLine = H - 38;
    ctx.beginPath();
    ctx.moveTo(padX, yLine);
    ctx.lineTo(W - padX, yLine);
    ctx.strokeStyle = "#cbd5e1";
    ctx.lineWidth = 1;
    ctx.stroke();

    ctx.textBaseline = "middle";
    ctx.textAlign = "left";
    ctx.fillStyle = "#64748b";
    ctx.font = `500 11px ${ff}`;
    ctx.fillText(leftNote || ((window.BudgetCompanyName || "") + " • Sistem Budget & Analisa Profit 2027"), padX, H - 20);

    ctx.textAlign = "right";
    ctx.fillStyle = "#334155";
    ctx.font = `700 11px ${ff}`;
    ctx.fillText(`Halaman ${pageNum} dari ${totalPages}`, W - padX, H - 20);
  }

  function downloadBlob(blob, filename) {
    const urlApi = (typeof URL !== "undefined" ? URL : null) || globalScope.URL;
    const doc = (typeof document !== "undefined" ? document : null) || globalScope.document;
    const url = urlApi.createObjectURL(blob);
    const a = doc.createElement("a");
    a.href = url;
    a.download = filename;
    doc.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => { try { urlApi.revokeObjectURL(url); } catch (_e) {} }, 1800);
  }

  function finalizeAndDownloadPdf(pageObjs, filename, leftNote, fontFamily) {
    const total = pageObjs.length;
    const rendered = pageObjs.map((pg, idx) => {
      drawPageFooter(pg.ctx, pg.W, pg.H, idx + 1, total, leftNote, fontFamily);
      return {
        width: pg.canvas.width,
        height: pg.canvas.height,
        dataUrl: pg.canvas.toDataURL("image/jpeg", 0.92)
      };
    });
    const pdfBlob = buildPdfBlobFromJpegs(rendered);
    downloadBlob(pdfBlob, filename);
    return { pageCount: total, byteSize: pdfBlob.size, filename };
  }

  globalScope.BudgetPdfHelper = {
    A4_LANDSCAPE_W,
    A4_LANDSCAPE_H,
    DEFAULT_FONT,
    buildPdfBlobFromJpegs,
    createA4LandscapePage,
    roundRect,
    truncateText,
    wrapLines,
    drawChartCard,
    drawPageFooter,
    downloadBlob,
    finalizeAndDownloadPdf
  };
})(typeof window !== "undefined" ? window : globalThis);
