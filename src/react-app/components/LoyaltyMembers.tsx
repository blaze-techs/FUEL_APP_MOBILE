/* The members: their points, rewards and what they have bought. The till finds
 * the same members by phone or card number. */
import {
  CreditCard,
  Download,
  FileText,
  Gift,
  MessageCircle,
  Pencil,
  Plus,
  Search,
  Trash2,
} from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import {
  Ask,
  Empty,
  Field,
  inputClass,
  Stat,
} from "@/react-app/components/ui/Bits";
import { useAuth } from "@/react-app/context/AuthContext";
import { useStations } from "@/react-app/context/StationContext";
import { useCustomerDebts } from "@/react-app/hooks/useCreditBook";
import { useStationFuelTypes } from "@/react-app/hooks/useStationFuelTypes";
import { getCurrencySymbol } from "@/react-app/lib/currency";
import { sameCustomer } from "@/react-app/lib/customer-records";
import { todayLocalISO } from "@/react-app/lib/dates";
import { downloadCsv } from "@/react-app/lib/forecourt-features";
import {
  samePhone,
  TIERS,
  toNextTier,
  type Member,
} from "@/react-app/lib/loyalty-member";
import { TIER_COLORS } from "@/react-app/lib/loyaltyProgram";
import { navigateToTab } from "@/react-app/lib/mpesa-integration-service";
import { buildWhatsAppWebUrl } from "@/react-app/lib/payslip-delivery";
import { recordDay } from "@/react-app/lib/record-fields";
import { toastError, toastSuccess } from "@/react-app/lib/toast";
import { useLoyalty, type MemberDetails } from "@/react-app/lib/useLoyalty";
import { formatNumber } from "@/react-app/utils/formatUtils";

const BLANK: Required<MemberDetails> = {
  name: "",
  phone: "",
  email: "",
  vehicleReg: "",
  preferredFuel: "Both",
  birthday: "",
  notes: "",
};

function MemberCard({
  m,
  onEdit,
  onDelete,
}: {
  m: Member;
  onEdit: () => void;
  onDelete: () => void;
}) {
  const { currentStation } = useStations();
  const { user } = useAuth();
  const {
    rewards,
    transactions,
    config,
    promo,
    redeemReward,
    spendPoints,
    adjustPoints,
  } = useLoyalty(currentStation?.id);
  const currency = getCurrencySymbol();
  const by = user?.name || user?.email?.split("@")[0] || "";
  const [points, setPoints] = useState("");
  const [why, setWhy] = useState("");
  const [spend, setSpend] = useState("");
  const next = toNextTier(m, config);
  const mine = transactions.filter((t) => t.customerId === m.id);
  const rate = promo?.redemptionRate || 0;
  const worth = rate > 0 ? Number(spend) / rate : 0;

  return (
    <div className="mt-3 space-y-4 rounded-lg bg-gray-50 p-3 dark:bg-gray-900/40">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat label="Points to use" value={formatNumber(m.points, 0)} />
        <Stat
          label="Points ever earned"
          value={formatNumber(m.lifetimePoints, 0)}
        />
        <Stat
          label="Spent"
          value={`${currency} ${formatNumber(m.totalSpent, 2)}`}
        />
        <Stat
          label="Visits"
          value={m.totalVisits}
          note={
            m.lastVisit
              ? `Last ${recordDay(m.lastVisit) || m.lastVisit}`
              : "None yet"
          }
        />
      </div>
      <p className="text-sm">
        Card {m.cardNumber}
        {m.joinDate && `, member since ${recordDay(m.joinDate) || m.joinDate}`}
        {m.birthday && `, birthday ${m.birthday}`}
        {config.tierBenefits?.[m.tier] &&
          `. ${m.tier}: ${config.tierBenefits[m.tier]}`}
      </p>
      {next && (
        <div>
          <div className="h-2 overflow-hidden rounded-full bg-gray-200 dark:bg-gray-700">
            <div
              className="h-full bg-amber-500"
              style={{
                width: `${Math.min(100, (next.value / next.goal) * 100)}%`,
              }}
            />
          </div>
          <p className="mt-1 text-sm">
            {config.tierBasis === "spend" ? `${currency} ` : ""}
            {formatNumber(next.left, 0)}
            {config.tierBasis === "spend" ? "" : " points"} to {next.tier}
          </p>
        </div>
      )}
      <div>
        <h4 className="mb-2 flex items-center gap-2 font-semibold">
          <Gift size={16} /> Rewards
        </h4>
        {rewards.length === 0 ? (
          <p className="text-sm">No rewards. Add them under Loyalty Tiers.</p>
        ) : (
          <ul className="grid gap-2 sm:grid-cols-2">
            {rewards.map((r) => (
              <li
                key={r.id}
                className="flex items-center gap-3 rounded-lg border border-gray-200 bg-white p-2 dark:border-gray-700 dark:bg-gray-800"
              >
                <span className="min-w-0 flex-1 text-sm">
                  <span className="font-medium">{r.name}</span>
                  <span className="block text-xs text-gray-600 dark:text-gray-300">
                    {formatNumber(r.pointsCost, 0)} points
                    {r.remainingQuantity !== undefined &&
                      `, ${r.remainingQuantity} left`}
                  </span>
                </span>
                <button
                  type="button"
                  className="btn btn-primary !py-1.5 !text-sm disabled:opacity-50"
                  disabled={
                    m.points < r.pointsCost || r.remainingQuantity === 0
                  }
                  onClick={() => {
                    if (redeemReward(m.id, r, by))
                      toastSuccess(`${r.name} given to ${m.name}.`);
                  }}
                >
                  Redeem
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
      <div className="grid gap-4 lg:grid-cols-2">
        {rate > 0 && (
          <form
            className="flex flex-wrap items-end gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              if (!spendPoints(m.id, Math.trunc(Number(spend)), worth, by))
                return toastError(`${m.name} has ${m.points} points.`);
              toastSuccess(
                `${currency} ${formatNumber(worth, 2)} off for ${m.name}.`,
              );
              setSpend("");
            }}
          >
            <Field label="Use points as money off">
              <input
                className={inputClass}
                inputMode="numeric"
                value={spend}
                onChange={(e) => setSpend(e.target.value)}
              />
            </Field>
            <button type="submit" className="btn btn-outline">
              {worth > 0 ? `Give ${currency} ${formatNumber(worth, 2)}` : "Use"}
            </button>
          </form>
        )}
        <form
          className="flex flex-wrap items-end gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            const n = Math.trunc(Number(points));
            if (!n)
              return toastError("Enter points, with a minus to take off.");
            adjustPoints(m.id, n, why.trim() || "Changed by hand", by);
            toastSuccess(
              `${n > 0 ? "Added" : "Took off"} ${Math.abs(n)} points.`,
            );
            setPoints("");
            setWhy("");
          }}
        >
          <Field label="Add or take off points">
            <input
              className={inputClass}
              inputMode="numeric"
              placeholder="50 or -50"
              value={points}
              onChange={(e) => setPoints(e.target.value)}
            />
          </Field>
          <Field label="Reason">
            <input
              className={inputClass}
              value={why}
              onChange={(e) => setWhy(e.target.value)}
            />
          </Field>
          <button type="submit" className="btn btn-outline">
            Save
          </button>
        </form>
      </div>
      {mine.length > 0 && (
        <div>
          <h4 className="mb-1 font-semibold">Points history</h4>
          <ul className="max-h-56 divide-y divide-gray-200 overflow-y-auto text-sm dark:divide-gray-700">
            {mine.slice(0, 50).map((t) => (
              <li key={t.id} className="flex gap-3 py-1.5">
                <span className="w-24 shrink-0">
                  {recordDay(t.processedAt)}
                </span>
                <span className="min-w-0 flex-1">{t.description}</span>
                <span
                  className={`tabular-nums font-semibold ${t.points < 0 ? "text-red-700 dark:text-red-400" : "text-emerald-700 dark:text-emerald-400"}`}
                >
                  {t.points > 0 ? "+" : ""}
                  {t.points}
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}
      <div className="flex flex-wrap gap-2">
        {m.phone && (
          <button
            type="button"
            className="btn btn-outline !py-1.5 !text-sm"
            onClick={() =>
              window.open(
                buildWhatsAppWebUrl(
                  m.phone,
                  `Hello ${m.name}, you have ${m.points} points at ${currentStation?.name || "our station"}. Your card number is ${m.cardNumber}.`,
                ),
                "_blank",
                "noopener",
              )
            }
          >
            <MessageCircle size={14} /> Send points
          </button>
        )}
        <button
          type="button"
          className="btn btn-outline !py-1.5 !text-sm"
          onClick={() =>
            navigateToTab("invoice", {
              customerName: m.name,
              customerPhone: m.phone,
              description:
                m.preferredFuel && m.preferredFuel !== "Both"
                  ? m.preferredFuel
                  : "Fuel",
            })
          }
        >
          <FileText size={14} /> Invoice
        </button>
        <button
          type="button"
          className="btn btn-outline !py-1.5 !text-sm"
          onClick={() =>
            navigateToTab("livetransaction", {
              phone: m.phone,
              account_reference: m.vehicleReg || m.name,
              transaction_desc: `Payment, ${m.name}`,
              openStkPush: true,
            })
          }
        >
          <CreditCard size={14} /> Collect by M-PESA
        </button>
        <button
          type="button"
          className="btn btn-outline !py-1.5 !text-sm"
          onClick={onEdit}
        >
          <Pencil size={14} /> Edit
        </button>
        <button
          type="button"
          className="btn btn-outline !py-1.5 !text-sm text-red-700 dark:text-red-400"
          onClick={onDelete}
        >
          <Trash2 size={14} /> Delete
        </button>
      </div>
    </div>
  );
}

export default function LoyaltyMembers() {
  const { currentStation } = useStations();
  const {
    customers,
    transactions,
    addCustomer,
    updateCustomer,
    deleteCustomer,
  } = useLoyalty(currentStation?.id);
  const { customers: known } = useCustomerDebts();
  const fuels = useStationFuelTypes(currentStation?.id);
  const currency = getCurrencySymbol();
  const [search, setSearch] = useState("");
  const [tier, setTier] = useState("all");
  const [sort, setSort] = useState<"points" | "spent" | "visits" | "name">(
    "points",
  );
  const [open, setOpen] = useState<string | null>(null);
  const [form, setForm] = useState<typeof BLANK | null>(null);
  const [editing, setEditing] = useState<string | null>(null);
  const [deleting, setDeleting] = useState<Member | null>(null);
  const [limit, setLimit] = useState(50);
  useEffect(() => setLimit(50), [search, tier, sort]);

  const shown = useMemo(() => {
    const q = search.trim().toLowerCase();
    return customers
      .filter(
        (c) =>
          (tier === "all" || c.tier === tier) &&
          (!q ||
            c.name.toLowerCase().includes(q) ||
            c.phone.includes(q) ||
            samePhone(c.phone, q) ||
            (c.vehicleReg || "").toLowerCase().includes(q) ||
            c.cardNumber.toLowerCase().includes(q)),
      )
      .sort((a, b) =>
        sort === "name"
          ? a.name.localeCompare(b.name)
          : sort === "spent"
            ? b.totalSpent - a.totalSpent
            : sort === "visits"
              ? b.totalVisits - a.totalVisits
              : b.points - a.points,
      );
  }, [customers, search, tier, sort]);

  // People you already sell to who are not members yet.
  const others = known.filter(
    (k) =>
      k.phone &&
      !customers.some(
        (c) => samePhone(c.phone, k.phone) || sameCustomer(c.name, k.name),
      ),
  );
  const used = -transactions
    .filter((t) => t.type === "redeem")
    .reduce((s, t) => s + t.points, 0);

  const field = (key: keyof typeof BLANK) => ({
    className: inputClass,
    value: form?.[key] ?? "",
    onChange: (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) =>
      setForm((f) => (f ? { ...f, [key]: e.target.value } : f)),
  });
  const save = () => {
    if (!form) return;
    if (!form.name.trim()) return toastError("Enter the name.");
    if (!form.phone.trim())
      return toastError("Enter the phone number. The till finds them by it.");
    const twin = customers.find(
      (c) => c.id !== editing && samePhone(c.phone, form.phone),
    );
    if (twin) return toastError(`${twin.name} already has this number.`);
    if (form.birthday && !/^\d{1,2}\/\d{1,2}$/.test(form.birthday.trim()))
      return toastError("Write the birthday as day/month, like 24/07.");
    const d = {
      ...form,
      name: form.name.trim(),
      phone: form.phone.trim(),
      birthday: form.birthday.trim(),
      vehicleReg: form.vehicleReg.trim().toUpperCase(),
    };
    if (editing) updateCustomer(editing, d);
    else setOpen(addCustomer(d).id);
    toastSuccess(editing ? "Member changed." : `${d.name} is now a member.`);
    setForm(null);
    setEditing(null);
  };

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat label="Members" value={customers.length} />
        <Stat
          label="Points still to use"
          value={formatNumber(
            customers.reduce((s, c) => s + c.points, 0),
            0,
          )}
          note={used ? `${formatNumber(used, 0)} used so far` : undefined}
        />
        <Stat
          label="Spent by members"
          value={`${currency} ${formatNumber(
            customers.reduce((s, c) => s + c.totalSpent, 0),
            2,
          )}`}
        />
        <Stat
          label="Visits"
          value={formatNumber(
            customers.reduce((s, c) => s + c.totalVisits, 0),
            0,
          )}
        />
      </div>

      <div className="flex flex-wrap gap-2">
        <div className="relative min-w-[12rem] flex-1">
          <Search
            size={16}
            className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-500"
          />
          <input
            aria-label="Search members"
            placeholder="Name, phone, vehicle or card"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className={`${inputClass} pl-9`}
          />
        </div>
        <select
          aria-label="Tier"
          className={`${inputClass} !w-auto`}
          value={tier}
          onChange={(e) => setTier(e.target.value)}
        >
          <option value="all">All tiers</option>
          {TIERS.map((t) => (
            <option key={t}>{t}</option>
          ))}
        </select>
        <select
          aria-label="Order"
          className={`${inputClass} !w-auto`}
          value={sort}
          onChange={(e) => setSort(e.target.value as typeof sort)}
        >
          <option value="points">Most points</option>
          <option value="spent">Most spent</option>
          <option value="visits">Most visits</option>
          <option value="name">Name</option>
        </select>
        <button
          type="button"
          className="btn btn-outline"
          disabled={!shown.length}
          onClick={() =>
            downloadCsv(`members-${todayLocalISO()}.csv`, [
              [
                "Name",
                "Phone",
                "Email",
                "Vehicle",
                "Card",
                "Tier",
                "Points",
                "Points ever",
                "Spent",
                "Visits",
                "Last visit",
                "Birthday",
                "Joined",
                "Notes",
              ],
              ...shown.map((c) => [
                c.name,
                c.phone,
                c.email,
                c.vehicleReg,
                c.cardNumber,
                c.tier,
                c.points,
                c.lifetimePoints,
                c.totalSpent,
                c.totalVisits,
                c.lastVisit,
                c.birthday,
                c.joinDate,
                c.notes,
              ]),
            ])
          }
        >
          <Download size={16} /> CSV
        </button>
        <button
          type="button"
          className="btn btn-primary"
          onClick={() => {
            setEditing(null);
            setForm(BLANK);
          }}
        >
          <Plus size={16} /> Add Customer
        </button>
      </div>

      {form && (
        <form
          className="card space-y-3"
          onSubmit={(e) => {
            e.preventDefault();
            save();
          }}
        >
          <h3 className="font-semibold">
            {editing ? "Change member" : "New member"}
          </h3>
          {!editing && others.length > 0 && (
            <Field label="Someone you already sell to">
              <select
                className={inputClass}
                value=""
                onChange={(e) => {
                  const k = others[Number(e.target.value)];
                  if (k)
                    setForm({
                      ...form,
                      name: k.name,
                      phone: k.phone,
                      email: k.email,
                    });
                }}
              >
                <option value="">Choose to fill in the details</option>
                {others.map((k, i) => (
                  <option key={k.name} value={i}>
                    {k.name}, {k.phone}
                  </option>
                ))}
              </select>
            </Field>
          )}
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            <Field label="Name *">
              <input {...field("name")} />
            </Field>
            <Field label="Phone *">
              <input {...field("phone")} inputMode="tel" />
            </Field>
            <Field label="Vehicle">
              <input {...field("vehicleReg")} />
            </Field>
            <Field label="Email">
              <input {...field("email")} type="email" />
            </Field>
            <Field label="Fuel">
              <select {...field("preferredFuel")}>
                <option value="Both">All fuels</option>
                {fuels.activeFuelTypes.map((f) => (
                  <option key={f.name} value={f.name}>
                    {fuels.labelOf(f.name) || f.name}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Birthday" hint="Day/month">
              <input {...field("birthday")} placeholder="24/07" />
            </Field>
            <Field label="Notes" className="sm:col-span-2 lg:col-span-3">
              <input {...field("notes")} />
            </Field>
          </div>
          <div className="flex gap-2">
            <button type="submit" className="btn btn-primary">
              {editing ? "Save changes" : "Save member"}
            </button>
            <button
              type="button"
              className="btn btn-outline"
              onClick={() => {
                setForm(null);
                setEditing(null);
              }}
            >
              Cancel
            </button>
          </div>
        </form>
      )}

      {shown.length === 0 ? (
        <Empty>
          {customers.length
            ? "No member matches."
            : "No members yet. Add one, and the till gives points when it sees the phone number."}
        </Empty>
      ) : (
        <ul className="space-y-2">
          {shown.slice(0, limit).map((m) => (
            <li key={m.id} className="card !p-3">
              <button
                type="button"
                aria-expanded={open === m.id}
                className="flex w-full flex-wrap items-center gap-x-4 gap-y-1 text-left"
                onClick={() => setOpen(open === m.id ? null : m.id)}
              >
                <span className="min-w-[9rem] flex-1">
                  <span className="font-semibold">{m.name || "No name"}</span>
                  <span className="block text-sm text-gray-600 dark:text-gray-300">
                    {[m.phone, m.vehicleReg].filter(Boolean).join(", ")}
                  </span>
                </span>
                <span
                  className={`rounded-full px-2 py-0.5 text-xs font-semibold ${TIER_COLORS[m.tier].bg} ${TIER_COLORS[m.tier].text}`}
                >
                  {m.tier}
                </span>
                <span className="w-28 text-right font-bold tabular-nums">
                  {formatNumber(m.points, 0)} points
                </span>
              </button>
              {open === m.id && (
                <MemberCard
                  m={m}
                  onEdit={() => {
                    setEditing(m.id);
                    setForm({
                      name: m.name,
                      phone: m.phone,
                      email: m.email || "",
                      vehicleReg: m.vehicleReg || "",
                      preferredFuel: m.preferredFuel,
                      birthday: m.birthday || "",
                      notes: m.notes || "",
                    });
                    window.scrollTo({ top: 0, behavior: "smooth" });
                  }}
                  onDelete={() => setDeleting(m)}
                />
              )}
            </li>
          ))}
        </ul>
      )}
      {shown.length > limit && (
        <button
          type="button"
          className="btn btn-outline w-full"
          onClick={() => setLimit(limit + 50)}
        >
          Show more ({shown.length - limit} left)
        </button>
      )}
      {deleting && (
        <Ask
          title={`Delete ${deleting.name}?`}
          yes="Delete member"
          onNo={() => setDeleting(null)}
          onYes={() => {
            deleteCustomer(deleting.id);
            toastSuccess("Member deleted.");
            setDeleting(null);
          }}
        >
          The member and {formatNumber(deleting.points, 0)} points are deleted
          for good.
        </Ask>
      )}
    </div>
  );
}
