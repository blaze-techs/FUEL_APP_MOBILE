/** A list of records to look through: search, order, total, and a file. */
import { ArrowDown, ArrowUp, FileDown } from "lucide-react";
import { useMemo, useState, type ReactNode } from "react";
import { Empty, inputClass } from "@/react-app/components/ui/Bits";
import { downloadCsv } from "@/react-app/lib/forecourt-features";

export interface Column<T> {
  label: string;
  of: (row: T) => string | number;
  /** How it is written; the number itself is used for the order and the file. */
  show?: (row: T) => ReactNode;
  total?: (sum: number) => string;
  number?: boolean;
}

export function DataTable<T>({
  name,
  rows,
  columns,
  empty,
  file = true,
}: {
  name: string;
  rows: T[];
  columns: Column<T>[];
  empty: string;
  file?: boolean;
}) {
  const [find, setFind] = useState("");
  const [order, setOrder] = useState<{ at: number; down: boolean } | null>(
    null,
  );
  const [most, setMost] = useState(25);
  const shown = useMemo(() => {
    const q = find.trim().toLowerCase();
    const list = q
      ? rows.filter((r) =>
          columns.some((c) => String(c.of(r)).toLowerCase().includes(q)),
        )
      : [...rows];
    if (order) {
      const of = columns[order.at].of;
      list.sort((a, b) => {
        const x = of(a);
        const y = of(b);
        const n =
          typeof x === "number" && typeof y === "number"
            ? x - y
            : String(x).localeCompare(String(y), undefined, { numeric: true });
        return order.down ? -n : n;
      });
    }
    return list;
  }, [rows, columns, find, order]);
  if (!rows.length) return <Empty>{empty}</Empty>;
  const totals = columns.some((c) => c.total);
  return (
    <div className="space-y-2">
      <div className="flex gap-2">
        {rows.length > 5 && (
          <input
            type="search"
            aria-label={`Search ${name}`}
            placeholder="Search"
            className={`${inputClass} min-w-0 flex-1`}
            value={find}
            onChange={(e) => setFind(e.target.value)}
          />
        )}
        {file && (
          <button
            type="button"
            className="btn btn-outline ml-auto !w-auto shrink-0"
            aria-label={`Download ${name}`}
            onClick={() =>
              downloadCsv(`${name.replace(/\W+/g, "-").toLowerCase()}.csv`, [
                columns.map((c) => c.label),
                ...shown.map((r) => columns.map((c) => c.of(r))),
              ])
            }
          >
            <FileDown size={16} /> CSV
          </button>
        )}
      </div>
      <div className="overflow-x-auto rounded-xl border border-gray-200 dark:border-gray-700">
        <table className="w-full text-sm">
          <thead className="bg-gray-50 dark:bg-gray-900">
            <tr>
              {columns.map((c, i) => (
                <th
                  key={c.label}
                  scope="col"
                  aria-sort={
                    order?.at === i
                      ? order.down
                        ? "descending"
                        : "ascending"
                      : undefined
                  }
                  className={`whitespace-nowrap px-3 py-2 ${c.number ? "text-right" : "text-left"}`}
                >
                  <button
                    type="button"
                    className="inline-flex min-h-8 items-center gap-1 font-semibold text-gray-700 dark:text-gray-200"
                    onClick={() =>
                      setOrder((o) =>
                        o?.at === i
                          ? { at: i, down: !o.down }
                          : { at: i, down: !!c.number },
                      )
                    }
                  >
                    {c.label}
                    {order?.at === i &&
                      (order.down ? (
                        <ArrowDown size={13} />
                      ) : (
                        <ArrowUp size={13} />
                      ))}
                  </button>
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-gray-200 bg-white dark:divide-gray-700 dark:bg-gray-800">
            {shown.slice(0, most).map((r, n) => (
              <tr key={n}>
                {columns.map((c) => (
                  <td
                    key={c.label}
                    className={`px-3 py-2 text-gray-800 dark:text-gray-100 ${c.number ? "whitespace-nowrap text-right tabular-nums" : ""}`}
                  >
                    {c.show ? c.show(r) : c.of(r)}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
          {totals && shown.length > 1 && (
            <tfoot className="bg-gray-50 font-semibold dark:bg-gray-900">
              <tr>
                {columns.map((c, i) => (
                  <td
                    key={c.label}
                    className={`whitespace-nowrap px-3 py-2 text-gray-900 dark:text-white ${c.number ? "text-right tabular-nums" : ""}`}
                  >
                    {c.total
                      ? c.total(
                          shown.reduce((s, r) => s + (Number(c.of(r)) || 0), 0),
                        )
                      : i === 0
                        ? "Together"
                        : ""}
                  </td>
                ))}
              </tr>
            </tfoot>
          )}
        </table>
      </div>
      {!shown.length && <Empty>Nothing fits.</Empty>}
      {shown.length > most && (
        <button
          type="button"
          className="btn btn-outline"
          onClick={() => setMost((m) => m + 50)}
        >
          Show more ({shown.length - most})
        </button>
      )}
    </div>
  );
}
