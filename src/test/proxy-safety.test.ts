import { describe, expect, it } from "vitest";
import {
  MEDIA_SAFETY_HEADERS,
  isPublicMediaUrl,
  safeMediaType,
} from "../server/vercel-api/_lib/proxy-safety";

describe("media proxy never serves a document from the app's origin", () => {
  it("downgrades executable types and keeps media types", () => {
    for (const t of [
      "text/html; charset=utf-8",
      "image/svg+xml",
      "application/xhtml+xml",
      "text/javascript",
    ])
      expect(safeMediaType(t)).toBe("application/octet-stream");
    for (const t of ["video/mp2t", "audio/mpeg", "application/octet-stream"])
      expect(safeMediaType(t)).toBe(t);
    expect(MEDIA_SAFETY_HEADERS["Content-Security-Policy"]).toContain(
      "sandbox",
    );
  });

  it("only fetches public http(s) hosts", () => {
    for (const u of [
      "https://cdn.example.com/live.m3u8",
      "http://203.0.113.9:8000/stream",
      "http://172.32.0.1/a.ts",
    ])
      expect(isPublicMediaUrl(u)).toBe(true);
    for (const u of [
      "file:///etc/passwd",
      "javascript:alert(1)",
      "http://localhost/x",
      "http://127.0.0.1/x",
      "http://2130706433/x",
      "http://169.254.169.254/latest/meta-data",
      "http://10.0.0.5/x",
      "http://192.168.1.1/x",
      "http://[::1]/x",
      "nonsense",
    ])
      expect(isPublicMediaUrl(u)).toBe(false);
  });
});
