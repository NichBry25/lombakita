// @vitest-environment node

import { describe, expect, it } from "vitest";
import {
  PROFILE_FILE_RULES,
  ProfileFileError,
  parseFileMetadata,
  parseUploadRequest,
  profileFileErrorStatus,
} from "@/server/user-profile/profile-files-core";

describe("parseUploadRequest", () => {
  it("accepts an allowed mime type per kind", () => {
    expect(
      parseUploadRequest("avatar", { fileName: "me.png", mimeType: "image/png", sizeBytes: 1024 }),
    ).toEqual({
      fileName: "me.png",
      mimeType: "image/png",
      sizeBytes: 1024,
    });
    expect(
      parseUploadRequest("resume", {
        fileName: "cv.pdf",
        mimeType: "application/pdf",
        sizeBytes: 1024,
      }).mimeType,
    ).toBe("application/pdf");
  });

  it("rejects a disallowed mime type", () => {
    expect(() =>
      parseUploadRequest("resume", { fileName: "cv.png", mimeType: "image/png", sizeBytes: 1024 }),
    ).toThrow(ProfileFileError);
    expect(() =>
      parseUploadRequest("avatar", { fileName: "x.gif", mimeType: "image/gif", sizeBytes: 1024 }),
    ).toThrow(ProfileFileError);
  });

  it("requires a fileName", () => {
    expect(() => parseUploadRequest("avatar", { mimeType: "image/png", sizeBytes: 1024 })).toThrow(
      ProfileFileError,
    );
  });

  it("accepts the same image types for a banner as for an avatar", () => {
    expect(PROFILE_FILE_RULES.banner.mimeTypes).toEqual(PROFILE_FILE_RULES.avatar.mimeTypes);
    expect(
      parseUploadRequest("banner", {
        fileName: "cover.webp",
        mimeType: "image/webp",
        sizeBytes: 1024,
      }).mimeType,
    ).toBe("image/webp");
  });

  it("stores banners under their own key prefix", () => {
    expect(PROFILE_FILE_RULES.banner.prefix).toBe("banners");
    expect(PROFILE_FILE_RULES.banner.prefix).not.toBe(PROFILE_FILE_RULES.avatar.prefix);
  });
});

describe("parseFileMetadata", () => {
  const valid = {
    fileKey: "avatars/u1/abc",
    fileName: "me.png",
    sizeBytes: 1234,
    mimeType: "image/png",
  };

  it("accepts a valid record payload", () => {
    expect(parseFileMetadata("avatar", valid)).toEqual(valid);
  });

  it("rejects a non-positive size", () => {
    expect(() => parseFileMetadata("avatar", { ...valid, sizeBytes: 0 })).toThrow(ProfileFileError);
  });

  it("rejects a file over the kind's max size", () => {
    const over = PROFILE_FILE_RULES.avatar.maxBytes + 1;
    try {
      parseFileMetadata("avatar", { ...valid, sizeBytes: over });
      expect.fail("expected throw");
    } catch (e) {
      expect((e as ProfileFileError).code).toBe("profile_file_too_large");
    }
  });

  it("rejects a missing fileKey", () => {
    expect(() => parseFileMetadata("avatar", { ...valid, fileKey: "" })).toThrow(ProfileFileError);
  });

  it("applies the banner's own size ceiling, which is larger than the avatar's", () => {
    expect(PROFILE_FILE_RULES.banner.maxBytes).toBeGreaterThan(PROFILE_FILE_RULES.avatar.maxBytes);

    const overAvatarUnderBanner = PROFILE_FILE_RULES.avatar.maxBytes + 1;
    const bannerPayload = {
      fileKey: "banners/u1/abc",
      fileName: "cover.jpg",
      mimeType: "image/jpeg",
      sizeBytes: overAvatarUnderBanner,
    };
    expect(parseFileMetadata("banner", bannerPayload).sizeBytes).toBe(overAvatarUnderBanner);
    expect(() =>
      parseFileMetadata("avatar", { ...bannerPayload, fileKey: "avatars/u1/a" }),
    ).toThrow(ProfileFileError);
  });
});

describe("the resume rule", () => {
  const DOCX = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";

  it("accepts a PDF and a .docx, up to 10 MB", () => {
    expect(PROFILE_FILE_RULES.resume.mimeTypes).toEqual(["application/pdf", DOCX]);
    expect(PROFILE_FILE_RULES.resume.maxBytes).toBe(10 * 1024 * 1024);
    expect(
      parseUploadRequest("resume", { fileName: "cv.docx", mimeType: DOCX, sizeBytes: 1024 })
        .mimeType,
    ).toBe(DOCX);
  });

  it("refuses a .doc by type and by name with the re-save message", () => {
    const byType = () =>
      parseUploadRequest("resume", {
        fileName: "cv.doc",
        mimeType: "application/msword",
        sizeBytes: 1024,
      });
    const byName = () =>
      parseFileMetadata("resume", {
        fileKey: "resumes/u1/a",
        fileName: "CV.DOC",
        mimeType: "application/octet-stream",
        sizeBytes: 100,
      });

    expect(byType).toThrow("Simpan ulang sebagai .docx atau PDF.");
    expect(byName).toThrow("Simpan ulang sebagai .docx atau PDF.");
    for (const attempt of [byType, byName]) {
      try {
        attempt();
      } catch (error) {
        expect((error as ProfileFileError).code).toBe("profile_resume_doc_unsupported");
      }
    }
  });

  it("does not apply the .doc refusal to other kinds", () => {
    expect(() =>
      parseUploadRequest("certification", {
        fileName: "x.doc",
        mimeType: "application/msword",
        sizeBytes: 1024,
      }),
    ).toThrow("File type application/msword is not allowed for certification");
  });
});

describe("profileFileErrorStatus", () => {
  it("maps the resume codes to statuses", () => {
    expect(profileFileErrorStatus("profile_resume_doc_unsupported")).toBe(422);
    expect(profileFileErrorStatus("profile_resume_signature_mismatch")).toBe(422);
    expect(profileFileErrorStatus("profile_resume_not_found")).toBe(404);
  });

  it("maps codes to statuses", () => {
    expect(profileFileErrorStatus("profile_file_not_found")).toBe(404);
    expect(profileFileErrorStatus("profile_file_unavailable")).toBe(503);
    expect(profileFileErrorStatus("profile_file_too_large")).toBe(422);
    expect(profileFileErrorStatus("profile_file_type_not_allowed")).toBe(422);
    expect(profileFileErrorStatus("profile_file_invalid_payload")).toBe(400);
    expect(profileFileErrorStatus("profile_file_invalid_key")).toBe(400);
  });
});
