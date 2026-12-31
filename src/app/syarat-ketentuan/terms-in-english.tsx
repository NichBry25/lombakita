import Link from "next/link";
import { COMPANY, LEGAL_DOCUMENT } from "@/config/company";
import { formatWib } from "@/lib/dates/date-format";
import { addressInLanguage } from "@/lib/language/english-address";

/**
 * Carries the Indonesian document of `terms-in-indonesian.tsx` sentence by sentence. A change of
 * one is a change of both.
 */
export function TermsInEnglish() {
  return (
    <main>
      <section className="brand-band document-hero">
        <div className="content-shell document-hero-inner">
          <h1>Terms &amp; Conditions</h1>
          <p>
            These terms govern the use of Lombakita by candidates and by competition organizers.
          </p>
          <p className="document-meta">
            <span>Version {LEGAL_DOCUMENT.version}</span>
            <span>In effect since {formatWib(LEGAL_DOCUMENT.effectiveDate, "longDate", "en")}</span>
          </p>
        </div>
      </section>

      <div className="page-shell document-page document-page-divided">
        <nav className="stack-md document-clause" aria-labelledby="isi-ketentuan">
          <h2 id="isi-ketentuan" className="section-title">
            In these terms
          </h2>
          <ol className="document-list prose-list">
            <li>
              <a href="#tentang-layanan">About this service</a>
            </li>
            <li>
              <a href="#siapa-dapat-mendaftar">Who can sign up</a>
            </li>
            <li>
              <a href="#akun-nama-pengguna">Accounts and usernames</a>
            </li>
            <li>
              <a href="#peran-penyelenggara-kompetisi">The role of the competition organizer</a>
            </li>
            <li>
              <a href="#biaya-pendaftaran">Registration fees and how to pay</a>
            </li>
            <li>
              <a href="#pembayaran-tidak-dapat-ditarik">
                Payments cannot be taken back at your request
              </a>
            </li>
            <li>
              <a href="#pembatalan-kompetisi">Cancellation of a competition by the organizer</a>
            </li>
            <li>
              <a href="#dokumen-peserta">Participant documents</a>
            </li>
            <li>
              <a href="#penangguhan-akun">Account suspension</a>
            </li>
            <li>
              <a href="#berkas-diunggah">Files you upload</a>
            </li>
            <li>
              <a href="#batas-tanggung-jawab">Limits of liability</a>
            </li>
            <li>
              <a href="#status-tepercaya-pedoman">Trusted status and the competition guidelines</a>
            </li>
            <li>
              <a href="#ruang-kerja-centang">Institutions and the checkmark</a>
            </li>
            <li>
              <a href="#laporan-pemeriksaan-pembatalan-penipuan">
                Reports, checks and cancellation because of fraud
              </a>
            </li>
            <li>
              <a href="#info-lomba-pihak-lain">Competition information from others</a>
            </li>
            <li>
              <a href="#perubahan-ketentuan-kontak">Changes to these terms and how to contact us</a>
            </li>
          </ol>
        </nav>

        <section className="stack-md document-clause">
          <h2 id="tentang-layanan" className="section-title">
            1. About this service
          </h2>
          <p>
            Lombakita is a platform that brings candidates together with competitions organized by
            institutions. The service is operated by the Lombakita team, which can be reached at{" "}
            <a href={`mailto:${COMPANY.supportEmail}`}>{COMPANY.supportEmail}</a>.
          </p>
          <p>
            Lombakita provides the place where competitions are announced, registered for and
            managed. The competitions themselves are run by their organizers, including the judging
            and the choice of winners.
          </p>
        </section>

        <section className="stack-md document-clause">
          <h2 id="siapa-dapat-mendaftar" className="section-title">
            2. Who can sign up
          </h2>
          <p>
            Anyone can create an account. There is no age limit, no requirement to be a school or
            university student and no need to be affiliated with any campus. School students,
            university students, new graduates and professionals can all be candidates.
          </p>
          <p>
            When signing up, you complete a profile with your full name, phone number, current
            status and date of birth. This data is recorded as information about you and is not used
            to limit which competitions you may join.
          </p>
          <p>
            The organizer of a competition can set its own requirements on the competition page.
            Those requirements belong to the organizer and are assessed by the organizer.
          </p>
        </section>

        <section className="stack-md document-clause">
          <h2 id="akun-nama-pengguna" className="section-title">
            3. Accounts and usernames
          </h2>
          <p>
            You can create an account with an email address and a password, or with a Google
            account. One email address can be used for one account only. You are responsible for
            keeping your password secret.
          </p>
          <p>
            Some usernames are reserved because they would clash with the address of a page on this
            site, for example a name that is the same as the address of a system page. Reserved
            usernames cannot be used.
          </p>
          <p>
            If you connect an app such as Claude to your account, what that app does with your
            permission counts as done from your account. You can disconnect it at any time in the
            account menu, under Connected apps.
          </p>
        </section>

        <section className="stack-md document-clause">
          <h2 id="peran-penyelenggara-kompetisi" className="section-title">
            4. The role of the competition organizer
          </h2>
          <p>
            Any account can become an organizer through the step Start organizing competitions,
            without creating a new account. Organizers publish competitions through an institution,
            in their own name with a Personal institution or in the name of an organization.
          </p>
          <p>
            The organizer decides the content of the competition: the schedule, the stages, the
            prizes, the requirements, the registration fee and who wins. Lombakita does not judge
            participants and takes no part in deciding the results.
          </p>
          <p>
            Questions and objections about how a competition is run go to the organizer of that
            competition.
          </p>
          <p>
            When publishing a competition, the organizer lists one to ten committee contacts, each
            with a name, a WhatsApp or phone number and a role. The organizer may only list people
            who have agreed to have their contact shown. By publishing, the organizer declares that
            this consent exists and agrees that those contacts are shown to the public on the
            competition page and can appear in search engines. A contact is deleted from a
            competition if the account whose approved organizer application holds that number is
            deleted, if a verified organizer who listed that number in an organizer application is
            deleted or if the person listed asks the Lombakita team to delete it.
          </p>
          <p>
            The organizer can mark winners, whose names are shown to the public on the competition
            page after the results are announced.
          </p>
          <p>
            The organizer can remove a participant or a whole team from its competition until the
            event starts, with a reason that is shown to that participant. A participant who has
            been removed cannot register for that competition again and cannot leave a review. The
            organizer can undo a removal within 24 hours as long as registration has not closed.
            After the event starts, the organizer cannot remove participants. Every removal and
            every undoing of one is recorded and can be checked by the Lombakita team.
          </p>
        </section>

        <section className="stack-md document-clause">
          <h2 id="biaya-pendaftaran" className="section-title">
            5. Registration fees and how to pay
          </h2>
          <p>
            Some competitions charge a registration fee. The amount is set by the organizing
            institution and is paid directly to that institution. Lombakita does not hold, keep or
            pass on your registration money.
          </p>
          <p>At present, payment is made by manual transfer. It works as follows:</p>
          <ol className="document-list prose-list">
            <li>
              You register, and the registration page then shows the organizer&apos;s bank account
              to pay into and the amount to pay.
            </li>
            <li>You transfer the money directly to that bank account.</li>
            <li>You upload the proof of transfer on your registration page.</li>
            <li>
              The organizing institution checks your proof of transfer and decides whether it is
              accepted or rejected. That decision is not made by Lombakita.
            </li>
          </ol>
          <p>
            If the proof of transfer is rejected, the reason is shown on your registration page. You
            have 24 hours from the rejection to send a new proof at the same fee, but never past the
            start of the event. This time replaces the earlier payment deadline. If no new proof is
            sent by then, the registration is canceled automatically. From the second rejection on,
            the organizer can decide that no new proof can be sent. In that case, only Lombakita
            staff can give you another chance. Contact Lombakita staff through the Contact page
            before these 24 hours end and before the event starts. If Lombakita staff void your
            proof of transfer, you have 24 hours from that moment to send a new proof at the same
            fee, but never past the start of the event.
          </p>
          <p>
            Every payment has a deadline. While your proof of transfer is being reviewed, that
            deadline does not run. If the deadline passes without an accepted payment, the
            registration is canceled automatically.
          </p>
          <p>
            For a team registration, the fee is paid once for the whole team. Any team member can
            send the proof of transfer, and the payment record keeps the name of the member who sent
            it. Make sure that only one member transfers the money.
          </p>
        </section>

        <section className="stack-md document-clause">
          <h2 id="pembayaran-tidak-dapat-ditarik" className="section-title">
            6. Payments cannot be taken back at your request
          </h2>
          <p>
            After you send a proof of transfer, you cannot cancel a paid registration yourself, and
            a fee that has been paid is not refunded at your request. The cancel button is not shown
            in this situation, because the decision is no longer yours to make.
          </p>
          <p>
            The money is with the organizer, not with Lombakita. If you think there has been a
            mistake, contact the organizer of the competition. If the organizer cannot be reached,
            contact us in the way described in section 16.
          </p>
          <p>
            If the organizer removes you from the competition after you have paid, the money stays
            with the organizer. Contact the organizer about a refund. Lombakita does not promise a
            refund.
          </p>
        </section>

        <section className="stack-md document-clause">
          <h2 id="pembatalan-kompetisi" className="section-title">
            7. Cancellation of a competition by the organizer
          </h2>
          <p>
            An organizer cannot by themselves unpublish or cancel a competition that already has
            paid registrations. The system refuses that action. There is one exception, which is
            that the organizer can cancel the competition or the branch before the event starts if
            the number of participants is below the minimum after registration closes.
          </p>
          <p>
            Apart from that exception, such a competition can only be stopped through the Lombakita
            operations team, so that someone records and deals with the participants who have paid.
          </p>
          <p>
            This situation is different from section 6 and is not governed by it. Section 6 applies
            when you are the one who cancels. Here you cancel nothing: the competition you paid for
            does not take place. Section 6 can therefore not be used to refuse the return of your
            fee in this situation.
          </p>
          <p>
            The registration money is with the organizer, not with Lombakita, so the resolution of
            this matter is handled together with the organizer through our operations team. We say
            this plainly: there is no automatic refund process in the app at present, so resolution
            is done case by case. Contact us in the way described in section 16.
          </p>
          <p>
            If the organizer sets a minimum number of participants, the competition is only certain
            to go ahead if that number is reached when registration closes. Registrations that are
            not paid by their payment deadline do not count. After registration closes, you cannot
            cancel your registration yourself and the organizer can no longer unpublish the
            competition.
          </p>
        </section>

        <section className="stack-md document-clause">
          <h2 id="dokumen-peserta" className="section-title">
            8. Participant documents
          </h2>
          <p>
            An organizer can ask the participants of a competition for documents, for example to
            check identity or to meet the requirements of the competition. Such a request applies to
            one competition and only appears if the organizer asks for it.
          </p>
          <p>
            The organizer can set a list of documents that are asked for when you register. In a
            team registration, a document can be asked from every member or once for the whole team.
            Every team member can upload, replace or delete the team&apos;s documents. Uploading
            documents closes when the event starts.
          </p>
          <p>
            The status of a document check does not open or close your access to any part of
            Lombakita. The documents asked for are a matter between you and the organizer of that
            competition.
          </p>
        </section>

        <section className="stack-md document-clause">
          <h2 id="penangguhan-akun" className="section-title">
            9. Account suspension
          </h2>
          <p>
            The Lombakita team can suspend an account after an internal review, for example because
            of misuse of the service, a falsified identity or actions that harm other participants
            or organizers.
          </p>
          <p>
            A suspended account cannot sign in to Lombakita. You will be taken to a notice page with
            the address for an appeal. The reason for the suspension is recorded in our system.
          </p>
          <p>
            The Lombakita team can also suspend an institution, with a reason that is recorded. The
            page of a suspended institution and its competitions are not shown to the public, its
            competitions cannot be published and the data of its participants cannot be exported.
            The organizer can still see the names and statuses of participants. Competitions of that
            institution that are still running are frozen too and stay frozen until staff lift each
            freeze, also after the institution is restored.
          </p>
        </section>

        <section className="stack-md document-clause">
          <h2 id="berkas-diunggah" className="section-title">
            10. Files you upload
          </h2>
          <p>
            You can upload files to Lombakita, for example a profile photo, a profile cover, a CV,
            certificates, documents an organizer asks for and proofs of transfer. You declare that
            you have the right to the files you upload.
          </p>
          <p>
            Your files are only used to run this service. Details about how they are stored and who
            can see them are in the{" "}
            <Link href={addressInLanguage("en", "/kebijakan-privasi")}>Privacy Policy</Link>.
          </p>
          <p>
            The submission that exists when the submission deadline passes is the one that is
            judged. It is locked and kept as part of the results of the competition. Each time you
            upload or replace a submission you receive a notification, and in a team all members
            receive it.
          </p>
        </section>

        <section className="stack-md document-clause">
          <h2 id="batas-tanggung-jawab" className="section-title">
            11. Limits of liability
          </h2>
          <p>
            Lombakita provides the place where competitions are announced and managed. We do not
            hold registration money, do not carry out the judging and do not guarantee that a
            competition will go as its organizer planned.
          </p>
          <p>
            We try to keep the service available, but we do not promise a service without
            interruptions.
          </p>
        </section>

        <section className="stack-md document-clause">
          <h2 id="status-tepercaya-pedoman" className="section-title">
            12. Trusted status and the competition guidelines
          </h2>
          <p>
            Competitions from a trusted organizer go live as soon as they are published. An
            organizer becomes trusted if any one of these happens: they confirm an organization
            email on the domain of an organization with a code we send to that address, the email of
            their account is confirmed and is on the domain of an organization, Lombakita staff
            approve their first competition or their institution gets a checkmark through social
            media or documents. An email from a free or disposable email service does not make an
            organizer trusted. One organization email can be used for one account only.
          </p>
          <p>
            Members of an institution whose owner is trusted can publish competitions in that
            institution right away.
          </p>
          <p>
            The first competition of an organizer who is not trusted yet is checked by staff before
            it goes live. If staff reject it, they name the competition guidelines that are not met
            yet and add a note. The organizer can correct the draft and send it again without a
            limit.
          </p>
          <p>
            Every competition that is live on Lombakita must meet the{" "}
            <Link href={addressInLanguage("en", "/panduan#pedoman")}>Competition guidelines</Link>{" "}
            listed on the Guide page. Staff use those guidelines when they check an organizer&apos;s
            first competition, when they follow up on a report and when they freeze or cancel a
            competition.
          </p>
          <p>
            Lombakita staff can remove an organizer&apos;s trusted status, with a reason that is
            recorded. Competitions that are already live stay live and can still be run, including
            checking proofs of transfer, sending announcements and entering results, but that
            organizer cannot change their title, description, prizes, fees or schedule. Later
            competitions are checked by staff before they go live.
          </p>
          <p>
            If your trusted status is removed, do not create a new account to avoid the check by
            staff. A new account with the same email or mobile number is still checked by staff
            before its competitions go live. An objection to the removal can be sent to{" "}
            <a href={`mailto:${COMPANY.supportEmail}`}>{COMPANY.supportEmail}</a>.
          </p>
        </section>

        <section className="stack-md document-clause">
          <h2 id="ruang-kerja-centang" className="section-title">
            13. Institutions and the checkmark
          </h2>
          <p>
            All institutions have the same rules. The type chosen when an institution is created,
            such as Personal or Company, is only a label, except that a Personal institution cannot
            ask for a checkmark through documents. One account can own at most 3 institutions. Every
            institution that is not suspended has a public page that can appear in search engines.
          </p>
          <p>
            The checkmark shows that the institution really belongs to the organization whose name
            it uses. Free competitions can go live without a checkmark. Paid competitions can only
            be published by an institution with a checkmark.
          </p>
          <p>
            An institution gets a checkmark in one of these ways: the domain of the owner&apos;s
            organization email is the same as the domain of the institution&apos;s official website,
            documents are checked by staff or a link to the institution&apos;s page on Lombakita is
            placed in the bio of an official social media account of the organization (Instagram,
            TikTok, X, Facebook, LinkedIn, YouTube or Threads) or on a link page linked from that
            bio and is then checked by staff.
          </p>
          <p>
            Changing the website or the name of an institution with a checkmark removes its
            checkmark until the institution passes again. Staff can check the name of an institution
            that got its checkmark through a domain, namely before its first paid competition goes
            live, when there is a report or when the organization whose name is used complains, and
            can then ask for proof of the name. If the proof is not sent within 28 days, the
            checkmark is removed automatically. A complaint from the rightful owner of the name
            allows staff to act before the 28 days end. Staff can also remove a checkmark, and
            change the name or the address of an institution, with a reason that is recorded.
          </p>
        </section>

        <section className="stack-md document-clause">
          <h2 id="laporan-pemeriksaan-pembatalan-penipuan" className="section-title">
            14. Reports, checks and cancellation because of fraud
          </h2>
          <p>
            An account that is signed in can report a competition once, by choosing the reason
            Fraud, False information, Inappropriate content or Other with a note. Organizers cannot
            report their own competitions. Reports are read by Lombakita staff, and the organizer is
            not told who reported.
          </p>
          <p>
            If staff suspect that a competition breaks the competition guidelines, they can freeze
            it, naming the guidelines that were broken and adding a note for the organizer. While it
            is frozen, the competition page can still be opened with a notice that the competition
            is being checked, the competition is not shown in lists and search, new registrations,
            forming teams, joining teams and sending proofs of transfer are closed and uploading
            documents and submissions is paused. Existing registrations and files already sent are
            kept. The organizer can only view data and verify or reject proofs of transfer that were
            already sent, and cannot unpublish that competition.
          </p>
          <p>
            While a competition is frozen, the rule that canceling closes a set number of days
            before the event does not apply, so a registration can be canceled until registration
            closes. The other cancellation rules still apply, including sections 6 and 7.
          </p>
          <p>
            Staff aim to decide within 7 days of the freeze: to lift the freeze, or to cancel the
            competition because of fraud. If a competition is frozen because staff suspended its
            institution, this 7-day target does not apply. If the freeze is lifted, the competition
            returns to how it was. If a date passed during the freeze, the competition stays
            published but is not shown in lists and does not accept new registrations until the
            organizer updates the schedule and then presses Show again. Payment deadlines that were
            running are extended by the number of days of the freeze, but never past the start of
            the event. If the event has already started when the freeze is lifted, a paid
            registration without a verified payment and without a proof waiting for a check is
            canceled automatically.
          </p>
          <p>
            If fraud is proven, staff can cancel the competition, also when there are proofs of
            transfer that are waiting for a check or already verified. All registrations are
            canceled, teams are disbanded, the organizing institution is suspended and other
            competitions of that institution that are still running are frozen as well until staff
            decide. The competition page states that the competition was canceled by Lombakita
            because it broke the competition guidelines.
          </p>
          <p>
            Registration money that has been transferred is with the organizer, not with Lombakita.
            We ask participants who have paid to keep their proof of transfer, to report the
            transfer to their bank and to contact us in the way described in section 16 if they need
            help. Section 6 does not apply to this cancellation, because it is not the participant
            who cancels.
          </p>
        </section>

        <section className="stack-md document-clause">
          <h2 id="info-lomba-pihak-lain" className="section-title">
            15. Competition information from others
          </h2>
          <p>
            Lombakita shows information about competitions that are organized and managed by others.
            This information is copied from the organizer&apos;s public posts, with the name of the
            organizer and the source, without adding to or taking away from the organizer&apos;s
            claims.
          </p>
          <p>
            Lombakita does not manage the registration, payment, judging or results of those
            competitions, and does not charge the organizer a fee.
          </p>
          <p>
            The information can be inaccurate or can change at any time on the organizer&apos;s
            side. Lombakita is not responsible for changes the organizer makes on its side. Users
            must check the organizer&apos;s official link.
          </p>
          <p>
            An organizer can ask for a takedown through the form on the competition page, and can
            claim the listing to manage it themselves.
          </p>
          <p>
            Users who share competition information must copy the information from the original post
            as it is.
          </p>
        </section>

        <section className="stack-md document-clause">
          <h2 id="perubahan-ketentuan-kontak" className="section-title">
            16. Changes to these terms and how to contact us
          </h2>
          <p>
            These terms can change as the product changes. The version and the date they took effect
            are at the top of this page. This document is available in Indonesian and in English.
            Both texts are equally binding.
          </p>
          <p>
            For questions, complaints or disputes about these terms, contact{" "}
            <a href={`mailto:${COMPANY.supportEmail}`}>{COMPANY.supportEmail}</a> or see the full
            details on the <Link href={addressInLanguage("en", "/kontak")}>Contact</Link> page.
          </p>
        </section>
      </div>
    </main>
  );
}
