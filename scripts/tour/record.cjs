/**
 * Records the videos of the tutorial from the steps in
 * src/react-app/lib/tutorial/chapters.ts, with an invented station.
 *
 *   npm run build:static          (with VITE_SUPABASE_URL=https://mock.supabase.co)
 *   npx vite preview --port 5000
 *   node scripts/tour/record.cjs [chapter...]
 *
 * Needs playwright and ffmpeg. Writes public/tour/<id>-<wide|phone>.mp4 and
 * .jpg, and cues.json with the second at which each step begins.
 */
const fs = require("fs");
const path = require("path");
const { execFileSync } = require("child_process");
const root = path.join(__dirname, "../..");
const { start, go, UID, SID } = require("./mock.cjs");
const out = path.join(root, "public/tour");
const tmp = fs.mkdtempSync(path.join(require("os").tmpdir(), "tour-"));
execFileSync(path.join(root, "node_modules/.bin/esbuild"), [
  path.join(root, "src/react-app/lib/tutorial/chapters.ts"),
  "--format=cjs",
  `--outfile=${tmp}/chapters.cjs`,
  "--log-level=error",
]);
const { CHAPTERS, findOnScreen, partOf } = require(`${tmp}/chapters.cjs`);

/* ---- an invented station ---- */
const day = (d) => {
  const x = new Date();
  x.setDate(x.getDate() - d);
  return x.toLocaleDateString("sv");
};
const iso = (d, h = 10) =>
  new Date(`${day(d)}T${String(h).padStart(2, "0")}:05:00+03:00`).toISOString();
const P = 229.9;
const D = 231.1;
const pump = (id, name, open, litres, price) => ({
  id,
  name,
  openingL: open,
  closingL: open + litres,
  salesL: litres,
  openingKsh: Math.round(open * price),
  closingKsh: Math.round((open + litres) * price),
  salesKsh: Math.round(litres * price),
});
const sold = [
  420, 510, 380, 610, 560, 700, 640, 450, 530, 590, 480, 660, 720, 610,
];
const shifts = {};
sold.forEach((l, i) => {
  const fuelPumpsByType = {
    petrol: [
      pump("p1", "Nozzle 1", 1000 + i * 700, l, P),
      pump("p2", "Nozzle 2", 800 + i * 500, Math.round(l * 0.7), P),
    ],
    diesel: [pump("d1", "Nozzle 3", 2000 + i * 600, Math.round(l * 0.8), D)],
  };
  shifts[`${day(i)}_Day`] = {
    date: day(i),
    shift: "Day",
    fuelPumpsByType,
    pmsPumps: fuelPumpsByType.petrol,
    agoPumps: fuelPumpsByType.diesel,
    expenses: [{ desc: "Generator fuel", amount: 1500 }],
    tillPayment: Math.round(l * 190),
    pmsPrice: P,
    agoPrice: D,
    fuelPricesByType: { petrol: P, diesel: D },
    fuelTankValuesByType: {
      petrol: { opening: 14000 - i * 200, closing: 13200 - i * 200 },
      diesel: { opening: 11000, closing: 10400 },
    },
  };
});
const names = ["Peter Ekai", "Mary Akal", "John Lomuria", "Grace Nakiru"];
const fuel = (id, code, name, price, cost) => ({
  id,
  code,
  name,
  localName: name,
  price,
  costPrice: cost,
  taxRate: 0,
  levyRate: 0,
  color: "",
  icon: "",
  pumpCount: 2,
  active: true,
  description: "",
  source: "auto",
});
const kv = {
  fuel_types_config: [
    fuel("pms", "PMS", "Super Petrol", P, 212),
    fuel("ago", "AGO", "Diesel", D, 214),
  ],
  pricing_mode: "auto",
  pricing_town: "Lodwar",
  pos_transactions: [0, 0, 1].map((d, i) => ({
    id: `s${i}`,
    items: [
      {
        id: `i${i}`,
        name: "Diesel",
        quantity: 1,
        unitPrice: 20 * D,
        total: 20 * D,
        fuelType: "Diesel",
        litres: 20,
      },
    ],
    total: 20 * D,
    paymentMethod: ["mpesa", "cash", "mpesa"][i],
    customerName: ["Lake Transport", "", "Desert Tours"][i],
    timestamp: iso(d, 8 + i),
    receiptNumber: `R${i + 1}`,
    invoiceNumber: `R${i + 1}`,
  })),
  credit_accounts: [
    {
      id: "a1",
      customerName: "Lake Transport",
      phone: "0700000001",
      vehicleReg: "KAA 001A",
      creditLimit: 200000,
      balanceUsed: 64500,
      status: "active",
      paymentTerms: 30,
      lastPayment: day(9),
      totalPayments: 90000,
      totalPurchases: 154500,
      createdDate: day(120),
    },
    {
      id: "a2",
      customerName: "Desert Tours",
      phone: "0700000002",
      vehicleReg: "KBB 002B",
      creditLimit: 100000,
      balanceUsed: 18200,
      status: "active",
      paymentTerms: 14,
      lastPayment: day(3),
      totalPayments: 40000,
      totalPurchases: 58200,
      createdDate: day(80),
    },
  ],
  credit_transactions: [
    {
      id: "t1",
      accountId: "a1",
      type: "purchase",
      amount: 154500,
      description: "Diesel",
      date: iso(20),
      recordedBy: "Station",
    },
    {
      id: "t2",
      accountId: "a1",
      type: "payment",
      amount: 90000,
      description: "M-PESA",
      date: iso(9),
      recordedBy: "Station",
    },
    {
      id: "t3",
      accountId: "a2",
      type: "purchase",
      amount: 18200,
      description: "Petrol",
      date: iso(5),
      recordedBy: "Station",
    },
  ],
  expenses_data: [
    {
      id: "e1",
      date: day(0),
      category: "maintenance",
      description: "Nozzle repair",
      amount: 3000,
      paymentMethod: "cash",
      status: "approved",
      stationId: SID,
      createdAt: iso(0),
    },
    {
      id: "e2",
      date: day(2),
      category: "supplies",
      description: "Receipt paper",
      amount: 850,
      paymentMethod: "mpesa",
      status: "approved",
      stationId: SID,
      createdAt: iso(2),
    },
  ],
  shift_employees: names.map((name, i) => ({
    id: `w${i}`,
    name,
    phone: `070000001${i}`,
    role: i ? "Attendant" : "Cashier",
    hourlyRate: 0,
    status: "active",
    joinDate: day(200),
  })),
  shift_data: [
    ...names.map((employeeName, i) => ({
      id: `n${i}`,
      employeeName,
      role: "Attendant",
      date: day(0),
      startTime: i < 2 ? "06:00" : "18:00",
      endTime: i < 2 ? "18:00" : "06:00",
      shiftType: i < 2 ? "day" : "night",
      pumpAssigned: `Nozzle ${i + 1}`,
      status: i < 1 ? "active" : "scheduled",
      ...(i < 1 && { checkIn: iso(0, 6) }),
      notes: "",
    })),
    ...[1, 2, 3]
      .flatMap((d) =>
        names.map((employeeName, i) => ({
          id: `p${d}${i}`,
          employeeName,
          role: "Attendant",
          date: day(-d),
          startTime: "06:00",
          endTime: "18:00",
          shiftType: "day",
          pumpAssigned: "",
          status: (i + d) % 2 ? "scheduled" : "cancelled",
          notes: "",
        })),
      )
      .filter((s) => s.status === "scheduled"),
  ],
  leave_requests_data: [
    {
      id: "l1",
      employeeName: names[1],
      employeeId: "w1",
      typeId: "lt_law_0",
      typeName: "Annual leave",
      startDate: day(-10),
      endDate: day(-13),
      days: 4,
      reason: "Family",
      status: "pending",
      createdAt: iso(1),
      stationId: SID,
    },
  ],
  tank_monitor_readings: [
    {
      id: "r1",
      fuelType: "petrol",
      label: "Petrol",
      date: iso(0, 7),
      measuredLevel: 13150,
      expectedLevel: 13200,
      variance: -50,
      variancePct: -0.38,
      status: "ok",
    },
  ],
  loyalty_customers: [],
  name_links: [],
  alert_prefs: { off: ["names", "compliance", "shift"] },
};
const compact = {
  salesHistory: shifts,
  fuelPumpsByType: shifts[`${day(0)}_Day`].fuelPumpsByType,
  pmsPrice: P,
  agoPrice: D,
  offloadingRecords: [
    {
      id: "o1",
      date: day(4),
      time: "10:00",
      truckReg: "KCC 300C",
      truckNumber: "KCC 300C",
      driverName: "Driver",
      fuelType: "Diesel",
      quantity: 10000,
      rate: 214,
      totalAmount: 2140000,
      supplier: "Fuel Supplier",
      invoiceNo: "D-10",
    },
  ],
  invoices: {
    "INV-12": {
      customer: {
        name: "Lake Transport",
        address: "Lodwar",
        phone: "0700000001",
      },
      date: day(2),
      items: [{ id: "1", description: "Diesel", quantity: 100, rate: D }],
      totalAmount: 23110,
      status: "unpaid",
      currency: "KES",
      createdAt: iso(2),
    },
  },
  clients: {},
  fuelTankValuesByType: {
    petrol: { opening: 14000, closing: 13150 },
    diesel: { opening: 11000, closing: 10400 },
  },
  companyData: {
    name: "Sunrise Station",
    contacts: "0700000000",
    email: "station@example.test",
    kraPin: "",
    physicalAddress: "Lodwar",
  },
};
const rows = () => {
  const at = new Date().toISOString();
  const row = (key, data) => ({
    id: `${key}__${UID}__${SID}`,
    owner_id: UID,
    station_id: SID,
    collection: "fuel_data",
    data,
    version: 1,
    updated_at: at,
  });
  return [
    ...Object.entries(kv).map(([k, v]) => row(k, v)),
    row(`user_${UID}_${SID}_compact`, compact),
  ];
};

/* ---- the hand that the video shows ---- */
const hand = () => {
  const el = document.createElement("div");
  el.id = "tour-hand";
  el.innerHTML =
    '<svg width="34" height="34" viewBox="0 0 24 24" fill="#fbbf24" stroke="#0f172a" stroke-width="1.5" stroke-linejoin="round"><path d="M4 3l7 17 2.5-7L20 10.5z"/></svg>';
  el.style.cssText =
    "position:fixed;left:0;top:0;z-index:2147483647;pointer-events:none;transition:transform .9s cubic-bezier(.3,.7,.2,1);transform:translate(60vw,70vh)";
  const box = document.createElement("div");
  box.id = "tour-box";
  box.style.cssText =
    "position:fixed;z-index:2147483646;pointer-events:none;border:3px solid #fbbf24;border-radius:12px;opacity:0;transition:all .6s ease;box-shadow:0 0 0 200vmax rgb(0 0 0 / .28)";
  const css = document.createElement("style");
  css.textContent =
    "@keyframes tourPing{from{transform:scale(.3);opacity:1}to{transform:scale(2.2);opacity:0}}.tour-ping{position:fixed;width:34px;height:34px;border:4px solid #fbbf24;border-radius:99px;z-index:2147483647;pointer-events:none;animation:tourPing .8s ease-out both}";
  document.body.append(css, box, el);
};
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

async function record(shape, chapters, cues) {
  const phone = shape === "phone";
  const size = phone
    ? { width: 390, height: 700 }
    : { width: 1120, height: 640 };
  const h = await start({
    viewport: size,
    mobile: phone,
    db: { app_kv: rows() },
    station: {
      name: "Sunrise Station",
      phone: "0700000000",
      email: "station@example.test",
    },
    context: { recordVideo: { dir: tmp, size } },
    ls: {
      fuelpro_onboarding_complete: "true",
      fuelpro_first_login_done: "true",
    },
  });
  const { p, b, ctx, born } = h;
  await wait(9000);
  await p.evaluate(hand);
  await p.evaluate(
    `window.tourFind=${findOnScreen.toString()};window.tourPart=${partOf.toString()}`,
  );
  const parts = [];
  const missing = [];
  for (const c of chapters) {
    const at = [];
    await go(p, c.steps[0].tab);
    await p.evaluate(() => {
      document.getElementById("tour-box").style.opacity = 0;
    });
    await wait(1800);
    const from = Date.now();
    let lastScreen = "";
    for (const s of c.steps) {
      at.push((Date.now() - from) / 1000);
      const began = Date.now();
      const screen = `${s.tab}/${s.sub || ""}`;
      if (screen !== lastScreen) {
        await p.evaluate(() => {
          document.getElementById("tour-box").style.opacity = 0;
        });
        await go(p, s.tab);
        await wait(700);
        if (s.sub)
          await p.evaluate(
            ([tab, subTab]) =>
              window.dispatchEvent(
                new CustomEvent("tabPayload", {
                  detail: { tab, payload: { subTab } },
                }),
              ),
            [s.tab, s.sub],
          );
        await wait(900);
        lastScreen = screen;
      }
      const spot = await p.evaluate(async (find) => {
        const named = window.tourFind(
          find,
          document.querySelector("main") || document.body,
        );
        const el = named && window.tourPart(named, innerHeight);
        if (!el) return null;
        el.scrollIntoView({ block: "center", behavior: "smooth" });
        await new Promise((r) => setTimeout(r, 750));
        const r = el.getBoundingClientRect();
        const box = document.getElementById("tour-box");
        Object.assign(box.style, {
          left: `${r.left - 8}px`,
          top: `${r.top - 8}px`,
          width: `${r.width + 10}px`,
          height: `${r.height + 10}px`,
          opacity: 1,
        });
        const x = Math.min(
          innerWidth - 40,
          r.left + Math.min(r.width * 0.6, 160),
        );
        const y = r.top + Math.min(r.height * 0.6, 40);
        document.getElementById("tour-hand").style.transform =
          `translate(${x}px,${y}px)`;
        await new Promise((r) => setTimeout(r, 950));
        const ping = document.createElement("div");
        ping.className = "tour-ping";
        ping.style.left = `${x - 14}px`;
        ping.style.top = `${y - 14}px`;
        document.body.append(ping);
        setTimeout(() => ping.remove(), 900);
        return true;
      }, s.find);
      if (!spot) missing.push(`${c.id}: ${s.find}`);
      for (const a of s.act || []) {
        // The menus have buttons with the same words: the exact one first.
        const exact = p.getByRole("button", { name: a.press, exact: true });
        const inside = p.locator("input,textarea,select");
        const field = (
          a.press
            ? (await exact.count())
              ? exact
              : p.getByRole("button", { name: a.press })
            : p.getByLabel(a.in).and(inside).or(p.getByPlaceholder(a.in))
        )
          .locator("visible=true")
          .first();
        try {
          const at = await field.boundingBox({ timeout: 2500 });
          await p.evaluate(
            ([x, y]) => {
              document.getElementById("tour-hand").style.transform =
                `translate(${x}px,${y}px)`;
            },
            [at.x + Math.min(at.width * 0.5, 120), at.y + at.height * 0.5],
          );
          await wait(900);
          if (a.press) await field.click({ timeout: 2500 });
          else if ((await field.evaluate((e) => e.tagName)) === "SELECT")
            await field.selectOption({ label: a.type });
          else await field.pressSequentially(a.type, { delay: 70 });
          await wait(500);
        } catch (e) {
          missing.push(
            `${c.id}: ${a.press || a.in} (${e.message.slice(0, 60)})`,
          );
        }
      }
      // Long enough to read: about two and a half words a second.
      const need = 1500 + (s.say.split(/\s+/).length / 2.5) * 1000;
      await wait(Math.max(1200, need - (Date.now() - began)));
    }
    parts.push({
      id: c.id,
      from: (from - born) / 1000,
      length: (Date.now() - from) / 1000,
      at,
    });
  }
  const video = p.video();
  await ctx.close();
  const file = await video.path();
  await b.close();
  for (const x of parts) {
    const name = path.join(out, `${x.id}-${shape}`);
    execFileSync("ffmpeg", [
      "-y",
      "-loglevel",
      "error",
      "-ss",
      x.from.toFixed(2),
      "-i",
      file,
      "-t",
      x.length.toFixed(2),
      "-an",
      "-r",
      "15",
      "-c:v",
      "libx264",
      "-preset",
      "veryslow",
      "-crf",
      "31",
      "-pix_fmt",
      "yuv420p",
      "-movflags",
      "+faststart",
      `${name}.mp4`,
    ]);
    execFileSync("ffmpeg", [
      "-y",
      "-loglevel",
      "error",
      "-ss",
      Math.min(x.length - 0.5, (x.at[1] || x.length) - 0.3).toFixed(2),
      "-i",
      `${name}.mp4`,
      "-frames:v",
      "1",
      "-vf",
      "scale=640:-2",
      "-q:v",
      "6",
      `${name}.jpg`,
    ]);
    (cues[x.id] ||= {})[shape] = {
      length: Math.round(x.length * 10) / 10,
      at: x.at.map((n) => Math.round(n * 10) / 10),
    };
  }
  if (missing.length) console.log(shape, "not found:", missing);
}

(async () => {
  fs.mkdirSync(out, { recursive: true });
  const only = process.argv.slice(2);
  const chapters = CHAPTERS.filter((c) => !only.length || only.includes(c.id));
  const file = path.join(out, "cues.json");
  const cues = fs.existsSync(file)
    ? JSON.parse(fs.readFileSync(file, "utf8"))
    : {};
  for (const shape of ["wide", "phone"]) await record(shape, chapters, cues);
  fs.writeFileSync(file, `${JSON.stringify(cues)}\n`);
  fs.rmSync(tmp, { recursive: true, force: true });
})();
