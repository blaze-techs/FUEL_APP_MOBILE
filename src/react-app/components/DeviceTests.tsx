/**
 * Tries the devices that a browser can really reach: printer, scanner, serial
 * receipt printer, camera and microphone.
 */
import { useEffect, useRef, useState } from "react";
import { Camera, Mic, Printer, ScanBarcode, Usb } from "lucide-react";
import { Field, inputClass } from "@/react-app/components/ui/Bits";
import { useStations } from "@/react-app/context/StationContext";
import { toastError, toastSuccess } from "@/react-app/lib/toast";

type SerialPort = {
  open: (o: { baudRate: number }) => Promise<void>;
  close: () => Promise<void>;
  writable: WritableStream<Uint8Array> | null;
};
const serial = () =>
  (
    navigator as unknown as {
      serial?: { requestPort: () => Promise<SerialPort> };
    }
  ).serial;

/** A short receipt in the language that receipt printers share (ESC/POS). */
export function testReceipt(station: string, at: Date): Uint8Array {
  const line = (s: string) => [
    // These printers know plain letters only.
    ...[...s.normalize("NFKD")]
      .map((c) => c.charCodeAt(0))
      .filter((c) => c > 31 && c < 127),
    10,
  ];
  return new Uint8Array([
    27,
    64, // start afresh
    27,
    97,
    1, // in the middle
    ...line(station || "FuelPro"),
    ...line("Printer test"),
    ...line(at.toLocaleString("en-GB")),
    27,
    97,
    0,
    ...line("1234567890 ABCDEFGHIJ abcdefghij"),
    10,
    10,
    10,
    29,
    86,
    66,
    0, // cut
  ]);
}

const row =
  "flex flex-wrap items-center gap-3 border-t border-gray-100 py-3 first:border-0 dark:border-gray-700";
const text = "min-w-0 flex-1 basis-48 text-sm text-gray-700 dark:text-gray-200";

export default function DeviceTests() {
  const { currentStation } = useStations();
  const [speed, setSpeed] = useState(9600);
  const [scan, setScan] = useState("");
  const [read, setRead] = useState<{ code: string; fast: boolean } | null>(
    null,
  );
  const started = useRef(0);
  const [level, setLevel] = useState<number | null>(null);
  const [picture, setPicture] = useState(false);
  const video = useRef<HTMLVideoElement>(null);
  const stop = useRef<() => void>(() => {});
  useEffect(() => () => stop.current(), []);

  const paper = () => {
    const w = window.open("", "_blank", "width=380,height=500");
    if (!w) return toastError("The browser blocked the new window.");
    w.opener = null;
    w.document.title = "Printer test";
    const pre = w.document.createElement("pre");
    pre.textContent = `${currentStation?.name || "FuelPro"}\nPrinter test\n${new Date().toLocaleString()}\n\n1234567890\nABCDEFGHIJ abcdefghij`;
    w.document.body.append(pre);
    w.print();
  };
  const direct = async () => {
    let port: SerialPort | undefined;
    try {
      port = await serial()!.requestPort();
      await port.open({ baudRate: speed });
      const out = port.writable?.getWriter();
      if (!out) throw new Error("The printer does not take anything.");
      await out.write(testReceipt(currentStation?.name || "", new Date()));
      out.releaseLock();
      toastSuccess("The test was sent. Look at the printer.");
    } catch (e) {
      if ((e as Error).name !== "NotFoundError")
        toastError(`The printer did not answer: ${(e as Error).message}`);
    } finally {
      await port?.close().catch(() => null);
    }
  };
  const camera = async () => {
    stop.current();
    try {
      const s = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: "environment" },
      });
      setPicture(true);
      stop.current = () => {
        s.getTracks().forEach((t) => t.stop());
        setPicture(false);
      };
      if (video.current) {
        video.current.srcObject = s;
        await video.current.play();
      }
      toastSuccess("The camera works.");
    } catch {
      toastError("The camera could not be opened. Is it allowed?");
    }
  };
  const microphone = async () => {
    stop.current();
    try {
      const s = await navigator.mediaDevices.getUserMedia({ audio: true });
      const ctx = new AudioContext();
      const ear = ctx.createAnalyser();
      ctx.createMediaStreamSource(s).connect(ear);
      const buf = new Uint8Array(ear.fftSize);
      const t = setInterval(() => {
        ear.getByteTimeDomainData(buf);
        setLevel(Math.max(...buf.map((v) => Math.abs(v - 128))) / 128);
      }, 120);
      const end = () => {
        clearInterval(t);
        s.getTracks().forEach((x) => x.stop());
        void ctx.close();
        setLevel(null);
      };
      stop.current = end;
      setTimeout(end, 15_000);
    } catch {
      toastError("The microphone could not be opened. Is it allowed?");
    }
  };

  return (
    <section className="rounded-xl border border-gray-200 bg-white p-4 dark:border-gray-700 dark:bg-gray-800">
      <h3 className="font-semibold text-gray-900 dark:text-white">
        Try this device's equipment
      </h3>
      <div className={row}>
        <p className={text}>
          <b>Printer.</b> Any printer that this device knows.
        </p>
        <button type="button" className="btn btn-outline" onClick={paper}>
          <Printer size={16} /> Print a test
        </button>
      </div>
      <div className={row}>
        <p className={text}>
          <b>Receipt printer on a cable.</b>{" "}
          {serial()
            ? "Choose it when the browser asks."
            : "This browser cannot do that. Use Chrome or Edge on a computer."}
        </p>
        {serial() && (
          <>
            <select
              className={`${inputClass} w-auto`}
              aria-label="Speed"
              value={speed}
              onChange={(e) => setSpeed(Number(e.target.value))}
            >
              {[9600, 19200, 38400, 57600, 115200].map((n) => (
                <option key={n}>{n}</option>
              ))}
            </select>
            <button
              type="button"
              className="btn btn-outline"
              onClick={() => void direct()}
            >
              <Usb size={16} /> Connect and print
            </button>
          </>
        )}
      </div>
      <div className={row}>
        <Field
          label="Barcode scanner: tap here, then scan"
          className="flex-1 basis-60"
        >
          <input
            className={inputClass}
            value={scan}
            autoComplete="off"
            onChange={(e) => {
              if (!scan) started.current = Date.now();
              setScan(e.target.value);
            }}
            onKeyDown={(e) => {
              if (e.key !== "Enter" || !scan) return;
              e.preventDefault();
              // A scanner types far faster than a person.
              const each = (Date.now() - started.current) / scan.length;
              setRead({ code: scan, fast: each < 50 });
              setScan("");
            }}
          />
        </Field>
        {read && (
          <p role="status" className={text}>
            <ScanBarcode size={16} className="mr-1 inline" />
            {read.code}{" "}
            {read.fast
              ? "was scanned. The scanner works."
              : "was typed by hand, not scanned."}
          </p>
        )}
      </div>
      <div className={row}>
        <p className={text}>
          <b>Camera</b> for photos of documents and for QR codes.
        </p>
        <button
          type="button"
          className="btn btn-outline"
          onClick={() => (picture ? stop.current() : void camera())}
        >
          <Camera size={16} /> {picture ? "Stop" : "Try the camera"}
        </button>
        <video
          ref={video}
          muted
          playsInline
          className={picture ? "w-full max-w-xs rounded-lg" : "hidden"}
        />
      </div>
      <div className={row}>
        <p className={text}>
          <b>Microphone</b> for the phone in the Call Center.
        </p>
        {level !== null && (
          <span
            role="meter"
            aria-label="Loudness"
            aria-valuenow={Math.round(level * 100)}
            className="h-3 w-32 overflow-hidden rounded bg-gray-200 dark:bg-gray-700"
          >
            <span
              className="block h-full bg-emerald-600"
              style={{ width: `${Math.min(100, level * 200)}%` }}
            />
          </span>
        )}
        <button
          type="button"
          className="btn btn-outline"
          onClick={() => void microphone()}
        >
          <Mic size={16} /> Try the microphone
        </button>
      </div>
    </section>
  );
}
