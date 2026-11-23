import openpyxl

wb = openpyxl.load_workbook("GMI_FORM BARA_GA SEP2026.xlsx", data_only=True, read_only=True)

def dump(sheet_name, max_rows=30):
    ws = wb[sheet_name]
    print(f"\n===== Sheet: {sheet_name} (max_row={ws.max_row}, max_col={ws.max_column}) =====")
    for i, row in enumerate(ws.iter_rows(values_only=True), start=1):
        if i > max_rows:
            break
        vals = ["" if v is None else str(v) for v in row]
        line = " | ".join(vals).rstrip(" |")
        if line.strip():
            print(f"{i:3d}: {line}")

for s in ["GA", "GL07", "JAN26", "BGT YTD"]:
    dump(s, 40)
