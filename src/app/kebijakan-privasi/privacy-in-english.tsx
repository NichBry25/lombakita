import Link from "next/link";
import { COMPANY, LEGAL_DOCUMENT } from "@/config/company";
import { formatWib } from "@/lib/dates/date-format";
import { addressInLanguage } from "@/lib/language/english-address";

/**
 * Carries the Indonesian document of `privacy-in-indonesian.tsx` sentence by sentence. A change of
 * one is a change of both.
 */
export function PrivacyInEnglish() {
  return (
    <main>
      <section className="brand-band document-hero">
        <div className="content-shell document-hero-inner">
          <h1>Privacy Policy</h1>
          <p>
            This page explains the data we keep, why we keep it, how long it is kept and who
            receives it.
          </p>
          <p className="document-meta">
            <span>Version {LEGAL_DOCUMENT.version}</span>
            <span>In effect since {formatWib(LEGAL_DOCUMENT.effectiveDate, "longDate", "en")}</span>
            <span>Updated {formatWib(LEGAL_DOCUMENT.updatedDate, "longDate", "en")}</span>
          </p>
        </div>
      </section>

      <div className="page-shell document-page document-page-divided">
        <nav className="stack-md document-clause" aria-labelledby="isi-kebijakan">
          <h2 id="isi-kebijakan" className="section-title">
            In this policy
          </h2>
          <ol className="document-list prose-list">
            <li>
              <a href="#pengelola-data">Who manages your data</a>
            </li>
            <li>
              <a href="#data-akun">Account data</a>
            </li>
            <li>
              <a href="#data-profil">Profile data</a>
            </li>
            <li>
              <a href="#berkas-diunggah">Files you upload</a>
            </li>
            <li>
              <a href="#lama-penyimpanan-data">How long data is kept</a>
            </li>
            <li>
              <a href="#penerima-data">Others who receive data</a>
            </li>
            <li>
              <a href="#sesi-masuk">Sign-in session</a>
            </li>
            <li>
              <a href="#analitik-pelacakan">Analytics and tracking</a>
            </li>
            <li>
              <a href="#hak-anda">Your rights</a>
            </li>
            <li>
              <a href="#kontak-penyelenggara">Organizer contacts on a competition page</a>
            </li>
            <li>
              <a href="#data-penyelenggara-pemeriksaan-centang">
                Organizer data, checks and the checkmark
              </a>
            </li>
            <li>
              <a href="#laporan-pemeriksaan-kompetisi">Reports and competition checks</a>
            </li>
            <li>
              <a href="#info-lomba-pihak-lain">Competition information from others</a>
            </li>
            <li>
              <a href="#catatan-dan-data-lain">Records and other data we keep</a>
            </li>
            <li>
              <a href="#perubahan-kebijakan">Changes to this policy</a>
            </li>
          </ol>
        </nav>

        <section className="stack-md document-clause">
          <h2 id="pengelola-data" className="section-title">
            1. Who manages your data
          </h2>
          <p>
            The data on this service is managed by the Lombakita team. For questions about your
            personal data, contact{" "}
            <a href={`mailto:${COMPANY.supportEmail}`}>{COMPANY.supportEmail}</a>.
          </p>
        </section>

        <section className="stack-md document-clause">
          <h2 id="data-akun" className="section-title">
            2. Account data
          </h2>
          <p>For each account we keep:</p>
          <ul className="document-list bullet-list">
            <li>the email address and whether it is verified,</li>
            <li>the name and the username,</li>
            <li>the language of the account, Indonesian or English,</li>
            <li>the photo from your Google account, if you signed up with Google,</li>
            <li>the identifier of the linked Google account, if you sign in with Google,</li>
            <li>
              the codes for confirming an email address, setting a new password and accepting an
              invitation, in a scrambled form,
            </li>
            <li>
              for staff accounts, the data for two-step verification in an encrypted form and the
              recovery codes in a scrambled form,
            </li>
            <li>
              the account role, the account status and the time when the candidate role and the
              organizer role were verified,
            </li>
            <li>
              the verification level and the trusted status of an organizer account, and the time it
              was removed if staff ever removed that status,
            </li>
            <li>the suspension status and its reason, if our team ever suspended your account,</li>
            <li>the time when the account was created and updated.</li>
          </ul>
          <p>
            The password is stored in a scrambled form and cannot be read back by anyone, including
            us.
          </p>
          <p>
            If you connect an app, we keep the name of the app, its permission, the time you signed
            in, the time it was connected and the time it was last used. The codes and tokens of the
            app are stored as hashes.
          </p>
        </section>

        <section className="stack-md document-clause">
          <h2 id="data-profil" className="section-title">
            3. Profile data
          </h2>
          <p>
            When signing up, each account fills in a full name, a phone number, a current status and
            a date of birth. When you start to organize a competition, that name and mobile number
            are also used as your organizer details.
          </p>
          <p>
            Your public profile can hold a display name, a phone number, a profile photo, a cover, a
            summary, a location and a CV. You can also add experience, education, skills,
            certifications and social media links. You fill in all of these yourself, and you can
            change or empty them on the profile page.
          </p>
          <p>
            A CV you upload is shown on your public profile unless you hide it. When you upload a
            CV, a program on the Lombakita server reads its text to fill in your profile.
          </p>
        </section>

        <section className="stack-md document-clause">
          <h2 id="berkas-diunggah" className="section-title">
            4. Files you upload
          </h2>
          <p>
            Files are stored in the object storage service Cloudflare R2 and cannot be opened
            through a permanent public link. When a file has to be shown, the system makes a
            temporary link that is valid for a short time. The kinds of files we keep:
          </p>
          <ul className="document-list bullet-list">
            <li>profile photos, profile covers and CVs,</li>
            <li>the certification files on your profile,</li>
            <li>institution logos and covers, for organizer accounts,</li>
            <li>bank QRIS images uploaded by an organizer,</li>
            <li>the submissions that participants hand in for a competition,</li>
            <li>documents an organizer asks for in a competition,</li>
            <li>institution verification documents and organizer verification documents,</li>
            <li>the guidebooks in competition information you share,</li>
            <li>proofs of transfer, including ones you sent earlier.</li>
          </ul>
        </section>

        <section className="stack-md document-clause">
          <h2 id="lama-penyimpanan-data" className="section-title">
            5. How long data is kept
          </h2>
          <p>
            <strong>Deleted automatically.</strong> A scheduled task runs regularly and deletes:
          </p>
          <ul className="document-list bullet-list">
            <li>
              documents an organizer asked for in a competition, 90 days after the competition ends,
            </li>
            <li>
              the email address in a request to take down competition information, 30 days after the
              request is decided,
            </li>
            <li>
              proofs of transfer that were uploaded but not sent, 7 days after the upload. Those
              uploaded before 18 January 2027 are kept,
            </li>
            <li>
              documents for the claim of a listing that were uploaded but not attached, 7 days after
              the upload. Those uploaded before 4 January 2027 are kept until the account of the
              uploader is deleted,
            </li>
            <li>
              the permission of a connected app, at the latest 121 days after that app was last
              used, or after it was connected if it was never used, and the records of its use, 90
              days after the use.
            </li>
          </ul>
          <p>
            <strong>Not deleted automatically.</strong> There is no automatic deletion task for the
            files below, so they are kept until they are deleted on request:
          </p>
          <ul className="document-list bullet-list">
            <li>
              the submissions of participants that exist when the submission deadline passes,
              because they are the basis for the judging and the results of the competition,
            </li>
            <li>profile photos, profile covers, CVs and certification files,</li>
            <li>organizer verification documents.</li>
          </ul>
          <p>
            <strong>Institution files.</strong> The logo, the cover, the bank QRIS image and the
            verification documents of an institution belong to that institution and not to one
            account. They are kept as long as the institution exists. If an institution is managed
            by one account only and that account is deleted, these files are deleted with the data
            of that account. In that case, a bank QRIS image is kept only if a payment record refers
            to it without a complete bank name, account number and account holder name.
          </p>
          <p>
            Proofs of transfer are kept as financial records for as long as they are needed for
            bookkeeping and for settling payment disputes, including proofs of transfer from earlier
            attempts. This refers to proofs of transfer that have been sent.
          </p>
          <p>
            <strong>Records of removed participants.</strong> If an organizer removes you from a
            competition, we keep a record of that removal: your name at that time, the organizer who
            removed you, the reason and the time. This record is kept without a time limit and can
            be read by the Lombakita team. If your account is deleted, your name in that record is
            replaced with a note that the account has been deleted.
          </p>
          <p>
            <strong>Count of contact lists.</strong> We count how often a list of committee contacts
            is asked for through Claude for your account, because the limit is 50 a day. The count
            does not name the competitions and lasts 24 hours.
          </p>
          <p>
            <strong>Count of posters.</strong> We also count how often a poster of competition
            information is asked for through Claude for your account, because the limit is 50 a day.
            The count does not name the competitions and lasts 24 hours.
          </p>
          <p>
            <strong>Backups.</strong> Our database keeps a history of changes for 6 hours so that
            the service can be restored after a mistake or a failure. Data that has been deleted can
            remain in that history until that time has passed. We do not use this history for any
            other purpose.
          </p>
          <p>
            Account and profile data are kept as long as your account exists. To ask for the
            deletion of certain data or files, contact{" "}
            <a href={`mailto:${COMPANY.supportEmail}`}>{COMPANY.supportEmail}</a>.
          </p>
        </section>

        <section className="stack-md document-clause">
          <h2 id="penerima-data" className="section-title">
            6. Others who receive data
          </h2>
          <p>
            We do not sell your data. The service providers below process your data, only to run
            Lombakita:
          </p>
          <ul className="document-list bullet-list">
            <li>Neon, the database where account and profile data are stored,</li>
            <li>Vercel, where this web app runs,</li>
            <li>Railway, where background processes such as sending email run,</li>
            <li>Cloudflare R2, where files are stored,</li>
            <li>
              Resend, which sends the emails of this service and receives the address they go to,
            </li>
            <li>
              Meilisearch, the search engine, which holds competition data that is already public,
            </li>
            <li>Redis, for the queue of jobs and for limiting the rate of requests,</li>
            <li>Sentry, which receives technical error reports when a system error occurs,</li>
            <li>
              Anthropic, which reads the caption, the poster images, the documents and the website
              pages of competition information when you use the AI Fill button,
            </li>
            <li>
              Anthropic, if you connect Claude to your account. What Claude reads with your
              permission is sent to Anthropic. This is the description, how to register, the
              registration link, the committee contacts and the posters of competition information,
              and, if you are an organizer, the competitions you manage and, for each of them, the
              names of participants and teams, team sizes, the time and status of registrations, and
              the status of submissions and files. If you allow it, the data on your saved
              competitions and registrations is sent too, as described below this list,
            </li>
            <li>
              Google, if you choose to sign in with a Google account. In that case we receive from
              Google your name, your email address, whether your email is verified, your photo and
              the identifier of your account, plus tokens, which we do not store.
            </li>
          </ul>
          <p>
            If you give permission for it, Claude can also create and change competition drafts in
            the institutions you manage. Claude cannot publish a competition. What Claude writes is
            stored in that draft.
          </p>
          <p>
            If you let Claude see your saved competitions and registrations, Claude can read the
            competitions you saved and when you saved them, the competitions and branches you
            joined, the name of your team and whether you are its captain, the team invitations and
            offers to become captain you have not answered, the time and status of your
            registrations, why a registration ended, until when a registration can be cancelled, the
            names of the documents the organizer asks for, and the status and last dates of your
            submissions, documents and payments. That data is sent to Anthropic. Claude does not
            receive the content of files, payment amounts, bank account numbers, the reason written
            when a file or a payment is rejected, or the list of your team&apos;s members. This
            applies to every account, also to the account of a person under 18.
          </p>
          <p>
            If you give permission for it, Claude can also save competitions to your list of saved
            competitions and remove them from it. Claude then learns whether that competition was
            already in your list. For a competition Claude saved, you get the same reminders as when
            you save it yourself.
          </p>
          <p>
            In a team registration, the name of the member who sent the proof of transfer is shown
            to the other team members and to the organizer. Every team member can view, replace and
            delete the files of the team&apos;s documents. The name of the member who uploaded a
            document is shown to the organizer.
          </p>
          <p>
            If the organizer of a competition you joined connects Claude, Claude can read your name,
            or the name of your team and its number of members, the time and status of your
            registration, and the status of your submission and files in that competition, and they
            are sent to Anthropic.
          </p>
          <p>
            If you manage an institution and let Claude see the competitions you manage, the owners
            of each institution you manage, now or later, see on the team page that Claude is
            connected to your account. They do not see what Claude reads. The mark goes away when
            the connection ends, for example after 30 days without use.
          </p>
        </section>

        <section className="stack-md document-clause">
          <h2 id="sesi-masuk" className="section-title">
            7. Sign-in session
          </h2>
          <p>
            After you sign in, your session is kept in a cookie in your browser as a signed token.
            The token holds the account identifier, the role, the roles that are verified, the last
            active time, a mark that says whether you closed the offer of a second role and the time
            of two-step verification if your account uses it.
          </p>
          <p>
            A session is valid for one year and is renewed at most once a day when it is read. As
            long as you come back within that time, your session stays alive and you do not need to
            sign in again. You can end the session at any time by signing out.
          </p>
          <p>
            The apps you connect use a permission of their own, not your browser session. That
            permission ends when you disconnect the app, after 30 days without use or when you
            change your password. The records of use hold the feature that was used, the competition
            that was made, changed, saved or removed from your saved list through the app, its
            result and its time, not the content of your questions.
          </p>
        </section>

        <section className="stack-md document-clause">
          <h2 id="analitik-pelacakan" className="section-title">
            8. Analytics and tracking
          </h2>
          <p>
            None. Lombakita does not load analytics scripts or trackers from third parties on its
            public pages, and it does not set cookies for advertising or behavioral profiles.
            Besides the session cookie described in section 7, we use cookies that secure the
            sign-in process and a cookie that remembers your language for up to one year after your
            last visit. The language cookie is set when you choose a language, when you sign in or
            when you first open an English page. If you choose a language while you are signed in,
            your browser also keeps that choice together with your account identifier until the
            choice is saved on the account or you sign out. When you change between the light and
            the dark look, your browser keeps that choice until you clear its data. While a tab is
            open, your browser also remembers the address of the last competition list with its
            filters and the page you came from when you signed up with Google. These notes serve
            only how pages look and how you move between them.
          </p>
        </section>

        <section className="stack-md document-clause">
          <h2 id="hak-anda" className="section-title">
            9. Your rights
          </h2>
          <p>
            You can view and change most of your data yourself on the profile page. Deleting a file
            on the profile page removes it from your profile. The copy in our storage is deleted
            through a request to the address below.
          </p>
          <p>
            To ask for a copy of your data, to correct data that is wrong or to ask for the deletion
            of your account, contact{" "}
            <a href={`mailto:${COMPANY.supportEmail}`}>{COMPANY.supportEmail}</a> from the email
            address of your account, so that we can make sure the request comes from the owner of
            the account.
          </p>
          <p>
            If we delete your account, your name, email, profile and files are deleted, except the
            files named below, and the account can no longer be used to sign in. Records that also
            concern other people are kept, but without data that identifies you: competition
            registrations and results, team memberships, submissions uploaded by other team members,
            the competition information you shared together with its posters and guidebooks, reports
            you sent and security audit records. Financial records, including proofs of transfer,
            are kept unchanged as payment records. A payment record holds the bank name, the account
            number, the name of the account holder and the note for participants of the receiving
            institution, as they were shown when the payment was created. If only your account
            manages the receiving institution, its bank QRIS image is deleted, unless a payment
            record refers to it without a complete bank name, account number and account holder
            name.
          </p>
          <p>
            If you are the last owner of an institution that still has other members, its ownership
            has to be handed over first. An institution that only you manage is anonymized and
            suspended: its name is replaced, its page is no longer shown and its competitions with
            their posters are kept as records but are not shown to the public. Your request has to
            wait if that institution still has a proof of transfer waiting for a check, a payment
            that is still in progress or an invitation that is still open. If another institution
            you belong to still uses its default name or an address that is the same as your
            username, the name or the address of that institution has to be changed first. If you
            are the captain of a team that is still being formed, that team has to be registered or
            disbanded first.
          </p>
          <p>
            Your organization email is freed, so that another account can use it. The record of a
            removed trusted status described in section 11 is kept until its retention period ends.
          </p>
          <p>
            We say this plainly: there is no button on the account page yet to delete your own
            account. Our team handles each request one by one, and we will tell you what we do.
          </p>
        </section>

        <section className="stack-md document-clause">
          <h2 id="kontak-penyelenggara" className="section-title">
            10. Organizer contacts on a competition page
          </h2>
          <p>
            When publishing a competition, an organizer lists one to ten committee contacts, each
            with a name, a WhatsApp or phone number and a role. Those contacts are shown to everyone
            on the page of that competition, including visitors who are not signed in, and can
            appear in search engines. An organizer may only list people who have agreed to have
            their contact shown.
          </p>
          <p>
            The contact form fills in the first row in advance with the mobile number from your
            account&apos;s sign-up details or, if there is none, with the mobile number from your
            approved organizer application. You can change it before you save.
          </p>
          <p>
            A person listed as a committee contact can ask the Lombakita team to delete their
            contact through a report on the competition page. If an account is deleted, committee
            contacts that use the mobile number from that account&apos;s approved organizer
            application or, for a verified organizer, from any organizer application of that
            account, are deleted from every competition that uses them.
          </p>
          <p>
            After the results of a branch are announced, the name of the participant, or the name of
            the team with the names of its members, that the organizer marked as a winner is shown
            to the public on the competition page, together with the rank. Other ranks are not
            shown. If a winner&apos;s account is deleted, the name is no longer shown.
          </p>
          <p>
            When an organizer uses the AI Fill button in the competition form, the poster images of
            the competition, the documents they uploaded and the text of the website pages they
            linked are sent to Anthropic to be read. Lombakita does not keep the text of those
            websites. Those documents are deleted after they are read, or at the latest 2 days after
            they are uploaded. Each reading counts toward the same usage limit as a reading in the
            repost form.
          </p>
        </section>

        <section className="stack-md document-clause">
          <h2 id="data-penyelenggara-pemeriksaan-centang" className="section-title">
            11. Organizer data, checks and the checkmark
          </h2>
          <p>
            If you confirm an organization email, we keep that address, its domain and the time you
            confirmed it. Each code we send is recorded in a scrambled form with the address it went
            to, the time it was sent and the number of wrong attempts, and this record is deleted
            after 24 hours have passed or when your account is deleted. The organization email is
            used only to decide the trusted status and the institution checkmark, and only Lombakita
            staff see it.
          </p>
          <p>
            When your first competition is checked, staff see the name, the mobile number and the
            email of your account with the content of that draft. The decision of staff, including
            the guidelines that are not met yet and the notes of staff, is kept and sent to you
            through the inbox and by email.
          </p>
          <p>
            For a checkmark through social media, we keep the links to the social media profiles you
            send so that staff can check them. The email domain used for a checkmark is seen only by
            staff and is never shown to the public.
          </p>
          <p>
            If staff remove an organizer&apos;s trusted status, we keep a keyed fingerprint of the
            email and the mobile number of that account, and its organization domain, for 2 years
            from the removal, also after that account is deleted. The original email and number are
            not written in this record, but anyone who holds the key can match them or recover them
            by guessing. This record is used so that a new account with the same email or number is
            checked by staff before its competitions go live, and it is deleted earlier if staff
            restore the trusted status of that account.
          </p>
          <p>
            For 90 days after such a removal, a new organizer who becomes trusted through an email
            at the same organization domain is shown to staff for a check, with the name, the
            account email and the organization email. Their competitions still go live right away.
          </p>
          <p>
            Every institution that is not suspended has a public page with the information its
            managers filled in and its competitions, and that page can appear in search engines. The
            name of an institution is separate from your username.
          </p>
        </section>

        <section className="stack-md document-clause">
          <h2 id="laporan-pemeriksaan-kompetisi" className="section-title">
            12. Reports and competition checks
          </h2>
          <p>
            When you report a competition, we keep your account, the reason, the note you wrote and
            the time. Lombakita staff see your email with that report. The organizer of the
            competition does not see who reported it. The decision of staff on a report, including
            its notes, is kept as well. Reports and staff notes are not deleted automatically.
          </p>
          <p>
            If the account of a reporter is deleted, the note they wrote is replaced with [deleted],
            and the report is kept without data that identifies the reporter.
          </p>
          <p>
            If staff freeze a competition, the guidelines that were broken and the notes of staff
            are sent to the organizer and kept with that competition. Visitors to the competition
            page only see a notice that the competition is being checked, without the reason.
            Participants are told through the inbox and by email.
          </p>
        </section>

        <section className="stack-md document-clause">
          <h2 id="info-lomba-pihak-lain" className="section-title">
            13. Competition information from others
          </h2>
          <ul className="document-list bullet-list">
            <li>
              The name and the contact number of a contact person listed in an organizer&apos;s
              public post can be shown again. When a user has connected Claude to their account,
              Claude can read that contact and the posters that show it, and their content is sent
              to Anthropic. The contact person can ask for the contact to be deleted through the
              takedown form.
            </li>
            <li>
              The email address and the reason in a takedown request are kept to follow up on that
              request. The email address is deleted automatically after 30 days have passed since
              the request was decided, while the reason and the decision are kept.
            </li>
            <li>
              Documents attached to the claim of a listing are kept until the account of the
              uploader is deleted. Documents that were uploaded but not attached are deleted after 7
              days. Those uploaded before 4 January 2027 are kept until the account of the uploader
              is deleted.
            </li>
            <li>
              The account that shared competition information is not shown to the public, but it is
              recorded for the Lombakita team.
            </li>
            <li>
              When you use the AI Fill button in the repost form, the caption, the poster images,
              the text of the guidebook files together with the names of the guidebooks and the text
              of the website pages you link are sent to Anthropic to be read. Lombakita keeps
              neither the caption nor the text of those websites.
            </li>
            <li>
              A guidebook file you upload is kept with that competition information. While that
              information is live, every user who is signed in can open the file. The file is
              deleted when you delete or replace it and then save, or when the draft is deleted. If
              you take that information down yourself, the file is deleted right away. If that
              information is taken down at the request of the organizer, the file is hidden right
              away and deleted at the latest 31 days later. Links that lead to a person, for example
              a WhatsApp chat, and the text on how to register are deleted at the same time, and
              also when you take the information down yourself or when the draft is deleted. If the
              Lombakita team takes the information down for another reason, the file, the text on
              how to register and those links are hidden but kept. A file that is uploaded but not
              saved with the competition information is deleted at the latest 3 days after it is
              uploaded.
            </li>
          </ul>
        </section>

        <section className="stack-md document-clause">
          <h2 id="catatan-dan-data-lain" className="section-title">
            14. Records and other data we keep
          </h2>
          <p>Besides the data above, we also keep:</p>
          <ul className="document-list bullet-list">
            <li>
              notes, reasons and team names that users write, for example an organizer&apos;s notes
              about a registration, the reason a document was rejected, notes on a competition
              result, the reason a participant was removed and a participant&apos;s notes on their
              submission,
            </li>
            <li>notes of Lombakita staff about an account or an institution,</li>
            <li>
              the name of an institution and its contact, which is a name, an email address and a
              phone number,
            </li>
            <li>
              the bank name, the account number, the name of the account holder and the bank QRIS
              image of an institution, and the copy of them in a payment record,
            </li>
            <li>the reason for a decision on a proof of transfer,</li>
            <li>
              the consent to the Lombakita service fee when you publish a paid competition, send it
              for a check or approve a changed service fee, which is the account that gave it, its
              role in the institution, the fee details, the time and the language of the page at
              that moment,
            </li>
            <li>
              the version of the terms that applied when you registered for a competition or joined
              a team,
            </li>
            <li>
              the email addresses of people invited to an institution or a team, including people
              who do not have an account yet,
            </li>
            <li>the title and the text of notifications in the inbox,</li>
            <li>
              records of actions on accounts, institutions and competitions, with the reason if
              there is one,
            </li>
            <li>the names of uploaded files,</li>
            <li>competition reviews, their ratings and the votes on reviews,</li>
            <li>the list of competitions you saved.</li>
          </ul>
        </section>

        <section className="stack-md document-clause">
          <h2 id="perubahan-kebijakan" className="section-title">
            15. Changes to this policy
          </h2>
          <p>
            This policy can change as the product changes. The version and the date it took effect
            are at the top of this page. This document is available in Indonesian and in English.
            Both texts are equally binding. The terms for using the service are on the{" "}
            <Link href={addressInLanguage("en", "/syarat-ketentuan")}>Terms &amp; Conditions</Link>{" "}
            page, and the email of the Lombakita team is on the{" "}
            <Link href={addressInLanguage("en", "/kontak")}>Contact</Link> page.
          </p>
        </section>
      </div>
    </main>
  );
}
