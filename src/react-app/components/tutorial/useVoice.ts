/** Reads the lessons aloud with the voice of the phone or computer. */
import { useCallback, useEffect, useRef, useState } from "react";

const KEY = "fuelpro_tour_voice";
const can = () => typeof window !== "undefined" && "speechSynthesis" in window;

export function useVoice() {
  const [on, setOn] = useState(() => {
    try {
      return can() && localStorage.getItem(KEY) !== "off";
    } catch {
      return can();
    }
  });
  const speaking = useRef(false);
  const stop = useCallback(() => {
    speaking.current = false;
    if (can()) window.speechSynthesis.cancel();
  }, []);
  const say = useCallback(
    (text: string, rate = 1) => {
      stop();
      if (!on || !can()) return;
      const u = new SpeechSynthesisUtterance(text);
      const voices = window.speechSynthesis.getVoices();
      u.voice =
        voices.find((v) => /en[-_]KE/i.test(v.lang)) ||
        voices.find((v) => /en[-_]GB/i.test(v.lang)) ||
        voices.find((v) => /^en/i.test(v.lang)) ||
        null;
      u.lang = u.voice?.lang || "en-GB";
      u.rate = Math.min(1.6, rate);
      // Some phones have no voice and never say that they ended.
      const t = window.setTimeout(
        () => (speaking.current = false),
        1500 + text.length * 90,
      );
      u.onend = u.onerror = () => {
        window.clearTimeout(t);
        speaking.current = false;
      };
      speaking.current = true;
      window.speechSynthesis.speak(u);
    },
    [on, stop],
  );
  const turn = useCallback(() => {
    setOn((v) => {
      try {
        localStorage.setItem(KEY, v ? "off" : "on");
      } catch {
        /* for this time only */
      }
      return !v;
    });
    stop();
  }, [stop]);
  useEffect(() => stop, [stop]);
  return { can: can(), on, turn, say, stop, speaking };
}
