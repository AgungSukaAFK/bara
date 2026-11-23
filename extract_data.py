import openpyxl
import json
from collections import OrderedDict

wb = openpyxl.load_workbook("GMI_FORM BARA_GA SEP2026.xlsx", data_only=True, read_only=True)

# 1. Ambil daftar akun dari sheet BGT YTD (baris 3 onwards, kolom B=Description)
ws = wb["BGT YTD"]
accounts = OrderedDict()
for row in ws.iter_rows(min_row=3, values_only=True):
    pic = row[0]
    desc = row[1]
    if not desc or str(desc).strip() == "":
        continue
    # Skip total-ish rows
    if str(desc).strip().upper() in ("TOTAL", "GRAND TOTAL"):
        continue
    # Filter baris header/grup non-akun
    BLACKLIST = {"Beban Operasional", "Harga Pokok Penjualan", "Pendapatan Lain-Lain",
                 "Pendapatan Lain", "REVISI BUDGET (25 AGT 2026)", "Row Labels",
                 "TOTAL", "Grand Total", "Grand total"}
    if str(desc).strip() in BLACKLIST:
        continue
    monthly = []
    for c in range(2, 14):  # Bgt Jan-26 .. Bgt Des26 (index 2..13)
        v = row[c] if c < len(row) else None
        try:
            monthly.append(float(v) if v is not None else 0)
        except (ValueError, TypeError):
            monthly.append(0)
    ytd = row[14] if len(row) > 14 else sum(monthly)
    try:
        ytd = float(ytd) if ytd is not None else sum(monthly)
    except (ValueError, TypeError):
        ytd = sum(monthly)
    accounts[str(desc).strip()] = {
        "nama": str(desc).strip(),
        "budget2026_monthly": monthly,
        "bgt_ytd_2026": ytd,
    }

# 2. Tambahkan kategori & actual 2026 dari sheet GA (baris 6 onwards)
# Kolom: Row Labels | Bgt Jan | Actual Jan | Bgt Feb | Actual Feb | Bgt Mar | Actual Mar | Bgt YTD | Actual YTD
ws2 = wb["GA"]
current_group = ""
for row in ws2.iter_rows(min_row=6, values_only=True):
    label = row[0]
    if not label or str(label).strip() == "":
        continue
    label = str(label).strip()
    # Deteksi group header (nama grup biasanya huruf besar tanpa "Biaya" di depan & nilai budget besar)
    # Group headers: Harga Pokok Penjualan, Beban Operasional
    if label in ("Harga Pokok Penjualan", "Beban Operasional"):
        current_group = label
        continue
    if label in accounts:
        accounts[label]["kategori"] = current_group if current_group else "Lainnya"
        # actual 2026 Q1: index 2=Actual Jan, 4=Actual Feb, 6=Actual Mar
        acts = []
        for idx in (2, 4, 6):
            v = row[idx] if idx < len(row) else None
            try:
                acts.append(float(v) if v is not None else 0)
            except (ValueError, TypeError):
                acts.append(0)
        accounts[label]["actual2026_q1"] = acts
# Default kategori untuk akun yang tidak ditemukan di sheet GA
for a in accounts.values():
    a.setdefault("kategori", "Lainnya")

# Urutkan: group HPP dulu, lalu Beban Operasional, lalu Lainnya
group_order = {"Harga Pokok Penjualan": 0, "Beban Operasional": 1, "Lainnya": 2}
acc_list = list(accounts.values())
acc_list.sort(key=lambda a: (group_order.get(a.get("kategori", "Lainnya"), 99), a["nama"]))

# 3. Distinct departemen & proyek dari sheet GL (streaming, hanya kolom yang diperlukan)
departments = OrderedDict()
projects = OrderedDict()
dept_proyek = OrderedDict()  # dept -> set(proyek)
for sname in wb.sheetnames:
    if not (sname.startswith("GL") or sname.startswith("GA.")):
        continue
    ws = wb[sname]
    # header di baris 2: .. Nama Dept.(idx14), Nama Proyek(idx15)
    for row in ws.iter_rows(min_row=3, values_only=True):
        if len(row) < 16:
            continue
        dept = row[14]
        proyek = row[15]
        if dept and str(dept).strip():
            d = str(dept).strip()
            departments[d] = True
            dept_proyek.setdefault(d, OrderedDict())
        if proyek and str(proyek).strip():
            p = str(proyek).strip()
            projects[p] = True
        if dept and str(dept).strip() and proyek and str(proyek).strip():
            dept_proyek[str(dept).strip()][str(proyek).strip()] = True

out = {
    "source": "GMI_FORM BARA_GA SEP2026.xlsx",
    "periode_referensi": "Januari 2026 - Desember 2026",
    "total_akun": len(acc_list),
    "departemen": sorted(departments.keys()),
    "proyek": sorted(projects.keys()),
    "dept_proyek": {k: sorted(v.keys()) for k, v in dept_proyek.items()},
    "akun": acc_list,
}

with open("data_akun.json", "w", encoding="utf-8") as f:
    json.dump(out, f, ensure_ascii=False, indent=2)

print("Total akun:", len(acc_list))
print("Departemen:", len(departments))
print("Proyek:", len(projects))
for a in acc_list:
    print(f"- [{a.get('kategori','Lainnya')}] {a['nama']} | YTD2026={a['bgt_ytd_2026']:,.0f}")
