/* Team Manager: the people who work here, when they work, when they are away,
 * what they sold, and who may open the app. Every part reads one list of staff
 * (hooks/useStaff), which Payroll and the phone use too. */
import {
  Award,
  CalendarDays,
  LogOut,
  ShieldCheck,
  Sun,
  Users,
  UsersRound,
} from "lucide-react";
import { lazy, Suspense, useState } from "react";
import TeamsView from "@/react-app/components/TeamsView";
import RequestsView from "@/react-app/components/team/RequestsView";
import AccessView from "@/react-app/components/team/AccessView";
import LeaveView from "@/react-app/components/team/LeaveView";
import PeopleView from "@/react-app/components/team/PeopleView";
import ResultsView from "@/react-app/components/team/ResultsView";
import RolesView from "@/react-app/components/team/RolesView";
import TodayView from "@/react-app/components/team/TodayView";
import RotaView from "@/react-app/components/team/RotaView";
import { PageLine, SectionNav } from "@/react-app/components/ui/SectionNav";
import { Ask } from "@/react-app/components/ui/Bits";
import { useAuth } from "@/react-app/context/AuthContext";
import { usePermissions } from "@/react-app/context/PermissionContext";
import { useStations } from "@/react-app/context/StationContext";
import { useStaff } from "@/react-app/hooks/useStaff";
import { useSubTabDeepLink } from "@/react-app/hooks/useSubTabDeepLink";
import { getCurrencySymbol } from "@/react-app/lib/currency";
import { navigateToTab } from "@/react-app/lib/mpesa-integration-service";
import { leaveStation } from "@/react-app/lib/station-share-service";
import { toastError } from "@/react-app/lib/toast";

const AuditTrail = lazy(() => import("@/react-app/components/AuditTrail"));

type View =
  | "today"
  | "team"
  | "shifts"
  | "leave"
  | "performance"
  | "teams"
  | "access"
  | "roles"
  | "requests"
  | "activity";
const GROUPS = [
  {
    id: "today",
    label: "Today",
    icon: Sun,
    parts: [{ id: "today", label: "Today" }],
  },
  {
    id: "people",
    label: "People",
    icon: Users,
    parts: [
      { id: "team", label: "Everybody" },
      { id: "teams", label: "Teams" },
    ],
  },
  {
    id: "rota",
    label: "Shifts and leave",
    icon: CalendarDays,
    parts: [
      { id: "shifts", label: "Shifts" },
      { id: "leave", label: "Leave" },
    ],
  },
  {
    id: "results",
    label: "Results",
    icon: Award,
    parts: [{ id: "performance", label: "Results" }],
  },
  {
    id: "access",
    label: "Access",
    icon: ShieldCheck,
    parts: [
      { id: "access", label: "Who can sign in" },
      { id: "roles", label: "Roles and permissions" },
      { id: "requests", label: "Asked changes" },
      { id: "activity", label: "What was done" },
    ],
  },
] as const satisfies ReadonlyArray<{
  id: string;
  label: string;
  icon: typeof Sun;
  parts: ReadonlyArray<{ id: View; label: string }>;
}>;
const BASE: Record<string, string> = {
  owner: "Owner",
  manager: "Manager",
  staff: "Staff",
  auditor: "Auditor",
};

export default function TeamManager() {
  const { terminateRole } = useAuth();
  const { currentStation } = useStations();
  const { isOwner, customRoles, canInviteRole, hasPermission, team } =
    usePermissions();
  const book = useStaff();
  const currency = getCurrencySymbol(currentStation?.currency);
  const [view, setView] = useState<View>("today");
  useSubTabDeepLink("team", setView);
  const [person, setPerson] = useState("");
  const [leaving, setLeaving] = useState(false);
  const custom = Array.isArray(customRoles) ? customRoles : [];
  const roleLabel = (r: string) =>
    BASE[r] || custom.find((c) => c.name === r)?.label || r || "No role";
  const roles = ["manager", "staff", "auditor", ...custom.map((c) => c.name)]
    .filter(canInviteRole)
    .map((id) => ({ id, label: roleLabel(id) }));
  const mayShare =
    isOwner || roles.length > 0 || hasPermission("canRevokeAccess");
  const parts = (id: string) =>
    (
      GROUPS.find((g) => g.id === id)!.parts as ReadonlyArray<{
        id: View;
        label: string;
      }>
    ).filter((p) => p.id !== "access" || mayShare);
  const group =
    GROUPS.find((g) => g.parts.some((p) => p.id === view)) || GROUPS[0];
  const open = (v: View, name = "") => {
    setPerson(name);
    setView(v);
  };
  const waiting = book.leave.filter((l) => l.status === "pending").length;

  return (
    <div className="space-y-5" data-ux-surface="team">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="flex items-center gap-2 text-2xl font-bold">
            <UsersRound
              size={24}
              className="text-amber-600 dark:text-amber-400"
            />
            Team
          </h2>
          <p className="text-sm text-gray-600 dark:text-gray-300">
            {currentStation?.name}
          </p>
        </div>
        {!isOwner && currentStation && (
          <button
            type="button"
            className="btn btn-outline"
            onClick={() => setLeaving(true)}
          >
            <LogOut size={16} /> Leave this station
          </button>
        )}
      </div>
      <SectionNav
        label="Team"
        active={group.id}
        onChange={(id) => open(parts(id)[0].id)}
        items={GROUPS.map(({ id, label, icon }) => ({
          id,
          label,
          icon,
          badge: id === "rota" ? waiting : undefined,
        }))}
      />
      <PageLine
        label={group.label}
        items={parts(group.id)}
        active={view}
        onChange={(v) => open(v)}
      />
      {view === "today" && (
        <TodayView
          book={book}
          onRota={(n) => open("shifts", n)}
          onPerson={(n) => open("team", n)}
        />
      )}
      {view === "team" && (
        <PeopleView
          key={person}
          startWith={person}
          onAccess={mayShare ? () => open("access") : undefined}
          book={book}
          currency={currency}
          onRota={(n) => open("shifts", n)}
          onLeave={(n) => open("leave", n)}
        />
      )}
      {view === "teams" && (
        <TeamsView
          book={book}
          accounts={(Array.isArray(team) ? team : []).map((m) => ({
            id: m.id,
            name: m.username,
          }))}
          onWrite={(names) =>
            navigateToTab("communication", {
              subTab: "messages",
              people: names,
            })
          }
        />
      )}
      {view === "shifts" && <RotaView book={book} startWith={person} />}
      {view === "leave" && <LeaveView book={book} startWith={person} />}
      {view === "performance" && (
        <ResultsView book={book} currency={currency} />
      )}
      {view === "access" && mayShare && (
        <AccessView book={book} roles={roles} roleLabel={roleLabel} />
      )}
      {view === "roles" && <RolesView roleLabel={roleLabel} />}
      {view === "requests" && <RequestsView />}
      {view === "activity" && (
        <Suspense fallback={null}>
          <AuditTrail stationId={currentStation?.id || ""} />
        </Suspense>
      )}
      {leaving && currentStation && (
        <Ask
          title={`Leave ${currentStation.name}?`}
          yes="Leave"
          onNo={() => setLeaving(false)}
          onYes={async () => {
            const r = await leaveStation(currentStation.id);
            if (!r.success) {
              toastError(r.error || "It did not work.");
              return setLeaving(false);
            }
            terminateRole(currentStation.id);
            window.location.reload();
          }}
        >
          You can no longer open it. The owner can invite you again.
        </Ask>
      )}
    </div>
  );
}
