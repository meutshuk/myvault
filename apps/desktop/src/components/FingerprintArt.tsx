import { useMemo, type CSSProperties } from "react";

import { ART_WIDTH, fingerprintDigest, randomart } from "../lib/fingerprint";
import "./fingerprint.css";

type Props = {
  fingerprint: string;
  /** trust = a key you trusted, danger = a key that does not match, neutral = anything else. */
  tone?: "trust" | "danger" | "neutral";
  /** Cell size in px. */
  cell?: number;
  label: string;
};

function level(count: number): number {
  if (count === 0) return 0;
  if (count === 1) return 1;
  if (count === 2) return 2;
  if (count <= 4) return 3;
  if (count <= 7) return 4;
  return 5;
}

export function FingerprintArt({ fingerprint, tone = "neutral", cell = 9, label }: Props) {
  const art = useMemo(() => {
    const digest = fingerprintDigest(fingerprint);
    return digest ? randomart(digest) : null;
  }, [fingerprint]);

  if (!art) return null;

  const style = {
    "--fp-cell": `${cell}px`,
    gridTemplateColumns: `repeat(${ART_WIDTH}, var(--fp-cell))`,
  } as CSSProperties;

  return (
    <div className={`fp fp-${tone}`} role="img" aria-label={label} style={style}>
      {art.cells.map((count, index) => (
        <span
          key={index}
          className={index === art.end ? "fp-cell fp-end" : `fp-cell fp-l${level(count)}`}
        />
      ))}
    </div>
  );
}
