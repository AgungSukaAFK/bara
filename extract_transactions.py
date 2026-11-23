import json
from datetime import datetime
from pathlib import Path

import openpyxl


WORKBOOK_PATH = Path(__file__).with_name("GMI_FORM BARA_GA SEP2026.xlsx")
ACCOUNT_PATH = Path(__file__).with_name("data_akun.json")
OUTPUT_PATH = Path(__file__).with_name("data_riwayat_2026.json")
SHEETS = (("GL07", 2), ("GL08", 2), ("GL09", 1))


def clean(value):
    if value is None:
        return ""
    return str(value).strip()


account_names = {
    account["nama"]
    for account in json.loads(ACCOUNT_PATH.read_text(encoding="utf-8"))["akun"]
}
workbook = openpyxl.load_workbook(WORKBOOK_PATH, read_only=True, data_only=True)
transactions = {}

for sheet_name, header_row in SHEETS:
    worksheet = workbook[sheet_name]
    for row in worksheet.iter_rows(min_row=header_row + 1, values_only=True):
        if not any(value is not None for value in row):
            continue

        values = [clean(value) for value in row]
        if len(values) <= 16 or values[13] not in account_names:
            continue
        try:
            transaction_date = datetime.strptime(values[1], "%d %b %Y").date()
        except ValueError:
            continue
        if transaction_date.year != 2026:
            continue

        transaction = {
            "tanggal": transaction_date.isoformat(),
            "sumber": values[2],
            "no_sumber": values[3],
            "keterangan": values[4],
            "debit": values[5],
            "kredit": values[6],
            "saldo_rp": values[7],
            "saldo": values[8],
            "pihak": values[9],
            "tipe_pihak": values[10],
            "no_akun": values[11],
            "bulan": values[12],
            "akun": values[13],
            "tipe_akun": values[14],
            "departemen": values[15],
            "proyek": values[16],
            "nilai_rekonsil": values[19] if len(values) > 19 else "",
        }
        key = tuple(transaction[field] for field in (
            "tanggal", "sumber", "no_sumber", "keterangan", "debit", "kredit",
            "no_akun", "pihak", "akun", "departemen", "proyek",
        ))
        transactions.setdefault(key, transaction)

records = sorted(
    transactions.values(),
    key=lambda item: (item["tanggal"], item["akun"], item["no_sumber"]),
    reverse=True,
)
payload = {
    "source": WORKBOOK_PATH.name,
    "periode": "Januari-September 2026",
    "total": len(records),
    "transaksi": records,
}
OUTPUT_PATH.write_text(json.dumps(payload, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
print(f"Generated {OUTPUT_PATH.name}: {len(records)} transactions for {len(account_names)} master accounts")