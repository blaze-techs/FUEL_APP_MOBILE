import { useMemo, useState } from "react";
import { Clipboard, Download, FileText } from "lucide-react";

type Pump = {
  id?: string;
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
  pmsTankClosing?: number;
  agoTankClosing?: number;
};

type Props = {
  date: string;
  shift: string;
  petrolPumps: Pump[];
  dieselPumps: Pump[];
  expenses: Expense[];
  till: number;
  petrolPrice: number;
  dieselPrice: number;
  petrolDeepstickClosing: number | null;
  dieselDeepstickClosing: number | null;
  previousShiftRecord?: ShiftRecord | null;
  previousShiftLabel: string;
  currencySymbol: string;
};

type Nozzle = {
  no: number;
  fuel: "PETROL" | "DIESEL";
  current?: Pump;
  previous?: Pump;
  price: number;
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
  const monthName = new Date(
    Date.UTC(Number(year), Number(month) - 1, 1),
  ).toLocaleString("en", { month: "long", timeZone: "UTC" });
  return `${Number(day)} ${monthName} ${year}`;
};

const matchPreviousPump = (
  previousRows: Pump[] | undefined,
  current: Pump | undefined,
  index: number,
) =>
  previousRows?.find((row) => row.id && current?.id && row.id === current.id) ??
  previousRows?.[index];

export default function SalesFormatGenerator(props: Props) {
  const [format, setFormat] = useState<"sales" | "pump" | "combined">(
    "combined",
  );

  const generated = useMemo(() => {
    const previous = props.previousShiftRecord;
    const nozzleSpecs: Nozzle[] = [
      {
        no: 1,
        fuel: "PETROL",
        current: props.petrolPumps[0],
        previous: matchPreviousPump(
          previous?.pmsPumps,
          props.petrolPumps[0],
          0,
        ),
        price: props.petrolPrice,
      },
      {
        no: 2,
        fuel: "DIESEL",
        current: props.dieselPumps[0],
        previous: matchPreviousPump(
          previous?.agoPumps,
          props.dieselPumps[0],
          0,
        ),
        price: props.dieselPrice,
      },
      {
        no: 3,
        fuel: "DIESEL",
        current: props.dieselPumps[1],
        previous: matchPreviousPump(
          previous?.agoPumps,
          props.dieselPumps[1],
          1,
        ),
        price: props.dieselPrice,
      },
      {
        no: 4,
        fuel: "PETROL",
        current: props.petrolPumps[1],
        previous: matchPreviousPump(
          previous?.pmsPumps,
          props.petrolPumps[1],
          1,
        ),
        price: props.petrolPrice,
      },
      {
        no: 5,
        fuel: "DIESEL",
        current: props.dieselPumps[2],
        previous: matchPreviousPump(
          previous?.agoPumps,
          props.dieselPumps[2],
          2,
        ),
        price: props.dieselPrice,
      },
      {
        no: 6,
        fuel: "PETROL",
        current: props.petrolPumps[2],
        previous: matchPreviousPump(
          previous?.pmsPumps,
          props.petrolPumps[2],
          2,
        ),
        price: props.petrolPrice,
      },
    ];

    let petrolKsh = 0;
    let petrolLitres = 0;
    let dieselKsh = 0;
    let dieselLitres = 0;
    let verifiedNozzles = 0;
    let continuousNozzles = 0;

    const nozzleLines = [
      `_${props.date.split("-").reverse().join("/")} ${props.shift} - 6 configured pump slots_`,
      "_Mapping notice: slot numbers below are generated from the Petrol/Diesel pump arrays; physical nozzle numbering has not been verified against this station's layout._",
    ];

    for (const nozzle of nozzleSpecs) {
      const current = nozzle.current;
      const previousPump = nozzle.previous;

      const topKsh = readingValue(current?.closingKsh);
      const topLitres = readingValue(current?.closingL);
      const bottomKsh = readingValue(current?.openingKsh);
      const bottomLitres = readingValue(current?.openingL);

      const previousTopKsh = readingValue(previousPump?.closingKsh);
      const previousTopLitres = readingValue(previousPump?.closingL);

      const hasCurrent =
        Boolean(current) &&
        topKsh !== null &&
        topLitres !== null &&
        bottomKsh !== null &&
        bottomLitres !== null;

      const hasPrevious =
        Boolean(previousPump) &&
        previousTopKsh !== null &&
        previousTopLitres !== null;

      const countersNonNegative =
        hasCurrent &&
        topKsh !== null &&
        topLitres !== null &&
        bottomKsh !== null &&
        bottomLitres !== null &&
        topKsh >= bottomKsh &&
        topLitres >= bottomLitres;
      if (countersNonNegative) verifiedNozzles += 1;

      const kshDifference =
        hasPrevious && bottomKsh !== null && previousTopKsh !== null
          ? bottomKsh - previousTopKsh
          : null;
      const litresDifference =
        hasPrevious && bottomLitres !== null && previousTopLitres !== null
          ? bottomLitres - previousTopLitres
          : null;

      const continuity =
        !hasCurrent || !hasPrevious
          ? "UNVERIFIED — previous/current reading missing"
          : kshDifference === 0 && litresDifference === 0
            ? "CONTINUOUS"
            : `DISCONTINUITY — Ksh difference ${money(kshDifference || 0)}; litres difference ${number(litresDifference || 0)}`;
      if (continuity === "CONTINUOUS") continuousNozzles += 1;

      const salesKsh =
        hasCurrent && topKsh !== null && bottomKsh !== null
          ? topKsh - bottomKsh
          : null;
      const salesLitres =
        hasCurrent && topLitres !== null && bottomLitres !== null
          ? topLitres - bottomLitres
          : null;
      const counterCheck =
        salesKsh === null || salesLitres === null
          ? "UNVERIFIED — missing counter"
          : salesKsh < 0 || salesLitres < 0
            ? "BACKWARD COUNTER — closing is below opening"
            : "OK";

      // Never let a backwards/reset meter reduce shift revenue totals. Keep
      // the raw difference visible above, but exclude it from calculated
      // totals until an authorized correction/reconciliation is made.
      if (
        nozzle.fuel === "PETROL" &&
        salesKsh !== null &&
        salesLitres !== null &&
        salesKsh >= 0 &&
        salesLitres >= 0
      ) {
        petrolKsh += salesKsh;
        petrolLitres += salesLitres;
      } else if (
        nozzle.fuel === "DIESEL" &&
        salesKsh !== null &&
        salesLitres !== null &&
        salesKsh >= 0 &&
        salesLitres >= 0
      ) {
        dieselKsh += salesKsh;
        dieselLitres += salesLitres;
      }

      const priceCheck =
        salesLitres !== null && salesLitres > 0 && salesKsh !== null
          ? nozzle.price > 0
            ? (() => {
                const actualPrice = salesKsh / salesLitres;
                const difference = actualPrice - nozzle.price;
                const status =
                  Math.abs(difference) > 0.01 ? " — PRICE MISMATCH" : "";
                return `${money(salesKsh)} / ${number(salesLitres)} = ${money(actualPrice)}; station price ${money(nozzle.price)}; difference ${money(difference)} / L${status}`;
              })()
            : `${money(salesKsh)} / ${number(salesLitres)} = ${money(salesKsh / salesLitres)}; station price UNAVAILABLE`
          : "Not available";

      nozzleLines.push(
        `\n_Slot ${nozzle.no} — ${nozzle.fuel}_`,
        `- Top - ${topKsh === null ? "MISSING" : money(topKsh)} - ${topLitres === null ? "MISSING" : number(topLitres)}`,
        `- Bottom - ${bottomKsh === null ? "MISSING" : money(bottomKsh)} - ${bottomLitres === null ? "MISSING" : number(bottomLitres)}`,
        `- _Ksh Sales - ${salesKsh === null ? "UNVERIFIED" : money(salesKsh)}_`,
        `- _Litres - ${salesLitres === null ? "UNVERIFIED" : number(salesLitres)}_`,
        `- Price check - ${priceCheck}`,
        `- Counter check - ${counterCheck}`,
        ...(hasCurrent && topKsh === bottomKsh && topLitres === bottomLitres
          ? ["- No sale - Opening = Closing"]
          : []),
        `- Continuity - ${continuity}`,
      );
    }

    const totalSales = petrolKsh + dieselKsh;
    const totalExpenses = props.expenses.reduce(
      (sum, expense) => sum + (numericValue(expense.amount) ?? 0),
      0,
    );
    const cash = totalSales - Number(props.till || 0) - totalExpenses;

    const salesLines = [
      `*${dateLabel(props.date)} ${props.shift}*`,
      `Petrol: ${props.currencySymbol} ${money(petrolKsh)}`,
      `Diesel: ${props.currencySymbol} ${money(dieselKsh)}`,
      `${verifiedNozzles === 6 ? "Total sales" : "Total sales (PARTIAL — missing nozzle readings)"} - ${props.currencySymbol} ${money(totalSales)}`,
      `Till - ${props.currencySymbol} ${money(props.till)}`,
      ...props.expenses.map(
        (expense) =>
          `${expense.desc || expense.name || "Unlabelled expense"} - ${props.currencySymbol} ${money(Number(expense.amount || 0))}`,
      ),
      `Total expenses - ${props.currencySymbol} ${money(totalExpenses)}`,
      `${verifiedNozzles === 6 ? "Cash" : "Cash (PARTIAL — verify missing nozzle readings)"} - ${props.currencySymbol} ${money(cash)}`,
    ];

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

    nozzleLines.push(
      `\n_PETROL TOTAL - ${money(petrolKsh)} / ${number(petrolLitres)} L_`,
      `_DIESEL TOTAL - ${money(dieselKsh)} / ${number(dieselLitres)} L_`,
      `_GRAND TOTAL - ${money(totalSales)} / ${number(petrolLitres + dieselLitres)} L_`,
      `\nNozzle readings verified: ${verifiedNozzles}/6. Totals are partial if fewer than six nozzles are verified.`,
      `\nDeepstick verification (previous shift: ${props.previousShiftLabel})`,
      `Petrol: previous closing ${previousPetrolDip === null ? "UNAVAILABLE" : number(previousPetrolDip)} L; current closing ${currentPetrolDip === null ? "UNAVAILABLE" : number(currentPetrolDip)} L; sold ${petrolDipSold === null ? "UNVERIFIED" : number(petrolDipSold) + " L"}; pump litres ${number(petrolLitres)}; variance ${petrolDipSold === null ? "UNVERIFIED" : number(petrolLitres - petrolDipSold) + " L"}`,
      `Diesel: previous closing ${previousDieselDip === null ? "UNAVAILABLE" : number(previousDieselDip)} L; current closing ${currentDieselDip === null ? "UNAVAILABLE" : number(currentDieselDip)} L; sold ${dieselDipSold === null ? "UNVERIFIED" : number(dieselDipSold) + " L"}; pump litres ${number(dieselLitres)}; variance ${dieselDipSold === null ? "UNVERIFIED" : number(dieselLitres - dieselDipSold) + " L"}`,
    );

    const pumpText = nozzleLines.join("\n");
    const salesText = salesLines.join("\n");

    return {
      salesText,
      pumpText,
      combinedText: `${salesText}\n\n---------------- PUMP READINGS ----------------\n\n${pumpText}`,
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
