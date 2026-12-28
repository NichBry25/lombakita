import Link from "next/link";
import { addressInLanguage } from "@/lib/language/english-address";
import { COMPANY } from "@/config/company";

export function AboutInEnglish() {
  return (
    <main>
      <section className="brand-band document-hero">
        <div className="content-shell document-hero-inner">
          <h1>About Lombakita</h1>
          <p>
            Lombakita is a platform for finding and registering for competitions in Indonesia.
            Organizers publish their competitions here, and candidates register without leaving the
            site.
          </p>
        </div>
      </section>

      <div className="page-shell document-page">
        <section className="stack-md document-clause">
          <h2 className="section-title">Our service</h2>
          <p>
            For candidates: browse competitions by category, organizer and deadline, save the ones
            you like, then register right from the competition page, as an individual or a team.
          </p>
          <p>
            For organizers: create an institution, publish competitions, and manage registrants and
            their results. Lombakita does not judge participants and takes no part in deciding the
            winners.
          </p>
        </section>

        <section className="stack-md document-clause">
          <h2 className="section-title">How to register for a competition</h2>
          <ol className="document-list prose-list">
            <li>Open the competition page and read its requirements.</li>
            <li>Sign in, or create an account.</li>
            <li>Press &quot;Register&quot;, then register as an individual or create a team.</li>
            <li>A registration confirmation is sent to your email.</li>
          </ol>
        </section>

        <section className="stack-md document-clause">
          <h2 className="section-title">How to publish a competition</h2>
          <ol className="document-list prose-list">
            <li>
              With the same account, press Open an institution or open the Organizer Dashboard, then
              create an institution.
            </li>
            <li>Create a competition draft, fill in its details, then press Publish.</li>
            <li>
              The first competition of an account that is not trusted yet is checked by staff before
              it goes live. Confirm an organization email so that it goes live right away.
            </li>
          </ol>
          <p>
            The full guide is on the <Link href={addressInLanguage("en", "/panduan")}>Guide</Link>{" "}
            page.
          </p>
        </section>

        <section className="stack-md document-clause">
          <h2 className="section-title">Fees and payment</h2>
          <p>
            A competition can be free or charge a registration fee. If it charges a fee, the
            organizer sets that fee and it is shown on the competition page before you register.
          </p>
          <p>
            You pay the organizer directly, not Lombakita. For now payment is by manual transfer or
            QRIS, with a proof of payment that the organizer checks. Lombakita does not hold, keep
            or pass on registration money, and charges participants no fee. Online payment through a
            licensed payment provider is planned.
          </p>
          <p>
            For organizers: when turning on paid registration, the organizer sees the details of the
            Lombakita service fee that applies and must agree to it.
          </p>
        </section>

        <section className="stack-md document-clause">
          <h2 className="section-title">Cancellation and refunds</h2>
          <p>
            A registration fee that has been paid is not refunded just because the participant asks
            for it. The full terms on the cancellation of a competition by its organizer and on
            refunds are in the{" "}
            <Link href={addressInLanguage("en", "/syarat-ketentuan")}>Terms &amp; Conditions</Link>,
            sections 5 to 7.
          </p>
        </section>

        <section className="stack-md document-clause">
          <h2 className="section-title">Help</h2>
          <p>
            Questions about the fee amount, proof of payment, schedule, judging and results of a
            competition are answered by the organizer of that competition.
          </p>
          <p>
            Have a question? Contact us at{" "}
            <a href={`mailto:${COMPANY.supportEmail}`}>{COMPANY.supportEmail}</a>.
          </p>
        </section>
      </div>
    </main>
  );
}
