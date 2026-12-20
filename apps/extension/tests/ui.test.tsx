import { fireEvent, render, screen } from "@testing-library/react";

import {
  BottomNav,
  Button,
  Chip,
  Glyph,
  IconButton,
  ListRow,
  ScreenHeader,
  SecretField,
  TextField,
  TotpBadge,
  groupCode,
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

describe("ListRow, Chip, navigation and headers", () => {
  it("a row shows both lines and is a button", () => {
    const onClick = vi.fn();
    render(<ListRow icon="card" title="Corporate Visa" subtitle="Alex Rivera • Exp 08/28" onClick={onClick} />);
    fireEvent.click(screen.getByRole("button", { name: /Corporate Visa/ }));
    expect(screen.getByText("Alex Rivera • Exp 08/28")).toBeInTheDocument();
    expect(onClick).toHaveBeenCalledOnce();
  });

  it("a row shows the site's picture in place of the type icon, and the icon when it will not load", () => {
    const image = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==";
    const { container, rerender } = render(<ListRow icon="login" image={image} title="GitHub" onClick={() => {}} />);
    const picture = container.querySelector("img.mv-glyph-img")!;
    expect(picture).toHaveAttribute("src", image);
    expect(picture).toHaveAttribute("alt", "");
    expect(container.querySelector("svg")).toBe(container.querySelector(".mv-row-chevron"));

    fireEvent.error(picture);
    expect(container.querySelector("img")).toBeNull();
    expect(container.querySelectorAll("svg")).toHaveLength(2); // the type icon and the chevron

    rerender(<ListRow icon="login" title="GitHub" onClick={() => {}} />);
    expect(container.querySelector("img")).toBeNull();
  });

  it("a picture that failed is tried again for a different one", () => {
    const { container, rerender } = render(<Glyph icon="login" image="data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==" size={16} />);
    fireEvent.error(container.querySelector("img")!);
    expect(container.querySelector("img")).toBeNull();
    rerender(<Glyph icon="login" image="data:image/png;base64,iVBORw0KGgoOTHER" size={16} />);
    expect(container.querySelector("img")).not.toBeNull();
  });

  it("a chip can carry a longer accessible name", () => {
    render(<Chip icon="user" label="User" title="Copy username" onClick={() => {}} />);
    expect(screen.getByRole("button", { name: "Copy username" })).toBeInTheDocument();
  });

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
