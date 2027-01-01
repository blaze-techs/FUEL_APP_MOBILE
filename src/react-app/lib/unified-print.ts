/**
 * Unified document printing for FuelPro.
 *
 * One public API for Web/PWA, Android Capacitor WebView and Electron.
 * Browser printing opens a real print document instead of relying on a
 * hidden iframe, which is unreliable in mobile WebViews and blocked by
 * popup policies when the print window is created too late.
 */

import { logoHtml } from "./document-logo";

export interface PrintDocumentOptions {
  title?: string;
  timeoutMs?: number;
  paper?: "auto" | "a4" | "letter" | "receipt";
  /** Puts the logo of the station at the top right. */
  logo?: boolean;
}

declare global {
  interface Window {
    FuelProNativePrint?: {
      printHtml: (html: string, title?: string) => boolean | void;
    };
    FuelProElectronPrint?: {
      printHtml: (html: string, title?: string) => Promise<boolean> | boolean;
    };
  }
}

function escapeHtml(value: string): string {
  // Regex replacements rather than `String.prototype.replaceAll`, which needs
  // an ES2021 lib target this project does not compile against.
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#039;");
}

const PAPER_CSS = `
  :host { font-family: Arial, Helvetica, sans-serif; font-size: 12pt; line-height: 1.4; color: #000; }
  * { box-sizing: border-box; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
  img, table { max-width: 100%; }
  /* Without this a table takes the page's own, light, text colour. */
  table { color: #000; }
  img, svg { height: auto; }
  svg { max-width: 2em; }
  thead { display: table-header-group; }
  tr, img { break-inside: avoid; }
  .no-print, [data-no-print] { display: none !important; }
`;
/** Plain ruled tables, for documents that bring no style of their own. */
const TABLE_CSS = `
  table { width: 100%; border-collapse: collapse; margin: 8px 0; font-size: 10pt; }
  th, td { border: 1px solid #bbb; padding: 4px 6px; text-align: left; }
  th { background: #eee; }
`;

function buildPrintDocument(
  html: string,
  options: PrintDocumentOptions,
): string {
  const title = escapeHtml(options.title || "FuelPro Document");
  const paper =
    options.paper === "a4"
      ? "@page{size:A4;margin:10mm;}"
      : options.paper === "letter"
        ? "@page{size:Letter;margin:10mm;}"
        : options.paper === "receipt"
          ? "@page{size:auto;margin:3mm;}"
          : "@page{size:auto;margin:10mm;}";

  return `<!doctype html>
<html>
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${title}</title>
<style>
${paper}
html,body{margin:0;padding:0;background:#fff;color:#000}
body{font-family:Arial,Helvetica,sans-serif}
*{box-sizing:border-box}
img{max-width:100%}
table{max-width:100%}
@media print{
  html,body{background:#fff!important;color:#000!important}
  *{-webkit-print-color-adjust:exact;print-color-adjust:exact}
  thead{display:table-header-group}
  tr,img{break-inside:avoid}
  .no-print{display:none!important}
}
</style>
</head>
<body>
${html}
<script>
(function(){
  var done=false;
  function printNow(){
    if(done) return;
    done=true;
    setTimeout(function(){ window.focus(); window.print(); }, 50);
  }
  if(document.readyState === "complete") printNow();
  else window.addEventListener("load", printNow, {once:true});
  setTimeout(printNow, 1200);
})();
</script>
</body>
</html>`;
}

/**
 * Print HTML from a user action. On native shells the call is delegated to
 * the OS print framework. On normal browsers it opens a print-ready tab.
 */
async function printInCurrentDocument(
  html: string,
  options: PrintDocumentOptions,
): Promise<void> {
  if (typeof window === "undefined" || typeof document === "undefined") {
    throw new Error("Printing is only available in the application");
  }

  const rootId = "fuelpro-print-root";
  document.getElementById(rootId)?.remove();
  document.getElementById("fuelpro-print-style")?.remove();

  const root = document.createElement("div");
  root.id = rootId;
  root.setAttribute("data-fuelpro-print-root", "true");
  // A shadow root keeps the app's own styles off the paper. The dark theme
  // used to print near-white figures on white and hide headings.
  const paper = root.attachShadow({ mode: "open" });
  paper.innerHTML = `<style>${PAPER_CSS}${
    options.paper === "receipt" ? "" : TABLE_CSS
  }</style>${html}`;

  const style = document.createElement("style");
  style.id = "fuelpro-print-style";
  const page =
    options.paper === "a4"
      ? "@page{size:A4;margin:10mm;}"
      : options.paper === "letter"
        ? "@page{size:Letter;margin:10mm;}"
        : options.paper === "receipt"
          ? "@page{size:auto;margin:3mm;}"
          : "@page{size:auto;margin:10mm;}";
  style.textContent = `
    ${page}
    @media print {
      body > *:not(#${rootId}) { display: none !important; }
      #${rootId} {
        display: block !important;
        position: static !important;
        width: 100% !important;
        max-width: none !important;
        min-height: 0 !important;
        margin: 0 !important;
        padding: 0 !important;
        overflow: visible !important;
        background: #fff !important;
        color: #000 !important;
      }
      /* index.css hides everything but .print-area when printing. */
      #${rootId} { visibility: visible !important; }
      /* The app is one fixed screen high; the paper is as long as needed. */
      html, body {
        height: auto !important;
        min-height: 0 !important;
        max-height: none !important;
        overflow: visible !important;
        position: static !important;
        background: #fff !important;
      }
    }
    @media screen {
      #${rootId} {
        position: fixed !important;
        left: -100000px !important;
        top: 0 !important;
        width: 1px !important;
        height: 1px !important;
        overflow: hidden !important;
        opacity: 0 !important;
        pointer-events: none !important;
      }
    }
  `;

  document.head.appendChild(style);
  document.body.appendChild(root);
  const previousTitle = document.title;
  document.title = options.title || "FuelPro Document";

  await new Promise<void>((resolve, reject) => {
    let finished = false;
    const cleanup = () => {
      if (finished) return;
      finished = true;
      window.removeEventListener("afterprint", onAfterPrint);
      window.setTimeout(() => {
        root.remove();
        style.remove();
        document.title = previousTitle;
      }, 0);
      resolve();
    };
    const onAfterPrint = () => cleanup();

    window.addEventListener("afterprint", onAfterPrint, { once: true });

    // Call print synchronously from the same user-gesture call stack.
    // Deferring through requestAnimationFrame can lose the transient user
    // activation on mobile browsers/PWAs, causing window.print() to do
    // nothing. The print surface is already attached before this call, so the
    // browser can snapshot it for the print preview itself.
    try {
      window.print();
    } catch (error) {
      cleanup();
      reject(
        error instanceof Error
          ? error
          : new Error("The browser print service failed"),
      );
      return;
    }

    // Some Android WebViews return without firing afterprint. Restore the
    // application after a bounded safety period instead of leaving it hidden.
    // The native Android print bridge is handled separately and does not use
    // this browser path.
    window.setTimeout(cleanup, Math.min(options.timeoutMs ?? 120000, 15000));
  });
}

/**
 * Print HTML from a user action. Native shells use their OS bridge.
 * Web/PWA printing uses an isolated current-document print surface so it does
 * not depend on a popup surviving asynchronous queue/data work.
 */
export async function printHtml(
  html: string,
  options: PrintDocumentOptions = {},
): Promise<void> {
  if (!html || !html.trim()) throw new Error("Nothing to print");
  if (options.logo) {
    const logo = logoHtml();
    if (logo)
      html = `<div style="float:right;margin:0 0 8px 12px">${logo}</div>${html}`;
  }

  const title = options.title || "FuelPro Document";

  if (typeof window !== "undefined" && window.FuelProNativePrint?.printHtml) {
    const result = window.FuelProNativePrint.printHtml(
      buildPrintDocument(html, options),
      title,
    );
    if (result === false) {
      throw new Error("Android print service rejected the document");
    }
    return;
  }

  if (typeof window !== "undefined" && window.FuelProElectronPrint?.printHtml) {
    const result = await window.FuelProElectronPrint.printHtml(
      buildPrintDocument(html, options),
      title,
    );
    if (result === false) {
      throw new Error("Desktop print service rejected the document");
    }
    return;
  }

  await printInCurrentDocument(html, options);
}

/**
 * The paper does not know the app's classes, so the layout they give (rows,
 * columns, alignment) is written on the copy itself. Colours are left out on
 * purpose: paper is black on white.
 */
function keepLayout(from: HTMLElement, to: HTMLElement): void {
  const source = [from, ...from.querySelectorAll<HTMLElement>("*")];
  const copy = [to, ...to.querySelectorAll<HTMLElement>("*")];
  source.forEach((el, i) => {
    const target = copy[i];
    if (!target?.style || el.closest("svg")) return;
    const css = getComputedStyle(el);
    const classes = el.getAttribute("class") || "";
    if (/\bsr-only\b/.test(classes)) target.style.display = "none";
    else if (css.display === "none") {
      // Shown on paper only: "hidden print:block".
      if (!/\bprint:/.test(classes)) target.style.display = "none";
    } else if (/flex|grid/.test(css.display)) {
      target.style.display = css.display;
      target.style.gap = css.gap;
      target.style.justifyContent = css.justifyContent;
      target.style.alignItems = css.alignItems;
      if (css.display.includes("grid")) {
        const columns = css.gridTemplateColumns.split(" ").filter(Boolean);
        target.style.gridTemplateColumns = `repeat(${Math.min(columns.length || 1, 4)}, minmax(0, 1fr))`;
      } else {
        target.style.flexDirection = css.flexDirection;
        target.style.flexWrap = css.flexWrap;
      }
    }
    if (css.textAlign !== "start") target.style.textAlign = css.textAlign;
    if (Number(css.fontWeight) >= 600) target.style.fontWeight = css.fontWeight;
    if (/^(H[1-6]|P|SPAN|DIV|DD|DT|STRONG|TD|TH)$/.test(el.tagName))
      target.style.fontSize = css.fontSize;
    if (/^(H[1-6]|P|DIV|DL|SECTION)$/.test(el.tagName)) {
      target.style.marginTop = css.marginTop;
      target.style.marginBottom = css.marginBottom;
    }
  });
}

/** Print a DOM element as a clean document, stripping interactive controls. */
export function printElement(
  element: HTMLElement,
  options: PrintDocumentOptions = {},
): Promise<void> {
  const clone = element.cloneNode(true) as HTMLElement;
  keepLayout(element, clone);
  clone
    .querySelectorAll("button,input,select,textarea,[data-no-print],.no-print")
    .forEach((node) => node.remove());
  return printHtml(clone.outerHTML, options);
}

export function printText(
  text: string,
  options: PrintDocumentOptions = {},
): Promise<void> {
  const safe = escapeHtml(text).replace(/\n/g, "<br>");
  return printHtml(
    `<pre style="white-space:pre-wrap;font:12px/1.45 monospace">${safe}</pre>`,
    options,
  );
}
