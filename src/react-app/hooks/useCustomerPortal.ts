/**
 * The account pages of credit customers: who has one, what it shows, and
 * keeping them the same as the books.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useFuel } from "@/react-app/context/FuelContext";
import { useStations } from "@/react-app/context/StationContext";
import { useNamesVersion } from "@/react-app/hooks/useNames";
import { useCloudKV } from "@/react-app/hooks/useCloudKV";
import { resolveCurrencySymbol } from "@/react-app/lib/currency";
import type { StatementTxn } from "@/react-app/lib/credit-statement";
import {
  createCustomerPortalLink,
  listCustomerPortalLinks,
  normalizePortalConfig,
  type CreditAccountInput,
  type CreditTransactionInput,
  type CustomerPortalConfig,
  type InvoiceInput,
} from "@/react-app/lib/customer-portal-service";
import {
  buildCustomerRecords,
  isNameShared,
  namesOf,
  sameCustomer,
} from "@/react-app/lib/customer-records";
import { statementSheets } from "@/react-app/lib/delivery-ledger";
import { stationFacts } from "@/react-app/lib/mini-site-service";
import { creditBalance } from "@/react-app/lib/record-fields";
import { isWindowVisible } from "@/react-app/lib/visibility";

export type PortalLink = Awaited<
  ReturnType<typeof listCustomerPortalLinks>
>[number];
type Row = Record<string, any>;
const NONE: Row[] = [];

/** Everything the pages are made of, and how to make one. */
export function usePortalPages() {
  const { state } = useFuel();
  const { currentStation } = useStations();
  const stationId = currentStation?.id;
  const accounts = useCloudKV<CreditAccountInput[]>(
    "credit_accounts",
    stationId,
    NONE as CreditAccountInput[],
  );
  const entries = useCloudKV<StatementTxn[]>(
    "credit_transactions",
    stationId,
    NONE as StatementTxn[],
  );
  const sales = useCloudKV<Row[]>("pos_transactions", stationId, NONE);
  const quotes = useCloudKV<Row[]>("quotations", stationId, NONE);
  const receipts = useCloudKV<Row[]>("custom_receipts", stationId, NONE);
  const settings = useCloudKV<CustomerPortalConfig | null>(
    "customer_portal_config",
    stationId,
    null,
  );
  const config = useMemo(
    () => normalizePortalConfig(settings.data),
    [settings.data],
  );
  const company = state.companyData;
  const facts = useMemo(
    () => stationFacts(currentStation, company),
    [currentStation, company],
  );
  const currency = resolveCurrencySymbol(
    company?.currency,
    currentStation?.currency,
  );
  // A new list when two names became one, so that all below is worked out again.
  const spelling = useNamesVersion();
  const list = useMemo(
    () => (Array.isArray(accounts.data) ? [...accounts.data] : []),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [accounts.data, spelling],
  );
  const names = useMemo(() => list.flatMap(namesOf), [list]);
  const loading =
    accounts.loading ||
    entries.loading ||
    sales.loading ||
    quotes.loading ||
    receipts.loading ||
    settings.loading;

  const recordsOf = useCallback(
    (a: CreditAccountInput) =>
      buildCustomerRecords({
        accountId: a.id,
        accountName: String(a.customerName || a.name || ""),
        otherNames: a.otherNames || [],
        allAccountNames: names,
        creditTransactions: entries.data || [],
        clients: state.clients,
        currentSheet: {
          deliveredTo: state.deliveredTo,
          data: state.deliveryData,
        },
        invoices: state.invoices,
        posTransactions: sales.data || [],
        quotations: quotes.data || [],
        receipts: receipts.data || [],
      }),
    [
      names,
      entries.data,
      sales.data,
      quotes.data,
      receipts.data,
      state.clients,
      state.deliveredTo,
      state.deliveryData,
      state.invoices,
    ],
  );

  // Read only when asked for, not at every letter typed in a statement.
  const books = useRef(state);
  books.current = state;
  /** Names on statements and invoices that belong to no account. */
  const strangersOf = useCallback(() => {
    const seen: string[] = [];
    const add = (v: unknown) => {
      const name = String(v ?? "").trim();
      if (
        name &&
        !names.some((x) => sameCustomer(x, name)) &&
        !seen.some((x) => sameCustomer(x, name))
      )
        seen.push(name);
    };
    for (const s of statementSheets(books.current)) add(s.name);
    for (const inv of Object.values(books.current.invoices || {}) as Row[])
      add(inv?.customer?.name || inv?.customerName);
    for (const list of [sales.data, quotes.data, receipts.data])
      for (const r of Array.isArray(list) ? list : []) add(r?.customerName);
    return seen.sort((a, b) => a.localeCompare(b));
  }, [names, sales.data, quotes.data, receipts.data]);

  /** Makes the page of a customer, or puts today's figures on the old one. */
  const put = useCallback(
    (a: CreditAccountInput, link?: PortalLink, expiresAt?: string) => {
      const shared = namesOf(a).some((x) => isNameShared(x, names));
      return createCustomerPortalLink({
        account: { ...a, balance: creditBalance(a) },
        transactions: (entries.data ||
          []) as unknown as CreditTransactionInput[],
        // Invoices are found by name: not when two customers share one.
        invoices: shared
          ? []
          : Object.entries(state.invoices || {}).map(
              ([number, invoice]) =>
                ({ number, ...(invoice as object) }) as InvoiceInput,
            ),
        station: {
          name: facts.name,
          phone: facts.phone,
          email: facts.email,
          logo: facts.logo,
          country: facts.country,
        },
        bank: company,
        stationId,
        records: recordsOf(a),
        currencySymbol: currency,
        expiryDays: config.expiryDays,
        ...(link && {
          existing: { ...link, expiresAt: expiresAt || link.expiresAt },
          shown: expiresAt ? undefined : link.document,
        }),
      });
    },
    [
      names,
      entries.data,
      state.invoices,
      facts,
      company,
      stationId,
      recordsOf,
      currency,
      config.expiryDays,
    ],
  );

  return {
    stationId,
    accounts: list,
    entries: entries.data || [],
    loading,
    config,
    setConfig: (c: Partial<CustomerPortalConfig>) =>
      settings.setData({ ...config, ...c }),
    facts,
    currency,
    recordsOf,
    strangersOf,
    /** Link another spelling to an account, or take it off again. */
    setOtherNames: (id: string, otherNames: string[]) =>
      accounts.setData((l) =>
        (l || []).map((a) => (a.id === id ? { ...a, otherNames } : a)),
      ),
    company,
    nameShared: (a: CreditAccountInput) =>
      namesOf(a).some((x) => isNameShared(x, names)),
    put,
  };
}

/** The links that were given out, newest first. */
export function usePortalLinks(stationId: string | undefined) {
  const [links, setLinks] = useState<PortalLink[]>([]);
  const [loading, setLoading] = useState(true);
  const reload = useCallback(async () => {
    if (!stationId) return;
    const all = await listCustomerPortalLinks({ stationId });
    setLinks(all.filter((l) => !l.stationId || l.stationId === stationId));
    setLoading(false);
  }, [stationId]);
  useEffect(() => {
    setLoading(true);
    setLinks([]);
    void reload();
  }, [reload]);
  return { links, loading, reload };
}

/** Puts new purchases and payments on the pages that customers have. */
export function usePortalInStep(): void {
  const pages = usePortalPages();
  const { put, stationId } = pages;
  const ready = !pages.loading && pages.config.inStep && !!stationId;
  const now = useRef(pages);
  now.current = pages;
  const next = useRef(0);
  const busy = useRef(false);
  useEffect(() => {
    if (!ready) return;
    let on = true;
    let timer: ReturnType<typeof setTimeout>;
    const run = async () => {
      if (!on) return;
      if (busy.current || !isWindowVisible()) {
        timer = setTimeout(run, 60_000);
        return;
      }
      busy.current = true;
      next.current = Date.now() + 120_000;
      try {
        const links = (await listCustomerPortalLinks({ stationId })).filter(
          (l) => !l.expired && !l.revoked && l.document,
        );
        for (const l of links) {
          const a = now.current.accounts.find((x) => x.id === l.accountId);
          // Another station was opened meanwhile: its books are not these.
          if (!on || now.current.stationId !== stationId) break;
          if (a) await now.current.put(a, l);
        }
      } catch {
        /* the next change tries again */
      } finally {
        busy.current = false;
      }
    };
    // `put` is a new one after every change of the books. Not for every
    // change by itself, and at most once in two minutes.
    timer = setTimeout(run, Math.max(20_000, next.current - Date.now()));
    return () => {
      on = false;
      clearTimeout(timer);
    };
  }, [ready, stationId, put]);
}
