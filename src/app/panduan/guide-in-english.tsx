import Link from "next/link";
import { CompetitionGuidelinesList } from "@/components/competitions/competition-guidelines-list";
import { COMPANY } from "@/config/company";
import { addressInLanguage } from "@/lib/language/english-address";
import { wordsIn } from "@/lib/language/words";
import { COMPETITION_GUIDELINE_WORDS } from "@/lib/language/words/competition-guideline-words";

export function GuideInEnglish() {
  const { intro: guidelinesIntro } = wordsIn(COMPETITION_GUIDELINE_WORDS, "en");

  return (
    <main>
      <section className="brand-band document-hero">
        <div className="content-shell document-hero-inner">
          <h1>Lombakita Guide</h1>
          <p>
            How Lombakita works for participants and organizers, from creating an account to the end
            of a competition.
          </p>
        </div>
      </section>

      <div className="page-shell document-page document-page-divided">
        <nav className="stack-md document-clause" aria-labelledby="isi">
          <h2 id="isi" className="section-title">
            In this guide
          </h2>
          <ol className="document-list prose-list">
            <li>
              <a href="#langkah-pertama">First steps</a>
            </li>
            <li>
              <a href="#peserta">For participants</a>
            </li>
            <li>
              <a href="#penyelenggara">Becoming an organizer</a>
            </li>
            <li>
              <a href="#tepercaya">Trusted status and the staff check</a>
            </li>
            <li>
              <a href="#ruang-kerja">Institutions</a>
            </li>
            <li>
              <a href="#centang">The institution checkmark</a>
            </li>
            <li>
              <a href="#pedoman">Competition guidelines</a>
            </li>
            <li>
              <a href="#laporan">Reporting a competition</a>
            </li>
            <li>
              <a href="#pemeriksaan">While staff check a competition</a>
            </li>
            <li>
              <a href="#bantuan">Help</a>
            </li>
          </ol>
        </nav>

        <section className="stack-md document-clause">
          <h2 id="langkah-pertama" className="section-title">
            First steps
          </h2>
          <h3>For participants</h3>
          <ol className="document-list prose-list">
            <li>
              Create an account with an email or a Google account, then fill in your full name,
              phone number, current status and date of birth.
            </li>
            <li>
              Find competitions on the Competitions page and save the ones you are interested in.
            </li>
            <li>
              Read the requirements and the fee on the competition page, then press{" "}
              <strong>Register</strong> and sign up as an individual or a team.
            </li>
            <li>
              For a paid competition, transfer the fee to the organizer&apos;s bank account, then
              upload your proof of transfer.
            </li>
            <li>
              Send the documents and the submission the organizer asks for, then follow the results
              on your dashboard.
            </li>
          </ol>
          <h3>For organizers</h3>
          <ol className="document-list prose-list">
            <li>Use the same account to open an organizer institution.</li>
            <li>Confirm your organization email if you have one. You may skip this step.</li>
            <li>Create an institution.</li>
            <li>
              Create a competition draft in five steps, then press <strong>Publish</strong>.
            </li>
            <li>
              If your account is not trusted yet, Lombakita staff check your first competition. This
              is expected to be done within 24 hours on working days.
            </li>
            <li>
              For a paid competition, get the <a href="#centang">institution checkmark</a> first.
            </li>
          </ol>
        </section>

        <section className="stack-md document-clause">
          <h2 id="peserta" className="section-title">
            For participants
          </h2>
          <ul className="document-list bullet-list">
            <li>
              Find competitions on the Competitions page, filter them by topic, organizer and
              deadline, then save the ones you are interested in so they are easy to find again.
            </li>
            <li>
              You can register as an individual or as a team, as the organizer allows. For a team,
              the captain creates the team, invites the members, then registers the team. The
              captain can hand the captain role to a team member until registration closes. That
              member becomes captain after accepting the offer in the inbox.
            </li>
            <li>
              For a paid competition, transfer the fee directly to the organizer&apos;s bank account
              or pay by QRIS, then upload the proof of transfer on the registration page. The
              organizer checks that proof, not Lombakita. Lombakita does not hold registration
              money.
            </li>
            <li>
              For a team, the fee is paid once for the whole team. Any team member can send the
              proof of transfer, and every member can see who sent it.
            </li>
            <li>
              Every payment has a time limit. The time limit does not run while your proof of
              transfer is being checked. If your proof is rejected or voided, the earlier time limit
              is replaced by a new one of 24 hours, but never past the start of the event. If the
              time limit passes without an accepted payment, the registration is canceled
              automatically.
            </li>
            <li>
              Read the full payment terms in the{" "}
              <Link href={addressInLanguage("en", "/syarat-ketentuan#biaya-pendaftaran")}>
                Terms &amp; Conditions, sections 5 to 7
              </Link>
              .
            </li>
            <li>
              You can cancel your own registration if the organizer allows it, until the cutoff the
              organizer sets, a number of days before the event. Once you have sent your proof of
              transfer, you cannot cancel a paid registration yourself.
            </li>
            <li>
              The organizer can ask for supporting documents, as the competition requires. Document
              uploads close when the event starts.
            </li>
            <li>
              Upload your submission on the registration page. You can replace it until the
              submission deadline. The submission that is there at that moment is the one that is
              judged, and every upload is confirmed in the inbox and by email.
            </li>
            <li>
              If the organizer sets a minimum number of participants, the competition is only
              confirmed to run if that number is reached when registration closes. Registrations
              that are not paid by their payment deadline do not count. After registration closes,
              you cannot cancel a registration yourself.
            </li>
            <li>
              The organizer can remove a participant until the event starts, with a reason that is
              shown to you. A removed participant cannot register for that competition again.
            </li>
            <li>
              Announced competition results appear on the Candidate Dashboard. News about your
              registration is sent to your inbox and your email.
            </li>
            <li>Confirmed participants can leave a review after the results are announced.</li>
          </ul>
        </section>

        <section className="stack-md document-clause">
          <h2 id="penyelenggara" className="section-title">
            Becoming an organizer
          </h2>
          <ul className="document-list bullet-list">
            <li>One account is enough to both take part in and organize competitions.</li>
            <li>
              To start organizing competitions, open an institution from your account. Your name and
              phone number are taken from your account, so you are only asked for an Organization
              email, and you may skip this step.
            </li>
            <li>
              If you fill in an Organization email, we send a 6-digit code to that address. The code
              is valid for 10 minutes. Enter the code to confirm your address.
            </li>
            <li>
              Choose 1 to 5 topics for every competition. The first topic is shown as the main
              label.
            </li>
            <li>
              You can list the documents you need from participants in the Participants step. A
              document you have already requested from participants cannot be changed or removed.
              From the close of registration until the event starts, you cannot ask for a new
              document, but participants can still upload the documents requested before
              registration closed.
            </li>
            <li>
              You can remove a participant with a reason until the event starts, and undo the
              removal within 24 hours while registration is still open.
            </li>
            <li>The registration closing date of a published competition cannot be moved later.</li>
          </ul>
        </section>

        <section className="stack-md document-clause">
          <h2 id="tepercaya" className="section-title">
            Trusted status and the staff check
          </h2>
          <p>
            A competition from a trusted organizer goes live as soon as it is published. Your
            account is trusted right away if it meets one of the following:
          </p>
          <ol className="document-list prose-list">
            <li>You confirm an organization email on an organization domain.</li>
            <li>Your account email is confirmed and is on an organization domain.</li>
            <li>
              Your institution gets a <a href="#centang">checkmark</a> through social media or
              documents.
            </li>
          </ol>
          <ul className="document-list bullet-list">
            <li>
              If your organization email or account email uses a free service such as Gmail, Yahoo
              or Outlook, or a disposable email, Lombakita staff check your first competition by
              hand.
            </li>
            <li>One organization email can be used for one account only.</li>
            <li>
              While your account is not trusted yet, a competition you publish is sent to Lombakita
              staff to be checked first.
            </li>
            <li>
              Staff check your first competition together with your name and phone number. This is
              expected to be done within 24 hours on working days.
            </li>
            <li>If it is approved, the competition goes live and your account becomes trusted.</li>
            <li>
              If it is turned down, staff name the competition guidelines that are not met yet, with
              their notes. Fix the draft, then send it again.
            </li>
            <li>
              A member of an institution whose owner is trusted can publish competitions in that
              institution right away. A member with the staff role can also publish paid
              competitions.
            </li>
            <li>
              Lombakita staff can withdraw trusted status, with a recorded reason. Competitions that
              are already live stay live and you can still run them, including checking proofs of
              transfer, sending announcements and entering results. Their title, description,
              prizes, fee and schedule can no longer be changed, and your next competition is
              checked by staff first.
            </li>
            <li>
              A new account with the same email or phone number is still checked by staff before its
              competition goes live.
            </li>
            <li>
              An objection to the withdrawal can be sent to{" "}
              <a href={`mailto:${COMPANY.supportEmail}`}>{COMPANY.supportEmail}</a>.
            </li>
          </ul>
        </section>

        <section className="stack-md document-clause">
          <h2 id="ruang-kerja" className="section-title">
            Institutions
          </h2>
          <ul className="document-list bullet-list">
            <li>
              Competitions are published through an institution, and every institution works the
              same way.
            </li>
            <li>One account can own at most 3 institutions.</li>
            <li>An institution owner can invite other owners, staff and members.</li>
            <li>
              Every institution that is not suspended has a public page that can appear in search
              engines.
            </li>
            <li>
              Before your account is deleted, an institution that still has other members must first
              be handed over to another owner. An institution that only you manage is anonymized,
              and its competitions are kept as a record without being shown to the public.
            </li>
          </ul>
        </section>

        <section className="stack-md document-clause">
          <h2 id="centang" className="section-title">
            The institution checkmark
          </h2>
          <p>
            The checkmark shows that the institution really belongs to the organization whose name
            it uses. A free competition can go live without a checkmark, while a paid competition
            needs one. A checkmark is obtained in one of these ways:
          </p>
          <ol className="document-list prose-list">
            <li>
              Organization email: the checkmark is given right away if the domain of the
              owner&apos;s organization email is the same as the domain of the institution&apos;s
              official website.
            </li>
            <li>
              Social media: put a link to your institution&apos;s page on Lombakita in the bio of
              the organization&apos;s official social media account (Instagram, TikTok, X, Facebook,
              LinkedIn, YouTube or Threads), or on a link page such as Linktree or lynk.id that is
              listed in that bio. A link to the Lombakita home page does not count. Staff check it.
              This is expected to be done within 24 hours on working days.
            </li>
            <li>Documents: upload organization documents for staff to check.</li>
          </ol>
          <ul className="document-list bullet-list">
            <li>
              Changing the website or the name of an institution with a checkmark removes its
              checkmark until the institution passes the check again. You are told before the change
              is saved.
            </li>
            <li>
              For a checkmark through an organization email, staff can check the institution&apos;s
              name before its first paid competition goes live, when there is a report, or when
              there is a complaint from the organization whose name is used.
            </li>
            <li>
              Staff can then ask for proof of the name, to be sent within 28 days. A reminder is
              sent 7 days before the deadline. If no proof is sent, the checkmark is removed
              automatically on day 29.
            </li>
            <li>A complaint from the rightful owner of the name lets staff act sooner.</li>
          </ul>
        </section>

        <section className="stack-md document-clause">
          <h2 id="pedoman" className="section-title">
            Competition guidelines
          </h2>
          <p>{guidelinesIntro}</p>
          <CompetitionGuidelinesList language="en" />
        </section>

        <section className="stack-md document-clause">
          <h2 id="laporan" className="section-title">
            Reporting a competition
          </h2>
          <ul className="document-list bullet-list">
            <li>
              A signed-in account can press <strong>Report</strong> on the competition page, once
              for each competition.
            </li>
            <li>
              Choose the reason Fraud, False information, Inappropriate content or Other. The reason
              Other must come with a note.
            </li>
            <li>
              Reports are read by Lombakita staff, and the organizer is not told who reported.
            </li>
            <li>Staff close the report or freeze the competition to check it.</li>
          </ul>
        </section>

        <section className="stack-md document-clause">
          <h2 id="pemeriksaan" className="section-title">
            While staff check a competition
          </h2>
          <p>
            Staff can freeze a competition that is suspected of breaking the competition guidelines.
            During the check:
          </p>
          <ul className="document-list bullet-list">
            <li>
              Visitors can still open the competition page, with the notice Under review. The
              competition does not appear in the list or in search, and new registrations are closed
              for now.
            </li>
            <li>
              Participants stay registered and are asked not to transfer money yet. Uploads of
              documents and submissions are paused, but files already sent stay stored. The
              cancellation cutoff before the event does not apply during the check.
            </li>
            <li>
              The organizer can only view data and verify or reject proofs of transfer that were
              already sent.
            </li>
          </ul>
          <p>After the check:</p>
          <ul className="document-list bullet-list">
            <li>
              Staff aim to decide within 7 days: to lift the freeze, or to cancel the competition
              for fraud.
            </li>
            <li>If the freeze is lifted, the competition returns to how it was right away.</li>
            <li>
              If a date passed during the check, the competition stays published but does not appear
              in the list and takes no new registrations until the organizer updates the schedule
              and then presses <strong>Show again</strong>.
            </li>
            <li>
              A payment time limit that is running is extended by the number of days of the freeze,
              but never past the start of the event. If the event has already started when the
              freeze is lifted, a paid registration without a verified payment and without a proof
              waiting for a check is canceled automatically.
            </li>
            <li>
              If fraud is proven, staff cancel the competition. All registrations are canceled,
              teams are dissolved, the organizing institution is suspended, and other running
              competitions of that institution are frozen too.
            </li>
            <li>
              The competition page then states that the competition was canceled by Lombakita for
              breaking the competition guidelines.
            </li>
            <li>
              Money that was already transferred is with the organizer, not with Lombakita.
              Participants who have paid should keep their proof of transfer, report the transfer to
              their own bank, and contact Lombakita staff through the Contact page if they need
              help.
            </li>
            <li>
              If an institution is suspended, its running competitions are frozen too. The 7-day
              target does not apply, and staff lift the freeze of each competition one by one after
              the institution is restored.
            </li>
          </ul>
        </section>

        <section className="stack-md document-clause">
          <h2 id="bantuan" className="section-title">
            Help
          </h2>
          <ul className="document-list bullet-list">
            <li>
              Questions about a competition, such as its schedule, fee, judging or results, are
              answered by its organizer through the contact on the competition page.
            </li>
            <li>
              For questions to Lombakita, send an email to{" "}
              <a href={`mailto:${COMPANY.supportEmail}`}>{COMPANY.supportEmail}</a> or open the{" "}
              <Link href={addressInLanguage("en", "/kontak")}>Contact</Link> page.
            </li>
            <li>
              The full rules are in the{" "}
              <Link href={addressInLanguage("en", "/syarat-ketentuan")}>
                Terms &amp; Conditions
              </Link>{" "}
              and the{" "}
              <Link href={addressInLanguage("en", "/kebijakan-privasi")}>Privacy Policy</Link>.
            </li>
          </ul>
        </section>
      </div>
    </main>
  );
}
