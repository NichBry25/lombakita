// @vitest-environment jsdom
//
// The form that writes and edits a repost, on an English page.

import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { LanguageChangeQuestionProvider } from "@/components/language/language-change-question";
import { LanguageProvider } from "@/components/language/language-context";
import { PageTransitionProvider } from "@/components/ui/page-transition";
import { UIPrimitivesProvider } from "@/components/ui/primitives";
import type { AppLanguage } from "@/lib/language/app-languages";
import { RepostError, toRepostErrorResponse } from "@/server/reposts/repost-error";
import { CompetitionImageSection } from "@/components/competitions/competition-image-section";
import { RepostForm, type RepostFormStatus, type RepostPoster } from "./repost-form";
import {
  EMPTY_REPOST_FORM_VALUES,
  emptyRepostCabang,
  type RepostFormValues,
} from "./repost-form-values";

const routerPush = vi.fn();

vi.mock("next/navigation", () => ({
  usePathname: () => "/repost/baru",
  useSearchParams: () => new URLSearchParams(),
  useRouter: () => ({ push: routerPush, replace: vi.fn(), refresh: vi.fn() }),
}));

const fetchMock = vi.fn();

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal("fetch", fetchMock);
  // jsdom has no layout, so it has no scrollIntoView, which the focus on a refused field calls.
  Element.prototype.scrollIntoView = vi.fn();
});

const STAFF_PATH = "/api/platform-ops/reposts";
const POSTER_PATH = "/api/v1/reposts";
const NOT_SENT = {
  id: "Gagal mengirim permintaan karena gangguan koneksi.",
  en: "Could not send the request because of a connection problem.",
};

const POSTER: RepostPoster = {
  expectedUserId: "user-1",
  postAsOptions: [{ institutionId: "workspace-1", displayName: "Himpunan Uji" }],
  lockedOrganizerName: null,
};

type FormSetup = {
  language?: AppLanguage;
  status?: RepostFormStatus;
  heading?: string;
  values?: Partial<RepostFormValues>;
  poster?: RepostPoster | null;
  isWorkspaceSuspended?: boolean;
};

const formTree = ({
  language = "en",
  status = "new",
  heading = "New repost",
  values = { title: "Lomba Uji" },
  poster = null,
  isWorkspaceSuspended = false,
}: FormSetup) => (
  <LanguageProvider language={language}>
    <UIPrimitivesProvider>
      <LanguageChangeQuestionProvider>
        <PageTransitionProvider>
          <RepostForm
            heading={heading}
            competitionId={status === "new" ? null : "repost-1"}
            status={status}
            initialValues={{ ...EMPTY_REPOST_FORM_VALUES, ...values }}
            apiBasePath={poster ? POSTER_PATH : STAFF_PATH}
            listHref="/repost"
            editHrefBase="/repost"
            poster={poster}
            isWorkspaceSuspended={isWorkspaceSuspended}
          />
        </PageTransitionProvider>
      </LanguageChangeQuestionProvider>
    </UIPrimitivesProvider>
  </LanguageProvider>
);

const renderForm = (setup: FormSetup = {}) => render(formTree(setup));

const jsonResponse = (status: number, body: unknown, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json", ...headers },
  });

const savedResponse = () => jsonResponse(200, { repost: { id: "repost-1" } });

const refusalResponse = (error: Record<string, unknown>, headers: Record<string, string> = {}) =>
  jsonResponse(409, { error }, headers);

const press = (name: string) => fireEvent.click(screen.getByRole("button", { name }));

const actionBar = () => within(document.querySelector<HTMLElement>(".form-action-bar")!);

const pressInBar = (name: string) => fireEvent.click(actionBar().getByRole("button", { name }));

const dialog = () => within(screen.getByRole("alertdialog"));

const pressInDialog = (name: string) => fireEvent.click(dialog().getByRole("button", { name }));

const typeTitle = (label: RegExp, value: string) =>
  fireEvent.change(screen.getByLabelText(label), { target: { value } });

const TITLE_FIELD = /^Title \* \(required\)$/;

// A request that stays unanswered, so the wait it draws stays on screen.
const unanswered = () => new Promise<Response>(() => {});

const waitText = () => document.querySelector(".page-transition-message")?.textContent;

describe("each state of the repost form in English", () => {
  it("draws a new repost with its buttons, its notices and the choice of who to post as", () => {
    renderForm({ poster: POSTER, values: {} });

    expect(screen.getByRole("heading", { level: 1, name: "New repost" })).toBeTruthy();
    expect(screen.getByRole("link", { name: "Back to the repost list" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Save" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Publish" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Delete draft" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Take down" })).toBeNull();
    expect(
      screen.getByRole("combobox", { name: /^Post as: My account \(name not shown\)/ }),
    ).toBeTruthy();
    expect(screen.getByRole("heading", { name: "Competition posters" })).toBeTruthy();
    expect(screen.getByText(/Always check the organizer's official post before/)).toBeTruthy();
  });

  it("draws a saved draft, named Untitled repost while it has no title", () => {
    renderForm({ status: "draft", heading: "", values: {} });

    expect(screen.getByRole("heading", { level: 1, name: "Untitled repost" })).toBeTruthy();
    expect(actionBar().getByRole("button", { name: "Delete draft" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Save" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Publish" })).toBeTruthy();
  });

  it("draws a live repost with its note and Take down", () => {
    renderForm({ status: "published", heading: "Lomba Uji" });

    expect(
      screen.getByText("This repost is live. Changes show on the public page right away."),
    ).toBeTruthy();
    expect(screen.getByRole("button", { name: "Take down" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Save" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Publish" })).toBeNull();
  });
});

describe("a change of the language of the page", () => {
  it("keeps what was typed and follows the heading of the page", () => {
    const view = renderForm({ language: "id", heading: "Repost baru", values: {} });
    press("Isian AI");
    fireEvent.change(screen.getByLabelText(/^Keterangan postingan/), {
      target: { value: "Keterangan yang ditempel" },
    });
    press("Batal");
    fireEvent.change(screen.getByLabelText(/^Akun penyelenggara/), {
      target: { value: "@himpunan" },
    });

    view.rerender(formTree({ language: "en", heading: "New repost", values: {} }));

    expect(screen.getByRole("heading", { level: 1, name: "New repost" })).toBeTruthy();
    const account = screen.getByLabelText(/^Organizer account/) as HTMLInputElement;
    press("AI Fill");
    const caption = screen.getByLabelText(/^Post caption/) as HTMLTextAreaElement;
    expect(caption.value).toBe("Keterangan yang ditempel");
    expect(account.value).toBe("@himpunan");
  });

  it("keeps the saved title as the heading", async () => {
    fetchMock.mockResolvedValue(savedResponse());
    const view = renderForm({ language: "id", heading: "Repost baru", values: {} });
    typeTitle(/^Judul/, "Lomba Esai");
    press("Simpan");
    await screen.findByText("Repost tersimpan.");

    view.rerender(formTree({ language: "en", heading: "New repost", values: {} }));

    expect(screen.getByRole("heading", { level: 1, name: "Lomba Esai" })).toBeTruthy();
    expect((screen.getByLabelText(TITLE_FIELD) as HTMLInputElement).value).toBe("Lomba Esai");
  });
});

describe("saving and publishing in English", () => {
  it("says Repost saved", async () => {
    fetchMock.mockResolvedValue(savedResponse());
    renderForm();

    press("Save");

    expect(await screen.findByText("Repost saved.")).toBeTruthy();
  });

  it("says that the repost is being published and then that it is live", async () => {
    let finishPublishing = (_response: Response) => {};
    fetchMock.mockImplementation(async (url: string) => {
      if (!url.endsWith("/publish")) return savedResponse();
      return new Promise<Response>((resolve) => {
        finishPublishing = resolve;
      });
    });
    renderForm();

    press("Publish");
    await waitFor(() => expect(waitText()).toBe("Publishing the repost"));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
    finishPublishing(jsonResponse(200, {}));

    expect(await screen.findByText("Repost is live.")).toBeTruthy();
  });

  it("says there is nothing to save on a form nobody typed in", () => {
    renderForm({ values: {} });

    press("Save");

    expect(screen.getByText("There is nothing filled in to save yet.")).toBeTruthy();
  });

  it("asks for the title before it saves", () => {
    renderForm({ values: { sourceAccount: "@himpunan" } });

    press("Save");

    expect(screen.getAllByText("The title is required.").length).toBeGreaterThan(0);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("names the field of a refused publish", async () => {
    const incomplete = {
      code: "repost_publish_incomplete",
      message: "Lengkapi isian wajib.",
      details: { fields: ["sourceAccount"] },
    };
    fetchMock.mockImplementation(async (url: string) =>
      url.endsWith("/publish") ? refusalResponse(incomplete) : savedResponse(),
    );
    renderForm();

    press("Publish");

    expect(await screen.findByText("Fill in the required fields: Organizer account.")).toBeTruthy();
    expect(screen.getByText("Required.")).toBeTruthy();
  });

  it("clears the two needs once they are met", async () => {
    const incomplete = {
      code: "repost_publish_incomplete",
      message: "Lengkapi isian wajib.",
      details: { fields: ["organizerDisplayName", "categories.0.registrationUrl"] },
    };
    fetchMock.mockImplementation(async (url: string) =>
      url.endsWith("/publish") ? refusalResponse(incomplete) : savedResponse(),
    );
    renderForm();
    const organizerNeed = "Fill in the organizer name or account.";
    const signUpNeed = "Fill in a registration link or registration steps and terms.";

    press("Publish");

    expect(await screen.findByText(signUpNeed)).toBeTruthy();
    expect(screen.getByText(organizerNeed)).toBeTruthy();

    fireEvent.change(screen.getByLabelText("Registration steps and terms"), {
      target: { value: "Follow the organizer's account." },
    });

    expect(screen.queryByText(signUpNeed)).toBeNull();
    expect(screen.getByText(organizerNeed)).toBeTruthy();

    fireEvent.change(screen.getByLabelText(/^Organizer account/), {
      target: { value: "@himpunan" },
    });

    expect(screen.queryByText(organizerNeed)).toBeNull();
  });

  it.each([
    { language: "id", save: "Simpan", linkName: "Lihat listing", address: "/competitions/a/b" },
    { language: "en", save: "Save", linkName: "See listing", address: "/en/competitions/a/b" },
  ] as const)(
    "links a refusal in $language to its listing in that language",
    async ({ language, save, linkName, address }) => {
      const taken = {
        message: "Tautan sudah dipakai.",
        details: { listingPath: "/competitions/a/b" },
      };
      fetchMock.mockResolvedValue(refusalResponse(taken));
      renderForm({ language });

      press(save);

      const link = await screen.findByRole("link", { name: linkName });
      expect(link.getAttribute("href")).toBe(address);
    },
  );

  it("says its own sentence for a failed save", async () => {
    fetchMock.mockResolvedValue(jsonResponse(500, {}));
    renderForm();

    press("Save");

    expect(await screen.findByText("Could not save the repost. Try again.")).toBeTruthy();
  });

  it("says its own sentence for a failed publish", async () => {
    fetchMock.mockImplementation(async (url: string) =>
      url.endsWith("/publish") ? jsonResponse(500, {}) : savedResponse(),
    );
    renderForm();

    press("Publish");

    expect(await screen.findByText("Could not publish the repost. Try again.")).toBeTruthy();
  });

  it("reads a refused publish in the language of the page", async () => {
    fetchMock.mockImplementation(async (url: string) =>
      url.endsWith("/publish") ? refusalResponse({ code: "forbidden" }) : savedResponse(),
    );
    renderForm();

    press("Publish");

    expect(await screen.findByText("You do not have access to change this repost.")).toBeTruthy();
  });

  it.each(["Save", "Publish"])("reports a broken connection on %s", async (button) => {
    fetchMock.mockRejectedValue(new TypeError("offline"));
    renderForm();

    press(button);

    expect(await screen.findByText(NOT_SENT.en)).toBeTruthy();
  });

  it("reports a broken connection on the publish after a save", async () => {
    fetchMock.mockImplementation(async (url: string) => {
      if (url.endsWith("/publish")) throw new TypeError("offline");
      return savedResponse();
    });
    renderForm();

    press("Publish");

    expect(await screen.findByText(NOT_SENT.en)).toBeTruthy();
  });
});

describe("taking down and deleting in English", () => {
  it("asks a poster first and takes the repost down without a reason", async () => {
    fetchMock.mockResolvedValue(jsonResponse(200, {}));
    renderForm({ status: "published", poster: POSTER });

    press("Take down");

    expect(dialog().getByText("Take down this repost?")).toBeTruthy();
    expect(
      dialog().getByText(
        "This competition info disappears from Lombakita and cannot be published again.",
      ),
    ).toBeTruthy();
    expect(dialog().getByRole("button", { name: "Go back" })).toBeTruthy();
    pressInDialog("Take down repost");

    expect(await screen.findByText("Repost taken down.")).toBeTruthy();
    expect(fetchMock.mock.calls[0]?.[1]?.body).toBe("{}");
  });

  it("asks staff for a reason before it takes the repost down", async () => {
    fetchMock.mockResolvedValue(jsonResponse(200, {}));
    renderForm({ status: "published" });

    press("Take down");

    const popUp = within(screen.getByRole("dialog"));
    const helpText = screen.getByRole("dialog").querySelector("form p")?.textContent;
    expect(popUp.getByText("Take down this repost?")).toBeTruthy();
    expect(helpText).toBe(
      "The repost is taken off the public pages. The links of this repost can be used again right away, unless the repost has been claimed or a takedown request is still waiting.",
    );
    expect(popUp.getByRole("button", { name: "Go back" })).toBeTruthy();
    fireEvent.click(popUp.getByRole("button", { name: "Take down repost" }));
    expect(popUp.getByText("Enter the reason for the takedown.")).toBeTruthy();

    fireEvent.change(popUp.getByLabelText(/^Reason/), { target: { value: "Info salah" } });
    fireEvent.click(popUp.getByRole("button", { name: "Take down repost" }));

    expect(await screen.findByText("Repost taken down.")).toBeTruthy();
    expect(fetchMock.mock.calls[0]?.[1]?.body).toBe('{"reason":"Info salah"}');
  });

  it("asks first and then says the draft is deleted", async () => {
    fetchMock.mockResolvedValue(jsonResponse(200, {}));
    renderForm({ status: "draft" });

    pressInBar("Delete draft");

    expect(dialog().getByText("Delete this draft?")).toBeTruthy();
    expect(
      dialog().getByText("This draft is deleted and its links can be used again."),
    ).toBeTruthy();
    expect(dialog().getByRole("button", { name: "Go back" })).toBeTruthy();
    pressInDialog("Delete draft");

    expect(await screen.findByText("Draft deleted.")).toBeTruthy();
  });

  const openTakedown = () => {
    renderForm({ status: "published", poster: POSTER });
    press("Take down");
    pressInDialog("Take down repost");
  };

  const openDelete = () => {
    renderForm({ status: "draft" });
    pressInBar("Delete draft");
    pressInDialog("Delete draft");
  };

  it.each([
    ["takedown", openTakedown, "Could not take down the repost. Try again."],
    ["delete", openDelete, "Could not delete the draft. Try again."],
  ])("says its own sentence for a failed %s", async (_action, open, sentence) => {
    fetchMock.mockResolvedValue(jsonResponse(500, {}));

    open();

    expect(await screen.findByText(sentence)).toBeTruthy();
  });

  it.each([
    ["takedown", openTakedown],
    ["delete", openDelete],
  ])("reads a refused %s in the language of the page", async (_action, open) => {
    fetchMock.mockResolvedValue(refusalResponse({ code: "repost_already_taken_down" }));

    open();

    expect(await screen.findByText("This repost has already been taken down.")).toBeTruthy();
  });

  it.each([
    ["takedown", openTakedown],
    ["delete", openDelete],
  ])("reports a broken connection on the %s", async (_action, open) => {
    fetchMock.mockRejectedValue(new TypeError("offline"));

    open();

    expect(await screen.findByText(NOT_SENT.en)).toBeTruthy();
  });
});

describe("leaving the form in English with a change that is not saved", () => {
  const addAccount = () =>
    fireEvent.change(screen.getByLabelText(/^Organizer account/), {
      target: { value: "@himpunan" },
    });

  it("saves a draft on the way out and says so", async () => {
    let finishSaving = (_response: Response) => {};
    fetchMock.mockImplementation(
      () =>
        new Promise<Response>((resolve) => {
          finishSaving = resolve;
        }),
    );
    renderForm({ status: "draft" });
    addAccount();

    press("Back to the repost list");
    await waitFor(() => expect(waitText()).toBe("Saving the draft"));
    finishSaving(savedResponse());

    expect(await screen.findByText("Repost saved as a draft.")).toBeTruthy();
  });

  it("asks before it drops the changes of a live repost", () => {
    renderForm({ status: "published" });
    addAccount();

    press("Back to the repost list");

    expect(dialog().getByText("Leave without saving?")).toBeTruthy();
    expect(
      dialog().getByText("Changes on this page are not saved and will be lost if you leave."),
    ).toBeTruthy();
  });

  it("says that a title is required to save, then leaves an unnamed draft", async () => {
    fetchMock.mockImplementation(unanswered);
    renderForm({ status: "draft", heading: "", values: {} });

    press("Back to the repost list");

    expect(
      dialog().getByText(
        "A title is required to save. What you filled in on this page will be lost if you leave.",
      ),
    ).toBeTruthy();
    pressInDialog("Discard changes");
    await waitFor(() => expect(waitText()).toBe("Leaving"));
  });
});

describe("using what AI Fill read, in English", () => {
  it("says the entries from the post are used", async () => {
    fetchMock.mockResolvedValue(
      jsonResponse(200, {
        proposal: { title: "Lomba Esai Nasional" },
        checks: [],
        notFilledIn: [],
        stagesWithYearToCheck: [],
        pricesOver: [],
        ranksNotInPrizes: [],
        imageCutOff: false,
        imagesSent: 0,
        leftOutImagePositions: [],
        documentRead: false,
        unreadGuidebooks: [],
        websiteRead: false,
        websiteSkipReason: null,
      }),
    );
    renderForm({ status: "draft", values: { categories: [emptyRepostCabang()] } });
    press("AI Fill");
    fireEvent.change(screen.getByLabelText(/^Post caption/), {
      target: { value: "Lomba Esai Nasional" },
    });

    press("Read post");
    fireEvent.click(await screen.findByRole("button", { name: "Use" }));

    expect(
      await screen.findByText("The entries from the post are filled in. Check them, then save."),
    ).toBeTruthy();
  });
});

const REFUSALS: Array<[string, string, string]> = [
  [
    "forbidden",
    "Anda tidak punya akses untuk mengubah repost ini.",
    "You do not have access to change this repost.",
  ],
  ["repost_not_found", "Repost tidak ditemukan.", "Repost not found."],
  [
    "repost_storage_unavailable",
    "Unggahan berkas sedang tidak tersedia. Coba lagi nanti.",
    "File upload is not available right now. Try again later.",
  ],
  [
    "repost_already_taken_down",
    "Repost ini sudah diturunkan.",
    "This repost has already been taken down.",
  ],
  [
    "repost_email_not_confirmed",
    "Konfirmasi email Anda dulu sebelum melanjutkan.",
    "Confirm your email first before you continue.",
  ],
  [
    "host_trust_removed",
    "Akun ini tidak bisa menambahkan lomba.",
    "This account cannot add competitions.",
  ],
  [
    "competition_organizer_contact_missing",
    "Tambahkan minimal satu kontak panitia sebelum menyimpan.",
    "Add at least one committee contact before you save.",
  ],
  [
    "repost_reading_unavailable",
    "Pembacaan postingan sedang tidak tersedia. Isi kolomnya secara manual.",
    "Reading the post is not available right now. Fill in the fields manually.",
  ],
  [
    "repost_reading_rate_limited",
    "Pembacaan postingan sudah terlalu sering. Coba lagi nanti.",
    "The automatic reading has been used too many times. Try again later.",
  ],
  [
    "repost_reading_nothing_to_read",
    "Tidak ada yang bisa dibaca. Tempel keterangan, unggah dokumen lomba, atau tambahkan gambar poster.",
    "There is nothing to read. Paste the caption, upload a competition document or add a poster image.",
  ],
  [
    "repost_reading_refused",
    "Isi postingan ini tidak bisa dibaca otomatis. Isi kolomnya secara manual.",
    "The content of this post cannot be read automatically. Fill in the fields manually.",
  ],
  [
    "repost_reading_cut_short",
    "Pembacaan berhenti sebelum selesai. Coba lagi atau isi kolomnya secara manual.",
    "The reading stopped before it finished. Try again or fill in the fields manually.",
  ],
  [
    "repost_reading_failed",
    "Pembacaan postingan gagal. Coba lagi atau isi kolomnya secara manual.",
    "Could not read the post. Try again or fill in the fields manually.",
  ],
  [
    "repost_reading_timeout",
    "Pembacaan postingan terlalu lama. Coba lagi atau isi kolomnya secara manual.",
    "Reading the post took too long. Try again or fill in the fields manually.",
  ],
  [
    "operator_actor_not_found",
    "Akun Anda tidak ditemukan. Masuk lagi untuk melanjutkan.",
    "Your account was not found. Sign in again to continue.",
  ],
  [
    "operator_actor_not_platform_ops",
    "Akun Anda tidak lagi memiliki peran yang diperlukan untuk tindakan ini.",
    "Your account no longer has the role that this action needs.",
  ],
  [
    "operator_actor_suspended",
    "Akun Anda sedang ditangguhkan oleh tim Lombakita.",
    "Your account is suspended by Lombakita staff.",
  ],
];

const WAITS: Array<[string, string, string, string]> = [
  [
    "rate_limited",
    "60",
    "Terlalu banyak permintaan. Coba lagi dalam 1 menit.",
    "Too many requests. Try again in 1 minute.",
  ],
  [
    "repost_reading_rate_limited",
    "7200",
    "Pembacaan postingan sudah terlalu sering. Coba lagi dalam 2 jam.",
    "The automatic reading has been used too many times. Try again in 2 hours.",
  ],
];

describe("every refusal in both languages", () => {
  const SAVE_BUTTON = { id: "Simpan", en: "Save" };

  const saveAgainst = async (language: AppLanguage, response: Response) => {
    fetchMock.mockResolvedValue(response);
    const view = renderForm({ language });
    press(SAVE_BUTTON[language]);
    await waitFor(() => expect(document.getElementById("repost-form-refusal")).not.toBeNull());
    const sentence = document.getElementById("repost-form-refusal")?.textContent;
    view.unmount();
    return sentence;
  };

  it.each(REFUSALS)("%s", async (code, inIndonesian, inEnglish) => {
    const refused = () => refusalResponse({ code, message: "server text" });

    expect(await saveAgainst("id", refused())).toContain(inIndonesian);
    expect(await saveAgainst("en", refused())).toContain(inEnglish);
  });

  it.each(WAITS)("%s with a wait", async (code, seconds, inIndonesian, inEnglish) => {
    const refused = () => refusalResponse({ code }, { "Retry-After": seconds });

    expect(await saveAgainst("id", refused())).toContain(inIndonesian);
    expect(await saveAgainst("en", refused())).toContain(inEnglish);
  });

  it("shows the server's words in Indonesian and the fallback in English for a code without one", async () => {
    const refused = () => refusalResponse({ code: "repost_unknown", message: "Pesan server." });

    expect(await saveAgainst("id", refused())).toContain("Pesan server.");
    expect(await saveAgainst("en", refused())).toContain("Could not save the repost. Try again.");
  });

  it("shows the sentence of the action for a code without one and no server sentence", async () => {
    const refused = () => refusalResponse({ code: "repost_unknown" });

    expect(await saveAgainst("id", refused())).toContain("Gagal menyimpan repost. Coba lagi.");
    expect(await saveAgainst("en", refused())).toContain("Could not save the repost. Try again.");
  });
});

describe("a refusal that a new try cannot change", () => {
  const NAMES = {
    id: {
      save: "Simpan",
      publish: "Tayangkan",
      deleteDraft: "Hapus Draf",
      confirmDelete: "Hapus Draf",
      takeDown: "Turunkan",
      confirmTakeDown: "Turunkan repost",
      removePoster: "Hapus gambar 1",
      confirmRemove: "Hapus gambar",
    },
    en: {
      save: "Save",
      publish: "Publish",
      deleteDraft: "Delete draft",
      confirmDelete: "Delete draft",
      takeDown: "Take down",
      confirmTakeDown: "Take down repost",
      removePoster: "Delete image 1",
      confirmRemove: "Delete image",
    },
  };
  const refused = (code: string) => () =>
    refusalResponse({ code, message: "Kalimat dari server." });

  // A publish saves first, so the save answers before the refused request does.
  const publishAgainst = async (language: AppLanguage, code: string) => {
    fetchMock.mockReset();
    fetchMock
      .mockResolvedValueOnce(savedResponse())
      .mockImplementation(async () => refused(code)());
    renderForm({ language, status: "draft" });
    press(NAMES[language].publish);
  };

  const deleteAgainst = async (language: AppLanguage, code: string) => {
    fetchMock.mockImplementation(async () => refused(code)());
    renderForm({ language, status: "draft" });
    pressInBar(NAMES[language].deleteDraft);
    pressInDialog(NAMES[language].confirmDelete);
  };

  const takeDownAgainst = async (language: AppLanguage, code: string) => {
    fetchMock.mockImplementation(async () => refused(code)());
    renderForm({ language, status: "published", poster: POSTER });
    press(NAMES[language].takeDown);
    pressInDialog(NAMES[language].confirmTakeDown);
  };

  const shownByForm = async (sentence: string) => {
    await waitFor(() =>
      expect(document.getElementById("repost-form-refusal")?.textContent).toContain(sentence),
    );
  };

  it.each([
    ["id", "Kalimat dari server."],
    ["en", "Only a draft can be published."],
  ] as const)("says why a repost cannot be published in %s", async (language, sentence) => {
    await publishAgainst(language, "repost_not_draft");

    await shownByForm(sentence);
  });

  it.each([
    ["id", "Kalimat dari server."],
    ["en", "Only a draft can be deleted."],
  ] as const)("says why a draft cannot be deleted in %s", async (language, sentence) => {
    await deleteAgainst(language, "repost_not_draft");

    expect(await dialog().findByText(sentence)).toBeTruthy();
  });

  it.each([
    ["id", "Kalimat dari server."],
    ["en", "Only a live repost can be taken down."],
  ] as const)("says why a repost cannot be taken down in %s", async (language, sentence) => {
    await takeDownAgainst(language, "repost_not_published");

    expect(await dialog().findByText(sentence)).toBeTruthy();
  });

  it.each([
    ["id", "Kalimat dari server."],
    ["en", "You cannot post in the name of this institution."],
  ] as const)("says why a save cannot post as an institution in %s", async (language, sentence) => {
    fetchMock.mockImplementation(async () => refused("repost_post_as_refused")());
    renderForm({ language, poster: POSTER });

    press(NAMES[language].save);

    await shownByForm(sentence);
  });

  it.each([
    ["id", "Kalimat dari server."],
    ["en", "You cannot post in the name of this institution."],
  ] as const)(
    "says why a publish cannot post as an institution in %s",
    async (language, sentence) => {
      await publishAgainst(language, "repost_post_as_refused");

      await shownByForm(sentence);
    },
  );

  it.each([
    ["id", "Kalimat dari server."],
    ["en", "Could not delete the draft. Try again."],
  ] as const)(
    "keeps a delete refused without a sentence general in %s",
    async (language, sentence) => {
      await deleteAgainst(language, "repost_unknown");

      expect(await dialog().findByText(sentence)).toBeTruthy();
    },
  );

  it.each([
    ["id", "Kalimat dari server."],
    ["en", "The image was not found."],
  ] as const)("says why a poster cannot be removed in %s", async (language, sentence) => {
    fetchMock.mockImplementation(async () => refused("repost_image_not_found")());
    render(
      <LanguageProvider language={language}>
        <UIPrimitivesProvider>
          <CompetitionImageSection
            competitionId="repost-1"
            createCompetitionId={async () => "repost-1"}
            apiBasePath={STAFF_PATH}
            heading="Poster"
            helpText="Poster"
            initialImages={[{ id: "image-1", previewUrl: "https://r2.test/poster.png" }]}
            expectedUserId={null}
          />
        </UIPrimitivesProvider>
      </LanguageProvider>,
    );

    press(NAMES[language].removePoster);
    pressInDialog(NAMES[language].confirmRemove);

    expect(await dialog().findByText(sentence)).toBeTruthy();
  });
});

describe("an action refused because the institution is suspended", () => {
  // The answer a repost route gives for the code.
  const suspendedAnswer = () =>
    toRepostErrorResponse(
      new RepostError(
        "repost_institution_suspended",
        409,
        "Institusi ini sedang ditangguhkan oleh tim Lombakita. Repost tidak dapat diubah.",
      ),
    );

  const chooseFile = (accept: string, file: File) => {
    const input = document.querySelector<HTMLInputElement>(
      `input[type="file"][accept*="${accept}"]`,
    );
    fireEvent.change(input!, { target: { files: [file] } });
  };

  const LANGUAGES = [
    {
      language: "id",
      sentence: "Institusi ini sedang ditangguhkan oleh tim Lombakita. Repost tidak dapat diubah.",
      save: "Simpan",
      guidebook: "Berkas",
      fill: "Isian AI",
      caption: /^Keterangan postingan/,
      read: "Baca postingan",
    },
    {
      language: "en",
      sentence:
        "This institution is suspended by the Lombakita team. The repost cannot be changed.",
      save: "Save",
      guidebook: "File",
      fill: "AI Fill",
      caption: /^Post caption/,
      read: "Read post",
    },
  ] as const;

  type Words = (typeof LANGUAGES)[number];

  const ACTIONS: [string, (words: Words) => void][] = [
    ["save", (words) => press(words.save)],
    ["image", () => chooseFile("image/png", new File(["x"], "poster.png", { type: "image/png" }))],
    [
      "guidebook",
      () => chooseFile(".pdf", new File(["x"], "panduan.pdf", { type: "application/pdf" })),
    ],
    [
      "reading",
      (words) => {
        press(words.fill);
        fireEvent.change(screen.getByLabelText(words.caption), { target: { value: "Lomba Uji" } });
        press(words.read);
      },
    ],
  ];

  const CASES = LANGUAGES.flatMap((words) =>
    ACTIONS.map(([name, act]) => [words.language, name, words, act] as const),
  );

  it.each(CASES)("says so in %s for a refused %s", async (language, _name, words, act) => {
    fetchMock.mockImplementation(async () => suspendedAnswer());
    renderForm({ language, status: "draft", poster: POSTER });

    act(words);

    expect(await screen.findByText(words.sentence)).toBeTruthy();
  });

  it.each(LANGUAGES)(
    "says so once in $language, as the warning and after a refused save as the refusal",
    async (words) => {
      const { language, sentence, save } = words;
      fetchMock.mockImplementation(async () => suspendedAnswer());
      renderForm({ language, status: "draft", poster: POSTER, isWorkspaceSuspended: true });
      const shownTones = () =>
        screen
          .getAllByText(sentence)
          .map((found) => found.closest(".feedback")?.getAttribute("data-tone"));
      expect(shownTones()).toEqual(["warning"]);

      press(save);

      await waitFor(() => expect(shownTones()).toEqual(["error"]));
    },
  );
});
