import { existsSync, readFileSync, statSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { SUBTAB_REGISTRY } from "@/react-app/config/subtab-registry";
import {
  CHAPTERS,
  chaptersFor,
  stepAt,
  type Cues,
} from "@/react-app/lib/tutorial/chapters";

const at = (f: string) => resolve(process.cwd(), "public/tour", f);
const cues = JSON.parse(readFileSync(at("cues.json"), "utf8")) as Cues;

describe("lessons", () => {
  it("have a video, a picture and a time for every step, on both sizes", () => {
    for (const c of CHAPTERS)
      for (const shape of ["wide", "phone"] as const) {
        const cue = cues[c.id]?.[shape];
        expect(cue?.at, `${c.id} ${shape}: record it again`).toHaveLength(
          c.steps.length,
        );
        expect([...cue!.at].sort((a, b) => a - b)).toEqual(cue!.at);
        expect(cue!.at[cue!.at.length - 1]).toBeLessThan(cue!.length);
        for (const end of ["mp4", "jpg"])
          expect(existsSync(at(`${c.id}-${shape}.${end}`))).toBe(true);
        expect(statSync(at(`${c.id}-${shape}.mp4`)).size).toBeLessThan(
          2_000_000,
        );
      }
  });
  it("lead only to pages that are there", () => {
    for (const s of CHAPTERS.flatMap((c) => c.steps).filter((s) => s.sub)) {
      const page = SUBTAB_REGISTRY.find((r) => r.hostTab === s.tab);
      if (page)
        expect(
          page.subTabs.map((t) => t.id),
          `${s.tab}/${s.sub}`,
        ).toContain(s.sub);
    }
  });
  it("leave out screens that somebody does not have", () => {
    const mine = chaptersFor(["pos", "dashboard"]);
    expect(mine.map((c) => c.id)).toEqual(["start", "till"]);
  });
  it("find the step for a time", () => {
    expect([0, 2.9, 3, 99].map((t) => stepAt([0, 3, 7], t))).toEqual([
      0, 0, 1, 2,
    ]);
  });
});
