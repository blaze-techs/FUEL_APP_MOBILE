/** The text inside a file, without any AI: one line per printed line. */
const ext = (file: File) => file.name.toLowerCase().split(".").pop() || "";

export const isSheet = (file: File) =>
  ["xlsx", "xls", "csv"].includes(ext(file));
export const isPdf = (file: File) =>
  file.type === "application/pdf" || ext(file) === "pdf";
export const isPicture = (file: File) =>
  file.type.startsWith("image/") ||
  ["jpg", "jpeg", "png", "webp", "heic", "heif"].includes(ext(file));
export const isWord = (file: File) => ext(file) === "docx";
export const isPlain = (file: File) =>
  file.type === "text/plain" || ["txt", "md"].includes(ext(file));

/** Word keeps its text in word/document.xml, one <w:p> per paragraph. */
export async function wordText(file: File): Promise<string> {
  const { strFromU8, unzipSync } = await import("fflate");
  const files = unzipSync(new Uint8Array(await file.arrayBuffer()), {
    filter: (f) => f.name === "word/document.xml",
  });
  const xml = files["word/document.xml"];
  if (!xml) throw new Error("This Word file has no text.");
  const doc = new DOMParser().parseFromString(strFromU8(xml), "text/xml");
  const textOf = (el: Element) =>
    [...el.getElementsByTagName("*")]
      .map((n) =>
        n.localName === "t"
          ? n.textContent || ""
          : n.localName === "tab"
            ? "\t"
            : n.localName === "br"
              ? "\n"
              : "",
      )
      .join("");
  const lines: string[] = [];
  const walk = (el: Element) => {
    for (const child of [...el.children]) {
      if (child.localName === "p") lines.push(textOf(child));
      else if (child.localName === "tr")
        // A table row is one line, its cells apart.
        lines.push(
          [...child.children]
            .filter((c) => c.localName === "tc")
            .map((c) => textOf(c).trim())
            .join("\t"),
        );
      else walk(child);
    }
  };
  walk(doc.documentElement);
  return lines.join("\n");
}

/** Each sheet as rows of printed text, dates as they are shown. */
export async function sheetRows(file: File): Promise<string[][][]> {
  const XLSX = await import("xlsx");
  // A CSV has no real dates: left alone, 03/04/2026 would become 4 March.
  const book =
    ext(file) === "csv"
      ? XLSX.read(await file.text(), { type: "string", raw: true })
      : XLSX.read(await file.arrayBuffer(), { type: "array" });
  return book.SheetNames.map((name) =>
    XLSX.utils
      .sheet_to_json<unknown[]>(book.Sheets[name], {
        header: 1,
        raw: false,
        defval: "",
        dateNF: "yyyy-mm-dd",
      })
      .map((row) => row.map((c) => String(c ?? "").trim())),
  );
}

/** Text that is really in the file. Empty for photos and scans. */
export async function printedText(file: File): Promise<string> {
  if (isSheet(file))
    return (await sheetRows(file))
      .map((rows) =>
        rows
          .filter((r) => r.some(Boolean))
          .map((r) => r.join("\t"))
          .join("\n"),
      )
      .join("\n\n");
  if (isWord(file)) return wordText(file);
  if (isPdf(file)) {
    const { extractPdfLines } = await import("@/react-app/lib/ocr-service");
    return extractPdfLines(file, 60);
  }
  if (isPicture(file)) return "";
  return file.text();
}

/** The same, reading photos and scans on this device when there is none. */
export async function textOfFile(file: File): Promise<string> {
  const text = await printedText(file);
  if (/\d/.test(text)) return text;
  const { ocrImage, ocrPdf } = await import("@/react-app/lib/ocr-service");
  if (isPdf(file)) return ocrPdf(file);
  return isPicture(file) ? ocrImage(file) : text;
}
