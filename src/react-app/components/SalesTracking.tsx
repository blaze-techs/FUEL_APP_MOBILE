import { useState, useRef, useCallback, useMemo, useEffect } from "react";
import { parseInputNumber } from "@/react-app/utils/inputUtils";
import {
  KENYA_BASE_PRICES,
  normalizeFuelType,
  getFuelLabel,
  getFuelCode,
  isPlausibleStationPrice,
  type CanonicalFuelType,
} from "@/react-app/config/pricing";
import {
  Plus,
  Save,
  Trash2,
  BarChart3,
  Camera,
  Upload,
  Loader2,
  Check,
  Image,
  Pencil,
  AlertCircle,
  CheckCircle2,
  Sparkles,
  Calendar,
  Fuel,
  Tag,
  Cloud,
  RefreshCw,
  TrendingUp,
  Receipt,
  Edit3,
  AlertTriangle,
} from "lucide-react";
import { useFuel } from "@/react-app/context/FuelContext";
import { useStations } from "@/react-app/context/StationContext";
import { useStationFuelTypes } from "@/react-app/hooks/useStationFuelTypes";
import ExportDropdown from "@/react-app/components/ExportDropdown";
import {
  exportSalesPDF,
  exportSalesExcel,
  exportSalesTXT,
} from "@/react-app/utils/exportUtils";
import { formatNumber } from "@/react-app/utils/formatUtils";
import {
  getCurrencySymbol,
  resolveCurrencySymbol,
} from "@/react-app/lib/currency";
import {
  onTabPayload,
  switchToTab,
} from "@/react-app/lib/mpesa-integration-service";
import ImageCropper from "@/react-app/components/ImageCropper";
import { toastSuccess, toastError } from "@/react-app/lib/toast";
import { ocrImage, extractPdfTextSmart } from "@/react-app/lib/ocr-service";
import {
  geminiExtractFuelSales,
  fuelGeminiResultToSalesText,
  type GeminiFuelResult,
} from "@/react-app/lib/gemini-vision-ocr";
import { extractSalesSheetFromText } from "@/react-app/lib/sales-scan-parser";
import {
  mergeScannedPumps,
  scannedPumpsNeedReview,
} from "@/react-app/lib/sales-scan-apply";
import { hasBackwardCounters, meterDelta } from "@/react-app/lib/meter-delta";
import {
  parseShiftReconciliationWorkbook,
  type ShiftReconciliationWorkbook,
} from "@/react-app/lib/shift-reconciliation-workbook";
import { todayLocalISO } from "@/react-app/lib/dates";
import {
  createShiftPhotoThumbnail,
  loadOriginalShiftPhotos,
  rotatePhotoFile,
  saveOriginalShiftPhotos,
  type SavedShiftPhotoThumbnail,
} from "@/react-app/lib/shift-photos";
import {
  closeShift,
  draftFromRecord,
  isFinalised,
  lastReadShift,
} from "@/react-app/lib/shift-close";
import ShiftFormats from "@/react-app/components/ShiftFormats";
import ShiftCloser from "@/react-app/components/ShiftCloser";
import BatchEntry from "@/react-app/components/BatchEntry";
import MonthlySalesReport from "@/react-app/components/MonthlySalesReport";

interface ExtractedFieldEvidence {
  field: string;
  value: number | string;
  sourcePhoto: string;
  confidence: "high" | "medium" | "low";
  evidence: string;
}

interface ExtractedPump {
  name: string;
  fuelType: string;
  openingReading: number | null;
  closingReading: number | null;
  openingLitres: number | null;
  closingLitres: number | null;
  salesAmount: number | null;
  salesLitres: number | null;
  confidence?: "high" | "medium" | "low";
  evidence?: string;
}

interface ExtractedExpense {
  name: string;
  amount: number | null;
  confidence?: "high" | "medium" | "low";
  evidence?: string;
}

interface ScanResultData {
  date?: string;
  shift?: string;
  pumps?: ExtractedPump[];
  pmsPumps?: any[];
  agoPumps?: any[];
  expenses?: ExtractedExpense[];
  totalSales?: number;
  tillAmounts?: number[];
  tillAmount?: number;
  tillReportedAmount?: number;
  tillPayment?: number;
  cashAmount?: number;
  fuelPricing?: Record<string, number>;
  tanks?: Array<{
    fuelType: string;
    opening?: number;
    closing?: number;
    confidence?: "high" | "medium" | "low";
    evidence?: string;
    sourcePhoto?: string;
  }>;
  fieldEvidence?: ExtractedFieldEvidence[];
  otherDetails?: Array<{ label: string; value: number }>;
  confidence?: string;
  additionalNotes?: string;
  /** The text OCR actually read, so an odd layout can be diagnosed. */
  rawText?: string;
}

type ScanStep = "idle" | "uploading" | "analyzing" | "review" | "error";

/**
 * Cash in hand implied by a scan: scanned pump revenue minus scanned expenses
 * minus till. Returns null when no pumps were read, because revenue would be
 * unknown and any comparison would be misleading.
 */
function projectedCashFromScan(
  data: ScanResultData,
  fallbackTill: number,
): number | null {
  if (
    data.expenses?.some(
      (expense) => expense.amount == null || !Number.isFinite(expense.amount),
    ) ||
    !data.pumps?.length ||
    data.pumps.some(
      (pump) =>
        pump.salesAmount == null ||
        !Number.isFinite(pump.salesAmount) ||
        pump.salesAmount < 0 ||
        pump.openingReading == null ||
        pump.closingReading == null ||
        pump.openingLitres == null ||
        pump.closingLitres == null ||
        (pump.openingReading != null &&
          pump.closingReading != null &&
          pump.closingReading < pump.openingReading) ||
        (pump.openingLitres != null &&
          pump.closingLitres != null &&
          pump.closingLitres < pump.openingLitres),
    )
  )
    return null;
  const revenue = data.pumps.reduce(
    (s, p) => s + Number(p.salesAmount || 0),
    0,
  );
  const expenses = (data.expenses || []).reduce(
    (s, e) => s + Number(e.amount || 0),
    0,
  );
  const till = data.tillAmount ?? data.tillPayment ?? fallbackTill;
  return revenue - expenses - till;
}

export default function SalesTracking() {
  const { state, dispatch } = useFuel();
  const { currentStation } = useStations();
  const currencySymbol = resolveCurrencySymbol(
    state.companyData?.currency,
    currentStation?.currency,
  );
  // Dynamic fuel-type support: read the station's configured fuel types so
  // the pump tables, pricing inputs, and per-fuel summaries are NOT hardcoded
  // to PMS/AGO. A station with Kerosene/LPG/V-Power etc. gets its own pump
  // table per fuel type.
  // NOTE: prefer the real StationContext station id (currentStation?.id) —
  // that is the id FuelTypesManager writes fuel_types_config under. The
  // FuelContext `state.currentStationId` is a legacy "default_station" value
  // that resolves to a DIFFERENT (empty) cloud row.
  const stationId = currentStation?.id ?? state.currentStationId ?? undefined;
  const continuitySourceKey = useMemo(
    // The last shift that was saved, even when the one just before was skipped.
    () =>
      lastReadShift(state.salesHistory, `${state.salesDate}_${state.shift}`) ??
      "",
    [state.salesHistory, state.salesDate, state.shift],
  );
  const continuitySourceRecord = state.salesHistory?.[
    continuitySourceKey
  ] as any;
  // Once a predecessor shift exists, opening readings are inherited and locked.
  // The first-ever shift remains manually seedable.
  const continuityLocked = Boolean(continuitySourceRecord);
  const fuelTypeApi = useStationFuelTypes(stationId);
  // Country of the station, used to reject a foreign-market legacy price.
  const detectedCountry = (
    currentStation?.country ||
    state.companyData?.country ||
    ""
  ).toUpperCase();

  /**
   * The fuel types this station tracks pumps for. Built from the configured
   * fuel_types_config (canonical-normalized). A station with 3 fuel types
   * (e.g. Kerosene, V-Power, LPG) gets exactly 3 pump tables — no hardcoded
   * PMS/AGO. Petrol + diesel are included ONLY as a first-run fallback when
   * the station has not yet configured ANY fuel types (legacy compatibility).
   */
  const trackedFuelTypes: CanonicalFuelType[] = useMemo(() => {
    const active = fuelTypeApi.activeFuelTypes;
    const set = new Set<CanonicalFuelType>();
    for (const ft of active) {
      const c = fuelTypeApi.canonicalOf(ft.name);
      if (c) set.add(c);
    }
    // First-run fallback: if the station has NOT configured any fuel types
    // yet, show the legacy petrol + diesel tables so the screen is never
    // empty. Once fuel types ARE configured, ONLY those appear (the user's
    // actual fuel mix — e.g. Kerosene/V-Power/LPG with no petrol/diesel).
    if (set.size === 0) {
      set.add("petrol");
      set.add("diesel");
    }
    return Array.from(set);
  }, [fuelTypeApi]);

  const [view, setView] = useState<"close" | "month" | "form" | "history">(
    "close",
  );
  /** Manual Entry: one shift in the form, or many reports at once. */
  const [entryMode, setEntryMode] = useState<"single" | "batch">("single");
  /** Bumped when another screen hands reports over, to start Batch afresh. */
  const [batchRun, setBatchRun] = useState(0);
  const [pages, setPages] = useState<{ id: string; files: File[] } | null>(
    null,
  );
  useEffect(() => {
    let last = "";
    return onTabPayload("sales", (raw) => {
      const p = (raw || {}) as { intake?: string; files?: File[] };
      // The same hand-over is announced several times.
      if (!p.intake || p.intake === last) return;
      last = p.intake;
      if (p.files) {
        setView("close");
        setPages({ id: p.intake, files: p.files });
      } else {
        setView("form");
        setEntryMode("batch");
        setBatchRun((n) => n + 1);
      }
    });
  }, []);
  /** Shift picked in History, to open in Close Shift. */
  const [openKey, setOpenKey] = useState<string | null>(null);
  const [tillBreakdown, setTillBreakdown] = useState<number[]>([]);
  /** From the page: its total and the cash counted. Null when not written. */
  const [counted, setCounted] = useState<{
    total: number | null;
    cash: number | null;
  }>({ total: null, cash: null });
  const [scanStep, setScanStep] = useState<ScanStep>("idle");
  const [scanProgress, setScanProgress] = useState(0);
  const [scanResult, setScanResult] = useState<ScanResultData | null>(null);
  const [editableResult, setEditableResult] = useState<ScanResultData | null>(
    null,
  );
  const [scanError, setScanError] = useState<string | null>(null);
  const [scanSuggestion, setScanSuggestion] = useState<string | null>(null);
  const [pendingFile, setPendingFile] = useState<File | null>(null);
  const [showCropper, setShowCropper] = useState(false);
  const [isDragging, setIsDragging] = useState(false);
  const [showScanPanel, setShowScanPanel] = useState(false);
  const [textRecord, setTextRecord] = useState("");
  const [excelFile, setExcelFile] = useState<File | null>(null);
  const [excelImport, setExcelImport] =
    useState<ShiftReconciliationWorkbook | null>(null);
  const [excelImporting, setExcelImporting] = useState(false);
  const [saveStatus, setSaveStatus] = useState<"idle" | "saving" | "synced">(
    "idle",
  );
  const [loadedRecordKey, setLoadedRecordKey] = useState<string | null>(null);
  /**
   * Prices of the shift on the form, where they are not the station's: a saved
   * shift keeps its own, and a sheet can show another one. They never become
   * the station's price.
   */
  const [shiftPrices, setShiftPrices] = useState<Record<string, number>>({});
  const [selectedPhotos, setSelectedPhotos] = useState<File[]>([]);
  const [photoRotations, setPhotoRotations] = useState<number[]>([]);
  const [photoPreviewUrls, setPhotoPreviewUrls] = useState<string[]>([]);
  const [photoThumbnails, setPhotoThumbnails] = useState<
    SavedShiftPhotoThumbnail[]
  >([]);
  const [photoThumbnailsPending, setPhotoThumbnailsPending] = useState(false);
  const [photoThumbnailError, setPhotoThumbnailError] = useState<string | null>(
    null,
  );
  const [retakePhotoIndex, setRetakePhotoIndex] = useState<number | null>(null);
  useEffect(() => {
    const urls = selectedPhotos.map((file) => URL.createObjectURL(file));
    setPhotoPreviewUrls(urls);
    return () => urls.forEach((url) => URL.revokeObjectURL(url));
  }, [selectedPhotos]);
  useEffect(() => {
    if (!selectedPhotos.length) {
      setPhotoThumbnailsPending(false);
      setPhotoThumbnailError(null);
      return;
    }
    let active = true;
    setPhotoThumbnailsPending(true);
    setPhotoThumbnailError(null);
    Promise.all(
      selectedPhotos.map((file, index) =>
        createShiftPhotoThumbnail(file, photoRotations[index] || 0),
      ),
    )
      .then((thumbnails) => {
        if (active) setPhotoThumbnails(thumbnails);
      })
      .catch((error: unknown) => {
        if (active)
          setPhotoThumbnailError(
            error instanceof Error
              ? error.message
              : "Could not prepare saved photo thumbnails.",
          );
      })
      .finally(() => {
        if (active) setPhotoThumbnailsPending(false);
      });
    return () => {
      active = false;
    };
  }, [selectedPhotos, photoRotations]);
  useEffect(() => {
    if (selectedPhotos.length) return;
    const key = `${state.salesDate}_${state.shift}`;
    const record = state.salesHistory?.[key] as any;
    setPhotoThumbnails(
      Array.isArray(record?.photoThumbnails) ? record.photoThumbnails : [],
    );
  }, [state.salesDate, state.shift, state.salesHistory, selectedPhotos.length]);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const cameraInputRef = useRef<HTMLInputElement>(null);
  const dropZoneRef = useRef<HTMLDivElement>(null);

  // Drag and drop handlers
  const handleDragEnter = useCallback((e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDragging(true);
  }, []);

  const handleDragLeave = useCallback((e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    if (e.currentTarget === dropZoneRef.current) {
      setIsDragging(false);
    }
  }, []);

  const handleDragOver = useCallback((e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
  }, []);

  const handleDrop = useCallback((e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDragging(false);

    const files = Array.from(e.dataTransfer.files);
    if (
      files.length > 0 &&
      files.every((file) => file.type.startsWith("image/"))
    ) {
      setSelectedPhotos((current) =>
        retakePhotoIndex === null
          ? [...current, ...files]
          : current.map((photo, index) =>
              index === retakePhotoIndex ? files[0] : photo,
            ),
      );
      setPhotoRotations((current) =>
        retakePhotoIndex === null
          ? [...current, ...files.map(() => 0)]
          : current.map((rotation, index) =>
              index === retakePhotoIndex ? 0 : rotation,
            ),
      );
      setRetakePhotoIndex(null);
      setShowScanPanel(true);
      return;
    }
    if (files.length > 0) {
      const file = files[0];
      if (
        /\.xlsx?$/i.test(file.name) ||
        /spreadsheetml|ms-excel/i.test(file.type)
      ) {
        void handleExcelWorkbook(file);
      } else if (
        file.type.startsWith("image/") ||
        file.type === "application/pdf"
      ) {
        if (file.type.startsWith("image/")) {
          setSelectedPhotos((current) => [...current, file]);
          setPhotoRotations((current) => [...current, 0]);
          setShowScanPanel(true);
        } else {
          handleScanDocument(file);
        }
      }
    }
  }, []);

  // Real on-device OCR extraction — no server, no fake data. Images and
  // scanned PDFs are visually analyzed with the shared OCR service
  // (tesseract.js, same-origin assets); text PDFs are read via their native
  // text layer first.
  const extractScanData = async (file: File): Promise<ScanResultData> => {
    const manualTemplate = (note: string): ScanResultData => ({
      // Never invent a date or shift when the source does not contain one.
      pumps: [],
      expenses: [],
      // No OCR evidence is not a zero-value till or cash report.
      confidence: "low",
      additionalNotes: note,
    });

    const isImage = file.type.startsWith("image/");
    const isPdf = file.type === "application/pdf" || /\.pdf$/i.test(file.name);
    if (!isImage && !isPdf) {
      return manualTemplate(
        `This file type can't be visually analyzed — please enter pump readings manually. Document: ${file.name}`,
      );
    }

    const expectedPumpMeters = trackedFuelTypes.flatMap((fuelType) =>
      (pumpsForType(fuelType) || []).map((pump) => ({
        meterId: String(pump.id || ""),
        label: String(pump.name || pump.id || ""),
        fuelType,
      })),
    );
    const expectedConfiguredPumpCount = expectedPumpMeters.length;

    let text = "";
    let method: "gemini" | "ocr" | "pdf-text" | "none" = "none";
    let structured: GeminiFuelResult | null = null;
    let aiFailure: string | null = null;
    setScanProgress(5);
    try {
      structured = await geminiExtractFuelSales(file, {
        expectedPumpCount: expectedConfiguredPumpCount,
        expectedPumpMeters,
        extractionRules: [
          "Inspect the entire image and extract every visible pump/nozzle row.",
          "Use the expected meter list only to identify known meters; do not invent readings or missing rows.",
          "If a configured meter is not visible or any counter is unreadable, leave that value null and explain it in notes.",
          "Return additional visible meters even when they are not in the expected list.",
          "Read KSh and litres counters independently; preserve decimal places and comma-grouped digits exactly.",
        ],
      });
      text = fuelGeminiResultToSalesText(structured);
      method = "gemini";
    } catch (aiError) {
      // A provider error and a successful-but-empty response both use the
      // same visual fallback below. A 200 response with empty fields is not a
      // successful extraction. Keep the reason: it used to be discarded, so a
      // misconfigured AI service looked like "nothing could be read".
      structured = null;
      aiFailure =
        aiError instanceof Error ? aiError.message : String(aiError || "");
    }

    const hasStructuredEvidence = Boolean(
      structured &&
      ((structured.pumps || []).some((pump) =>
        [
          pump.openingReading,
          pump.openingLitres,
          pump.closingReading,
          pump.closingLitres,
          pump.writtenSalesAmount,
          pump.writtenSalesLitres,
        ].some((value) => value !== null && Number.isFinite(value)),
      ) ||
        (structured.expenses || []).some(
          (expense) =>
            Boolean(expense.name?.trim()) ||
            (expense.amount != null && Number.isFinite(expense.amount)),
        ) ||
        (structured.tanks || []).some(
          (tank) =>
            (tank.opening != null && Number.isFinite(tank.opening)) ||
            (tank.closing != null && Number.isFinite(tank.closing)),
        ) ||
        (structured.tillAmounts || []).length > 0 ||
        (structured.tillAmount != null &&
          Number.isFinite(structured.tillAmount)) ||
        (structured.cashAmount != null &&
          Number.isFinite(structured.cashAmount)) ||
        (structured.totalSalesWritten != null &&
          Number.isFinite(structured.totalSalesWritten))),
    );

    const structuredCompletePumpCount = (structured?.pumps || []).filter(
      (pump) =>
        pump.openingReading != null &&
        pump.closingReading != null &&
        pump.openingLitres != null &&
        pump.closingLitres != null,
    ).length;
    const hasCompleteStructuredPump = structuredCompletePumpCount > 0;
    const hasIncompleteStructuredPumpRows = (structured?.pumps || []).some(
      (pump) =>
        pump.openingReading == null ||
        pump.closingReading == null ||
        pump.openingLitres == null ||
        pump.closingLitres == null,
    );

    // An expense-only Gemini response is not enough for a pump sheet. Run
    // independent OCR whenever the image has no complete meter row, while
    // retaining any structured expenses/till/deepstick values already read.
    const hasExpectedConfiguredPumpRowsFromGemini =
      expectedConfiguredPumpCount === 0 ||
      structuredCompletePumpCount >= expectedConfiguredPumpCount;
    if (
      !hasStructuredEvidence ||
      (isImage &&
        (!hasCompleteStructuredPump ||
          hasIncompleteStructuredPumpRows ||
          !hasExpectedConfiguredPumpRowsFromGemini))
    ) {
      if (!hasStructuredEvidence) structured = null;
      text = "";
      // Do not stop at a Gemini HTTP 200 that contains no usable readings.
      // For photos, run the generic vision OCR and then on-device Tesseract;
      // for PDFs, use the text layer and rendered-page OCR fallback.
      if (isImage) {
        text = await ocrImage(file, (p) =>
          setScanProgress(
            p.stage === "recognizing" ? Math.round(p.progress * 100) : 5,
          ),
        );
        method = text.trim() ? "ocr" : "none";
      } else {
        const res = await extractPdfTextSmart(file, {
          maxPages: 3,
          onProgress: (p) =>
            setScanProgress(
              p.stage === "recognizing" ? Math.round(p.progress * 100) : 5,
            ),
        });
        text = res.text;
        method = res.method;
      }
    }

    if (!text.trim() && !hasStructuredEvidence) {
      return manualTemplate(
        `${aiFailure ? `AI reader unavailable (${aiFailure}). ` : ""}No readable text found in "${file.name}" — please enter pump readings manually.`,
      );
    }

    const fields = extractSalesSheetFromText(text);
    const hasExpectedConfiguredPumpRows =
      expectedConfiguredPumpCount === 0 ||
      Math.max(structured?.pumps?.length || 0, fields.pumps.length) >=
        expectedConfiguredPumpCount;
    const structuredMeterMismatch = Boolean(
      structured?.pumps?.some((pump) => {
        if (
          pump.openingReading == null ||
          pump.closingReading == null ||
          pump.openingLitres == null ||
          pump.closingLitres == null
        )
          return false;
        const meterSales = pump.closingReading - pump.openingReading;
        const meterLitres = pump.closingLitres - pump.openingLitres;
        return (
          meterSales < 0 ||
          meterLitres < 0 ||
          (pump.writtenSalesAmount !== null &&
            Math.abs(meterSales - pump.writtenSalesAmount) >
              Math.max(1, Math.abs(meterSales) * 0.005)) ||
          (pump.writtenSalesLitres !== null &&
            Math.abs(meterLitres - pump.writtenSalesLitres) >
              Math.max(0.05, Math.abs(meterLitres) * 0.005))
        );
      }),
    );
    const fieldEvidence: ExtractedFieldEvidence[] = [];
    if (structured) {
      structured.pumps.forEach((pump, index) => {
        const label = pump.visiblePumpId || `Pump ${index + 1}`;
        const values: Array<[string, number | null]> = [
          ["Opening Ksh", pump.openingReading],
          ["Opening Litres", pump.openingLitres],
          ["Closing Ksh", pump.closingReading],
          ["Closing Litres", pump.closingLitres],
          ["Sales Ksh", pump.writtenSalesAmount],
          ["Sales Litres", pump.writtenSalesLitres],
        ];
        for (const [name, value] of values) {
          if (value != null && Number.isFinite(value))
            fieldEvidence.push({
              field: `${label} — ${name}`,
              value,
              sourcePhoto: file.name,
              confidence: pump.confidence,
              evidence: pump.evidence,
            });
        }
      });
      structured.expenses.forEach((expense) => {
        fieldEvidence.push({
          field: `Expense — ${expense.name}`,
          value:
            expense.amount != null && Number.isFinite(expense.amount)
              ? expense.amount
              : "UNREADABLE",
          sourcePhoto: file.name,
          confidence: expense.confidence,
          evidence: expense.evidence,
        });
      });
      structured.tillAmounts.forEach((amount, index) => {
        fieldEvidence.push({
          field: "Till " + (index + 1),
          value: amount,
          sourcePhoto: file.name,
          confidence: structured.confidence,
          evidence: "Separate till amount " + (index + 1),
        });
      });
      for (const [field, value] of [
        ["Total Sales", structured.totalSalesWritten],
        ["Till Total", structured.tillAmount],
        ["Cash", structured.cashAmount],
      ] as const) {
        if (value !== null)
          fieldEvidence.push({
            field,
            value,
            sourcePhoto: file.name,
            confidence: structured.confidence,
            evidence: field,
          });
      }
      for (const tank of structured.tanks || []) {
        for (const [side, value] of [
          ["Previous / Opening", tank.opening],
          ["Current / Closing", tank.closing],
        ] as const) {
          if (value !== null)
            fieldEvidence.push({
              field: `${tank.fuelType} Deepstick — ${side}`,
              value,
              sourcePhoto: file.name,
              confidence: tank.confidence,
              evidence: tank.evidence,
            });
        }
      }
    } else {
      const fallbackConfidence =
        fields.confidence === "high" || fields.confidence === "medium"
          ? fields.confidence
          : "low";
      const fallbackEvidence = text.slice(0, 180);
      fields.pumps.forEach((pump, index) => {
        const label = pump.name || "Pump " + (index + 1);
        for (const [name, value] of [
          ["Opening Ksh", pump.openingReading],
          ["Opening Litres", pump.openingLitres],
          ["Closing Ksh", pump.closingReading],
          ["Closing Litres", pump.closingLitres],
          ["Sales Ksh", pump.salesAmount],
          ["Sales Litres", pump.salesLitres],
        ] as Array<[string, number]>) {
          if (Number.isFinite(value))
            fieldEvidence.push({
              field: label + " — " + name,
              value,
              sourcePhoto: file.name,
              confidence: fallbackConfidence,
              evidence: fallbackEvidence,
            });
        }
      });
      fields.expenses.forEach((expense) => {
        fieldEvidence.push({
          field: "Expense — " + expense.name,
          value: expense.amount,
          sourcePhoto: file.name,
          confidence: fallbackConfidence,
          evidence: fallbackEvidence,
        });
      });
      for (const tank of fields.tanks || []) {
        for (const [side, value] of [
          ["Previous / Opening", tank.opening],
          ["Current / Closing", tank.closing],
        ] as const) {
          if (value != null)
            fieldEvidence.push({
              field: tank.fuelType + " Deepstick — " + side,
              value,
              sourcePhoto: file.name,
              confidence: fallbackConfidence,
              evidence: fallbackEvidence,
            });
        }
      }
      for (const [field, value] of [
        ["Total Sales", fields.totalSales],
        ["Till Total", fields.tillAmount],
        ["Cash", fields.cashAmount],
      ] as const) {
        if (value != null)
          fieldEvidence.push({
            field,
            value,
            sourcePhoto: file.name,
            confidence: fallbackConfidence,
            evidence: fallbackEvidence,
          });
      }
    }

    const structuredBackwardPumpCount = (structured?.pumps || []).filter(
      (pump) =>
        pump.openingReading != null &&
        pump.closingReading != null &&
        pump.openingLitres != null &&
        pump.closingLitres != null &&
        (pump.closingReading < pump.openingReading ||
          pump.closingLitres < pump.openingLitres),
    ).length;
    const incompleteStructuredExpenses = (structured?.expenses || []).filter(
      (expense) => expense.amount == null || !Number.isFinite(expense.amount),
    ).length;
    const incompleteStructuredPumps = (structured?.pumps || []).filter(
      (pump) =>
        pump.openingReading == null ||
        pump.closingReading == null ||
        pump.openingLitres == null ||
        pump.closingLitres == null,
    ).length;

    return {
      rawText: text,
      date: structured?.date || fields.date,
      shift: structured?.shift || fields.shift,
      // Keep every row the vision model detected, even when one or more
      // counters are unreadable. The review screen must show missing values;
      // filtering partial rows would silently hide a nozzle from the operator.
      pumps:
        structuredCompletePumpCount > 0 &&
        structuredCompletePumpCount >= fields.pumps.length
          ? structured!.pumps.map((pump, index) => {
              const complete =
                pump.openingReading != null &&
                pump.closingReading != null &&
                pump.openingLitres != null &&
                pump.closingLitres != null;
              const meterSales = complete
                ? pump.closingReading! - pump.openingReading!
                : null;
              const meterLitres = complete
                ? pump.closingLitres! - pump.openingLitres!
                : null;
              const backward =
                (meterSales !== null && meterSales < 0) ||
                (meterLitres !== null && meterLitres < 0);
              const mismatch =
                backward ||
                (meterSales !== null &&
                  pump.writtenSalesAmount !== null &&
                  Math.abs(meterSales - pump.writtenSalesAmount) >
                    Math.max(1, Math.abs(meterSales) * 0.005)) ||
                (meterLitres !== null &&
                  pump.writtenSalesLitres !== null &&
                  Math.abs(meterLitres - pump.writtenSalesLitres) >
                    Math.max(0.05, Math.abs(meterLitres) * 0.005));
              return {
                name: pump.visiblePumpId || `Pump ${index + 1}`,
                fuelType: pump.fuelType || "",
                openingReading: pump.openingReading,
                closingReading: pump.closingReading,
                openingLitres: pump.openingLitres,
                closingLitres: pump.closingLitres,
                salesAmount: backward
                  ? meterSales
                  : (pump.writtenSalesAmount ?? meterSales),
                salesLitres: backward
                  ? meterLitres
                  : (pump.writtenSalesLitres ?? meterLitres),
                confidence: !complete || mismatch ? "low" : pump.confidence,
                evidence: pump.evidence,
              };
            })
          : fields.pumps.length
            ? fields.pumps.map((pump) => ({
                name: pump.name,
                fuelType: pump.fuelType,
                openingReading: pump.openingReading,
                closingReading: pump.closingReading,
                openingLitres: pump.openingLitres,
                closingLitres: pump.closingLitres,
                salesAmount: pump.salesAmount,
                salesLitres: pump.salesLitres,
              }))
            : (structured?.pumps || []).map((pump, index) => ({
                name: pump.visiblePumpId || `Pump ${index + 1}`,
                fuelType: pump.fuelType || "",
                openingReading: pump.openingReading,
                closingReading: pump.closingReading,
                openingLitres: pump.openingLitres,
                closingLitres: pump.closingLitres,
                salesAmount:
                  pump.openingReading != null &&
                  pump.closingReading != null &&
                  pump.closingReading < pump.openingReading
                    ? pump.closingReading - pump.openingReading
                    : pump.writtenSalesAmount,
                salesLitres:
                  pump.openingLitres != null &&
                  pump.closingLitres != null &&
                  pump.closingLitres < pump.openingLitres
                    ? pump.closingLitres - pump.openingLitres
                    : pump.writtenSalesLitres,
                confidence: "low" as const,
                evidence: pump.evidence,
              })),
      expenses: structured?.expenses?.length
        ? structured.expenses.map((expense) => ({
            name: expense.name,
            amount:
              expense.amount != null && Number.isFinite(expense.amount)
                ? expense.amount
                : null,
            confidence: expense.confidence,
            evidence: expense.evidence,
          }))
        : fields.expenses.map((expense, index) => ({
            ...expense,
            ...(structured?.expenses[index]
              ? {
                  confidence: structured.expenses[index].confidence,
                  evidence: structured.expenses[index].evidence,
                }
              : {}),
          })),
      totalSales: structured?.totalSalesWritten ?? fields.totalSales,
      tillAmounts: structured?.tillAmounts || [],
      tillAmount: structured?.tillAmounts?.length
        ? structured.tillAmounts.reduce((sum, amount) => sum + amount, 0)
        : (structured?.tillAmount ?? fields.tillAmount),
      tillReportedAmount: structured?.tillAmount ?? undefined,
      cashAmount: structured?.cashAmount ?? fields.cashAmount,
      fuelPricing: fields.fuelPricing,
      tanks: structured?.tanks?.length
        ? structured.tanks.map((tank) => ({
            fuelType: tank.fuelType,
            opening: tank.opening ?? undefined,
            closing: tank.closing ?? undefined,
            confidence: tank.confidence,
            evidence: tank.evidence,
            sourcePhoto: file.name,
          }))
        : fields.tanks,
      fieldEvidence,
      otherDetails: fields.otherDetails,
      // High confidence still requires the deterministic parser's independent
      // meter/total checks. Gemini-only rows remain reviewable, not auto-applied.
      confidence:
        incompleteStructuredPumps > 0 ||
        incompleteStructuredExpenses > 0 ||
        structuredBackwardPumpCount > 0
          ? "low"
          : structured?.confidence === "high" &&
              (structuredMeterMismatch ||
                fields.confidence !== "high" ||
                !hasExpectedConfiguredPumpRows)
            ? "medium"
            : structured?.confidence || fields.confidence,
      additionalNotes: [
        ...(aiFailure
          ? [
              `AI reader unavailable (${aiFailure}). The on-device fallback cannot read handwriting reliably, so enter or correct the readings manually, or retry when the AI service is back.`,
            ]
          : []),
        method === "gemini"
          ? `Read using Gemini Vision from "${file.name}".`
          : method === "ocr"
            ? `Read visually (OCR) from "${file.name}".`
            : `Read from "${file.name}".`,
        ...fields.notes,
        ...(structured?.notes || []),
        ...(incompleteStructuredPumps
          ? [
              `${incompleteStructuredPumps} detected pump/nozzle row(s) have missing meter values. They are retained for correction and will not be applied until complete.`,
            ]
          : []),
      ].join(" "),
    };
  };

  // Analyse pasted text with the same deterministic parser used for scanned sheets.
  const handleTextRecordImport = () => {
    if (!textRecord.trim()) {
      toastError("Paste or type a text record before importing.");
      return;
    }

    try {
      const fields = extractSalesSheetFromText(textRecord);
      const data: ScanResultData = {
        date: fields.date,
        shift: fields.shift,
        pumps: fields.pumps.map((pump) => ({
          name: pump.name,
          fuelType: pump.fuelType,
          openingReading: pump.openingReading,
          closingReading: pump.closingReading,
          openingLitres: pump.openingLitres,
          closingLitres: pump.closingLitres,
          salesAmount: pump.salesAmount,
          salesLitres: pump.salesLitres,
        })),
        expenses: fields.expenses,
        totalSales: fields.totalSales,
        tillAmount: fields.tillAmount,
        cashAmount: fields.cashAmount,
        fuelPricing: fields.fuelPricing,
        tanks: fields.tanks,
        otherDetails: fields.otherDetails,
        confidence: fields.confidence,
        additionalNotes: [
          "Pasted text record parsed locally. Review all extracted values before applying.",
          ...fields.notes,
        ].join(" "),
      };

      setScanResult(data);
      setEditableResult(JSON.parse(JSON.stringify(data)));
      setScanError(null);
      setScanSuggestion(null);
      setScanStep("review");
      setShowScanPanel(true);
    } catch (error: any) {
      setScanError(error?.message || "Could not parse this text record.");
      setScanSuggestion(
        "Check the record for readable dates, shift labels and labelled amounts, then try again.",
      );
      setScanStep("error");
      setShowScanPanel(true);
    }
  };

  // Excel reconciliation workbooks are imported as shift-level financial
  // evidence, never as pump-meter readings. Keep each source version and
  // require an explicit apply action after preview.
  const handleExcelWorkbook = async (file: File, preferredSheet?: string) => {
    setExcelImport(null);
    setExcelImporting(true);
    setExcelFile(file);
    setScanError(null);

    try {
      const parsed = await parseShiftReconciliationWorkbook(
        file,
        preferredSheet,
      );
      setExcelImport(parsed);
      setScanStep("idle");
      setShowScanPanel(true);
      toastSuccess(
        `Read ${parsed.rows.length} shift rows from ${parsed.selectedSheet}; ${parsed.rows.filter((row) => row.missingFields.length > 0).length} need review.`,
      );
    } catch (error: any) {
      setExcelImport(null);
      setScanError(error?.message || "Could not read this Excel workbook.");
      setScanSuggestion(
        "Choose an .xlsx or .xls workbook with a Shift column and Total Sales column.",
      );
      setScanStep("error");
      setShowScanPanel(true);
      toastError(error?.message || "Could not read this Excel workbook.");
    } finally {
      setExcelImporting(false);
    }
  };

  const applyExcelReconciliation = () => {
    if (!excelImport?.rows.length) return;

    const grouped = new Map<string, typeof excelImport.rows>();
    for (const row of excelImport.rows) {
      const key = `${row.date}_${row.shift}`;
      const group = grouped.get(key) || [];
      group.push(row);
      grouped.set(key, group);
    }

    const nextHistory = { ...state.salesHistory };
    let added = 0;
    let updated = 0;

    for (const [key, versions] of grouped) {
      const sorted = [...versions].sort(
        (a, b) =>
          String(a.smsTimestamp || "").localeCompare(
            String(b.smsTimestamp || ""),
          ) || a.sourceRow - b.sourceRow,
      );
      const latest = sorted[sorted.length - 1];
      const existing = nextHistory[key] || {};
      const previousImport = (existing as any).reconciliationImport || {};
      const sourceVersions = Array.isArray(previousImport.sourceVersions)
        ? [...previousImport.sourceVersions]
        : [];
      const knownIds = new Set(
        sourceVersions.map((item: any) => item.sourceId),
      );

      for (const version of sorted) {
        const sourceId = JSON.stringify([
          version.smsTimestamp,
          version.totalSales,
          version.till,
          version.deductionsAndCredit,
          version.expensesAndCreditDescriptions,
          version.reportedCash,
          version.variance,
          version.auditFlags,
          version.originalMessage,
        ]);

        if (!knownIds.has(sourceId)) {
          sourceVersions.push({
            sourceId,
            sourceSheet: version.sourceSheet,
            sourceRow: version.sourceRow,
            smsTimestamp: version.smsTimestamp,
            auditFlags: version.auditFlags,
            originalMessage: version.originalMessage,
            missingFields: version.missingFields,
            completeness: version.completeness,
            totalSales: version.totalSales,
            till: version.till,
            deductionsAndCredit: version.deductionsAndCredit,
            expensesAndCreditDescriptions:
              version.expensesAndCreditDescriptions,
            reportedCash: version.reportedCash,
            variance: version.variance,
          });
          knownIds.add(sourceId);
        }
      }

      const isNew = !nextHistory[key];
      nextHistory[key] = {
        ...existing,
        date: latest.date,
        shift: latest.shift,
        // Till is a first-class Sales Tracking field; retain an existing value
        // when present, otherwise populate it from the imported reconciliation.
        ...(existing.tillPayment == null && latest.till != null
          ? { tillPayment: latest.till }
          : {}),
        // Preserve pump readings, POS sales, existing expenses and other
        // operational fields. Reconciliation values remain explicitly
        // namespaced so they cannot be mistaken for pump-derived sales.
        reconciliationImport: {
          ...previousImport,
          totalSales: latest.totalSales,
          till: latest.till,
          deductionsAndCredit: latest.deductionsAndCredit,
          expensesAndCreditDescriptions: latest.expensesAndCreditDescriptions,
          reportedCash: latest.reportedCash,
          variance: latest.variance,
          smsTimestamp: latest.smsTimestamp,
          auditFlags: latest.auditFlags,
          originalMessage: latest.originalMessage,
          missingFields: latest.missingFields,
          completeness: latest.completeness,
          sourceFile: excelImport.fileName,
          sourceSheet: excelImport.selectedSheet,
          importedAt: new Date().toISOString(),
          sourceVersions,
        },
      };

      if (isNew) {
        added++;
      } else {
        updated++;
      }
    }

    dispatch({ type: "SET_SALES_HISTORY", payload: nextHistory });
    setLoadedRecordKey(null);
    setShiftPrices({});
    toastSuccess(
      `Imported ${grouped.size} shifts (${added} new, ${updated} updated); source versions retained.`,
    );
    setExcelImport(null);
    setExcelFile(null);
    setScanStep("idle");
    setShowScanPanel(false);
  };

  // Handle document scan/upload for OCR extraction (local mode)
  const handleScanDocument = async (file: File) => {
    setScanStep("uploading");
    setScanError(null);
    setScanSuggestion(null);
    setScanResult(null);
    setEditableResult(null);
    setScanProgress(0);
    setShowScanPanel(true);

    try {
      setScanStep("analyzing");
      const extractedData = await extractScanData(file);

      setScanResult(extractedData);
      setEditableResult(JSON.parse(JSON.stringify(extractedData))); // Deep copy for editing

      // Only structurally verified scans are auto-applied. Medium/low
      // confidence scans stay in Review so uncertain handwriting is never
      // silently written into the ledger.
      // A photographed sheet does not say which product a nozzle draws, so a
      // pump that cannot be placed needs the operator. Decide BEFORE applying:
      // applying ends by clearing the scan result, and a Review opened
      // afterwards would have nothing left to show.
      const working: Record<string, any[]> = {};
      for (const ft of trackedFuelTypes)
        working[ft] = [...(pumpsForType(ft) || [])];
      const needsPlacement =
        (extractedData.pumps?.length ?? 0) > 0 &&
        scannedPumpsNeedReview({
          pumps: extractedData.pumps as any[],
          working,
          fuelTypes: trackedFuelTypes,
          continuityLocked,
        });

      if (extractedData.confidence === "high" && !needsPlacement) {
        applyScannedData(extractedData);
      } else {
        setShowScanPanel(true);
        setScanStep("review");
      }
    } catch (error: any) {
      setScanError(error.message || "Failed to scan document");
      setScanSuggestion(
        "Try taking a clearer photo with good lighting, or enter data manually below.",
      );
      setScanStep("error");
    } finally {
      setScanProgress(0);
    }
  };

  // Batch OCR for shift records photographed across multiple pages.
  const handleMultipleImageFiles = async (files: File[]) => {
    setScanStep("analyzing");
    setScanError(null);
    setScanSuggestion(null);
    setScanResult(null);
    setEditableResult(null);
    setScanProgress(0);
    setShowScanPanel(true);

    try {
      const pages: ScanResultData[] = [];
      for (const [index, file] of files.entries()) {
        setScanSuggestion(
          `Reading Photo ${index + 1}/${files.length}: ${file.name}`,
        );
        pages.push(await extractScanData(file));
      }

      const pumpRows = new Map<string, ExtractedPump>();
      const pumpConflicts: string[] = [];
      const confidenceRank = { high: 3, medium: 2, low: 1 } as const;
      for (const [pageIndex, page] of pages.entries()) {
        for (const [pumpIndex, pump] of (page.pumps || []).entries()) {
          const label = String(pump.name || "")
            .trim()
            .toUpperCase()
            .replace(/\\s+/g, "-");
          // Only merge across photos when a stable visible meter label and
          // fuel type identify the same physical nozzle. Unlabelled rows stay
          // separate rather than being guessed together by row position.
          const hasStableLabel = label && !/^PUMP-\\d+$/.test(label);
          const key = hasStableLabel
            ? `${label}|${normalizeFuelType(pump.fuelType || "")}`
            : `unlabelled:${pageIndex}:${pumpIndex}`;
          const existing = pumpRows.get(key);
          if (!existing) {
            pumpRows.set(key, { ...pump });
            continue;
          }

          const preferNew =
            confidenceRank[pump.confidence || "low"] >
            confidenceRank[existing.confidence || "low"];
          const mergedPump: ExtractedPump = { ...existing };
          const numericFields = [
            "openingReading",
            "closingReading",
            "openingLitres",
            "closingLitres",
            "salesAmount",
            "salesLitres",
          ] as const;
          for (const field of numericFields) {
            const oldValue = existing[field];
            const newValue = pump[field];
            if (oldValue == null) {
              mergedPump[field] = newValue;
            } else if (
              newValue != null &&
              Math.abs(oldValue - newValue) >
                (field.toLowerCase().includes("litres") ? 0.001 : 0.01)
            ) {
              pumpConflicts.push(
                `${pump.name} ${field}: photo readings ${oldValue} and ${newValue} disagree; verify against the original images.`,
              );
              if (preferNew) mergedPump[field] = newValue;
            }
          }
          mergedPump.confidence =
            confidenceRank[pump.confidence || "low"] <
            confidenceRank[existing.confidence || "low"]
              ? pump.confidence || "low"
              : existing.confidence || pump.confidence || "low";
          mergedPump.evidence = [existing.evidence, pump.evidence]
            .filter(Boolean)
            .filter((value, index, values) => values.indexOf(value) === index)
            .join(" | ");
          pumpRows.set(key, mergedPump);
        }
      }

      const mergedTillAmounts = pages.flatMap((page) => page.tillAmounts || []);
      const merged: ScanResultData = {
        date: pages.find((page) => page.date)?.date,
        shift: pages.find((page) => page.shift)?.shift,
        pumps: Array.from(pumpRows.values()),
        expenses: pages.flatMap((page) => page.expenses || []),
        totalSales: pages.find((page) => page.totalSales != null)?.totalSales,
        tillAmounts: mergedTillAmounts,
        tillAmount: mergedTillAmounts.length
          ? mergedTillAmounts.reduce((sum, amount) => sum + amount, 0)
          : pages.find((page) => page.tillAmount != null)?.tillAmount,
        tillReportedAmount: pages.find(
          (page) => page.tillReportedAmount != null,
        )?.tillReportedAmount,
        cashAmount: pages.find((page) => page.cashAmount != null)?.cashAmount,
        fuelPricing: Object.assign(
          {},
          ...pages.map((page) => page.fuelPricing || {}),
        ),
        tanks: pages.flatMap((page) => page.tanks || []),
        fieldEvidence: pages.flatMap((page) => page.fieldEvidence || []),
        otherDetails: pages.flatMap((page) => page.otherDetails || []),
        confidence: pages.every((page) => page.confidence === "high")
          ? "high"
          : pages.some((page) => page.confidence === "medium")
            ? "medium"
            : "low",
        additionalNotes: [
          `Combined OCR from ${files.length} images: ${files
            .map((file) => file.name)
            .join(", ")}.`,
          ...pages.map((page) => page.additionalNotes || "").filter(Boolean),
          ...pumpConflicts,
          "Review every merged field before applying. Expense rows are retained individually; pump rows are merged across photos only when a stable meter label and fuel type identify the same nozzle.",
        ].join(" "),
      };

      setScanResult(merged);
      setEditableResult(JSON.parse(JSON.stringify(merged)));
      setScanStep("review");
    } catch (error: any) {
      setScanError(error?.message || "Could not analyze the selected images.");
      setScanSuggestion("Try clearer photos or process each page separately.");
      setScanStep("error");
    } finally {
      setScanProgress(0);
    }
  };

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files || []);
    if (
      files.length > 0 &&
      files.every((file) => file.type.startsWith("image/"))
    ) {
      setSelectedPhotos((current) =>
        retakePhotoIndex === null
          ? [...current, ...files]
          : current.map((photo, index) =>
              index === retakePhotoIndex ? files[0] : photo,
            ),
      );
      setPhotoRotations((current) =>
        retakePhotoIndex === null
          ? [...current, ...files.map(() => 0)]
          : current.map((rotation, index) =>
              index === retakePhotoIndex ? 0 : rotation,
            ),
      );
      setRetakePhotoIndex(null);
      setShowScanPanel(true);
    } else {
      const file = files[0];
      if (file) {
        setShowScanPanel(true);
        if (
          /\.xlsx?$/i.test(file.name) ||
          /spreadsheetml|ms-excel/i.test(file.type)
        ) {
          void handleExcelWorkbook(file);
        } else {
          handleScanDocument(file);
        }
      }
    }
    e.target.value = "";
  };

  const extractSelectedPhotos = async () => {
    if (!selectedPhotos.length) {
      toastError("Add at least one photo before extracting data.");
      return;
    }
    try {
      const prepared = await Promise.all(
        selectedPhotos.map((file, index) =>
          rotatePhotoFile(file, photoRotations[index] || 0),
        ),
      );
      await handleMultipleImageFiles(prepared);
    } catch (error: any) {
      setScanError(error?.message || "Could not prepare the selected photos.");
      setScanStep("error");
      setShowScanPanel(true);
    }
  };

  const handleCropComplete = (croppedFile: File) => {
    setShowCropper(false);
    setPendingFile(null);
    handleScanDocument(croppedFile);
  };

  const handleCropCancel = () => {
    setShowCropper(false);
    setPendingFile(null);
    setScanStep("idle");
  };

  // Update editable result field
  const updateEditableField = (field: string, value: any) => {
    if (!editableResult) return;
    setEditableResult({
      ...editableResult,
      [field]: value,
      ...(field === "tillAmount" ? { tillAmounts: [] } : {}),
    });
  };

  const updateEditableTillAmount = (index: number, value: number) => {
    if (!editableResult) return;
    const tillAmounts = [...(editableResult.tillAmounts || [])];
    tillAmounts[index] = value;
    setEditableResult({
      ...editableResult,
      tillAmounts,
      tillAmount: tillAmounts.reduce((sum, amount) => sum + amount, 0),
    });
  };

  const updateTillBreakdown = (index: number, value: number) => {
    const next = [...tillBreakdown];
    while (next.length <= index) next.push(0);
    next[index] = value;
    setTillBreakdown(next);
    dispatch({
      type: "SET_TILL_PAYMENT",
      payload: next.reduce((sum, amount) => sum + amount, 0),
    });
  };

  // Update editable pump
  const updateEditablePump = (index: number, field: string, value: any) => {
    if (!editableResult?.pumps) return;
    const pumps = [...editableResult.pumps];
    pumps[index] = { ...pumps[index], [field]: value };
    setEditableResult({ ...editableResult, pumps });
  };
  const updateEditablePrice = (fuel: string, value: number) => {
    if (!editableResult) return;
    setEditableResult({
      ...editableResult,
      fuelPricing: { ...(editableResult.fuelPricing || {}), [fuel]: value },
    });
  };
  const updateEditableTank = (
    index: number,
    field: "opening" | "closing",
    value: number,
  ) => {
    if (!editableResult?.tanks) return;
    const tanks = editableResult.tanks.map((tank, i) =>
      i === index ? { ...tank, [field]: value } : tank,
    );
    setEditableResult({ ...editableResult, tanks });
  };

  // Update editable expense
  const updateEditableExpense = (index: number, field: string, value: any) => {
    if (!editableResult?.expenses) return;
    const expenses = [...editableResult.expenses];
    expenses[index] = { ...expenses[index], [field]: value };
    setEditableResult({ ...editableResult, expenses });
  };

  // Reset scan state
  const resetScan = () => {
    setScanStep("idle");
    setScanResult(null);
    setEditableResult(null);
    setScanError(null);
    setScanSuggestion(null);
    setShowScanPanel(false);
  };

  /** Integrity findings for a scan, computed against the current pump rows. */
  const scanIntegrity = (data: ScanResultData | null | undefined) => {
    if (!data?.pumps?.length)
      return { warnings: [] as string[], unmatched: [] as string[] };
    const working: Record<string, any[]> = {};
    for (const ft of trackedFuelTypes)
      working[ft] = [...(pumpsForType(ft) || [])];
    const r = mergeScannedPumps({
      pumps: data.pumps as any[],
      working,
      fuelTypes: trackedFuelTypes,
      continuityLocked,
    });
    return { warnings: r.warnings, unmatched: r.unmatched };
  };

  const applyScannedData = (override?: ScanResultData) => {
    const data = override || editableResult || scanResult;
    if (!data) return { needsReview: false };

    const incompleteExpenses = (data.expenses || []).filter(
      (expense) => expense.amount == null || !Number.isFinite(expense.amount),
    );
    if (incompleteExpenses.length) {
      toastError(
        `${incompleteExpenses.length} expense amount(s) are unreadable. Correct them in Review before applying the shift.`,
      );
      return { needsReview: true };
    }

    if (data.date) dispatch({ type: "SET_SALES_DATE", payload: data.date });
    if (data.shift) dispatch({ type: "SET_SHIFT", payload: data.shift });

    // A scan is a partial observation: a pump absent from the image means it
    // was not used. Preserve that pump's inherited/current readings.
    // Explicit pump IDs take priority; otherwise require a unique opening
    // meter match. Never assign a reading by row order or choose ambiguously.
    let appliedPumpSales: number | null = null;
    let pumpsNeedingReview = 0;
    if (data.pumps?.length) {
      const working: Record<string, any[]> = {};
      for (const ft of trackedFuelTypes)
        working[ft] = [...(pumpsForType(ft) || [])];

      const merged = mergeScannedPumps({
        pumps: data.pumps as any[],
        working,
        fuelTypes: trackedFuelTypes,
        continuityLocked,
        makeId: (code, index) =>
          `${code}-${index}-${Math.random().toString(36).slice(2, 6)}`,
      });

      appliedPumpSales = trackedFuelTypes.reduce(
        (total, ft) =>
          total +
          merged.working[ft].reduce(
            (sum, pump) => sum + Number(pump.salesKsh || 0),
            0,
          ),
        0,
      );
      for (const ft of trackedFuelTypes)
        setPumpsForType(ft, merged.working[ft]);
      pumpsNeedingReview = merged.unmatched.length;
      const configuredMeterCount = trackedFuelTypes.reduce(
        (count, fuelType) => count + (working[fuelType]?.length || 0),
        0,
      );
      if (merged.matched < configuredMeterCount) {
        const missingCount = configuredMeterCount - merged.matched;
        toastError(
          `Only ${merged.matched} of ${configuredMeterCount} configured pump/nozzle meters were matched. ${missingCount} meter(s) still need a reading or explicit inactive/missing review; do not treat this shift as fully verified.`,
        );
      }
      if (merged.warnings.length) {
        toastError(
          `Check before saving: ${merged.warnings.slice(0, 3).join(" ")}${merged.warnings.length > 3 ? ` (+${merged.warnings.length - 3} more)` : ""}`,
          12000,
        );
      }
      if (merged.unmatched.length) {
        toastError(
          `${merged.unmatched.length} scanned pump reading${merged.unmatched.length === 1 ? "" : "s"} could not be placed: assign a fuel type in Review, then apply again.`,
        );
      }
    }

    // Handle expenses (support both name and desc fields)
    if (data.expenses && data.expenses.length > 0) {
      const expenses = data.expenses.map((e: any) => ({
        desc: e.name || e.desc || "Expense",
        amount: Number(e.amount),
      }));
      dispatch({ type: "SET_EXPENSES", payload: expenses });
    }

    // Handle till payment (support both tillAmount and tillPayment)
    const tillValue =
      data.tillAmount ??
      data.tillPayment ??
      (data.tillAmounts?.length
        ? data.tillAmounts.reduce((sum, amount) => sum + amount, 0)
        : undefined);
    setTillBreakdown(data.tillAmounts || []);
    if (tillValue !== null && tillValue !== undefined) {
      dispatch({ type: "SET_TILL_PAYMENT", payload: tillValue });
    }

    // Apply detected per-litre fuel prices only when they are plausible for
    // the station's market, so one mis-read digit cannot overwrite a valid
    // price that flows to the Dashboard / POS / Price Board.
    if (data.fuelPricing && typeof data.fuelPricing === "object") {
      for (const [rawType, price] of Object.entries(data.fuelPricing)) {
        const ft = normalizeFuelType(rawType);
        const value = Number(price);
        if (!ft || !Number.isFinite(value) || value <= 0) continue;
        if (!trackedFuelTypes.includes(ft)) continue;
        if (!isPlausibleStationPrice(value, detectedCountry, getFuelLabel(ft)))
          continue;
        setPriceForType(ft, value);
      }
    }

    // Apply tank dips. Opening readings are inherited/locked once a previous
    // shift exists, so only the closing dip is written in that case.
    if (Array.isArray(data.tanks)) {
      for (const tank of data.tanks) {
        const ft = normalizeFuelType(tank?.fuelType || "");
        if (!ft || !trackedFuelTypes.includes(ft)) continue;
        const current = tanksForType(ft);
        const opening = Number(tank?.opening);
        const closing = Number(tank?.closing);
        const nextOpening =
          continuityLocked || !Number.isFinite(opening) || opening <= 0
            ? current.opening
            : opening;
        const nextClosing =
          Number.isFinite(closing) && closing > 0 ? closing : current.closing;
        setTankForType(ft, nextOpening, nextClosing);
      }
    }

    // Reconcile source total sales against the same matched pump readings
    // that populate the form. Never overwrite meter-derived revenue silently.
    if (
      data.totalSales != null &&
      appliedPumpSales != null &&
      Math.abs(Number(data.totalSales) - appliedPumpSales) >
        Math.max(1, Math.abs(Number(data.totalSales)) * 0.01)
    ) {
      toastError(
        "Scanned total sales differ from matched pump sales. Review the pump rows before saving or printing.",
      );
    }
    // Source cash is a cross-check against the form-derived cash.
    if (
      data.cashAmount !== null &&
      data.cashAmount !== undefined &&
      Number.isFinite(Number(data.cashAmount))
    ) {
      const scannedCash = Number(data.cashAmount);
      const expenseTotal =
        data.expenses &&
        (data.expenses.length > 0 || data.confidence === "high")
          ? data.expenses.reduce(
              (sum, expense) => sum + Number(expense.amount || 0),
              0,
            )
          : state.expenses.reduce(
              (sum, expense) => sum + Number(expense.amount || 0),
              0,
            );
      const effectiveTill = tillValue ?? state.tillPayment;
      const projectedCash =
        appliedPumpSales === null
          ? null
          : appliedPumpSales - expenseTotal - Number(effectiveTill || 0);
      if (
        projectedCash !== null &&
        Math.abs(scannedCash - projectedCash) >
          Math.max(1, Math.abs(projectedCash) * 0.01)
      ) {
        toastError(
          `Scanned cash in hand (${currencySymbol} ${formatNumber(scannedCash, 2)}) differs from the revenue, expenses and till on the sheet (${currencySymbol} ${formatNumber(projectedCash, 2)}). Review before saving.`,
        );
      }
    }

    resetScan();
    toastSuccess(
      "Verified scan applied to Sales Tracking automatically. Review the populated fields before saving.",
    );
    return { needsReview: pumpsNeedingReview > 0 };
  };

  /** The page's own figures of a saved shift, kept outside the shared state. */
  const showTillOf = (date: string, shift: string) => {
    const saved = state.salesHistory?.[`${date}_${shift}`];
    setTillBreakdown(saved?.tillBreakdown || []);
    setCounted({
      total: saved?.shiftClose?.totalSales ?? saved?.writtenTotal ?? null,
      cash: saved?.shiftClose?.cash ?? saved?.cashCounted ?? null,
    });
  };

  const pumpsForType = (type: CanonicalFuelType): typeof state.pmsPumps => {
    if (type === "petrol") return state.pmsPumps;
    if (type === "diesel") return state.agoPumps;
    return state.fuelPumpsByType?.[type] ?? [];
  };

  const setPumpsForType = (
    type: CanonicalFuelType,
    pumps: typeof state.pmsPumps,
  ) => {
    if (type === "petrol") {
      dispatch({ type: "SET_PMS_PUMPS", payload: pumps });
    } else if (type === "diesel") {
      dispatch({ type: "SET_AGO_PUMPS", payload: pumps });
    } else {
      dispatch({
        type: "SET_FUEL_PUMPS_BY_TYPE",
        payload: { ...state.fuelPumpsByType, [type]: pumps },
      });
    }
  };

  // Tank inventory mirrors the pump helpers: petrol/diesel map to the legacy
  // fields, every other fuel type uses the dynamic fuelTankValuesByType store.
  const tanksForType = (
    type: CanonicalFuelType,
  ): { opening: number; closing: number } => {
    if (type === "petrol")
      return {
        opening: state.pmsTankOpening,
        closing: state.pmsTankClosing,
      };
    if (type === "diesel")
      return {
        opening: state.agoTankOpening,
        closing: state.agoTankClosing,
      };
    return state.fuelTankValuesByType?.[type] ?? { opening: 0, closing: 0 };
  };

  const setTankForType = (
    type: CanonicalFuelType,
    opening: number,
    closing: number,
  ) => {
    if (type === "petrol") {
      dispatch({
        type: "SET_TANK_VALUES",
        payload: { pmsTankOpening: opening, pmsTankClosing: closing },
      });
    } else if (type === "diesel") {
      dispatch({
        type: "SET_TANK_VALUES",
        payload: { agoTankOpening: opening, agoTankClosing: closing },
      });
    } else {
      dispatch({
        type: "SET_TANK_VALUES",
        payload: { fuelTankValuesByType: { [type]: { opening, closing } } },
      });
    }
  };

  const addPump = (type: CanonicalFuelType) => {
    const pumps = [...pumpsForType(type)];
    const code = getFuelCode(type) || type.toUpperCase();
    const pumpId = `${code}-${pumps.length + 1}-${Math.random()
      .toString(36)
      .slice(2, 6)}`;
    const pump = {
      id: pumpId,
      openingKsh: 0,
      closingKsh: 0,
      openingL: 0,
      closingL: 0,
      salesL: 0,
      salesKsh: 0,
    };
    setPumpsForType(type, [...pumps, pump]);
  };

  const calculateSales = (
    index: number,
    type: CanonicalFuelType,
    field: string,
    value: number,
  ) => {
    const pumps = pumpsForType(type).map((p, i) =>
      i === index ? { ...p, [field]: value } : p,
    );

    // Calculate from the updated pump, not the pre-edit object. The previous
    // implementation mapped the new value into the array but then calculated
    // sales from the old pump reference, leaving exported/summary sales stale.
    const pump = pumps[index];
    if (!pump) return;

    pumps[index] = {
      ...pump,
      // Signed on purpose: a backward counter must stay visible and block
      // save/export rather than being flattened into a positive sale.
      salesL: meterDelta(pump.openingL, pump.closingL),
      salesKsh: meterDelta(pump.openingKsh, pump.closingKsh),
    };

    setPumpsForType(type, pumps);
  };

  const removePump = (index: number, type: CanonicalFuelType) => {
    if (confirm("Delete this pump?")) {
      const pumps = [...pumpsForType(type)];
      pumps.splice(index, 1);
      setPumpsForType(type, pumps);
    }
  };

  const priceForType = (type: CanonicalFuelType): number =>
    shiftPrices[type] ?? stationPriceOf(type);

  const stationPriceOf = (type: CanonicalFuelType): number => {
    const dynamic = fuelTypeApi.getPriceFor(type);
    if (dynamic && dynamic > 0) return dynamic;
    // Legacy scalars are only a last resort and must still be plausible for the
    // station's country — a restored blob can hold a foreign-market figure.
    if (type === "petrol") {
      const v = state.pmsPrice ?? 0;
      return isPlausibleStationPrice(v, detectedCountry, "Super Petrol")
        ? v
        : 0;
    }
    if (type === "diesel") {
      const v = state.agoPrice ?? 0;
      return isPlausibleStationPrice(v, detectedCountry, "Diesel") ? v : 0;
    }
    return state.fuelPricesByType?.[type] ?? 0;
  };

  const setPriceForType = (type: CanonicalFuelType, value: number) =>
    setShiftPrices((p) => ({ ...p, [type]: value }));

  const addExpense = () => {
    const expense = { desc: "", amount: 0 };
    dispatch({ type: "SET_EXPENSES", payload: [...state.expenses, expense] });
  };

  const updateExpense = (index: number, field: string, value: any) => {
    const expenses = [...state.expenses];
    expenses[index] = {
      ...expenses[index],
      [field]: field === "amount" ? parseFloat(value) || 0 : value,
    };
    dispatch({ type: "SET_EXPENSES", payload: expenses });
  };

  const removeExpense = (index: number) => {
    if (confirm("Delete this expense?")) {
      const expenses = [...state.expenses];
      expenses.splice(index, 1);
      dispatch({ type: "SET_EXPENSES", payload: expenses });
    }
  };

  const calculateSummary = () => {
    // Sum pump sales across ALL tracked fuel types (not just PMS/AGO).
    const salesByType: Record<string, number> = {};
    let totalRevenue = 0;
    for (const ft of trackedFuelTypes) {
      const pumps = pumpsForType(ft) ?? [];
      const sales = pumps.reduce((sum, pump) => sum + (pump.salesKsh || 0), 0);
      salesByType[ft] = sales;
      totalRevenue += sales;
    }
    const totalExpenses = state.expenses.reduce(
      (sum, expense) => sum + (expense.amount || 0),
      0,
    );
    const cashInHand = totalRevenue - totalExpenses - (state.tillPayment || 0);
    const netIncome = (state.tillPayment || 0) + cashInHand;

    return {
      ...salesByType,
      totalPmsSalesKsh: salesByType.petrol ?? 0,
      totalAgoSalesKsh: salesByType.diesel ?? 0,
      salesByType,
      totalRevenue,
      totalExpenses,
      cashInHand,
      netIncome,
    };
  };

  const summary = calculateSummary();

  const clearSalesData = () => {
    if (confirm("Clear all sales data?")) {
      dispatch({ type: "SET_PMS_PUMPS", payload: [] });
      dispatch({ type: "SET_AGO_PUMPS", payload: [] });
      // Clear dynamic fuel-type pumps too.
      const cleared: Record<string, typeof state.pmsPumps> = {};
      for (const ft of trackedFuelTypes) {
        if (ft !== "petrol" && ft !== "diesel") cleared[ft] = [];
      }
      if (Object.keys(cleared).length > 0) {
        dispatch({
          type: "SET_FUEL_PUMPS_BY_TYPE",
          payload: { ...state.fuelPumpsByType, ...cleared },
        });
      }
      dispatch({ type: "SET_EXPENSES", payload: [] });
      dispatch({ type: "SET_TILL_PAYMENT", payload: 0 });
      setTillBreakdown([]);
      setCounted({ total: null, cash: null });
      // Keep the station's configured prices — do NOT reset to hardcoded
      // Kenya base prices (that would silently overwrite a user's custom
      // per-litre price on every "Clear" click and confuse cross-device
      // sync).
      dispatch({
        type: "SET_SALES_DATE",
        payload: todayLocalISO(),
      });
      dispatch({ type: "SET_SHIFT", payload: "Day" });
      dispatch({
        type: "SET_TANK_VALUES",
        payload: {
          pmsTankOpening: 0,
          pmsTankClosing: 0,
          agoTankOpening: 0,
          agoTankClosing: 0,
        },
      });
      setLoadedRecordKey(null);
      setShiftPrices({});
    }
  };

  const hasBackwardPumpCounters = () =>
    trackedFuelTypes.some((ft) => hasBackwardCounters(pumpsForType(ft)));

  const saveSalesData = () => {
    if (
      selectedPhotos.length &&
      (photoThumbnailsPending ||
        photoThumbnailError ||
        photoThumbnails.length !== selectedPhotos.length)
    ) {
      toastError(
        photoThumbnailError ||
          "Wait for photo thumbnails to finish preparing before saving this shift.",
      );
      return;
    }
    if (hasBackwardPumpCounters()) {
      toastError(
        "Cannot save this shift: at least one pump closing counter is below its opening counter. Correct the readings or record an authorised meter reset before saving.",
      );
      return;
    }
    const key = `${state.salesDate}_${state.shift}`;
    if (isFinalised(state.salesHistory[key])) {
      toastError(
        "This shift is closed. Open it in Close Shift and choose Correct this shift, so the change is recorded.",
      );
      return;
    }
    if (selectedPhotos.length) {
      void saveOriginalShiftPhotos(key, selectedPhotos, photoRotations).catch(
        () =>
          toastError(
            "Shift data was saved, but the original photos could not be stored on this device. Keep the originals and upload them again if you need to re-extract.",
          ),
      );
    }

    // Preserve posSales from the existing entry — POS sales (PointOfSale tab)
    // are stored in the same salesHistory[key].posSales sub-object. Without
    // this spread, saving Sales Tracking data would silently DESTROY all POS
    // sales for this day/shift (data-loss bug).
    const existing = state.salesHistory[key] || {};

    const salesData = {
      date: state.salesDate,
      shift: state.shift,
      pmsPumps: [...state.pmsPumps],
      agoPumps: [...state.agoPumps],
      fuelPumpsByType: { ...(state.fuelPumpsByType || {}) },
      fuelPricesByType: {
        ...(state.fuelPricesByType || {}),
        ...Object.fromEntries(
          trackedFuelTypes
            .filter((ft) => priceForType(ft) > 0)
            .map((ft) => [ft, priceForType(ft)]),
        ),
      },
      // Per-fuel-type tank readings (Kerosene/LPG/V-Power/...) so cross-device
      // sync + reload preserves them (was missing → tank inventory lost on
      // reload for any non-petrol/diesel fuel).
      fuelTankValuesByType: { ...(state.fuelTankValuesByType || {}) },
      expenses: [...state.expenses],
      tillPayment: state.tillPayment,
      tillBreakdown: [...tillBreakdown],
      writtenTotal: counted.total,
      cashCounted: counted.cash,
      pmsPrice: priceForType("petrol") || state.pmsPrice,
      agoPrice: priceForType("diesel") || state.agoPrice,
      pmsTankOpening: state.pmsTankOpening,
      pmsTankClosing: state.pmsTankClosing,
      agoTankOpening: state.agoTankOpening,
      agoTankClosing: state.agoTankClosing,
      // Preserve POS sales so they survive a Sales Tracking save
      posSales: existing.posSales,
      // Preserve imported reconciliation evidence when the operational form is saved.
      reconciliationImport: existing.reconciliationImport,
      // Store preview-only thumbnails in history. Original photo blobs are
      // retained separately in IndexedDB and are the only files used for OCR.
      photoThumbnails: selectedPhotos.length
        ? photoThumbnails
        : existing.photoThumbnails || photoThumbnails,
      savedAt: new Date().toISOString(),
      // The correction trail stays with the shift. Its readings and dipsticks
      // do not: the form has just replaced them.
      ...(existing.shiftClose
        ? {
            shiftClose: {
              ...existing.shiftClose,
              nozzles: undefined,
              dips: undefined,
            },
          }
        : {}),
    };

    dispatch({
      type: "SET_SALES_HISTORY",
      payload: { ...state.salesHistory, [key]: salesData },
    });

    // Non-blocking save feedback — the FuelContext auto-save (500ms debounce)
    // persists to Supabase app_kv + Realtime, so the data syncs cross-device
    // without a page reload.
    setSaveStatus("saving");
    setTimeout(() => {
      setSaveStatus("synced");
      setLoadedRecordKey(key);
      setPhotoThumbnails(
        selectedPhotos.length
          ? photoThumbnails
          : existing.photoThumbnails || photoThumbnails,
      );
      setTimeout(() => setSaveStatus("idle"), 3000);
    }, 600);
  };

  const loadSalesData = (key: string) => {
    const data = state.salesHistory[key];
    if (!data) return;

    dispatch({ type: "SET_SALES_DATE", payload: data.date });
    dispatch({ type: "SET_SHIFT", payload: data.shift });
    dispatch({ type: "SET_PMS_PUMPS", payload: data.pmsPumps || [] });
    dispatch({ type: "SET_AGO_PUMPS", payload: data.agoPumps || [] });
    if (data.fuelPumpsByType)
      dispatch({
        type: "SET_FUEL_PUMPS_BY_TYPE",
        payload: data.fuelPumpsByType,
      });
    setShiftPrices(
      Object.fromEntries(
        Object.entries({
          petrol: data.pmsPrice,
          diesel: data.agoPrice,
          ...(data.fuelPricesByType || {}),
        }).filter(([, v]) => Number(v) > 0),
      ) as Record<string, number>,
    );
    // Restore per-fuel-type tank readings (Kerosene/LPG/V-Power/...).
    if (data.fuelTankValuesByType)
      dispatch({
        type: "SET_TANK_VALUES",
        payload: { fuelTankValuesByType: data.fuelTankValuesByType },
      });
    dispatch({ type: "SET_EXPENSES", payload: data.expenses || [] });
    dispatch({ type: "SET_TILL_PAYMENT", payload: data.tillPayment || 0 });
    showTillOf(data.date, data.shift);
    dispatch({
      type: "SET_TANK_VALUES",
      payload: {
        pmsTankOpening: data.pmsTankOpening || 0,
        pmsTankClosing: data.pmsTankClosing || 0,
        agoTankOpening: data.agoTankOpening || 0,
        agoTankClosing: data.agoTankClosing || 0,
      },
    });
    setPhotoThumbnails(
      Array.isArray((data as any).photoThumbnails)
        ? (data as any).photoThumbnails
        : [],
    );
    setSelectedPhotos([]);
    setPhotoRotations([]);
    setLoadedRecordKey(key);
  };

  const deleteSalesData = (key: string) => {
    if (isFinalised(state.salesHistory[key])) {
      toastError(
        "This shift is closed. Choose Correct this shift in Close Shift before deleting it.",
      );
      return;
    }
    if (confirm(`Delete sales data for ${key}?`)) {
      const updatedHistory = { ...state.salesHistory };
      delete updatedHistory[key];
      dispatch({ type: "SET_SALES_HISTORY", payload: updatedHistory });
      if (loadedRecordKey === key) {
        setLoadedRecordKey(null);
        setShiftPrices({});
        setPhotoThumbnails([]);
        setSelectedPhotos([]);
        setPhotoRotations([]);
      }
    }
  };

  // Build one immutable export snapshot at click time. Every downloaded
  // format must describe the same station, registered fuel catalog, prices,
  // readings and summary that are visible in Sales Tracking at that moment.
  // The explicit station/fuel metadata prevents export helpers from falling
  // back to legacy/global caches while an async cloud read is in flight.
  const getExportSnapshot = () => ({
    ...state,
    summary,
    __stationId: stationId,
    __registeredFuelTypes: trackedFuelTypes.map((ft) => ({
      canonical: ft,
      name: getFuelLabel(ft),
      active: true,
      price: priceForType(ft),
    })),
    __exportPricesByType: Object.fromEntries(
      trackedFuelTypes.map((ft) => [ft, priceForType(ft)]),
    ),
  });

  const exportHandlers = {
    pdf: async () => {
      if (hasBackwardPumpCounters()) {
        toastError(
          "Correct backward pump counters before printing or exporting this report.",
        );
        return;
      }
      await exportSalesPDF(getExportSnapshot());
    },
    excel: () => {
      if (hasBackwardPumpCounters()) {
        toastError(
          "Correct backward pump counters before printing or exporting this report.",
        );
        return;
      }
      exportSalesExcel(getExportSnapshot());
    },
    txt: () => {
      if (hasBackwardPumpCounters()) {
        toastError(
          "Correct backward pump counters before printing or exporting this report.",
        );
        return;
      }
      exportSalesTXT(getExportSnapshot());
    },
    whatsapp: () => {
      if (hasBackwardPumpCounters()) {
        toastError(
          "Correct backward pump counters before sharing this report.",
        );
        return;
      }
      const data = getSalesData();
      const msg = `*${state.companyData.name}*\n\n*Fuel Sales Report*\n\n${data}\n\n*P.O. Box:* ${state.companyData.poBox || "N/A"}\n*CONTACTS:* ${state.companyData.contacts || "N/A"}\n*EMAIL:* ${state.companyData.email || "N/A"}`;
      const url = `https://wa.me/?text=${encodeURIComponent(msg)}`;
      window.open(url, "_blank");
    },
    email: () => {
      if (hasBackwardPumpCounters()) {
        toastError(
          "Correct backward pump counters before sharing this report.",
        );
        return;
      }
      const data = getSalesData();
      const subject = "Fuel Sales Report";
      const body = `${state.companyData.name}\n\nFuel Sales Report\n\n${data}\n\nP.O. Box: ${state.companyData.poBox || "N/A"}\nCONTACTS: ${state.companyData.contacts || "N/A"}\nEMAIL: ${state.companyData.email || "N/A"}`;
      window.location.href = `mailto:?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
    },
  };

  const getSalesData = () => {
    const fuelLines: string[] = [];
    const summaryLines: string[] = [];
    for (const ft of trackedFuelTypes) {
      const label = getFuelLabel(ft);
      const code = getFuelCode(ft);
      const pumps = pumpsForType(ft) ?? [];
      const price = priceForType(ft);
      fuelLines.push(
        `${label} (${code}) Price: ${currencySymbol} ${formatNumber(price)}/L`,
      );
      fuelLines.push(
        `${label} (${code}) Pumps:\n${
          pumps
            .map(
              (p) =>
                `${p.id}: Sales: ${formatNumber(p.salesL)} L, ${formatNumber(
                  p.salesKsh,
                )} ${currencySymbol}`,
            )
            .join("\n") || "  (no pumps)"
        }`,
      );
      const sales = (summary.salesByType as Record<string, number>)?.[ft] ?? 0;
      summaryLines.push(
        `Total ${label} Sales: ${currencySymbol} ${formatNumber(sales, 2)}`,
      );
    }
    // Dynamic tank inventory per fuel type (not hardcoded PMS/AGO).
    const tankLines = trackedFuelTypes.map((ft) => {
      const label = getFuelLabel(ft);
      const code = getFuelCode(ft);
      const tv =
        ft === "petrol"
          ? { opening: state.pmsTankOpening, closing: state.pmsTankClosing }
          : ft === "diesel"
            ? { opening: state.agoTankOpening, closing: state.agoTankClosing }
            : (state.fuelTankValuesByType?.[ft] ?? { opening: 0, closing: 0 });
      return `${label} (${code}) Tank: Opening: ${formatNumber(tv.opening)} L, Closing: ${formatNumber(tv.closing)} L`;
    });
    return `Date: ${state.salesDate}\nShift: ${state.shift}\n\nFuel Tank Inventory:\n${tankLines.join("\n")}\n\nFuel Pricing & Pumps:\n${fuelLines.join("\n")}\n\nDaily Expenses:\n${state.expenses.map((e) => `${e.desc}: ${formatNumber(e.amount)} ${currencySymbol}`).join("\n")}\n\nTill/Mobile Payment: ${formatNumber(state.tillPayment)} ${currencySymbol}\n\nDaily Summary:\n${summaryLines.join("\n")}\nTotal Revenue: ${currencySymbol} ${formatNumber(summary.totalRevenue, 2)}\nTill/Mobile Payment: ${currencySymbol} ${formatNumber(state.tillPayment, 2)}\nCash In Hand: ${currencySymbol} ${formatNumber(summary.cashInHand, 2)}\nTotal Expenses: ${currencySymbol} ${formatNumber(summary.totalExpenses, 2)}\nNet Income: ${currencySymbol} ${formatNumber(summary.netIncome, 2)}`;
  };

  // Compute a compact revenue summary for a saved history record so the
  // saved-records list can show per-record totals (not just date+shift).
  const getRecordSummary = (data: any) => {
    // DYNAMIC: sum revenue across ALL fuel types — legacy pmsPumps/agoPumps
    // PLUS fuelPumpsByType (Kerosene, V-Power, LPG, …). Was hardcoded to
    // PMS/AGO only, silently dropping revenue from other fuel types.
    const pms = (data.pmsPumps || []).reduce(
      (s: number, p: any) => s + (p.salesKsh || 0),
      0,
    );
    const ago = (data.agoPumps || []).reduce(
      (s: number, p: any) => s + (p.salesKsh || 0),
      0,
    );
    let otherFuelRevenue = 0;
    if (data.fuelPumpsByType && typeof data.fuelPumpsByType === "object") {
      for (const [type, pumps] of Object.entries(data.fuelPumpsByType)) {
        if (type === "petrol" || type === "diesel") continue; // already counted
        otherFuelRevenue += (pumps as any[]).reduce(
          (s: number, p: any) => s + (p.salesKsh || 0),
          0,
        );
      }
    }
    const exp = (data.expenses || []).reduce(
      (s: number, e: any) => s + (e.amount || 0),
      0,
    );
    return {
      revenue: pms + ago + otherFuelRevenue,
      pms,
      ago,
      expenses: exp,
      reconciliationImport: data.reconciliationImport || null,
    };
  };

  // The same formats as Close Shift, from what is in the form right now.
  const formShift = useMemo(() => {
    const saved = state.salesHistory?.[`${state.salesDate}_${state.shift}`];
    const draft = draftFromRecord(
      // A closed shift is locked: its report is the one it was closed with.
      isFinalised(saved)
        ? saved
        : {
            date: state.salesDate,
            shift: state.shift,
            pmsPumps: state.pmsPumps,
            agoPumps: state.agoPumps,
            fuelPumpsByType: {
              ...state.fuelPumpsByType,
              petrol: state.pmsPumps,
              diesel: state.agoPumps,
            },
            expenses: state.expenses,
            tillPayment: state.tillPayment,
            tillBreakdown,
            writtenTotal: counted.total,
            cashCounted: counted.cash,
            pmsTankClosing: state.pmsTankClosing,
            agoTankClosing: state.agoTankClosing,
            fuelTankValuesByType: state.fuelTankValuesByType,
          },
      state.salesHistory,
    );
    return {
      draft,
      result: closeShift(draft, { history: state.salesHistory }),
    };
  }, [
    state.salesDate,
    state.shift,
    state.pmsPumps,
    state.agoPumps,
    state.fuelPumpsByType,
    state.expenses,
    state.tillPayment,
    state.pmsTankClosing,
    state.agoTankClosing,
    state.fuelTankValuesByType,
    state.salesHistory,
    tillBreakdown,
    counted,
  ]);

  const scannedCashProjection = editableResult
    ? projectedCashFromScan(editableResult, state.tillPayment)
    : null;

  return (
    <div
      className="p-4 md:p-6 space-y-3 fp-motion-enter"
      data-ux-surface="sales-tracking"
    >
      <nav
        aria-label="Sales Record Tracking sections"
        className="sticky top-0 z-20 flex gap-1 overflow-x-auto rounded-xl border border-gray-200 bg-white/95 p-2 shadow-sm backdrop-blur dark:border-gray-700 dark:bg-gray-900/95"
      >
        {(
          [
            ["close", "📷 Close Shift"],
            ["month", "Monthly Report"],
            ["form", "Manual Entry"],
            ["history", "History"],
          ] as const
        ).map(([key, label]) => (
          <button
            key={key}
            type="button"
            onClick={() => setView(key)}
            aria-current={view === key ? "page" : undefined}
            className={
              "shrink-0 rounded-lg px-3 py-2 text-sm font-semibold transition-colors " +
              (view === key
                ? "bg-amber-500 text-gray-950"
                : "text-gray-600 hover:bg-gray-100 dark:text-gray-300 dark:hover:bg-gray-800")
            }
          >
            {label}
          </button>
        ))}
      </nav>

      {view === "close" && (
        <ShiftCloser
          stationId={stationId}
          prices={Object.fromEntries(
            trackedFuelTypes.map((ft) => [ft, priceForType(ft)]),
          )}
          fuels={trackedFuelTypes}
          openKey={openKey}
          handed={pages}
          onOpenMonth={() => setView("month")}
        />
      )}
      {view === "month" && <MonthlySalesReport />}

      {/* Image Cropper Modal */}
      {showCropper && pendingFile && (
        <ImageCropper
          file={pendingFile}
          onCrop={handleCropComplete}
          onCancel={handleCropCancel}
        />
      )}

      {view === "form" && (
        <div
          role="group"
          aria-label="Manual entry for one shift or many"
          className="flex gap-1 rounded-xl border border-gray-200 bg-white p-1 dark:border-gray-700 dark:bg-gray-900 sm:w-fit"
        >
          {(
            [
              ["single", "Single"],
              ["batch", "Batch"],
            ] as const
          ).map(([key, label]) => (
            <button
              key={key}
              type="button"
              aria-pressed={entryMode === key}
              onClick={() => setEntryMode(key)}
              className={
                "min-h-11 flex-1 rounded-lg px-6 py-2 text-sm font-semibold sm:flex-none " +
                (entryMode === key
                  ? "bg-amber-500 text-gray-950"
                  : "text-gray-600 hover:bg-gray-100 dark:text-gray-300 dark:hover:bg-gray-800")
              }
            >
              {label}
            </button>
          ))}
        </div>
      )}
      {view === "form" && entryMode === "batch" && (
        <BatchEntry key={batchRun} stationId={stationId} />
      )}

      <div
        className={
          view === "form" && entryMode === "single" ? "space-y-3" : "hidden"
        }
      >
        {/* Scan & Upload Panel - Collapsible */}
        <div
          id="sales-record-photos"
          className="card scroll-mt-24 overflow-hidden"
        >
          <button
            onClick={() => setShowScanPanel(!showScanPanel)}
            className="w-full flex items-center justify-between p-4 hover:bg-gray-50 dark:hover:bg-white dark:bg-gray-800/50 transition-colors"
          >
            <div className="flex items-center gap-3">
              <div className="p-2 rounded-xl bg-gradient-to-br from-amber-500 to-orange-600 text-gray-900 dark:text-white">
                <Sparkles size={24} />
              </div>
              <div className="text-left">
                <h3 className="font-bold text-lg text-gray-900 dark:text-gray-900 dark:text-white">
                  Import from Excel, PDF or text
                </h3>
                <p className="text-sm text-gray-500 dark:text-gray-500 dark:text-gray-400">
                  For notebook photos use Close Shift. This fills the form
                  below.
                </p>
              </div>
            </div>
            <div
              className={`transform transition-transform ${showScanPanel ? "rotate-180" : ""}`}
            >
              <svg
                className="w-5 h-5 text-gray-500"
                fill="none"
                viewBox="0 0 24 24"
                stroke="currentColor"
              >
                <path
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  strokeWidth={2}
                  d="M19 9l-7 7-7-7"
                />
              </svg>
            </div>
          </button>

          {showScanPanel && (
            <div className="border-t border-gray-200 dark:border-gray-700 p-4">
              <section aria-label="Photo extraction" className="mb-5 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h4 className="font-semibold text-gray-900 dark:text-white">
                      Photo extraction
                    </h4>
                    <p className="text-xs text-gray-500 dark:text-gray-400">
                      Add one or multiple pump, deepstick, till or expense
                      photos. Review extracted values before applying them.
                    </p>
                  </div>
                  <span className="rounded-full bg-amber-100 px-3 py-1 text-xs font-semibold text-amber-800 dark:bg-amber-900/40 dark:text-amber-200">
                    {selectedPhotos.length} photo
                    {selectedPhotos.length === 1 ? "" : "s"} selected
                  </span>
                </div>
                {photoThumbnailsPending && (
                  <p className="text-xs text-amber-700 dark:text-amber-300">
                    Preparing compressed shift-photo thumbnails…
                  </p>
                )}
                {photoThumbnailError && (
                  <p
                    role="alert"
                    className="text-xs text-red-700 dark:text-red-300"
                  >
                    {photoThumbnailError}
                  </p>
                )}
                {selectedPhotos.length === 0 && photoThumbnails.length > 0 && (
                  <div className="space-y-2">
                    <p className="text-xs font-semibold text-gray-600 dark:text-gray-300">
                      Saved photos for this shift
                    </p>
                    <div className="grid grid-cols-3 gap-2 sm:grid-cols-4">
                      {photoThumbnails.map((photo, index) => (
                        <div
                          key={`${photo.name}-${index}`}
                          className="overflow-hidden rounded-lg border border-gray-200 dark:border-gray-700"
                        >
                          <img
                            src={photo.dataUrl}
                            alt={`Saved photo preview ${index + 1}`}
                            className="aspect-[4/5] w-full object-contain bg-gray-100 dark:bg-gray-800"
                          />
                          <p className="truncate px-1 py-1 text-[10px] text-gray-600 dark:text-gray-300">
                            {photo.name}
                          </p>
                        </div>
                      ))}
                    </div>
                    <div className="mt-2 flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          void (async () => {
                            try {
                              const originals = await loadOriginalShiftPhotos(
                                `${state.salesDate}_${state.shift}`,
                              );
                              if (!originals.length) {
                                toastError(
                                  "Only preview thumbnails are available for this saved shift. Upload the original photos to re-extract at full resolution.",
                                );
                                return;
                              }
                              const prepared = await Promise.all(
                                originals.map(({ file, rotation }) =>
                                  rotatePhotoFile(file, rotation),
                                ),
                              );
                              await handleMultipleImageFiles(prepared);
                            } catch (error) {
                              toastError(
                                error instanceof Error
                                  ? error.message
                                  : "Could not load the original shift photos.",
                              );
                            }
                          })();
                        }}
                        className="rounded-lg border border-amber-400 px-3 py-2 text-xs font-semibold text-amber-800 dark:text-amber-200"
                      >
                        Re-extract from saved photos
                      </button>
                      <span className="text-[10px] text-gray-500 dark:text-gray-400">
                        Preview thumbnails are never used for OCR. Original
                        files are re-used from this device when available.
                      </span>
                    </div>
                  </div>
                )}
                {selectedPhotos.length > 0 && (
                  <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
                    {selectedPhotos.map((photo, index) => (
                      <article
                        key={`${photo.name}-${photo.lastModified}-${index}`}
                        className="overflow-hidden rounded-xl border border-gray-200 bg-white dark:border-gray-700 dark:bg-gray-900"
                      >
                        <div className="aspect-[4/5] overflow-hidden bg-gray-100 dark:bg-gray-800">
                          {photoPreviewUrls[index] && (
                            <img
                              src={photoPreviewUrls[index]}
                              alt={`Selected sales record photo ${index + 1}`}
                              className="h-full w-full object-contain transition-transform"
                              style={{
                                transform: `rotate(${photoRotations[index] || 0}deg)`,
                              }}
                            />
                          )}
                        </div>
                        <div className="space-y-2 p-2">
                          <p
                            className="truncate text-xs font-medium text-gray-700 dark:text-gray-200"
                            title={photo.name}
                          >
                            Photo {index + 1}: {photo.name}
                          </p>
                          <div className="flex flex-wrap gap-1">
                            <button
                              type="button"
                              onClick={() =>
                                setPhotoRotations((items) =>
                                  items.map((value, itemIndex) =>
                                    itemIndex === index
                                      ? (value + 90) % 360
                                      : value,
                                  ),
                                )
                              }
                              className="rounded-md border px-2 py-1 text-xs"
                            >
                              Rotate
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setRetakePhotoIndex(index);
                                cameraInputRef.current?.click();
                              }}
                              className="rounded-md border px-2 py-1 text-xs"
                            >
                              Retake
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setSelectedPhotos((items) =>
                                  items.filter(
                                    (_, itemIndex) => itemIndex !== index,
                                  ),
                                );
                                setPhotoRotations((items) =>
                                  items.filter(
                                    (_, itemIndex) => itemIndex !== index,
                                  ),
                                );
                              }}
                              className="rounded-md border border-red-200 px-2 py-1 text-xs text-red-700 dark:border-red-900 dark:text-red-300"
                            >
                              Delete
                            </button>
                          </div>
                        </div>
                      </article>
                    ))}
                  </div>
                )}
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setRetakePhotoIndex(null);
                      fileInputRef.current?.click();
                    }}
                    className="rounded-xl border border-gray-300 px-4 py-2.5 text-sm font-semibold dark:border-gray-600"
                  >
                    <Upload size={16} className="mr-2 inline" /> Add Photos
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setRetakePhotoIndex(null);
                      cameraInputRef.current?.click();
                    }}
                    className="rounded-xl border border-gray-300 px-4 py-2.5 text-sm font-semibold dark:border-gray-600"
                  >
                    <Camera size={16} className="mr-2 inline" /> Take Photo
                  </button>
                  <button
                    type="button"
                    onClick={() => void extractSelectedPhotos()}
                    disabled={
                      !selectedPhotos.length || scanStep === "analyzing"
                    }
                    className="rounded-xl bg-amber-500 px-4 py-2.5 text-sm font-semibold text-gray-950 disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    {scanStep === "analyzing" ? (
                      <Loader2 size={16} className="mr-2 inline animate-spin" />
                    ) : (
                      <Sparkles size={16} className="mr-2 inline" />
                    )}
                    Extract Data From Photos
                  </button>
                  {selectedPhotos.length > 0 && (
                    <button
                      type="button"
                      onClick={() => {
                        setSelectedPhotos([]);
                        setPhotoRotations([]);
                      }}
                      className="rounded-xl border border-gray-300 px-4 py-2.5 text-sm dark:border-gray-600"
                    >
                      Clear Photos
                    </button>
                  )}
                </div>
              </section>
              {/* Step indicator */}
              {scanStep !== "idle" && (
                <div className="flex items-center justify-center gap-2 mb-4">
                  <div
                    className={`flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-medium ${
                      scanStep === "uploading"
                        ? "bg-blue-100 text-blue-700 dark:bg-blue-900/50 dark:text-blue-300"
                        : "bg-green-100 text-green-700 dark:bg-green-900/50 dark:text-green-300"
                    }`}
                  >
                    {scanStep === "uploading" ? (
                      <Loader2 size={12} className="animate-spin" />
                    ) : (
                      <CheckCircle2 size={12} />
                    )}
                    Upload
                  </div>
                  <div className="w-4 h-px bg-gray-300 dark:bg-gray-600" />
                  <div
                    className={`flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-medium ${
                      scanStep === "analyzing"
                        ? "bg-blue-100 text-blue-700 dark:bg-blue-900/50 dark:text-blue-300"
                        : scanStep === "review"
                          ? "bg-green-100 text-green-700 dark:bg-green-900/50 dark:text-green-300"
                          : "bg-gray-100 text-gray-500"
                    }`}
                  >
                    {scanStep === "analyzing" ? (
                      <Loader2 size={12} className="animate-spin" />
                    ) : scanStep === "review" ? (
                      <CheckCircle2 size={12} />
                    ) : (
                      <Sparkles size={12} />
                    )}
                    OCR Reading
                  </div>
                  <div className="w-4 h-px bg-gray-300 dark:bg-gray-600" />
                  <div
                    className={`flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-medium ${
                      scanStep === "review"
                        ? "bg-amber-100 text-amber-700 dark:bg-amber-900/50 dark:text-amber-300"
                        : "bg-gray-100 text-gray-500"
                    }`}
                  >
                    <Pencil size={12} />
                    Review
                  </div>
                </div>
              )}

              {/* Idle state - Upload zone */}
              {scanStep === "idle" && (
                <div
                  ref={dropZoneRef}
                  onDragEnter={handleDragEnter}
                  onDragLeave={handleDragLeave}
                  onDragOver={handleDragOver}
                  onDrop={handleDrop}
                  className={`relative border-2 border-dashed rounded-2xl p-8 text-center transition-all ${
                    isDragging
                      ? "border-amber-500 bg-amber-50 dark:bg-amber-900/20"
                      : "border-gray-300 dark:border-gray-600 hover:border-amber-400 hover:bg-amber-50/50 dark:hover:bg-amber-900/10"
                  }`}
                >
                  <div className="flex flex-col items-center gap-4">
                    <div className="p-4 rounded-full bg-gradient-to-br from-amber-100 to-orange-100 dark:from-amber-900/30 dark:to-orange-900/30">
                      <Image
                        size={32}
                        className="text-amber-600 dark:text-amber-400"
                      />
                    </div>
                    <div>
                      <p className="font-semibold text-gray-900 dark:text-gray-900 dark:text-white mb-1">
                        Drop your sales record here
                      </p>
                      <p className="text-sm text-gray-500 dark:text-gray-500 dark:text-gray-400">
                        or use the buttons below
                      </p>
                    </div>

                    <div className="flex flex-wrap justify-center gap-3 mt-2">
                      <button
                        onClick={() => cameraInputRef.current?.click()}
                        className="flex items-center gap-2 px-5 py-2.5 bg-gradient-to-r from-amber-500 to-orange-500 hover:from-amber-600 hover:to-orange-600 text-gray-900 dark:text-white font-medium rounded-xl shadow-lg shadow-amber-500/25 transition-all"
                      >
                        <Camera size={18} />
                        Take Photo
                      </button>
                      <button
                        onClick={() => fileInputRef.current?.click()}
                        className="flex items-center gap-2 px-5 py-2.5 bg-white dark:bg-gray-800 border border-gray-300 dark:border-gray-600 hover:border-amber-400 text-gray-700 dark:text-gray-200 font-medium rounded-xl transition-all"
                      >
                        <Upload size={18} />
                        Choose File
                      </button>
                    </div>

                    <div className="w-full max-w-3xl mt-4 space-y-2 text-left">
                      <label
                        htmlFor="fuel-sales-text-record"
                        className="block text-sm font-semibold text-gray-800 dark:text-gray-100"
                      >
                        Or paste / type a text record
                      </label>
                      <textarea
                        id="fuel-sales-text-record"
                        value={textRecord}
                        onChange={(event) => setTextRecord(event.target.value)}
                        rows={7}
                        placeholder={
                          "Paste SMS reports, shift summaries, sales records or expense notes here...\nExample: Date: 22/11/2026\nShift: Day\nTotal Sales: KSh 125,000\nTill: KSh 20,000\nCash: KSh 100,000\nGenerator: 5,000"
                        }
                        className="w-full rounded-xl border border-gray-300 bg-white p-3 text-sm text-gray-900 focus:border-amber-500 focus:ring-2 focus:ring-amber-500/20 dark:border-gray-600 dark:bg-gray-900 dark:text-gray-100"
                      />
                      <div className="flex flex-wrap items-center gap-3">
                        <button
                          type="button"
                          onClick={handleTextRecordImport}
                          disabled={!textRecord.trim()}
                          className="inline-flex items-center gap-2 rounded-xl bg-amber-600 px-4 py-2.5 font-semibold text-white hover:bg-amber-700 disabled:cursor-not-allowed disabled:opacity-50"
                        >
                          <Sparkles size={17} />
                          Analyse text &amp; fill fields
                        </button>
                        <span className="text-xs text-gray-500 dark:text-gray-400">
                          Analysed on this device. Extracted data opens in
                          Review before it is applied.
                        </span>
                      </div>
                    </div>
                    {excelImporting && (
                      <p className="mb-3 text-sm text-amber-700 dark:text-amber-300">
                        Reading Excel workbook…
                      </p>
                    )}
                    {excelImport && (
                      <div className="mt-5 w-full max-w-3xl rounded-xl border border-emerald-300 bg-emerald-50/70 p-4 text-left dark:border-emerald-800 dark:bg-emerald-950/20">
                        <div className="flex flex-wrap items-center justify-between gap-3">
                          <div>
                            <h4 className="font-semibold text-gray-900 dark:text-gray-100">
                              Excel reconciliation preview
                            </h4>
                            <p className="text-xs text-gray-600 dark:text-gray-400">
                              {excelImport.fileName} · {excelImport.rows.length}{" "}
                              rows · {excelImport.skippedRows} skipped
                            </p>
                          </div>
                          <select
                            aria-label="Workbook sheet"
                            value={excelImport.selectedSheet}
                            onChange={(event) =>
                              excelFile &&
                              void handleExcelWorkbook(
                                excelFile,
                                event.target.value,
                              )
                            }
                            className="rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm dark:border-gray-600 dark:bg-gray-900"
                          >
                            {excelImport.sheetNames.map((name) => (
                              <option key={name} value={name}>
                                {name}
                              </option>
                            ))}
                          </select>
                        </div>
                        <div className="mt-3 grid grid-cols-2 gap-2 text-sm sm:grid-cols-4">
                          <div className="rounded-lg bg-white/80 p-2 dark:bg-gray-900/60">
                            <span className="block text-xs text-gray-500">
                              Shift records
                            </span>
                            <strong>{excelImport.rows.length}</strong>
                          </div>
                          <div className="rounded-lg bg-white/80 p-2 dark:bg-gray-900/60">
                            <span className="block text-xs text-gray-500">
                              Distinct shifts
                            </span>
                            <strong>
                              {
                                new Set(
                                  excelImport.rows.map(
                                    (row) => `${row.date}_${row.shift}`,
                                  ),
                                ).size
                              }
                            </strong>
                          </div>
                          <div className="rounded-lg bg-white/80 p-2 dark:bg-gray-900/60">
                            <span className="block text-xs text-gray-500">
                              With audit flags
                            </span>
                            <strong>
                              {
                                excelImport.rows.filter((row) => row.auditFlags)
                                  .length
                              }
                            </strong>
                          </div>
                          <div className="rounded-lg bg-white/80 p-2 dark:bg-gray-900/60">
                            <span className="block text-xs text-gray-500">
                              Original SMS
                            </span>
                            <strong>
                              {
                                excelImport.rows.filter(
                                  (row) => row.originalMessage,
                                ).length
                              }
                            </strong>
                          </div>
                        </div>
                        <div className="mt-3 max-h-64 overflow-auto rounded-lg border border-gray-200 bg-white dark:border-gray-700 dark:bg-gray-900">
                          <table className="w-full text-xs">
                            <thead className="sticky top-0 bg-gray-100 dark:bg-gray-800">
                              <tr>
                                <th className="p-2 text-left">Shift</th>
                                <th className="p-2 text-right">Sales</th>
                                <th className="p-2 text-right">Till</th>
                                <th className="p-2 text-right">
                                  Deductions/Credit
                                </th>
                                <th className="p-2 text-right">Cash</th>
                                <th className="p-2 text-right">Variance</th>
                                <th className="p-2 text-left">
                                  Expenses / Credit
                                </th>
                                <th className="p-2 text-left">Audit</th>
                                <th className="p-2 text-left">Original SMS</th>
                              </tr>
                            </thead>
                            <tbody>
                              {excelImport.rows.slice(0, 100).map((row) => (
                                <tr
                                  key={`${row.sourceSheet}-${row.sourceRow}`}
                                  className="border-t border-gray-100 dark:border-gray-800"
                                >
                                  <td className="p-2">
                                    {row.date} {row.shift}
                                  </td>
                                  <td className="p-2 text-right">
                                    {row.totalSales?.toLocaleString("en-KE", {
                                      minimumFractionDigits: 2,
                                    }) ?? "—"}
                                  </td>
                                  <td className="p-2 text-right">
                                    {row.till?.toLocaleString("en-KE") ?? "—"}
                                  </td>
                                  <td className="p-2 text-right">
                                    {row.deductionsAndCredit?.toLocaleString(
                                      "en-KE",
                                    ) ?? "—"}
                                  </td>
                                  <td className="p-2 text-right">
                                    {row.reportedCash?.toLocaleString(
                                      "en-KE",
                                    ) ?? "—"}
                                  </td>
                                  <td className="p-2 text-right">
                                    {row.variance?.toLocaleString("en-KE", {
                                      minimumFractionDigits: 2,
                                    }) ?? "—"}
                                  </td>
                                  <td
                                    className="max-w-xs p-2"
                                    title={row.expensesAndCreditDescriptions}
                                  >
                                    {row.expensesAndCreditDescriptions.slice(
                                      0,
                                      90,
                                    ) || "—"}
                                  </td>
                                  <td
                                    className="max-w-xs p-2"
                                    title={row.auditFlags}
                                  >
                                    {row.auditFlags.slice(0, 60) || "—"}
                                  </td>
                                  <td className="p-2">
                                    {row.originalMessage ? (
                                      <details>
                                        <summary className="cursor-pointer text-blue-600">
                                          View SMS
                                        </summary>
                                        <pre className="max-w-sm whitespace-pre-wrap">
                                          {row.originalMessage}
                                        </pre>
                                      </details>
                                    ) : (
                                      "—"
                                    )}
                                  </td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                          {excelImport.rows.length > 100 && (
                            <p className="p-2 text-center text-gray-500">
                              Showing first 100 rows of{" "}
                              {excelImport.rows.length}.
                            </p>
                          )}
                        </div>
                        <p className="mt-2 text-xs text-amber-800 dark:text-amber-300">
                          Import adds reconciliation evidence to shift history.
                          It does not invent pump readings or post
                          expenses/credits to ledgers. Existing pump and POS
                          data is preserved; repeat imports are deduplicated by
                          source content.
                        </p>
                        <div className="mt-3 flex flex-wrap gap-2">
                          <button
                            type="button"
                            onClick={applyExcelReconciliation}
                            className="rounded-lg bg-emerald-600 px-4 py-2 text-sm font-semibold text-white hover:bg-emerald-700"
                          >
                            Import{" "}
                            {
                              new Set(
                                excelImport.rows.map(
                                  (row) => `${row.date}_${row.shift}`,
                                ),
                              ).size
                            }{" "}
                            shifts
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setExcelImport(null);
                              setExcelFile(null);
                            }}
                            className="rounded-lg border border-gray-300 px-4 py-2 text-sm dark:border-gray-600"
                          >
                            Clear preview
                          </button>
                        </div>
                      </div>
                    )}
                    <p className="mt-2 text-xs text-gray-400 dark:text-gray-500">
                      Supports: pasted text, Excel workbooks (.xls, .xlsx),
                      photos (JPG, PNG), PDFs and documents
                    </p>
                  </div>
                </div>
              )}

              {/* Uploading state */}
              {scanStep === "uploading" && (
                <div className="flex flex-col items-center justify-center py-12">
                  <div className="relative">
                    <div className="w-16 h-16 rounded-full border-4 border-amber-200 dark:border-amber-800" />
                    <div className="absolute inset-0 w-16 h-16 rounded-full border-4 border-amber-500 border-t-transparent animate-spin" />
                  </div>
                  <p className="mt-4 font-medium text-gray-900 dark:text-gray-900 dark:text-white">
                    Uploading document...
                  </p>
                </div>
              )}

              {/* Analyzing state */}
              {scanStep === "analyzing" && (
                <div className="flex flex-col items-center justify-center py-12">
                  <div className="relative">
                    <div className="w-20 h-20 rounded-2xl bg-gradient-to-br from-amber-100 to-orange-100 dark:from-amber-900/30 dark:to-orange-900/30 flex items-center justify-center">
                      <Sparkles
                        size={32}
                        className="text-amber-600 dark:text-amber-400 animate-pulse"
                      />
                    </div>
                  </div>
                  <p className="mt-4 font-medium text-gray-900 dark:text-gray-900 dark:text-white">
                    Reading your document visually (OCR)...
                  </p>
                  <p className="text-sm text-gray-500 dark:text-gray-500 dark:text-gray-400 mt-1">
                    Extracting pump readings, expenses, and totals
                    {scanProgress > 0 ? ` — ${scanProgress}%` : ""}
                  </p>
                  {scanProgress > 0 && (
                    <div className="w-56 h-1.5 bg-gray-200 dark:bg-gray-700 rounded-full mt-3 overflow-hidden">
                      <div
                        className="h-full bg-amber-500 transition-all"
                        style={{ width: `${scanProgress}%` }}
                      />
                    </div>
                  )}
                </div>
              )}

              {/* Error state */}
              {scanStep === "error" && (
                <div className="bg-amber-50 dark:bg-amber-900/20 rounded-xl p-6 text-center">
                  <div className="w-12 h-12 rounded-full bg-amber-100 dark:bg-amber-900/50 flex items-center justify-center mx-auto mb-3">
                    <AlertCircle
                      size={24}
                      className="text-amber-600 dark:text-amber-400"
                    />
                  </div>
                  <p className="font-medium text-amber-900 dark:text-amber-200 mb-1">
                    {scanError}
                  </p>
                  {scanSuggestion && (
                    <p className="text-sm text-amber-700 dark:text-amber-300 mb-3">
                      {scanSuggestion}
                    </p>
                  )}
                  <p className="text-xs text-gray-500 dark:text-gray-500 dark:text-gray-400 mb-4">
                    AI service may be temporarily busy. You can try again or
                    enter data manually below.
                  </p>
                  <div className="flex flex-col sm:flex-row gap-3 justify-center">
                    <button
                      onClick={resetScan}
                      className="px-4 py-2 bg-amber-600 hover:bg-amber-700 text-gray-900 dark:text-white rounded-lg font-medium transition-colors"
                    >
                      Try Again
                    </button>
                    <button
                      onClick={() => {
                        resetScan();
                        setShowScanPanel(false);
                        // Scroll to manual entry section
                        setTimeout(() => {
                          const dateSection = document.querySelector(
                            '[data-section="date-shift"]',
                          );
                          if (dateSection)
                            dateSection.scrollIntoView({ behavior: "smooth" });
                        }, 100);
                      }}
                      className="px-4 py-2 bg-gray-600 hover:bg-gray-700 text-gray-900 dark:text-white rounded-lg font-medium transition-colors"
                    >
                      Enter Manually Instead
                    </button>
                  </div>
                </div>
              )}

              {/* Review state - Editable preview */}
              {scanStep === "review" && editableResult && (
                <div className="space-y-2">
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2">
                      {editableResult.pumps?.length ||
                      editableResult.expenses?.length ||
                      Object.keys(editableResult.fuelPricing || {}).length ||
                      editableResult.tanks?.length ? (
                        <CheckCircle2 size={20} className="text-green-600" />
                      ) : (
                        <AlertTriangle size={20} className="text-amber-600" />
                      )}
                      <span
                        className={`font-medium ${
                          editableResult.pumps?.length ||
                          editableResult.expenses?.length ||
                          Object.keys(editableResult.fuelPricing || {})
                            .length ||
                          editableResult.tanks?.length
                            ? "text-green-700 dark:text-green-300"
                            : "text-amber-700 dark:text-amber-300"
                        }`}
                      >
                        {editableResult.pumps?.length ||
                        editableResult.expenses?.length ||
                        Object.keys(editableResult.fuelPricing || {}).length ||
                        editableResult.tanks?.length
                          ? "Data extracted — review before applying"
                          : "Nothing could be read from this image"}
                      </span>
                      {editableResult.confidence && (
                        <span
                          className={`text-xs px-2 py-0.5 rounded-full ${
                            editableResult.confidence === "high"
                              ? "bg-green-100 text-green-700"
                              : editableResult.confidence === "medium"
                                ? "bg-yellow-100 text-yellow-700"
                                : "bg-red-100 text-red-700"
                          }`}
                        >
                          {editableResult.confidence} confidence
                        </span>
                      )}
                    </div>
                  </div>

                  <p className="text-sm text-gray-600 dark:text-gray-500 dark:text-gray-400">
                    Review and edit the extracted data below, then click "Apply
                    to Form" to use it. Manual edits take precedence over OCR
                    values.
                  </p>

                  {editableResult.fieldEvidence &&
                    editableResult.fieldEvidence.length > 0 && (
                      <div className="rounded-xl border border-gray-200 p-3 dark:border-gray-700">
                        <h4 className="mb-2 text-sm font-semibold">
                          Extracted values and source evidence
                        </h4>
                        <div className="max-h-64 space-y-2 overflow-y-auto">
                          {editableResult.fieldEvidence.map((item, index) => {
                            const photoIndex = selectedPhotos.findIndex(
                              (photo) => photo.name === item.sourcePhoto,
                            );
                            const savedPhoto = photoThumbnails.find(
                              (photo) => photo.name === item.sourcePhoto,
                            );
                            const sourceImage =
                              photoPreviewUrls[photoIndex] ||
                              savedPhoto?.dataUrl;
                            return (
                              <div
                                key={`${item.sourcePhoto}-${item.field}-${index}`}
                                className="flex flex-wrap items-start justify-between gap-2 rounded-lg bg-gray-50 p-2 text-xs dark:bg-gray-800"
                              >
                                <div className="flex min-w-0 flex-1 items-start gap-2">
                                  {sourceImage && (
                                    <img
                                      src={sourceImage}
                                      alt={`Source for ${item.field}`}
                                      className="h-14 w-12 shrink-0 rounded bg-white object-contain dark:bg-gray-900"
                                    />
                                  )}
                                  <div className="min-w-0">
                                    <p className="font-semibold">
                                      {item.field}:{" "}
                                      {formatNumber(Number(item.value), 2)}
                                    </p>
                                    <p className="text-gray-500 dark:text-gray-400">
                                      Source: {item.sourcePhoto}
                                    </p>
                                    <p className="mt-0.5 text-gray-500 dark:text-gray-400">
                                      {item.evidence}
                                    </p>
                                  </div>
                                </div>
                                <span
                                  className={`rounded-full px-2 py-1 font-semibold ${
                                    item.confidence === "high"
                                      ? "bg-green-100 text-green-800"
                                      : "bg-yellow-100 text-yellow-800"
                                  }`}
                                >
                                  {item.confidence === "low"
                                    ? "Check this — low confidence"
                                    : `${item.confidence} confidence`}
                                </span>
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    )}

                  {/* Editable fields */}
                  <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
                    <div className="form-group">
                      <label className="text-xs">Date</label>
                      <input
                        type="date"
                        value={editableResult.date || ""}
                        onChange={(e) =>
                          updateEditableField("date", e.target.value)
                        }
                        className="text-sm"
                      />
                    </div>
                    <div className="form-group">
                      <label className="text-xs">Shift</label>
                      <select
                        value={editableResult.shift || ""}
                        onChange={(e) =>
                          updateEditableField("shift", e.target.value)
                        }
                        className="text-sm"
                      >
                        <option value="">Not specified</option>
                        <option value="Day">Day</option>
                        <option value="Night">Night</option>
                      </select>
                    </div>
                    <div className="form-group">
                      <label className="text-xs">Till/M-Pesa total</label>
                      <input
                        type="number"
                        value={editableResult.tillAmount ?? ""}
                        onChange={(e) =>
                          updateEditableField(
                            "tillAmount",
                            parseInputNumber(e.target.value) ?? 0,
                          )
                        }
                        className="text-sm"
                        placeholder="0"
                      />
                    </div>
                    {(editableResult.tillAmounts || []).map((amount, index) => (
                      <div className="form-group" key={`till-${index}`}>
                        <label className="text-xs">Till {index + 1}</label>
                        <div className="flex gap-1">
                          <input
                            type="number"
                            value={amount}
                            onChange={(e) =>
                              updateEditableTillAmount(
                                index,
                                parseInputNumber(e.target.value) ?? 0,
                              )
                            }
                            className="text-sm"
                          />
                          <button
                            type="button"
                            onClick={() => {
                              const tillAmounts = (
                                editableResult.tillAmounts || []
                              ).filter((_, itemIndex) => itemIndex !== index);
                              setEditableResult({
                                ...editableResult,
                                tillAmounts,
                                tillAmount: tillAmounts.reduce(
                                  (sum, value) => sum + value,
                                  0,
                                ),
                              });
                            }}
                            className="rounded border px-2 text-xs text-red-600"
                            aria-label={`Remove Till ${index + 1}`}
                          >
                            ×
                          </button>
                        </div>
                      </div>
                    ))}
                    {editableResult.tillAmounts &&
                      editableResult.tillAmounts.length > 0 &&
                      editableResult.tillReportedAmount != null &&
                      Math.abs(
                        editableResult.tillAmounts.reduce(
                          (sum, value) => sum + value,
                          0,
                        ) - editableResult.tillReportedAmount,
                      ) > 0.01 && (
                        <p className="col-span-full rounded-lg bg-yellow-100 p-2 text-xs text-yellow-900 dark:bg-yellow-950/40 dark:text-yellow-200">
                          Till total mismatch: separate amounts add up to{" "}
                          {formatNumber(
                            editableResult.tillAmounts.reduce(
                              (sum, value) => sum + value,
                              0,
                            ),
                            2,
                          )}
                          , but the photographed total reads{" "}
                          {formatNumber(editableResult.tillReportedAmount, 2)}.
                          The individual amounts are used to calculate the
                          total; verify the source.
                        </p>
                      )}
                    <div className="col-span-full">
                      <button
                        type="button"
                        onClick={() => {
                          const tillAmounts = [
                            ...(editableResult.tillAmounts || []),
                            0,
                          ];
                          setEditableResult({
                            ...editableResult,
                            tillAmounts,
                            tillAmount: tillAmounts.reduce(
                              (sum, value) => sum + value,
                              0,
                            ),
                          });
                        }}
                        className="rounded-lg border px-3 py-2 text-xs font-semibold"
                      >
                        + Add Till Amount
                      </button>
                    </div>
                    <div className="form-group">
                      <label className="text-xs">Cash</label>
                      <input
                        type="number"
                        value={editableResult.cashAmount ?? ""}
                        onChange={(e) =>
                          updateEditableField(
                            "cashAmount",
                            parseInputNumber(e.target.value) ?? 0,
                          )
                        }
                        className="text-sm"
                        placeholder="0"
                      />
                    </div>
                  </div>

                  {/* Pumps */}
                  {editableResult.pumps && editableResult.pumps.length > 0 && (
                    <div>
                      <h4 className="font-medium text-sm mb-2">
                        Pumps ({editableResult.pumps.length})
                      </h4>
                      <div className="space-y-2 max-h-48 overflow-y-auto">
                        {editableResult.pumps.map((pump, i) => (
                          <div
                            key={i}
                            className="flex items-center gap-2 p-2 bg-gray-50 dark:bg-gray-800 rounded-lg text-sm"
                          >
                            <input
                              type="text"
                              value={pump.name}
                              onChange={(e) =>
                                updateEditablePump(i, "name", e.target.value)
                              }
                              className="flex-1 min-w-0 px-2 py-1 rounded border text-xs"
                              placeholder="Name"
                            />
                            <select
                              value={pump.fuelType || ""}
                              onChange={(e) =>
                                updateEditablePump(
                                  i,
                                  "fuelType",
                                  e.target.value,
                                )
                              }
                              className="px-2 py-1 rounded border text-xs"
                            >
                              <option value="">Unassigned</option>
                              {trackedFuelTypes.map((ft) => (
                                <option key={ft} value={ft}>
                                  {getFuelLabel(ft)} ({getFuelCode(ft)})
                                </option>
                              ))}
                            </select>
                            <div className="grid grid-cols-2 gap-1">
                              <input
                                type="number"
                                value={pump.openingReading ?? ""}
                                onChange={(e) =>
                                  updateEditablePump(
                                    i,
                                    "openingReading",
                                    parseInputNumber(e.target.value),
                                  )
                                }
                                className="w-28 px-2 py-1 rounded border text-xs"
                                placeholder="Opening KSh"
                              />
                              <input
                                type="number"
                                value={pump.closingReading ?? ""}
                                onChange={(e) =>
                                  updateEditablePump(
                                    i,
                                    "closingReading",
                                    parseInputNumber(e.target.value),
                                  )
                                }
                                className="w-28 px-2 py-1 rounded border text-xs"
                                placeholder="Closing KSh"
                              />
                              <input
                                type="number"
                                value={pump.openingLitres ?? ""}
                                onChange={(e) =>
                                  updateEditablePump(
                                    i,
                                    "openingLitres",
                                    parseInputNumber(e.target.value),
                                  )
                                }
                                className="w-24 px-2 py-1 rounded border text-xs"
                                placeholder="Opening L"
                              />
                              <input
                                type="number"
                                value={pump.closingLitres ?? ""}
                                onChange={(e) =>
                                  updateEditablePump(
                                    i,
                                    "closingLitres",
                                    parseInputNumber(e.target.value),
                                  )
                                }
                                className="w-24 px-2 py-1 rounded border text-xs"
                                placeholder="Closing L"
                              />
                            </div>
                            <div className="text-xs whitespace-nowrap text-gray-500">
                              Sales: {formatNumber(pump.salesAmount ?? 0, 2)}{" "}
                              {currencySymbol}
                              {" · "}
                              {formatNumber(pump.salesLitres ?? 0, 2)} L
                            </div>{" "}
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  {editableResult.otherDetails &&
                    editableResult.otherDetails.length > 0 && (
                      <div>
                        <h4 className="font-medium text-sm mb-2">
                          Other detected details
                        </h4>
                        <div className="grid grid-cols-2 md:grid-cols-4 gap-2">
                          {editableResult.otherDetails.map((item, i) => (
                            <div
                              key={i}
                              className="flex items-center gap-2 p-2 bg-gray-50 dark:bg-gray-800 rounded-lg text-xs"
                            >
                              <span className="font-medium">{item.label}</span>
                              <input
                                type="number"
                                value={item.value ?? ""}
                                onChange={(e) => {
                                  const next = [
                                    ...(editableResult.otherDetails || []),
                                  ];
                                  next[i] = {
                                    ...next[i],
                                    value:
                                      parseInputNumber(e.target.value) ?? 0,
                                  };
                                  updateEditableField("otherDetails", next);
                                }}
                                className="w-24 px-2 py-1 rounded border text-xs"
                              />
                            </div>
                          ))}
                        </div>
                      </div>
                    )}

                  {/* Detected per-litre fuel prices */}
                  {editableResult.fuelPricing &&
                    Object.keys(editableResult.fuelPricing).length > 0 && (
                      <div>
                        <h4 className="font-medium text-sm mb-2">
                          Detected fuel prices ({currencySymbol}/L)
                        </h4>
                        <div className="grid grid-cols-2 md:grid-cols-4 gap-2">
                          {Object.entries(editableResult.fuelPricing).map(
                            ([rawType, price]) => (
                              <div
                                key={rawType}
                                className="flex items-center gap-2 p-2 bg-gray-50 dark:bg-gray-800 rounded-lg text-xs"
                              >
                                <span className="font-medium">
                                  {getFuelLabel(rawType)}
                                </span>
                                <input
                                  type="number"
                                  step="0.01"
                                  value={price ?? ""}
                                  onChange={(e) =>
                                    updateEditableField("fuelPricing", {
                                      ...editableResult.fuelPricing,
                                      [rawType]: parseInputNumber(
                                        e.target.value,
                                      ),
                                    })
                                  }
                                  className="w-24 px-2 py-1 rounded border text-xs"
                                />
                              </div>
                            ),
                          )}
                        </div>
                      </div>
                    )}

                  {/* Detected tank dips */}
                  {editableResult.tanks && editableResult.tanks.length > 0 && (
                    <div>
                      <h4 className="font-medium text-sm mb-2">
                        Detected tank dips (L)
                      </h4>
                      <div className="space-y-2">
                        {editableResult.tanks.map((tank, i) => {
                          const updateTank = (
                            field: "opening" | "closing",
                            value: number,
                          ) => {
                            const next = [...(editableResult.tanks || [])];
                            next[i] = { ...next[i], [field]: value };
                            updateEditableField("tanks", next);
                          };
                          return (
                            <div
                              key={`${tank.fuelType}-${i}`}
                              className="flex items-center gap-2 p-2 bg-gray-50 dark:bg-gray-800 rounded-lg text-xs"
                            >
                              <span className="font-medium w-24 truncate">
                                {getFuelLabel(tank.fuelType)}
                              </span>
                              <input
                                type="number"
                                value={tank.opening ?? ""}
                                onChange={(e) =>
                                  updateTank(
                                    "opening",
                                    parseInputNumber(e.target.value),
                                  )
                                }
                                className="w-28 px-2 py-1 rounded border text-xs"
                                placeholder="Opening"
                                readOnly={continuityLocked}
                                title={
                                  continuityLocked
                                    ? "Inherited from the previous shift closing"
                                    : "Opening dip"
                                }
                              />
                              <input
                                type="number"
                                value={tank.closing ?? ""}
                                onChange={(e) =>
                                  updateTank(
                                    "closing",
                                    parseInputNumber(e.target.value) ?? 0,
                                  )
                                }
                                className="w-28 px-2 py-1 rounded border text-xs"
                                placeholder="Closing"
                              />
                            </div>
                          );
                        })}
                      </div>
                      {editableResult.tanks.some(
                        (tank) =>
                          tank.opening != null &&
                          tank.closing != null &&
                          Number(tank.closing) > Number(tank.opening) + 100,
                      ) && (
                        <p
                          role="alert"
                          className="mt-2 rounded-lg bg-red-100 p-2 text-xs font-semibold text-red-800 dark:bg-red-950/40 dark:text-red-200"
                        >
                          RED WARNING: A deepstick level increased by more than
                          100 litres. Check the photographed value before
                          applying.
                        </p>
                      )}
                      {editableResult.tanks.some(
                        (tank) =>
                          tank.opening != null &&
                          tank.closing != null &&
                          Number(tank.closing) > Number(tank.opening) &&
                          Number(tank.closing) <= Number(tank.opening) + 100,
                      ) && (
                        <p className="mt-2 rounded-lg bg-yellow-100 p-2 text-xs text-yellow-900 dark:bg-yellow-950/40 dark:text-yellow-200">
                          Check this: one or more current deepstick readings are
                          higher than their previous levels.
                        </p>
                      )}
                    </div>
                  )}

                  {/* Cash cross-check — the form derives cash; surface any gap */}
                  {editableResult.cashAmount !== null &&
                    editableResult.cashAmount !== undefined &&
                    scannedCashProjection !== null &&
                    Math.abs(
                      Number(editableResult.cashAmount) - scannedCashProjection,
                    ) > Math.max(1, Math.abs(scannedCashProjection) * 0.01) && (
                      <p className="text-xs text-amber-700 dark:text-amber-300 bg-amber-50 dark:bg-amber-900/20 rounded-lg p-2">
                        Scanned cash in hand ({currencySymbol}{" "}
                        {formatNumber(Number(editableResult.cashAmount), 2)})
                        differs from the revenue, expenses and till on the sheet
                        ({currencySymbol}{" "}
                        {formatNumber(scannedCashProjection, 2)}
                        ). Review before saving.
                      </p>
                    )}

                  {/* Expenses */}
                  {editableResult.expenses &&
                    editableResult.expenses.length > 0 && (
                      <div>
                        <h4 className="font-medium text-sm mb-2">
                          Expenses ({editableResult.expenses.length})
                        </h4>
                        <div className="space-y-2 max-h-32 overflow-y-auto">
                          {editableResult.expenses.map((expense, i) => (
                            <div
                              key={i}
                              className="flex items-center gap-2 p-2 bg-gray-50 dark:bg-gray-800 rounded-lg text-sm"
                            >
                              <input
                                type="text"
                                value={expense.name}
                                onChange={(e) =>
                                  updateEditableExpense(
                                    i,
                                    "name",
                                    e.target.value,
                                  )
                                }
                                className="flex-1 min-w-0 px-2 py-1 rounded border text-xs"
                                placeholder="Description"
                              />
                              <input
                                type="number"
                                value={expense.amount ?? ""}
                                onChange={(e) =>
                                  updateEditableExpense(
                                    i,
                                    "amount",
                                    parseInputNumber(e.target.value) ?? 0,
                                  )
                                }
                                className="w-24 px-2 py-1 rounded border text-xs"
                                placeholder="Amount"
                              />
                              <span className="text-xs text-gray-500">
                                {currencySymbol}
                              </span>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}

                  {/* What the scan actually recovered. Every figure here feeds
                    the Sales / Pump Reading / Combined formats, so the operator
                    can see at a glance what still needs typing. */}
                  <div className="flex flex-wrap items-center gap-2 text-xs">
                    {[
                      {
                        label: "pumps",
                        count: editableResult.pumps?.length || 0,
                      },
                      {
                        label: "expenses",
                        count: editableResult.expenses?.length || 0,
                      },
                      {
                        label: "fuel prices",
                        count: Object.keys(editableResult.fuelPricing || {})
                          .length,
                      },
                      {
                        label: "tank dips",
                        count: editableResult.tanks?.length || 0,
                      },
                    ].map(({ label, count }) => (
                      <span
                        key={label}
                        className={`px-2 py-0.5 rounded-full ${
                          count > 0
                            ? "bg-green-100 text-green-700 dark:bg-green-900/40 dark:text-green-300"
                            : "bg-gray-100 text-gray-500 dark:bg-gray-800 dark:text-gray-400"
                        }`}
                      >
                        {count} {label}
                      </span>
                    ))}
                  </div>

                  {editableResult.additionalNotes && (
                    <p
                      role="status"
                      className="text-xs text-muted-foreground whitespace-pre-line"
                    >
                      {editableResult.additionalNotes}
                    </p>
                  )}

                  {scanIntegrity(editableResult).warnings.length > 0 && (
                    <div
                      role="alert"
                      className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-xs text-amber-800 dark:border-amber-700 dark:bg-amber-900/20 dark:text-amber-200"
                    >
                      <p className="font-semibold mb-1">
                        Nozzle checks - please review
                      </p>
                      <ul className="list-disc pl-4 space-y-1">
                        {scanIntegrity(editableResult).warnings.map((w, i) => (
                          <li key={i}>{w}</li>
                        ))}
                      </ul>
                    </div>
                  )}

                  {(!editableResult.pumps ||
                    editableResult.pumps.length === 0) && (
                    <div className="space-y-2">
                      <p className="text-xs text-amber-700 dark:text-amber-300">
                        No pump rows were recognised. Make sure the pump table
                        is in frame and in focus, or add the readings here.
                      </p>
                      <button
                        type="button"
                        onClick={() =>
                          setEditableResult({
                            ...editableResult,
                            pumps: [
                              ...(editableResult.pumps || []),
                              {
                                name: "",
                                fuelType: "",
                                openingReading: 0,
                                closingReading: 0,
                                openingLitres: 0,
                                closingLitres: 0,
                              } as any,
                            ],
                          })
                        }
                        className="btn btn-outline text-xs flex items-center gap-1"
                      >
                        <Plus size={12} /> Add pump row
                      </button>
                    </div>
                  )}

                  {editableResult.rawText && (
                    <details className="mt-2">
                      <summary className="cursor-pointer text-xs text-blue-600 dark:text-blue-400">
                        What the scan read ({editableResult.rawText.length}{" "}
                        characters)
                      </summary>
                      <pre className="mt-1 max-h-48 overflow-auto whitespace-pre-wrap break-words rounded bg-gray-50 p-2 text-[11px] leading-snug dark:bg-gray-900">
                        {editableResult.rawText.slice(0, 4000)}
                      </pre>
                    </details>
                  )}

                  {/* Fuel prices — printed in the Sales and Combined formats */}
                  {Object.keys(editableResult.fuelPricing || {}).length > 0 && (
                    <div>
                      <h4 className="font-medium text-sm mb-2">
                        Fuel prices ({currencySymbol}/L)
                      </h4>
                      <div className="grid grid-cols-2 md:grid-cols-4 gap-2">
                        {Object.entries(editableResult.fuelPricing || {}).map(
                          ([fuel, price]) => (
                            <div key={fuel} className="form-group">
                              <label className="text-xs">
                                {getFuelLabel(fuel)} ({getFuelCode(fuel)})
                              </label>
                              <input
                                type="number"
                                step="0.01"
                                value={price ?? ""}
                                onChange={(e) =>
                                  updateEditablePrice(
                                    fuel,
                                    parseInputNumber(e.target.value) ?? 0,
                                  )
                                }
                                className="text-sm"
                              />
                            </div>
                          ),
                        )}
                      </div>
                    </div>
                  )}

                  {/* Tank dips — printed in the Pump Reading format */}
                  {(editableResult.tanks?.length || 0) > 0 && (
                    <div>
                      <h4 className="font-medium text-sm mb-2">
                        Tank dips (L)
                      </h4>
                      <div className="space-y-2">
                        {editableResult.tanks!.map((tank, i) => (
                          <div
                            key={`${tank.fuelType}-${i}`}
                            className="flex items-center gap-2 p-2 bg-gray-50 dark:bg-gray-800 rounded-lg text-sm"
                          >
                            <span className="flex-1 min-w-0 truncate">
                              {getFuelLabel(tank.fuelType)} (
                              {getFuelCode(tank.fuelType)})
                            </span>
                            <input
                              type="number"
                              value={tank.opening ?? ""}
                              onChange={(e) =>
                                updateEditableTank(
                                  i,
                                  "opening",
                                  parseInputNumber(e.target.value) ?? 0,
                                )
                              }
                              className="w-28 px-2 py-1 rounded border text-xs"
                              placeholder="Opening"
                            />
                            <input
                              type="number"
                              value={tank.closing ?? ""}
                              onChange={(e) =>
                                updateEditableTank(
                                  i,
                                  "closing",
                                  parseInputNumber(e.target.value) ?? 0,
                                )
                              }
                              className="w-28 px-2 py-1 rounded border text-xs"
                              placeholder="Closing"
                            />
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  {/* Any other figure the scan parked, so nothing is invisible */}
                  {(editableResult.otherDetails?.length || 0) > 0 && (
                    <details className="text-xs">
                      <summary className="cursor-pointer text-gray-600 dark:text-gray-400">
                        Other figures read from the sheet (
                        {editableResult.otherDetails!.length})
                      </summary>
                      <ul className="mt-1 space-y-0.5 text-gray-600 dark:text-gray-400">
                        {editableResult.otherDetails!.map((detail, i) => (
                          <li key={`${detail.label}-${i}`}>
                            {detail.label}: {currencySymbol}{" "}
                            {formatNumber(detail.value, 2)}
                          </li>
                        ))}
                      </ul>
                    </details>
                  )}

                  {/* Actions */}
                  <div className="flex gap-3 pt-2">
                    <button
                      onClick={() => applyScannedData()}
                      className="flex-1 flex items-center justify-center gap-2 px-4 py-2.5 bg-gradient-to-r from-green-500 to-emerald-600 hover:from-green-600 hover:to-emerald-700 text-gray-900 dark:text-white font-medium rounded-xl shadow-lg shadow-green-500/25 transition-all"
                    >
                      <Check size={18} />
                      Apply to Form
                    </button>
                    <button
                      onClick={resetScan}
                      className="px-4 py-2.5 bg-gray-100 dark:bg-gray-800 hover:bg-gray-200 dark:hover:bg-gray-700 text-gray-700 dark:text-gray-200 font-medium rounded-xl transition-colors"
                    >
                      Cancel
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}
        </div>

        <div id="sales-record-combined" className="scroll-mt-24">
          <ShiftFormats
            draft={formShift.draft}
            result={formShift.result}
            history={state.salesHistory}
            final={isFinalised(
              state.salesHistory?.[`${state.salesDate}_${state.shift}`],
            )}
          />
        </div>

        {/* Hidden file inputs */}
        <input
          type="file"
          data-intake="shift"
          ref={cameraInputRef}
          onChange={handleFileChange}
          accept="image/*"
          capture="environment"
          className="hidden"
        />
        <input
          type="file"
          data-intake="shift"
          ref={fileInputRef}
          onChange={handleFileChange}
          accept="image/*,.pdf,.doc,.docx,.xls,.xlsx"
          multiple
          className="hidden"
        />

        {/* Header */}
        <div id="sales-record-sales" className="card scroll-mt-24">
          <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4 mb-6 pb-4 border-b border-gray-200 dark:border-gray-700">
            <div className="flex items-center gap-3">
              <h2 className="text-xl md:text-2xl font-bold text-blue-900 dark:text-blue-200">
                Fuel Sales Tracking
              </h2>
              {/* Cloud sync indicator — shows the user their data is synced */}
              {saveStatus === "saving" && (
                <span className="inline-flex items-center gap-1 text-xs px-2 py-1 rounded-full bg-amber-100 text-amber-700 dark:bg-amber-900/40 dark:text-amber-300">
                  <RefreshCw size={12} className="animate-spin" />
                  Saving to cloud...
                </span>
              )}
              {saveStatus === "synced" && (
                <span className="inline-flex items-center gap-1 text-xs px-2 py-1 rounded-full bg-green-100 text-green-700 dark:bg-green-900/40 dark:text-green-300">
                  <Cloud size={12} />
                  Synced ✓
                </span>
              )}
            </div>
            <div className="flex gap-2 flex-wrap">
              <button
                onClick={() => switchToTab("pos")}
                className="btn btn-outline"
                title="Record a sale in Point of Sale"
                aria-label="Record a sale in Point of Sale"
              >
                <Tag size={16} />
                <span>POS</span>
              </button>
              <button
                onClick={() => switchToTab("fuelsalesreport")}
                className="btn btn-outline"
                title="View consolidated fuel sales report"
                aria-label="View consolidated fuel sales report"
              >
                <BarChart3 size={16} />
                <span>Reports</span>
              </button>
              <button
                onClick={saveSalesData}
                className="btn btn-primary"
                aria-label="Save sales data"
              >
                <Save size={16} />
                <span>Save</span>
              </button>
              <button
                onClick={clearSalesData}
                className="btn btn-outline"
                aria-label="Clear sales data"
              >
                <Trash2 size={16} />
                <span>Clear</span>
              </button>
            </div>
          </div>

          {/* Date & Shift */}
          <div className="mb-6" data-section="date-shift">
            <h3 className="text-lg font-semibold mb-3 flex items-center gap-2">
              <Calendar size={20} className="text-indigo-500" />
              Date & Shift
            </h3>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div className="form-group">
                <label>Date</label>
                <input
                  type="date"
                  value={state.salesDate}
                  onChange={(e) => {
                    showTillOf(e.target.value, state.shift);
                    dispatch({
                      type: "SET_SALES_DATE",
                      payload: e.target.value,
                    });
                  }}
                />
              </div>
              <div className="form-group">
                <label>Shift</label>
                <select
                  value={state.shift}
                  onChange={(e) => {
                    showTillOf(state.salesDate, e.target.value);
                    dispatch({ type: "SET_SHIFT", payload: e.target.value });
                  }}
                >
                  <option value="Day">Day</option>
                  <option value="Night">Night</option>
                </select>
              </div>
            </div>
            {continuityLocked && (
              <div className="mt-3 rounded-lg border border-blue-200 bg-blue-50 px-3 py-2 text-xs text-blue-800 dark:border-blue-900 dark:bg-blue-950/30 dark:text-blue-200">
                <strong>Automatic meter continuity:</strong> this shift's
                opening tank and pump/nozzle readings are inherited from{" "}
                <span className="font-semibold">
                  {continuitySourceKey.replace("_", " — ")}
                </span>{" "}
                closing readings. Re-entry is disabled.
              </div>
            )}
          </div>

          {/* Fuel Tank Inventory — dynamic per fuel type. A station with N fuel
            types gets N tank sections (was hardcoded to only Petrol (PMS) Tank
            + Diesel (AGO) Tank). */}
          <div className="mb-6">
            <h3 className="text-lg font-semibold mb-3 flex items-center gap-2">
              <Fuel size={20} className="text-indigo-500" />
              Fuel Tank Inventory
            </h3>

            {trackedFuelTypes.map((ft) => {
              const label = getFuelLabel(ft);
              const code = getFuelCode(ft);
              // petrol/diesel map to the legacy pmsTank/agoTank fields for
              // backward compatibility; all other fuel types use the dynamic
              // fuelTankValuesByType store.
              const isPetrol = ft === "petrol";
              const isDiesel = ft === "diesel";
              const tankVal = isPetrol
                ? {
                    opening: state.pmsTankOpening,
                    closing: state.pmsTankClosing,
                  }
                : isDiesel
                  ? {
                      opening: state.agoTankOpening,
                      closing: state.agoTankClosing,
                    }
                  : (state.fuelTankValuesByType?.[ft] ?? {
                      opening: 0,
                      closing: 0,
                    });
              const setTank = (opening: number, closing: number) => {
                if (isPetrol) {
                  dispatch({
                    type: "SET_TANK_VALUES",
                    payload: {
                      pmsTankOpening: opening,
                      pmsTankClosing: closing,
                    },
                  });
                } else if (isDiesel) {
                  dispatch({
                    type: "SET_TANK_VALUES",
                    payload: {
                      agoTankOpening: opening,
                      agoTankClosing: closing,
                    },
                  });
                } else {
                  dispatch({
                    type: "SET_TANK_VALUES",
                    payload: {
                      fuelTankValuesByType: { [ft]: { opening, closing } },
                    },
                  });
                }
              };
              return (
                <div className="mb-4" key={ft}>
                  <h4 className="font-medium mb-2 text-gray-700 dark:text-gray-300">
                    {label} ({code}) Tank
                  </h4>
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    <div className="form-group">
                      <label>Opening dipstick (L)</label>
                      <input
                        type="number"
                        value={tankVal.opening ?? ""}
                        readOnly={continuityLocked}
                        title={
                          continuityLocked
                            ? `Inherited automatically from ${continuitySourceKey.replace("_", " — ")} closing`
                            : "Enter the initial opening reading for the first shift"
                        }
                        onChange={(e) =>
                          setTank(
                            parseInputNumber(e.target.value) ?? 0,
                            tankVal.closing,
                          )
                        }
                        step="0.01"
                        placeholder="0"
                        className={
                          continuityLocked
                            ? "bg-gray-100 dark:bg-gray-800 cursor-not-allowed"
                            : ""
                        }
                      />
                    </div>
                    <div className="form-group">
                      <label>Closing dipstick (L)</label>
                      <input
                        type="number"
                        value={tankVal.closing ?? ""}
                        onChange={(e) =>
                          setTank(
                            tankVal.opening,
                            parseInputNumber(e.target.value) ?? 0,
                          )
                        }
                        step="0.01"
                        placeholder="0"
                      />
                    </div>
                  </div>
                </div>
              );
            })}
          </div>

          {/* Fuel Pricing — dynamic per fuel type */}
          <div className="mb-6">
            <h3 className="text-lg font-semibold mb-3 flex items-center gap-2">
              <Tag size={20} className="text-indigo-500" />
              Fuel Pricing
            </h3>
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
              {trackedFuelTypes.map((ft) => {
                const label = getFuelLabel(ft);
                const code = getFuelCode(ft);
                return (
                  <div className="form-group" key={ft}>
                    <label>
                      {label} ({code}) Price ({currencySymbol}/L)
                    </label>
                    <input
                      type="number"
                      value={priceForType(ft)}
                      onChange={(e) =>
                        setPriceForType(
                          ft,
                          parseInputNumber(e.target.value) ?? 0,
                        )
                      }
                      step="0.01"
                    />
                    {stationPriceOf(ft) > 0 &&
                      priceForType(ft) !== stationPriceOf(ft) && (
                        <p className="mt-1 text-xs text-gray-600 dark:text-gray-300">
                          For this shift only. The station&apos;s price is{" "}
                          {formatNumber(stationPriceOf(ft))}.{" "}
                          <button
                            type="button"
                            className="underline"
                            onClick={() =>
                              setShiftPrices((p) => {
                                const { [ft]: _drop, ...rest } = p;
                                return rest;
                              })
                            }
                          >
                            Use it
                          </button>
                        </p>
                      )}
                  </div>
                );
              })}
            </div>
          </div>

          {/* Pumps — dynamic per fuel type. A station with N fuel types gets N
            pump tables (was hardcoded to only Petrol (PMS) Pumps + Diesel
            (AGO) Pumps). */}
          {trackedFuelTypes.map((ft) => {
            const label = getFuelLabel(ft);
            const code = getFuelCode(ft);
            const pumps = pumpsForType(ft);
            return (
              <div
                id={
                  ft === trackedFuelTypes[0] ? "sales-record-pumps" : undefined
                }
                className="mb-6 scroll-mt-24"
                key={ft}
              >
                <div className="flex justify-between items-center mb-3">
                  <h3 className="text-lg font-semibold">
                    {label} ({code}) Pumps
                  </h3>
                  <button
                    onClick={() => addPump(ft)}
                    className="btn btn-primary"
                  >
                    <Plus size={16} />
                    Add {label} Pump
                  </button>
                </div>

                <div className="table-container">
                  <table>
                    <thead>
                      <tr>
                        <th>Pump ID</th>
                        <th>Opening Meter ({currencySymbol})</th>
                        <th>Closing Meter ({currencySymbol})</th>
                        <th>Opening Meter (L)</th>
                        <th>Closing Meter (L)</th>
                        <th>Sales (L)</th>
                        <th>Sales ({currencySymbol})</th>
                        <th>Action</th>
                      </tr>
                    </thead>
                    <tbody>
                      {pumps.map((pump, index) => (
                        <tr key={pump.id || index}>
                          <td>{pump.id}</td>
                          <td>
                            <input
                              type="number"
                              value={pump.openingKsh}
                              readOnly={continuityLocked}
                              title={
                                continuityLocked
                                  ? `Inherited automatically from ${continuitySourceKey.replace("_", " — ")} closing`
                                  : "Enter the initial opening meter for the first shift"
                              }
                              onChange={(e) =>
                                calculateSales(
                                  index,
                                  ft,
                                  "openingKsh",
                                  parseInputNumber(e.target.value) ?? 0,
                                )
                              }
                              step="0.01"
                              className={`w-full bg-transparent border-none outline-none ${continuityLocked ? "cursor-not-allowed opacity-70" : ""}`}
                            />
                          </td>
                          <td>
                            <input
                              type="number"
                              value={pump.closingKsh}
                              onChange={(e) =>
                                calculateSales(
                                  index,
                                  ft,
                                  "closingKsh",
                                  parseInputNumber(e.target.value) ?? 0,
                                )
                              }
                              step="0.01"
                              className="w-full bg-transparent border-none outline-none"
                            />
                          </td>
                          <td>
                            <input
                              type="number"
                              value={pump.openingL}
                              readOnly={continuityLocked}
                              title={
                                continuityLocked
                                  ? `Inherited automatically from ${continuitySourceKey.replace("_", " — ")} closing`
                                  : "Enter the initial opening meter for the first shift"
                              }
                              onChange={(e) =>
                                calculateSales(
                                  index,
                                  ft,
                                  "openingL",
                                  parseInputNumber(e.target.value) ?? 0,
                                )
                              }
                              step="0.01"
                              className={`w-full bg-transparent border-none outline-none ${continuityLocked ? "cursor-not-allowed opacity-70" : ""}`}
                            />
                          </td>
                          <td>
                            <input
                              type="number"
                              value={pump.closingL}
                              onChange={(e) =>
                                calculateSales(
                                  index,
                                  ft,
                                  "closingL",
                                  parseInputNumber(e.target.value) ?? 0,
                                )
                              }
                              step="0.01"
                              className="w-full bg-transparent border-none outline-none"
                            />
                          </td>
                          <td>{formatNumber(pump.salesL)}</td>
                          <td>{formatNumber(pump.salesKsh)}</td>
                          <td>
                            <button
                              onClick={() => removePump(index, ft)}
                              className="btn btn-outline p-1"
                            >
                              <Trash2 size={14} />
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            );
          })}

          {/* Daily Expenses */}
          <div className="mb-6">
            <div className="flex justify-between items-center mb-3">
              <h3 className="text-lg font-semibold">Daily Expenses</h3>
              <button onClick={addExpense} className="btn btn-secondary">
                <Plus size={16} />
                Add Expense
              </button>
            </div>

            <div className="table-container">
              <table>
                <thead>
                  <tr>
                    <th>Description</th>
                    <th>Amount ({currencySymbol})</th>
                    <th>Action</th>
                  </tr>
                </thead>
                <tbody>
                  {state.expenses.map((expense, index) => (
                    <tr key={index}>
                      <td>
                        <input
                          type="text"
                          value={expense.desc}
                          onChange={(e) =>
                            updateExpense(index, "desc", e.target.value)
                          }
                          className="w-full bg-transparent border-none outline-none"
                          placeholder="Expense description"
                        />
                      </td>
                      <td>
                        <input
                          type="number"
                          value={expense.amount}
                          onChange={(e) =>
                            updateExpense(index, "amount", e.target.value)
                          }
                          step="0.01"
                          className="w-full bg-transparent border-none outline-none"
                        />
                      </td>
                      <td>
                        <button
                          onClick={() => removeExpense(index)}
                          className="btn btn-outline p-1"
                        >
                          <Trash2 size={14} />
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          {/* Till/Mobile Payment */}
          <div className="mb-6">
            <h3 className="text-lg font-semibold mb-3">Till/Mobile Payment</h3>
            <div className="grid max-w-2xl grid-cols-1 gap-3 sm:grid-cols-2">
              {Array.from(
                { length: Math.max(2, tillBreakdown.length) },
                (_, index) => (
                  <div className="form-group" key={`till-entry-${index}`}>
                    <label>
                      Till {index + 1} ({currencySymbol})
                    </label>
                    <input
                      type="number"
                      value={tillBreakdown[index] ?? ""}
                      onChange={(e) =>
                        updateTillBreakdown(
                          index,
                          parseInputNumber(e.target.value) ?? 0,
                        )
                      }
                      step="0.01"
                      placeholder="0.00"
                    />
                  </div>
                ),
              )}
            </div>
            <div className="form-group max-w-md">
              <label>Total Till/Mobile Payment ({currencySymbol})</label>
              <input
                type="number"
                value={state.tillPayment}
                onChange={(e) => {
                  setTillBreakdown([]);
                  dispatch({
                    type: "SET_TILL_PAYMENT",
                    payload: parseInputNumber(e.target.value) ?? 0,
                  });
                }}
                step="0.01"
              />
            </div>
            <button
              type="button"
              onClick={() => setTillBreakdown((items) => [...items, 0])}
              className="rounded-lg border px-3 py-2 text-xs font-semibold"
            >
              + Add another Till
            </button>
          </div>

          {/* The page's own figures, to check the readings and the cash */}
          <div className="mb-6" data-section="cash-check">
            <h3 className="mb-3 text-lg font-semibold">Cash check</h3>
            <div className="grid max-w-2xl grid-cols-1 gap-3 sm:grid-cols-2">
              {(
                [
                  ["total", "Total sales on the page"],
                  ["cash", "Cash counted"],
                ] as const
              ).map(([field, label]) => (
                <div className="form-group" key={field}>
                  <label htmlFor={`counted-${field}`}>
                    {label} ({currencySymbol})
                  </label>
                  <input
                    id={`counted-${field}`}
                    type="number"
                    step="0.01"
                    placeholder="Leave empty if not written"
                    value={counted[field] ?? ""}
                    onChange={(e) =>
                      setCounted({
                        ...counted,
                        [field]: parseInputNumber(e.target.value) ?? null,
                      })
                    }
                  />
                </div>
              ))}
            </div>
            <p className="text-sm" role="status">
              {counted.cash === null
                ? `Cash should be ${formatNumber(formShift.result.expectedCash, 2)}.`
                : formShift.result.cashDiff === 0
                  ? "Cash agrees exactly."
                  : `Cash is ${formShift.result.cashDiff < 0 ? "short" : "over"} by ${formatNumber(Math.abs(formShift.result.cashDiff), 2)}.`}
              {formShift.result.salesDiff !== null &&
                Math.abs(formShift.result.salesDiff) > 1 &&
                ` The page's total and the readings differ by ${formatNumber(Math.abs(formShift.result.salesDiff), 2)}.`}
            </p>
          </div>

          {/* Daily Summary — per-fuel-type sales + totals */}
          <div className="sales-summary">
            {trackedFuelTypes.map((ft) => {
              const label = getFuelLabel(ft);
              const sales =
                (summary.salesByType as Record<string, number>)?.[ft] ?? 0;
              return (
                <div className="summary-item" key={ft}>
                  <div className="summary-label">Total {label} Sales</div>
                  <div className="summary-value">
                    {currencySymbol} {formatNumber(sales, 2)}
                  </div>
                </div>
              );
            })}
            <div className="summary-item">
              <div className="summary-label">Total Revenue</div>
              <div className="summary-value">
                {currencySymbol} {formatNumber(summary.totalRevenue, 2)}
              </div>
            </div>
            <div className="summary-item">
              <div className="summary-label">Till/Mobile Payment</div>
              <div className="summary-value">
                {currencySymbol} {formatNumber(state.tillPayment, 2)}
              </div>
            </div>
            <div className="summary-item">
              <div className="summary-label">Cash In Hand</div>
              <div className="summary-value">
                {currencySymbol} {formatNumber(summary.cashInHand, 2)}
              </div>
            </div>
            <div className="summary-item">
              <div className="summary-label">Total Expenses</div>
              <div className="summary-value">
                {currencySymbol} {formatNumber(summary.totalExpenses, 2)}
              </div>
            </div>
            <div className="summary-item">
              <div className="summary-label">Net Income</div>
              <div className="summary-value">
                {currencySymbol} {formatNumber(summary.netIncome, 2)}
              </div>
            </div>
          </div>

          {/* Export Actions */}
          <div className="mt-6">
            <ExportDropdown onExport={exportHandlers} title="Print Report" />
          </div>
        </div>

        {/* Saved Sales Tracking */}
      </div>

      <div
        id="sales-record-history"
        className={view === "history" ? "card" : "hidden"}
      >
        <div className="flex justify-between items-center mb-4">
          <h3 className="text-xl font-bold flex items-center gap-2">
            <BarChart3 size={20} className="text-blue-500" />
            Saved Sales Tracking
            {Object.keys(state.salesHistory).length > 0 && (
              <span className="text-sm font-normal text-gray-500">
                ({Object.keys(state.salesHistory).length} record
                {Object.keys(state.salesHistory).length !== 1 ? "s" : ""})
              </span>
            )}
          </h3>
        </div>
        <div className="history-panel">
          {Object.keys(state.salesHistory).length === 0 ? (
            <div className="text-center py-8 text-gray-500 dark:text-gray-500 dark:text-gray-400">
              <BarChart3 size={40} className="mx-auto mb-2 opacity-30" />
              <p className="text-sm">
                No saved shifts yet. Close your first one in Close Shift.
              </p>
            </div>
          ) : (
            Object.keys(state.salesHistory)
              .sort()
              .reverse()
              .map((key) => {
                const data = state.salesHistory[key];
                const rec = getRecordSummary(data);
                const isActive = loadedRecordKey === key;
                return (
                  <div
                    key={key}
                    className={`history-item ${
                      isActive
                        ? "ring-2 ring-blue-400 bg-blue-50 dark:bg-blue-900/20"
                        : ""
                    }`}
                  >
                    <div className="flex-1 min-w-0">
                      <span className="font-medium">
                        {data.date} - {data.shift} Shift
                      </span>
                      {isFinalised(data) && (
                        <span className="ml-2 text-xs font-semibold text-green-700 dark:text-green-400">
                          Closed ✅
                        </span>
                      )}
                      {isActive && (
                        <span className="ml-2 text-xs text-blue-600 dark:text-blue-400">
                          (editing)
                        </span>
                      )}
                      <div className="flex flex-wrap gap-3 mt-1 text-xs text-gray-500 dark:text-gray-500 dark:text-gray-400">
                        <span className="inline-flex items-center gap-1">
                          <TrendingUp size={11} />
                          {currencySymbol} {formatNumber(rec.revenue, 0)}
                        </span>
                        {rec.pms > 0 && (
                          <span>
                            PMS: {currencySymbol} {formatNumber(rec.pms, 0)}
                          </span>
                        )}
                        {rec.ago > 0 && (
                          <span>
                            AGO: {currencySymbol} {formatNumber(rec.ago, 0)}
                          </span>
                        )}
                        {rec.expenses > 0 && (
                          <span className="inline-flex items-center gap-1">
                            <Receipt size={11} />
                            {currencySymbol} {formatNumber(rec.expenses, 0)}
                          </span>
                        )}
                        {rec.reconciliationImport && (
                          <span className="inline-flex items-center gap-1 text-emerald-700 dark:text-emerald-400">
                            Reconciled sales: {currencySymbol}{" "}
                            {formatNumber(
                              rec.reconciliationImport.totalSales ?? 0,
                              2,
                            )}
                          </span>
                        )}
                        {rec.reconciliationImport?.variance != null && (
                          <span>
                            Variance: {currencySymbol}{" "}
                            {formatNumber(rec.reconciliationImport.variance, 2)}
                          </span>
                        )}
                      </div>
                      {data.reconciliationImport && (
                        <details className="mt-2 rounded-lg border border-emerald-200 p-2 text-xs dark:border-emerald-900">
                          <summary className="cursor-pointer font-medium text-emerald-800 dark:text-emerald-300">
                            View imported reconciliation details
                          </summary>
                          <div className="mt-2 grid grid-cols-2 gap-2 sm:grid-cols-3">
                            <span>
                              Sales: {currencySymbol}{" "}
                              {formatNumber(
                                data.reconciliationImport.totalSales ?? 0,
                                2,
                              )}
                            </span>
                            <span>
                              Till: {currencySymbol}{" "}
                              {formatNumber(
                                data.reconciliationImport.till ?? 0,
                                2,
                              )}
                            </span>
                            <span>
                              Deductions &amp; credit: {currencySymbol}{" "}
                              {formatNumber(
                                data.reconciliationImport.deductionsAndCredit ??
                                  0,
                                2,
                              )}
                            </span>
                            <span>
                              Reported cash: {currencySymbol}{" "}
                              {formatNumber(
                                data.reconciliationImport.reportedCash ?? 0,
                                2,
                              )}
                            </span>
                            <span>
                              Variance: {currencySymbol}{" "}
                              {formatNumber(
                                data.reconciliationImport.variance ?? 0,
                                2,
                              )}
                            </span>
                            <span>
                              Source versions:{" "}
                              {data.reconciliationImport.sourceVersions
                                ?.length ?? 0}
                            </span>
                          </div>
                          {data.reconciliationImport
                            .expensesAndCreditDescriptions && (
                            <pre className="mt-2 whitespace-pre-wrap break-words">
                              {
                                data.reconciliationImport
                                  .expensesAndCreditDescriptions
                              }
                            </pre>
                          )}
                          {data.reconciliationImport.auditFlags && (
                            <p className="mt-2 text-amber-700 dark:text-amber-300">
                              Audit: {data.reconciliationImport.auditFlags}
                            </p>
                          )}
                          {data.reconciliationImport.originalMessage && (
                            <details className="mt-2">
                              <summary className="cursor-pointer text-blue-600">
                                Original SMS message
                              </summary>
                              <pre className="mt-1 whitespace-pre-wrap break-words">
                                {data.reconciliationImport.originalMessage}
                              </pre>
                            </details>
                          )}
                        </details>
                      )}
                    </div>
                    <div className="flex gap-2 shrink-0">
                      <button
                        onClick={() => {
                          setOpenKey(key);
                          setView("close");
                        }}
                        className="btn btn-primary text-xs"
                      >
                        Open
                      </button>
                      {data.totalsOnly ? (
                        <span className="self-center text-xs text-gray-600 dark:text-gray-300">
                          Totals only
                        </span>
                      ) : (
                        <button
                          onClick={() => {
                            loadSalesData(key);
                            setView("form");
                            setEntryMode("single");
                          }}
                          className="btn btn-outline text-xs flex items-center gap-1"
                          title="Load this record into the form"
                        >
                          <Edit3 size={12} />
                          Load
                        </button>
                      )}
                      <button
                        onClick={() => deleteSalesData(key)}
                        className="btn btn-outline text-xs text-red-600 hover:bg-red-50 dark:hover:bg-red-900/20"
                        title="Delete this record"
                      >
                        <Trash2 size={12} />
                      </button>
                    </div>
                  </div>
                );
              })
          )}
        </div>
      </div>
    </div>
  );
}
