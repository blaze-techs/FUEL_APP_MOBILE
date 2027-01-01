/* Signing with a finger, a pen or the mouse. */
import { useRef, useState } from "react";

export default function SignatureCanvas({
  onSave,
  onClear,
}: {
  onSave: (dataUrl: string) => void;
  onClear?: () => void;
}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const drawing = useRef(false);
  const [signed, setSigned] = useState(false);
  /** The canvas is shown wider or narrower than its own 600 by 220 dots. */
  const at = (e: React.PointerEvent) => {
    const c = canvas.current!;
    const box = c.getBoundingClientRect();
    return [
      ((e.clientX - box.left) * c.width) / box.width,
      ((e.clientY - box.top) * c.height) / box.height,
    ] as const;
  };
  return (
    <div className="space-y-2">
      <canvas
        ref={canvas}
        width={600}
        height={220}
        aria-label="Sign here"
        className="w-full cursor-crosshair touch-none rounded-lg border border-gray-400 bg-white"
        onPointerDown={(e) => {
          e.currentTarget.setPointerCapture(e.pointerId);
          const ctx = canvas.current?.getContext("2d");
          if (!ctx) return;
          drawing.current = true;
          ctx.strokeStyle = "#0a0e17";
          ctx.lineWidth = 3;
          ctx.lineCap = "round";
          ctx.lineJoin = "round";
          ctx.beginPath();
          ctx.moveTo(...at(e));
        }}
        onPointerMove={(e) => {
          if (!drawing.current) return;
          const ctx = canvas.current?.getContext("2d");
          ctx?.lineTo(...at(e));
          ctx?.stroke();
          if (!signed) setSigned(true);
        }}
        onPointerUp={() => (drawing.current = false)}
        onPointerCancel={() => (drawing.current = false)}
      />
      <div className="flex gap-2">
        <button
          type="button"
          className="btn btn-primary"
          disabled={!signed}
          onClick={() => onSave(canvas.current!.toDataURL("image/png"))}
        >
          Use this signature
        </button>
        <button
          type="button"
          className="btn btn-outline"
          onClick={() => {
            const c = canvas.current!;
            c.getContext("2d")?.clearRect(0, 0, c.width, c.height);
            setSigned(false);
            onClear?.();
          }}
        >
          Clear
        </button>
      </div>
    </div>
  );
}
