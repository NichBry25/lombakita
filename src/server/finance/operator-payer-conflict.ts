import { assertServerOnly } from "@/server/runtime/assert-server-only";
import {
  OperatorActorError,
  type ResolvedPlatformOpsActor,
} from "@/server/platform-ops/operator-actor";

assertServerOnly("server/finance/operator-payer-conflict");

const OPERATOR_IS_PARTY_MESSAGE = "An operator account cannot act on a payment it made";

const operatorIsPartyError = (): OperatorActorError =>
  new OperatorActorError("operator_actor_is_target", 403, OPERATOR_IS_PARTY_MESSAGE);

// NOBODY ACTS ON A PAYMENT THEY MADE. A platform-ops account that is also a payer, or the member
// who sent the proof of a team's payment, is a party to the proof, so a void or a receipt view it
// performs would read in the audit trail as independent.
export const assertOperatorIsNotPayer = (
  actor: ResolvedPlatformOpsActor,
  payerUserId: string,
  proofSenderUserId: string | null = null,
): void => {
  if (actor.userId === payerUserId || actor.userId === proofSenderUserId) {
    throw operatorIsPartyError();
  }
};

// An earlier attempt of the payment keeps its sender in the attempts history after a resubmission
// replaced the sender on the proof row, so the proof row alone does not name every sender.
export const assertOperatorSentNoProof = (
  actor: ResolvedPlatformOpsActor,
  operatorSentAProof: boolean,
): void => {
  if (operatorSentAProof) {
    throw operatorIsPartyError();
  }
};
