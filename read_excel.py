import openpyxl
import json

wb = openpyxl.load_workbook("GMI_FORM BARA_GA SEP2026.xlsx", data_only=True)
print("Sheet names:", wb.sheetnames)

for sheet_name in wb.sheetnames:
    ws = wb[sheet_name]
    print(f"\n===== Sheet: {sheet_name} =====")
    print(f"Dimensions: {ws.dimensions}, max_row={ws.max_row}, max_column={ws.max_column}")
    
    # Print first 40 rows and all columns to understand structure
    for row in ws.iter_rows(min_row=1, max_row=min(40, ws.max_row), values_only=True):
        # Filter out None trailing
        vals = [str(v) if v is not None else "" for v in row]
        line = " | ".join(vals).rstrip(" |")
        if line.strip():
            print(line)
