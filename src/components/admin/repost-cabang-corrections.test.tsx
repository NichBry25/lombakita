// @vitest-environment jsdom

// The correction fields the staff dialogs share, rendered through a small form of their own.

import { useState, type FormEvent } from "react";
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { LanguageProvider } from "@/components/language/language-context";
import {
  cabangCorrectionBodyOf,
  CabangCorrectionFields,
  guidebookCorrectionBodyOf,
  GuidebookCorrectionFields,
  type CabangCorrectionBody,
  type CabangCorrectionContent,
  type GuidebookCorrectionContent,
} from "./repost-cabang-corrections";

const FILE_OPEN_PATH = "/api/v1/competitions/comp_one/guidebook/file_1";
const EMPTY_TITLE_MESSAGE = "Isi nama hadiah.";
const EMPTY_DESCRIPTION_MESSAGE = "Isi keterangan hadiah.";
const CONTACT_MESSAGE = "Baris hadiah tidak boleh berisi tautan, nama akun, atau nomor telepon.";

const ESSAY: CabangCorrectionContent = {
  id: "category_1",
  title: "Cabang Esai",
  description: "Deskripsi esai.",
  registrationUrl: "https://lomba.test/esai",
  registrationInstructions: null,
  prizes: [
    { title: "Juara 1", description: "Piala emas" },
    { title: "Juara 2", description: "Piala perak" },
    { title: "Juara 3", description: "Piala perunggu" },
  ],
};

const POSTER: CabangCorrectionContent = {
  id: "category_2",
  title: "",
  description: null,
  registrationUrl: null,
  registrationInstructions: null,
  prizes: [],
};

const FILE_GUIDEBOOK: GuidebookCorrectionContent = {
  name: "Panduan esai",
  url: null,
  file: {
    id: "file_1",
    fileName: "panduan-esai.pdf",
    uploadedAt: "2027-01-02T03:00:00.000Z",
    openPath: FILE_OPEN_PATH,
  },
};

const LINK_GUIDEBOOK: GuidebookCorrectionContent = {
  name: "Panduan umum",
  url: "https://lomba.test/panduan",
  file: null,
};

type FormProps = {
  categories: CabangCorrectionContent[];
  guidebooks?: GuidebookCorrectionContent[];
  withRegistrationUrl?: boolean;
};

function CorrectionForm({
  categories,
  guidebooks = [FILE_GUIDEBOOK],
  withRegistrationUrl = false,
}: FormProps) {
  const [edited, setEdited] = useState<Record<string, CabangCorrectionBody>>({});
  const [removed, setRemoved] = useState<number[]>([]);
  const [hasTriedToSubmit, setHasTriedToSubmit] = useState(false);
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setHasTriedToSubmit(true);
  };
  return (
    <form noValidate onSubmit={submit}>
      <GuidebookCorrectionFields
        guidebooks={guidebooks}
        removedPositions={removed}
        onChange={setRemoved}
      />
      <CabangCorrectionFields
        categories={categories}
        edited={edited}
        onChange={setEdited}
        withRegistrationUrl={withRegistrationUrl}
        showsErrors={hasTriedToSubmit}
        idPrefix="test"
      />
      <button type="submit">Kirim</button>
    </form>
  );
}

const fieldOf = (label: string): HTMLInputElement => screen.getByLabelText(label);
const clickButton = (name: string) => fireEvent.click(screen.getByRole("button", { name }));
const typeInto = (label: string, value: string) =>
  fireEvent.change(fieldOf(label), { target: { value } });

afterEach(cleanup);

describe("the correction fields of a cabang", () => {
  it("names each field after its cabang when there are two and alone when there is one", () => {
    const guidebooks = [FILE_GUIDEBOOK, LINK_GUIDEBOOK];
    render(
      <CorrectionForm categories={[ESSAY, POSTER]} guidebooks={guidebooks} withRegistrationUrl />,
    );

    for (const label of [
      "Tautan pendaftaran: Cabang Esai",
      "Cara mendaftar: Cabang Esai",
      "Hapus berkas buku panduan: Panduan esai",
      "Hapus tautan Panduan umum",
      "Nama hadiah 1: Cabang Esai",
      "Hadiah 1: Cabang Esai",
      "Deskripsi cabang: Cabang Esai",
      "Tautan pendaftaran: Cabang 2",
      "Cara mendaftar: Cabang 2",
      "Deskripsi cabang: Cabang 2",
    ]) {
      expect(fieldOf(label), label).toBeTruthy();
    }
    expect(screen.getByRole("button", { name: "Hapus hadiah 1: Cabang Esai" })).toBeTruthy();
    expect(
      screen.getByRole("link", { name: "Lihat berkas buku panduan: Panduan esai" }),
    ).toBeTruthy();
    cleanup();

    render(<CorrectionForm categories={[ESSAY]} />);

    for (const label of [
      "Cara mendaftar",
      "Hapus berkas buku panduan",
      "Nama hadiah 1",
      "Hadiah 1",
      "Deskripsi singkat",
    ]) {
      expect(fieldOf(label), label).toBeTruthy();
    }
    expect(screen.getByRole("button", { name: "Hapus hadiah 1" })).toBeTruthy();
    expect(screen.queryByLabelText(/Tautan pendaftaran/)).toBeNull();
    expect(screen.queryByLabelText(/Cabang/)).toBeNull();
  });

  it("gives only what staff changed", () => {
    const categories = [ESSAY, POSTER];

    expect(cabangCorrectionBodyOf(categories, {})).toEqual({});
    expect(
      cabangCorrectionBodyOf(categories, {
        category_1: { description: ESSAY.description!, prizes: [...ESSAY.prizes] },
        category_2: { description: "", registrationInstructions: "" },
      }),
    ).toEqual({});
    expect(
      cabangCorrectionBodyOf(categories, { category_2: { description: "Deskripsi baru." } }),
    ).toEqual({ category_2: { description: "Deskripsi baru." } });
    expect(guidebookCorrectionBodyOf([FILE_GUIDEBOOK, LINK_GUIDEBOOK], [])).toEqual([]);
    expect(guidebookCorrectionBodyOf([FILE_GUIDEBOOK, LINK_GUIDEBOOK], [1, 0])).toEqual([
      { fileId: "file_1", remove: true },
      { url: "https://lomba.test/panduan", remove: true },
    ]);
    expect(
      cabangCorrectionBodyOf(categories, {
        category_1: { prizes: ESSAY.prizes.slice(1) },
        category_2: { registrationInstructions: "Kirim email ke panitia." },
      }),
    ).toEqual({
      category_1: { prizes: ESSAY.prizes.slice(1) },
      category_2: { registrationInstructions: "Kirim email ke panitia." },
    });
  });

  it("removing a row numbers the rest again and moves focus", async () => {
    render(<CorrectionForm categories={[ESSAY]} />);

    clickButton("Hapus hadiah 1");

    await waitFor(() =>
      expect(document.activeElement).toBe(screen.getByRole("button", { name: "Hapus hadiah 1" })),
    );
    expect(fieldOf("Nama hadiah 1").value).toBe("Juara 2");
    expect(fieldOf("Nama hadiah 2").value).toBe("Juara 3");
    expect(screen.queryByLabelText("Nama hadiah 3")).toBeNull();

    clickButton("Hapus hadiah 1");
    clickButton("Hapus hadiah 1");

    await waitFor(() => expect(document.activeElement).toBe(fieldOf("Deskripsi singkat")));
    expect(screen.queryByLabelText("Nama hadiah 1")).toBeNull();
  });

  it("shows the error of a changed row and none for an untouched one", () => {
    const storedWithContact: CabangCorrectionContent = {
      ...ESSAY,
      prizes: [{ title: "Juara 1", description: "Hubungi 0812-3456-7890" }, ...ESSAY.prizes],
    };
    render(<CorrectionForm categories={[storedWithContact]} />);
    typeInto("Nama hadiah 2", "");
    typeInto("Hadiah 3", "");
    typeInto("Hadiah 4", "Daftar di https://lomba.test");

    expect(screen.queryByText(EMPTY_TITLE_MESSAGE)).toBeNull();
    clickButton("Kirim");

    expect(screen.getByText(EMPTY_TITLE_MESSAGE)).toBeTruthy();
    expect(screen.getByText(EMPTY_DESCRIPTION_MESSAGE)).toBeTruthy();
    expect(screen.getAllByText(CONTACT_MESSAGE)).toHaveLength(1);
    expect(fieldOf("Nama hadiah 2").getAttribute("aria-invalid")).toBe("true");
    expect(fieldOf("Hadiah 1").getAttribute("aria-invalid")).not.toBe("true");
  });

  it("keeps the delete button beside the name field while the name shows an error", () => {
    render(<CorrectionForm categories={[ESSAY]} />);
    typeInto("Nama hadiah 1", "");
    clickButton("Kirim");

    const nameField = fieldOf("Nama hadiah 1");
    const nameRow = nameField.closest(".fee-wave-row")!;
    const removeButton = screen.getByRole("button", { name: "Hapus hadiah 1" });
    expect(nameRow.contains(removeButton)).toBe(true);
    expect(nameRow.textContent).not.toContain(EMPTY_TITLE_MESSAGE);
    const describedByIds = nameField.getAttribute("aria-describedby")!.split(" ");
    const describedText = describedByIds.map((id) => document.getElementById(id)?.textContent);
    expect(describedText).toContain(EMPTY_TITLE_MESSAGE);
  });

  it("opens the file only while the repost shows it", () => {
    render(<CorrectionForm categories={[ESSAY]} />);

    const link = screen.getByRole("link", { name: "Lihat berkas buku panduan" });
    expect(link.getAttribute("href")).toBe(FILE_OPEN_PATH);
    expect(link.getAttribute("target")).toBe("_blank");
    expect(link.getAttribute("rel")).toBe("noopener noreferrer");
    expect(link.textContent).toBe("Lihat");
    cleanup();

    const hidden = { ...FILE_GUIDEBOOK, file: { ...FILE_GUIDEBOOK.file!, openPath: null } };
    render(<CorrectionForm categories={[ESSAY]} guidebooks={[hidden]} />);

    expect(screen.queryByRole("link")).toBeNull();
    const fileLine = screen.getByText(/panduan-esai\.pdf/);
    expect(fileLine.textContent).toContain("Diunggah");
    expect(fileLine.querySelector("time")?.getAttribute("datetime")).toBe(
      "2027-01-02T03:00:00.000Z",
    );
  });

  it("stops a description at 2000 characters", () => {
    render(<CorrectionForm categories={[ESSAY]} />);

    expect(fieldOf("Deskripsi singkat").getAttribute("maxlength")).toBe("2000");
  });

  it("names the fields and the errors in English on an English page", () => {
    render(
      <LanguageProvider language="en">
        <CorrectionForm categories={[ESSAY]} withRegistrationUrl />
      </LanguageProvider>,
    );

    for (const label of [
      "Registration link",
      "How to register",
      "Delete guidebook file",
      "Prize 1",
      "Short description",
    ]) {
      expect(fieldOf(label), label).toBeTruthy();
    }
    expect(screen.getByRole("link", { name: "View guidebook file" }).textContent).toBe("View");
    expect(screen.getByRole("button", { name: "Remove prize 1" })).toBeTruthy();
    expect(screen.getByText(/panduan-esai\.pdf/).textContent).toContain("Uploaded");

    typeInto("Prize name 1", "");
    typeInto("Prize 1", "0812-3456-7890");
    clickButton("Kirim");

    expect(screen.getByText("Enter the name of the prize.")).toBeTruthy();
    expect(
      screen.getByText("A prize row cannot contain a link, an account name or a phone number."),
    ).toBeTruthy();
  });
});
