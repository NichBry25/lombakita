import type { ExhaustiveDataCollection } from "@sentry/node";

import { ALLOWED_REQUEST_HEADERS } from "./scrub-sentry-event";

// The SDK collects whatever a missing field covers, so the type requires every one of them.
export const SENTRY_COLLECTED_DATA: ExhaustiveDataCollection = {
  userInfo: false,
  cookies: false,
  // The SDK keeps any header whose name only contains one of these, so the event scrubber still runs.
  httpHeaders: { request: { allow: [...ALLOWED_REQUEST_HEADERS] }, response: false },
  httpBodies: [],
  urlQueryParams: false,
  graphQL: { document: false, variables: false },
  genAI: { inputs: false, outputs: false },
  mcp: { inputs: false, outputs: false },
  databaseQueryData: false,
  queues: false,
  hostName: true,
  stackFrameVariables: false,
  frameContextLines: 7,
};
