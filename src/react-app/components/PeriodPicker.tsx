import { PERIODS, type Period } from "@/react-app/hooks/useReportPeriod";

export default function PeriodPicker({
  value,
  onChange,
}: {
  value: Period;
  onChange: (p: Period) => void;
}) {
  return (
    <select
      aria-label="Period"
      value={value}
      onChange={(e) => onChange(e.target.value as Period)}
      className="rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm dark:border-gray-600 dark:bg-gray-700 dark:text-white"
    >
      {Object.entries(PERIODS).map(([id, label]) => (
        <option key={id} value={id}>
          {label}
        </option>
      ))}
    </select>
  );
}
