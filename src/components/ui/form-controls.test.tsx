// @vitest-environment jsdom

import { createRef, useState } from "react";
import type { ChangeEvent } from "react";
import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { LanguageProvider } from "@/components/language/language-context";
import {
  ChoiceCard,
  FormInput,
  FormInputWithLimit,
  FormTextareaWithLimit,
  PasswordField,
} from "./form-controls";

const MAX = 100;

function LimitedField() {
  const [value, setValue] = useState("");
  return (
    <FormTextareaWithLimit
      aria-label="Alasan"
      value={value}
      maxLength={MAX}
      onChange={(event) => setValue(event.target.value)}
    />
  );
}

const typeLength = (length: number) =>
  fireEvent.change(screen.getByRole("textbox", { name: "Alasan" }), {
    target: { value: "a".repeat(length) },
  });

const announcement = (container: HTMLElement) =>
  container.querySelector('[aria-live="polite"]')?.textContent;

describe("FormTextareaWithLimit counter", () => {
  it("shows the length against the limit and describes the field by the counter", () => {
    render(<LimitedField />);
    typeLength(12);

    const counter = screen.getByText("12 / 100");
    const field = screen.getByRole("textbox", { name: "Alasan" });
    expect(field.getAttribute("aria-describedby")).toContain(counter.id);
  });

  it("announces nothing below 80 percent of the limit", () => {
    const { container } = render(<LimitedField />);

    typeLength(1);
    expect(announcement(container)).toBe("");
    typeLength(79);
    expect(announcement(container)).toBe("");
  });

  it("announces once at 80 percent and keeps the same words until 90 percent", () => {
    const { container } = render(<LimitedField />);

    typeLength(80);
    expect(announcement(container)).toBe("Sisa 20 karakter");
    typeLength(89);
    expect(announcement(container)).toBe("Sisa 20 karakter");
  });

  it("announces again at 90 percent and keeps the same words until the limit", () => {
    const { container } = render(<LimitedField />);

    typeLength(90);
    expect(announcement(container)).toBe("Sisa 10 karakter");
    typeLength(99);
    expect(announcement(container)).toBe("Sisa 10 karakter");
  });

  it("announces and shows the limit message at the limit and not before", () => {
    const { container } = render(<LimitedField />);

    typeLength(99);
    expect(screen.queryByText("Batas 100 karakter tercapai.")).toBeNull();
    expect(screen.getByText("99 / 100").getAttribute("data-at-limit")).toBeNull();

    typeLength(100);
    expect(announcement(container)).toBe("Batas 100 karakter tercapai.");
    expect(container.querySelector(".form-limit-message")?.textContent).toBe(
      "Batas 100 karakter tercapai.",
    );
    expect(screen.getByText("100 / 100").getAttribute("data-at-limit")).toBe("true");
  });
});

describe("ChoiceCard", () => {
  it("draws a choice card with its title alone when no description is given", () => {
    render(<ChoiceCard title="Penipuan" onSelect={vi.fn()} />);

    const radio = screen.getByRole("radio", { name: "Penipuan" });
    expect(radio.getAttribute("aria-checked")).toBe("false");
    expect(radio.querySelector(".choice-card-text span")).toBeNull();
  });
});

type ControlledDateFieldProps = {
  initialValue: string;
  onChange?: (event: ChangeEvent<HTMLInputElement>) => void;
  label?: string;
};

function ControlledDateField({
  initialValue,
  onChange,
  label = "Tanggal acara",
}: ControlledDateFieldProps) {
  const [value, setValue] = useState(initialValue);
  return (
    <FormInput
      type="date"
      aria-label={label}
      value={value}
      onChange={(event) => {
        onChange?.(event);
        setValue(event.target.value);
      }}
    />
  );
}

const clearButtonNamed = (name: string) => screen.queryAllByRole("button", { name });

// jsdom never sets badInput, so a partly typed date is stood in for by a validity the test owns.
function stubBadInput(input: HTMLInputElement, badInput: boolean) {
  const validity = { badInput };
  Object.defineProperty(input, "validity", { configurable: true, get: () => validity });
  return validity;
}

describe("the clear button of a date or time field", () => {
  it("shows no clear button on an empty date field and one after a date is typed", () => {
    render(<ControlledDateField initialValue="" />);

    expect(clearButtonNamed("Kosongkan tanggal")).toHaveLength(0);

    fireEvent.change(screen.getByLabelText("Tanggal acara"), { target: { value: "2027-01-05" } });

    expect(clearButtonNamed("Kosongkan tanggal")).toHaveLength(1);
  });

  it("empties a controlled date field and gives the caller an empty value", () => {
    const onChange = vi.fn();
    render(<ControlledDateField initialValue="2027-01-05" onChange={onChange} />);
    const input = screen.getByLabelText("Tanggal acara") as HTMLInputElement;

    fireEvent.click(screen.getByRole("button", { name: "Kosongkan tanggal" }));

    expect(input.value).toBe("");
    expect(onChange).toHaveBeenCalledTimes(1);
    const event = onChange.mock.calls[0]![0] as ChangeEvent<HTMLInputElement>;
    expect(event.target.value).toBe("");
    expect(clearButtonNamed("Kosongkan tanggal")).toHaveLength(0);
    expect(document.activeElement).toBe(input);
  });

  it("empties an uncontrolled date field with a default value", () => {
    render(<FormInput type="date" aria-label="Tanggal acara" defaultValue="2027-01-05" />);
    const input = screen.getByLabelText("Tanggal acara") as HTMLInputElement;

    fireEvent.click(screen.getByRole("button", { name: "Kosongkan tanggal" }));

    expect(input.value).toBe("");
  });

  it("names the button by the field type", () => {
    render(
      <>
        <FormInput type="time" aria-label="Jam acara" defaultValue="09:30" />
        <FormInput type="datetime-local" aria-label="Waktu acara" defaultValue="2027-01-05T09:30" />
      </>,
    );

    expect(clearButtonNamed("Kosongkan jam")).toHaveLength(1);
    expect(clearButtonNamed("Kosongkan tanggal dan jam")).toHaveLength(1);
  });

  it("shows no clear button on a read-only, a disabled or a text field", () => {
    render(
      <>
        <FormInput type="date" aria-label="Terkunci" defaultValue="2027-01-05" readOnly />
        <FormInput type="date" aria-label="Nonaktif" defaultValue="2027-01-05" disabled />
        <FormInput type="text" aria-label="Teks" defaultValue="halo" />
      </>,
    );

    expect(screen.queryAllByRole("button", { name: /^Kosongkan/ })).toHaveLength(0);
    const lockedInput = screen.getByLabelText("Terkunci");
    expect(lockedInput.parentElement?.querySelector(".form-input-lock")).not.toBeNull();
  });

  it("clears only its own field", () => {
    render(
      <>
        <FormInput type="date" aria-label="Mulai" defaultValue="2027-01-05" />
        <FormInput type="date" aria-label="Selesai" defaultValue="2027-02-09" />
      </>,
    );
    const firstInput = screen.getByLabelText("Mulai") as HTMLInputElement;
    const secondInput = screen.getByLabelText("Selesai") as HTMLInputElement;

    const [firstClearButton] = screen.getAllByRole("button", { name: "Kosongkan tanggal" });
    fireEvent.click(firstClearButton!);

    expect(firstInput.value).toBe("");
    expect(secondInput.value).toBe("2027-02-09");
  });

  it("shows the button after one typed segment of an empty date field", () => {
    render(<ControlledDateField initialValue="" />);
    const input = screen.getByLabelText("Tanggal acara") as HTMLInputElement;
    const validity = stubBadInput(input, true);

    fireEvent.keyUp(input);

    expect(clearButtonNamed("Kosongkan tanggal")).toHaveLength(1);

    validity.badInput = false;
    fireEvent.blur(input);

    expect(clearButtonNamed("Kosongkan tanggal")).toHaveLength(0);
  });

  it("clears a partly typed date", () => {
    render(<ControlledDateField initialValue="" />);
    const input = screen.getByLabelText("Tanggal acara") as HTMLInputElement;
    const validity = stubBadInput(input, true);
    const onInputEvent = vi.fn();
    input.addEventListener("input", onInputEvent);
    fireEvent.keyUp(input);

    fireEvent.click(screen.getByRole("button", { name: "Kosongkan tanggal" }));

    expect(onInputEvent).toHaveBeenCalledTimes(1);
    expect(input.value).toBe("");
    validity.badInput = false;
    fireEvent.input(input);
    expect(clearButtonNamed("Kosongkan tanggal")).toHaveLength(0);
  });

  it("hides the button when the parent empties a controlled field", () => {
    const { rerender } = render(
      <FormInput type="date" aria-label="Tanggal acara" value="2027-01-05" onChange={vi.fn()} />,
    );

    expect(clearButtonNamed("Kosongkan tanggal")).toHaveLength(1);

    rerender(<FormInput type="date" aria-label="Tanggal acara" value="" onChange={vi.fn()} />);

    expect(clearButtonNamed("Kosongkan tanggal")).toHaveLength(0);
  });

  it("reserves room only while the button shows", () => {
    render(<ControlledDateField initialValue="" />);
    const input = screen.getByLabelText("Tanggal acara");
    const wrapper = input.parentElement!;

    expect(wrapper.hasAttribute("data-clear-shown")).toBe(false);

    fireEvent.change(input, { target: { value: "2027-01-05" } });

    expect(wrapper.getAttribute("data-clear-shown")).toBe("true");
  });

  it("hands the input to the caller's ref", () => {
    const callbackRef = vi.fn();
    const objectRef = createRef<HTMLInputElement>();
    render(
      <>
        <FormInput type="date" aria-label="Mulai" ref={callbackRef} />
        <FormInput type="date" aria-label="Selesai" ref={objectRef} />
      </>,
    );

    expect(callbackRef).toHaveBeenCalledWith(screen.getByLabelText("Mulai"));
    expect(objectRef.current).toBe(screen.getByLabelText("Selesai"));
  });
});

describe("the form controls in English", () => {
  it("names the password toggle and announces the last character left", () => {
    const { container } = render(
      <LanguageProvider language="en">
        <PasswordField aria-label="Password" />
        <FormInputWithLimit aria-label="Code" value="123456789" maxLength={10} onChange={vi.fn()} />
      </LanguageProvider>,
    );

    expect(screen.getByRole("button", { name: "Show password" })).toBeTruthy();
    expect(announcement(container)).toBe("1 character left");
  });
});
