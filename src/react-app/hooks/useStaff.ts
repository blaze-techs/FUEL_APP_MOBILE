/** Everyone who works at the station, from the shift plan and from Payroll. */
import { useCallback, useMemo } from "react";
import { useStations } from "@/react-app/context/StationContext";
import { useCloudKV } from "@/react-app/hooks/useCloudKV";
import { useAuth } from "@/react-app/context/AuthContext";
import { sameName } from "@/react-app/lib/names";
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
  const { user } = useAuth();
  const changeShift = useCallback(
    (id: string, d: Partial<Shift>) =>
      setShifts((l) => list(l).map((s) => (s.id === id ? { ...s, ...d } : s))),
    [setShifts],
  );
  /** Answers a request. Returns the days that are planned in that time. */
  const decideLeave = useCallback(
    (r: LeaveRequest, status: LeaveRequest["status"]): string[] => {
      setLeave((l) =>
        list(l).map((x) =>
          x.id === r.id
            ? {
                ...x,
                status,
                reviewedBy: user?.name || user?.email || "",
                reviewedAt: new Date().toISOString(),
              }
            : x,
        ),
      );
      return status !== "approved"
        ? []
        : shifts
            .filter(
              (x) =>
                x.status === "scheduled" &&
                sameName("staff", x.employeeName, r.employeeName) &&
                x.date >= r.startDate &&
                x.date <= (r.endDate || r.startDate),
            )
            .map((x) => x.date);
    },
    [setLeave, shifts, user?.name, user?.email],
  );
  return {
    stationId,
    changeShift,
    decideLeave,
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
