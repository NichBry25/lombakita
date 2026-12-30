import { requireGreenBeforeProbing, runProbes, substituteOnce } from "../guard-probe.mjs";
import { fails } from "./detectors.mjs";

const SERVICE = "src/server/competitions/competition-service.ts";
const SHELL = "src/components/institution/institution-competition-edit-shell.tsx";
const SERVICE_TEST = "src/server/competitions/competition-service.lifecycle.test.ts";
const SHELL_TEST = "src/components/institution/institution-competition-edit-shell.test.tsx";
const SERVICE_REACHED =
  /× .*handles a 'unchanged past' registration deadline after registration closes/;
const SHELL_REACHED = /× .*sends only the changed fields of a published competition/;
const EMPTY_PATCH_REACHED = /× .*does not send an empty patch when a published form has no changes/;
const UNANSWERED_REACHED = /× .*sends a field that has no answer yet although it did not change/;

const DEADLINE_SKIP =
  "  if (immutableCompetitionValuesEqual(registrationEndAt, storedRegistrationEndAt)) return;\n";
const DEADLINE_CHECK = "  validateRegistrationEndInFuture(registrationEndAt);\n";
const FIELD_SKIP = "        if (unchanged && !unansweredFields.has(field)) delete patch[field];";
const FIELD_SKIP_OF_EVERY_UNCHANGED = "        if (unchanged) delete patch[field];";
const EMPTY_PATCH_SKIP =
  '    if (Object.keys(patch).length === 0) return { status: "saved", sentSnapshot };\n';
const MAIN_FIELDS_SEND = "    const outcome = await sendMainFields(patch, mainEditedAt);\n";
const SERIALIZED_FIELDS_SEND =
  "    const outcome = await sendMainFields(JSON.parse(serializedPatch), mainEditedAt);\n";

export const probes = [
  {
    name: "published deadline: unchanged-value skip REMOVED",
    klass: "D",
    harmfulMove:
      "validating an unchanged past deadline, refusing an otherwise valid description save",
    files: [SERVICE],
    appliedMarkers: ["  void storedRegistrationEndAt;"],
    mutate: () => substituteOnce(SERVICE, DEADLINE_SKIP, "  void storedRegistrationEndAt;\n"),
    detect: async () => fails("npx", ["vitest", "run", SERVICE_TEST], SERVICE_REACHED),
  },
  {
    name: "published deadline: unchanged-value skip MOVED after future validation",
    klass: "D",
    harmfulMove: "running the throwing future check before the skip can accept the stored deadline",
    files: [SERVICE],
    appliedMarkers: [DEADLINE_CHECK + DEADLINE_SKIP],
    mutate: () =>
      substituteOnce(SERVICE, DEADLINE_SKIP + DEADLINE_CHECK, DEADLINE_CHECK + DEADLINE_SKIP),
    detect: async () => fails("npx", ["vitest", "run", SERVICE_TEST], SERVICE_REACHED),
  },
  {
    name: "published shell: unchanged-field skip REMOVED",
    klass: "B",
    harmfulMove: "serializing every mutable field instead of the changed form fields",
    files: [SHELL],
    appliedMarkers: ["        void [field, unchanged];"],
    mutate: () => substituteOnce(SHELL, FIELD_SKIP, "        void [field, unchanged];"),
    detect: async () => fails("npx", ["vitest", "run", SHELL_TEST], SHELL_REACHED),
  },
  {
    name: "published shell: unchanged-field skip MOVED after serialization",
    klass: "B",
    harmfulMove: "deleting unchanged keys after the outgoing JSON already contains them",
    files: [SHELL],
    appliedMarkers: [SERIALIZED_FIELDS_SEND],
    // The request body is built in another function, so the content is serialized ahead of the
    // skip and handed to that function.
    mutate: () => {
      substituteOnce(
        SHELL,
        "    if (savedSnapshot) {",
        "    const serializedPatch = JSON.stringify(patch);\n\n    if (savedSnapshot) {",
      );
      substituteOnce(SHELL, MAIN_FIELDS_SEND, SERIALIZED_FIELDS_SEND);
    },
    detect: async () => fails("npx", ["vitest", "run", SHELL_TEST], SHELL_REACHED),
  },
  {
    name: "published shell: unanswered-field condition REMOVED",
    klass: "B",
    harmfulMove: "dropping a field whose last save got no answer because it did not change",
    files: [SHELL],
    appliedMarkers: [FIELD_SKIP_OF_EVERY_UNCHANGED],
    mutate: () => substituteOnce(SHELL, FIELD_SKIP, FIELD_SKIP_OF_EVERY_UNCHANGED),
    detect: async () => fails("npx", ["vitest", "run", SHELL_TEST], UNANSWERED_REACHED),
  },
  {
    name: "published shell: empty-patch skip REMOVED",
    klass: "B",
    harmfulMove: "sending an empty PATCH instead of accepting an unchanged published form locally",
    files: [SHELL],
    appliedMarkers: ["    // probe: the empty-patch skip is gone"],
    mutate: () =>
      substituteOnce(SHELL, EMPTY_PATCH_SKIP, "    // probe: the empty-patch skip is gone\n"),
    detect: async () => fails("npx", ["vitest", "run", SHELL_TEST], EMPTY_PATCH_REACHED),
  },
  {
    name: "published shell: empty-patch skip MOVED after the PATCH request",
    klass: "B",
    harmfulMove: "checking for no changes only after the empty PATCH has already been sent",
    files: [SHELL],
    appliedMarkers: [MAIN_FIELDS_SEND + EMPTY_PATCH_SKIP],
    mutate: () => {
      substituteOnce(SHELL, EMPTY_PATCH_SKIP, "");
      substituteOnce(SHELL, MAIN_FIELDS_SEND, MAIN_FIELDS_SEND + EMPTY_PATCH_SKIP);
    },
    detect: async () => fails("npx", ["vitest", "run", SHELL_TEST], EMPTY_PATCH_REACHED),
  },
];

if (import.meta.url === `file://${process.argv[1]}`) {
  requireGreenBeforeProbing("published-edit-unchanged", [
    ["npx", ["vitest", "run", SERVICE_TEST, SHELL_TEST]],
  ]);
  await runProbes(probes);
}
