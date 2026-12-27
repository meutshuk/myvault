import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";

import {
  BottomNav,
  Button,
  ConfirmDialog,
  FieldRow,
  Glyph,
  IconButton,
  ItemRow,
  Menu,
  ScreenHeader,
  SecretField,
  TextField,
  ToastProvider,
  TotpBadge,
  groupCode,
  useSay,
} from "../src/ui";

describe("Button and IconButton", () => {
  it("fires its handler and is a plain button by default", () => {
    const onClick = vi.fn();
    render(<Button onClick={onClick}>Unlock vault</Button>);
    const button = screen.getByRole("button", { name: "Unlock vault" });
    expect(button).toHaveAttribute("type", "button");
    fireEvent.click(button);
    expect(onClick).toHaveBeenCalledOnce();
  });

  it("does not fire when disabled", () => {
    const onClick = vi.fn();
    render(<Button disabled onClick={onClick}>Save</Button>);
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(onClick).not.toHaveBeenCalled();
  });

  it("names an icon-only button for screen readers", () => {
    render(<IconButton icon="lock" label="Lock vault" />);
    expect(screen.getByRole("button", { name: "Lock vault" })).toBeInTheDocument();
  });
});

describe("TextField", () => {
  it("is labelled and reports changes", () => {
    const onChange = vi.fn();
    render(<TextField label="Email address" value="" onChange={onChange} />);
    fireEvent.change(screen.getByLabelText("Email address"), { target: { value: "a@b.co" } });
    expect(onChange).toHaveBeenCalledWith("a@b.co");
  });

  it("announces an error and ties it to the input", () => {
    render(<TextField label="Email address" value="x" onChange={() => {}} error="Enter a valid email" />);
    const input = screen.getByLabelText("Email address");
    expect(input).toBeInvalid();
    expect(screen.getByRole("alert")).toHaveTextContent("Enter a valid email");
    expect(input).toHaveAccessibleDescription("Enter a valid email");
  });
});

describe("SecretField", () => {
  it("is masked until asked, and can be hidden again", () => {
    render(<SecretField label="Master password" value="hunter2" onChange={() => {}} autoComplete="current-password" />);
    const input = screen.getByLabelText("Master password");
    expect(input).toHaveAttribute("type", "password");
    fireEvent.click(screen.getByRole("button", { name: "Show master password" }));
    expect(input).toHaveAttribute("type", "text");
    fireEvent.click(screen.getByRole("button", { name: "Hide master password" }));
    expect(input).toHaveAttribute("type", "password");
  });

  it("warns when Caps Lock is on", () => {
    render(<SecretField label="Master password" value="" onChange={() => {}} autoComplete="current-password" />);
    const input = screen.getByLabelText("Master password");
    fireEvent.keyDown(input, { key: "a", modifierCapsLock: true });
    expect(screen.getByText("Caps Lock is on")).toBeInTheDocument();
  });
});

describe("TotpBadge", () => {
  it("groups a code the way authenticator apps do", () => {
    expect(groupCode("482910")).toBe("482 910");
    expect(groupCode("12345678")).toBe("1234 5678");
    expect(groupCode("123")).toBe("123");
  });

  it("says the time left and copies when it can", () => {
    const onCopy = vi.fn();
    render(<TotpBadge code="482910" remainingSecs={12} period={30} onCopy={onCopy} />);
    const badge = screen.getByRole("button", { name: /482, 910, 12 seconds left/ });
    fireEvent.click(badge);
    expect(onCopy).toHaveBeenCalledOnce();
  });

  it("is plain text when it cannot copy", () => {
    render(<TotpBadge code="482910" remainingSecs={5} period={30} />);
    expect(screen.queryByRole("button")).toBeNull();
    expect(screen.getByRole("group")).toHaveAccessibleName(/482, 910, 5 seconds left/);
  });
});

describe("ItemRow and Glyph", () => {
  const row = { type: "login", icon: "login" as const, title: "GitHub", subtitle: "me@x.test", onOpen: () => {} };

  it("opens from its text, and does each action from its own button", () => {
    const onOpen = vi.fn();
    const run = vi.fn();
    render(<ItemRow {...row} favorite onOpen={onOpen} actions={[{ icon: "key", label: "Copy password of GitHub", run }]} />);
    fireEvent.click(screen.getByRole("button", { name: "Copy password of GitHub" }));
    expect(run).toHaveBeenCalledOnce();
    expect(onOpen).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: /GitHub.*favorite.*me@x\.test/ }));
    expect(onOpen).toHaveBeenCalledOnce();
  });

  it("shows the site's picture in place of the type icon, and the icon when it will not load", () => {
    const image = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==";
    const { container } = render(<ItemRow {...row} image={image} actions={[]} />);
    const picture = container.querySelector("img.mv-glyph-img")!;
    expect(picture).toHaveAttribute("src", image);
    expect(picture).toHaveAttribute("alt", "");
    expect(container.querySelector("svg")).toBeNull();
    fireEvent.error(picture);
    expect(container.querySelector("img")).toBeNull();
    expect(container.querySelectorAll("svg")).toHaveLength(1);
  });

  it("a picture that failed is tried again for a different one", () => {
    const { container, rerender } = render(<Glyph icon="login" image="data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==" size={16} />);
    fireEvent.error(container.querySelector("img")!);
    expect(container.querySelector("img")).toBeNull();
    rerender(<Glyph icon="login" image="data:image/png;base64,iVBORw0KGgoOTHER" size={16} />);
    expect(container.querySelector("img")).not.toBeNull();
  });
});

describe("navigation and headers", () => {
  it("the bottom nav marks the current tab and switches", () => {
    const onSelect = vi.fn();
    render(<BottomNav active="generator" onSelect={onSelect} />);
    expect(screen.getByRole("button", { name: "Generator" })).toHaveAttribute("aria-current", "page");
    expect(screen.getByRole("button", { name: "Vault" })).not.toHaveAttribute("aria-current");
    fireEvent.click(screen.getByRole("button", { name: "Settings" }));
    expect(onSelect).toHaveBeenCalledWith("settings");
  });

  it("a sub-screen header goes back", () => {
    const onBack = vi.fn();
    render(<ScreenHeader title="New Login" onBack={onBack} />);
    expect(screen.getByRole("heading", { name: "New Login" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Back" }));
    expect(onBack).toHaveBeenCalledOnce();
  });
});

describe("FieldRow", () => {
  it("shows, hides and copies a secret", () => {
    const onCopy = vi.fn();
    render(<FieldRow label="CVV" noun="CVV" value="123" secret mask="•••" onCopy={onCopy} />);
    expect(screen.getByText("•••")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Show CVV" }));
    expect(screen.getByText("123")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Copy CVV" }));
    expect(onCopy).toHaveBeenCalledOnce();
  });

  it("has nothing to show or copy when it is empty", () => {
    render(<FieldRow label="Password" value="" secret onCopy={() => {}} />);
    expect(screen.getByText("Not set")).toBeInTheDocument();
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
  });
});

describe("Menu", () => {
  const onName = vi.fn();
  const setup = () =>
    render(
      <Menu
        className="x"
        label="Sort by: Last edited"
        menuLabel="Sort by"
        options={[
          { key: "updated", label: "Last edited", checked: true, onSelect: () => {} },
          { key: "name", label: "Name", checked: false, onSelect: onName },
        ]}
      >
        Sort
      </Menu>,
    );
  const trigger = () => screen.getByRole("button", { name: "Sort by: Last edited" });

  it("opens on the chosen option and moves with the arrow keys", () => {
    setup();
    fireEvent.click(trigger());
    const [first, second] = screen.getAllByRole("menuitemradio");
    expect(first).toHaveFocus();
    fireEvent.keyDown(first!, { key: "ArrowDown" });
    expect(second).toHaveFocus();
    fireEvent.keyDown(second!, { key: "ArrowDown" });
    expect(first).toHaveFocus();
    fireEvent.keyDown(first!, { key: "End" });
    fireEvent.click(second!);
    expect(onName).toHaveBeenCalledOnce();
    expect(screen.queryByRole("menu")).not.toBeInTheDocument();
    expect(trigger()).toHaveFocus();
  });

  it("closes on Escape without letting the browser close the popup, and on a press elsewhere", () => {
    setup();
    fireEvent.click(trigger());
    // `fireEvent` answers false when the default was prevented.
    expect(fireEvent.keyDown(screen.getAllByRole("menuitemradio")[0]!, { key: "Escape" })).toBe(false);
    expect(screen.queryByRole("menu")).not.toBeInTheDocument();
    expect(trigger()).toHaveFocus();
    fireEvent.click(trigger());
    fireEvent.pointerDown(document.body);
    expect(screen.queryByRole("menu")).not.toBeInTheDocument();
  });
});

describe("ConfirmDialog", () => {
  const question = { title: "Empty the trash?", text: "This can’t be undone.", action: "Empty trash" };

  it("starts on Cancel, and Escape cancels", () => {
    const onClose = vi.fn();
    const run = vi.fn();
    render(<ConfirmDialog {...question} run={run} onClose={onClose} />);
    expect(screen.getByRole("alertdialog", { name: "Empty the trash?" })).toHaveAccessibleDescription("This can’t be undone.");
    expect(screen.getByRole("button", { name: "Cancel" })).toHaveFocus();
    fireEvent.keyDown(screen.getByRole("button", { name: "Cancel" }), { key: "Escape" });
    expect(onClose).toHaveBeenCalledOnce();
    expect(run).not.toHaveBeenCalled();
  });

  it("stays open and says why when it did not work", async () => {
    const onClose = vi.fn();
    render(<ConfirmDialog {...question} run={() => Promise.reject(new Error("Couldn’t empty the trash."))} onClose={onClose} />);
    fireEvent.click(screen.getByRole("button", { name: "Empty trash" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Couldn’t empty the trash.");
    expect(onClose).not.toHaveBeenCalled();
  });

  it("closes once it is done", async () => {
    const onClose = vi.fn();
    render(<ConfirmDialog {...question} run={async () => {}} onClose={onClose} />);
    fireEvent.click(screen.getByRole("button", { name: "Empty trash" }));
    await waitFor(() => expect(onClose).toHaveBeenCalledOnce());
  });
});

describe("messages", () => {
  afterEach(() => vi.useRealTimers());

  function Speaker({ undo }: { undo?: () => void }) {
    const say = useSay();
    return <button onClick={() => say("Moved to Trash.", undo)}>Move</button>;
  }

  it("announces what happened, then goes away", () => {
    vi.useFakeTimers();
    render(<ToastProvider><Speaker /></ToastProvider>);
    fireEvent.click(screen.getByRole("button", { name: "Move" }));
    expect(screen.getByRole("status")).toHaveTextContent("Moved to Trash.");
    act(() => void vi.advanceTimersByTime(4100));
    expect(screen.getByRole("status")).toBeEmptyDOMElement();
  });

  it("leaves twice as long for Undo, which works once", () => {
    vi.useFakeTimers();
    const undo = vi.fn();
    render(<ToastProvider><Speaker undo={undo} /></ToastProvider>);
    fireEvent.click(screen.getByRole("button", { name: "Move" }));
    act(() => void vi.advanceTimersByTime(7000));
    fireEvent.click(screen.getByRole("button", { name: "Undo" }));
    expect(undo).toHaveBeenCalledOnce();
    expect(screen.queryByRole("button", { name: "Undo" })).not.toBeInTheDocument();
  });
});
