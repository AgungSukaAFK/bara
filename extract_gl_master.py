import json
import re
from collections import Counter, defaultdict
from pathlib import Path
import openpyxl

ROOT = Path(__file__).resolve().parent
BARA_GL_PATH = ROOT / "bara gl.xlsx"
GMI_FORM_PATH = ROOT / "GMI_FORM BARA_GA SEP2026.xlsx"
DATA_AKUN_PATH = ROOT / "data_akun.json"
OUT_GL_MASTER_PATH = ROOT / "data_gl_master.json"


def clean(val):
    return "" if val is None else str(val).strip()


def normalize_no_akun(val):
    s = clean(val)
    if not s:
        return ""
    return s.replace(".", ",")


def is_valid_no_akun(val):
    return bool(re.match(r"^\d{4}([,.\-]\d+)*$", clean(val)))


def is_valid_tipe_akun(val):
    s = clean(val)
    return bool(s) and not re.match(r"^-?\d", s)


def extract_from_workbook(path):
    wb = openpyxl.load_workbook(path, read_only=True, data_only=True)
    acc_counts = defaultdict(Counter)
    canonical_name_map = {}
    vendor_counts = defaultdict(Counter)

    for sname in wb.sheetnames:
        ws = wb[sname]
        idx_map = None
        for row in ws.iter_rows(values_only=True):
            vals = [clean(c) for c in row]
            if not idx_map:
                if "Nama Akun" in vals and "No. Akun" in vals:
                    idx_map = {
                        k: vals.index(k)
                        for k in (
                            "Nama Akun",
                            "No. Akun",
                            "Tipe Akun",
                            "Nama Pelanggan/Pemasok",
                            "Tipe Pelanggan/Pemasok",
                        )
                        if k in vals
                    }
                continue

            def get_col(col_name):
                idx = idx_map.get(col_name)
                return vals[idx] if idx is not None and idx < len(vals) else ""

            nama_akun = get_col("Nama Akun")
            no_akun = normalize_no_akun(get_col("No. Akun"))
            tipe_akun = get_col("Tipe Akun")
            nama_pihak = get_col("Nama Pelanggan/Pemasok")
            tipe_pihak = get_col("Tipe Pelanggan/Pemasok")

            if nama_akun and is_valid_no_akun(no_akun) and is_valid_tipe_akun(tipe_akun):
                low = nama_akun.lower()
                canonical_name_map.setdefault(low, nama_akun)
                acc_counts[low][(no_akun, tipe_akun)] += 1

            if (
                nama_pihak
                and nama_pihak != "0"
                and not re.match(r"^-?\d+(\.\d+)?$", nama_pihak)
                and re.match(r"^(Pemasok|Pelanggan)$", tipe_pihak, re.I)
            ):
                canon_akun = canonical_name_map.get(nama_akun.lower(), nama_akun)
                vendor_counts[(nama_pihak, tipe_pihak.capitalize())][canon_akun] += 1

    return acc_counts, canonical_name_map, vendor_counts


def default_tipe_from_master(nama, kategori):
    low = clean(nama).lower()
    if "pendapatan" in low:
        return "Pendapatan lain"
    if "beban lain" in low or "pinjaman bank" in low or "adm bank" in low:
        return "Beban lain-lain"
    if kategori == "Harga Pokok Penjualan":
        return "Harga Pokok Penjualan"
    return "Beban"


def main():
    data_akun = json.loads(DATA_AKUN_PATH.read_text(encoding="utf-8"))
    master_list = data_akun.get("akun", [])
    master_by_low = {a["nama"].lower(): a for a in master_list}

    bara_acc, bara_names, bara_vendors = extract_from_workbook(BARA_GL_PATH)
    gmi_acc, gmi_names, gmi_vendors = extract_from_workbook(GMI_FORM_PATH)

    # Prioritaskan bara gl.xlsx; pakai GMI_FORM hanya sebagai fallback untuk akun yang belum ada di bara gl
    merged_acc = defaultdict(Counter)
    merged_names = {}
    for low, counts in bara_acc.items():
        merged_acc[low].update(counts)
        merged_names[low] = bara_names[low]
    for low, counts in gmi_acc.items():
        if low not in merged_acc:
            merged_acc[low].update(counts)
            merged_names[low] = gmi_names[low]

    merged_vendors = defaultdict(Counter)
    for k, c in bara_vendors.items():
        merged_vendors[k].update(c)
    for k, c in gmi_vendors.items():
        for ak, cnt in c.items():
            if ak not in merged_vendors[k]:
                merged_vendors[k][ak] += cnt

    gl_accounts = []
    seen_low = set()

    # Alias akun kuesioner yang merujuk ke nama akun GL dengan penulisan sedikit berbeda
    ALIAS_GL_MAP = {
        "pendapatan lain": "pendapatan lain-lain",
        "beban lain-lain": "beban lain",
        "depresiasi kendaraan": "biaya depresiasi lv",
        "depresiasi peralatan kerja": "biaya penyusutan peralatan kerja (direct)",
    }

    # 1. Proses seluruh 49 akun kuesioner terlebih dahulu & perkaya data_akun.json
    for a in master_list:
        low = a["nama"].lower()
        seen_low.add(low)
        counts = merged_acc.get(low)
        if not counts and low in ALIAS_GL_MAP:
            alias_low = ALIAS_GL_MAP[low]
            counts = merged_acc.get(alias_low)
        if counts:
            (no_akun, tipe_akun), ref_cnt = counts.most_common(1)[0]
            has_gl = True
        else:
            no_akun = ""
            tipe_akun = default_tipe_from_master(a["nama"], a.get("kategori", ""))
            ref_cnt = 0
            has_gl = False

        a["no_akun"] = no_akun
        a["tipe_akun"] = tipe_akun
        a["has_gl_binding"] = has_gl

        gl_accounts.append({
            "nama": a["nama"],
            "no_akun": no_akun,
            "tipe_akun": tipe_akun,
            "kategori": a.get("kategori", "Lainnya"),
            "in_questionnaire": True,
            "has_gl_binding": has_gl,
            "ref_count": ref_cnt,
        })

    # 2. Tambahkan seluruh akun tambahan yang ada di bara gl.xlsx (untuk referensi / pilihan manual No. Akun)
    for low, counts in sorted(merged_acc.items(), key=lambda x: merged_names[x[0]].lower()):
        if low in seen_low:
            continue
        (no_akun, tipe_akun), ref_cnt = counts.most_common(1)[0]
        gl_accounts.append({
            "nama": merged_names[low],
            "no_akun": no_akun,
            "tipe_akun": tipe_akun,
            "kategori": tipe_akun,
            "in_questionnaire": False,
            "has_gl_binding": True,
            "ref_count": ref_cnt,
        })

    gl_accounts.sort(key=lambda x: (x["no_akun"] or "9999", x["nama"].lower()))

    pihak_list = []
    for (nama_pihak, tipe_pihak), akuns in sorted(
        merged_vendors.items(), key=lambda item: (-sum(item[1].values()), item[0][0].lower())
    ):
        top_akuns = [
            master_by_low[ak.lower()]["nama"] if ak.lower() in master_by_low else ak
            for ak, _ in akuns.most_common(5)
        ]
        pihak_list.append({
            "nama": nama_pihak,
            "tipe": tipe_pihak,
            "akun_terkait": list(dict.fromkeys(top_akuns)),
            "ref_count": sum(akuns.values()),
        })

    tipe_akun_list = ["Harga Pokok Penjualan", "Beban", "Beban lain-lain", "Pendapatan lain"]
    tipe_pihak_list = ["Pemasok", "Pelanggan", "Internal / Karyawan", "Lainnya"]

    gl_master_payload = {
        "source": "bara gl.xlsx",
        "fallback_source": "GMI_FORM BARA_GA SEP2026.xlsx",
        "total_gl_accounts": len(gl_accounts),
        "mapped_questionnaire_accounts": sum(1 for x in gl_accounts if x["in_questionnaire"] and x["has_gl_binding"]),
        "total_questionnaire_accounts": len(master_list),
        "tipe_akun_list": tipe_akun_list,
        "tipe_pihak_list": tipe_pihak_list,
        "accounts": gl_accounts,
        "pihak_list": pihak_list,
    }

    OUT_GL_MASTER_PATH.write_text(json.dumps(gl_master_payload, ensure_ascii=False, indent=2), encoding="utf-8")
    DATA_AKUN_PATH.write_text(json.dumps(data_akun, ensure_ascii=False, indent=2), encoding="utf-8")

    print(
        f"Generated {OUT_GL_MASTER_PATH.name}: {len(gl_accounts)} accounts "
        f"({gl_master_payload['mapped_questionnaire_accounts']}/{len(master_list)} questionnaire mapped), "
        f"{len(pihak_list)} Pelanggan/Pemasok"
    )


if __name__ == "__main__":
    main()
