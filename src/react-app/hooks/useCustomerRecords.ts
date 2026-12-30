/** Gathers one credit customer's records from the stores that hold them. */
import { useMemo } from "react";
import { useFuel } from "@/react-app/context/FuelContext";
import { useCloudKV } from "@/react-app/hooks/useCloudKV";
import {
  buildCustomerRecords,
  isNameShared,
  type CustomerRecord,
} from "@/react-app/lib/customer-records";
import type { StatementTxn } from "@/react-app/lib/credit-statement";

export function useCustomerRecords(
  account: { id: string; customerName?: string; name?: string } | null,
  stationId: string | undefined,
): { records: CustomerRecord[]; nameShared: boolean } {
  const { state } = useFuel();
  const { data: accounts } = useCloudKV<
    { customerName?: string; name?: string }[]
  >("credit_accounts", stationId, []);
  const { data: creditTransactions } = useCloudKV<StatementTxn[]>(
    "credit_transactions",
    stationId,
    [],
  );
  const { data: posTransactions } = useCloudKV<any[]>(
    "pos_transactions",
    stationId,
    [],
  );
  const { data: quotations } = useCloudKV<any[]>("quotations", stationId, []);
  const { data: receipts } = useCloudKV<any[]>(
    "custom_receipts",
    stationId,
    [],
  );

  const accountId = account?.id || "";
  const accountName = String(account?.customerName || account?.name || "");

  return useMemo(() => {
    if (!accountId) return { records: [], nameShared: false };
    const allAccountNames = (accounts || []).map((a) =>
      String(a.customerName || a.name || ""),
    );
    return {
      nameShared: isNameShared(accountName, allAccountNames),
      records: buildCustomerRecords({
        accountId,
        accountName,
        allAccountNames,
        creditTransactions: creditTransactions || [],
        clients: state.clients,
        currentSheet: {
          deliveredTo: state.deliveredTo,
          data: state.deliveryData,
        },
        invoices: state.invoices,
        posTransactions: posTransactions || [],
        quotations: quotations || [],
        receipts: receipts || [],
      }),
    };
  }, [
    accountId,
    accountName,
    accounts,
    creditTransactions,
    posTransactions,
    quotations,
    receipts,
    state.clients,
    state.deliveredTo,
    state.deliveryData,
    state.invoices,
  ]);
}
