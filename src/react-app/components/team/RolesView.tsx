/* What each role may open and do. The rules themselves are in
 * PermissionContext, which also stops anyone giving more than they have. */
import { Plus, Trash2 } from "lucide-react";
import { useState } from "react";
import { Ask, Field, inputClass } from "@/react-app/components/ui/Bits";
import { useFuel } from "@/react-app/context/FuelContext";
import {
  usePermissions,
  type BaseUserRole,
} from "@/react-app/context/PermissionContext";
import {
  PERMISSION_GROUPS,
  ROLE_NOTES,
  ROLE_STARTERS,
} from "@/react-app/config/role-permissions";
import { toastError, toastSuccess } from "@/react-app/lib/toast";

export default function RolesView({
  roleLabel,
}: {
  roleLabel: (role: string) => string;
}) {
  const p = usePermissions();
  const { state } = useFuel();
  const custom = Array.isArray(p.customRoles) ? p.customRoles : [];
  const all = ["manager", "staff", "auditor", ...custom.map((c) => c.name)];
  const [role, setRole] = useState("staff");
  const current = all.includes(role) ? role : "staff";
  const [adding, setAdding] = useState(false);
  const [name, setName] = useState("");
  const [base, setBase] = useState("staff");
  const [removing, setRemoving] = useState(false);
  const can = p.resolvePermissions(current);
  const grants = p.resolveTabGrants(current);
  const mayChange = p.isOwner || p.hasPermission("canGrantPermissions");
  const mayAdd = p.isOwner || p.hasPermission("canCreateSubUsers");
  const tabs = (state.tabConfigurations || [])
    .slice()
    .sort((a, b) => a.order - b.order);
  const mine = custom.find((c) => c.name === current);

  const add = () => {
    const label = name.trim();
    if (!label) return toastError("Enter the name of the role.");
    const starter = ROLE_STARTERS.find((s) => s.slug === base);
    const slug = label.toLowerCase().replace(/\s+/g, "-");
    const made = p.createCustomRole(
      slug,
      label,
      (starter?.base || base) as BaseUserRole,
    );
    if (!made) return toastError("There is a role with that name already.");
    if (starter)
      p.updateCustomRole(made.name, {
        permissions: { ...made.permissions, ...starter.perms },
      });
    setRole(made.name);
    setAdding(false);
    setName("");
    toastSuccess(`${label} added.`);
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap gap-2" role="group" aria-label="Role">
        {all.map((r) => (
          <button
            key={r}
            type="button"
            aria-pressed={r === current}
            className={`btn ${r === current ? "btn-primary" : "btn-outline"}`}
            onClick={() => setRole(r)}
          >
            {roleLabel(r)}
          </button>
        ))}
        {mayAdd && (
          <button
            type="button"
            className="btn btn-outline"
            onClick={() => setAdding(!adding)}
          >
            <Plus size={16} /> Add role
          </button>
        )}
      </div>
      {adding && (
        <form
          className="card flex flex-wrap items-end gap-3"
          aria-label="New role"
          onSubmit={(e) => {
            e.preventDefault();
            add();
          }}
        >
          <Field label="Name of the role" className="min-w-[12rem] flex-1">
            <input
              className={inputClass}
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
          </Field>
          <Field label="Starts like">
            <select
              className={inputClass}
              value={base}
              onChange={(e) => {
                setBase(e.target.value);
                const s = ROLE_STARTERS.find((x) => x.slug === e.target.value);
                if (s && !name.trim()) setName(s.label);
              }}
            >
              <option value="staff">Staff</option>
              <option value="manager">Manager</option>
              <option value="auditor">Auditor</option>
              {ROLE_STARTERS.map((s) => (
                <option key={s.slug} value={s.slug}>
                  {s.label}
                </option>
              ))}
            </select>
          </Field>
          <button type="submit" className="btn btn-primary">
            Save role
          </button>
        </form>
      )}
      <div className="flex flex-wrap items-center gap-3">
        <p className="flex-1 text-sm text-gray-600 dark:text-gray-300">
          {ROLE_NOTES[current] || "A role made for this station."} The owner can
          always do everything.
        </p>
        {mine && mayChange && (
          <button
            type="button"
            className="btn btn-outline text-red-700 dark:text-red-400"
            onClick={() => setRemoving(true)}
          >
            <Trash2 size={16} /> Delete role
          </button>
        )}
      </div>
      {!mayChange && (
        <p className="text-sm">Only the owner can change these.</p>
      )}
      <section className="card space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="font-semibold">
            Tabs {roleLabel(current)} can open (
            {tabs.filter((t) => grants.includes(t.id)).length} of {tabs.length})
          </h3>
          {mayChange && (
            <span className="flex gap-3 text-sm">
              <button
                type="button"
                className="underline"
                onClick={() =>
                  tabs.forEach((t) => p.grantTabToRole(current, t.id))
                }
              >
                All
              </button>
              <button
                type="button"
                className="underline"
                onClick={() =>
                  tabs
                    .filter((t) => t.id !== "dashboard")
                    .forEach((t) => p.revokeTabFromRole(current, t.id))
                }
              >
                None
              </button>
            </span>
          )}
        </div>
        <div className="grid gap-x-4 gap-y-2 sm:grid-cols-2 lg:grid-cols-4">
          {tabs.map((t) => (
            <label key={t.id} className="flex items-center gap-2 text-sm">
              <input
                type="checkbox"
                disabled={!mayChange}
                checked={grants.includes(t.id)}
                onChange={(e) =>
                  e.target.checked
                    ? p.grantTabToRole(current, t.id)
                    : p.revokeTabFromRole(current, t.id)
                }
              />
              {t.label}
            </label>
          ))}
        </div>
      </section>
      <div className="grid items-start gap-3 md:grid-cols-2 xl:grid-cols-3">
        {PERMISSION_GROUPS.map((g) => (
          <section key={g.group} className="card space-y-2">
            <h3 className="font-semibold">{g.group}</h3>
            {g.perms.map((x) => (
              <label key={x.key} className="flex items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  disabled={!mayChange}
                  checked={!!can[x.key]}
                  onChange={(e) =>
                    p.setRolePermission(current, x.key, e.target.checked)
                  }
                />
                {x.label}
              </label>
            ))}
          </section>
        ))}
      </div>
      {removing && mine && (
        <Ask
          title={`Delete the role ${mine.label}?`}
          yes="Delete role"
          onNo={() => setRemoving(false)}
          onYes={() => {
            p.deleteCustomRole(mine.name);
            setRemoving(false);
            setRole("staff");
          }}
        >
          People with this role can then open nothing until they get another.
        </Ask>
      )}
    </div>
  );
}
