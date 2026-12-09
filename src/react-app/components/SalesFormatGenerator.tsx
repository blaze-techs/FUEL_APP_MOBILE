import { useMemo, useState } from "react";
import { Clipboard, Download, FileText } from "lucide-react";

type Pump = {
  id?: string;
  name?: string;
  openingKsh?: number;
  closingKsh?: number;
  openingL?: number;
  closingL?: number;
  salesKsh?: number;
  salesL?: number;
};

type Expense = {
  desc?: string;
  name?: string;
  amount?: number;
};

type ShiftRecord = {
  pmsPumps?: Pump[];
  agoPumps?: Pump[];
  fuelPumpsByType?: Record<string, Pump[]>;
  pmsTankClosing?: number;
  agoTankClosing?: number;
};

type Props = {
  date: string;
  shift: string;
  pumpsByFuelType: Record<string, Pump[]>;
  fuelPrices: Record<string, number>;
  expenses: Expense[];
  till: number;
  petrolDeepstickClosing: number | null;
  dieselDeepstickClosing: number | null;
  previousShiftRecord?: ShiftRecord | null;
  previousShiftLabel: string;
  currencySymbol: string;
};

const money = (amount: number) =>
  Number(amount || 0).toLocaleString("en-KE", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });

const number = (amount: number) => Number(amount || 0).toFixed(2);

const numericValue = (input: unknown): number | null => {
  if (input === null || input === undefined || input === "") return null;
  const parsed = Number(input);
  return Number.isFinite(parsed) ? parsed : null;
};

// Cumulative counters and tank dips may legitimately be 0.00 (for example,
// a newly commissioned/reset meter). Treat only absent or non-numeric values
// as missing; negative values remain visible for backward-counter checks.
const readingValue = (input: unknown): number | null => {
  const parsed = numericValue(input);
  return parsed !== null && parsed >= 0 ? parsed : null;
};

const dateLabel = (iso: string) => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(iso)) return iso || "Date not set";
  const [year, month, day] = iso.split("-");
  const dayNumber = Number(day);
  const suffix =
    dayNumber % 100 >= 11 && dayNumber % 100 <= 13
      ? "th"
      : ({ 1: "st", 2: "nd", 3: "rd" } as Record<number, string>)[
          dayNumber % 10
        ] || "th";
  const monthName = new Date(
    Date.UTC(Number(year), Number(month) - 1, 1),
  ).toLocaleString("en", { month: "long", timeZone: "UTC" });
  return `${dayNumber}${suffix} ${monthName} ${year}`;
};

const signed = (amount: number) => `${amount >= 0 ? "+" : ""}${money(amount)}`;

const previousPumpsForFuel = (
  record: ShiftRecord | null | undefined,
  fuel: string,
) => {
  if (!record) return [];
  if (fuel === "petrol") return record.pmsPumps || [];
  if (fuel === "diesel") return record.agoPumps || [];
  return record.fuelPumpsByType?.[fuel] || [];
};

export default function SalesFormatGenerator(props: Props) {
  const [format, setFormat] = useState<"sales" | "pump" | "combined">(
    "combined",
  );

  const generated = useMemo(() => {
    const previous = props.previousShiftRecord;
    const fuels = Object.keys(props.pumpsByFuelType || {});
    const summaries = fuels.map((fuel) => {
      const currentRows = props.pumpsByFuelType[fuel] || [];
      const previousRows = previousPumpsForFuel(previous, fuel);
      const previousById = new Map(
        previousRows
          .filter((row) => row.id)
          .map((row) => [String(row.id), row]),
      );
      let fuelKsh = 0,
        fuelLitres = 0,
        verified = 0,
        continuous = 0;
      const lines = [
        `\n_${fuel.toUpperCase()} — ${currentRows.length} configured pump/nozzle meter(s)_`,
      ];
      for (const pump of currentRows) {
        const id = String(pump.id || "").trim();
        const prior = id ? previousById.get(id) : undefined;
        const topKsh = readingValue(pump.closingKsh),
          topLitres = readingValue(pump.closingL);
        const bottomKsh = readingValue(pump.openingKsh),
          bottomLitres = readingValue(pump.openingL);
        const priorKsh = readingValue(prior?.closingKsh),
          priorLitres = readingValue(prior?.closingL);
        const hasCurrent =
          topKsh !== null &&
          topLitres !== null &&
          bottomKsh !== null &&
          bottomLitres !== null;
        const hasPrevious = priorKsh !== null && priorLitres !== null;
        const complete =
          topKsh !== null &&
          topLitres !== null &&
          bottomKsh !== null &&
          bottomLitres !== null &&
          topKsh >= bottomKsh &&
          topLitres >= bottomLitres;
        if (complete) verified++;
        const kshDiff =
          hasPrevious && bottomKsh !== null ? bottomKsh - priorKsh : null;
        const litreDiff =
          hasPrevious && bottomLitres !== null
            ? bottomLitres - priorLitres
            : null;
        const continuity = !id
          ? "UNVERIFIED — meter has no stable ID"
          : !prior
            ? "UNVERIFIED — no matching meter ID in previous shift"
            : !hasCurrent || !hasPrevious
              ? "UNVERIFIED — previous/current reading missing"
              : kshDiff === 0 && litreDiff === 0
                ? "CONTINUOUS"
                : `DISCONTINUITY — Ksh difference ${money(kshDiff || 0)}; litres difference ${number(litreDiff || 0)}`;
        if (continuity === "CONTINUOUS") continuous++;
        const salesKsh =
          topKsh !== null && bottomKsh !== null ? topKsh - bottomKsh : null;
        const salesLitres =
          topLitres !== null && bottomLitres !== null
            ? topLitres - bottomLitres
            : null;
        const counterCheck =
          salesKsh === null || salesLitres === null
            ? "UNVERIFIED — missing counter"
            : salesKsh < 0 || salesLitres < 0
              ? "BACKWARD COUNTER — closing is below opening"
              : "OK";
        if (
          salesKsh !== null &&
          salesLitres !== null &&
          salesKsh >= 0 &&
          salesLitres >= 0
        ) {
          fuelKsh += salesKsh;
          fuelLitres += salesLitres;
        }
        const price = Number(props.fuelPrices[fuel] || 0);
        const priceCheck =
          salesLitres !== null && salesLitres > 0 && salesKsh !== null
            ? price > 0
              ? `${money(salesKsh / salesLitres)} per L; station price ${money(price)}${Math.abs(salesKsh / salesLitres - price) > 0.01 ? " — PRICE MISMATCH" : ""}`
              : "Station price unavailable"
            : "Not available";
        const meterName = String(
          pump.name || id || "(missing meter ID)",
        ).trim();
        const heading = /^pump\b/i.test(meterName)
          ? new RegExp(`\\b${fuel}\\s*import { useMemo, useState } from "react";
import { Clipboard, Download, FileText } from "lucide-react";

type Pump = {
  id?: string;
  name?: string;
  openingKsh?: number;
  closingKsh?: number;
  openingL?: number;
  closingL?: number;
  salesKsh?: number;
  salesL?: number;
};

type Expense = {
  desc?: string;
  name?: string;
  amount?: number;
};

type ShiftRecord = {
  pmsPumps?: Pump[];
  agoPumps?: Pump[];
  fuelPumpsByType?: Record<string, Pump[]>;
  pmsTankClosing?: number;
  agoTankClosing?: number;
};

type Props = {
  date: string;
  shift: string;
  pumpsByFuelType: Record<string, Pump[]>;
  fuelPrices: Record<string, number>;
  expenses: Expense[];
  till: number;
  petrolDeepstickClosing: number | null;
  dieselDeepstickClosing: number | null;
  previousShiftRecord?: ShiftRecord | null;
  previousShiftLabel: string;
  currencySymbol: string;
};

const money = (amount: number) =>
  Number(amount || 0).toLocaleString("en-KE", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });

const number = (amount: number) => Number(amount || 0).toFixed(2);

const numericValue = (input: unknown): number | null => {
  if (input === null || input === undefined || input === "") return null;
  const parsed = Number(input);
  return Number.isFinite(parsed) ? parsed : null;
};

// Cumulative counters and tank dips may legitimately be 0.00 (for example,
// a newly commissioned/reset meter). Treat only absent or non-numeric values
// as missing; negative values remain visible for backward-counter checks.
const readingValue = (input: unknown): number | null => {
  const parsed = numericValue(input);
  return parsed !== null && parsed >= 0 ? parsed : null;
};

const dateLabel = (iso: string) => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(iso)) return iso || "Date not set";
  const [year, month, day] = iso.split("-");
  const dayNumber = Number(day);
  const suffix =
    dayNumber % 100 >= 11 && dayNumber % 100 <= 13
      ? "th"
      : ({ 1: "st", 2: "nd", 3: "rd" } as Record<number, string>)[
          dayNumber % 10
        ] || "th";
  const monthName = new Date(
    Date.UTC(Number(year), Number(month) - 1, 1),
  ).toLocaleString("en", { month: "long", timeZone: "UTC" });
  return `${dayNumber}${suffix} ${monthName} ${year}`;
};

const signed = (amount: number) => `${amount >= 0 ? "+" : ""}${money(amount)}`;

const previousPumpsForFuel = (
  record: ShiftRecord | null | undefined,
  fuel: string,
) => {
  if (!record) return [];
  if (fuel === "petrol") return record.pmsPumps || [];
  if (fuel === "diesel") return record.agoPumps || [];
  return record.fuelPumpsByType?.[fuel] || [];
};

export default function SalesFormatGenerator(props: Props) {
  const [format, setFormat] = useState<"sales" | "pump" | "combined">(
    "combined",
  );

  const generated = useMemo(() => {
    const previous = props.previousShiftRecord;
    const fuels = Object.keys(props.pumpsByFuelType || {});
    const summaries = fuels.map((fuel) => {
      const currentRows = props.pumpsByFuelType[fuel] || [];
      const previousRows = previousPumpsForFuel(previous, fuel);
      const previousById = new Map(
        previousRows
          .filter((row) => row.id)
          .map((row) => [String(row.id), row]),
      );
      let fuelKsh = 0,
        fuelLitres = 0,
        verified = 0,
        continuous = 0;
      const lines = [
        `\n_${fuel.toUpperCase()} — ${currentRows.length} configured pump/nozzle meter(s)_`,
      ];
      for (const pump of currentRows) {
        const id = String(pump.id || "").trim();
        const prior = id ? previousById.get(id) : undefined;
        const topKsh = readingValue(pump.closingKsh),
          topLitres = readingValue(pump.closingL);
        const bottomKsh = readingValue(pump.openingKsh),
          bottomLitres = readingValue(pump.openingL);
        const priorKsh = readingValue(prior?.closingKsh),
          priorLitres = readingValue(prior?.closingL);
        const hasCurrent =
          topKsh !== null &&
          topLitres !== null &&
          bottomKsh !== null &&
          bottomLitres !== null;
        const hasPrevious = priorKsh !== null && priorLitres !== null;
        const complete =
          topKsh !== null &&
          topLitres !== null &&
          bottomKsh !== null &&
          bottomLitres !== null &&
          topKsh >= bottomKsh &&
          topLitres >= bottomLitres;
        if (complete) verified++;
        const kshDiff =
          hasPrevious && bottomKsh !== null ? bottomKsh - priorKsh : null;
        const litreDiff =
          hasPrevious && bottomLitres !== null
            ? bottomLitres - priorLitres
            : null;
        const continuity = !id
          ? "UNVERIFIED — meter has no stable ID"
          : !prior
            ? "UNVERIFIED — no matching meter ID in previous shift"
            : !hasCurrent || !hasPrevious
              ? "UNVERIFIED — previous/current reading missing"
              : kshDiff === 0 && litreDiff === 0
                ? "CONTINUOUS"
                : `DISCONTINUITY — Ksh difference ${money(kshDiff || 0)}; litres difference ${number(litreDiff || 0)}`;
        if (continuity === "CONTINUOUS") continuous++;
        const salesKsh =
          topKsh !== null && bottomKsh !== null ? topKsh - bottomKsh : null;
        const salesLitres =
          topLitres !== null && bottomLitres !== null
            ? topLitres - bottomLitres
            : null;
        const counterCheck =
          salesKsh === null || salesLitres === null
            ? "UNVERIFIED — missing counter"
            : salesKsh < 0 || salesLitres < 0
              ? "BACKWARD COUNTER — closing is below opening"
              : "OK";
        if (
          salesKsh !== null &&
          salesLitres !== null &&
          salesKsh >= 0 &&
          salesLitres >= 0
        ) {
          fuelKsh += salesKsh;
          fuelLitres += salesLitres;
        }
        const price = Number(props.fuelPrices[fuel] || 0);
        const priceCheck =
          salesLitres !== null && salesLitres > 0 && salesKsh !== null
            ? price > 0
              ? `${money(salesKsh / salesLitres)} per L; station price ${money(price)}${Math.abs(salesKsh / salesLitres - price) > 0.01 ? " — PRICE MISMATCH" : ""}`
              : "Station price unavailable"
            : "Not available";
        const meterName = String(
          pump.name || id || "(missing meter ID)",
        ).trim();
, "i").test(meterName)
            ? meterName
            : `${meterName} ${fuel}`
          : `Pump ${meterName} ${fuel}`;
        lines.push(
          `\n_${heading}_`,
          `${topKsh === null ? "MISSING" : money(topKsh)} - ${topLitres === null ? "MISSING" : number(topLitres)}`,
          `${bottomKsh === null ? "MISSING" : money(bottomKsh)} - ${bottomLitres === null ? "MISSING" : number(bottomLitres)}`,
          `=> ${salesKsh === null ? "UNVERIFIED" : money(salesKsh)} Ksh - ${salesLitres === null ? "UNVERIFIED" : number(salesLitres)} Litres`,
          `- Counter check - ${counterCheck}`,
          `- Continuity - ${continuity}`,
          `- Price check - ${priceCheck}`,
        );
      }
      for (const row of previousRows.filter(
        (row) =>
          row.id &&
          !currentRows.some((pump) => String(pump.id || "") === String(row.id)),
      ))
        lines.push(
          `\n_Meter ${row.id}_ — present in previous shift but absent from current station meter list; verify removal/inactivity.`,
        );
      return {
        fuel,
        fuelKsh,
        fuelLitres,
        verified,
        continuous,
        configured: currentRows.length,
        lines,
      };
    });
    const totalSales = summaries.reduce((sum, row) => sum + row.fuelKsh, 0);
    const totalLitres = summaries.reduce((sum, row) => sum + row.fuelLitres, 0);
    const configured = summaries.reduce((sum, row) => sum + row.configured, 0);
    const verified = summaries.reduce((sum, row) => sum + row.verified, 0);
    const totalExpenses = props.expenses.reduce(
      (sum, expense) => sum + (numericValue(expense.amount) ?? 0),
      0,
    );
    const cash = totalSales - Number(props.till || 0) - totalExpenses;
    const allVerified = configured > 0 && verified === configured;
    const previousPetrolDip = readingValue(previous?.pmsTankClosing);
    const previousDieselDip = readingValue(previous?.agoTankClosing);
    const currentPetrolDip = readingValue(props.petrolDeepstickClosing);
    const currentDieselDip = readingValue(props.dieselDeepstickClosing);
    const petrolDipSold =
      previousPetrolDip === null || currentPetrolDip === null
        ? null
        : previousPetrolDip - currentPetrolDip;
    const dieselDipSold =
      previousDieselDip === null || currentDieselDip === null
        ? null
        : previousDieselDip - currentDieselDip;
    const petrolSummary = summaries.find((row) => row.fuel === "petrol");
    const dieselSummary = summaries.find((row) => row.fuel === "diesel");
    const petrolVariance =
      petrolDipSold === null || !petrolSummary
        ? null
        : petrolSummary.fuelLitres - petrolDipSold;
    const dieselVariance =
      dieselDipSold === null || !dieselSummary
        ? null
        : dieselSummary.fuelLitres - dieselDipSold;
    const varianceStatus = (value: number | null) =>
      value === null
        ? "UNVERIFIED"
        : Math.abs(value) <= 20
          ? "GOOD"
          : value > 20
            ? "HIGH"
            : "LOW / NEGATIVE";
    const pumpLines = summaries.flatMap((row) => [
      `\n_${row.fuel.toUpperCase()} — ${row.verified}/${row.configured} meter readings verified_`,
      ...row.lines,
    ]);
    const salesLines = [
      `${dateLabel(props.date)} ${props.shift}`,
      "",
      `Petrol: ${currentPetrolDip === null ? "UNAVAILABLE" : number(currentPetrolDip)}`,
      `Diesel: ${currentDieselDip === null ? "UNAVAILABLE" : number(currentDieselDip)}`,
      "",
      `${allVerified ? "Total sales" : "Total sales (PARTIAL — verify pump readings)"} - ${money(totalSales)}`,
      `Till - ${money(props.till)}`,
      ...props.expenses.map(
        (expense) =>
          `${expense.desc || expense.name || "Unlabelled expense"} - ${money(Number(expense.amount || 0))}`,
      ),
      "",
      `${allVerified ? "Cash" : "Cash (PARTIAL — verify pump readings)"} - ${money(cash)}`,
    ];
    const pumpText = [
      `${dateLabel(props.date)} ${props.shift}`,
      ...pumpLines,
      "",
      `CONFIGURED METERS VERIFIED: ${verified}/${configured}`,
    ].join("\n");
    const financialLines = [
      "",
      "---",
      "",
      `${allVerified ? "Total sales" : "Total sales (PARTIAL — verify pump readings)"} - ${money(totalSales)}`,
      "",
      ...props.expenses.map(
        (expense) =>
          `${expense.desc || expense.name || "Unlabelled expense"} - ${money(Number(expense.amount || 0))}`,
      ),
      `Till - ${money(props.till)}`,
      "",
      `${allVerified ? "Cash" : "Cash (PARTIAL — verify pump readings)"} - ${money(cash)}`,
      "",
      "---",
      "",
      "Totals",
      "",
      `- _Petrol Total - ${money(petrolSummary?.fuelKsh || 0)} Ksh - ${number(petrolSummary?.fuelLitres || 0)} Litres_`,
      `- _Diesel Total - ${money(dieselSummary?.fuelKsh || 0)} Ksh - ${number(dieselSummary?.fuelLitres || 0)} Litres_`,
      `- _Grand Total - ${money(totalSales)} Ksh - ${number(totalLitres)} Litres_`,
      "",
      "_DEEPSTICK VERIFICATION_",
      "",
      `Previous - ${props.previousShiftLabel}:`,
      `- Petrol - ${previousPetrolDip === null ? "UNAVAILABLE" : number(previousPetrolDip)}`,
      `- Diesel - ${previousDieselDip === null ? "UNAVAILABLE" : number(previousDieselDip)}`,
      "",
      `Current - ${dateLabel(props.date)} ${props.shift} Closing:`,
      `- Petrol - ${currentPetrolDip === null ? "UNAVAILABLE" : number(currentPetrolDip)}`,
      `- Diesel - ${currentDieselDip === null ? "UNAVAILABLE" : number(currentDieselDip)}`,
      "",
      "_Dipstick Litres Sold:_",
      `- _Petrol - ${previousPetrolDip === null || currentPetrolDip === null ? "UNVERIFIED" : `${number(previousPetrolDip)} - ${number(currentPetrolDip)} = ${number(petrolDipSold!)} Litres`}_`,
      `- _Diesel - ${previousDieselDip === null || currentDieselDip === null ? "UNVERIFIED" : `${number(previousDieselDip)} - ${number(currentDieselDip)} = ${number(dieselDipSold!)} Litres`}_`,
      "",
      "Counter Check - Pump vs Dipstick",
      "",
      `- _Petrol - Pump ${number(petrolSummary?.fuelLitres || 0)} - Dipstick ${petrolDipSold === null ? "UNVERIFIED" : number(petrolDipSold)} = ${petrolVariance === null ? "UNVERIFIED" : signed(petrolVariance)} Variance ${varianceStatus(petrolVariance)}_`,
      `- _Diesel - Pump ${number(dieselSummary?.fuelLitres || 0)} - Dipstick ${dieselDipSold === null ? "UNVERIFIED" : number(dieselDipSold)} = ${dieselVariance === null ? "UNVERIFIED" : signed(dieselVariance)} Variance ${varianceStatus(dieselVariance)}_`,
      ...(previousPetrolDip !== null &&
      currentPetrolDip !== null &&
      currentPetrolDip > previousPetrolDip
        ? [
            "WARNING: Petrol current deepstick is higher than the previous closing level.",
          ]
        : []),
      ...(previousDieselDip !== null &&
      currentDieselDip !== null &&
      currentDieselDip > previousDieselDip
        ? [
            "WARNING: Diesel current deepstick is higher than the previous closing level.",
          ]
        : []),
    ];
    const salesText = salesLines.join("\n");
    return {
      salesText,
      pumpText,
      combinedText: [
        `${dateLabel(props.date)} ${props.shift}`,
        ...pumpLines,
        ...financialLines,
      ].join("\n"),
    };
  }, [props]);

  const output =
    format === "sales"
      ? generated.salesText
      : format === "pump"
        ? generated.pumpText
        : generated.combinedText;

  const copy = async () => {
    await navigator.clipboard.writeText(output);
  };

  const shareToWhatsApp = () => {
    const url = `https://wa.me/?text=${encodeURIComponent(output)}`;
    window.open(url, "_blank", "noopener,noreferrer");
  };

  const download = () => {
    const blob = new Blob([output], { type: "text/plain;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = `FuelPro-${format}-${props.date}-${props.shift}.txt`;
    anchor.click();
    URL.revokeObjectURL(url);
  };

  return (
    <section className="card space-y-3" data-section="sales-format-generator">
      <div className="flex items-center gap-2">
        <FileText size={20} className="text-amber-500" />
        <div>
          <h3 className="text-lg font-bold">Generate Shift Formats</h3>
          <p className="text-xs text-gray-500">
            Generate from reviewed photo extraction or the current shift form
            for {dateLabel(props.date)} — {props.shift} Shift. Slot numbering
            follows fuel arrays, not a verified physical nozzle map.
          </p>
        </div>
      </div>

      <div className="flex flex-wrap gap-2">
        {(["sales", "pump", "combined"] as const).map((key) => (
          <button
            key={key}
            type="button"
            onClick={() => setFormat(key)}
            className={`rounded-lg border px-3 py-2 text-sm font-medium ${
              format === key
                ? "border-amber-500 bg-amber-50 text-amber-800"
                : "border-gray-300 dark:border-gray-600"
            }`}
          >
            {key === "sales"
              ? "Sales Format"
              : key === "pump"
                ? "Pump Reading Format"
                : "Combined Format"}
          </button>
        ))}
        <button
          type="button"
          onClick={() => void copy()}
          className="btn btn-outline"
        >
          <Clipboard size={15} /> Copy
        </button>
        <button
          type="button"
          onClick={shareToWhatsApp}
          className="btn btn-outline"
        >
          <Clipboard size={15} /> Share to WhatsApp
        </button>
        <button type="button" onClick={download} className="btn btn-primary">
          <Download size={15} /> Download TXT
        </button>
      </div>

      <p className="rounded-lg bg-amber-50 p-3 text-xs text-amber-800">
        Physical nozzle numbering is not yet linked to a verified station
        layout. Treat the numbered entries as logical pump slots until the
        station mapping is confirmed.
      </p>

      {!props.previousShiftRecord && (
        <p className="rounded-lg bg-amber-50 p-3 text-xs text-amber-800">
          Continuity is UNVERIFIED because the immediately preceding shift
          record is unavailable. Save or restore that shift before treating any
          nozzle as continuous.
        </p>
      )}

      <textarea
        readOnly
        value={output}
        rows={Math.min(28, Math.max(12, output.split("\n").length))}
        className="w-full rounded-lg border border-gray-300 bg-white p-3 font-mono text-xs leading-5 text-gray-900 dark:border-gray-700 dark:bg-gray-950 dark:text-gray-100"
        aria-label="Generated shift format"
      />
    </section>
  );
}
