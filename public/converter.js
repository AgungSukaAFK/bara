(function () {
  "use strict";

  const BULAN_VALID = [
    "setiap_bulan", "jan", "feb", "mar", "apr", "mei", "jun",
    "jul", "ags", "sep", "okt", "nov", "des"
  ];

  const BULAN_LABELS = {
    setiap_bulan: "Setiap Bulan (01–12)",
    jan: "01 - Jan", feb: "02 - Feb", mar: "03 - Mar", apr: "04 - Apr", mei: "05 - Mei", jun: "06 - Jun",
    jul: "07 - Jul", ags: "08 - Ags", sep: "09 - Sep", okt: "10 - Okt", nov: "11 - Nov", des: "12 - Des"
  };

  function toExportMonthCode(bulanKey) {
    if (bulanKey === "setiap_bulan") return "setiap_bulan";
    const idx = MONTH_ORDER.indexOf(String(bulanKey || "").toLowerCase());
    if (idx >= 0) return String(idx + 1).padStart(2, "0");
    return "01";
  }

  const BULAN_ALIAS_MAP = {
    setiapbulan: "setiap_bulan", tiapbulan: "setiap_bulan", setiap: "setiap_bulan",
    bulanan: "setiap_bulan", rutin: "setiap_bulan", monthly: "setiap_bulan",
    all: "setiap_bulan", allmonths: "setiap_bulan", "12bulan": "setiap_bulan",
    "12bln": "setiap_bulan", perbulan: "setiap_bulan",
    jan: "jan", januari: "jan", january: "jan", "01": "jan", "1": "jan",
    feb: "feb", februari: "feb", february: "feb", peb: "feb", pebruari: "feb", "02": "feb", "2": "feb",
    mar: "mar", maret: "mar", march: "mar", mrt: "mar", "03": "mar", "3": "mar",
    apr: "apr", april: "apr", "04": "apr", "4": "apr",
    mei: "mei", may: "mei", "05": "mei", "5": "mei",
    jun: "jun", juni: "jun", june: "jun", "06": "jun", "6": "jun",
    jul: "jul", juli: "jul", july: "jul", "07": "jul", "7": "jul",
    ags: "ags", agu: "ags", agt: "ags", aug: "ags", agustus: "ags", august: "ags", "08": "ags", "8": "ags",
    sep: "sep", sept: "sep", september: "sep", "09": "sep", "9": "sep",
    okt: "okt", oct: "okt", oktober: "okt", october: "okt", "10": "okt",
    nov: "nov", nop: "nov", november: "nov", nopember: "nov", "11": "nov",
    des: "des", dec: "des", desember: "des", december: "des", "12": "des"
  };

  const MONTH_ORDER = ["jan", "feb", "mar", "apr", "mei", "jun", "jul", "ags", "sep", "okt", "nov", "des"];

  // Kamus normalisasi satuan populer di Indonesia
  const SATUAN_SYNONYM_MAP = {
    pcs: "PCS", pc: "PCS", pce: "PCS", piece: "PCS", pieces: "PCS", bh: "PCS", buah: "PCS", biji: "PCS", butir: "PCS",
    unit: "UNIT", unt: "UNIT", units: "UNIT",
    set: "SET", sets: "SET", stel: "SET",
    paket: "PAKET", pkt: "PAKET", pack: "PACK", pak: "PACK", bungkus: "PACK", bks: "PACK",
    box: "BOX", boks: "BOX", kotak: "BOX",
    dus: "DUS", karton: "DUS", ctn: "DUS", carton: "DUS",
    rim: "RIM", ream: "RIM",
    roll: "ROLL", rol: "ROLL", gulung: "ROLL", glg: "ROLL",
    lembar: "LEMBAR", lbr: "LEMBAR", sheet: "LEMBAR", helai: "LEMBAR",
    batang: "BATANG", btg: "BATANG", lonjor: "BATANG",
    pasang: "PASANG", psg: "PASANG", pair: "PASANG",
    tabung: "TABUNG", tbg: "TABUNG", cylinder: "TABUNG",
    kaleng: "KALENG", klg: "KALENG", can: "KALENG",
    botol: "BOTOL", btl: "BOTOL",
    galon: "GALON", gln: "GALON",
    pail: "PAIL", drum: "DRUM", jerigen: "JERIGEN", jrg: "JERIGEN",
    liter: "LITER", ltr: "LITER", l: "LITER", ml: "ML",
    kg: "KG", kilogram: "KG", gram: "GRAM", gr: "GRAM", ton: "TON",
    meter: "METER", mtr: "METER", m: "METER", m2: "M2", m3: "M3", cm: "CM",
    bulan: "BULAN", bln: "BULAN", month: "BULAN", months: "BULAN",
    tahun: "TAHUN", thn: "TAHUN", year: "TAHUN", years: "TAHUN",
    hari: "HARI", day: "HARI", days: "HARI", jam: "JAM", hour: "JAM",
    orang: "ORANG", org: "ORANG", pax: "PAX", person: "ORANG",
    titik: "TITIK", point: "TITIK", lokasi: "LOKASI",
    ls: "LS", lumpsum: "LS", lot: "LOT", trip: "TRIP", rit: "RIT", kali: "KALI"
  };

  const STANDARD_SATUAN_LIST = [
    "PCS", "UNIT", "BOX", "PACK", "PAKET", "SET", "RIM", "DUS", "ROLL",
    "BOTOL", "KALENG", "GALON", "TABUNG", "PAIL", "DRUM", "JERIGEN",
    "LITER", "KG", "GRAM", "TON", "METER", "M2", "M3",
    "BATANG", "LEMBAR", "PASANG", "BULAN", "TAHUN", "HARI", "JAM",
    "ORANG", "TITIK", "LS", "LOT", "TRIP", "RIT", "KALI"
  ];

  const TARGET_FIELD_OPTIONS = [
    { value: "", label: "-- Abaikan Kolom Ini --" },
    { value: "budget_id", label: "0. ID Budget (Opsional)" },
    { value: "no_sumber", label: "0b. Nomor Sumber (Realisasi)" },
    { value: "akun", label: "1. Nama Akun" },
    { value: "no_akun", label: "2. No. Akun GL" },
    { value: "tipe_akun", label: "3. Tipe Akun GL" },
    { value: "nama_pihak", label: "4. Nama Pelanggan/Pemasok" },
    { value: "skip", label: "6. Skip (YA/TIDAK)" },
    { value: "nama_item", label: "7. Nama Item / Barang (Wajib)" },
    { value: "keterangan", label: "8. Keterangan / Spesifikasi" },
    { value: "bulan", label: "9. Bulan / Periode" },
    { value: "qty", label: "10. Qty / Volume" },
    { value: "satuan", label: "11. Satuan (UOM)" },
    { value: "harga", label: "12. Harga Satuan (Rp)" },
    { value: "total", label: "13. Total / Amount (Hitung Harga/Qty)" },
    { value: "departemen", label: "[Bantu] Departemen Sumber" },
    { value: "month_jan", label: "[Matrix] Kolom Bulan Jan" },
    { value: "month_feb", label: "[Matrix] Kolom Bulan Feb" },
    { value: "month_mar", label: "[Matrix] Kolom Bulan Mar" },
    { value: "month_apr", label: "[Matrix] Kolom Bulan Apr" },
    { value: "month_mei", label: "[Matrix] Kolom Bulan Mei" },
    { value: "month_jun", label: "[Matrix] Kolom Bulan Jun" },
    { value: "month_jul", label: "[Matrix] Kolom Bulan Jul" },
    { value: "month_ags", label: "[Matrix] Kolom Bulan Ags" },
    { value: "month_sep", label: "[Matrix] Kolom Bulan Sep" },
    { value: "month_okt", label: "[Matrix] Kolom Bulan Okt" },
    { value: "month_nov", label: "[Matrix] Kolom Bulan Nov" },
    { value: "month_des", label: "[Matrix] Kolom Bulan Des" }
  ];

  const FIELD_HEADER_ALIASES = {
    budget_id: [
      "id budget", "id_budget", "budget id", "kode budget", "budget code"
    ],
    no_sumber: [
      "nomor sumber", "no. sumber", "no sumber", "no_sumber", "source no", "no bukti", "nomor bukti", "voucher"
    ],
    akun: [
      "nama akun", "akun", "account", "account name", "nama coa", "coa",
      "pos biaya", "pos anggaran", "rekening", "gl account", "expense account",
      "kategori biaya", "budget account", "akun biaya", "nama perkiraan", "perkiraan"
    ],
    no_akun: [
      "no. akun", "no akun", "nomor akun", "kode akun", "kode coa", "no gl",
      "gl code", "account no", "account number", "account code", "coa code", "no perkiraan"
    ],
    tipe_akun: [
      "tipe akun", "jenis akun", "account type", "klasifikasi akun", "kelompok akun", "tipe gl"
    ],
    nama_pihak: [
      "nama pelanggan/pemasok", "pelanggan/pemasok", "nama pemasok", "pemasok", "supplier",
      "vendor", "nama vendor", "nama supplier", "rekanan", "mitra", "pelanggan", "customer", "toko"
    ],
    skip: [
      "skip (ya/tidak)", "skip", "abaikan", "kecualikan", "exclude", "status skip", "nonaktif"
    ],
    nama_item: [
      "nama item", "item", "nama barang", "nama barang/jasa", "barang/jasa", "barang",
      "jasa", "uraian", "uraian kebutuhan", "uraian item", "nama kebutuhan",
      "kebutuhan", "deskripsi item", "item name", "description", "rincian", "produk", "material"
    ],
    keterangan: [
      "keterangan", "spesifikasi", "catatan", "notes", "note", "remarks", "remark",
      "alasan", "detail", "spec", "ket", "lokasi pemakaian", "kegunaan"
    ],
    bulan: [
      "bulan", "month", "periode", "jadwal", "jadwal/bulan", "tanggal", "date", "waktu", "bln"
    ],
    qty: [
      "qty", "quantity", "kuantitas", "vol", "volume", "jml", "banyak", "banyaknya",
      "jumlah item", "jumlah barang", "jumlah unit", "jumlah qty", "total qty", "kebutuhan qty"
    ],
    satuan: [
      "satuan", "unit", "uom", "kemasan", "sat", "unit of measure"
    ],
    harga: [
      "harga satuan (rp)", "harga satuan", "harga", "unit price", "price", "harga (rp)",
      "harga/unit", "harga per unit", "harga barang", "biaya satuan", "rate", "tarif", "nominal satuan", "het"
    ],
    total: [
      "estimasi total/tahun (rp)", "estimasi total/tahun", "total/tahun", "total tahun",
      "total", "subtotal", "total biaya", "total harga", "jumlah harga", "jumlah biaya",
      "nilai", "amount", "nominal", "budget", "anggaran", "rab", "grand total"
    ],
    departemen: [
      "departemen", "department", "dept", "divisi", "division", "bagian"
    ]
  };

  const ACCOUNT_SEMANTIC_HINTS = [
    { targetSub: "biaya peralatan kerja", terms: ["peralatan kerja", "perkakas", "tools", "alat kerja", "apd", "bor", "gerinda", "tang", "teknisi", "helm safety", "sepatu safety", "las", "kunci pas", "multimeter", "kabel ties", "kabel duct", "apar"] },
    { targetSub: "biaya perlengkapan kantor", terms: ["perlengkapan kantor", "kursi kantor", "meja kantor", "lemari", "ac kantor", "printer", "laptop", "komputer", "infokus", "proyektor", "cctv", "monitor", "scanner"] },
    { targetSub: "biaya atk", terms: ["atk", "alat tulis", "kertas", "hvs", "tinta", "toner", "pulpen", "spidol", "map", "ordner", "fotocopy", "fotokopi", "stapler", "amplop"] },
    { targetSub: "biaya listrik", terms: ["listrik", "pln", "token listrik", "kwh"] },
    { targetSub: "biaya telekomunikasi", terms: ["telekomunikasi", "internet", "wifi", "indihome", "biznet", "pulsa", "telepon", "paket data", "starlink"] },
    { targetSub: "biaya sewa kendaraan", terms: ["sewa kendaraan", "rental mobil", "sewa mobil", "triton", "hilux", "avanza", "innova"] },
    { targetSub: "biaya sewa gedung", terms: ["sewa gedung", "sewa kantor", "sewa gudang", "sewa ruko", "kontrak kantor", "mess"] },
    { targetSub: "biaya stnk, kir & pajak kendaraan", terms: ["stnk", "kir", "pajak kendaraan", "pkb", "plat nomor"] },
    { targetSub: "biaya asuransi kendaraan", terms: ["asuransi kendaraan", "asuransi mobil", "polis kendaraan"] },
    { targetSub: "biaya pemeliharaan kendaraan", terms: ["pemeliharaan kendaraan", "service kendaraan", "servis mobil", "ganti oli", "ban mobil", "aki", "sparepart"] },
    { targetSub: "biaya transportasi", terms: ["transportasi", "bbm", "bensin", "pertalite", "pertamax", "solar", "dexlite", "parkir", "grab", "gojek"] },
    { targetSub: "biaya e-toll", terms: ["e-toll", "etoll", "e toll", "tol", "kartu tol"] },
    { targetSub: "biaya kebutuhan dapur", terms: ["kebutuhan dapur", "dapur", "pantry", "galon", "aqua", "kopi", "teh", "gula", "sabun cuci", "tisu"] },
    { targetSub: "biaya materai", terms: ["materai", "meterai"] },
    { targetSub: "biaya ongkos kirim", terms: ["ongkos kirim", "ongkir", "ekspedisi", "kurir", "jne", "jnt", "tiki", "sicepat", "cargo", "pengiriman"] },
    { targetSub: "biaya entertainment", terms: ["entertain", "jamuan", "meeting klien", "tamu", "konsumsi meeting"] },
    { targetSub: "biaya perawatan gedung", terms: ["perawatan gedung", "pemeliharaan gedung", "renovasi", "kebersihan", "cleaning"] }
  ];

  // Fallback referensi harga pasar lokal di browser (jika offline / instan sebelum API selesai)
  const LOCAL_MARKET_PRICE_FALLBACK = [
    { keywords: ["laptop", "notebook", "thinkpad", "macbook"], nama: "Laptop Kerja", harga: 11500000, satuan: "UNIT", akun: "Biaya Perlengkapan Kantor" },
    { keywords: ["pc", "komputer", "desktop"], nama: "PC Desktop", harga: 9500000, satuan: "UNIT", akun: "Biaya Perlengkapan Kantor" },
    { keywords: ["printer", "epson", "laserjet"], nama: "Printer Kantor", harga: 3450000, satuan: "UNIT", akun: "Biaya Perlengkapan Kantor" },
    { keywords: ["proyektor", "infocus", "projector"], nama: "Proyektor", harga: 6500000, satuan: "UNIT", akun: "Biaya Perlengkapan Kantor" },
    { keywords: ["ac split", "air conditioner", "daikin"], nama: "AC Split", harga: 5800000, satuan: "UNIT", akun: "Biaya Perlengkapan Kantor" },
    { keywords: ["meja"], nama: "Meja Kantor", harga: 1850000, satuan: "UNIT", akun: "Biaya Perlengkapan Kantor" },
    { keywords: ["kursi"], nama: "Kursi Kantor", harga: 1250000, satuan: "UNIT", akun: "Biaya Perlengkapan Kantor" },
    { keywords: ["lemari", "filing cabinet", "rak"], nama: "Lemari Arsip", harga: 2650000, satuan: "UNIT", akun: "Biaya Perlengkapan Kantor" },
    { keywords: ["cctv", "hikvision"], nama: "CCTV", harga: 1200000, satuan: "UNIT", akun: "Biaya Perlengkapan Kantor" },
    { keywords: ["mesin bor", "bor bosch", "bor makita", "bor tekiro", "impact drill", "cordless drill"], nama: "Mesin Bor", harga: 1650000, satuan: "UNIT", akun: "Biaya Peralatan Kerja" },
    { keywords: ["mata bor", "drill bit"], nama: "Mata Bor", harga: 150000, satuan: "PCS", akun: "Biaya Peralatan Kerja" },
    { keywords: ["mesin gerinda", "gerinda tangan"], nama: "Mesin Gerinda", harga: 780000, satuan: "UNIT", akun: "Biaya Peralatan Kerja" },
    { keywords: ["batu gerinda", "mata gerinda"], nama: "Batu Gerinda", harga: 18000, satuan: "PCS", akun: "Biaya Peralatan Kerja" },
    { keywords: ["mesin las", "inverter las"], nama: "Mesin Las", harga: 3500000, satuan: "UNIT", akun: "Biaya Peralatan Kerja" },
    { keywords: ["kompresor"], nama: "Kompresor", harga: 4800000, satuan: "UNIT", akun: "Biaya Peralatan Kerja" },
    { keywords: ["genset", "generator"], nama: "Genset", harga: 12500000, satuan: "UNIT", akun: "Biaya Peralatan Kerja" },
    { keywords: ["tool box", "toolbox", "toolset", "kunci sok", "kunci pas"], nama: "Tool Set / Kunci Mekanik", harga: 1450000, satuan: "SET", akun: "Biaya Peralatan Kerja" },
    { keywords: ["tang", "obeng", "palu", "kunci inggris", "krimping"], nama: "Hand Tools", harga: 135000, satuan: "PCS", akun: "Biaya Peralatan Kerja" },
    { keywords: ["multimeter", "avometer", "tang ampere", "clamp meter"], nama: "Alat Ukur Listrik", harga: 850000, satuan: "UNIT", akun: "Biaya Peralatan Kerja" },
    { keywords: ["kabel ties", "cable tie"], nama: "Kabel Ties", harga: 45000, satuan: "PACK", akun: "Biaya Peralatan Kerja" },
    { keywords: ["kabel duct"], nama: "Kabel Duct", harga: 42000, satuan: "BATANG", akun: "Biaya Peralatan Kerja" },
    { keywords: ["kabel", "roll kabel"], nama: "Kabel Listrik", harga: 450000, satuan: "ROLL", akun: "Biaya Peralatan Kerja" },
    { keywords: ["isolasi", "lakban", "double tape", "dobel tape", "lem"], nama: "Isolasi / Lem", harga: 28000, satuan: "PCS", akun: "Biaya Peralatan Kerja" },
    { keywords: ["wd-40", "wd40", "contact cleaner", "grease"], nama: "Cairan Perawatan", harga: 85000, satuan: "KALENG", akun: "Biaya Peralatan Kerja" },
    { keywords: ["helm safety", "helm proyek"], nama: "Helm Safety", harga: 145000, satuan: "PCS", akun: "Biaya Peralatan Kerja" },
    { keywords: ["sepatu safety", "safety shoes"], nama: "Sepatu Safety", harga: 525000, satuan: "PASANG", akun: "Biaya Peralatan Kerja" },
    { keywords: ["rompi", "wearpack", "seragam"], nama: "Rompi / Wearpack", harga: 215000, satuan: "PCS", akun: "Biaya Peralatan Kerja" },
    { keywords: ["sarung tangan", "kacamata safety", "masker", "earplug"], nama: "APD", harga: 75000, satuan: "PCS", akun: "Biaya Peralatan Kerja" },
    { keywords: ["apar", "pemadam"], nama: "Tabung APAR", harga: 650000, satuan: "TABUNG", akun: "Biaya Peralatan Kerja" },
    { keywords: ["kalibrasi"], nama: "Kalibrasi Alat", harga: 3500000, satuan: "PAKET", akun: "Biaya Peralatan Kerja" },
    { keywords: ["kertas a4", "kertas f4", "hvs", "paperone", "sidu"], nama: "Kertas HVS A4", harga: 58000, satuan: "RIM", akun: "Biaya ATK" },
    { keywords: ["tinta", "toner", "cartridge"], nama: "Tinta / Toner", harga: 285000, satuan: "PCS", akun: "Biaya ATK" },
    { keywords: ["pulpen", "spidol", "pensil", "stabilo"], nama: "Alat Tulis", harga: 38000, satuan: "BOX", akun: "Biaya ATK" },
    { keywords: ["ordner", "bantex", "map", "amplop", "binder"], nama: "Map / Ordner", harga: 35000, satuan: "PCS", akun: "Biaya ATK" },
    { keywords: ["stapler", "clip", "gunting", "cutter", "kalkulator"], nama: "Peralatan ATK", harga: 45000, satuan: "PCS", akun: "Biaya ATK" },
    { keywords: ["materai", "meterai"], nama: "Materai 10.000", harga: 10000, satuan: "PCS", akun: "Biaya Materai" },
    { keywords: ["sewa mobil", "rental mobil", "sewa kendaraan", "triton", "hilux", "innova", "avanza"], nama: "Sewa Kendaraan", harga: 18500000, satuan: "UNIT", akun: "Biaya Sewa Kendaraan" },
    { keywords: ["sewa gedung", "sewa kantor", "sewa mess", "sewa gudang"], nama: "Sewa Gedung / Mess", harga: 75000000, satuan: "TAHUN", akun: "Biaya Sewa Gedung" },
    { keywords: ["service mobil", "servis kendaraan", "ganti oli", "pemeliharaan kendaraan"], nama: "Service Kendaraan", harga: 2500000, satuan: "UNIT", akun: "Biaya Pemeliharaan Kendaraan" },
    { keywords: ["ban", "aki", "sparepart", "filter oli", "kampas"], nama: "Sparepart Kendaraan", harga: 1850000, satuan: "PCS", akun: "Biaya Pemeliharaan Kendaraan" },
    { keywords: ["stnk", "kir", "pajak kendaraan"], nama: "STNK & Pajak Kendaraan", harga: 4500000, satuan: "UNIT", akun: "Biaya STNK, KIR & Pajak Kendaraan" },
    { keywords: ["asuransi kendaraan", "asuransi mobil"], nama: "Asuransi Kendaraan", harga: 6800000, satuan: "UNIT", akun: "Biaya Asuransi Kendaraan" },
    { keywords: ["bbm", "bensin", "solar", "pertamina", "pertamax", "pertalite"], nama: "BBM Operasional", harga: 1500000, satuan: "BULAN", akun: "Biaya Transportasi" },
    { keywords: ["e-toll", "etoll", "tol"], nama: "E-Toll", harga: 1000000, satuan: "BULAN", akun: "Biaya E-Toll card" },
    { keywords: ["listrik", "pln", "token listrik"], nama: "Listrik PLN", harga: 4500000, satuan: "BULAN", akun: "Biaya Listrik" },
    { keywords: ["internet", "wifi", "indihome", "biznet", "pulsa", "telekomunikasi"], nama: "Internet & Telekomunikasi", harga: 1850000, satuan: "BULAN", akun: "Biaya Telekomunikasi Staff" },
    { keywords: ["galon", "aqua", "kopi", "teh", "gula", "dapur", "pantry", "tisu", "sabun"], nama: "Kebutuhan Dapur", harga: 750000, satuan: "PAKET", akun: "Biaya Kebutuhan Dapur" },
    { keywords: ["ongkir", "ekspedisi", "jne", "jnt", "cargo", "pengiriman"], nama: "Ekspedisi / Ongkir", harga: 650000, satuan: "BULAN", akun: "Biaya Ongkos Kirim" }
  ];

  // State global lokal
  let masterAkunList = [];
  let masterSettings = {
    departemen: ["HR", "GA", "IT", "HSE", "LEGAL", "SERVICE", "PRODUKSI", "WAREHOUSE", "PURCHASING", "LOGISTIK", "FINANCE"],
    proyek: [],
    dept_proyek_map: {},
    dept_akun_map: {},
    asset_threshold: 5000000,
    depreciation_years: 5
  };
  let masterGl = {
    accounts: [],
    pihak_list: [],
    tipe_akun_list: ["Harga Pokok Penjualan", "Beban", "Beban lain-lain", "Pendapatan lain"]
  };
  let historyCatalog = {
    items_2027: [],
    items_2026: [],
    market_ref: LOCAL_MARKET_PRICE_FALLBACK
  };
  let externalPriceCache = {}; // normItemKey -> lookupResult from /api/converter/lookup-prices

  let parsedWorkbook = null; // { fileName, sheets: [{ name, rows: [][] }] }
  let activeSheetIndex = 0;
  let activeHeaderRowIndex = 0;
  let columnMapping = [];
  let manualAccountMap = {}; // normalizedRawAccount -> canonicalAccountName
  let rowInlineEdits = {}; // rowId -> { akun, bulan, qty, satuan, harga, nama_pihak }
  let convertedRows = [];
  let sourceSummaryStats = { totalSourceQty: 0, totalSourceAmount: 0, sourceRowCount: 0 };
  let previewFilterMode = "all";
  let currentPage = 1;
  const PAGE_SIZE = 100;

  // =====================================================
  // INISIALISASI READ-ONLY MASTER DATA & HISTORY CATALOG
  // =====================================================
  async function loadMasterReferences() {
    try {
      const [rAkun, rSet, rGl, rHist] = await Promise.all([
        fetch("/api/akun").catch(() => null),
        fetch("/api/settings").catch(() => null),
        fetch("/api/gl-master").catch(() => null),
        fetch("/api/converter/history-catalog").catch(() => null)
      ]);

      if (rAkun && rAkun.ok) {
        const d = await rAkun.json();
        if (Array.isArray(d)) masterAkunList = d;
      }
      if (rSet && rSet.ok) {
        const s = await rSet.json();
        if (s && typeof s === "object") masterSettings = Object.assign({}, masterSettings, s);
      }
      if (rGl && rGl.ok) {
        const g = await rGl.json();
        if (g && typeof g === "object") masterGl = Object.assign({}, masterGl, g);
      }
      if (rHist && rHist.ok) {
        const h = await rHist.json();
        if (h && h.ok) {
          historyCatalog = {
            items_2027: Array.isArray(h.items_2027) ? h.items_2027 : [],
            items_2026: Array.isArray(h.items_2026) ? h.items_2026 : [],
            market_ref: Array.isArray(h.market_ref) && h.market_ref.length ? h.market_ref : LOCAL_MARKET_PRICE_FALLBACK
          };
        }
      }
    } catch (_e) {
      // Fallback aman apabila offline
    }

    if (!masterAkunList.length && Array.isArray(masterGl.accounts) && masterGl.accounts.length) {
      masterAkunList = masterGl.accounts.map(a => ({
        nama: a.nama,
        kategori: a.kategori || "Operasional",
        no_akun: a.no_akun || "",
        tipe_akun: a.tipe_akun || "Beban"
      }));
    }

    populateStaticDropdowns();
    updateRuleHintBanner();
    if (parsedWorkbook) {
      recomputeConvertedRows();
    }
  }

  function populateStaticDropdowns() {
    const deptSelect = document.getElementById("convTargetDept");
    if (deptSelect) {
      const prev = deptSelect.value;
      const depts = Array.isArray(masterSettings.departemen) ? masterSettings.departemen : [];
      deptSelect.innerHTML =
        `<option value="">-- Semua Departemen / Umum (${masterAkunList.length} Akun) --</option>` +
        depts.map(d => {
          const deptAkuns = Array.isArray(masterSettings.dept_akun_map?.[d]) ? masterSettings.dept_akun_map[d] : [];
          const countTxt = deptAkuns.length > 0 ? ` (${deptAkuns.length} Akun Aktif)` : "";
          return `<option value="${escapeHtml(d)}">${escapeHtml(d)}${countTxt}</option>`;
        }).join("");
      if (prev && depts.includes(prev)) deptSelect.value = prev;
    }

    populateAccountTargetDropdowns();
  }

  function populateAccountTargetDropdowns() {
    const dept = getTargetDeptValue();
    const deptAllowed = (dept && Array.isArray(masterSettings.dept_akun_map?.[dept]) && masterSettings.dept_akun_map[dept].length)
      ? new Set(masterSettings.dept_akun_map[dept])
      : null;

    const formatAkunLabel = (a) => {
      const gl = resolveAccountGl(a.nama, dept);
      const code = gl.no_akun || a.no_akun || "";
      const tipe = gl.tipe_akun || a.tipe_akun || "";
      return `${a.nama}${code ? " [" + code + (tipe ? " • " + tipe : "") + "]" : ""}`;
    };

    let optionsHtml = "";
    if (deptAllowed) {
      const inDept = masterAkunList.filter(a => deptAllowed.has(a.nama));
      const outDept = masterAkunList.filter(a => !deptAllowed.has(a.nama));
      optionsHtml += `<optgroup label="Akun Departemen ${escapeHtml(dept)} (${inDept.length} Akun)">` +
        inDept.map(a => `<option value="${escapeHtml(a.nama)}">${escapeHtml(formatAkunLabel(a))}</option>`).join("") +
        `</optgroup>`;
      if (outDept.length > 0) {
        optionsHtml += `<optgroup label="Akun Master Lainnya (${outDept.length} Akun)">` +
          outDept.map(a => `<option value="${escapeHtml(a.nama)}">${escapeHtml(formatAkunLabel(a))}</option>`).join("") +
          `</optgroup>`;
      }
    } else {
      optionsHtml = masterAkunList.map(a =>
        `<option value="${escapeHtml(a.nama)}">${escapeHtml(formatAkunLabel(a))}</option>`
      ).join("");
    }

    const targetAkunSel = document.getElementById("convTargetAkun");
    if (targetAkunSel) {
      const prev = targetAkunSel.value;
      targetAkunSel.innerHTML =
        `<option value="">-- Deteksi Otomatis dari Isi / Kolom Akun (${masterAkunList.length} Akun) --</option>` +
        optionsHtml +
        `<option value="__CUSTOM_NEW_AKUN__">+ Ketik Nama Akun Baru...</option>`;
      if (prev && masterAkunList.some(a => a.nama === prev)) targetAkunSel.value = prev;
    }

    const defAkunSelect = document.getElementById("convOptDefaultAkun");
    if (defAkunSelect) {
      const prev = defAkunSelect.value;
      defAkunSelect.innerHTML =
        `<option value="">-- Biarkan Kosong / Ikuti Pilihan #4 --</option>` +
        optionsHtml;
      if (prev && masterAkunList.some(a => a.nama === prev)) defAkunSelect.value = prev;
    }
  }

  function onChangeTargetDept() {
    populateAccountTargetDropdowns();
    recomputeConvertedRows();
  }

  function onChangeTargetAkun() {
    const targetSel = document.getElementById("convTargetAkun");
    const defSel = document.getElementById("convOptDefaultAkun");
    if (targetSel && targetSel.value === "__CUSTOM_NEW_AKUN__") {
      const typed = typeof prompt === "function" ? prompt("Masukkan Nama Akun Baru:", "") : "";
      if (typed && String(typed).trim()) {
        const clean = String(typed).replace(/\s+/g, " ").trim();
        if (!masterAkunList.some(a => a.nama.toLowerCase() === clean.toLowerCase())) {
          masterAkunList.push({ nama: clean, kategori: "Beban Operasional", no_akun: "", tipe_akun: "Beban", is_custom: true });
          populateAccountTargetDropdowns();
        }
        targetSel.value = clean;
      } else {
        targetSel.value = "";
      }
    }
    if (targetSel && defSel) {
      defSel.value = targetSel.value;
    }
    recomputeConvertedRows();
  }

  function onChangeFallbackAkun() {
    const targetSel = document.getElementById("convTargetAkun");
    const defSel = document.getElementById("convOptDefaultAkun");
    if (targetSel && defSel && defSel.value) {
      targetSel.value = defSel.value;
    }
    recomputeConvertedRows();
  }

  function updateRuleHintBanner() {
    const box = document.getElementById("convRuleHint");
    if (!box) return;
    const threshold = getAssetThreshold();
    const depYears = Number(masterSettings.depreciation_years) || 5;
    const dept = getTargetDeptValue();
    const targetAkun = getTargetAkunValue();
    const deptAllowedCount = (dept && Array.isArray(masterSettings.dept_akun_map?.[dept]) && masterSettings.dept_akun_map[dept].length)
      ? masterSettings.dept_akun_map[dept].length
      : masterAkunList.length;

    const deptInfo = dept
      ? `Dept <strong>${escapeHtml(dept)}</strong> (${deptAllowedCount} akun aktif; Peralatan Kerja &rarr; <b>${isServiceOrProduksiDept(dept) ? "HPP" : "Beban"}</b>)`
      : `Semua Departemen (<strong>${masterAkunList.length}</strong> Akun Master)`;

    const akunInfo = targetAkun
      ? `Akun Pilihan: <strong>${escapeHtml(targetAkun)}</strong>`
      : `Akun: <strong>Auto Deteksi</strong>`;

    const histCount = (historyCatalog.items_2027 || []).length + (historyCatalog.items_2026 || []).length;

    box.innerHTML =
      `<span>🏢 ${deptInfo}</span>` +
      `<span>📂 ${akunInfo}</span>` +
      `<span>📚 Referensi History: <strong>${fmtNum(histCount)}</strong> item + Internet</span>` +
      `<span>🏷️ Asset &ge; <strong>Rp ${fmtNum(threshold)}</strong> (${depYears} thn)</span>`;
  }

  // =====================================================
  // UTILITAS FORMAT & HELPER ATURAN BISNIS
  // =====================================================
  function escapeHtml(str) {
    return String(str == null ? "" : str)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function fmtNum(n) {
    const v = Number(n) || 0;
    if (Math.abs(v - Math.round(v)) > 0.001) {
      return v.toLocaleString("id-ID", { minimumFractionDigits: 0, maximumFractionDigits: 2 });
    }
    return Math.round(v).toLocaleString("id-ID");
  }

  function fmtRp(n) {
    return "Rp " + Math.round(Number(n) || 0).toLocaleString("id-ID");
  }

  function showToast(msg, type = "info") {
    const c = document.getElementById("toastContainer");
    if (!c) return;
    const div = document.createElement("div");
    div.className = `toast toast-${type === "error" ? "error" : type === "warn" ? "warn" : type === "success" ? "success" : "info"}`;
    div.textContent = msg;
    c.appendChild(div);
    setTimeout(() => {
      if (div.classList) div.classList.add("is-hiding");
    }, 3200);
    setTimeout(() => {
      if (div.parentNode) div.parentNode.removeChild(div);
    }, 3600);
  }

  function isServiceOrProduksiDept(dept) {
    const d = String(dept || "").trim().toUpperCase();
    return d === "SERVICE" || d === "PRODUKSI" || d.includes("SERVICE") || d.includes("PRODUKSI");
  }

  function isBiayaPeralatanKerja(akunName) {
    return String(akunName || "").trim().toLowerCase() === "biaya peralatan kerja";
  }

  function isAssetEligibleAccount(akunName) {
    const lower = String(akunName || "").trim().toLowerCase();
    return lower === "biaya peralatan kerja" || lower === "biaya perlengkapan kantor";
  }

  function getAssetThreshold() {
    const v = Number(masterSettings && masterSettings.asset_threshold);
    return Number.isFinite(v) && v > 0 ? v : 5000000;
  }

  function getAssetIdentity(akunName, harga) {
    if (!isAssetEligibleAccount(akunName)) return "-";
    return Number(harga || 0) >= getAssetThreshold() ? "Asset" : "Non Asset";
  }

  function getTipeAkunClass(tipe) {
    const t = String(tipe || "").toLowerCase();
    if (t.includes("pokok") || t.includes("hpp")) return "tipe-hpp";
    if (t.includes("beban lain")) return "tipe-beban-lain";
    if (t.includes("pendapatan")) return "tipe-pendapatan";
    return "tipe-beban";
  }

  function getTargetDeptValue() {
    const el = document.getElementById("convTargetDept");
    return el ? String(el.value || "").trim() : "";
  }

  function getTargetAkunValue() {
    const el = document.getElementById("convTargetAkun");
    if (el && el.value) return String(el.value).trim();
    const defEl = document.getElementById("convOptDefaultAkun");
    return defEl ? String(defEl.value || "").trim() : "";
  }

  function normText(s) {
    return String(s == null ? "" : s)
      .toLowerCase()
      .normalize("NFKD")
      .replace(/[^\w\s]/g, " ")
      .replace(/\s+/g, " ")
      .trim();
  }

  function normGlCode(s) {
    return String(s == null ? "" : s).replace(/[^a-zA-Z0-9]/g, "").toLowerCase();
  }

  function findGlAccountRecord(canonicalAkun) {
    const low = String(canonicalAkun || "").trim().toLowerCase();
    if (!low) return null;
    const fromGl = (masterGl.accounts || []).find(a => String(a.nama || "").trim().toLowerCase() === low);
    const fromMaster = masterAkunList.find(a => String(a.nama || "").trim().toLowerCase() === low);
    if (fromMaster && fromGl) {
      return Object.assign({}, fromGl, {
        no_akun: fromMaster.no_akun || fromGl.no_akun || "",
        tipe_akun: fromMaster.tipe_akun || fromGl.tipe_akun || "",
        kategori: fromMaster.kategori || fromGl.kategori || "Operasional"
      });
    }
    return fromMaster || fromGl || null;
  }

  function resolveAccountGl(canonicalAkun, dept, fallbackNoAkun = "", fallbackTipe = "") {
    if (!canonicalAkun) return { no_akun: fallbackNoAkun || "", tipe_akun: fallbackTipe || "" };
    const rec = findGlAccountRecord(canonicalAkun);
    const no_akun = (rec && rec.no_akun ? String(rec.no_akun) : "") || String(fallbackNoAkun || "");
    let tipe_akun = (rec && rec.tipe_akun ? String(rec.tipe_akun) : "") || String(fallbackTipe || "");
    if (!tipe_akun) {
      const nLow = String(canonicalAkun || "").toLowerCase();
      const cStr = String(no_akun || "");
      if (cStr.startsWith("5") || nLow.includes("hpp") || nLow.includes("harga pokok")) tipe_akun = "Harga Pokok Penjualan";
      else if (cStr.startsWith("7") || nLow.includes("lain-lain") || nLow.includes("adm bank") || nLow.includes("bunga")) tipe_akun = "Beban lain-lain";
      else if (cStr.startsWith("8") || nLow.includes("pendapatan") || nLow.includes("gain")) tipe_akun = "Pendapatan lain";
      else tipe_akun = "Beban";
    }
    if (isBiayaPeralatanKerja(canonicalAkun)) {
      tipe_akun = isServiceOrProduksiDept(dept) ? "Harga Pokok Penjualan" : "Beban";
    }
    return { no_akun, tipe_akun };
  }

  // =====================================================
  // PARSING FILE EXCEL (.xlsx/.xlsm), CSV/TSV & HTML/XML .xls
  // =====================================================
  function extractExcelCellValue(cell) {
    if (!cell) return "";
    let val = cell.value;
    if (val == null) return "";
    if (typeof val === "object") {
      if (val instanceof Date) return val;
      if (val.result !== undefined && val.result !== null) {
        val = val.result;
      } else if (Array.isArray(val.richText)) {
        val = val.richText.map(part => part && part.text ? part.text : "").join("");
      } else if (val.text !== undefined) {
        val = val.text;
      } else if (val.hyperlink !== undefined) {
        val = val.hyperlink;
      } else if (val.error !== undefined) {
        return "";
      }
    }
    if (val instanceof Date) return val;
    if (typeof val === "number") return Number.isFinite(val) ? val : "";
    if (typeof val === "boolean") return val ? "YA" : "TIDAK";
    return String(val).trim();
  }

  function detectCsvDelimiter(text) {
    const firstLines = text.split(/\r?\n/).slice(0, 8).filter(l => l.trim());
    const candidates = [",", ";", "\t", "|"];
    let bestDelim = ",";
    let bestScore = -1;

    for (const delim of candidates) {
      const counts = firstLines.map(line => {
        let count = 0;
        let inQuotes = false;
        for (let i = 0; i < line.length; i++) {
          const ch = line[i];
          if (ch === '"') inQuotes = !inQuotes;
          else if (!inQuotes && ch === delim) count++;
        }
        return count;
      });
      const nonZero = counts.filter(c => c > 0);
      if (!nonZero.length) continue;
      const avg = nonZero.reduce((s, c) => s + c, 0) / counts.length;
      const same = nonZero.every(c => c === nonZero[0]) ? 1.5 : 1;
      const score = avg * same;
      if (score > bestScore) {
        bestScore = score;
        bestDelim = delim;
      }
    }
    return bestDelim;
  }

  function parseCsvTextToRows(rawText) {
    const text = String(rawText || "").replace(/^\uFEFF/, "");
    if (!text.trim()) return [];
    const delimiter = detectCsvDelimiter(text);
    const rows = [];
    let row = [];
    let cell = "";
    let inQuotes = false;

    for (let i = 0; i < text.length; i++) {
      const ch = text[i];
      const next = text[i + 1];
      if (inQuotes) {
        if (ch === '"' && next === '"') {
          cell += '"';
          i++;
        } else if (ch === '"') {
          inQuotes = false;
        } else {
          cell += ch;
        }
      } else {
        if (ch === '"') {
          inQuotes = true;
        } else if (ch === delimiter) {
          row.push(cell.trim());
          cell = "";
        } else if (ch === "\r" && next === "\n") {
          row.push(cell.trim());
          rows.push(row);
          row = [];
          cell = "";
          i++;
        } else if (ch === "\n" || ch === "\r") {
          row.push(cell.trim());
          rows.push(row);
          row = [];
          cell = "";
        } else {
          cell += ch;
        }
      }
    }
    if (cell.length > 0 || row.length > 0) {
      row.push(cell.trim());
      rows.push(row);
    }
    return rows.filter(r => r.some(v => String(v || "").trim() !== ""));
  }

  function parseHtmlTableToSheets(htmlText) {
    if (typeof DOMParser === "undefined") {
      throw new Error("DOMParser tidak tersedia untuk membaca .xls berbasis HTML.");
    }
    const doc = new DOMParser().parseFromString(htmlText, "text/html");
    const tables = Array.from(doc.querySelectorAll("table"));
    if (!tables.length) {
      throw new Error("File HTML/.xls tidak berisi tabel data.");
    }
    return tables.map((tbl, idx) => {
      const rows = Array.from(tbl.querySelectorAll("tr")).map(tr =>
        Array.from(tr.querySelectorAll("th, td")).map(td => td.textContent.replace(/\s+/g, " ").trim())
      ).filter(r => r.some(c => c !== ""));
      return { name: `Tabel_${idx + 1}`, rows };
    }).filter(s => s.rows.length > 0);
  }

  function parseSpreadsheetMlToSheets(xmlText) {
    if (typeof DOMParser === "undefined") {
      throw new Error("DOMParser tidak tersedia untuk membaca SpreadsheetML XML.");
    }
    const doc = new DOMParser().parseFromString(xmlText, "text/xml");
    const worksheets = Array.from(doc.getElementsByTagName("Worksheet"));
    if (!worksheets.length) return parseHtmlTableToSheets(xmlText);
    return worksheets.map((ws, idx) => {
      const name = ws.getAttribute("ss:Name") || ws.getAttribute("Name") || `Sheet_${idx + 1}`;
      const rowEls = Array.from(ws.getElementsByTagName("Row"));
      const rows = [];
      for (const rEl of rowEls) {
        const arr = [];
        let colCursor = 0;
        for (const cEl of Array.from(rEl.getElementsByTagName("Cell"))) {
          const explicitIdx = cEl.getAttribute("ss:Index") || cEl.getAttribute("Index");
          if (explicitIdx && Number(explicitIdx) > 0) {
            colCursor = Number(explicitIdx) - 1;
          }
          const dataEl = cEl.getElementsByTagName("Data")[0];
          arr[colCursor] = dataEl ? dataEl.textContent.trim() : cEl.textContent.trim();
          colCursor++;
        }
        for (let c = 0; c < arr.length; c++) if (arr[c] === undefined) arr[c] = "";
        if (arr.some(v => v !== "")) rows.push(arr);
      }
      return { name, rows };
    }).filter(s => s.rows.length > 0);
  }

  function isBinaryBiff8Buffer(u8) {
    return u8.length >= 8 &&
      u8[0] === 0xD0 && u8[1] === 0xCF && u8[2] === 0x11 && u8[3] === 0xE0 &&
      u8[4] === 0xA1 && u8[5] === 0xB1 && u8[6] === 0x1A && u8[7] === 0xE1;
  }

  async function parseArrayBufferToWorkbook(buffer, fileName) {
    const u8 = new Uint8Array(buffer);
    const lowerName = String(fileName || "").toLowerCase();

    if (isBinaryBiff8Buffer(u8)) {
      throw new Error(
        "File berformat Excel lama (.xls biner 97-2003). Karena konverter berjalan 100% lokal di browser, silakan buka file di Excel lalu 'Save As' ke .xlsx atau .csv, kemudian upload ulang."
      );
    }

    const headText = new TextDecoder("utf-8", { fatal: false }).decode(u8.slice(0, Math.min(2048, u8.length))).trimStart();
    const looksTextHtml = /^<(!doctype|html|table|xml|\?xml|workbook)/i.test(headText) || /<table[\s>]/i.test(headText);

    if (looksTextHtml && (lowerName.endsWith(".xls") || lowerName.endsWith(".html") || lowerName.endsWith(".htm") || lowerName.endsWith(".xml"))) {
      const fullText = new TextDecoder("utf-8").decode(u8);
      if (/<worksheet[\s>]/i.test(fullText) || /schemas-microsoft-com:office:spreadsheet/i.test(fullText)) {
        const sheets = parseSpreadsheetMlToSheets(fullText);
        if (!sheets.length) throw new Error("File XML tidak berisi sheet yang dapat dibaca.");
        return { fileName, sheets };
      }
      const sheets = parseHtmlTableToSheets(fullText);
      if (!sheets.length) throw new Error("Tabel HTML pada file kosong.");
      return { fileName, sheets };
    }

    if (lowerName.endsWith(".csv") || lowerName.endsWith(".tsv") || lowerName.endsWith(".txt")) {
      const fullText = new TextDecoder("utf-8").decode(u8);
      const rows = parseCsvTextToRows(fullText);
      if (!rows.length) throw new Error("File CSV/TSV kosong atau tidak memiliki baris data.");
      return { fileName, sheets: [{ name: "CSV_Data", rows }] };
    }

    if (typeof ExcelJS === "undefined" || !ExcelJS.Workbook) {
      throw new Error("Library ExcelJS lokal belum termuat. Silakan refresh halaman.");
    }

    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(buffer);
    const sheets = [];

    for (const ws of wb.worksheets) {
      const rows = [];
      let maxCol = 0;
      ws.eachRow({ includeEmpty: false }, row => {
        maxCol = Math.max(maxCol, row.cellCount || 0);
      });
      if (maxCol === 0) continue;

      for (let r = 1; r <= ws.rowCount; r++) {
        const wsRow = ws.getRow(r);
        const vals = [];
        let hasNonEmpty = false;
        const limitCol = Math.max(maxCol, wsRow.cellCount || 0);
        for (let c = 1; c <= limitCol; c++) {
          const cellVal = extractExcelCellValue(wsRow.getCell(c));
          if (cellVal !== "" && cellVal != null) hasNonEmpty = true;
          vals.push(cellVal);
        }
        if (hasNonEmpty) rows.push(vals);
      }

      if (rows.length > 0) {
        sheets.push({ name: ws.name, rows });
      }
    }

    if (!sheets.length) {
      throw new Error("Workbook tidak berisi baris data yang terbaca.");
    }
    return { fileName, sheets };
  }

  // =====================================================
  // AUTO-DETEKSI SHEET, HEADER ROW, & MAPPING KOLOM
  // =====================================================
  function chooseBestSheetIndex(sheets) {
    if (!sheets || !sheets.length) return 0;
    let bestIdx = 0;
    let bestScore = -1e9;

    sheets.forEach((sh, idx) => {
      const nameLow = String(sh.name || "").toLowerCase();
      let score = Math.min(sh.rows.length, 200);
      if (/petunjuk|guide|readme|daftar akun|master|ref/.test(nameLow)) score -= 500;
      if (/input budget|budget|kuesioner|rincian|item|detail|pengajuan/.test(nameLow)) score += 200;
      if (score > bestScore) {
        bestScore = score;
        bestIdx = idx;
      }
    });
    return bestIdx;
  }

  function detectMonthColumnField(headerText) {
    const raw = String(headerText || "").trim();
    if (!raw) return null;
    const low = raw.toLowerCase().trim();

    if (/^(bulan|month|periode|jadwal|tanggal|bln)$/.test(low)) return null;

    let mIso = low.match(/^(?:20\d{2})[-/](0?[1-9]|1[0-2])$/) || low.match(/^(0?[1-9]|1[0-2])[-/](?:20\d{2})$/);
    if (mIso) {
      const monthIdx = Number(mIso[1]) - 1;
      if (monthIdx >= 0 && monthIdx < 12) return "month_" + MONTH_ORDER[monthIdx];
    }

    const clean = low.replace(/20\d{2}/g, "").replace(/[^a-z0-9]/g, "");
    const monthDirect = BULAN_ALIAS_MAP[clean];
    if (monthDirect && monthDirect !== "setiap_bulan" && MONTH_ORDER.includes(monthDirect) && !/^\d+$/.test(clean)) {
      return "month_" + monthDirect;
    }

    const tokens = normText(raw).split(" ").filter(Boolean);
    if (tokens.length >= 1 && tokens.length <= 3) {
      const firstHit = BULAN_ALIAS_MAP[tokens[0]];
      if (firstHit && firstHit !== "setiap_bulan" && MONTH_ORDER.includes(firstHit) && isNaN(Number(tokens[0]))) {
        if (tokens.length === 1 || tokens.slice(1).every(t => /^(20\d{2}|26|27|rp|idr|budget|est|estimasi|qty|unit)$/.test(t))) {
          return "month_" + firstHit;
        }
      }
    }
    return null;
  }

  function scoreHeaderMatch(headerText, sampleValues) {
    const norm = normText(headerText);
    if (!norm) return { field: "", score: 0 };

    const monthCol = detectMonthColumnField(headerText);
    if (monthCol) return { field: monthCol, score: 95 };

    let bestField = "";
    let bestScore = 0;

    for (const [field, aliases] of Object.entries(FIELD_HEADER_ALIASES)) {
      for (const alias of aliases) {
        const na = normText(alias);
        if (norm === na) {
          let sc = 100;
          if (field === "harga" && na === "harga satuan rp") sc = 105;
          if (field === "total" && na === "estimasi total tahun rp") sc = 105;
          if (sc > bestScore) { bestScore = sc; bestField = field; }
        } else if (norm.includes(na) && na.length >= 3) {
          let sc = 78 + Math.min(18, na.length);
          if (field === "no_akun" && norm.includes("nama")) sc -= 35;
          if (field === "akun" && (norm.includes("no ") || norm.includes("kode") || norm.includes("tipe"))) sc -= 35;
          if (field === "tipe_akun" && norm.includes("pelanggan")) sc -= 40;
          if (field === "harga" && (norm.includes("total") || norm.includes("jumlah"))) sc -= 30;
          if (sc > bestScore) { bestScore = sc; bestField = field; }
        }
      }
    }

    // Disambiguasi khusus header "Jumlah" (Qty vs Total)
    if (norm === "jumlah" || norm === "jml") {
      const nums = sampleValues.map(v => parseNumberFlexible(v, false)).filter(n => n > 0);
      const hasUnitText = sampleValues.some(v => /\d+\s*[a-zA-Z]{2,}/.test(String(v || "")));
      const maxNum = nums.length ? Math.max(...nums) : 0;
      if (!hasUnitText && maxNum >= 10000) {
        return { field: "total", score: 85 };
      }
      return { field: "qty", score: 84 };
    }

    return { field: bestField, score: bestScore };
  }

  function scanBestHeaderRow(rows) {
    if (!rows || !rows.length) return 0;
    const scanLimit = Math.min(25, rows.length);
    let bestRowIdx = 0;
    let bestTotalScore = -1e9;

    for (let r = 0; r < scanLimit; r++) {
      const row = rows[r] || [];
      const nonEmpty = row.filter(v => String(v == null ? "" : v).trim() !== "");
      if (nonEmpty.length < 2 && rows.length > 1) continue;

      let matchedCount = 0;
      let keywordScore = 0;
      let numericCells = 0;

      for (let c = 0; c < row.length; c++) {
        const text = String(row[c] == null ? "" : row[c]).trim();
        if (!text) continue;
        if (typeof row[c] === "number" || /^\d+([.,]\d+)?$/.test(text)) numericCells++;
        const match = scoreHeaderMatch(text, []);
        if (match.score >= 70) {
          matchedCount++;
          keywordScore += match.score;
        }
      }

      let nextRowBonus = 0;
      if (r + 1 < rows.length) {
        const nr = rows[r + 1] || [];
        const nrNonEmpty = nr.filter(v => String(v == null ? "" : v).trim() !== "").length;
        if (nrNonEmpty >= Math.max(2, nonEmpty.length - 2)) nextRowBonus += 40;
      }

      const totalScore = keywordScore + matchedCount * 35 + nonEmpty.length * 4 - numericCells * 25 + nextRowBonus;
      if (totalScore > bestTotalScore) {
        bestTotalScore = totalScore;
        bestRowIdx = r;
      }
    }
    return bestRowIdx;
  }

  function autoDetectColumnMapping(triggerRender = false) {
    if (!parsedWorkbook || !parsedWorkbook.sheets[activeSheetIndex]) return;
    const rows = parsedWorkbook.sheets[activeSheetIndex].rows;
    const headerRow = rows[activeHeaderRowIndex] || [];
    const dataRows = rows.slice(activeHeaderRowIndex + 1, activeHeaderRowIndex + 25);

    let colCount = headerRow.length;
    for (const dr of dataRows.slice(0, 10)) {
      colCount = Math.max(colCount, dr.length);
    }

    const candidates = [];
    for (let c = 0; c < colCount; c++) {
      const hRaw = headerRow[c];
      const hText = hRaw instanceof Date ? hRaw.toISOString().slice(0, 10) : String(hRaw == null ? "" : hRaw).trim();
      const samples = dataRows.map(r => r[c]).filter(v => String(v == null ? "" : v).trim() !== "").slice(0, 5);
      const match = scoreHeaderMatch(hText, samples);
      candidates.push({
        colIndex: c,
        headerText: hText || `Kolom ${c + 1}`,
        sampleText: samples.slice(0, 3).map(v => v instanceof Date ? v.toISOString().slice(0, 10) : String(v)).join(" | "),
        targetField: "",
        autoField: match.field,
        score: match.score
      });
    }

    const sorted = [...candidates].sort((a, b) => b.score - a.score);
    const usedTargets = new Set();

    for (const cand of sorted) {
      if (cand.score < 65 || !cand.autoField) continue;
      if (!usedTargets.has(cand.autoField)) {
        cand.targetField = cand.autoField;
        usedTargets.add(cand.autoField);
      } else if (cand.autoField === "qty" && !usedTargets.has("total")) {
        // Jika ada 2 kolom "Jumlah", yang kedua dengan angka besar dipetakan ke Total
        cand.targetField = "total";
        usedTargets.add("total");
      }
    }

    if (!usedTargets.has("nama_item")) {
      const textCand = candidates.find(c =>
        !c.targetField && c.sampleText && !/^\d+([.,]\d+)?$/.test(c.sampleText) && c.sampleText.length > 4
      );
      if (textCand) {
        textCand.targetField = "nama_item";
        textCand.score = 60;
        usedTargets.add("nama_item");
      }
    }

    columnMapping = candidates;

    if (triggerRender) {
      renderMappingTable();
      recomputeConvertedRows();
      showToast("Kolom diidentifikasi ulang secara otomatis.", "info");
    }
  }

  // =====================================================
  // PARSER CERDAS ANGKA, QTY + SATUAN, BULAN, AKUN, & PRICING
  // =====================================================
  function parseNumberFlexible(val, treatDot3AsThousand = true, formatMode = "auto") {
    if (typeof val === "number") return Number.isFinite(val) ? val : 0;
    let s = String(val == null ? "" : val).trim();
    if (!s || s === "-" || s === "—") return 0;

    let neg = false;
    if (/^\(.*\)$/.test(s)) {
      neg = true;
      s = s.slice(1, -1).trim();
    } else if (s.startsWith("-")) {
      neg = true;
      s = s.slice(1).trim();
    }

    s = s.replace(/rp\.?|idr/gi, "").trim();
    // Ambil bagian angka pertama apabila mengandung teks satuan di belakang (misal "12 Pcs" atau "2,5 Kg")
    const numMatch = s.match(/^([0-9]+(?:[.,][0-9]+)*)/);
    if (numMatch) {
      s = numMatch[1];
    } else {
      s = s.replace(/[^0-9.,]/g, "");
    }
    if (!s) return 0;

    const dots = (s.match(/\./g) || []).length;
    const commas = (s.match(/,/g) || []).length;

    if (formatMode === "id") {
      s = s.replace(/\./g, "").replace(/,/g, ".");
    } else if (formatMode === "en") {
      s = s.replace(/,/g, "");
    } else if (dots > 0 && commas > 0) {
      if (s.lastIndexOf(",") > s.lastIndexOf(".")) {
        s = s.replace(/\./g, "").replace(",", ".");
      } else {
        s = s.replace(/,/g, "");
      }
    } else if (dots > 1) {
      s = s.replace(/\./g, "");
    } else if (commas > 1) {
      s = s.replace(/,/g, "");
    } else if (dots === 1) {
      const parts = s.split(".");
      const beforeDot = parts[0] || "";
      const afterDot = parts[1] || "";
      if (afterDot.length === 3 && (treatDot3AsThousand || (beforeDot !== "0" && afterDot === "000"))) {
        // Di Indonesia "1.000", "2.000", "15.000" hampir selalu ribuan
        s = s.replace(".", "");
      }
    } else if (commas === 1) {
      const parts = s.split(",");
      const afterComma = parts[1] || "";
      if (treatDot3AsThousand && afterComma.length === 3 && parts[0] !== "0") {
        s = s.replace(",", "");
      } else {
        s = s.replace(",", ".");
      }
    }

    const n = Number(s);
    if (!Number.isFinite(n)) return 0;
    return neg ? -n : n;
  }

  function parseQtyAndUnitCell(rawQtyCell, rawSatuanCell, formatMode = "auto") {
    let unitFromQty = "";
    let qtyNum = 0;

    if (typeof rawQtyCell === "number") {
      qtyNum = Number.isFinite(rawQtyCell) ? rawQtyCell : 0;
    } else {
      const qStr = String(rawQtyCell == null ? "" : rawQtyCell).trim();
      if (qStr) {
        // Cocokkan pola seperti "10 Pcs", "2,5 Kg", "12 Bulan", "3 Set / Box", "5x"
        const m = qStr.match(/^(-?\s*[0-9]+(?:[.,][0-9]+)*)\s*([a-zA-Z][a-zA-Z0-9/.\s_-]{0,18})?$/);
        if (m) {
          qtyNum = parseNumberFlexible(m[1], false, formatMode);
          if (m[2]) {
            const candidateUnit = m[2].replace(/^[/xX*-]+\s*/, "").trim();
            if (candidateUnit && !/^(rp|idr)$/i.test(candidateUnit)) {
              unitFromQty = candidateUnit;
            }
          }
        } else {
          qtyNum = parseNumberFlexible(qStr, false, formatMode);
          const trailingUnit = qStr.match(/[0-9]\s+([a-zA-Z]{1,12})\b/);
          if (trailingUnit && !/^(rp|idr)$/i.test(trailingUnit[1])) {
            unitFromQty = trailingUnit[1];
          }
        }
      }
    }

    // Jika kolom Qty kosong/0 tetapi kolom Satuan malah berisi angka + satuan (misal "5 Pcs")
    let cleanSatuanRaw = String(rawSatuanCell == null ? "" : rawSatuanCell).trim();
    if (qtyNum === 0 && cleanSatuanRaw) {
      const mSat = cleanSatuanRaw.match(/^([0-9]+(?:[.,][0-9]+)*)\s*([a-zA-Z]{1,14})$/);
      if (mSat) {
        qtyNum = parseNumberFlexible(mSat[1], false, formatMode);
        cleanSatuanRaw = mSat[2];
      }
    }

    return {
      qty: qtyNum,
      unitFromQty: unitFromQty,
      rawSatuanClean: cleanSatuanRaw
    };
  }

  function extractUnitFromItemText(text) {
    const s = String(text || "").trim();
    if (!s) return "";
    // Cek dalam kurung misal "(Rim)", "(Pcs)", "(Unit)", "(Bulan)"
    const paren = s.match(/\(\s*([a-zA-Z]{2,10})\s*\)/);
    if (paren) {
      const low = paren[1].toLowerCase();
      if (SATUAN_SYNONYM_MAP[low]) return SATUAN_SYNONYM_MAP[low];
    }
    // Cek pola angka diikuti satuan di nama barang misal "Oli 4 Liter", "Kabel 50 Meter", "Sewa 12 Bulan"
    const inline = s.match(/\b\d+\s*(pcs|unit|set|paket|box|dus|rim|roll|lembar|batang|pasang|tabung|kaleng|botol|galon|liter|ltr|kg|meter|mtr|bulan|bln|tahun|ls|lot)\b/i);
    if (inline) {
      const low = inline[1].toLowerCase();
      if (SATUAN_SYNONYM_MAP[low]) return SATUAN_SYNONYM_MAP[low];
    }
    return "";
  }

  function resolveSatuanValue(rawSatuanClean, unitFromQty, namaItem, keterangan, historyHit, satuanScheme, defaultSatuan) {
    const standardize = (u) => {
      const clean = String(u || "").replace(/[^a-zA-Z0-9]/g, "").toLowerCase();
      if (!clean) return "";
      if (SATUAN_SYNONYM_MAP[clean]) return SATUAN_SYNONYM_MAP[clean];
      return String(u).trim().toUpperCase();
    };

    const sCol = standardize(rawSatuanClean);
    const sQty = standardize(unitFromQty);
    const sHist = historyHit && historyHit.satuan ? standardize(historyHit.satuan) : "";
    const sText = extractUnitFromItemText(`${namaItem} ${keterangan}`);
    const sDef = standardize(defaultSatuan) || "UNIT";

    if (satuanScheme === "force_default") {
      return sDef;
    }
    if (satuanScheme === "prefer_history") {
      return sHist || sCol || sQty || sText || sDef;
    }
    if (satuanScheme === "column_only") {
      return sCol || sQty || sDef;
    }
    // auto_smart (default)
    return sCol || sQty || sHist || sText || sDef;
  }

  function normalizeBulanValue(val, fallbackBulan) {
    if (val instanceof Date && !isNaN(val.getTime())) {
      return MONTH_ORDER[val.getMonth()] || fallbackBulan || "jan";
    }
    const raw = String(val == null ? "" : val).trim();
    if (!raw) return fallbackBulan || "jan";

    const low = raw.toLowerCase().trim();
    const compact = low.replace(/[^a-z0-9]/g, "");
    if (BULAN_ALIAS_MAP[compact]) return BULAN_ALIAS_MAP[compact];

    if (/^\d{1,2}$/.test(raw)) {
      const m = Number(raw);
      if (m >= 1 && m <= 12) return MONTH_ORDER[m - 1];
    }

    const isoMatch = raw.match(/^20\d{2}[-/](\d{1,2})(?:[-/]\d{1,2})?$/);
    if (isoMatch) {
      const m = Number(isoMatch[1]);
      if (m >= 1 && m <= 12) return MONTH_ORDER[m - 1];
    }
    const idDateMatch = raw.match(/^\d{1,2}[-/](\d{1,2})[-/](?:20)?\d{2}$/);
    if (idDateMatch) {
      const m = Number(idDateMatch[1]);
      if (m >= 1 && m <= 12) return MONTH_ORDER[m - 1];
    }

    if (/setiap\s*bulan|tiap\s*bulan|12\s*bln|12\s*bulan|rutin/i.test(raw)) return "setiap_bulan";
    const tokens = normText(raw).split(" ").filter(Boolean);
    for (const tk of tokens) {
      if (BULAN_ALIAS_MAP[tk] && BULAN_ALIAS_MAP[tk] !== "setiap_bulan") {
        return BULAN_ALIAS_MAP[tk];
      }
    }
    return fallbackBulan || "jan";
  }

  // =====================================================
  // ENGINE PENCOCOKAN HISTORY 2027, GL 2026 & INTERNET/PASAR
  // =====================================================
  function findHistoryOrMarketReference(namaItem, keterangan, akunHint, allowInternetFallback = true) {
    const qNorm = normText(namaItem || keterangan);
    const qFull = normText(`${namaItem || ""} ${keterangan || ""}`);
    if (!qNorm && !qFull) return null;

    const qTokens = (qNorm || qFull).split(" ").filter(t => t.length >= 2);

    const scoreAgainstCatalog = (list, bonus) => {
      let best = null;
      let bestScore = 0;
      for (const item of (list || [])) {
        const cKey = item.key || normText(item.nama);
        if (!cKey) continue;
        let sc = 0;
        if (cKey === qNorm) {
          sc = 100 + bonus;
        } else if (cKey.length >= 4 && (qNorm.includes(cKey) || cKey.includes(qNorm) || qFull.includes(cKey))) {
          sc = 84 + bonus;
        } else {
          const cTokens = cKey.split(" ").filter(t => t.length >= 2);
          if (!qTokens.length || !cTokens.length) continue;
          let hits = 0;
          for (const qt of qTokens) {
            if (cTokens.some(ct => ct === qt || (qt.length >= 4 && ct.length >= 4 && (ct.includes(qt) || qt.includes(ct))))) {
              hits++;
            }
          }
          if (hits > 0) {
            const ratio = hits / Math.max(qTokens.length, Math.min(cTokens.length, 4));
            sc = Math.round(ratio * 78) + bonus;
          }
        }
        if (sc > 0 && akunHint && item.akun && item.akun.toLowerCase() === akunHint.toLowerCase()) {
          sc += 6;
        }
        if (sc > bestScore) {
          bestScore = sc;
          best = item;
        }
      }
      return bestScore >= 52 ? best : null;
    };

    // 1. Cek History Input 2027 (prioritas tertinggi)
    const hit2027 = scoreAgainstCatalog(historyCatalog.items_2027, 15);
    if (hit2027) return hit2027;

    // 2. Cek Riwayat GL 2026
    const hit2026 = scoreAgainstCatalog(historyCatalog.items_2026, 5);
    if (hit2026) return hit2026;

    if (!allowInternetFallback) return null;

    // 3. Cek hasil lookup server/internet yang sudah di-cache
    if (externalPriceCache[qFull] || externalPriceCache[qNorm]) {
      return externalPriceCache[qFull] || externalPriceCache[qNorm];
    }

    // 4. Cek Katalog Referensi Harga Pasar Indonesia
    const refs = Array.isArray(historyCatalog.market_ref) && historyCatalog.market_ref.length
      ? historyCatalog.market_ref
      : LOCAL_MARKET_PRICE_FALLBACK;

    let bestRef = null;
    let bestKwLen = 0;
    for (const ref of refs) {
      for (const kw of (ref.keywords || [])) {
        const kwNorm = normText(kw);
        if (kwNorm && qFull.includes(kwNorm) && kwNorm.length > bestKwLen) {
          bestRef = ref;
          bestKwLen = kwNorm.length;
        }
      }
    }

    if (bestRef) {
      const p = Number(bestRef.harga) || 0;
      return {
        nama: bestRef.nama,
        satuan: bestRef.satuan || "UNIT",
        akun: bestRef.akun || "",
        nama_pihak: "",
        latest_price: p,
        median_price: p,
        avg_price: p,
        min_price: Math.round(p * 0.85),
        max_price: Math.round(p * 1.2),
        source: "internet_market",
        source_label: "Internet / Pasar"
      };
    }

    return null;
  }

  function pickPriceFromReference(ref, statMode) {
    if (!ref) return 0;
    if (statMode === "median") return Number(ref.median_price || ref.latest_price || 0);
    if (statMode === "avg") return Number(ref.avg_price || ref.latest_price || 0);
    if (statMode === "max") return Number(ref.max_price || ref.latest_price || 0);
    if (statMode === "min") return Number(ref.min_price || ref.latest_price || 0);
    return Number(ref.latest_price || ref.median_price || 0);
  }

  function applyPriceMarkupAndRounding(price, markupPct, roundingMode) {
    let p = Number(price) || 0;
    if (p <= 0) return 0;
    const pct = Number(markupPct) || 0;
    if (pct !== 0) {
      p = p * (1 + pct / 100);
    }
    if (roundingMode === "round_100") return Math.round(p / 100) * 100;
    if (roundingMode === "round_1000") return Math.round(p / 1000) * 1000;
    if (roundingMode === "ceil_1000") return Math.ceil(p / 1000) * 1000;
    if (roundingMode === "round_10000") return Math.round(p / 10000) * 10000;
    return Math.round(p);
  }

  function applyQtyRounding(qty, roundingMode) {
    const q = Number(qty) || 0;
    if (q <= 0) return 0;
    if (roundingMode === "ceil_int") return Math.max(1, Math.ceil(q - 1e-9));
    if (roundingMode === "round_match_sum") return Math.max(0, Math.round(q));
    // keep_dec: bulatkan ke maks 2 angka desimal bila pecahan
    return Math.round(q * 100) / 100;
  }

  async function triggerManualPriceLookup(silent = false) {
    if (!parsedWorkbook || !parsedWorkbook.sheets[activeSheetIndex]) return;
    const statusEl = document.getElementById("convPriceLookupStatus");
    const btn = document.getElementById("btnLookupPricesNow");
    if (statusEl) statusEl.textContent = "⏳ Mencari...";
    if (btn) btn.disabled = true;

    try {
      const queries = [];
      const seenKeys = new Set();
      for (const r of convertedRows) {
        const key = normText(`${r.nama_item || ""} ${r.keterangan || ""}`);
        if (!key || seenKeys.has(key)) continue;
        seenKeys.add(key);
        queries.push({
          key: key,
          nama_item: r.nama_item,
          keterangan: r.keterangan,
          satuan: r.satuan,
          akun: r.akun
        });
      }

      if (queries.length > 0 && typeof fetch === "function") {
        const useInternet = !!(document.getElementById("convOptUseInternetPrice") || { checked: true }).checked;
        const resp = await fetch("/api/converter/lookup-prices", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ items: queries, use_internet: useInternet })
        });
        if (resp && resp.ok) {
          const data = await resp.json();
          if (data && data.ok && data.results) {
            Object.assign(externalPriceCache, data.results);
          }
        }
      }

      recomputeConvertedRows();
      const autoPricedCount = convertedRows.filter(r => r.price_source && r.price_source !== "file" && r.price_source !== "total").length;
      if (statusEl) statusEl.textContent = `${autoPricedCount} Harga Terisi`;
      if (!silent) {
        showToast(`Pencarian harga selesai: ${autoPricedCount} baris dilengkapi dari History & Internet.`, "success");
      }
    } catch (_err) {
      if (statusEl) statusEl.textContent = "Mode Lokal";
      recomputeConvertedRows();
    } finally {
      if (btn) btn.disabled = false;
    }
  }

  function onPriceSchemeChange() {
    recomputeConvertedRows();
    triggerManualPriceLookup(true);
  }

  // =====================================================
  // PENCOCOKAN NAMA AKUN FLEKSIBEL (TERMASUK DARI NAMA BARANG / HISTORY)
  // =====================================================
  function matchAccountToMaster(rawAkun, rawNoAkun, namaItem, keterangan, historyHit, opts) {
    const rawTrim = String(rawAkun || "").replace(/\s+/g, " ").trim();
    const noTrim = String(rawNoAkun || "").trim();
    const rawNorm = normText(rawTrim);
    const selectedTargetAkun = opts ? opts.targetAkun : getTargetAkunValue();
    const assignMode = opts ? opts.akunAssignMode : "auto_smart";
    const acceptNewAkun = opts && opts.acceptNewAkun !== undefined ? !!opts.acceptNewAkun : true;

    const existsInMaster = (name) => masterAkunList.some(a => String(a.nama || "").trim().toLowerCase() === String(name || "").trim().toLowerCase());

    // Mode 1: Paksa gunakan Nama Akun Pilihan (#4) untuk semua baris
    if (assignMode === "force_selected" && selectedTargetAkun) {
      return {
        canonical: selectedTargetAkun,
        status: "manual",
        is_new: !existsInMaster(selectedTargetAkun),
        note: "Akun Tujuan Pilihan (#4)"
      };
    }

    // 1. Cek override manual per nama akun sumber di panel Pemetaan
    if (rawNorm && Object.prototype.hasOwnProperty.call(manualAccountMap, rawNorm)) {
      const chosen = manualAccountMap[rawNorm];
      if (chosen === "__KEEP_NEW__" && rawTrim) {
        return {
          canonical: rawTrim,
          status: "new_account",
          is_new: !existsInMaster(rawTrim),
          note: "✨ Akun Baru (Manual)"
        };
      }
      if (chosen) {
        return {
          canonical: chosen,
          status: "manual",
          is_new: !existsInMaster(chosen),
          note: "Dipetakan manual"
        };
      }
    }

    // Mode Khusus: Utamakan Nama Akun Asli Sumber (Terima Nama Akun Lain apa adanya)
    if (assignMode === "preserve_source" && rawTrim) {
      const exactMaster = masterAkunList.find(a => String(a.nama || "").trim().toLowerCase() === rawTrim.toLowerCase());
      if (exactMaster) return { canonical: exactMaster.nama, status: "exact", is_new: false, note: "Cocok persis" };

      const exactGl = (masterGl.accounts || []).find(a => String(a.nama || "").trim().toLowerCase() === rawTrim.toLowerCase());
      if (exactGl) return { canonical: exactGl.nama, status: "new_account", is_new: true, note: "✨ Akun COA GL (Auto DB)" };

      return { canonical: rawTrim, status: "new_account", is_new: true, note: "✨ Akun Baru (Dari File)" };
    }

    // Mode 2: History First — utamakan akun dari History 2027 / kata kunci barang terlebih dahulu
    if (assignMode === "history_first" && historyHit && historyHit.akun) {
      const existHistAkun = masterAkunList.find(a => a.nama.toLowerCase() === historyHit.akun.toLowerCase());
      if (existHistAkun) {
        return { canonical: existHistAkun.nama, status: "fuzzy", is_new: false, note: "Dari History Barang" };
      }
    }

    // 2. Cocok langsung berdasarkan Nama Akun Sumber di Master Akun Kuesioner
    if (rawTrim) {
      const exact = masterAkunList.find(a => String(a.nama || "").trim().toLowerCase() === rawTrim.toLowerCase());
      if (exact) return { canonical: exact.nama, status: "exact", is_new: false, note: "Cocok persis" };

      const normMatch = masterAkunList.find(a => normText(a.nama) === rawNorm);
      if (normMatch) return { canonical: normMatch.nama, status: "exact", is_new: false, note: "Cocok (normalisasi)" };

      // Cek juga seluruh daftar akun COA GL (misal 90 akun dari bara gl.xlsx yang belum masuk kuesioner)
      const exactGl = (masterGl.accounts || []).find(a => String(a.nama || "").trim().toLowerCase() === rawTrim.toLowerCase() || normText(a.nama) === rawNorm);
      if (exactGl) {
        return { canonical: exactGl.nama, status: "new_account", is_new: true, note: "✨ Akun Master GL (Auto DB)" };
      }
    }

    // 3. Cocok berdasarkan No. Akun GL jika ada
    if (noTrim) {
      const codeNorm = normGlCode(noTrim);
      if (codeNorm.length >= 4) {
        const glHits = masterAkunList.filter(a => normGlCode(a.no_akun) === codeNorm);
        if (glHits.length === 1) {
          return { canonical: glHits[0].nama, status: "fuzzy", is_new: false, note: `Cocok via No. Akun (${noTrim})` };
        }
        if (!rawTrim) {
          const allGlHits = (masterGl.accounts || []).filter(a => normGlCode(a.no_akun) === codeNorm);
          if (allGlHits.length === 1) {
            return { canonical: allGlHits[0].nama, status: "new_account", is_new: true, note: `✨ COA GL ${noTrim} (Auto DB)` };
          }
        }
      }
    }

    // 4. Semantic alias & skor token terhadap masterAkunList dari kolom Akun
    if (rawNorm) {
      for (const hint of ACCOUNT_SEMANTIC_HINTS) {
        if (hint.terms.some(term => rawNorm.includes(normText(term)))) {
          const hit = masterAkunList.find(a => String(a.nama || "").toLowerCase().includes(hint.targetSub));
          if (hit) {
            return { canonical: hit.nama, status: "fuzzy", is_new: false, note: "Deteksi sinonim akun" };
          }
        }
      }

      const rawTokens = new Set(rawNorm.split(" ").filter(t => t && t !== "biaya" && t !== "dan"));
      let bestAkun = null;
      let bestScore = 0;

      for (const a of masterAkunList) {
        const candNorm = normText(a.nama);
        if (candNorm.includes(rawNorm) || rawNorm.includes(candNorm)) {
          const lenRatio = Math.min(rawNorm.length, candNorm.length) / Math.max(rawNorm.length, candNorm.length);
          if (lenRatio >= 0.6 || !acceptNewAkun) {
            return { canonical: a.nama, status: "fuzzy", is_new: false, note: "Mirip nama akun master" };
          }
        }
        const candTokens = new Set(candNorm.split(" ").filter(t => t && t !== "biaya" && t !== "dan"));
        if (!rawTokens.size || !candTokens.size) continue;
        let inter = 0;
        rawTokens.forEach(t => { if (candTokens.has(t)) inter++; });
        const union = new Set([...rawTokens, ...candTokens]).size;
        const score = inter / union;
        if (score > bestScore) {
          bestScore = score;
          bestAkun = a.nama;
        }
      }

      const minTokenThreshold = acceptNewAkun ? 0.62 : 0.45;
      if (bestAkun && bestScore >= minTokenThreshold) {
        return { canonical: bestAkun, status: "fuzzy", is_new: false, note: "Mirip kata kunci akun" };
      }

      if (acceptNewAkun && rawTrim) {
        return {
          canonical: rawTrim,
          status: "new_account",
          is_new: true,
          note: "✨ Akun Baru (Auto Masuk DB saat Import)"
        };
      }
    }

    // 5. Jika kolom Akun kosong/tak dikenal, deteksi dari History 2027 atau Nama Barang!
    if (!rawTrim && historyHit && historyHit.akun) {
      const existHistAkun = masterAkunList.find(a => a.nama.toLowerCase() === historyHit.akun.toLowerCase());
      if (existHistAkun) {
        return { canonical: existHistAkun.nama, status: "fuzzy", is_new: false, note: "Auto dari History Barang" };
      }
    }

    if (!rawTrim && (namaItem || keterangan)) {
      const itemNorm = normText(`${namaItem || ""} ${keterangan || ""}`);
      for (const hint of ACCOUNT_SEMANTIC_HINTS) {
        if (hint.terms.some(term => itemNorm.includes(normText(term)))) {
          const hit = masterAkunList.find(a => String(a.nama || "").toLowerCase().includes(hint.targetSub));
          if (hit) {
            return { canonical: hit.nama, status: "fuzzy", is_new: false, note: "Auto dari Nama Barang" };
          }
        }
      }
    }

    // 6. Fallback ke Nama Akun Tujuan Pilihan (#4 / Fallback Akun)
    if (selectedTargetAkun) {
      return {
        canonical: selectedTargetAkun,
        status: "manual",
        is_new: !existsInMaster(selectedTargetAkun),
        note: "Fallback Akun Tujuan"
      };
    }

    return { canonical: "", status: "unmatched", is_new: false, note: "Tidak ada di Master Akun" };
  }

  function detectVendorFromText(text, historyHit) {
    if (historyHit && historyHit.nama_pihak) {
      return historyHit.nama_pihak;
    }
    const hay = String(text || "").trim().toLowerCase();
    if (!hay || !Array.isArray(masterGl.pihak_list) || !masterGl.pihak_list.length) return "";

    const sorted = [...masterGl.pihak_list].sort((a, b) => String(b.nama || "").length - String(a.nama || "").length);
    for (const p of sorted) {
      const name = String(p.nama || "").trim();
      if (!name) continue;
      const needle = name.toLowerCase();
      if (needle.length < 4) {
        const escaped = needle.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
        if (new RegExp(`\\b${escaped}\\b`, "i").test(hay)) return name;
      } else if (hay.includes(needle)) {
        return name;
      }
    }
    return "";
  }

  function isLikelySummaryRow(rowObj) {
    const nama = String(rowObj.nama_item || "").trim();
    const akun = String(rowObj.raw_akun || "").trim();
    const combined = `${akun} ${nama}`.trim().toLowerCase();
    if (/^(grand\s*total|sub\s*total|subtotal|total(\s+keseluruhan|\s+semua|\s+biaya|\s+budget|\s+usulan)?|jumlah\s+total)\b/i.test(nama)) {
      return true;
    }
    if (!nama && /^(grand\s*total|sub\s*total|subtotal|total)\b/i.test(akun)) {
      return true;
    }
    if (!nama && (rowObj.harga || 0) === 0 && (rowObj.qty || 0) === 0 && !combined) {
      return true;
    }
    return !nama;
  }

  // =====================================================
  // ENGINE UTAMA KONVERSI BARIS -> 13 KOLOM KUESIONER
  // =====================================================
  function getFieldColumnIndexMap() {
    const singleMap = {};
    const monthColMap = {};
    for (const col of columnMapping) {
      const f = col.targetField;
      if (!f) continue;
      if (f.startsWith("month_")) {
        monthColMap[f.replace("month_", "")] = col.colIndex;
      } else if (singleMap[f] === undefined) {
        singleMap[f] = col.colIndex;
      }
    }
    return { singleMap, monthColMap };
  }

  function readConverterOptions() {
    const boolVal = (id, def = true) => {
      const el = document.getElementById(id);
      return el ? !!el.checked : def;
    };
    const strVal = (id, def = "") => {
      const el = document.getElementById(id);
      return el ? String(el.value || "") : def;
    };
    return {
      targetDept: getTargetDeptValue(),
      targetAkun: getTargetAkunValue(),
      akunAssignMode: strVal("convAkunAssignMode", "auto_smart") || "auto_smart",
      acceptNewAkun: boolVal("convOptAcceptNewAkun", true),
      matrixMonthMode: strVal("convMatrixMonthMode", "auto") || "auto",
      priceScheme: strVal("convPriceScheme", "fill_missing") || "fill_missing",
      historyPriceStat: strVal("convHistoryPriceStat", "latest") || "latest",
      priceMarkupPct: Number(strVal("convPriceMarkupPct", "0")) || 0,
      priceRounding: strVal("convPriceRounding", "none") || "none",
      useInternetPrice: boolVal("convOptUseInternetPrice", true),
      qtyScheme: strVal("convQtyScheme", "preserve_sum") || "preserve_sum",
      qtyFormatMode: strVal("convQtyFormatMode", "auto") || "auto",
      qtyRounding: strVal("convQtyRounding", "keep_dec") || "keep_dec",
      satuanScheme: strVal("convSatuanScheme", "auto_smart") || "auto_smart",
      defaultSatuan: strVal("convDefaultSatuan", "UNIT") || "UNIT",
      defaultBulan: strVal("convOptDefaultBulan", "jan") || "jan",
      fillGl: boolVal("convOptFillGl", true),
      overrideGl: boolVal("convOptOverrideGl", true),
      followSourceDept: boolVal("convOptFollowSourceDept", true),
      detectVendor: boolVal("convOptDetectVendor", true),
      totalToHarga: boolVal("convOptTotalToHarga", true),
      autoQty1: boolVal("convOptAutoQty1", true),
      combine12Months: boolVal("convOptCombine12Months", false),
      includeSumRow: boolVal("convOptIncludeSumRow", true),
      skipSummaryMode: strVal("convOptSkipSummary", "exclude") || "exclude"
    };
  }

  function detectMatrixCellSemantic(dataRows, monthColMap, singleMap, qtyFormatMode) {
    // Menentukan apakah nilai di dalam kolom Jan..Des adalah QTY per bulan atau Nominal Rp per bulan
    let matchQtySumRows = 0;
    let smallValRows = 0;
    let largeValRows = 0;

    for (let i = 0; i < Math.min(40, dataRows.length); i++) {
      const row = dataRows[i] || [];
      const mVals = [];
      for (const mKey of MONTH_ORDER) {
        const cIdx = monthColMap[mKey];
        if (cIdx === undefined) continue;
        const v = parseNumberFlexible(row[cIdx], true, qtyFormatMode);
        if (v > 0) mVals.push(v);
      }
      if (!mVals.length) continue;
      const sumM = mVals.reduce((s, v) => s + v, 0);
      const maxM = Math.max(...mVals);
      const rawQty = singleMap.qty !== undefined ? parseNumberFlexible(row[singleMap.qty], false, qtyFormatMode) : 0;

      if (rawQty > 0 && Math.abs(sumM - rawQty) < 0.01 && maxM < 10000) {
        matchQtySumRows++;
      }
      if (maxM <= 500) smallValRows++;
      else if (maxM >= 5000) largeValRows++;
    }

    if (matchQtySumRows > 0 && matchQtySumRows >= largeValRows) return "qty";
    if (smallValRows > largeValRows && largeValRows === 0) return "qty";
    return "amount";
  }

  function recomputeConvertedRows() {
    updateRuleHintBanner();

    if (!parsedWorkbook || !parsedWorkbook.sheets[activeSheetIndex]) {
      convertedRows = [];
      sourceSummaryStats = { totalSourceQty: 0, totalSourceAmount: 0, sourceRowCount: 0 };
      renderUnmappedAccountsBox([]);
      renderPreviewAll();
      return;
    }

    const opts = readConverterOptions();
    const { singleMap, monthColMap } = getFieldColumnIndexMap();
    const monthColCount = Object.keys(monthColMap).length;
    const useMatrix = opts.matrixMonthMode === "normal"
      ? false
      : (opts.matrixMonthMode.startsWith("matrix") ? monthColCount > 0 : monthColCount >= 3);

    const sheetRows = parsedWorkbook.sheets[activeSheetIndex].rows;
    const dataRows = sheetRows.slice(activeHeaderRowIndex + 1);

    const matrixSemantic = !useMatrix
      ? "none"
      : opts.matrixMonthMode === "matrix_qty"
        ? "qty"
        : opts.matrixMonthMode === "matrix_amount"
          ? "amount"
          : detectMatrixCellSemantic(dataRows, monthColMap, singleMap, opts.qtyFormatMode);

    const mBox = document.getElementById("convMatrixInfoBox");
    if (mBox) {
      if (monthColCount > 0) {
        mBox.style.display = "block";
        const modeDesc = matrixSemantic === "qty"
          ? "Isi Kolom Bulan = <b>QTY per Bulan</b> (Jumlah Qty dijaga sama persis dengan sumber)"
          : "Isi Kolom Bulan = <b>Nominal Rp per Bulan</b> (Qty diproporsikan / disesuaikan otomatis)";
        mBox.innerHTML = useMatrix
          ? `📅 <strong>Mode Matrix ${monthColCount} Bulan Aktif</strong> (${Object.keys(monthColMap).map(m => m.toUpperCase()).join(", ")}). ${modeDesc}.`
          : `ℹ️ Terdeteksi ${monthColCount} kolom bulan, saat ini menggunakan Mode Baris Tunggal.`;
      } else {
        mBox.style.display = "none";
      }
    }

    const getCell = (row, fieldKey) => {
      const idx = singleMap[fieldKey];
      return idx !== undefined ? row[idx] : "";
    };

    const output = [];
    const distinctSourceAccounts = new Map();
    let totalSourceQty = 0;
    let totalSourceAmount = 0;
    let validSourceRows = 0;

    const pushProcessedRow = (base, bulanKey, qtyVal, hargaVal, priceMeta) => {
      const itemId = `r_${base.srcRowNum}_${bulanKey}_${base.subIdx || 0}`;
      const inlineEdit = rowInlineEdits[itemId] || {};

      const historyHit = base.historyHit;
      let accMatch;
      if (inlineEdit.akun !== undefined) {
        const existsMaster = masterAkunList.some(a => String(a.nama || "").toLowerCase() === String(inlineEdit.akun || "").toLowerCase());
        accMatch = {
          canonical: inlineEdit.akun,
          status: inlineEdit.akun ? (existsMaster ? "manual" : "new_account") : "unmatched",
          is_new: !!(inlineEdit.akun && !existsMaster),
          note: existsMaster ? "Edit baris" : "✨ Akun Baru (Edit)"
        };
      } else {
        accMatch = matchAccountToMaster(base.raw_akun, base.raw_no_akun, base.nama_item, base.keterangan, historyHit, opts);
      }

      if (base.raw_akun) {
        const key = normText(base.raw_akun);
        const existing = distinctSourceAccounts.get(key);
        if (!existing) {
          distinctSourceAccounts.set(key, {
            rawAkun: base.raw_akun,
            rawNorm: key,
            canonical: accMatch.canonical,
            status: accMatch.status,
            is_new: !!accMatch.is_new,
            count: 1
          });
        } else {
          existing.count++;
        }
      }

      const canonicalAkun = accMatch.canonical;
      const effectiveDept = (opts.followSourceDept && base.raw_dept) ? base.raw_dept : opts.targetDept;
      const glResolved = resolveAccountGl(canonicalAkun, effectiveDept, base.raw_no_akun, base.raw_tipe_akun);

      let finalNoAkun = base.raw_no_akun;
      let finalTipeAkun = base.raw_tipe_akun;
      let glSourceMode = "custom";

      if (opts.fillGl && canonicalAkun) {
        if (opts.overrideGl || !finalNoAkun) {
          finalNoAkun = glResolved.no_akun || finalNoAkun;
        }
        if (opts.overrideGl || !finalTipeAkun) {
          finalTipeAkun = glResolved.tipe_akun || finalTipeAkun;
        }
        glSourceMode = (finalNoAkun === glResolved.no_akun) ? "master" : "custom";
      }

      if (isBiayaPeralatanKerja(canonicalAkun) && (opts.overrideGl || !finalTipeAkun)) {
        finalTipeAkun = isServiceOrProduksiDept(effectiveDept) ? "Harga Pokok Penjualan" : "Beban";
      }

      let namaPihak = inlineEdit.nama_pihak !== undefined ? inlineEdit.nama_pihak : base.raw_pihak;
      let vendorAuto = false;
      if (!namaPihak && opts.detectVendor) {
        const guessed = detectVendorFromText(`${base.nama_item} ${base.keterangan}`, historyHit);
        if (guessed) {
          namaPihak = guessed;
          vendorAuto = true;
        }
      }

      const finalBulan = inlineEdit.bulan || bulanKey;
      const finalSatuan = inlineEdit.satuan !== undefined
        ? String(inlineEdit.satuan).trim().toUpperCase()
        : base.resolved_satuan;

      const finalQty = inlineEdit.qty !== undefined
        ? Math.max(0, Number(inlineEdit.qty) || 0)
        : applyQtyRounding(qtyVal, opts.qtyRounding);

      const finalHarga = inlineEdit.harga !== undefined
        ? Math.max(0, Math.round(Number(inlineEdit.harga) || 0))
        : applyPriceMarkupAndRounding(hargaVal, opts.priceMarkupPct, opts.priceRounding);

      const finalPriceSource = inlineEdit.harga !== undefined ? "manual" : (priceMeta.source || "file");
      const finalPriceLabel = inlineEdit.harga !== undefined ? "Edit Manual" : (priceMeta.label || "File Asal");

      const skipClean = base.is_summary && opts.skipSummaryMode === "mark_ya"
        ? "YA"
        : (base.raw_skip === "YA" ? "YA" : "TIDAK");

      const assetIdentity = getAssetIdentity(canonicalAkun || base.raw_akun, finalHarga);
      const totalTahun = skipClean === "YA"
        ? 0
        : Math.round(finalQty * finalHarga * (finalBulan === "setiap_bulan" ? 12 : 1));

      let rowStatus = "ready";
      let statusReason = "Siap Import";
      if (!canonicalAkun) {
        rowStatus = "warn";
        statusReason = base.raw_akun ? `Akun "${base.raw_akun}" belum dikenali` : "Nama Akun kosong";
      } else if (!base.nama_item) {
        rowStatus = "warn";
        statusReason = "Nama Item kosong";
      } else if (skipClean === "YA") {
        rowStatus = "skip";
        statusReason = "Skip = YA";
      }

      const finalBudgetId = (inlineEdit.budget_id !== undefined ? inlineEdit.budget_id : (base.subIdx <= 1 ? base.raw_budget_id : "")) || "";
      const finalNoSumber = (inlineEdit.no_sumber !== undefined ? inlineEdit.no_sumber : base.raw_no_sumber) || "";

      output.push({
        id: itemId,
        srcRowNum: base.srcRowNum,
        budget_id: finalBudgetId === "-" ? "" : finalBudgetId,
        no_sumber: finalNoSumber === "-" ? "" : finalNoSumber,
        raw_akun: base.raw_akun,
        akun: canonicalAkun || base.raw_akun,
        akun_matched: !!canonicalAkun,
        akun_is_new: !!accMatch.is_new,
        akun_match_status: accMatch.status,
        akun_match_note: accMatch.note || "",
        no_akun: finalNoAkun,
        no_akun_source: glSourceMode,
        tipe_akun: finalTipeAkun,
        nama_pihak: namaPihak,
        vendor_auto: vendorAuto,
        asset_identity: assetIdentity,
        skip: skipClean,
        nama_item: base.nama_item,
        keterangan: base.keterangan,
        bulan: finalBulan,
        qty: finalQty,
        satuan: finalSatuan,
        harga: finalHarga,
        price_source: finalPriceSource,
        price_label: finalPriceLabel,
        total_tahun: totalTahun,
        dept_effective: effectiveDept,
        status: rowStatus,
        status_reason: statusReason
      });
    };

    // Helper pemilihan Harga Satuan berdasarkan skema Pricing
    const resolveRowPrice = (rawHarga, derivedFromTotalPrice, historyHit) => {
      const histPrice = pickPriceFromReference(historyHit, opts.historyPriceStat);
      const histSource = historyHit ? (historyHit.source || "history_2027") : "";
      const histLabel = historyHit ? (historyHit.source_label || "History 2027") : "";

      if (opts.priceScheme === "force_lookup") {
        if (histPrice > 0) return { price: histPrice, source: histSource, label: histLabel };
        if (rawHarga > 0) return { price: rawHarga, source: "file", label: "File Asal" };
        if (derivedFromTotalPrice > 0) return { price: derivedFromTotalPrice, source: "total", label: "Dari Total" };
        return { price: 0, source: "empty", label: "Rp 0" };
      }

      if (opts.priceScheme === "prefer_history") {
        if (historyHit && (historyHit.source === "history_2027" || historyHit.source === "history_2026") && histPrice > 0) {
          return { price: histPrice, source: histSource, label: histLabel };
        }
        if (rawHarga > 0) return { price: rawHarga, source: "file", label: "File Asal" };
        if (derivedFromTotalPrice > 0) return { price: derivedFromTotalPrice, source: "total", label: "Dari Total" };
        if (histPrice > 0) return { price: histPrice, source: histSource, label: histLabel };
        return { price: 0, source: "empty", label: "Rp 0" };
      }

      if (opts.priceScheme === "source_only") {
        if (rawHarga > 0) return { price: rawHarga, source: "file", label: "File Asal" };
        if (derivedFromTotalPrice > 0 && opts.totalToHarga) return { price: derivedFromTotalPrice, source: "total", label: "Dari Total" };
        return { price: 0, source: "empty", label: "Rp 0" };
      }

      // Default: fill_missing (Pertahankan harga file -> Dari Total -> History 2027 -> GL 2026 -> Internet)
      if (rawHarga > 0) return { price: rawHarga, source: "file", label: "File Asal" };
      if (derivedFromTotalPrice > 0 && opts.totalToHarga) return { price: derivedFromTotalPrice, source: "total", label: "Dari Total" };
      if (histPrice > 0) return { price: histPrice, source: histSource, label: histLabel };
      return { price: 0, source: "empty", label: "Rp 0" };
    };

    for (let i = 0; i < dataRows.length; i++) {
      const row = dataRows[i] || [];
      const srcRowNum = activeHeaderRowIndex + 2 + i;

      const rawBudgetId = String(getCell(row, "budget_id") || "").trim();
      const rawNoSumber = String(getCell(row, "no_sumber") || "").trim();
      const rawAkun = String(getCell(row, "akun") || "").trim();
      const rawNoAkun = String(getCell(row, "no_akun") || "").trim();
      const rawTipeAkun = String(getCell(row, "tipe_akun") || "").trim();
      const rawPihak = String(getCell(row, "nama_pihak") || "").trim();
      const rawSkipRaw = String(getCell(row, "skip") || "").trim().toUpperCase();
      const rawSkip = /^(YA|YES|Y|TRUE|1)$/i.test(rawSkipRaw) ? "YA" : "TIDAK";
      const namaItem = String(getCell(row, "nama_item") || "").trim();
      const keterangan = String(getCell(row, "keterangan") || "").trim();
      const rawBulan = getCell(row, "bulan");

      const parsedQtyUnit = parseQtyAndUnitCell(getCell(row, "qty"), getCell(row, "satuan"), opts.qtyFormatMode);
      const rawQty = parsedQtyUnit.qty;
      const rawHarga = parseNumberFlexible(getCell(row, "harga"), true, opts.qtyFormatMode);
      const rawTotal = parseNumberFlexible(getCell(row, "total"), true, opts.qtyFormatMode);
      const rawDept = String(getCell(row, "departemen") || "").trim();

      // Hitung nilai bulan pada mode matrix jika ada
      const activeMonths = [];
      if (useMatrix && monthColCount > 0) {
        for (const mKey of MONTH_ORDER) {
          const cIdx = monthColMap[mKey];
          if (cIdx === undefined) continue;
          const mVal = parseNumberFlexible(row[cIdx], matrixSemantic !== "qty", opts.qtyFormatMode);
          if (mVal > 0) activeMonths.push({ mKey, val: mVal });
        }
      }

      const sumMonthVals = activeMonths.reduce((s, x) => s + x.val, 0);

      const summaryFlag = isLikelySummaryRow({
        raw_akun: rawAkun,
        nama_item: namaItem,
        harga: rawHarga || rawTotal || sumMonthVals,
        qty: rawQty
      });

      if (summaryFlag && opts.skipSummaryMode === "exclude") {
        continue;
      }

      validSourceRows++;

      const historyHit = findHistoryOrMarketReference(namaItem, keterangan, rawAkun || opts.targetAkun, opts.useInternetPrice);
      const resolvedSatuan = resolveSatuanValue(
        parsedQtyUnit.rawSatuanClean,
        parsedQtyUnit.unitFromQty,
        namaItem,
        keterangan,
        historyHit,
        opts.satuanScheme,
        opts.defaultSatuan
      );

      const base = {
        srcRowNum,
        subIdx: 0,
        raw_budget_id: rawBudgetId,
        raw_no_sumber: rawNoSumber,
        raw_akun: rawAkun,
        raw_no_akun: rawNoAkun,
        raw_tipe_akun: rawTipeAkun,
        raw_pihak: rawPihak,
        raw_skip: rawSkip,
        nama_item: namaItem,
        keterangan,
        resolved_satuan: resolvedSatuan,
        raw_dept: rawDept,
        is_summary: summaryFlag,
        historyHit
      };

      // JALUR 1: MODE MATRIX BULAN (JAN..DES)
      if (useMatrix && activeMonths.length > 0) {
        if (matrixSemantic === "qty") {
          // Setiap sel bulan adalah QTY bulan tersebut!
          const rowQtySum = sumMonthVals;
          totalSourceQty += (rawQty > 0 ? rawQty : rowQtySum);
          const derivedPrice = (rawTotal > 0 && rowQtySum > 0) ? (rawTotal / rowQtySum) : 0;
          const priceMeta = resolveRowPrice(rawHarga, derivedPrice, historyHit);
          totalSourceAmount += (rawTotal > 0 ? rawTotal : rowQtySum * priceMeta.price);

          if (activeMonths.length === 12 && opts.combine12Months) {
            const firstVal = activeMonths[0].val;
            const allEqual = activeMonths.every(x => Math.abs(x.val - firstVal) < 0.001);
            if (allEqual) {
              base.subIdx = 1;
              pushProcessedRow(base, "setiap_bulan", firstVal, priceMeta.price, priceMeta);
              continue;
            }
          }

          activeMonths.forEach((am, mIdx) => {
            const rowClone = Object.assign({}, base, { subIdx: mIdx + 1 });
            pushProcessedRow(rowClone, am.mKey, am.val, priceMeta.price, priceMeta);
          });
          continue;
        } else {
          // Setiap sel bulan adalah NOMINAL RUPIAH bulan tersebut!
          const rowAmountSum = sumMonthVals;
          totalSourceAmount += rowAmountSum;

          if (activeMonths.length === 12 && opts.combine12Months) {
            const firstVal = activeMonths[0].val;
            const allEqual = activeMonths.every(x => Math.round(x.val) === Math.round(firstVal));
            if (allEqual) {
              const monthlyQty = rawQty > 0
                ? (opts.qtyScheme === "divide_12_if_recurring" && rawQty >= 12 ? rawQty / 12 : rawQty)
                : (opts.autoQty1 ? 1 : 0);
              totalSourceQty += monthlyQty;
              const derivedUnit = monthlyQty > 0 ? (firstVal / monthlyQty) : firstVal;
              const priceMeta = resolveRowPrice(rawHarga, derivedUnit, historyHit);
              base.subIdx = 1;
              pushProcessedRow(base, "setiap_bulan", monthlyQty, priceMeta.price, priceMeta);
              continue;
            }
          }

          // Jika ada rawQty di sumber dan kita memecah ke beberapa bulan, proporsikan Qty agar SUM(Qty) == rawQty!
          if (rawQty > 0 && opts.qtyScheme === "preserve_sum") {
            totalSourceQty += rawQty;
            const unitPriceFromSum = rowAmountSum > 0 ? (rowAmountSum / rawQty) : rawHarga;
            const priceMeta = resolveRowPrice(rawHarga || unitPriceFromSum, unitPriceFromSum, historyHit);
            let remainingQty = rawQty;

            activeMonths.forEach((am, mIdx) => {
              const isLast = mIdx === activeMonths.length - 1;
              let qMonth = rowAmountSum > 0 ? (rawQty * (am.val / rowAmountSum)) : (rawQty / activeMonths.length);
              if (opts.qtyRounding === "round_match_sum") {
                qMonth = isLast ? Math.max(0, Math.round(remainingQty)) : Math.round(qMonth);
                remainingQty -= qMonth;
              } else {
                qMonth = isLast ? Math.max(0, Math.round(remainingQty * 100) / 100) : Math.round(qMonth * 100) / 100;
                remainingQty -= qMonth;
              }
              const hMonth = qMonth > 0 ? Math.round(am.val / qMonth) : priceMeta.price;
              const rowClone = Object.assign({}, base, { subIdx: mIdx + 1 });
              pushProcessedRow(rowClone, am.mKey, qMonth, hMonth, priceMeta);
            });
            continue;
          }

          // Jika rawQty == 0 atau mode derive_from_total:
          const refPriceMeta = resolveRowPrice(rawHarga, 0, historyHit);
          activeMonths.forEach((am, mIdx) => {
            let qMonth = rawQty > 0 ? rawQty : (opts.autoQty1 ? 1 : 0);
            let hMonth = am.val;
            let meta = { source: "total", label: "Nominal Bulan" };

            if (opts.qtyScheme === "derive_from_total" && refPriceMeta.price > 0) {
              qMonth = am.val / refPriceMeta.price;
              hMonth = refPriceMeta.price;
              meta = refPriceMeta;
            } else if (rawHarga > 0 && am.val >= rawHarga) {
              qMonth = am.val / rawHarga;
              hMonth = rawHarga;
              meta = { source: "file", label: "File Asal" };
            } else if (qMonth > 0) {
              hMonth = am.val / qMonth;
            }
            totalSourceQty += qMonth;
            const rowClone = Object.assign({}, base, { subIdx: mIdx + 1 });
            pushProcessedRow(rowClone, am.mKey, qMonth, hMonth, meta);
          });
          continue;
        }
      }

      // JALUR 2: MODE BARIS TUNGGAL (NORMAL)
      const bulanKey = normalizeBulanValue(rawBulan, opts.defaultBulan);
      const mult = bulanKey === "setiap_bulan" ? 12 : 1;

      // Hitung harga turunan dari Total sumber apabila tersedia
      let derivedFromTotalPrice = 0;
      if (rawTotal > 0) {
        const effQ = rawQty > 0 ? rawQty : 1;
        // Cek apakah rawTotal adalah untuk 1x atau 12x
        if (bulanKey === "setiap_bulan" && opts.qtyScheme !== "preserve_sum") {
          derivedFromTotalPrice = rawTotal / (effQ * 12);
        } else {
          derivedFromTotalPrice = rawTotal / effQ;
        }
      }

      const priceMeta = resolveRowPrice(rawHarga, derivedFromTotalPrice, historyHit);
      let finalHarga = priceMeta.price;
      let finalQty = rawQty;

      if (opts.qtyScheme === "derive_from_total" && rawTotal > 0 && finalHarga > 0) {
        finalQty = rawTotal / (finalHarga * mult);
      } else if (opts.qtyScheme === "divide_12_if_recurring" && bulanKey === "setiap_bulan" && rawQty >= 12) {
        finalQty = rawQty / 12;
      } else if (finalQty <= 0) {
        if (rawTotal > 0 && finalHarga > 0) {
          finalQty = rawTotal / (finalHarga * mult);
        } else if ((finalHarga > 0 || rawTotal > 0) && opts.autoQty1) {
          finalQty = 1;
        }
      }

      // Jika user memilih preserve_sum dan baris berasal dari Total sumber sementara Bulan = setiap_bulan,
      // pastikan perkalian tidak meleset 12x lipat dari Total sumber
      if (opts.qtyScheme === "preserve_sum" && bulanKey === "setiap_bulan" && rawTotal > 0 && finalQty > 0) {
        const expectedUnit = rawTotal / (finalQty * 12);
        if (rawHarga === 0 && Math.abs(finalHarga - (rawTotal / finalQty)) < 5) {
          finalHarga = expectedUnit;
        }
      }

      totalSourceQty += (rawQty > 0 ? rawQty : finalQty);
      totalSourceAmount += (rawTotal > 0 ? rawTotal : (finalQty * finalHarga * mult));

      pushProcessedRow(base, bulanKey, finalQty, finalHarga, priceMeta);
    }

    convertedRows = output;
    sourceSummaryStats = {
      totalSourceQty: Math.round(totalSourceQty * 100) / 100,
      totalSourceAmount: Math.round(totalSourceAmount),
      sourceRowCount: validSourceRows
    };

    const qtyStatusEl = document.getElementById("convQtySumStatus");
    if (qtyStatusEl) {
      const convQtySum = Math.round(convertedRows.filter(r => r.skip !== "YA").reduce((s, r) => s + (Number(r.qty) || 0), 0) * 100) / 100;
      const diff = Math.abs(convQtySum - sourceSummaryStats.totalSourceQty);
      qtyStatusEl.textContent = diff < 0.05
        ? `✓ SUM(Qty) Cocok: ${fmtNum(convQtySum)}`
        : `Qty Konversi: ${fmtNum(convQtySum)} (Asal: ${fmtNum(sourceSummaryStats.totalSourceQty)})`;
    }

    renderUnmappedAccountsBox(Array.from(distinctSourceAccounts.values()));
    renderPreviewAll();
  }

  // =====================================================
  // RENDERING UI KONVERTER
  // =====================================================
  function renderMappingTable() {
    const tbody = document.getElementById("convColumnMapBody");
    if (!tbody) return;

    if (!columnMapping.length) {
      tbody.innerHTML = `<tr><td colspan="4" class="muted" style="text-align:center;padding:18px;">Tidak ada kolom header terbaca.</td></tr>`;
      return;
    }

    const optHtmlFor = selected => TARGET_FIELD_OPTIONS.map(opt =>
      `<option value="${escapeHtml(opt.value)}"${opt.value === selected ? " selected" : ""}>${escapeHtml(opt.label)}</option>`
    ).join("");

    tbody.innerHTML = columnMapping.map((col, idx) => {
      let badgeHtml = `<span class="conv-map-badge is-ignored">Diabaikan</span>`;
      if (col.targetField) {
        const isAutoSame = col.targetField === col.autoField && col.score >= 65;
        badgeHtml = isAutoSame
          ? `<span class="conv-map-badge is-auto">✓ Auto Match</span>`
          : `<span class="conv-map-badge is-manual">✎ Manual</span>`;
      }
      return `
        <tr>
          <td>
            <div style="font-weight:700;color:#0f172a;">${escapeHtml(col.headerText)}</div>
            <div style="font-size:.72rem;color:var(--muted);">Kolom #${col.colIndex + 1}</div>
          </td>
          <td style="max-width:220px;font-size:.78rem;color:#475569;word-break:break-word;">
            ${col.sampleText ? escapeHtml(col.sampleText) : '<span class="muted">(kosong)</span>'}
          </td>
          <td>
            <select class="conv-col-select" onchange="onChangeColumnMapping(${idx}, this.value)">
              ${optHtmlFor(col.targetField)}
            </select>
          </td>
          <td>${badgeHtml}</td>
        </tr>
      `;
    }).join("");
  }

  function onChangeColumnMapping(idx, newField) {
    if (!columnMapping[idx]) return;
    if (newField && !newField.startsWith("month_")) {
      for (let i = 0; i < columnMapping.length; i++) {
        if (i !== idx && columnMapping[i].targetField === newField) {
          columnMapping[i].targetField = "";
        }
      }
    }
    columnMapping[idx].targetField = newField;
    renderMappingTable();
    recomputeConvertedRows();
  }

  function renderUnmappedAccountsBox(distinctList) {
    const box = document.getElementById("convUnmappedAccountsBox");
    const badge = document.getElementById("convUnmappedBadge");
    if (!box) return;

    const unmatchedCount = distinctList.filter(d => !d.canonical).length;
    const newCount = distinctList.filter(d => d.is_new).length;
    if (badge) {
      if (unmatchedCount > 0) {
        badge.textContent = `${distinctList.length} akun (${unmatchedCount} perlu dipetakan)`;
        badge.style.background = "#fef3c7";
        badge.style.color = "#b45309";
      } else if (newCount > 0) {
        badge.textContent = `${distinctList.length} akun (${newCount} Akun Baru terdeteksi ✨)`;
        badge.style.background = "#dbeafe";
        badge.style.color = "#1e40af";
      } else {
        badge.textContent = `${distinctList.length} akun cocok semua ✓`;
        badge.style.background = "#d1fae5";
        badge.style.color = "#047857";
      }
    }

    if (!distinctList.length) {
      box.innerHTML = `<div class="muted" style="font-size:.82rem;">Tidak ada kolom Nama Akun sumber atau seluruh baris ditentukan otomatis dari Pilihan #4 / Nama Barang.</div>`;
      return;
    }

    const sorted = [...distinctList].sort((a, b) => Number(!!a.canonical) - Number(!!b.canonical) || Number(!!b.is_new) - Number(!!a.is_new));

    box.innerHTML = sorted.map(item => {
      const keepNewOpt = item.rawAkun
        ? `<option value="__KEEP_NEW__"${item.is_new && item.canonical.toLowerCase() === item.rawAkun.toLowerCase() ? " selected" : ""}>✨ Gunakan sebagai Akun Baru: "${escapeHtml(item.rawAkun)}"</option>`
        : "";
      const optionsHtml =
        `<option value="">-- Pilih Master Akun --</option>` +
        keepNewOpt +
        masterAkunList.map(a =>
          `<option value="${escapeHtml(a.nama)}"${a.nama === item.canonical && !item.is_new ? " selected" : ""}>${escapeHtml(a.nama)}${a.no_akun ? " (" + escapeHtml(a.no_akun) + ")" : ""}</option>`
        ).join("");

      const badgeCls = !item.canonical
        ? "conv-acc-tag is-warn"
        : item.is_new
          ? "conv-acc-tag is-fuzzy"
          : item.status === "exact" ? "conv-acc-tag is-ok" : "conv-acc-tag is-fuzzy";
      const labelTxt = !item.canonical
        ? "Tak Dikenal"
        : item.is_new
          ? "✨ Akun Baru (Auto DB)"
          : item.status === "exact" ? "Exact" : item.status === "manual" ? "Manual" : "Auto Mirip";

      return `
        <div class="conv-unmapped-row${!item.canonical ? " is-unmatched" : ""}">
          <div class="conv-unmapped-src">
            <span class="conv-src-name" title="${escapeHtml(item.rawAkun)}">${escapeHtml(item.rawAkun)}</span>
            <span class="${badgeCls}">${labelTxt} &bull; ${item.count} brs</span>
          </div>
          <select onchange="onChangeSourceAccountMap('${encodeURIComponent(item.rawNorm)}', this.value)">
            ${optionsHtml}
          </select>
        </div>
      `;
    }).join("");
  }

  function onChangeSourceAccountMap(encodedNorm, canonicalName) {
    const rawNorm = decodeURIComponent(encodedNorm);
    manualAccountMap[rawNorm] = canonicalName;
    recomputeConvertedRows();
  }

  function onChangeRowAccount(rowId, canonicalName) {
    if (!rowInlineEdits[rowId]) rowInlineEdits[rowId] = {};
    if (canonicalName === "__CUSTOM_NEW_AKUN__") {
      const typed = typeof prompt === "function" ? prompt("Ketik Nama Akun Baru untuk baris ini:", "") : "";
      if (typed && String(typed).trim()) {
        rowInlineEdits[rowId].akun = String(typed).replace(/\s+/g, " ").trim();
      } else {
        delete rowInlineEdits[rowId].akun;
      }
    } else {
      rowInlineEdits[rowId].akun = canonicalName;
    }
    recomputeConvertedRows();
  }

  function onInlineEditRow(rowId, field, rawValue) {
    if (!rowInlineEdits[rowId]) rowInlineEdits[rowId] = {};
    if (field === "qty") {
      rowInlineEdits[rowId].qty = parseNumberFlexible(rawValue, false, "auto");
    } else if (field === "harga") {
      rowInlineEdits[rowId].harga = parseNumberFlexible(rawValue, true, "auto");
    } else if (field === "satuan") {
      if (rawValue === "__CUSTOM__") {
        const customVal = typeof prompt === "function" ? prompt("Masukkan nama satuan kustom:", "") : "";
        if (customVal && String(customVal).trim()) {
          rowInlineEdits[rowId].satuan = String(customVal).trim().toUpperCase();
        }
      } else {
        rowInlineEdits[rowId].satuan = String(rawValue || "UNIT").trim().toUpperCase();
      }
    } else if (field === "bulan") {
      rowInlineEdits[rowId].bulan = String(rawValue || "jan");
    } else if (field === "no_sumber") {
      rowInlineEdits[rowId].no_sumber = String(rawValue || "").trim();
    } else if (field === "akun") {
      rowInlineEdits[rowId].akun = String(rawValue || "");
    }
    recomputeConvertedRows();
  }

  function renderPreviewAll() {
    renderPreviewKpi();
    renderPreviewTable();
  }

  function renderPreviewKpi() {
    const grid = document.getElementById("convKpiGrid");
    if (!grid) return;

    const activeRows = convertedRows.filter(r => r.skip !== "YA");
    const readyCount = convertedRows.filter(r => r.status === "ready").length;
    const warnCount = convertedRows.filter(r => r.status === "warn").length;
    const assetCount = activeRows.filter(r => r.asset_identity === "Asset").length;
    const newAkunSet = new Set(activeRows.filter(r => r.akun_is_new && r.akun).map(r => r.akun));
    const autoPricedCount = activeRows.filter(r => r.price_source && r.price_source !== "file" && r.price_source !== "total").length;
    const totalQtyConv = Math.round(activeRows.reduce((s, r) => s + (Number(r.qty) || 0), 0) * 100) / 100;
    const totalNilai = activeRows.reduce((s, r) => s + (r.total_tahun || 0), 0);
    const qtyMatchOk = Math.abs(totalQtyConv - sourceSummaryStats.totalSourceQty) < 0.05;

    grid.innerHTML = `
      <div class="box"><div class="v">${fmtNum(convertedRows.length)}</div><div class="l">Baris Hasil (${fmtNum(readyCount)} Siap${newAkunSet.size > 0 ? `, ${newAkunSet.size} Akun Baru` : ""}${warnCount > 0 ? `, ${warnCount} Cek` : ""})</div></div>
      <div class="box"><div class="v" style="color:${qtyMatchOk ? '#059669' : '#0369a1'};">${fmtNum(totalQtyConv)}</div><div class="l">Total SUM(Qty) ${qtyMatchOk ? "✓ Sama dgn Asal" : `(Asal: ${fmtNum(sourceSummaryStats.totalSourceQty)})`}</div></div>
      <div class="box"><div class="v" style="color:#0284c7;">${fmtNum(autoPricedCount)}</div><div class="l">Harga dari History / Internet</div></div>
      <div class="box"><div class="v" style="color:#6d28d9;">${fmtNum(assetCount)}</div><div class="l">Item Asset (&ge; Rp ${fmtNum(getAssetThreshold())})</div></div>
      <div class="box"><div class="v">${fmtRp(totalNilai)}</div><div class="l">Estimasi Total / Tahun</div></div>
    `;

    const btnDl = document.getElementById("btnDownloadConverted");
    if (btnDl) btnDl.disabled = convertedRows.length === 0;
  }

  function setConvPreviewFilter(mode) {
    previewFilterMode = mode || "all";
    currentPage = 1;
    document.querySelectorAll("[data-convfilter]").forEach(btn => {
      btn.classList.toggle("active", btn.getAttribute("data-convfilter") === previewFilterMode);
    });
    renderPreviewTable();
  }

  function getFilteredPreviewRows() {
    const q = String((document.getElementById("convPreviewSearch") || {}).value || "").trim().toLowerCase();
    return convertedRows.filter(r => {
      if (previewFilterMode === "ready" && r.status !== "ready") return false;
      if (previewFilterMode === "new_akun" && !r.akun_is_new) return false;
      if (previewFilterMode === "warn" && r.status !== "warn") return false;
      if (previewFilterMode === "priced_auto" && (!r.price_source || r.price_source === "file" || r.price_source === "total")) return false;
      if (previewFilterMode === "asset" && r.asset_identity !== "Asset") return false;
      if (previewFilterMode === "skip" && r.skip !== "YA") return false;
      if (q) {
        const hay = `${r.budget_id || ""} ${r.no_sumber || ""} ${r.akun} ${r.no_akun} ${r.tipe_akun} ${r.nama_pihak} ${r.nama_item} ${r.keterangan} ${r.bulan} ${BULAN_LABELS[r.bulan] || ""} ${r.satuan} ${r.price_label}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }

  function getPriceSourceBadgeHtml(row) {
    const src = row.price_source || "file";
    const lbl = escapeHtml(row.price_label || "File Asal");
    if (src === "history_2027") return `<span class="conv-price-badge is-hist27" title="Harga diambil dari History Input Kuesioner 2027">📚 ${lbl}</span>`;
    if (src === "history_2026") return `<span class="conv-price-badge is-hist26" title="Harga diambil dari Riwayat Transaksi GL 2026">🧾 ${lbl}</span>`;
    if (src === "internet_live" || src === "internet_market") return `<span class="conv-price-badge is-web" title="Harga diambil dari Pencarian Internet / Referensi Pasar">🌐 ${lbl}</span>`;
    if (src === "total") return `<span class="conv-price-badge is-calc" title="Dihitung dari Total dibagi Qty">➗ ${lbl}</span>`;
    if (src === "manual") return `<span class="conv-price-badge is-manual">✏️ ${lbl}</span>`;
    return `<span class="conv-price-badge is-file">🏷️ ${lbl}</span>`;
  }

  function renderPreviewTable() {
    const tbody = document.getElementById("convPreviewBody");
    const tfoot = document.getElementById("convPreviewFoot");
    const pager = document.getElementById("convPreviewPager");
    if (!tbody) return;

    const filtered = getFilteredPreviewRows();
    if (!filtered.length) {
      tbody.innerHTML = `<tr><td colspan="17" class="muted" style="text-align:center;padding:24px;">Tidak ada baris hasil konversi yang cocok dengan filter ini.</td></tr>`;
      if (tfoot) tfoot.innerHTML = "";
      if (pager) pager.innerHTML = "";
      return;
    }

    const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
    if (currentPage > totalPages) currentPage = totalPages;
    const startIdx = (currentPage - 1) * PAGE_SIZE;
    const pageRows = filtered.slice(startIdx, startIdx + PAGE_SIZE);

    const extraDetectedAkuns = [];
    const masterSetLower = new Set(masterAkunList.map(a => String(a.nama || "").trim().toLowerCase()));
    convertedRows.forEach(row => {
      const aName = String(row.akun || "").trim();
      if (aName && !masterSetLower.has(aName.toLowerCase()) && !extraDetectedAkuns.includes(aName)) {
        extraDetectedAkuns.push(aName);
      }
    });

    tbody.innerHTML = pageRows.map((r, idx) => {
      const no = startIdx + idx + 1;
      const statusBadge = r.status === "ready"
        ? (r.akun_is_new
          ? `<span class="conv-status-pill" style="background:#dbeafe;color:#1e40af;border:1px solid #93c5fd;" title="Akun Baru akan otomatis masuk database saat di-import ke Kuesioner">✨ Akun Baru</span>`
          : `<span class="conv-status-pill is-ready" title="${escapeHtml(r.status_reason)}">✓ Siap</span>`)
        : r.status === "skip"
          ? `<span class="conv-status-pill is-skip">Skip</span>`
          : `<span class="conv-status-pill is-warn" title="${escapeHtml(r.status_reason)}">⚠ Cek</span>`;

      const customOpts = extraDetectedAkuns.length > 0
        ? `<optgroup label="✨ Akun Baru / Terdeteksi (${extraDetectedAkuns.length})">` +
          extraDetectedAkuns.map(nm => `<option value="${escapeHtml(nm)}"${nm === r.akun ? " selected" : ""}>✨ ${escapeHtml(nm)}</option>`).join("") +
          `</optgroup>`
        : "";
      const masterOpts = `<optgroup label="Master Akun (${masterAkunList.length})">` +
        masterAkunList.map(a => `<option value="${escapeHtml(a.nama)}"${a.nama === r.akun ? " selected" : ""}>${escapeHtml(a.nama)}</option>`).join("") +
        `</optgroup>`;
      const akunOpts = `<option value="">-- Pilih Akun --</option>` + customOpts + masterOpts + `<option value="__CUSTOM_NEW_AKUN__">+ Ketik Nama Akun Baru...</option>`;

      const akunCell = `
        <select class="conv-inline-akun-select" onchange="onChangeRowAccount('${escapeHtml(r.id)}', this.value)">
          ${akunOpts}
        </select>
        ${r.raw_akun && r.raw_akun !== r.akun ? `<div style="font-size:.68rem;color:var(--muted);margin-top:2px;">Asal: ${escapeHtml(r.raw_akun)}</div>` : (r.akun_match_note ? `<div style="font-size:.68rem;color:#0369a1;margin-top:2px;">${escapeHtml(r.akun_match_note)}</div>` : "")}
      `;

      const noAkunHtml = r.no_akun
        ? `<span class="gl-code-badge">${escapeHtml(r.no_akun)}</span>`
        : `<span class="gl-missing-badge">Belum GL</span>`;

      const tipeHtml = r.tipe_akun
        ? `<span class="tipe-akun-badge ${getTipeAkunClass(r.tipe_akun)}">${escapeHtml(r.tipe_akun)}</span>`
        : `<span class="muted">-</span>`;

      const pihakHtml = r.nama_pihak
        ? `<span class="vendor-badge">${escapeHtml(r.nama_pihak)}</span>${r.vendor_auto ? '<div style="font-size:.66rem;color:#047857;">Auto</div>' : ""}`
        : `<span class="muted">-</span>`;

      const assetHtml = r.asset_identity === "Asset"
        ? `<span class="asset-badge">Asset</span>`
        : r.asset_identity === "Non Asset"
          ? `<span class="non-asset-badge">Non Asset</span>`
          : `<span class="muted">-</span>`;

      const bulanOpts = BULAN_VALID.map(b =>
        `<option value="${b}"${b === r.bulan ? " selected" : ""}>${escapeHtml(BULAN_LABELS[b] || b)}</option>`
      ).join("");

      const curSatuan = String(r.satuan || "UNIT").trim().toUpperCase();
      const satuanChoices = STANDARD_SATUAN_LIST.includes(curSatuan)
        ? STANDARD_SATUAN_LIST
        : [curSatuan, ...STANDARD_SATUAN_LIST];
      const satuanOpts = satuanChoices.map(s =>
        `<option value="${escapeHtml(s)}"${s === curSatuan ? " selected" : ""}>${escapeHtml(s)}</option>`
      ).join("") + `<option value="__CUSTOM__">+ Ketik Satuan Lain...</option>`;

      const budgetIdHtml = r.budget_id
        ? `<span class="budget-id-pill">${escapeHtml(r.budget_id)}</span>`
        : `<span class="muted" style="font-size:.72rem;">Auto</span>`;

      return `
        <tr class="${r.status === "warn" ? "conv-row-warn" : r.skip === "YA" ? "conv-row-skip" : ""}">
          <td style="text-align:center;">${no}</td>
          <td style="text-align:center;">${budgetIdHtml}</td>
          <td style="text-align:center;">${statusBadge}</td>
          <td>
            <input type="text" class="conv-inline-num-input" placeholder="Opsional" value="${escapeHtml(r.no_sumber || "")}" onchange="onInlineEditRow('${escapeHtml(r.id)}', 'no_sumber', this.value)" style="width:112px;text-align:left;">
          </td>
          <td>${akunCell}</td>
          <td>${noAkunHtml}</td>
          <td>${tipeHtml}</td>
          <td>${pihakHtml}</td>
          <td style="text-align:center;">${assetHtml}</td>
          <td style="text-align:center;">${r.skip === "YA" ? '<span class="badge badge-skip">YA</span>' : "TIDAK"}</td>
          <td style="font-weight:600;color:#0f172a;">${escapeHtml(r.nama_item || "-")}</td>
          <td style="color:#475569;font-size:.78rem;">${escapeHtml(r.keterangan || "-")}</td>
          <td>
            <select class="conv-inline-mini-select" onchange="onInlineEditRow('${escapeHtml(r.id)}', 'bulan', this.value)">
              ${bulanOpts}
            </select>
          </td>
          <td style="text-align:right;">
            <input type="text" class="conv-inline-num-input" value="${escapeHtml(fmtNum(r.qty))}" onchange="onInlineEditRow('${escapeHtml(r.id)}', 'qty', this.value)" style="width:72px;text-align:right;">
          </td>
          <td>
            <select class="conv-inline-mini-select conv-satuan-select" onchange="onInlineEditRow('${escapeHtml(r.id)}', 'satuan', this.value)" style="min-width:86px;font-weight:700;">
              ${satuanOpts}
            </select>
          </td>
          <td style="text-align:right;">
            <input type="text" class="conv-inline-num-input" value="${escapeHtml(fmtNum(r.harga))}" onchange="onInlineEditRow('${escapeHtml(r.id)}', 'harga', this.value)" style="width:110px;text-align:right;">
            <div style="margin-top:2px;">${getPriceSourceBadgeHtml(r)}</div>
          </td>
          <td style="text-align:right;font-weight:800;color:var(--primary-dark);font-variant-numeric:tabular-nums;">${fmtNum(r.total_tahun)}</td>
        </tr>
      `;
    }).join("");

    if (tfoot) {
      const activeFiltered = filtered.filter(r => r.skip !== "YA");
      const sumQty = Math.round(activeFiltered.reduce((s, r) => s + (Number(r.qty) || 0), 0) * 100) / 100;
      const sumTahun = activeFiltered.reduce((s, r) => s + (Number(r.total_tahun) || 0), 0);
      tfoot.innerHTML = `
        <tr>
          <td colspan="13" style="text-align:right;font-weight:800;">TOTAL (${activeFiltered.length} Baris Aktif):</td>
          <td style="text-align:right;font-weight:800;color:#047857;font-variant-numeric:tabular-nums;">${fmtNum(sumQty)}</td>
          <td></td>
          <td style="text-align:right;font-weight:700;color:var(--muted);">SUM Total/Tahun:</td>
          <td style="text-align:right;font-weight:800;color:#1d4ed8;font-variant-numeric:tabular-nums;">Rp ${fmtNum(sumTahun)}</td>
        </tr>
      `;
    }

    if (pager) {
      pager.innerHTML = totalPages > 1
        ? `<span class="muted">Menampilkan ${startIdx + 1}–${Math.min(filtered.length, startIdx + PAGE_SIZE)} dari ${filtered.length} baris</span>
           <div style="display:flex;gap:6px;">
             <button type="button" class="btn btn-outline btn-xs" ${currentPage <= 1 ? "disabled" : ""} onclick="goConverterPage(${currentPage - 1})">&laquo; Prev</button>
             <span style="font-size:.82rem;font-weight:700;padding:4px 8px;">Hal ${currentPage}/${totalPages}</span>
             <button type="button" class="btn btn-outline btn-xs" ${currentPage >= totalPages ? "disabled" : ""} onclick="goConverterPage(${currentPage + 1})">Next &raquo;</button>
           </div>`
        : `<span class="muted">Menampilkan semua ${filtered.length} baris hasil konversi.</span>`;
    }
  }

  function goConverterPage(page) {
    currentPage = Math.max(1, Number(page) || 1);
    renderPreviewTable();
  }

  // =====================================================
  // HANDLE UPLOAD, CONTOH DATA, & SWITCH SHEET/HEADER
  // =====================================================
  async function handleConverterFileSelect(file) {
    if (!file) return;
    const statusEl = document.getElementById("convFileStatus");
    if (statusEl) statusEl.textContent = `⏳ Membaca file ${file.name} secara lokal...`;

    try {
      const buf = await file.arrayBuffer();
      const wbData = await parseArrayBufferToWorkbook(buf, file.name);
      activateParsedWorkbook(wbData, file.size);
      showToast(`File "${file.name}" berhasil dibaca secara lokal (${wbData.sheets.length} sheet).`, "success");
    } catch (err) {
      if (statusEl) statusEl.innerHTML = `<span style="color:#dc2626;font-weight:700;">❌ ${escapeHtml(err.message)}</span>`;
      showToast(err.message, "error");
    }
  }

  function activateParsedWorkbook(wbData, byteSize = 0) {
    parsedWorkbook = wbData;
    manualAccountMap = {};
    rowInlineEdits = {};
    activeSheetIndex = chooseBestSheetIndex(wbData.sheets);

    const sheetSel = document.getElementById("convSheetSelect");
    if (sheetSel) {
      sheetSel.disabled = false;
      sheetSel.innerHTML = wbData.sheets.map((s, idx) =>
        `<option value="${idx}">${escapeHtml(s.name)} (${s.rows.length} baris)</option>`
      ).join("");
      sheetSel.value = String(activeSheetIndex);
    }

    const sizeLabel = byteSize > 0 ? ` &bull; ${(byteSize / 1024).toFixed(1)} KB` : "";
    const statusEl = document.getElementById("convFileStatus");
    if (statusEl) {
      statusEl.innerHTML = `✅ File aktif (lokal): <strong>${escapeHtml(wbData.fileName)}</strong>${sizeLabel} &bull; ${wbData.sheets.length} sheet`;
    }

    document.getElementById("convWorkspace").style.display = "block";
    document.getElementById("btnConvReset").style.display = "inline-flex";

    onChangeConverterSheet(true);
    triggerManualPriceLookup(true);
  }

  function onChangeConverterSheet(isInitial = false) {
    if (!parsedWorkbook) return;
    const sheetSel = document.getElementById("convSheetSelect");
    if (!isInitial && sheetSel) activeSheetIndex = Number(sheetSel.value) || 0;

    const sheet = parsedWorkbook.sheets[activeSheetIndex];
    if (!sheet) return;

    activeHeaderRowIndex = scanBestHeaderRow(sheet.rows);

    const hdrSel = document.getElementById("convHeaderRowSelect");
    if (hdrSel) {
      hdrSel.disabled = false;
      const limit = Math.min(25, sheet.rows.length);
      let opts = "";
      for (let i = 0; i < limit; i++) {
        const preview = sheet.rows[i]
          .filter(v => String(v == null ? "" : v).trim() !== "")
          .slice(0, 4)
          .join(" | ");
        opts += `<option value="${i}">Baris ${i + 1}: ${escapeHtml(preview || "(kosong)")}</option>`;
      }
      hdrSel.innerHTML = opts;
      hdrSel.value = String(activeHeaderRowIndex);
    }

    autoDetectColumnMapping(false);
    renderMappingTable();
    recomputeConvertedRows();
  }

  function onChangeHeaderRow() {
    const hdrSel = document.getElementById("convHeaderRowSelect");
    activeHeaderRowIndex = hdrSel ? (Number(hdrSel.value) || 0) : 0;
    autoDetectColumnMapping(false);
    renderMappingTable();
    recomputeConvertedRows();
  }

  function resetConverterWorkspace() {
    parsedWorkbook = null;
    columnMapping = [];
    manualAccountMap = {};
    rowInlineEdits = {};
    convertedRows = [];
    const fi = document.getElementById("convFileInput");
    if (fi) fi.value = "";
    const statusEl = document.getElementById("convFileStatus");
    if (statusEl) statusEl.textContent = "";
    const sheetSel = document.getElementById("convSheetSelect");
    if (sheetSel) { sheetSel.innerHTML = `<option value="">-- Belum ada file --</option>`; sheetSel.disabled = true; }
    const hdrSel = document.getElementById("convHeaderRowSelect");
    if (hdrSel) { hdrSel.innerHTML = `<option value="0">-- Auto Detect --</option>`; hdrSel.disabled = true; }
    document.getElementById("convWorkspace").style.display = "none";
    document.getElementById("btnConvReset").style.display = "none";
  }

  function loadContohFileDemo() {
    const sampleSheet = {
      name: "Usulan Budget Divisi",
      rows: [
        ["PT. GARUDA MART INDONESIA - REKAP KEBUTUHAN MANUAL", "", "", "", "", "", "", ""],
        ["Pos Biaya", "Departemen", "Uraian Barang / Jasa", "Toko / Vendor", "Vol", "UOM", "Harga Satuan", "Jadwal"],
        ["Alat Perkakas & Kerja", "SERVICE", "Mesin Bor Bosch Heavy Duty", "PT. Surya Teknik", "2 Unit", "", 5500000, "Februari 2027"],
        ["Alat Perkakas & Kerja", "OPERATIONAL", "Helm Safety Proyek MSA", "", "10 Pcs", "", 0, "Januari"],
        ["Listrik Kantor", "OPERATIONAL", "Tagihan Token Listrik Kantor Pusat", "PLN", 1, "Paket", 18000000, "Setiap Bulan"],
        ["Kertas & ATK", "OPERATIONAL", "Kertas A4 PaperOne 80gr", "", "25 Rim", "", 0, "Mar"],
        ["Perlengkapan Kantor", "FINANCE", "Laptop Kerja Finance Core i5", "", 1, "Unit", 0, "Mei"],
        ["Biaya Sewa Genset Lapangan", "OPERATIONAL", "Sewa Genset 50 KVA Backup Site", "", 1, "Unit", 4500000, "Apr"],
        ["Subtotal Usulan", "", "", "", "", "", 23500000, ""]
      ]
    };
    activateParsedWorkbook({ fileName: "Contoh_Format_Unik_2027.xlsx", sheets: [sampleSheet] }, 0);
    showToast("Contoh file dimuat: perhatikan pemisahan otomatis '10 Pcs' & pengisian harga Rp 0 dari History/Internet.", "info");
  }

  // =====================================================
  // PEMBENTUKAN WORKBOOK .XLSX KOMPATIBEL KUESIONER
  // =====================================================
  async function buildConvertedKuesionerWorkbookBuffer() {
    if (typeof ExcelJS === "undefined" || !ExcelJS.Workbook) {
      throw new Error("ExcelJS belum termuat di browser.");
    }
    if (!convertedRows.length) {
      throw new Error("Belum ada data hasil konversi untuk di-download.");
    }

    const opts = readConverterOptions();
    const targetDept = opts.targetDept;
    const threshold = getAssetThreshold();
    const depYears = Number(masterSettings && masterSettings.depreciation_years) || 5;

    const wb = new ExcelJS.Workbook();
    wb.creator = "Budget 2027 Local Converter - " + (window.BudgetCompanyName || "");
    wb.created = new Date();

    // 1. Sheet Utama: Input Budget 2027 (persis 15 kolom sesuai buildKuesionerWorkbook di server.js)
    const wsInput = wb.addWorksheet("Input Budget 2027", {
      views: [{ state: "frozen", ySplit: 1 }]
    });

    const columns = [
      { header: "ID Budget", key: "budget_id", width: 15 },
      { header: "Nomor Sumber", key: "no_sumber", width: 18 },
      { header: "Nama Akun", key: "akun", width: 32 },
      { header: "No. Akun", key: "no_akun", width: 16 },
      { header: "Tipe Akun", key: "tipe_akun", width: 22 },
      { header: "Nama Pelanggan/Pemasok", key: "nama_pihak", width: 26 },
      { header: "Identitas Asset (Otomatis)", key: "asset_identity", width: 22 },
      { header: "Skip (YA/TIDAK)", key: "skip", width: 15 },
      { header: "Nama Item", key: "nama_item", width: 28 },
      { header: "Keterangan", key: "keterangan", width: 28 },
      { header: "Bulan", key: "bulan", width: 15 },
      { header: "Qty", key: "qty", width: 12 },
      { header: "Satuan", key: "satuan", width: 12 },
      { header: "Harga Satuan (Rp)", key: "harga", width: 18 },
      { header: "Estimasi Total/Tahun (Rp)", key: "total_tahun", width: 24 },
      { header: "Penanda Compare (LV/MANPOWER)", key: "compare_lini", width: 28 }
    ];
    wsInput.columns = columns;

    const hdrRow = wsInput.getRow(1);
    hdrRow.font = { bold: true, color: { argb: "FFFFFFFF" }, size: 11 };
    hdrRow.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF1E3A8A" } };
    hdrRow.alignment = { vertical: "middle", horizontal: "center", wrapText: true };
    hdrRow.height = 28;

    const allowedSet = targetDept && Array.isArray(masterSettings.dept_akun_map?.[targetDept]) && masterSettings.dept_akun_map[targetDept].length
      ? new Set(masterSettings.dept_akun_map[targetDept])
      : null;

    const daftarAkunRowsMap = new Map();
    for (const a of masterAkunList) {
      if (allowedSet && !allowedSet.has(a.nama)) continue;
      const gl = resolveAccountGl(a.nama, targetDept);
      daftarAkunRowsMap.set(a.nama, [
        a.nama,
        a.kategori || "Operasional",
        gl.no_akun || a.no_akun || "",
        gl.tipe_akun || a.tipe_akun || ""
      ]);
    }
    for (const r of convertedRows) {
      if (r.akun && !daftarAkunRowsMap.has(r.akun)) {
        const gl = resolveAccountGl(r.akun, r.dept_effective || targetDept, r.no_akun, r.tipe_akun);
        const kat = gl.tipe_akun === "Harga Pokok Penjualan"
          ? "Harga Pokok Penjualan"
          : (gl.tipe_akun === "Pendapatan lain" ? "Pendapatan lain" : "Beban Operasional");
        daftarAkunRowsMap.set(r.akun, [
          r.akun,
          kat,
          r.no_akun || gl.no_akun || "",
          r.tipe_akun || gl.tipe_akun || ""
        ]);
      }
    }

    let sumQtyActive = 0;
    let sumTotalTahunActive = 0;

    convertedRows.forEach((item, idx) => {
      const rNum = idx + 2;
      const qtyNum = Number(item.qty || 0);
      const hargaNum = Math.round(Number(item.harga || 0));
      const totalNum = Math.round(Number(item.total_tahun || 0));

      if (item.skip !== "YA") {
        sumQtyActive += qtyNum;
        sumTotalTahunActive += totalNum;
      }

      const monthOut = toExportMonthCode(BULAN_VALID.includes(item.bulan) ? item.bulan : "jan");
      const row = wsInput.addRow({
        budget_id: item.budget_id || "",
        no_sumber: item.no_sumber || "",
        akun: item.akun || "",
        no_akun: item.no_akun_source === "master"
          ? { formula: `IF(C${rNum}="","",IFERROR(VLOOKUP(C${rNum},'Daftar Akun'!$A:$D,3,FALSE),""))`, result: item.no_akun || "" }
          : (item.no_akun || ""),
        tipe_akun: item.tipe_akun || "",
        nama_pihak: item.nama_pihak || "",
        asset_identity: {
          formula: `IF(I${rNum}="","",IF(OR(LOWER(C${rNum})="biaya peralatan kerja",LOWER(C${rNum})="biaya perlengkapan kantor"),IF(N${rNum}>=${threshold},"Asset","Non Asset"),"-"))`,
          result: item.asset_identity || "-"
        },
        skip: item.skip === "YA" ? "YA" : "TIDAK",
        nama_item: item.nama_item || "",
        keterangan: item.keterangan || "",
        bulan: monthOut,
        qty: qtyNum,
        satuan: item.satuan || "UNIT",
        harga: hargaNum,
        total_tahun: {
          formula: `IF(OR(H${rNum}="YA",I${rNum}=""),0,IF(K${rNum}="setiap_bulan",L${rNum}*N${rNum}*12,L${rNum}*N${rNum}))`,
          result: totalNum
        },
        compare_lini: {
          formula: `IF(OR(H${rNum}="YA",AND(C${rNum}="",I${rNum}="")),"",IF(LOWER(C${rNum})="biaya sewa kendaraan","LV",IF(OR(ISNUMBER(SEARCH("gaji",C${rNum}&" "&I${rNum})),ISNUMBER(SEARCH("salary",C${rNum}&" "&I${rNum})),ISNUMBER(SEARCH("upah",C${rNum}&" "&I${rNum})),ISNUMBER(SEARCH("manpower",C${rNum}&" "&I${rNum})),ISNUMBER(SEARCH("man power",C${rNum}&" "&I${rNum})),ISNUMBER(SEARCH("payroll",C${rNum}&" "&I${rNum}))),"MANPOWER","UMUM")))`,
          result: String(item.akun || "").trim().toLowerCase() === "biaya sewa kendaraan"
            ? "LV"
            : (/(\bgaji\b|\bsalary\b|\bupah\b|\bpayroll\b|\bman\s*power\b|\bmanpower\b)/i.test(`${item.akun || ""} ${item.nama_item || ""}`) ? "MANPOWER" : "UMUM")
        }
      });

      row.getCell(1).alignment = { vertical: "middle", horizontal: "center" };
      row.getCell(2).alignment = { vertical: "middle", horizontal: "center" };
      row.getCell(11).numFmt = "@";
      row.getCell(11).alignment = { vertical: "middle", horizontal: "center" };
      row.getCell(12).numFmt = Math.abs(qtyNum - Math.round(qtyNum)) > 0.001 ? "#,##0.##" : "#,##0";
      row.getCell(14).numFmt = "#,##0";
      row.getCell(15).numFmt = "#,##0";
      row.alignment = { vertical: "middle" };

      if (!item.akun_matched) {
        row.getCell(3).fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFFEF3C7" } };
      }
      if (item.skip === "YA") {
        row.font = { color: { argb: "FF64748B" }, italic: true };
      }
    });

    // Baris TOTAL di ujung bawah tabel (otomatis di-skip oleh server.js saat Import ke Kuesioner)
    if (opts.includeSumRow && convertedRows.length > 0) {
      const lastDataRow = convertedRows.length + 1;
      const sumRow = wsInput.addRow({
        budget_id: "",
        no_sumber: "",
        akun: "TOTAL KESELURUHAN",
        no_akun: "",
        tipe_akun: "",
        nama_pihak: "",
        asset_identity: "-",
        skip: "YA",
        nama_item: "",
        keterangan: "Baris Total (Otomatis diabaikan saat Import Kuesioner)",
        bulan: "",
        qty: {
          formula: `SUM(L2:L${lastDataRow})`,
          result: Math.round(sumQtyActive * 100) / 100
        },
        satuan: "",
        harga: "",
        total_tahun: {
          formula: `SUM(O2:O${lastDataRow})`,
          result: Math.round(sumTotalTahunActive)
        }
      });
      sumRow.font = { bold: true, color: { argb: "FF0F172A" } };
      sumRow.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFE2E8F0" } };
      sumRow.getCell(12).numFmt = Math.abs(sumQtyActive - Math.round(sumQtyActive)) > 0.001 ? "#,##0.##" : "#,##0";
      sumRow.getCell(15).numFmt = "#,##0";
    }

    // 2. Sheet Referensi: Daftar Akun
    const wsAkun = wb.addWorksheet("Daftar Akun", {
      views: [{ state: "frozen", ySplit: 1 }]
    });
    wsAkun.columns = [
      { header: "Nama Akun", key: "nama", width: 36 },
      { header: "Kategori", key: "kategori", width: 22 },
      { header: "No. Akun", key: "no_akun", width: 18 },
      { header: "Tipe Akun", key: "tipe_akun", width: 24 }
    ];
    const hdrAkun = wsAkun.getRow(1);
    hdrAkun.font = { bold: true, color: { argb: "FFFFFFFF" } };
    hdrAkun.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF0F172A" } };
    for (const rowArr of daftarAkunRowsMap.values()) {
      wsAkun.addRow(rowArr);
    }

    // 3. Sheet Petunjuk Pengisian
    const wsGuide = wb.addWorksheet("Petunjuk Pengisian");
    wsGuide.columns = [
      { header: "No", key: "no", width: 6 },
      { header: "Bagian / Kolom", key: "kolom", width: 28 },
      { header: "Penjelasan & Aturan Pengisian", key: "ket", width: 78 }
    ];
    wsGuide.getRow(1).font = { bold: true, color: { argb: "FFFFFFFF" } };
    wsGuide.getRow(1).fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF1D4ED8" } };
    const guideRows = [
      [1, "Sumber Konversi Lokal", `File ini dikonversi secara lokal dari "${parsedWorkbook ? parsedWorkbook.fileName : "data"}" pada ${new Date().toLocaleString("id-ID")}. Belum disimpan ke database.`],
      [2, "Cara Import ke Kuesioner", "Buka menu Kuesioner -> pilih Departemen, Proyek, & Pengisi -> klik 'Import dari Excel' -> pilih file .xlsx ini."],
      [3, "Nama Akun, No. Akun & Tipe Akun", "No. Akun & Tipe Akun otomatis mengikuti COA Master GL. Khusus 'Biaya Peralatan Kerja': Departemen SERVICE/PRODUKSI = Harga Pokok Penjualan; Dept lain = Beban."],
      [4, "Identitas Asset (Otomatis)", `Otomatis bernilai 'Asset' jika akun Biaya Peralatan Kerja atau Biaya Perlengkapan Kantor dengan Harga Satuan >= Rp ${fmtNum(threshold)} (Depresiasi ${depYears} tahun).`],
      [5, "Qty, Satuan & Pricing", "Qty & Satuan disesuaikan agar SUM(Qty) akurat, dan harga kosong dilengkapi dari History Input 2027, GL 2026, serta referensi pasar/internet."]
    ];
    guideRows.forEach(gr => wsGuide.addRow(gr));

    const arrayBuffer = await wb.xlsx.writeBuffer();
    return arrayBuffer;
  }

  async function downloadConvertedExcel() {
    try {
      const warnCount = convertedRows.filter(r => r.status === "warn").length;
      const buf = await buildConvertedKuesionerWorkbookBuffer();
      const blob = new Blob([buf], {
        type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
      });
      const deptSlug = (getTargetDeptValue() || getTargetAkunValue() || "Umum").replace(/[^a-zA-Z0-9_-]/g, "_").slice(0, 28);
      const dateStr = new Date().toISOString().slice(0, 10);
      const outName = `Hasil_Konversi_Budget_2027_${deptSlug}_${dateStr}.xlsx`;

      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = outName;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      setTimeout(() => URL.revokeObjectURL(url), 1500);

      if (warnCount > 0) {
        showToast(`Excel di-download (${outName}). Catatan: ${warnCount} baris masih berstatus Cek.`, "warn");
      } else {
        showToast(`Excel siap import berhasil di-download: ${outName}`, "success");
      }
    } catch (err) {
      showToast("Gagal membuat Excel: " + err.message, "error");
    }
  }

  // =====================================================
  // DRAG & DROP & STARTUP
  // =====================================================
  function setupDragAndDrop() {
    const zone = document.getElementById("convDropZone");
    if (!zone) return;
    ["dragenter", "dragover"].forEach(evName => {
      zone.addEventListener(evName, e => {
        e.preventDefault();
        e.stopPropagation();
        zone.classList.add("is-dragover");
      });
    });
    ["dragleave", "drop"].forEach(evName => {
      zone.addEventListener(evName, e => {
        e.preventDefault();
        e.stopPropagation();
        zone.classList.remove("is-dragover");
      });
    });
    zone.addEventListener("drop", e => {
      const f = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
      if (f) handleConverterFileSelect(f);
    });
  }

  // =====================================================
  // BACKUP ALL DATA (.JSON) & RESTORE DATA (.JSON) (Admin Role)
  // =====================================================
  let currentBackupRestoreTab = "backup";
  let parsedRestoreBackupPayload = null;

  function bukaModalBackupRestore(initialTab = "backup") {
    const modal = document.getElementById("modalBackupRestore");
    if (!modal) return;
    parsedRestoreBackupPayload = null;
    const fileInput = document.getElementById("inputRestoreJsonFile");
    if (fileInput) fileInput.value = "";
    const sumBox = document.getElementById("restoreFileSummaryBox");
    if (sumBox) { sumBox.style.display = "none"; sumBox.innerHTML = ""; }
    const pwInput = document.getElementById("inputBackupRestorePassword");
    if (pwInput) { pwInput.type = "password"; pwInput.value = ""; }
    const errEl = document.getElementById("errBackupRestore");
    if (errEl) errEl.textContent = "";

    switchBackupRestoreTab(initialTab === "restore" ? "restore" : "backup");
    modal.style.display = "block";
    modal.setAttribute("aria-hidden", "false");
    if (pwInput) setTimeout(() => { try { pwInput.focus(); } catch (_e) {} }, 40);
  }

  function tutupModalBackupRestore() {
    const modal = document.getElementById("modalBackupRestore");
    if (!modal) return;
    modal.style.display = "none";
    modal.setAttribute("aria-hidden", "true");
  }

  function switchBackupRestoreTab(tab) {
    currentBackupRestoreTab = tab === "restore" ? "restore" : "backup";
    const btnBackup = document.getElementById("tabBtnBackupMode");
    const btnRestore = document.getElementById("tabBtnRestoreMode");
    const panelBackup = document.getElementById("panelBackupInfo");
    const panelRestore = document.getElementById("panelRestoreInfo");
    const btnSubmit = document.getElementById("btnSubmitBackupRestore");
    const errEl = document.getElementById("errBackupRestore");
    if (errEl) errEl.textContent = "";

    if (btnBackup) btnBackup.classList.toggle("active", currentBackupRestoreTab === "backup");
    if (btnRestore) btnRestore.classList.toggle("active", currentBackupRestoreTab === "restore");
    if (panelBackup) panelBackup.style.display = currentBackupRestoreTab === "backup" ? "block" : "none";
    if (panelRestore) panelRestore.style.display = currentBackupRestoreTab === "restore" ? "block" : "none";
    if (btnSubmit) {
      btnSubmit.textContent = currentBackupRestoreTab === "backup"
        ? "💾 Download Backup (.json)"
        : "♻️ Konfirmasi & Restore Data";
      btnSubmit.className = currentBackupRestoreTab === "backup" ? "btn btn-primary" : "btn btn-amber";
    }
  }

  function toggleBackupRestorePasswordVisibility() {
    const inp = document.getElementById("inputBackupRestorePassword");
    if (!inp) return;
    inp.type = inp.type === "password" ? "text" : "password";
  }

  async function handleRestoreFilePreview(inputEl) {
    const file = inputEl && inputEl.files && inputEl.files[0];
    const sumBox = document.getElementById("restoreFileSummaryBox");
    const errEl = document.getElementById("errBackupRestore");
    if (errEl) errEl.textContent = "";
    parsedRestoreBackupPayload = null;
    if (!file) {
      if (sumBox) sumBox.style.display = "none";
      return;
    }
    try {
      const text = await file.text();
      const json = JSON.parse(text);
      const dataNode = (json && json.data && typeof json.data === "object") ? json.data : json;
      if (!dataNode || (!Array.isArray(dataNode.submissions) && !dataNode.settings)) {
        throw new Error("File JSON tidak berisi data backup Budget 2027 yang valid.");
      }
      parsedRestoreBackupPayload = json;
      const subCount = Array.isArray(dataNode.submissions) ? dataNode.submissions.length : 0;
      const deptCount = Array.isArray(dataNode.settings?.departemen) ? dataNode.settings.departemen.length : "-";
      const proyekCount = Array.isArray(dataNode.settings?.proyek) ? dataNode.settings.proyek.length : "-";
      const createdAt = json.created_at ? new Date(json.created_at).toLocaleString("id-ID") : "-";
      if (sumBox) {
        sumBox.style.display = "block";
        sumBox.innerHTML =
          `✅ <strong>File Backup Valid:</strong> ${escapeHtml(file.name)}<br>` +
          `&bull; Waktu Backup: <b>${escapeHtml(createdAt)}</b><br>` +
          `&bull; Isi Data: <b>${subCount}</b> Pengisian Kuesioner &bull; <b>${deptCount}</b> Departemen &bull; <b>${proyekCount}</b> Proyek`;
      }
    } catch (err) {
      if (sumBox) sumBox.style.display = "none";
      if (errEl) errEl.textContent = "❌ " + err.message;
    }
  }

  async function eksekusiBackupRestore() {
    const pwInput = document.getElementById("inputBackupRestorePassword");
    const errEl = document.getElementById("errBackupRestore");
    const btnSubmit = document.getElementById("btnSubmitBackupRestore");
    const password = pwInput ? String(pwInput.value || "") : "";

    if (errEl) errEl.textContent = "";

    if (currentBackupRestoreTab === "backup") {
      if (btnSubmit) btnSubmit.disabled = true;
      try {
        const resp = await fetch("/api/backup-all", {
          method: "POST",
          headers: { "Content-Type": "application/json" }
        });
        const res = await resp.json();
        if (!resp.ok || !res.ok) throw new Error(res.error || "Gagal mengambil data backup.");

        const jsonStr = JSON.stringify(res.backup, null, 2);
        const blob = new Blob([jsonStr], { type: "application/json;charset=utf-8" });
        const url = URL.createObjectURL(blob);
        const a = document.createElement("a");
        a.href = url;
        a.download = res.filename || `Backup_All_Data_Budget_2027_${new Date().toISOString().slice(0, 10)}.json`;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        setTimeout(() => URL.revokeObjectURL(url), 1500);

        tutupModalBackupRestore();
        showToast(`Backup berhasil di-download (${res.backup.summary.submissions_count} kuesioner).`, "success");
      } catch (err) {
        if (errEl) errEl.textContent = "❌ " + err.message;
      } finally {
        if (btnSubmit) btnSubmit.disabled = false;
      }
    } else {
      if (!parsedRestoreBackupPayload) {
        if (errEl) errEl.textContent = "❌ Pilih file backup (.json) yang valid terlebih dahulu.";
        return;
      }
      const modeSel = document.getElementById("selectRestoreDataMode");
      const mode = modeSel ? modeSel.value : "replace";
      if (btnSubmit) btnSubmit.disabled = true;
      try {
        const resp = await fetch("/api/restore-all", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            password,
            mode,
            backup: parsedRestoreBackupPayload
          })
        });
        const res = await resp.json();
        if (!resp.ok || !res.ok) throw new Error(res.error || "Gagal memulihkan data.");

        tutupModalBackupRestore();
        showToast(`Restore berhasil: ${res.restored_submissions} pengisian kuesioner telah dipulihkan!`, "success");
        await loadMasterReferences();
      } catch (err) {
        if (errEl) errEl.textContent = "❌ " + err.message;
      } finally {
        if (btnSubmit) btnSubmit.disabled = false;
      }
    }
  }

  if (typeof document !== "undefined") {
    document.addEventListener("DOMContentLoaded", () => {
      setupDragAndDrop();
      loadMasterReferences();
    });
  }

  if (typeof window !== "undefined") {
    window.handleConverterFileSelect = handleConverterFileSelect;
    window.loadContohFileDemo = loadContohFileDemo;
    window.resetConverterWorkspace = resetConverterWorkspace;
    window.onChangeConverterSheet = onChangeConverterSheet;
    window.onChangeHeaderRow = onChangeHeaderRow;
    window.onChangeTargetDept = onChangeTargetDept;
    window.onChangeTargetAkun = onChangeTargetAkun;
    window.onChangeFallbackAkun = onChangeFallbackAkun;
    window.onPriceSchemeChange = onPriceSchemeChange;
    window.triggerManualPriceLookup = triggerManualPriceLookup;
    window.autoDetectColumnMapping = autoDetectColumnMapping;
    window.onChangeColumnMapping = onChangeColumnMapping;
    window.onChangeSourceAccountMap = onChangeSourceAccountMap;
    window.onChangeRowAccount = onChangeRowAccount;
    window.onInlineEditRow = onInlineEditRow;
    window.recomputeConvertedRows = recomputeConvertedRows;
    window.setConvPreviewFilter = setConvPreviewFilter;
    window.renderPreviewTable = renderPreviewTable;
    window.goConverterPage = goConverterPage;
    window.downloadConvertedExcel = downloadConvertedExcel;
    window.bukaModalBackupRestore = bukaModalBackupRestore;
    window.tutupModalBackupRestore = tutupModalBackupRestore;
    window.switchBackupRestoreTab = switchBackupRestoreTab;
    window.toggleBackupRestorePasswordVisibility = toggleBackupRestorePasswordVisibility;
    window.handleRestoreFilePreview = handleRestoreFilePreview;
    window.eksekusiBackupRestore = eksekusiBackupRestore;
  }

  if (typeof module !== "undefined" && module.exports) {
    module.exports = {
      BULAN_VALID,
      STANDARD_SATUAN_LIST,
      parseCsvTextToRows,
      parseArrayBufferToWorkbook,
      scanBestHeaderRow,
      parseNumberFlexible,
      parseQtyAndUnitCell,
      resolveSatuanValue,
      normalizeBulanValue,
      matchAccountToMaster,
      findHistoryOrMarketReference,
      resolveAccountGl,
      getAssetIdentity,
      activateParsedWorkbook,
      recomputeConvertedRows,
      getConvertedRows: () => convertedRows,
      getSourceSummaryStats: () => sourceSummaryStats,
      buildConvertedKuesionerWorkbookBuffer,
      bukaModalBackupRestore,
      eksekusiBackupRestore,
      setTestMasterState(state) {
        if (state.masterAkunList) masterAkunList = state.masterAkunList;
        if (state.masterSettings) masterSettings = Object.assign({}, masterSettings, state.masterSettings);
        if (state.masterGl) masterGl = Object.assign({}, masterGl, state.masterGl);
        if (state.historyCatalog) historyCatalog = Object.assign({}, historyCatalog, state.historyCatalog);
        if (state.parsedWorkbook) parsedWorkbook = state.parsedWorkbook;
        if (state.convertedRows) convertedRows = state.convertedRows;
      }
    };
  }
})();
