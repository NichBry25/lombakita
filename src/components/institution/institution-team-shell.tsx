"use client";

import { useCallback, useEffect, useState, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import {
  Button,
  EmptyState,
  FormInput,
  FormLabel,
  HeaderPictureTile,
  IconButton,
  MenuButton,
  SelectField,
  Skeleton,
  Table,
  TileHeader,
  type MenuButtonItem,
  type TableColumn,
  type TableRowData,
} from "@/components/ui";
import { useLanguage } from "@/components/language/language-context";
import { useWords } from "@/components/language/use-words";
import { TablePagingFooter, usePagedRows } from "@/components/dashboard/table-parts";
import { useModal, useToast, type ModalOutcome } from "@/components/ui/primitives";
import { LocalDate } from "@/components/ui/local-date";
import { getInstitutionRoleLabel } from "@/lib/access/role-labels";
import { errorMessageFor } from "@/lib/errors/error-copy";
import { addressInLanguage } from "@/lib/language/english-address";
import { INSTITUTION_MEMBERS_WORDS } from "@/lib/language/words/institution-members-words";
import { readErrorCode, sessionFetch } from "@/lib/session/session-fetch";

type MemberRole = "institution_owner" | "institution_staff" | "institution_member";

const ROLE_OPTIONS: readonly MemberRole[] = [
  "institution_owner",
  "institution_staff",
  "institution_member",
];

type Member = {
  membershipId: string;
  userId: string;
  name: string | null;
  email: string;
  role: MemberRole;
  joinedAt: string;
  connectedApps?: string[];
};

type Invitation = {
  id: string;
  invitedEmail: string;
  invitedRole: string;
  status: string;
  expiresAt: string;
  createdAt: string;
};

const memberColumnsOf = (
  headers: (typeof INSTITUTION_MEMBERS_WORDS)["id"]["columns"],
): readonly TableColumn[] => [
  { key: "name", header: headers.name, kind: "name" },
  { key: "email", header: headers.email, kind: "text" },
  { key: "role", header: headers.role, kind: "text" },
  { key: "joinedAt", header: headers.joined, kind: "date" },
  { key: "actions", header: headers.actions, kind: "control", hideHeader: true },
];

const invitationColumnsOf = (
  headers: (typeof INSTITUTION_MEMBERS_WORDS)["id"]["columns"],
): readonly TableColumn[] => [
  { key: "email", header: headers.email, kind: "name" },
  { key: "role", header: headers.role, kind: "text" },
  { key: "expiresAt", header: headers.expires, kind: "date" },
  { key: "actions", header: headers.actions, kind: "control", hideHeader: true },
];

// A long address may break after the "@", so a pop-up title that names it wraps there.
const withBreakAfterAt = (email: string): ReactNode => {
  const atIndex = email.indexOf("@");
  if (atIndex === -1) return email;
  return (
    <>
      {email.slice(0, atIndex + 1)}
      <wbr />
      {email.slice(atIndex + 1)}
    </>
  );
};

const membersUrl = (institutionSlug: string) =>
  `/api/v1/institutions/${encodeURIComponent(institutionSlug)}/members`;

const invitationsUrl = (institutionSlug: string) =>
  `/api/v1/institutions/${encodeURIComponent(institutionSlug)}/invitations`;

// Answers "refused" when the reader may not have the list, and null when it could not be read.
const fetchMembers = async (institutionSlug: string): Promise<Member[] | "refused" | null> => {
  try {
    const response = await fetch(membersUrl(institutionSlug), {
      cache: "no-store",
      credentials: "include",
    });
    if (response.status === 401 || response.status === 403) return "refused";
    if (!response.ok) return null;
    const data = (await response.json()) as { members: Member[] };
    return data.members;
  } catch {
    return null;
  }
};

type Props = {
  institutionSlug: string;
  actorUserId: string;
  institutionName: string;
  logoUrl: string | null;
  actorIsOwner: boolean;
};

export const InstitutionTeamShell = ({
  institutionSlug,
  actorUserId,
  institutionName,
  logoUrl,
  actorIsOwner,
}: Props) => {
  // The server refuses a non-owner the grant of the owner role, so the page offers none.
  const offeredRoles = actorIsOwner
    ? ROLE_OPTIONS
    : ROLE_OPTIONS.filter((role) => role !== "institution_owner");
  // Null until a list was read, so a failed first load is not taken for an empty team.
  const [loadedMembers, setLoadedMembers] = useState<Member[] | null>(null);
  const members = loadedMembers ?? [];
  const [invitations, setInvitations] = useState<Invitation[]>([]);
  const [isLoadingMembers, setIsLoadingMembers] = useState(true);
  const [isLoadingInvitations, setIsLoadingInvitations] = useState(true);
  const [pendingAction, setPendingAction] = useState<string | null>(null);
  const [isInviting, setIsInviting] = useState(false);
  // A username OR an email; resolved server-side.
  const [identifier, setIdentifier] = useState("");
  const [inviteRole, setInviteRole] = useState<MemberRole>("institution_staff");
  const { addToast } = useToast();
  const { openModal } = useModal();
  const language = useLanguage();
  const words = useWords(INSTITUTION_MEMBERS_WORDS);
  const router = useRouter();

  const loadMembers = useCallback(async () => {
    setIsLoadingMembers(true);
    const listed = await fetchMembers(institutionSlug);
    if (listed === "refused") {
      // The guard of the page decides where a reader without access goes.
      router.refresh();
    } else if (listed) {
      // A list that is on screen stays when a later read fails.
      setLoadedMembers(listed);
    }
    setIsLoadingMembers(false);
  }, [institutionSlug, router]);

  const loadInvitations = useCallback(async () => {
    setIsLoadingInvitations(true);
    const response = await fetch(invitationsUrl(institutionSlug), {
      cache: "no-store",
      credentials: "include",
    });

    if (!response.ok) {
      setIsLoadingInvitations(false);
      return;
    }

    const data = (await response.json()) as { invitations: Invitation[] };
    setInvitations(data.invitations);
    setIsLoadingInvitations(false);
  }, [institutionSlug]);

  useEffect(() => {
    const id = window.setTimeout(() => {
      void loadMembers();
      void loadInvitations();
    }, 0);
    return () => window.clearTimeout(id);
  }, [loadMembers, loadInvitations]);

  const onRoleChange = async (membershipId: string, newRole: MemberRole): Promise<boolean> => {
    setPendingAction(`${membershipId}:role:${newRole}`);

    const response = await sessionFetch(
      actorUserId,
      `${membersUrl(institutionSlug)}/${encodeURIComponent(membershipId)}/role`,
      {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ role: newRole }),
      },
    );

    setPendingAction(null);

    if (!response.ok) {
      const code = await readErrorCode(response);
      addToast({
        type: "error",
        message: errorMessageFor(code, words.refusals, words.fallbacks.role, language),
      });
      return false;
    }

    addToast({ type: "success", message: words.roleUpdated });
    void loadMembers();
    return true;
  };

  const stepDownAsOwner = async (membershipId: string) => {
    const steppedDown = await onRoleChange(membershipId, "institution_staff");
    if (!steppedDown) return;
    setInviteRole("institution_staff");
    // The page reads the actor's rights again, so no owner action stays on screen.
    router.refresh();
  };

  const confirmStepDown = (membershipId: string) => {
    openModal({
      title: words.stepDown.title,
      body: words.stepDown.body,
      alert: true,
      actions: [
        { label: words.stepDown.keepButton },
        {
          label: words.stepDown.stepDownButton,
          variant: "primary",
          tone: "danger",
          onClick: () => stepDownAsOwner(membershipId),
        },
      ],
    });
  };

  // The confirm pop-up shows the waiting and the failure, so this reports an outcome.
  const removeMember = async (membershipId: string): Promise<ModalOutcome> => {
    const response = await sessionFetch(
      actorUserId,
      `${membersUrl(institutionSlug)}/${encodeURIComponent(membershipId)}`,
      { method: "DELETE" },
    );

    if (!response.ok) {
      const code = await readErrorCode(response);
      return {
        ok: false,
        message: errorMessageFor(code, words.refusals, words.fallbacks.remove, language),
      };
    }

    addToast({ type: "success", message: words.memberRemoved });
    void loadMembers();
    return { ok: true };
  };

  const confirmRemoveMember = (member: Member) => {
    openModal({
      title: words.removeDialog.title,
      body: words.removeDialog.body(member.name ?? member.email),
      alert: true,
      actions: [
        { label: words.removeDialog.keepButton },
        {
          label: words.removeDialog.removeButton,
          variant: "primary",
          tone: "danger",
          onClick: () => removeMember(member.membershipId),
        },
      ],
    });
  };

  const onInvite = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!identifier.trim()) return;

    setIsInviting(true);

    const response = await sessionFetch(actorUserId, invitationsUrl(institutionSlug), {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ invitedIdentifier: identifier.trim(), invitedRole: inviteRole }),
    });

    if (!response.ok) {
      const code = await readErrorCode(response);
      addToast({
        type: "error",
        message: errorMessageFor(code, words.refusals, words.fallbacks.invite, language),
      });
      setIsInviting(false);
      return;
    }

    setIdentifier("");
    addToast({ type: "success", message: words.invitationSent });
    setIsInviting(false);
    void loadInvitations();
  };

  // The confirm pop-up shows the waiting and the failure, so this reports an outcome.
  const cancelInvitation = async (invitationId: string): Promise<ModalOutcome> => {
    const response = await sessionFetch(
      actorUserId,
      `${invitationsUrl(institutionSlug)}/${encodeURIComponent(invitationId)}/cancel`,
      { method: "PATCH" },
    );

    if (!response.ok) {
      const code = await readErrorCode(response);
      return {
        ok: false,
        message: errorMessageFor(code, words.refusals, words.fallbacks.cancel, language),
      };
    }

    addToast({ type: "success", message: words.invitationCanceled });
    void loadInvitations();
    return { ok: true };
  };

  const confirmCancelInvitation = (invitation: Invitation) => {
    openModal({
      title: (
        <>
          {words.cancelDialog.titleBeforeEmail}
          {withBreakAfterAt(invitation.invitedEmail)}
          {words.cancelDialog.titleAfterEmail}
        </>
      ),
      body: words.cancelDialog.body,
      alert: true,
      actions: [
        { label: words.cancelDialog.keepButton },
        {
          label: words.cancelDialog.cancelInvitationButton,
          variant: "primary",
          tone: "danger",
          onClick: () => cancelInvitation(invitation.id),
        },
      ],
    });
  };

  const buildRoleMenu = (member: Member, items: MenuButtonItem[]) => {
    const isActing = pendingAction?.startsWith(`${member.membershipId}:`) ?? false;
    const isChangingRole = pendingAction?.startsWith(`${member.membershipId}:role:`) ?? false;

    return (
      <MenuButton
        icon="edit"
        label={words.changeRoleName(member.name ?? member.email)}
        tooltip={words.changeRoleTooltip}
        loading={isChangingRole}
        disabled={isActing}
        items={items}
      />
    );
  };

  // The own row of an owner offers one thing, to step down.
  const buildOwnOwnerActions = (member: Member) => (
    <div className="table-actions">
      {buildRoleMenu(member, [
        {
          key: "step-down",
          label: words.stepDown.stepDownButton,
          onSelect: () => confirmStepDown(member.membershipId),
        },
      ])}
    </div>
  );

  const buildOtherMemberActions = (member: Member) => {
    const isActing = pendingAction?.startsWith(`${member.membershipId}:`) ?? false;
    const otherRoles = offeredRoles.filter((role) => role !== member.role);
    const roleItems = otherRoles.map((role) => ({
      key: role,
      label: words.makeRole(getInstitutionRoleLabel(role, language).toLowerCase()),
      onSelect: () => void onRoleChange(member.membershipId, role),
    }));

    return (
      <div className="table-actions">
        {buildRoleMenu(member, roleItems)}
        <IconButton
          icon="trash"
          label={words.removeMemberName(member.name ?? member.email)}
          variant="outline"
          tone="danger"
          disabled={isActing}
          onClick={() => confirmRemoveMember(member)}
        />
      </div>
    );
  };

  const buildMemberActions = (member: Member) => {
    const isSelf = member.userId === actorUserId;
    const isOwner = member.role === "institution_owner";
    if (isSelf && isOwner) return buildOwnOwnerActions(member);
    if (isSelf || isOwner) return null;
    return buildOtherMemberActions(member);
  };

  // A list an owner read stays on screen after the step down, and only an owner is told of the apps.
  const connectedAppsToShow = (member: Member) =>
    actorIsOwner ? (member.connectedApps ?? []) : [];

  const buildMemberRow = (member: Member): TableRowData => {
    const isSelf = member.userId === actorUserId;

    return {
      key: member.membershipId,
      cells: {
        name: (
          <>
            {member.name ?? "—"}
            {isSelf ? <span className="record-meta">{words.selfMarker}</span> : null}
            {connectedAppsToShow(member).map((appName) => (
              <div key={appName} className="record-meta">
                {words.connectedApp(appName)}
              </div>
            ))}
          </>
        ),
        email: member.email,
        role: getInstitutionRoleLabel(member.role, language),
        joinedAt: <LocalDate value={member.joinedAt} format="shortDate" />,
        actions: buildMemberActions(member),
      },
    };
  };

  const buildInvitationRow = (invitation: Invitation): TableRowData => ({
    key: invitation.id,
    cells: {
      email: invitation.invitedEmail,
      role: getInstitutionRoleLabel(invitation.invitedRole, language),
      expiresAt: <LocalDate value={invitation.expiresAt} format="shortDate" />,
      actions: (
        <IconButton
          icon="trash"
          label={words.cancelInvitationName(invitation.invitedEmail)}
          variant="outline"
          tone="danger"
          disabled={pendingAction !== null}
          onClick={() => confirmCancelInvitation(invitation)}
        />
      ),
    },
  });

  const hasConnectedApp = members.some((member) => connectedAppsToShow(member).length > 0);
  const memberRows = members.map(buildMemberRow);
  const invitationRows = invitations.map(buildInvitationRow);
  const memberPaging = usePagedRows(memberRows);
  const invitationPaging = usePagedRows(invitationRows);

  return (
    <main className="page-shell app-page institution-team-page">
      <TileHeader
        tile={<HeaderPictureTile pictureUrl={logoUrl} motifSeedText={institutionName} />}
        title={words.title}
        backHref={addressInLanguage(language, `/institution/${institutionSlug}`)}
        language={language}
      />

      <section className="content-section">
        <div className="section-heading">
          <div>
            <h2>{words.accessListName}</h2>
            {hasConnectedApp ? <p>{words.connectedAppsNote}</p> : null}
          </div>
        </div>
        {isLoadingMembers ? (
          <div className="stack-sm" aria-label={words.membersLoadingName}>
            <Skeleton variant="media" />
            <Skeleton variant="media" />
          </div>
        ) : loadedMembers === null ? (
          <EmptyState
            kind="not-found"
            size="compact"
            title={words.membersFailedTitle}
            description={words.membersFailedDescription}
            action={{ label: words.membersReloadButton, onSelect: () => void loadMembers() }}
          />
        ) : members.length === 0 ? (
          <EmptyState
            kind="nothing-yet"
            size="compact"
            title={words.noMembersTitle}
            description={words.noMembersDescription}
          />
        ) : (
          <Table
            label={words.accessListName}
            columns={memberColumnsOf(words.columns)}
            rows={memberPaging.pageRows}
            stacked
            footer={
              <TablePagingFooter label={words.memberPagingName} {...memberPaging.pagingProps} />
            }
          />
        )}
      </section>

      <section className="content-section">
        <div className="section-heading">
          <div>
            <h2>{words.inviteHeading}</h2>
          </div>
        </div>
        <form className="institution-invite-form" onSubmit={onInvite}>
          <div className="form-field">
            <FormLabel htmlFor="institution-invite-identifier" required>
              {words.identifierLabel}
            </FormLabel>
            <FormInput
              id="institution-invite-identifier"
              type="text"
              placeholder={words.identifierLabel}
              value={identifier}
              onChange={(event) => setIdentifier(event.target.value)}
              required
            />
          </div>
          <SelectField
            label={words.roleLabel}
            value={inviteRole}
            onChange={(value) => setInviteRole(value as MemberRole)}
            options={offeredRoles.map((role) => ({
              value: role,
              label: getInstitutionRoleLabel(role, language),
            }))}
          />
          <Button type="submit" loading={isInviting}>
            {words.inviteButton}
          </Button>
        </form>
      </section>

      <section className="content-section">
        <div className="section-heading">
          <div>
            <h2>{words.invitationsHeading}</h2>
          </div>
        </div>
        {isLoadingInvitations ? (
          <div className="stack-sm" aria-label={words.invitationsLoadingName}>
            <Skeleton variant="media" />
            <Skeleton variant="media" />
          </div>
        ) : invitations.length === 0 ? (
          <EmptyState
            kind="nothing-yet"
            size="compact"
            title={words.noInvitationsTitle}
            description={words.noInvitationsDescription}
          />
        ) : (
          <Table
            label={words.invitationsHeading}
            columns={invitationColumnsOf(words.columns)}
            rows={invitationPaging.pageRows}
            stacked
            footer={
              <TablePagingFooter
                label={words.invitationPagingName}
                {...invitationPaging.pagingProps}
              />
            }
          />
        )}
      </section>
    </main>
  );
};
