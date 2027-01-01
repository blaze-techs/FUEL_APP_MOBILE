/* The rules of the loyalty programme: when a member moves up, what each tier
 * earns, and the rewards points can buy. The till uses them. */
import { Award, Gift, Pencil, Plus, Trash2 } from "lucide-react";
import { useState } from "react";
import { Empty, Field, inputClass } from "@/react-app/components/ui/Bits";
import { useStations } from "@/react-app/context/StationContext";
import { getCurrencySymbol } from "@/react-app/lib/currency";
import { TIERS } from "@/react-app/lib/loyalty-member";
import {
  TIER_COLORS,
  type CustomerTier,
  type StationReward,
} from "@/react-app/lib/loyaltyProgram";
import { toastError, toastSuccess } from "@/react-app/lib/toast";
import { useLoyalty } from "@/react-app/lib/useLoyalty";
import { formatNumber } from "@/react-app/utils/formatUtils";

const NEW = { id: "", name: "", description: "", points: "", quantity: "" };
const shownGoal = (n: number) =>
  n >= Number.MAX_SAFE_INTEGER ? "" : String(n);

export default function LoyaltyTierConfig() {
  const { currentStation } = useStations();
  const {
    config,
    customers,
    allRewards,
    updateConfig,
    saveReward,
    deleteReward,
  } = useLoyalty(currentStation?.id);
  const currency = getCurrencySymbol();
  const [draft, setDraft] = useState<Record<string, string>>({});
  const [reward, setReward] = useState<typeof NEW | null>(null);
  const spend = config.tierBasis === "spend";

  const value = (t: CustomerTier, what: "goal" | "times" | "gets") =>
    draft[`${t}.${what}`] ??
    (what === "goal"
      ? shownGoal(config.tierThresholds[t])
      : what === "times"
        ? String(config.pointsMultiplier[t] ?? 1)
        : config.tierBenefits?.[t] || "");
  const type =
    (t: CustomerTier, what: string) =>
    (e: React.ChangeEvent<HTMLInputElement>) =>
      setDraft((d) => ({ ...d, [`${t}.${what}`]: e.target.value }));

  const save = () => {
    const goals = TIERS.map((t) =>
      t === "Bronze"
        ? 0
        : value(t, "goal") === ""
          ? Number.MAX_SAFE_INTEGER
          : Number(value(t, "goal")),
    );
    if (goals.some((g) => !(g >= 0)))
      return toastError("Use numbers for what each tier needs.");
    if (goals.some((g, i) => i && g < goals[i - 1]))
      return toastError("Each tier must need more than the one before it.");
    updateConfig({
      tierBasis: spend ? "spend" : "points",
      tierThresholds: Object.fromEntries(
        TIERS.map((t, i) => [t, goals[i]]),
      ) as Record<CustomerTier, number>,
      pointsMultiplier: Object.fromEntries(
        TIERS.map((t) => [t, Math.max(0, Number(value(t, "times")) || 1)]),
      ),
      tierBenefits: Object.fromEntries(TIERS.map((t) => [t, value(t, "gets")])),
    });
    setDraft({});
    toastSuccess("Tiers saved. Every member is in the right one now.");
  };

  const keepReward = () => {
    if (!reward) return;
    const cost = Math.trunc(Number(reward.points));
    if (!reward.name.trim() || !(cost > 0))
      return toastError("Enter the reward and how many points it costs.");
    saveReward({
      ...(reward.id ? { id: reward.id } : {}),
      name: reward.name.trim(),
      description: reward.description.trim(),
      pointsCost: cost,
      remainingQuantity:
        reward.quantity.trim() === ""
          ? undefined
          : Math.max(0, Math.trunc(Number(reward.quantity) || 0)),
    });
    toastSuccess("Reward saved.");
    setReward(null);
  };
  const edit = (r: StationReward) =>
    setReward({
      id: r.id,
      name: r.name,
      description: r.description,
      points: String(r.pointsCost),
      quantity:
        r.remainingQuantity === undefined ? "" : String(r.remainingQuantity),
    });

  return (
    <div className="space-y-6">
      <section className="card space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h3 className="flex items-center gap-2 text-lg font-bold">
              <Award size={18} /> Loyalty tiers
            </h3>
            <p className="text-sm text-gray-600 dark:text-gray-300">
              Members move up by themselves. Using points never moves anyone
              down.
            </p>
          </div>
          <label className="flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              checked={config.isEnabled}
              onChange={(e) => updateConfig({ isEnabled: e.target.checked })}
            />
            Give points at the till
          </label>
        </div>
        <Field label="Members move up by" className="max-w-xs">
          <select
            className={inputClass}
            value={spend ? "spend" : "points"}
            onChange={(e) =>
              updateConfig({ tierBasis: e.target.value as "points" | "spend" })
            }
          >
            <option value="points">Points ever earned</option>
            <option value="spend">Money ever spent</option>
          </select>
        </Field>
        <ul className="space-y-3">
          {TIERS.map((t) => (
            <li
              key={t}
              className="grid items-end gap-3 rounded-lg border border-gray-200 p-3 dark:border-gray-700 sm:grid-cols-4"
            >
              <div>
                <span
                  className={`inline-block rounded-full px-3 py-1 text-sm font-semibold ${TIER_COLORS[t].bg} ${TIER_COLORS[t].text}`}
                >
                  {t}
                </span>
                <p className="mt-1 text-xs text-gray-600 dark:text-gray-300">
                  Members: {customers.filter((c) => c.tier === t).length}
                </p>
              </div>
              {t === "Bronze" ? (
                <p className="text-sm">Everyone starts here.</p>
              ) : (
                <Field label={spend ? `From (${currency})` : "From (points)"}>
                  <input
                    aria-label={`${t} from`}
                    className={inputClass}
                    inputMode="decimal"
                    placeholder="Not used"
                    value={value(t, "goal")}
                    onChange={type(t, "goal")}
                  />
                </Field>
              )}
              <Field label="Points times">
                <input
                  aria-label={`${t} points times`}
                  className={inputClass}
                  inputMode="decimal"
                  value={value(t, "times")}
                  onChange={type(t, "times")}
                />
              </Field>
              <Field label="What they get">
                <input
                  className={inputClass}
                  placeholder="e.g. free car wash a month"
                  value={value(t, "gets")}
                  onChange={type(t, "gets")}
                />
              </Field>
            </li>
          ))}
        </ul>
        <button
          type="button"
          className="btn btn-primary"
          disabled={!Object.keys(draft).length}
          onClick={save}
        >
          Save tiers
        </button>
      </section>

      <section className="card space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="flex items-center gap-2 text-lg font-bold">
            <Gift size={18} /> Rewards
          </h3>
          <button
            type="button"
            className="btn btn-primary"
            onClick={() => setReward(reward ? null : NEW)}
          >
            <Plus size={16} /> Add reward
          </button>
        </div>
        {reward && (
          <form
            className="grid items-end gap-3 rounded-lg bg-gray-50 p-3 dark:bg-gray-900/40 sm:grid-cols-2 lg:grid-cols-5"
            onSubmit={(e) => {
              e.preventDefault();
              keepReward();
            }}
          >
            {(
              [
                ["name", "Reward"],
                ["description", "Details"],
                ["points", "Costs (points)"],
                ["quantity", "How many (empty: no limit)"],
              ] as const
            ).map(([key, label]) => (
              <Field key={key} label={label}>
                <input
                  className={inputClass}
                  value={reward[key]}
                  onChange={(e) =>
                    setReward({ ...reward, [key]: e.target.value })
                  }
                />
              </Field>
            ))}
            <button type="submit" className="btn btn-primary">
              Save reward
            </button>
          </form>
        )}
        {allRewards.length === 0 ? (
          <Empty>No rewards yet.</Empty>
        ) : (
          <ul className="divide-y divide-gray-200 dark:divide-gray-700">
            {[...allRewards]
              .sort((a, b) => a.pointsCost - b.pointsCost)
              .map((r) => (
                <li key={r.id} className="flex items-center gap-3 py-2">
                  <span className="min-w-0 flex-1">
                    <span
                      className={`font-medium ${r.isActive === false ? "line-through" : ""}`}
                    >
                      {r.name}
                    </span>
                    <span className="block text-sm text-gray-600 dark:text-gray-300">
                      {formatNumber(r.pointsCost, 0)} points
                      {r.remainingQuantity !== undefined &&
                        `, ${r.remainingQuantity} left`}
                      {r.description && `, ${r.description}`}
                    </span>
                  </span>
                  <button
                    type="button"
                    className="btn btn-outline !py-1.5 !text-sm"
                    onClick={() =>
                      saveReward({ ...r, isActive: r.isActive === false })
                    }
                  >
                    {r.isActive === false ? "Turn on" : "Turn off"}
                  </button>
                  <button
                    type="button"
                    className="p-2"
                    aria-label={`Change ${r.name}`}
                    onClick={() => edit(r)}
                  >
                    <Pencil size={16} />
                  </button>
                  <button
                    type="button"
                    className="p-2 text-red-600"
                    aria-label={`Delete ${r.name}`}
                    onClick={() => deleteReward(r.id)}
                  >
                    <Trash2 size={16} />
                  </button>
                </li>
              ))}
          </ul>
        )}
      </section>
    </div>
  );
}
