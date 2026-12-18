"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { Feedback } from "@/components/ui";
import { HOST_STATUS_ANCHOR } from "@/components/host/host-status-anchor";
import { OrganizationEmailField } from "@/components/host/organization-email-field";
import type { HostStatus } from "@/server/host-trust/host-check-service";

const TRUSTED_SENTENCE = "Akun Anda tepercaya. Lomba yang Anda terbitkan langsung tayang.";
const WAIT_SENTENCE = "Perkiraan 1x24 jam pada hari kerja.";
const NOT_TRUSTED_SENTENCE = `Lomba pertama Anda diperiksa staf sebelum tayang. ${WAIT_SENTENCE} Agar lebih cepat, gunakan email organisasi agar langsung tayang, misalnya nama@kampus.ac.id. Begitu kodenya cocok, lomba Anda langsung tayang tanpa pemeriksaan staf.`;
const TRUST_REMOVED_SENTENCE =
  "Status tepercaya akun Anda dicabut staf. Lomba berikutnya diperiksa staf sebelum tayang.";
const TRUSTED_WORKSPACE_STATUS_SENTENCE = `Lomba yang Anda terbitkan di institusi dengan pemilik tepercaya langsung tayang. Di institusi lain, lomba pertama Anda diperiksa staf sebelum tayang. ${WAIT_SENTENCE}`;
const TRUSTED_WORKSPACE_SENTENCE = `${TRUSTED_WORKSPACE_STATUS_SENTENCE} Konfirmasi email organisasi agar langsung tayang di semua institusi, misalnya nama@kampus.ac.id. Begitu kodenya cocok, lomba Anda langsung tayang tanpa pemeriksaan staf.`;
const ORGANIZATION_EMAIL_CONFIRMED_SENTENCE = `Email organisasi Anda sudah terkonfirmasi. Lomba pertama Anda tetap diperiksa staf sebelum tayang. ${WAIT_SENTENCE}`;

// The server gives the title of the waiting draft only while the host still runs its institution.
const pendingSentence = (competitionTitle: string | undefined): string =>
  competitionTitle === undefined
    ? `Lomba Anda sedang diperiksa staf Lombakita. ${WAIT_SENTENCE}`
    : `Lomba "${competitionTitle}" sedang diperiksa staf Lombakita. ${WAIT_SENTENCE}`;

// Every status sentence ends with this link, inside the same sentence and panel.
function WithTrustGuideLink({ children }: { children: string }) {
  return (
    <>
      {children} <Link href="/panduan#tepercaya">Pelajari status tepercaya</Link>.
    </>
  );
}

type HostStatusCardProps = {
  expectedUserId: string;
  status: HostStatus;
};

// An untrusted host can confirm an Email organisasi here. The card turns trusted when that confirm
// trusts the account. Otherwise it says what happens to the host's next competition, as it does
// for an account that already holds a confirmed Email organisasi.
export function HostStatusCard({ expectedUserId, status }: HostStatusCardProps) {
  const [trustedByConfirm, setTrustedByConfirm] = useState(false);
  const trustedNoticeRef = useRef<HTMLDivElement>(null);
  const [confirmedWithoutTrust, setConfirmedWithoutTrust] = useState(false);
  const confirmedNoticeRef = useRef<HTMLDivElement>(null);

  // The field unmounts when the card turns trusted, so focus moves to the notice.
  useEffect(() => {
    if (trustedByConfirm) {
      trustedNoticeRef.current?.focus();
    }
  }, [trustedByConfirm]);

  // The field unmounts when a confirm leaves the account untrusted, so focus moves to the sentence.
  useEffect(() => {
    if (confirmedWithoutTrust) {
      confirmedNoticeRef.current?.focus();
    }
  }, [confirmedWithoutTrust]);

  const onConfirmed = (hostTrusted: boolean) => {
    if (hostTrusted) {
      setTrustedByConfirm(true);
      return;
    }
    setConfirmedWithoutTrust(true);
  };

  const state = trustedByConfirm ? "trusted" : status.state;
  const showsConfirmedSentence =
    confirmedWithoutTrust || status.organizationEmailConfirmed === true;

  // An account that arrives tepercaya has nothing to do here, so its status is one quiet line.
  if (status.state === "trusted") {
    return (
      <p className="record-meta host-status-line" id={HOST_STATUS_ANCHOR}>
        <strong>Status penyelenggara:</strong>{" "}
        <span>
          <WithTrustGuideLink>{TRUSTED_SENTENCE}</WithTrustGuideLink>
        </span>
      </p>
    );
  }

  return (
    <section
      id={HOST_STATUS_ANCHOR}
      className="content-section recruiter-tier-card"
      aria-labelledby="host-status-heading"
    >
      <div className="section-heading">
        <div>
          <h2 id="host-status-heading">Status penyelenggara</h2>
        </div>
      </div>
      {state === "trusted" ? (
        <div ref={trustedNoticeRef} tabIndex={-1}>
          <Feedback tone="success">
            <WithTrustGuideLink>{TRUSTED_SENTENCE}</WithTrustGuideLink>
          </Feedback>
        </div>
      ) : null}
      {state === "pending" ? (
        <p className="muted-copy">
          <WithTrustGuideLink>{pendingSentence(status.competitionTitle)}</WithTrustGuideLink>
        </p>
      ) : null}
      {state === "trust_removed" ? (
        <Feedback tone="warning">
          <WithTrustGuideLink>{TRUST_REMOVED_SENTENCE}</WithTrustGuideLink>
        </Feedback>
      ) : null}
      {state === "not_trusted" && showsConfirmedSentence ? (
        <div ref={confirmedNoticeRef} tabIndex={-1}>
          <p className="muted-copy">
            <WithTrustGuideLink>
              {status.runsTrustedWorkspace
                ? TRUSTED_WORKSPACE_STATUS_SENTENCE
                : ORGANIZATION_EMAIL_CONFIRMED_SENTENCE}
            </WithTrustGuideLink>
          </p>
        </div>
      ) : null}
      {state === "not_trusted" && !showsConfirmedSentence ? (
        <div className="stack-md">
          <p className="muted-copy">
            <WithTrustGuideLink>
              {status.runsTrustedWorkspace ? TRUSTED_WORKSPACE_SENTENCE : NOT_TRUSTED_SENTENCE}
            </WithTrustGuideLink>
          </p>
          <OrganizationEmailField
            expectedUserId={expectedUserId}
            onConfirmed={onConfirmed}
            showsHelp={false}
          />
        </div>
      ) : null}
    </section>
  );
}
