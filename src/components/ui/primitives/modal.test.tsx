// @vitest-environment jsdom

import { useEffect, useState } from "react";
import { render, screen, act, waitFor, fireEvent } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { SelectField } from "@/components/ui/select-field";
import { MAIN_CONTENT_ID } from "../main-content-id";
import {
  ModalProvider,
  useModal,
  useModalMainActionDisabled,
  useModalTask,
  type ModalConfig,
} from "./modal-context";
import { Modal } from "./modal";

// Renders the provider + the Modal surface, and exposes openModal to the test via a trigger button
// so focus restoration has a real trigger to return to.
function Harness({
  onReady,
}: {
  onReady: (open: ReturnType<typeof useModal>["openModal"]) => void;
}) {
  const { openModal } = useModal();
  return (
    <button type="button" data-testid="trigger" onClick={() => onReady(openModal)}>
      Open
    </button>
  );
}

function renderModal(): { openModal: ReturnType<typeof useModal>["openModal"] } {
  let captured: ReturnType<typeof useModal>["openModal"] | null = null;
  render(
    <ModalProvider>
      <Harness onReady={(open) => (captured = open)} />
      <Modal />
    </ModalProvider>,
  );
  // Click the trigger so it is the element focus should return to on close.
  const trigger = screen.getByTestId("trigger");
  act(() => trigger.focus());
  act(() => trigger.click());
  return { openModal: captured! };
}

const press = (key: string, init: KeyboardEventInit = {}) =>
  act(() => {
    document.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, ...init }));
  });

// Outside act, React schedules its work the way it does in a browser.
const withoutActEnvironment = async (run: () => Promise<void>) => {
  const environment = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean };
  const previous = environment.IS_REACT_ACT_ENVIRONMENT;
  environment.IS_REACT_ACT_ENVIRONMENT = false;
  try {
    await run();
  } finally {
    environment.IS_REACT_ACT_ENVIRONMENT = previous;
  }
};

const dispatchKeydown = (target: EventTarget, key: string) => {
  const event = new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true });
  target.dispatchEvent(event);
  return event;
};

// Opens a pop-up as an answer of the server does. The observer's callback runs after the task that
// put the pop-up in the page and before any later one, so a key press can land there.
const openFromServerAnswer = (open: () => void, onFirstSight: (dialog: HTMLElement) => void) =>
  new Promise<void>((resolve) => {
    const observer = new MutationObserver(() => {
      const dialog = screen.queryByRole("dialog");
      if (!dialog) return;
      observer.disconnect();
      onFirstSight(dialog);
      resolve();
    });
    observer.observe(document.body, { childList: true });
    void Promise.resolve().then(open);
  });

describe("Modal — accessibility", () => {
  it("moves focus into the dialog when it opens", () => {
    const { openModal } = renderModal();
    act(() =>
      openModal({
        title: "Konfirmasi",
        body: "Body",
        actions: [{ label: "Mengerti", variant: "primary" }],
      }),
    );

    const dialog = screen.getByRole("dialog");
    expect(dialog.contains(document.activeElement)).toBe(true);
  });

  it("closes on Escape when it has no actions of its own", () => {
    const { openModal } = renderModal();
    act(() => openModal({ title: "Konfirmasi", body: "Body", actions: [] }));
    expect(screen.queryByRole("dialog")).not.toBeNull();

    press("Escape");
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("has no close button on any pop-up", () => {
    const { openModal } = renderModal();
    act(() =>
      openModal({
        title: "Konfirmasi",
        body: "Body",
        actions: [{ label: "Batal" }, { label: "Lanjut", variant: "primary" }],
      }),
    );

    expect(screen.queryByRole("button", { name: "Tutup" })).toBeNull();
  });

  it("uses role alertdialog for a destructive confirm and dialog otherwise", () => {
    const { openModal } = renderModal();
    act(() => openModal({ title: "Hapus?", body: "Body", alert: true, actions: [] }));
    expect(screen.queryByRole("alertdialog")).not.toBeNull();

    act(() => openModal({ title: "Info", body: "Body", actions: [] }));
    expect(screen.queryByRole("dialog")).not.toBeNull();
    expect(screen.queryByRole("alertdialog")).toBeNull();
  });

  it("points aria-labelledby at the title and aria-describedby at the body", () => {
    const { openModal } = renderModal();
    act(() => openModal({ title: "Judul", body: "Isi pop-up", actions: [] }));

    const dialog = screen.getByRole("dialog");
    const title = document.getElementById(dialog.getAttribute("aria-labelledby")!);
    const body = document.getElementById(dialog.getAttribute("aria-describedby")!);
    expect(title?.textContent).toBe("Judul");
    expect(body?.textContent).toBe("Isi pop-up");
  });

  it("makes the page behind inert while open and restores it on close", () => {
    const { openModal } = renderModal();
    const pageRoot = screen.getByTestId("trigger").parentElement!;
    expect(pageRoot.hasAttribute("inert")).toBe(false);

    act(() => openModal({ title: "Konfirmasi", body: "Body", actions: [] }));
    const dialogRoot = screen.getByRole("dialog").closest(".modal-backdrop")!;
    expect(pageRoot.hasAttribute("inert")).toBe(true);
    expect(dialogRoot.hasAttribute("inert")).toBe(false);
    expect(document.body.style.overflow).toBe("hidden");

    press("Escape");
    expect(pageRoot.hasAttribute("inert")).toBe(false);
    expect(document.body.style.overflow).not.toBe("hidden");
  });

  it("restores focus to the trigger when the dialog closes", () => {
    const { openModal } = renderModal();
    const trigger = screen.getByTestId("trigger");

    act(() => openModal({ title: "Konfirmasi", body: "Body", actions: [] }));
    expect(document.activeElement).not.toBe(trigger);

    press("Escape");
    expect(document.activeElement).toBe(trigger);
  });

  it("wraps focus from the last focusable back to the first on Tab", () => {
    const { openModal } = renderModal();
    act(() =>
      openModal({
        title: "Konfirmasi",
        body: "Body",
        actions: [
          { label: "Batal", onClick: () => {} },
          { label: "Lanjut", onClick: () => {} },
        ],
      }),
    );

    const dialog = screen.getByRole("dialog");
    const focusables = dialog.querySelectorAll<HTMLElement>("button");
    const last = focusables[focusables.length - 1]!;
    act(() => last.focus());
    expect(document.activeElement).toBe(last);

    press("Tab");
    // Focus wrapped back inside the dialog rather than escaping to the page.
    expect(dialog.contains(document.activeElement)).toBe(true);
    expect(document.activeElement).toBe(focusables[0]);
  });
});

describe("Modal — footer, focus and waiting", () => {
  it("starts focus on the safe choice of a destructive confirm", () => {
    const { openModal } = renderModal();
    act(() =>
      openModal({
        title: "Hapus?",
        body: "Body",
        alert: true,
        actions: [{ label: "Batal" }, { label: "Hapus", variant: "primary" }],
      }),
    );

    expect(document.activeElement?.textContent).toBe("Batal");
  });

  it("starts focus on the only button of an information pop-up that reports a failure", () => {
    const { openModal } = renderModal();
    act(() =>
      openModal({
        title: "Gagal",
        body: "Body",
        alert: true,
        actions: [{ label: "Mengerti", variant: "primary" }],
      }),
    );

    expect(screen.queryByRole("alertdialog")).not.toBeNull();
    expect(document.activeElement?.textContent).toBe("Mengerti");
  });

  it("starts focus on the main action of a positive confirm and of an information pop-up", () => {
    const { openModal } = renderModal();
    act(() =>
      openModal({
        title: "Terima?",
        body: "Body",
        actions: [{ label: "Batal" }, { label: "Terima", variant: "primary" }],
      }),
    );
    expect(document.activeElement?.textContent).toBe("Terima");

    act(() =>
      openModal({
        title: "Info",
        body: "Body",
        actions: [{ label: "Mengerti", variant: "primary" }],
      }),
    );
    expect(document.activeElement?.textContent).toBe("Mengerti");
  });

  it("lets a pop-up choose the safe choice for focus even when it is a positive confirm", () => {
    const { openModal } = renderModal();
    act(() =>
      openModal({
        title: "Verifikasi?",
        body: "Body",
        initialFocus: "safe",
        actions: [{ label: "Batal" }, { label: "Verifikasi", variant: "primary" }],
      }),
    );

    expect(document.activeElement?.textContent).toBe("Batal");
  });

  it("puts the safe choice before the main action in one row", () => {
    const { openModal } = renderModal();
    act(() =>
      openModal({
        title: "Hapus?",
        body: "Body",
        actions: [{ label: "Hapus", variant: "primary" }, { label: "Batal" }],
      }),
    );

    const labels = Array.from(
      screen.getByRole("dialog").querySelectorAll(".modal-footer button"),
    ).map((button) => button.textContent);
    expect(labels).toEqual(["Batal", "Hapus"]);
    expect(
      screen.getByRole("dialog").querySelector(".modal-footer")?.getAttribute("data-layout"),
    ).toBe("row");
  });

  it("draws a link action as an anchor that takes the focus and closes the pop-up", () => {
    const { openModal } = renderModal();
    act(() =>
      openModal({
        title: "Cara mendaftar",
        body: "Body",
        actions: [
          { label: "Batal" },
          { label: "Buka postingan", variant: "primary", href: "https://lomba.example/daftar" },
        ],
      }),
    );

    const link = screen.getByRole("link", { name: "Buka postingan" });
    expect(link.getAttribute("href")).toBe("https://lomba.example/daftar");
    expect(link.getAttribute("target")).toBe("_blank");
    expect(link.getAttribute("rel")).toBe("noopener noreferrer");
    expect(link.getAttribute("data-variant")).toBe("primary");
    expect(document.activeElement).toBe(link);

    act(() => link.click());

    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("stacks a main action and two safe choices with the main action first", () => {
    const { openModal } = renderModal();
    act(() =>
      openModal({
        title: "Tim belum lengkap",
        body: "Body",
        actions: [
          { label: "Simpan dan keluar", variant: "primary" },
          { label: "Tetap di sini" },
          { label: "Keluar tanpa menyimpan" },
        ],
      }),
    );

    const footer = screen.getByRole("dialog").querySelector(".modal-footer")!;
    expect(footer.getAttribute("data-layout")).toBe("stack");
    const labels = Array.from(footer.querySelectorAll("button")).map((b) => b.textContent);
    expect(labels).toEqual(["Simpan dan keluar", "Tetap di sini", "Keluar tanpa menyimpan"]);
  });

  it("does the first safe choice on Escape and closes", () => {
    const { openModal } = renderModal();
    const stay = vi.fn();
    const leave = vi.fn();
    act(() =>
      openModal({
        title: "Tim belum lengkap",
        body: "Body",
        actions: [
          { label: "Simpan dan keluar", variant: "primary" },
          { label: "Tetap di sini", onClick: stay },
          { label: "Keluar tanpa menyimpan", onClick: leave },
        ],
      }),
    );

    press("Escape");

    expect(stay).toHaveBeenCalledOnce();
    expect(leave).not.toHaveBeenCalled();
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("treats the one button of an information pop-up as the way out for Escape", async () => {
    const { openModal } = renderModal();
    const understood = vi.fn();
    act(() =>
      openModal({
        title: "Info",
        body: "Body",
        actions: [{ label: "Mengerti", variant: "primary", onClick: understood }],
      }),
    );

    press("Escape");

    expect(understood).toHaveBeenCalledOnce();
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });

  it("does the safe choice on a tap outside a confirm but not outside a pop-up with a field", () => {
    const { openModal } = renderModal();
    act(() => openModal({ title: "Hapus?", body: "Body", actions: [{ label: "Batal" }] }));
    act(() => {
      (screen.getByRole("dialog").parentElement as HTMLElement).click();
    });
    expect(screen.queryByRole("dialog")).toBeNull();

    act(() =>
      openModal({ title: "Formulir", body: "Body", wide: true, actions: [{ label: "Batal" }] }),
    );
    act(() => {
      (screen.getByRole("dialog").parentElement as HTMLElement).click();
    });
    expect(screen.queryByRole("dialog")).not.toBeNull();
  });

  it("submits the form from the footer: the main button carries type submit and the form id", () => {
    const { openModal } = renderModal();
    act(() =>
      openModal({
        title: "Formulir",
        body: <form id="alasan-form" />,
        wide: true,
        formId: "alasan-form",
        actions: [{ label: "Batal" }, { label: "Kirim", variant: "primary" }],
      }),
    );

    const main = screen.getByRole("button", { name: "Kirim" });
    expect(main.getAttribute("type")).toBe("submit");
    expect(main.getAttribute("form")).toBe("alasan-form");
    expect((main as HTMLButtonElement).disabled).toBe(false);
  });

  it("stays open while the main action runs, shows it is busy and ignores Escape", async () => {
    const { openModal } = renderModal();
    let finish: () => void = () => {};
    const task = vi.fn(() => new Promise<void>((resolve) => (finish = resolve)));
    act(() =>
      openModal({
        title: "Hapus?",
        body: "Body",
        actions: [{ label: "Batal" }, { label: "Hapus", variant: "primary", onClick: task }],
      }),
    );

    act(() => {
      screen.getByRole("button", { name: "Hapus" }).click();
    });

    const main = screen.getByRole("button", { name: "Hapus" });
    expect(main.getAttribute("aria-busy")).toBe("true");
    expect(screen.getByRole("button", { name: "Batal" }).getAttribute("aria-disabled")).toBe(
      "true",
    );

    press("Escape");
    expect(screen.queryByRole("dialog")).not.toBeNull();

    await act(async () => finish());
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("shows a failure inside the pop-up as an alert and lets the main action try again", async () => {
    const { openModal } = renderModal();
    const task = vi
      .fn<() => Promise<{ ok: true } | { ok: false; message: string }>>()
      .mockResolvedValueOnce({ ok: false, message: "Koneksi terputus." })
      .mockResolvedValueOnce({ ok: true });
    act(() =>
      openModal({
        title: "Verifikasi?",
        body: "Body",
        actions: [{ label: "Batal" }, { label: "Verifikasi", variant: "primary", onClick: task }],
      }),
    );

    await act(async () => {
      screen.getByRole("button", { name: "Verifikasi" }).click();
    });

    expect(screen.getByRole("alert").textContent).toContain("Koneksi terputus.");
    expect(screen.queryByRole("dialog")).not.toBeNull();

    await act(async () => {
      screen.getByRole("button", { name: "Verifikasi" }).click();
    });

    expect(task).toHaveBeenCalledTimes(2);
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("keeps focus on the main button while its action runs and after it fails", async () => {
    const { openModal } = renderModal();
    let finish: (outcome: { ok: false; message: string }) => void = () => {};
    const task = vi.fn(
      () => new Promise<{ ok: false; message: string }>((resolve) => (finish = resolve)),
    );
    act(() =>
      openModal({
        title: "Verifikasi?",
        body: "Body",
        actions: [{ label: "Batal" }, { label: "Verifikasi", variant: "primary", onClick: task }],
      }),
    );
    const main = screen.getByRole("button", { name: "Verifikasi" }) as HTMLButtonElement;
    act(() => main.focus());

    act(() => main.click());

    expect(document.activeElement).toBe(main);
    expect(main.disabled).toBe(false);
    expect(main.getAttribute("aria-disabled")).toBe("true");
    expect(main.getAttribute("aria-busy")).toBe("true");

    act(() => main.click());
    expect(task).toHaveBeenCalledOnce();

    await act(async () => finish({ ok: false, message: "Koneksi terputus." }));

    expect(document.activeElement).toBe(main);
    expect(main.getAttribute("aria-disabled")).toBeNull();
    expect(main.getAttribute("aria-busy")).toBeNull();
  });

  it("keeps the main button off while the form says so, and a new pop-up starts with it on", () => {
    function ConfirmForm({ ready }: { ready: boolean }) {
      const setMainActionDisabled = useModalMainActionDisabled();
      useEffect(() => {
        setMainActionDisabled(!ready);
      }, [ready, setMainActionDisabled]);
      return <form id="konfirmasi-form" />;
    }
    const formPopUp = (ready: boolean): ModalConfig => ({
      title: "Konfirmasi",
      body: <ConfirmForm ready={ready} />,
      wide: true,
      formId: "konfirmasi-form",
      actions: [{ label: "Batal" }, { label: "Hapus", variant: "primary" }],
    });
    const { openModal } = renderModal();

    act(() => openModal(formPopUp(false)));
    const offWhileNotReady = (screen.getByRole("button", { name: "Hapus" }) as HTMLButtonElement)
      .disabled;
    fireEvent.click(screen.getByRole("button", { name: "Batal" }));
    act(() =>
      openModal({
        title: "Informasi",
        body: "Body",
        actions: [{ label: "Mengerti", variant: "primary" }],
      }),
    );
    const offInNextPopUp = (screen.getByRole("button", { name: "Mengerti" }) as HTMLButtonElement)
      .disabled;

    expect({ offWhileNotReady, offInNextPopUp }).toEqual({
      offWhileNotReady: true,
      offInNextPopUp: false,
    });
  });

  it("ignores a second press of the submit button while the form's task runs", async () => {
    let finish: () => void = () => {};
    const task = vi.fn(() => new Promise<void>((resolve) => (finish = resolve)));
    const submitted = vi.fn();
    function TaskForm() {
      const runTask = useModalTask();
      return (
        <form
          id="alasan-form"
          onSubmit={(event) => {
            event.preventDefault();
            submitted();
            void runTask(task);
          }}
        />
      );
    }
    const { openModal } = renderModal();
    act(() =>
      openModal({
        title: "Formulir",
        body: <TaskForm />,
        wide: true,
        formId: "alasan-form",
        actions: [{ label: "Batal" }, { label: "Kirim", variant: "primary" }],
      }),
    );
    const main = screen.getByRole("button", { name: "Kirim" });

    const firstPressWasAllowed = fireEvent.click(main);
    const secondPressWasAllowed = fireEvent.click(main);

    expect(firstPressWasAllowed).toBe(true);
    expect(secondPressWasAllowed).toBe(false);
    expect(submitted).toHaveBeenCalledOnce();
    expect(task).toHaveBeenCalledOnce();

    await act(async () => finish());
  });

  const openGuidelinePopUp = (stay: () => void) => {
    const { openModal } = renderModal();
    act(() =>
      openModal({
        title: "Pilih pedoman",
        body: (
          <SelectField
            label="Pedoman"
            options={[
              { value: "satu", label: "Satu" },
              { value: "dua", label: "Dua" },
            ]}
            value=""
            onChange={() => {}}
          />
        ),
        actions: [
          { label: "Batal", onClick: stay },
          { label: "Simpan", variant: "primary" },
        ],
      }),
    );
  };

  it("keeps the pop-up open when Escape closes a list open inside it", () => {
    const stay = vi.fn();
    openGuidelinePopUp(stay);

    fireEvent.click(screen.getByRole("combobox", { name: "Pedoman" }));
    fireEvent.keyDown(screen.getByRole("option", { name: "Satu" }), { key: "Escape" });

    expect(screen.queryByRole("listbox")).toBeNull();
    expect(screen.getByRole("dialog")).toBeTruthy();
    expect(stay).not.toHaveBeenCalled();
  });

  it("does the safe choice when Escape is pressed with no list open", () => {
    const stay = vi.fn();
    openGuidelinePopUp(stay);
    fireEvent.click(screen.getByRole("combobox", { name: "Pedoman" }));
    fireEvent.keyDown(screen.getByRole("option", { name: "Satu" }), { key: "Escape" });

    fireEvent.keyDown(screen.getByRole("combobox", { name: "Pedoman" }), { key: "Escape" });

    expect(stay).toHaveBeenCalledOnce();
    expect(screen.queryByRole("dialog")).toBeNull();
  });
});

describe("Modal — keys pressed as a pop-up opens", () => {
  const confirmation = (stay: () => void): ModalConfig => ({
    title: "Hapus?",
    body: "Body",
    actions: [
      { label: "Batal", onClick: stay },
      { label: "Hapus", variant: "primary" },
    ],
  });

  it("does the safe choice on an Escape pressed the moment the pop-up is in the page", async () => {
    const { openModal } = renderModal();
    const stay = vi.fn();

    await withoutActEnvironment(async () => {
      await openFromServerAnswer(
        () => openModal(confirmation(stay)),
        () => dispatchKeydown(document, "Escape"),
      );
      await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    });

    expect(stay).toHaveBeenCalledOnce();
  });

  it("keeps a Tab pressed the moment the pop-up is in the page inside it", async () => {
    const { openModal } = renderModal();
    let tabWasPrevented = false;
    let focusWasInside = false;

    await withoutActEnvironment(() =>
      openFromServerAnswer(
        () => openModal(confirmation(() => {})),
        (dialog) => {
          const tab = dispatchKeydown(document, "Tab");
          tabWasPrevented = tab.defaultPrevented;
          focusWasInside = dialog.contains(document.activeElement);
        },
      ),
    );

    expect({ tabWasPrevented, focusWasInside }).toEqual({
      tabWasPrevented: true,
      focusWasInside: true,
    });
  });
});

// jsdom has no inert: this refuses focus inside an inert subtree the way a browser does, so a
// test can tell whether focus was restored before or after the page behind became reachable again.
const withBrowserLikeInertFocus = (run: () => void) => {
  const originalFocus = HTMLElement.prototype.focus;
  const focusSpy = vi.spyOn(HTMLElement.prototype, "focus").mockImplementation(function (
    this: HTMLElement,
    options?: FocusOptions,
  ) {
    if (this.closest("[inert]")) return;
    originalFocus.call(this, options);
  });
  try {
    run();
  } finally {
    focusSpy.mockRestore();
  }
};

type TriggerFate = "removed" | "disabled";

function ClosingChangesTrigger({ fate }: { fate: TriggerFate }) {
  const { openModal } = useModal();
  const [triggerState, setTriggerState] = useState<"ready" | TriggerFate>("ready");
  return (
    <div id={MAIN_CONTENT_ID} tabIndex={-1} data-testid="page-main">
      {triggerState === "removed" ? null : (
        <button
          type="button"
          data-testid="changing-trigger"
          disabled={triggerState === "disabled"}
          onClick={() =>
            openModal({
              title: "Konfirmasi",
              body: "Body",
              actions: [{ label: "Batal" }],
              onClose: () => setTriggerState(fate),
            })
          }
        >
          Buka
        </button>
      )}
    </div>
  );
}

describe("Modal — focus after closing", () => {
  it("returns focus to the trigger only after the page behind is no longer inert", () => {
    withBrowserLikeInertFocus(() => {
      const { openModal } = renderModal();
      const trigger = screen.getByTestId("trigger");

      act(() => openModal({ title: "Konfirmasi", body: "Body", actions: [{ label: "Batal" }] }));
      expect(trigger.closest("[inert]")).not.toBeNull();

      press("Escape");

      expect(trigger.closest("[inert]")).toBeNull();
      expect(document.activeElement).toBe(trigger);
    });
  });

  it.each<TriggerFate>(["removed", "disabled"])(
    "moves focus to the element the skip link lands on when the trigger is %s by the time the pop-up closes",
    (fate) => {
      withBrowserLikeInertFocus(() => {
        render(
          <ModalProvider>
            <ClosingChangesTrigger fate={fate} />
            <Modal />
          </ModalProvider>,
        );
        const main = screen.getByTestId("page-main");
        const trigger = screen.getByTestId("changing-trigger");
        act(() => trigger.focus());
        act(() => trigger.click());

        press("Escape");

        expect(main.closest("[inert]")).toBeNull();
        expect(document.activeElement).toBe(main);
      });
    },
  );
});

describe("Modal — full height", () => {
  it("shows the body as the whole pop-up, named by the title, with no header or footer of its own", () => {
    const { openModal } = renderModal();
    act(() =>
      openModal({
        title: "Filter",
        fullHeight: true,
        actions: [],
        body: <button type="button">Isi sendiri</button>,
      }),
    );

    const dialog = screen.getByRole("dialog", { name: "Filter" });
    expect(dialog.getAttribute("data-height")).toBe("full");
    expect(dialog.hasAttribute("aria-labelledby")).toBe(false);
    expect(dialog.querySelector(".modal-title")).toBeNull();
    expect(dialog.querySelector(".modal-body")).toBeNull();
    expect(dialog.querySelector(".modal-footer")).toBeNull();
    expect(screen.getByRole("button", { name: "Isi sendiri" })).toBeTruthy();
  });

  it("still closes on Escape and returns focus to the trigger", () => {
    const { openModal } = renderModal();
    const trigger = screen.getByTestId("trigger");
    act(() => openModal({ title: "Filter", fullHeight: true, actions: [], body: <p>Isi</p> }));

    press("Escape");

    expect(screen.queryByRole("dialog")).toBeNull();
    expect(document.activeElement).toBe(trigger);
  });

  it("asks for a text title, because the title is the only name the dialog has", () => {
    // @ts-expect-error a full height pop-up has no heading of its own, so its title must be a string
    const fullHeightWithMarkup: ModalConfig = {
      title: <strong>Filter</strong>,
      fullHeight: true,
      actions: [],
      body: null,
    };
    const ordinaryWithMarkup: ModalConfig = {
      title: <strong>Konfirmasi</strong>,
      actions: [],
      body: null,
    };

    expect(fullHeightWithMarkup.fullHeight).toBe(true);
    expect(ordinaryWithMarkup.fullHeight).toBeUndefined();
  });

  it("marks a drawer pop-up on the dialog and its backdrop, and leaves a plain full-height one unmarked", () => {
    const { openModal } = renderModal();
    act(() =>
      openModal({ title: "Filter", fullHeight: true, drawer: true, actions: [], body: <p>Isi</p> }),
    );

    const drawerDialog = screen.getByRole("dialog", { name: "Filter" });
    expect(drawerDialog.getAttribute("data-side")).toBe("end");
    expect(drawerDialog.getAttribute("data-height")).toBe("full");
    expect(drawerDialog.parentElement?.getAttribute("data-side")).toBe("end");

    act(() => openModal({ title: "Filter", fullHeight: true, actions: [], body: <p>Isi</p> }));

    const plainDialog = screen.getByRole("dialog", { name: "Filter" });
    expect(plainDialog.hasAttribute("data-side")).toBe(false);
    expect(plainDialog.parentElement?.hasAttribute("data-side")).toBe(false);
  });

  it("only offers the drawer to a full-height pop-up", () => {
    const ordinaryWithDrawer: ModalConfig = {
      title: "Konfirmasi",
      fullHeight: false,
      // @ts-expect-error `drawer` belongs to the full-height pop-up, and an ordinary one has no such edge
      drawer: true,
      actions: [],
      body: null,
    };

    expect(ordinaryWithDrawer.title).toBe("Konfirmasi");
  });

  it("leaves an ordinary pop-up without the full height marks", () => {
    const { openModal } = renderModal();
    act(() => openModal({ title: "Konfirmasi", body: "Body", actions: [] }));

    const dialog = screen.getByRole("dialog");
    expect(dialog.hasAttribute("data-height")).toBe(false);
    expect(dialog.hasAttribute("aria-label")).toBe(false);
    expect(dialog.getAttribute("aria-labelledby")).toBeTruthy();
    expect(dialog.querySelector(".modal-title")).not.toBeNull();
  });
});

describe("Modal — destructive main action", () => {
  it("puts data-tone=danger on the main button of an action with the danger tone", () => {
    const { openModal } = renderModal();
    act(() =>
      openModal({
        title: "Hapus draf lomba ini?",
        body: "Body",
        actions: [{ label: "Batal" }, { label: "Hapus", variant: "primary", tone: "danger" }],
      }),
    );

    const mainButton = screen.getByRole("button", { name: "Hapus" });
    expect(mainButton.getAttribute("data-tone")).toBe("danger");
  });

  it("puts no data-tone on the main button of an action without a tone", () => {
    const { openModal } = renderModal();
    act(() =>
      openModal({
        title: "Simpan perubahan?",
        body: "Body",
        actions: [{ label: "Batal" }, { label: "Simpan", variant: "primary" }],
      }),
    );

    const mainButton = screen.getByRole("button", { name: "Simpan" });
    expect(mainButton.hasAttribute("data-tone")).toBe(false);
  });

  it("puts data-tone=danger on the submit button of a form pop-up with the danger tone", () => {
    const { openModal } = renderModal();
    act(() =>
      openModal({
        title: "Hapus peserta?",
        body: <form id="hapus-form" />,
        formId: "hapus-form",
        actions: [{ label: "Batal" }, { label: "Hapus", variant: "primary", tone: "danger" }],
      }),
    );

    const submitButton = screen.getByRole("button", { name: "Hapus" });
    expect(submitButton.getAttribute("data-tone")).toBe("danger");
  });
});
