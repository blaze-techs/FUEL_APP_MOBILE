/** What the clean-up took out, and the way back. */
import { useState } from "react";
import { Undo2 } from "lucide-react";
import { useFuel } from "@/react-app/context/FuelContext";
import { useCloudKV } from "@/react-app/hooks/useCloudKV";
import {
  putBack,
  REMOVED_KEY,
  type Removed,
} from "@/react-app/lib/tidy-records";
import { toastSuccess } from "@/react-app/lib/toast";

export default function TakenOut({
  stationId,
  money,
  onExpense,
}: {
  stationId?: string;
  money: (n: number) => string;
  onExpense: (e: any) => void;
}) {
  const { state, dispatch } = useFuel();
  const { data, setData } = useCloudKV<Removed[]>(REMOVED_KEY, stationId, []);
  const [open, setOpen] = useState(false);
  const [limit, setLimit] = useState(20);
  const list = (Array.isArray(data) ? data : []).filter((r) => r?.record);
  if (!list.length) return null;
  const back = (r: Removed) => {
    if (r.kind === "expense") onExpense(putBack(r));
    else
      dispatch({
        type: "SET_OFFLOADING_RECORDS",
        payload: [
          ...state.offloadingRecords.filter((o) => o.id !== r.record.id),
          putBack(r),
        ],
      });
    setData((l) =>
      (l || []).filter((x) => !(x.id === r.id && x.kind === r.kind)),
    );
    toastSuccess("It is back.");
  };
  return (
    <section className="card space-y-2" aria-label="Taken out">
      <div className="flex flex-wrap items-center gap-3">
        <div className="min-w-[12rem] flex-1">
          <h3 className="font-semibold">Taken out: {list.length}</h3>
          <p className="text-sm text-gray-600 dark:text-gray-300">
            Double, or without a word of what it was for. Not in the totals.
            Kept for 180 days.
          </p>
        </div>
        <button
          type="button"
          className="btn btn-outline btn-sm"
          aria-expanded={open}
          onClick={() => setOpen(!open)}
        >
          {open ? "Hide" : "Show"}
        </button>
      </div>
      {open && (
        <ul className="divide-y divide-gray-200 dark:divide-gray-700">
          {list.slice(0, limit).map((r) => (
            <li
              key={`${r.kind}-${r.id}`}
              className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2"
            >
              <span className="min-w-[11rem] flex-1">
                <span className="font-medium">
                  {r.kind === "expense"
                    ? r.record.description || "No description"
                    : `${r.record.quantity} L ${r.record.fuelType}`}
                </span>
                <span className="block text-sm text-gray-600 dark:text-gray-300">
                  {r.record.date}. {r.why}
                </span>
              </span>
              <span className="font-bold tabular-nums">
                {money(Number(r.record.amount ?? r.record.totalAmount) || 0)}
              </span>
              <button
                type="button"
                className="btn btn-outline btn-sm"
                onClick={() => back(r)}
              >
                <Undo2 size={14} /> Put back
              </button>
            </li>
          ))}
        </ul>
      )}
      {open && list.length > limit && (
        <button
          type="button"
          className="btn btn-outline btn-sm"
          onClick={() => setLimit(limit + 50)}
        >
          Show more
        </button>
      )}
    </section>
  );
}
