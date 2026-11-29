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
type Expense = { desc?: string; name?: string; amount?: number };
type ShiftRecord = {
  pmsPumps?: Pump[];
  agoPumps?: Pump[];
  fuelPumpsByType?: Record<string, Pump[]>;
  pmsTankClosing?: number;
  agoTankClosing?: number;
  fuelTankValuesByType?: Record<string, { closing?: number }>;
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

const money = (n: number) => Number(n || 0).toLocaleString("en-KE", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const number = (n: number) => Number(n || 0).toFixed(2);
const value = (n: unknown) => Number.isFinite(Number(n)) ? Number(n) : null;
const dateLabel = (iso: string) => {
  if (!/^\\d{4}-\\d{2}-\\d{2}$/.test(iso)) return iso || "Date not set";
  const [y, m, d] = iso.split("-");
  return `${Number(d)} ${new Date(Date.UTC(Number(y), Number(m) - 1, 1)).toLocaleString("en", { month: "long", timeZone: "UTC" })} ${y}`;
};
const previousPump = (rows: Pump[] | undefined, current: Pump, index: number) =>
  rows?.find((row) => row.id && current.id && row.id === current.id) ?? rows?.[index];

export default function SalesFormatGenerator(props: Props) {
  const [format, setFormat] = useState<"sales" | "pump" | "combined">("combined");
  const generated = useMemo(() => {
    const { petrolPumps, dieselPumps, expenses, till, previousShiftRecord: prev } = props;
    const petrolSales = petrolPumps.reduce((sum, p) => sum + (value(p.salesKsh) ?? Math.abs((value(p.closingKsh) ?? 0) - (value(p.openingKsh) ?? 0))), 0);
    const dieselSales = dieselPumps.reduce((sum, p) => sum + (value(p.salesKsh) ?? Math.abs((value(p.closingKsh) ?? 0) - (value(p.openingKsh) ?? 0))), 0);
    const totalSales = petrolSales + dieselSales;
    const totalExpenses = expenses.reduce((sum, e) => sum + (value(e.amount) ?? 0), 0);
    const cash = totalSales - Number(till || 0) - totalExpenses;
    const salesLines = [
      `*${dateLabel(props.date)} ${props.shift}*`,
      `Petrol: ${props.currencySymbol} ${money(petrolSales)}`,
      `Diesel: ${props.currencySymbol} ${money(dieselSales)}`,
      `Total sales - ${props.currencySymbol} ${money(totalSales)}`,
      `Till - ${props.currencySymbol} ${money(till)}`,
      ...expenses.map((e) => `${e.desc || e.name || "Unlabelled expense"} - ${props.currencySymbol} ${money(Number(e.amount || 0))}`),
      `Total expenses - ${props.currencySymbol} ${money(totalExpenses)}`,
      `Cash - ${props.currencySymbol} ${money(cash)}`,
    ];
    const nozzleSpecs = [
      { no: 1, fuel: "PETROL", rows: petrolPumps, previous: prev?.pmsPumps, index: 0, price: props.petrolPrice },
      { no: 2, fuel: "DIESEL", rows: dieselPumps, previous: prev?.agoPumps, index: 0, price: props.dieselPrice },
      { no: 3, fuel: "DIESEL", rows: dieselPumps, previous: prev?.agoPumps, index: 1, price: props.dieselPrice },
      { no: 4, fuel: "PETROL", rows: petrolPumps, previous: prev?.pmsPumps, index: 1, price: props.petrolPrice },
      { no: 5, fuel: "DIESEL", rows: dieselPumps, previous: prev?.agoPumps, index: 2, price: props.dieselPrice },
      { no: 6, fuel: "PETROL", rows: petrolPumps, previous: prev?.pmsPumps, index: 2, price: props.petrolPrice },
    ];
    const nozzleLines: string[] = [`_${props.date.split("-").reverse().join("/")} ${props.shift} - 6 nozzles_`];
    let petrolLitres = 0, dieselLitres = 0, petrolKsh = 0, dieselKsh = 0, verifiedNozzles = 0;
    for (const spec of nozzleSpecs) {
      const p = spec.rows[spec.index];
      if (spec.fuel === "PETROL") {
        petrolKsh += value(p?.salesKsh) ?? 0; petrolLitres += value(p?.salesL) ?? 0;
      } else {
        dieselKsh += value(p?.salesKsh) ?? 0; dieselLitres += value(p?.salesL) ?? 0;
      }
      const prior = previousPump(spec.previous, p || {}, spec.index);
      const topK = value(p?.closingKsh), topL = value(p?.closingL);
      const bottomK = value(p?.openingKsh), bottomL = value(p?.openingL);
      const prevK = value(prior?.closingKsh), prevL = value(prior?.closingL);
      const hasCurrent = Boolean(p) && topK !== null && topL !== null && bottomK !== null && bottomL !== null && (topK > 0 || topL > 0 || bottomK > 0 || bottomL > 0);
      const hasPrevious = Boolean(prior) && prevK !== null && prevL !== null && (prevK > 0 || prevL > 0);
      if (hasCurrent) verifiedNozzles += 1;
      const kDiff = hasPrevious && bottomK !== null ? bottomK - prevK : null;
      const lDiff = hasPrevious && bottomL !== null ? bottomL - prevL : null;
      const continuity = !hasCurrent || !hasPrevious ? "UNVERIFIED — previous/current reading missing" :
        kDiff === 0 && lDiff === 0 ? "CONTINUOUS" :
        `DISCONTINUITY — opening differs from previous closing (Ksh ${money(kDiff || 0)}; litres ${number(lDiff || 0)})`;
      const salesK = !hasCurrent ? null : value(p?.salesKsh) ?? Math.abs((topK || 0) - (bottomK || 0));
      const salesL = !hasCurrent ? null : value(p?.salesL) ?? Math.abs((topL || 0) - (bottomL || 0));
      nozzleLines.push(
        `\n_${spec.no}. ${spec.fuel}_`,
        `- Top - ${topK === null || topK <= 0 ? "MISSING" : money(topK)} - ${topL === null || topL <= 0 ? "MISSING" : number(topL)}`,
        `- Bottom - ${bottomK === null || bottomK <= 0 ? "MISSING" : money(bottomK)} - ${bottomL === null || bottomL <= 0 ? "MISSING" : number(bottomL)}`,
        `- _Ksh Sales - ${salesK === null ? "UNVERIFIED" : money(salesK)}_`,
        `- _Litres - ${salesL === null ? "UNVERIFIED" : number(salesL)}_`,
        `- Price check - ${salesL && salesL > 0 && salesK !== null ? `${money(salesK)} / ${number(salesL)} = ${money(salesK / salesL)}; station price ${spec.price > 0 ? money(spec.price) : "UNAVAILABLE"}; difference ${spec.price > 0 ? money(salesK / salesL - spec.price) : "UNAVAILABLE"} / L` : "Not available"}`,
        ...(hasCurrent && topK === bottomK && topL === bottomL ? ["- No sale - Opening = Closing"] : []),
        `- Continuity - ${continuity}`,
      );
    }
    const prevPetrolDip = value(prev?.pmsTankClosing);
    const prevDieselDip = value(prev?.agoTankClosing);
    const currentPetrolDip = props.petrolDeepstickClosing !== null && props.petrolDeepstickClosing > 0 ? props.petrolDeepstickClosing : null;
    const currentDieselDip = props.dieselDeepstickClosing !== null && props.dieselDeepstickClosing > 0 ? props.dieselDeepstickClosing : null;
    const petrolDipSold = prevPetrolDip === null || currentPetrolDip === null ? null : prevPetrolDip - currentPetrolDip;
    const dieselDipSold = prevDieselDip === null || currentDieselDip === null ? null : prevDieselDip - currentDieselDip;
    nozzleLines.push(
      `\n_PETROL TOTAL - ${money(petrolKsh)} / ${number(petrolLitres)} L_`,
      `_DIESEL TOTAL - ${money(dieselKsh)} / ${number(dieselLitres)} L_`,
      `_GRAND TOTAL - ${money(petrolKsh + dieselKsh)} / ${number(petrolLitres + dieselLitres)} L_`,
      `\nNozzle readings verified: ${verifiedNozzles}/6. Totals are partial if fewer than six nozzles are verified.`,
      `\nDeepstick verification (previous shift: ${props.previousShiftLabel})`,
      `Petrol: previous closing ${prevPetrolDip === null ? "UNAVAILABLE" : number(prevPetrolDip)} L; current closing ${currentPetrolDip === null ? "UNAVAILABLE" : number(currentPetrolDip)} L; sold ${petrolDipSold === null ? "UNVERIFIED" : number(petrolDipSold) + " L"}; pump litres ${number(petrolLitres)}; variance ${petrolDipSold === null ? "UNVERIFIED" : number(petrolLitres - petrolDipSold) + " L"}`,
      `Diesel: previous closing ${prevDieselDip === null ? "UNAVAILABLE" : number(prevDieselDip)} L; current closing ${currentDieselDip === null ? "UNAVAILABLE" : number(currentDieselDip)} L; sold ${dieselDipSold === null ? "UNVERIFIED" : number(dieselDipSold) + " L"}; pump litres ${number(dieselLitres)}; variance ${dieselDipSold === null ? "UNVERIFIED" : number(dieselLitres - dieselDipSold) + " L"}`,
    );
    const pumpText = nozzleLines.join("\n");
    return { salesText: salesLines.join("\n"), pumpText, combinedText: `${salesLines.join("\n")}\n\n---------------- PUMP READINGS ----------------\n\n${pumpText}` };
  }, [props]);
  const output = format === "sales" ? generated.salesText : format === "pump" ? generated.pumpText : generated.combinedText;
  const copy = async () => {
    await navigator.clipboard.writeText(output);
  };
  const download = () => {
    const blob = new Blob([output], { type: "text/plain;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `FuelPro-${format}-${props.date}-${props.shift}.txt`;
    a.click();
    URL.revokeObjectURL(url);
  };
  return (
    <section className="card space-y-3" data-section="sales-format-generator">
      <div className="flex items-center gap-2">
        <FileText size={20} className="text-amber-500" />
        <div>
          <h3 className="text-lg font-bold">Generate Shift Formats</h3>
          <p className="text-xs text-gray-500">Generate from reviewed photo extraction or the current saved-entry form for {dateLabel(props.date)} — {props.shift} Shift.</p>
        </div>
      </div>
      <div className="flex flex-wrap gap-2">
        {(["sales", "pump", "combined"] as const).map((key) => (
          <button key={key} type="button" onClick={() => setFormat(key)} className={`rounded-lg border px-3 py-2 text-sm font-medium ${format === key ? "border-amber-500 bg-amber-50 text-amber-800" : "border-gray-300 dark:border-gray-600"}`}>
            {key === "sales" ? "Sales Format" : key === "pump" ? "Pump Reading Format" : "Combined Format"}
          </button>
        ))}
        <button type="button" onClick={() => void copy()} className="btn btn-outline"><Clipboard size={15} /> Copy</button>
        <button type="button" onClick={download} className="btn btn-primary"><Download size={15} /> Download TXT</button>
      </div>
      {!props.previousShiftRecord && <p className="text-xs rounded-lg bg-amber-50 p-3 text-amber-800">Continuity is UNVERIFIED because the immediately preceding shift record is not available. Save/restore that shift before treating any nozzle as continuous.</p>}
      <textarea readOnly value={output} rows={Math.min(28, Math.max(12, output.split("\n").length))} className="w-full rounded-lg border border-gray-300 bg-white p-3 font-mono text-xs leading-5 text-gray-900 dark:border-gray-700 dark:bg-gray-950 dark:text-gray-100" aria-label="Generated shift format" />
    </section>
  );
}
