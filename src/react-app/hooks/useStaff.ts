/** Everyone who works at the station, from the shift plan and from Payroll. */
import { useCallback, useMemo } from "react";
import { useStations } from "@/react-app/context/StationContext";
import { useCloudKV } from "@/react-app/hooks/useCloudKV";
import { todayLocalISO } from "@/react-app/lib/dates";
import {
  fullShift,
  joinStaff,
  type LeaveRequest,
  type Shift,
  type StaffMember,
  type Worker,
} from "@/react-app/lib/team";

const list = <T>(v: T[] | null | undefined): T[] =>
  Array.isArray(v) ? v.filter(Boolean) : [];

export function useStaff() {
  const { currentStation } = useStations();
  const stationId = currentStation?.id;
  const { data: workers, setData: setWorkers } = useCloudKV<Worker[]>(
    "shift_employees",
    stationId,
    [],
  );
  const { data: payroll } = useCloudKV<any[]>(
    "payroll_employees",
    stationId,
    [],
  );
  const { data: rawShifts, setData: setShifts } = useCloudKV<Shift[]>(
    "shift_data",
    stationId,
    [],
  );
  const { data: rawLeave, setData: setLeave } = useCloudKV<LeaveRequest[]>(
    "leave_requests_data",
    stationId,
    [],
  );
  const staff = useMemo(() => joinStaff(workers, payroll), [workers, payroll]);
  const shifts = useMemo(() => list(rawShifts).map(fullShift), [rawShifts]);
  const leave = useMemo(() => list(rawLeave), [rawLeave]);

  /** Changes a person. Someone only in Payroll gets an entry of their own. */
  const saveWorker = useCallback(
    (m: Partial<StaffMember>, d: Partial<Worker>) => {
      setWorkers((l) => {
        const now = list(l);
        if (m.worker)
          return now.map((w) => (w.id === m.worker!.id ? { ...w, ...d } : w));
        const fresh: Worker = {
          id: `emp_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
          name: m.name || "",
          phone: m.phone || "",
          role: m.role || "Attendant",
          hourlyRate: 0,
          status: "active",
          joinDate: m.joined || todayLocalISO(),
          ...(m.payrollId && { payrollId: m.payrollId }),
          ...d,
        };
        return [...now, fresh];
      });
    },
    [setWorkers],
  );
  return {
    stationId,
    staff,
    workers: list(workers),
    setWorkers,
    saveWorker,
    shifts,
    setShifts,
    leave,
    setLeave,
    payroll: list(payroll),
  };
}
