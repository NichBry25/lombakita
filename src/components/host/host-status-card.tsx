"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { Feedback } from "@/components/ui";
import { HOST_STATUS_ANCHOR } from "@/components/host/host-status-anchor";
import { OrganizationEmailField } from "@/components/host/organization-email-field";
import { useLanguage } from "@/components/language/language-context";
import { useWords } from "@/components/language/use-words";
import { addressInLanguage } from "@/lib/language/english-address";
import { HOST_STATUS_WORDS } from "@/lib/language/words/host-status-words";
import type { HostStatus } from "@/server/host-trust/host-check-service";

// Every status sentence ends with this link, inside the same sentence and panel.
function WithTrustGuideLink({ children }: { children: string }) {
  const language = useLanguage();
  const words = useWords(HOST_STATUS_WORDS);
  return (
    <>
      {children}{" "}
      <Link href={addressInLanguage(language, "/panduan#tepercaya")}>
        {words.trustGuideLinkName}
      </Link>
      .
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
  const words = useWords(HOST_STATUS_WORDS);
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
        <strong>{words.quietLineLead}</strong>{" "}
        <span>
          <WithTrustGuideLink>{words.trusted}</WithTrustGuideLink>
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
          <h2 id="host-status-heading">{words.heading}</h2>
        </div>
      </div>
      {state === "trusted" ? (
        <div ref={trustedNoticeRef} tabIndex={-1}>
          <Feedback tone="success">
            <WithTrustGuideLink>{words.trusted}</WithTrustGuideLink>
          </Feedback>
        </div>
      ) : null}
      {state === "pending" ? (
        <p className="muted-copy">
          {/* The server gives the title of the waiting draft only while the host still runs its
              institution. */}
          <WithTrustGuideLink>
            {status.competitionTitle === undefined
              ? words.pendingWithoutTitle
              : words.pendingWithTitle(status.competitionTitle)}
          </WithTrustGuideLink>
        </p>
      ) : null}
      {state === "trust_removed" ? (
        <Feedback tone="warning">
          <WithTrustGuideLink>{words.trustRemoved}</WithTrustGuideLink>
        </Feedback>
      ) : null}
      {state === "not_trusted" && showsConfirmedSentence ? (
        <div ref={confirmedNoticeRef} tabIndex={-1}>
          <p className="muted-copy">
            <WithTrustGuideLink>
              {status.runsTrustedWorkspace
                ? words.trustedWorkspaceStatus
                : words.organizationEmailConfirmed}
            </WithTrustGuideLink>
          </p>
        </div>
      ) : null}
      {state === "not_trusted" && !showsConfirmedSentence ? (
        <div className="stack-md">
          <p className="muted-copy">
            <WithTrustGuideLink>
              {status.runsTrustedWorkspace ? words.trustedWorkspace : words.notTrusted}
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
