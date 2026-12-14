import { useEffect, useRef, useState } from "react";
import { Big } from "./ui";
export function Amount({
  value,
  still,
  sign = false,
}: {
  value: number;
  still: boolean;
  sign?: boolean;
}) {
  const [amount, set] = useState(value);
  const cur = useRef(value);
  useEffect(() => {
    const from = cur.current;
    if (
      still ||
      from === value ||
      window.matchMedia("(prefers-reduced-motion: reduce)").matches
    ) {
      cur.current = value;
      set(value);
      return;
    }
    let frame = 0;
    const start = performance.now();
    function update(now: number) {
      const t = Math.min(1, Math.max(0, (now - start) / 310));
      cur.current =
        t === 1 ? value : from + (value - from) * (1 - (1 - t) ** 3);
      set(cur.current);
      if (t < 1) frame = requestAnimationFrame(update);
    }
    frame = requestAnimationFrame(update);
    return () => cancelAnimationFrame(frame);
  }, [value, still]);
  return <Big value={still ? value : amount} sign={sign} />;
}
