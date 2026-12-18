import type { ReactNode } from "react";
import { Icon, type IconName } from "./icon";

type StepCardProps = {
  // The place of this card among the steps of its page, counted from 1. Absent for a card that is
  // no step, such as the participant group link: it has no number mark.
  step?: number;
  title: string;
  headingId: string;
  description?: ReactNode;
  // A status pill at the end of the heading row.
  status?: ReactNode;
  children?: ReactNode;
  // The bar under the body: a note about the step or the step's action.
  footer?: ReactNode;
  // danger fills the bar with the soft error tone, for a warning the step stops on.
  footerTone?: "neutral" | "danger";
};

/** Kartu langkah: one numbered step of a page, a body and an optional bar under it. */
export function StepCard({
  step,
  title,
  headingId,
  description,
  status: statusSlot,
  children,
  footer,
  footerTone = "neutral",
}: StepCardProps) {
  return (
    <section className="ui-card step-card" aria-labelledby={headingId}>
      <div className="step-card-body">
        <header className="step-card-header" data-numbered={step === undefined ? "false" : "true"}>
          {step === undefined ? null : (
            <span className="step-card-number data-text" aria-hidden="true">
              {step}
            </span>
          )}
          <div className="step-card-heading">
            <h2 id={headingId}>{title}</h2>
            {description ? <p className="step-card-description">{description}</p> : null}
          </div>
          {statusSlot ? <div className="step-card-status">{statusSlot}</div> : null}
        </header>
        {children ? <div className="step-card-content">{children}</div> : null}
      </div>
      {footer ? (
        <div className="step-card-footer" data-tone={footerTone}>
          {footer}
        </div>
      ) : null}
    </section>
  );
}

/** One line of a step card's bar: an icon and a sentence. */
export function StepCardNote({ icon, children }: { icon: IconName; children: ReactNode }) {
  return (
    <p className="step-card-note">
      <Icon name={icon} size="sm" aria-hidden="true" />
      <span>{children}</span>
    </p>
  );
}
