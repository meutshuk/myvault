import { useEffect, useState, type ReactNode } from "react";

import { api, toMessage } from "../../lib/ipc";
import { useNow } from "../../lib/useNow";
import { groupCode } from "./codeFormat";
import { ValueRow } from "../../components/ItemParts";
import { ErrorText } from "../../components/ErrorText";

type Props = {
  id: string;
  /** Buttons for the right of the row, such as copy. Shown once there is a code. */
  actions?: ReactNode;
};

type Current = { code: string; period: number; expiresAt: number };

/**
 * The current code of a login. The code is made in Rust; this asks for one when the
 * last one runs out and counts down on its own in between, so there is one request
 * per code and none while the item is not on screen.
 */
function useOneTimeCode(id: string) {
  const [current, setCurrent] = useState<Current | null>(null);
  const [error, setError] = useState<string | null>(null);
  const now = useNow(1000);
  const expired = current !== null && now >= current.expiresAt;

  // The first code, and a new one each time the last runs out. A failed request is not
  // retried in a loop: the error stays up until the item is opened again.
  useEffect(() => {
    if (error !== null) return;
    if (current !== null && !expired) return;
    let active = true;
    api
      .itemTotp(id)
      .then((next) => {
        if (!active) return;
        setCurrent({
          code: next.code,
          period: next.period,
          expiresAt: Date.now() + next.remaining_secs * 1000,
        });
      })
      .catch((err) => {
        if (active) setError(toMessage(err));
      });
    return () => {
      active = false;
    };
  }, [id, current, expired, error]);

  const remaining = current ? Math.max(0, Math.ceil((current.expiresAt - now) / 1000)) : 0;
  return { current, remaining, error };
}

const RING_RADIUS = 9;
const RING_LENGTH = 2 * Math.PI * RING_RADIUS;

function CountdownRing({ remaining, period }: { remaining: number; period: number }) {
  const left = Math.min(1, remaining / period);
  return (
    <span
      className={`totp-timer${remaining <= 5 ? " is-low" : ""}`}
      role="timer"
      aria-label={`The code changes in ${remaining} seconds`}
    >
      <svg width="24" height="24" viewBox="0 0 24 24" aria-hidden="true">
        <circle className="totp-ring-track" cx="12" cy="12" r={RING_RADIUS} />
        <circle
          className="totp-ring-left"
          cx="12"
          cy="12"
          r={RING_RADIUS}
          strokeDasharray={RING_LENGTH}
          strokeDashoffset={RING_LENGTH * (1 - left)}
          transform="rotate(-90 12 12)"
        />
      </svg>
      <span className="totp-seconds" aria-hidden="true">
        {remaining}s
      </span>
    </span>
  );
}

/** A login's one-time code with a countdown to the next one. */
export function OneTimeCode({ id, actions }: Props) {
  const { current, remaining, error } = useOneTimeCode(id);
  return (
    <ValueRow label="2FA code (one-time)" mono actions={current ? actions : undefined}>
      {error ? (
        <ErrorText as="span">
          Couldn’t make a code: {error}
        </ErrorText>
      ) : current ? (
        <span className="totp">
          <span className="totp-code secret">{groupCode(current.code)}</span>
          <CountdownRing remaining={remaining} period={current.period} />
        </span>
      ) : (
        <span className="muted">Making a code…</span>
      )}
    </ValueRow>
  );
}
