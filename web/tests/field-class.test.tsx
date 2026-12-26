// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { Field, Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";

afterEach(cleanup);

describe("Field", () => {
  it("styles a control that sets no className", () => {
    render(<Field label="Name">{(c) => <input {...c} />}</Field>);
    expect(screen.getByLabelText("Name").className).toBe("field");
  });

  it("keeps the className a control sets after the spread", () => {
    render(<Field label="Code">{(c) => <input {...c} className="field font-mono" />}</Field>);
    expect(screen.getByLabelText("Code").className).toBe("field font-mono");
  });

  it("keeps Input and Select styled", () => {
    render(
      <>
        <Field label="Email">{(c) => <Input {...c} />}</Field>
        <Field label="State">{(c) => <Select {...c} />}</Field>
      </>,
    );
    expect(screen.getByLabelText("Email").classList).toContain("field");
    expect(screen.getByLabelText("State").classList).toContain("field");
  });
});
