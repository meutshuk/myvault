import { useEffect, useId, useRef, useState, type KeyboardEvent, type ReactNode } from "react";

import { Icon, type IconName } from "./Icon";

export type MenuOption = {
  key: string;
  label: string;
  icon?: IconName;
  danger?: boolean;
  /** Set on every option when the menu picks one of them; the chosen one has a tick. */
  checked?: boolean;
  onSelect: () => void;
};

type Props = {
  /** Names the button, unless its text already does. */
  label?: string;
  /** The button's own classes, such as "mv-icon-btn". */
  className: string;
  /** What the button shows. */
  children: ReactNode;
  options: MenuOption[];
  /** Names the list of options when the button's name does not fit it. */
  menuLabel?: string;
};

/** A button that opens a short list of actions or choices under it. */
export function Menu({ label, className, children, options, menuLabel }: Props) {
  const [open, setOpen] = useState(false);
  const anchor = useRef<HTMLSpanElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const id = useId();

  useEffect(() => {
    if (!open) return;
    const checked = list.current?.querySelector<HTMLElement>('[aria-checked="true"]');
    (checked ?? list.current?.querySelector<HTMLElement>("button"))?.focus();
    function onPointerDown(event: PointerEvent) {
      if (!anchor.current?.contains(event.target as Node)) setOpen(false);
    }
    document.addEventListener("pointerdown", onPointerDown);
    return () => document.removeEventListener("pointerdown", onPointerDown);
  }, [open]);

  function close() {
    setOpen(false);
    trigger.current?.focus();
  }

  function onKeyDown(event: KeyboardEvent) {
    const buttons = Array.from(list.current?.querySelectorAll<HTMLElement>("button") ?? []);
    const at = buttons.indexOf(document.activeElement as HTMLElement);
    const move = (to: number) => {
      event.preventDefault();
      buttons[(to + buttons.length) % buttons.length]?.focus();
    };
    if (event.key === "ArrowDown") move(at + 1);
    else if (event.key === "ArrowUp") move(at - 1);
    else if (event.key === "Home") move(0);
    else if (event.key === "End") move(buttons.length - 1);
    else if (event.key === "Tab") setOpen(false);
    else if (event.key === "Escape") {
      // Without this the browser closes the whole popup.
      event.preventDefault();
      event.stopPropagation();
      close();
    }
  }

  return (
    <span className="mv-menu-anchor" ref={anchor}>
      <button
        ref={trigger}
        type="button"
        className={className}
        aria-label={label}
        title={label}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        onClick={() => setOpen((current) => !current)}
      >
        {children}
      </button>
      {open ? (
        <div id={id} ref={list} className="mv-dropdown" role="menu" aria-label={menuLabel ?? label} onKeyDown={onKeyDown}>
          {options.map((option) => (
            <button
              key={option.key}
              type="button"
              role={option.checked === undefined ? "menuitem" : "menuitemradio"}
              aria-checked={option.checked}
              tabIndex={-1}
              className={`mv-dropdown-option${option.danger ? " is-danger" : ""}`}
              onClick={() => {
                close();
                option.onSelect();
              }}
            >
              {option.checked !== undefined ? (
                <span className="mv-dropdown-tick">{option.checked ? <Icon name="check" /> : null}</span>
              ) : null}
              {option.icon ? <Icon name={option.icon} /> : null}
              {option.label}
            </button>
          ))}
        </div>
      ) : null}
    </span>
  );
}
