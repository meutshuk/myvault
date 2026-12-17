import { useState } from "react";

import { IconButton } from "../../../components/Button";
import type { CardItem } from "../../../lib/ipc";
import { formatExpiry, groupNumber, maskNumber } from "../cardFields";
import { FieldCard, ValueRow } from "../../../components/ItemParts";
import type { CopyControls } from "./copy";
import { NoteBlock } from "./parts";

/** The card values that stay hidden until asked for. */
type CardSecret = "number" | "code" | "pin";

type Props = { item: CardItem; copy: CopyControls };

export function CardDetail({ item, copy }: Props) {
  const [revealed, setRevealed] = useState<ReadonlySet<CardSecret>>(new Set());

  function toggle(field: CardSecret) {
    setRevealed((current) => {
      const next = new Set(current);
      if (!next.delete(field)) next.add(field);
      return next;
    });
  }

  /** A card value that is masked until revealed, with show and copy buttons. */
  function secretRow(field: CardSecret, label: string, value: string, mask: string, shown: string) {
    const visible = revealed.has(field);
    return (
      <ValueRow
        label={label}
        mono
        actions={
          value ? (
            <>
              <IconButton
                icon={visible ? "eyeOff" : "eye"}
                label={`${visible ? "Hide" : "Show"} ${label.toLowerCase()}`}
                aria-pressed={visible}
                onClick={() => toggle(field)}
              />
              {copy.button(field, label.toLowerCase())}
            </>
          ) : undefined
        }
      >
        {!value ? (
          <span className="muted">Not set</span>
        ) : visible ? (
          <span className="secret">{shown}</span>
        ) : (
          <span className="secret-mask" aria-label={`${label} hidden`}>
            {mask}
          </span>
        )}
      </ValueRow>
    );
  }

  return (
    <>
      <FieldCard>
        <ValueRow
          label="Cardholder name"
          actions={item.cardholder_name ? copy.button("cardholder_name", "cardholder name") : undefined}
        >
          {item.cardholder_name || <span className="muted">Not set</span>}
        </ValueRow>
        {secretRow("number", "Card number", item.number, maskNumber(item.number), groupNumber(item.number))}
        <ValueRow label="Expiry" mono>
          {formatExpiry(item.exp_month, item.exp_year) || <span className="muted">Not set</span>}
        </ValueRow>
        {secretRow("code", "Security code", item.code, "•".repeat(Math.min(item.code.length, 4)), item.code)}
        {secretRow("pin", "PIN", item.pin, "•".repeat(Math.min(item.pin.length, 12)), item.pin)}
      </FieldCard>

      {item.notes && <NoteBlock text={item.notes} />}
    </>
  );
}
