/**
 * How a station can be paid, from its own settings. Without imports: the
 * server reads it for the partner pages.
 */
/**
 * A payment channel the customer can actually use — Paybill/Till number or
 * bank details. Only ever what the station configured; a wrong paybill number
 * sends the customer's money to a stranger, so nothing is ever inferred.
 */
export interface PortalPaymentMethod {
  kind: "paybill" | "till" | "bank";
  label: string;
  number: string;
  accountRef?: string;
}

/**
 * Build the payment channels worth showing, from the station's own
 * integration config.
 *
 * Only an ENABLED integration with a non-empty shortcode/till qualifies: a
 * disabled or half-configured gateway must not appear as a way to pay, or the
 * customer sends money into a void. Kenya-station data, so it is offered only
 * when the config exists at all — a US station has none and simply gets no
 * payment section.
 */
export function buildPaymentMethods(input: {
  mpesa?: {
    enabled?: boolean;
    shortcode?: string;
    type?: string;
    accountReference?: string;
  } | null;
  kopokopo?: { enabled?: boolean; tillNumber?: string } | null;
  /** The bank account in Settings, Business. */
  bank?: {
    bankName?: string;
    branchName?: string;
    accountHolder?: string;
    accountNumber?: string;
  } | null;
}): PortalPaymentMethod[] {
  const out: PortalPaymentMethod[] = [];
  const mpesa = input.mpesa;
  if (mpesa?.enabled && String(mpesa.shortcode || "").trim()) {
    out.push({
      kind: mpesa.type === "buy_goods" ? "till" : "paybill",
      label: mpesa.type === "buy_goods" ? "M-PESA Buy Goods" : "M-PESA Paybill",
      number: String(mpesa.shortcode).trim(),
      accountRef: mpesa.accountReference
        ? String(mpesa.accountReference).trim()
        : undefined,
    });
  }
  const kopo = input.kopokopo;
  if (kopo?.enabled && String(kopo.tillNumber || "").trim()) {
    out.push({
      kind: "till",
      label: "M-PESA Till (Kopo Kopo)",
      number: String(kopo.tillNumber).trim(),
    });
  }
  const bank = input.bank;
  if (bank?.bankName?.trim() && bank.accountNumber?.trim())
    out.push({
      kind: "bank",
      label: [bank.bankName, bank.branchName]
        .map((x) => x?.trim())
        .filter(Boolean)
        .join(", "),
      number: bank.accountNumber.trim(),
      accountRef: bank.accountHolder?.trim() || undefined,
    });
  return out;
}

export interface PayDetails {
  till: string;
  paybill: string;
  payAccount: string;
  bank: string;
  acName: string;
  acNo: string;
  manager: string;
}

export const NO_PAY: PayDetails = {
  till: "",
  paybill: "",
  payAccount: "",
  bank: "",
  acName: "",
  acNo: "",
  manager: "",
};

/**
 * What was saved as it is. Before the first time, each empty field takes the
 * first value known from the other places, in their order.
 */
export function payDetails(
  saved: Partial<PayDetails> | null | undefined,
  others: Array<Partial<PayDetails> | null | undefined>,
): PayDetails {
  const clean = (v: unknown) => String(v ?? "").trim();
  const out = { ...NO_PAY };
  for (const k of Object.keys(NO_PAY) as Array<keyof PayDetails>)
    out[k] = saved
      ? clean(saved[k])
      : clean(others.find((o) => clean(o?.[k]))?.[k]);
  return out;
}

/** The same numbers on the pages of customers, when Settings has none. */
export const payMethods = (p: PayDetails): PortalPaymentMethod[] => [
  ...(p.till
    ? [{ kind: "till" as const, label: "M-PESA Buy Goods", number: p.till }]
    : []),
  ...(p.paybill
    ? [
        {
          kind: "paybill" as const,
          label: "M-PESA Paybill",
          number: p.paybill,
          accountRef: p.payAccount || undefined,
        },
      ]
    : []),
  ...(p.acNo
    ? [
        {
          kind: "bank" as const,
          label: p.bank || "Bank",
          number: p.acNo,
          accountRef: p.acName || undefined,
        },
      ]
    : []),
];

/** Everything together. What the reminder letters say fills what is missing. */
export function payWays(s: {
  mpesa?: Parameters<typeof buildPaymentMethods>[0]["mpesa"];
  kopokopo?: Parameters<typeof buildPaymentMethods>[0]["kopokopo"];
  bank?: Parameters<typeof buildPaymentMethods>[0]["bank"];
  details?: Partial<PayDetails> | null;
}): PortalPaymentMethod[] {
  const out = buildPaymentMethods(s);
  const has = (kinds: string[]) => out.some((m) => kinds.includes(m.kind));
  const noMpesa = !has(["till", "paybill"]);
  const noBank = !has(["bank"]);
  return [
    ...out,
    ...payMethods(payDetails(s.details, [])).filter((m) =>
      m.kind === "bank" ? noBank : noMpesa,
    ),
  ];
}
