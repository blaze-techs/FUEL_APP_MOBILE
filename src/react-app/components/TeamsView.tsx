/* Teams: groups of workers, with one press to write to all of a team. Kept in
 * `station_teams`. */
import { MessageSquare, Pencil, Plus, Trash2 } from "lucide-react";
import { useState } from "react";
import { Ask, Empty, Field, inputClass } from "@/react-app/components/ui/Bits";
import { useCloudKV } from "@/react-app/hooks/useCloudKV";
import type { useStaff } from "@/react-app/hooks/useStaff";
import {
  normalizeTeams,
  STATION_TEAMS_KEY,
  TEAM_COLORS,
  teamColorClasses,
  type StationTeam,
} from "@/react-app/lib/station-teams-service";
import { toastError, toastSuccess } from "@/react-app/lib/toast";

export default function TeamsView({
  book,
  accounts,
  onWrite,
}: {
  book: ReturnType<typeof useStaff>;
  /** People with an account: older teams were made of these. */
  accounts: Array<{ id: string; name: string }>;
  onWrite: (names: string[], text: string) => void;
}) {
  const { data, setData } = useCloudKV<StationTeam[]>(
    STATION_TEAMS_KEY,
    book.stationId,
    [],
  );
  const teams = normalizeTeams(data);
  const [form, setForm] = useState<Partial<StationTeam> | null>(null);
  const [removing, setRemoving] = useState<StationTeam | null>(null);
  const nameOf = (id: string) =>
    book.staff.find((m) => m.key === id)?.name ||
    accounts.find((a) => a.id === id)?.name ||
    "";
  const save = () => {
    const name = form?.name?.trim();
    if (!form || !name) return toastError("Enter the name of the team.");
    if (
      teams.some(
        (t) => t.id !== form.id && t.name.toLowerCase() === name.toLowerCase(),
      )
    )
      return toastError("There is a team with that name already.");
    const now = new Date().toISOString();
    const full: StationTeam = {
      color: "gold",
      memberIds: [],
      createdAt: now,
      ...form,
      id:
        form.id ||
        `team_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
      name,
      updatedAt: now,
    };
    setData(
      form.id
        ? teams.map((t) => (t.id === form.id ? full : t))
        : [...teams, full],
    );
    setForm(null);
    toastSuccess("Team saved.");
  };
  return (
    <div className="space-y-4">
      <button
        type="button"
        className="btn btn-primary"
        onClick={() => setForm(form ? null : { color: "gold", memberIds: [] })}
      >
        <Plus size={16} /> Add team
      </button>
      {form && (
        <form
          className="card space-y-3"
          aria-label="Team"
          onSubmit={(e) => {
            e.preventDefault();
            save();
          }}
        >
          <div className="grid items-start gap-3 sm:grid-cols-3">
            <Field label="Name of the team">
              <input
                className={inputClass}
                value={form.name || ""}
                onChange={(e) => setForm({ ...form, name: e.target.value })}
              />
            </Field>
            <Field label="What they do">
              <input
                className={inputClass}
                value={form.description || ""}
                onChange={(e) =>
                  setForm({ ...form, description: e.target.value })
                }
              />
            </Field>
            <Field label="Colour">
              <select
                className={inputClass}
                value={form.color}
                onChange={(e) => setForm({ ...form, color: e.target.value })}
              >
                {TEAM_COLORS.map((c) => (
                  <option key={c.key} value={c.key}>
                    {c.label}
                  </option>
                ))}
              </select>
            </Field>
          </div>
          <fieldset>
            <legend className="mb-1 text-sm font-medium">People</legend>
            <div className="flex flex-wrap gap-2">
              {book.staff.map((m) => (
                <label
                  key={m.key}
                  className="flex items-center gap-2 rounded-lg border border-gray-300 px-3 py-2 text-sm dark:border-gray-600"
                >
                  <input
                    type="checkbox"
                    checked={!!form.memberIds?.includes(m.key)}
                    onChange={() =>
                      setForm({
                        ...form,
                        memberIds: form.memberIds?.includes(m.key)
                          ? form.memberIds.filter((x) => x !== m.key)
                          : [...(form.memberIds || []), m.key],
                      })
                    }
                  />
                  {m.name}
                </label>
              ))}
            </div>
          </fieldset>
          <div className="flex gap-2">
            <button type="submit" className="btn btn-primary">
              Save team
            </button>
            <button
              type="button"
              className="btn btn-outline"
              onClick={() => setForm(null)}
            >
              Cancel
            </button>
          </div>
        </form>
      )}
      {teams.length === 0 ? (
        <Empty>No teams yet. For example: Day crew, Night crew, Shop.</Empty>
      ) : (
        <ul className="grid items-start gap-3 md:grid-cols-2">
          {teams.map((t) => {
            const names = t.memberIds.map(nameOf).filter(Boolean);
            return (
              <li key={t.id} className="card space-y-2">
                <div className="flex items-center gap-2">
                  <span
                    className={`h-3 w-3 rounded-full ${teamColorClasses(t.color)}`}
                  />
                  <h3 className="flex-1 font-semibold">{t.name}</h3>
                  <button
                    type="button"
                    className="p-2 disabled:opacity-30"
                    aria-label={`Write to ${t.name}`}
                    disabled={!names.length}
                    onClick={() => onWrite(names, "")}
                  >
                    <MessageSquare size={16} />
                  </button>
                  <button
                    type="button"
                    className="p-2"
                    aria-label={`Change ${t.name}`}
                    onClick={() => setForm(t)}
                  >
                    <Pencil size={16} />
                  </button>
                  <button
                    type="button"
                    className="p-2 text-red-600"
                    aria-label={`Delete ${t.name}`}
                    onClick={() => setRemoving(t)}
                  >
                    <Trash2 size={16} />
                  </button>
                </div>
                {t.description && <p className="text-sm">{t.description}</p>}
                <p className="text-sm text-gray-600 dark:text-gray-300">
                  {names.length ? names.join(", ") : "Nobody in it yet."}
                </p>
              </li>
            );
          })}
        </ul>
      )}
      {removing && (
        <Ask
          title={`Delete ${removing.name}?`}
          yes="Delete team"
          onNo={() => setRemoving(null)}
          onYes={() => {
            setData(teams.filter((t) => t.id !== removing.id));
            setRemoving(null);
          }}
        >
          The people stay.
        </Ask>
      )}
    </div>
  );
}
