import { useEffect, useRef, useState } from "react";
import {
  mpesaStkPush,
  mpesaStkQuery,
  payheroQueryStatus,
  payheroStkPush,
  paymentOutcome,
} from "@/react-app/lib/integrations-client";
import {
  getMpesaConfig,
  getPayheroConfig,
} from "@/react-app/lib/mpesa-integration-service";

/**
 * The only proof that a gateway works: one real shilling from your own phone,
 * through the whole way, answered by M-PESA itself.
 */
export default function GatewayTest({
  provider,
  stationId,
}: {
  provider: "mpesa" | "payhero";
  stationId: string | undefined;
}) {
  const [phone, setPhone] = useState("");
  const [busy, setBusy] = useState(false);
  const [said, setSaid] = useState<{ ok?: boolean; text: string } | null>(null);
  const on = useRef(true);
  useEffect(() => {
    on.current = true;
    return () => {
      on.current = false;
    };
  }, []);

  const run = async () => {
    setBusy(true);
    setSaid({ text: "Sending the request…" });
    try {
      const mpesa = await getMpesaConfig(stationId);
      const payhero = await getPayheroConfig(stationId);
      const ask = {
        phoneNumber: phone,
        amount: 1,
        stationId,
        source: "gateway_test",
        idempotencyKey: crypto.randomUUID(),
      };
      const sent =
        provider === "mpesa"
          ? await mpesaStkPush(mpesa, {
              ...ask,
              accountReference: mpesa.accountReference || "FuelPro",
              transactionDesc: "Test",
            })
          : await payheroStkPush(payhero, { ...ask, transactionDesc: "Test" });
      const reference = String(
        (provider === "mpesa" ? sent.checkout_request_id : sent.reference) ||
          sent.checkout_request_id ||
          "",
      );
      if (!sent.success || !reference)
        throw new Error(sent.error || "The request was not accepted");
      const live = sent.live !== false;
      setSaid({
        text: `Enter your M-PESA PIN on ${phone} to pay KSh 1.`,
      });
      for (let i = 0; i < 20 && on.current; i++) {
        await new Promise((next) => setTimeout(next, 5000));
        const r =
          provider === "mpesa"
            ? await mpesaStkQuery(mpesa, reference, stationId)
            : await payheroQueryStatus(payhero, reference, stationId);
        const end = paymentOutcome(r);
        if (end === "paid")
          return setSaid({
            ok: live,
            text: live
              ? "It works. KSh 1 came in, and the till can take M-PESA payments."
              : "The test system answered. Choose Live above to take real money.",
          });
        if (end === "failed")
          return setSaid({
            ok: false,
            text: `Not paid: ${String(r.result_desc || "declined")}.`,
          });
      }
      setSaid({
        ok: false,
        text: "No answer from M-PESA. Check the phone, then try again.",
      });
    } catch (e) {
      setSaid({ ok: false, text: (e as Error).message });
    } finally {
      if (on.current) setBusy(false);
    }
  };

  return (
    <section
      aria-label="Try it with KSh 1"
      className="rounded-xl border border-gray-200 dark:border-gray-700 p-4 space-y-3"
    >
      <h4 className="font-semibold">Try it with KSh 1</h4>
      <p className="text-sm text-gray-600 dark:text-gray-300">
        Save first. Then ask your own phone for one real shilling, to be sure
        that customers can pay.
      </p>
      <div className="flex flex-wrap gap-2">
        <input
          type="tel"
          aria-label="Your phone number"
          value={phone}
          onChange={(e) => setPhone(e.target.value)}
          placeholder="Your phone number"
          className="flex-1 min-w-[180px] min-h-[44px] px-3 rounded-lg border border-gray-300 bg-white text-gray-900 dark:bg-gray-800 dark:border-gray-600 dark:text-white"
        />
        <button
          type="button"
          disabled={busy || phone.replace(/\D/g, "").length < 9}
          onClick={() => void run()}
          className="min-h-[44px] px-4 rounded-lg bg-green-700 text-white font-medium disabled:opacity-50"
        >
          {busy ? "Waiting…" : "Ask for KSh 1"}
        </button>
      </div>
      {said && (
        <p
          role="status"
          className={`text-sm font-medium ${said.ok ? "text-green-800 dark:text-green-300" : said.ok === false ? "text-red-700 dark:text-red-300" : ""}`}
        >
          {said.text}
        </p>
      )}
    </section>
  );
}
