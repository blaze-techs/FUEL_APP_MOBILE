/** A picture for the public page: from the camera, from a file or by address. */
import { useRef, useState } from "react";
import { ImagePlus, Trash2 } from "lucide-react";
import { useAuth } from "@/react-app/context/AuthContext";
import { inputClass } from "@/react-app/components/ui/Bits";
import { uploadPublicPicture } from "@/react-app/lib/public-picture";
import { toastError } from "@/react-app/lib/toast";

export default function PictureField({
  label,
  value,
  onChange,
}: {
  label: string;
  value: string;
  onChange: (url: string) => void;
}) {
  const { user } = useAuth();
  const file = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const pick = async (f?: File) => {
    if (!f) return;
    if (!user?.id) return toastError("Sign in to add a picture.");
    setBusy(true);
    try {
      onChange(await uploadPublicPicture(f, user.id));
    } catch (e) {
      toastError(
        e instanceof Error ? e.message : "The picture was not uploaded.",
      );
    } finally {
      setBusy(false);
      if (file.current) file.current.value = "";
    }
  };
  return (
    <div className="text-sm">
      <span className="mb-1 block font-medium text-gray-700 dark:text-gray-200">
        {label}
      </span>
      <div className="flex flex-wrap items-center gap-2">
        {value && (
          <img
            src={value}
            alt=""
            className="h-16 w-16 rounded-lg border border-gray-200 bg-white object-contain dark:border-gray-600"
          />
        )}
        <button
          type="button"
          className="btn btn-outline"
          disabled={busy}
          onClick={() => file.current?.click()}
        >
          <ImagePlus size={16} />
          {busy ? "Uploading…" : value ? "Change" : "Add a picture"}
        </button>
        {value && (
          <button
            type="button"
            className="btn btn-outline"
            aria-label={`Remove: ${label}`}
            onClick={() => onChange("")}
          >
            <Trash2 size={16} />
          </button>
        )}
        <input
          ref={file}
          type="file"
          accept="image/*"
          data-intake="off"
          aria-label={label}
          className="hidden"
          onChange={(e) => void pick(e.target.files?.[0])}
        />
      </div>
      <input
        className={`${inputClass} mt-2`}
        aria-label={`${label}: web address`}
        placeholder="Or paste the web address of a picture"
        value={value}
        onChange={(e) => onChange(e.target.value.trim())}
      />
    </div>
  );
}
