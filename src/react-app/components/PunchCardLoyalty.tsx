/* Punch cards: a stamp a visit, and a reward when the card is full. A sale at
 * the till to a member with a card stamps it, once a day. */
import { sameName } from "@/react-app/lib/names";
import { Gift, Plus, Stamp, Trash2 } from "lucide-react";
import { useState } from "react";
import { Empty, Field, inputClass, Stat } from "@/react-app/components/ui/Bits";
import { useStations } from "@/react-app/context/StationContext";
import { useCloudKV } from "@/react-app/hooks/useCloudKV";
import { todayLocalISO } from "@/react-app/lib/dates";
import { toastError, toastSuccess } from "@/react-app/lib/toast";
import { useLoyalty, type PunchCard } from "@/react-app/lib/useLoyalty";

export default function PunchCardLoyalty() {
  const { currentStation } = useStations();
  const stationId = currentStation?.id;
  const { customers } = useLoyalty(stationId);
  const { data, setData: setCards } = useCloudKV<PunchCard[]>(
    "punch_cards",
    stationId,
    [],
  );
  const { data: goal, setData: setGoal } = useCloudKV<number>(
    "punch_card_goal",
    stationId,
    10,
  );
  const cards = Array.isArray(data) ? data : [];
  const target = Number(goal) > 0 ? Number(goal) : 10;
  const [name, setName] = useState("");
  const [reward, setReward] = useState("");
  const [newGoal, setNewGoal] = useState("");
  const full = cards.filter((c) => c.visits >= target);

  const change = (id: string, d: Partial<PunchCard>) =>
    setCards((list) =>
      (list || []).map((c) => (c.id === id ? { ...c, ...d } : c)),
    );
  const add = () => {
    const who = name.trim();
    if (!who) return toastError("Choose or type the customer.");
    if (cards.some((c) => sameName("customer", c.customerName, who)))
      return toastError(`${who} already has a card.`);
    const member = customers.find((c) => sameName("customer", c.name, who));
    setCards((list) => [
      {
        id: `pc_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`,
        customerName: who,
        customerId: member?.id,
        visits: 0,
        reward: reward.trim() || "Free reward",
      },
      ...(list || []),
    ]);
    setName("");
    toastSuccess(`Punch card made for ${who}.`);
  };

  return (
    <section className="space-y-4">
      <div>
        <h3 className="flex items-center gap-2 text-lg font-bold">
          <Gift size={18} /> Punch cards
        </h3>
        <p className="text-sm text-gray-600 dark:text-gray-300">
          {target} visits fill a card. The till stamps the cards of members; use
          Stamp for everyone else.
        </p>
      </div>
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
        <Stat label="Cards" value={cards.length} />
        <Stat
          label="Full, ready to redeem"
          value={full.length}
          tone={full.length ? "good" : "plain"}
        />
        <Stat
          label="Rewards given"
          value={cards.reduce((s, c) => s + (c.redeemed || 0), 0)}
        />
      </div>
      <div className="card grid items-end gap-3 sm:grid-cols-2 lg:grid-cols-5">
        <Field label="Customer">
          <input
            className={inputClass}
            list="punch-members"
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
          <datalist id="punch-members">
            {customers.map((c) => (
              <option key={c.id} value={c.name} />
            ))}
          </datalist>
        </Field>
        <Field label="Reward">
          <input
            className={inputClass}
            placeholder="e.g. Free 5 L of fuel"
            value={reward}
            onChange={(e) => setReward(e.target.value)}
          />
        </Field>
        <button type="button" className="btn btn-primary" onClick={add}>
          <Plus size={16} /> New card
        </button>
        <Field label="Visits to fill a card">
          <input
            className={inputClass}
            inputMode="numeric"
            placeholder={String(target)}
            value={newGoal}
            onChange={(e) => setNewGoal(e.target.value)}
          />
        </Field>
        <button
          type="button"
          className="btn btn-outline"
          onClick={() => {
            const n = Math.trunc(Number(newGoal));
            if (!(n >= 1 && n <= 100))
              return toastError("Enter a number from 1 to 100.");
            setGoal(n);
            setNewGoal("");
            toastSuccess(`${n} visits now fill a card.`);
          }}
        >
          Set
        </button>
      </div>
      {cards.length === 0 ? (
        <Empty>No punch cards yet.</Empty>
      ) : (
        <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {cards.map((c) => {
            const done = c.visits >= target;
            return (
              <li key={c.id} className="card space-y-2 !p-3">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <p className="font-semibold">{c.customerName}</p>
                    <p className="text-sm text-gray-600 dark:text-gray-300">
                      {c.reward}
                    </p>
                  </div>
                  <button
                    type="button"
                    aria-label={`Delete the card of ${c.customerName}`}
                    className="p-1 text-red-600"
                    onClick={() =>
                      setCards((list) =>
                        (list || []).filter((x) => x.id !== c.id),
                      )
                    }
                  >
                    <Trash2 size={16} />
                  </button>
                </div>
                <div
                  className="flex flex-wrap gap-1"
                  role="img"
                  aria-label={`${c.visits} of ${target} stamps`}
                >
                  {Array.from({ length: Math.min(target, 20) }, (_, i) => (
                    <span
                      key={i}
                      className={`h-4 w-4 rounded-full border ${i < (c.visits / target) * Math.min(target, 20) ? "border-amber-600 bg-amber-500" : "border-gray-400"}`}
                    />
                  ))}
                </div>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-sm tabular-nums">
                    {Math.min(c.visits, target)} of {target}
                  </span>
                  {done ? (
                    <button
                      type="button"
                      className="btn btn-primary !py-1.5 !text-sm"
                      onClick={() => {
                        change(c.id, {
                          visits: 0,
                          redeemed: (c.redeemed || 0) + 1,
                        });
                        toastSuccess(`${c.reward} given to ${c.customerName}.`);
                      }}
                    >
                      Redeem
                    </button>
                  ) : (
                    <button
                      type="button"
                      className="btn btn-outline !py-1.5 !text-sm"
                      onClick={() =>
                        change(c.id, {
                          visits: c.visits + 1,
                          lastStamp: todayLocalISO(),
                        })
                      }
                    >
                      <Stamp size={14} /> Stamp
                    </button>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
