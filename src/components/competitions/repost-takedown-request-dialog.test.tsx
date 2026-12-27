// @vitest-environment jsdom

// The takedown request dialog of a repost page, rendered inside the real UIPrimitivesProvider so the
// pop-up and the toast are the real ones. fetch is the only stub.

import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { LanguageProvider } from "@/components/language/language-context";
import { UIPrimitivesProvider } from "@/components/ui/primitives";
import { SESSION_USER_HEADER } from "@/lib/session/session-fetch";
import { RepostTakedownRequestButton } from "./repost-takedown-request-dialog";

const REQUEST_URL = "/api/v1/reposts/comp_1/takedown-requests";
const SENT_MESSAGE = "Permintaan terkirim. Tim Lombakita akan memeriksa dan membalas lewat email.";
const RATE_LIMITED_MESSAGE = "Terlalu banyak permintaan. Coba lagi nanti.";
const CONTACT_MISSING_MESSAGE = "Pilih kontak yang ingin dihapus.";
const WHOLE_LISTING_LABEL = "Turunkan seluruh repost";
const OWN_CONTACT_LABEL = "Hapus kontak saya saja";
const EMAIL_TYPED = "  Panitia@Contoh.test ";
const EMAIL_TRIMMED = "Panitia@Contoh.test";
const REASON_TYPED = "  Saya penyelenggara dan ingin lomba ini diturunkan.  ";
const REASON_TRIMMED = "Saya penyelenggara dan ingin lomba ini diturunkan.";

const CONTACTS = [
  { id: "contact_1", name: "Sari Panitia", roleLabel: "Humas" },
  { id: "contact_2", name: "Budi Panitia", roleLabel: null },
];

type SentRequest = { url: string; method: string; headers: Record<string, string>; body: unknown };

const sent: SentRequest[] = [];
let answer: () => Response | Promise<Response> = () => jsonResponse({ id: "request_1" }, 201);

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

const mockFetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
  const rawBody = typeof init?.body === "string" ? init.body : null;
  sent.push({
    url: String(input),
    method: init?.method ?? "GET",
    headers: (init?.headers ?? {}) as Record<string, string>,
    body: rawBody === null ? null : JSON.parse(rawBody),
  });
  return answer();
});

vi.stubGlobal("fetch", mockFetch);

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  sent.length = 0;
  answer = () => jsonResponse({ id: "request_1" }, 201);
});

// jsdom does no layout, so it has no scrollIntoView, and focusFirstInvalidField scrolls the field into view.
beforeAll(() => {
  if (!Element.prototype.scrollIntoView) {
    Element.prototype.scrollIntoView = () => {};
  }
});

const openDialog = (contacts = CONTACTS): HTMLElement => {
  render(
    <UIPrimitivesProvider>
      <RepostTakedownRequestButton competitionId="comp_1" contacts={contacts} />
    </UIPrimitivesProvider>,
  );
  fireEvent.click(screen.getByRole("button", { name: "Minta penurunan" }));
  return screen.getByRole("dialog");
};

const fillEmailAndReason = (dialog: HTMLElement) => {
  fireEvent.change(within(dialog).getByLabelText(/^Email Anda/), {
    target: { value: EMAIL_TYPED },
  });
  fireEvent.change(within(dialog).getByLabelText(/^Alasan/), { target: { value: REASON_TYPED } });
};

const send = (dialog: HTMLElement) => {
  fireEvent.click(within(dialog).getByRole("button", { name: "Kirim permintaan" }));
};

describe("the takedown request dialog", () => {
  it("renders the email, the reason and the two choices", () => {
    const dialog = openDialog();

    expect(within(dialog).getByRole("heading", { name: "Minta penurunan" })).toBeTruthy();
    expect(within(dialog).getByLabelText(/^Email Anda/)).toBeTruthy();
    expect(within(dialog).getByLabelText(/^Alasan/)).toBeTruthy();
    expect(within(dialog).getByRole("radio", { name: WHOLE_LISTING_LABEL })).toBeTruthy();
    expect(within(dialog).getByRole("radio", { name: OWN_CONTACT_LABEL })).toBeTruthy();
    expect(within(dialog).getByRole("button", { name: "Batal" })).toBeTruthy();
    expect(within(dialog).getByRole("button", { name: "Kirim permintaan" })).toBeTruthy();
  });

  it("disables Hapus kontak saya saja when the repost lists no contact", () => {
    const dialog = openDialog([]);

    const ownContact = within(dialog).getByRole("radio", { name: OWN_CONTACT_LABEL });
    expect((ownContact as HTMLButtonElement).disabled).toBe(true);
    expect(
      (within(dialog).getByRole("radio", { name: WHOLE_LISTING_LABEL }) as HTMLButtonElement)
        .disabled,
    ).toBe(false);
  });

  it("lists the contacts by name and role once Hapus kontak saya saja is chosen", () => {
    const dialog = openDialog();

    expect(within(dialog).queryByRole("radio", { name: /Sari Panitia/ })).toBeNull();
    fireEvent.click(within(dialog).getByRole("radio", { name: OWN_CONTACT_LABEL }));

    expect(within(dialog).getByRole("radio", { name: "Sari Panitia Humas" })).toBeTruthy();
    expect(within(dialog).getByRole("radio", { name: "Budi Panitia" })).toBeTruthy();
  });

  it("requires a contact when Hapus kontak saya saja is chosen and sends nothing", async () => {
    const dialog = openDialog();
    fillEmailAndReason(dialog);
    fireEvent.click(within(dialog).getByRole("radio", { name: OWN_CONTACT_LABEL }));

    send(dialog);

    expect(await within(dialog).findByText(CONTACT_MISSING_MESSAGE)).toBeTruthy();
    expect(sent).toHaveLength(0);
  });

  it("posts the body with plain fetch and no expected user header", async () => {
    const dialog = openDialog();
    fillEmailAndReason(dialog);
    fireEvent.click(within(dialog).getByRole("radio", { name: OWN_CONTACT_LABEL }));
    fireEvent.click(within(dialog).getByRole("radio", { name: "Budi Panitia" }));

    send(dialog);

    await waitFor(() => expect(sent).toHaveLength(1));
    const [request] = sent;
    expect(request?.url).toBe(REQUEST_URL);
    expect(request?.method).toBe("POST");
    expect(request?.headers[SESSION_USER_HEADER]).toBeUndefined();
    expect(request?.body).toEqual({
      requesterEmail: EMAIL_TRIMMED,
      reason: REASON_TRIMMED,
      scope: "own_contact_only",
      contactId: "contact_2",
    });
  });

  it("sends no contact for the whole listing", async () => {
    const dialog = openDialog();
    fillEmailAndReason(dialog);
    fireEvent.click(within(dialog).getByRole("radio", { name: OWN_CONTACT_LABEL }));
    fireEvent.click(within(dialog).getByRole("radio", { name: "Budi Panitia" }));
    fireEvent.click(within(dialog).getByRole("radio", { name: WHOLE_LISTING_LABEL }));

    send(dialog);

    await waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0]?.body).toEqual({
      requesterEmail: EMAIL_TRIMMED,
      reason: REASON_TRIMMED,
      scope: "whole_listing",
      contactId: null,
    });
  });

  it("closes and shows the confirmation text on 201", async () => {
    const dialog = openDialog();
    fillEmailAndReason(dialog);
    fireEvent.click(within(dialog).getByRole("radio", { name: WHOLE_LISTING_LABEL }));

    send(dialog);

    expect(await screen.findByText(SENT_MESSAGE)).toBeTruthy();
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });

  it("shows the bound text inside the dialog on 429", async () => {
    answer = () =>
      jsonResponse({ error: { code: "rate_limited", message: "Terlalu banyak percobaan." } }, 429);
    const dialog = openDialog();
    fillEmailAndReason(dialog);
    fireEvent.click(within(dialog).getByRole("radio", { name: WHOLE_LISTING_LABEL }));

    send(dialog);

    expect(await within(dialog).findByText(RATE_LIMITED_MESSAGE)).toBeTruthy();
    expect(screen.getByRole("dialog")).toBeTruthy();
  });
});

describe("the takedown dialog in English", () => {
  it("names the dialog, both choices and the send button", () => {
    render(
      <LanguageProvider language="en">
        <UIPrimitivesProvider>
          <RepostTakedownRequestButton competitionId="comp_1" contacts={CONTACTS} />
        </UIPrimitivesProvider>
      </LanguageProvider>,
    );

    fireEvent.click(screen.getByRole("button", { name: "Request takedown" }));

    const dialog = screen.getByRole("dialog", { name: "Request takedown" });
    expect(within(dialog).getByRole("radio", { name: "Take down the whole repost" })).toBeTruthy();
    expect(
      within(dialog).getByRole("radio", { name: "Remove only my contact details" }),
    ).toBeTruthy();
    expect(within(dialog).getByRole("button", { name: "Send request" })).toBeTruthy();
  });
});

describe("the failures of a takedown request in English", () => {
  const sendInEnglish = (): HTMLElement => {
    render(
      <LanguageProvider language="en">
        <UIPrimitivesProvider>
          <RepostTakedownRequestButton competitionId="comp_1" contacts={CONTACTS} />
        </UIPrimitivesProvider>
      </LanguageProvider>,
    );
    fireEvent.click(screen.getByRole("button", { name: "Request takedown" }));
    const dialog = screen.getByRole("dialog", { name: "Request takedown" });
    fireEvent.change(within(dialog).getByLabelText(/^Your email/), {
      target: { value: EMAIL_TYPED },
    });
    fireEvent.change(within(dialog).getByLabelText(/^Reason/), {
      target: { value: REASON_TYPED },
    });
    fireEvent.click(within(dialog).getByRole("radio", { name: "Take down the whole repost" }));
    fireEvent.click(within(dialog).getByRole("button", { name: "Send request" }));
    return dialog;
  };

  it("says a refusal that any route can send", async () => {
    answer = () => jsonResponse({ error: { code: "forbidden" } }, 403);

    const dialog = sendInEnglish();

    expect(await within(dialog).findByText("You do not have access to this action.")).toBeTruthy();
  });

  it("says that the request was not sent", async () => {
    answer = () => Promise.reject(new TypeError("network down"));

    const dialog = sendInEnglish();

    expect(
      await within(dialog).findByText(
        "Could not send the request because of a connection problem.",
      ),
    ).toBeTruthy();
  });
});
