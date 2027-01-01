import { useEffect, useState } from "react";
import { documentLogo, type DocumentLogo } from "@/react-app/lib/document-logo";

/** The logo ready for paper. The plain one shows until it is prepared. */
export function useDocumentLogo(
  src: string | null | undefined,
): DocumentLogo | null {
  const [logo, setLogo] = useState<{ of: string; is: DocumentLogo } | null>(
    null,
  );
  const key = src || "";
  useEffect(() => {
    let on = true;
    if (key)
      void documentLogo(key).then((l) => {
        if (on && l) setLogo({ of: key, is: l });
      });
    return () => {
      on = false;
    };
  }, [key]);
  if (!key) return null;
  return logo?.of === key ? logo.is : { url: key, width: 0, height: 0 };
}
