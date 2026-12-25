import type { WordsByLanguage } from "../words";

// What one repeating section says about its entries. The nouns differ by place, so each place has
// its own entry.
type EntrySectionWords = {
  addName: string;
  entryHeading: (entryNumber: number) => string;
  removeQuestion: string;
  removeButton: string;
  deleteName: (entryName: string) => string;
  editName: (entryName: string) => string;
  added: string;
  updated: string;
};

type ProfileCollectionWords = {
  saveButton: string;
  cancelButton: string;
  entryDeleted: string;
  removeBody: (entryName: string) => string;
  connectionFailed: string;
  // A key "<code>.<field>" holds the sentence for a refusal about one field.
  refusals: Record<
    | "profile_collection_invalid_value"
    | "profile_collection_not_found"
    | "profile_collection_duplicate.name"
    | "profile_collection_duplicate.platform"
    | "profile_collection_limit_reached",
    string
  >;
  // The sentence for a refusal with no sentence of its own, by the request that was refused.
  fallbacks: Record<"POST" | "PUT" | "PATCH" | "DELETE", string>;
  experience: EntrySectionWords & {
    titleLabel: string;
    organizationLabel: string;
    locationLabel: string;
    startLabel: string;
    endLabel: string;
    currentLabel: string;
    descriptionLabel: string;
  };
  education: EntrySectionWords & {
    schoolLabel: string;
    degreeLabel: string;
    fieldOfStudyLabel: string;
    startYearLabel: string;
    endYearLabel: string;
  };
  skill: {
    addPlaceholder: string;
    addName: string;
    nameLabel: string;
    added: string;
    handleName: (skillName: string, position: number) => string;
    unlinkName: (linkedTitle: string, skillName: string) => string;
    linkName: (skillName: string) => string;
    linkPlaceholder: string;
    experienceOption: (title: string) => string;
    certificationOption: (title: string) => string;
    deleteName: (skillName: string) => string;
  };
  certification: EntrySectionWords & {
    nameLabel: string;
    issuerLabel: string;
    issueDateLabel: string;
    expiryDateLabel: string;
    credentialIdLabel: string;
    credentialUrlLabel: string;
    fileLine: (fileName: string) => string;
    noFile: string;
    viewLink: string;
    chooseFileButton: string;
    replaceFileName: string;
    deleteFileButton: string;
    fileUploaded: string;
    fileDeleted: string;
  };
  socialLink: EntrySectionWords;
};

export const PROFILE_COLLECTION_WORDS: WordsByLanguage<ProfileCollectionWords> = {
  id: {
    saveButton: "Simpan",
    cancelButton: "Batal",
    entryDeleted: "Entri dihapus.",
    removeBody: (entryName) => `“${entryName}” akan dihapus dari profil Anda.`,
    connectionFailed: "Gagal terhubung ke server. Coba lagi.",
    refusals: {
      profile_collection_invalid_value: "Gagal menyimpan data. Periksa kembali isian Anda.",
      profile_collection_not_found: "Entri ini sudah tidak ada. Muat ulang halaman.",
      "profile_collection_duplicate.name": "Keahlian ini sudah ditambahkan.",
      "profile_collection_duplicate.platform": "Tautan untuk platform ini sudah ditambahkan.",
      profile_collection_limit_reached: "Satu bagian paling banyak berisi 50 entri.",
    },
    fallbacks: {
      POST: "Gagal menambahkan entri. Coba lagi.",
      PUT: "Gagal menyimpan urutan. Coba lagi.",
      PATCH: "Gagal menyimpan perubahan. Coba lagi.",
      DELETE: "Gagal menghapus entri. Coba lagi.",
    },
    experience: {
      addName: "Tambah pengalaman",
      entryHeading: (entryNumber) => `Pengalaman ${entryNumber}`,
      removeQuestion: "Hapus pengalaman ini?",
      removeButton: "Hapus pengalaman",
      deleteName: (entryName) => `Hapus pengalaman ${entryName}`,
      editName: (entryName) => `Ubah pengalaman ${entryName}`,
      added: "Pengalaman ditambahkan.",
      updated: "Pengalaman diperbarui.",
      titleLabel: "Jabatan",
      organizationLabel: "Organisasi",
      locationLabel: "Lokasi",
      startLabel: "Mulai",
      endLabel: "Selesai",
      currentLabel: "Masih berjalan",
      descriptionLabel: "Deskripsi",
    },
    education: {
      addName: "Tambah pendidikan",
      entryHeading: (entryNumber) => `Pendidikan ${entryNumber}`,
      removeQuestion: "Hapus pendidikan ini?",
      removeButton: "Hapus pendidikan",
      deleteName: (entryName) => `Hapus pendidikan ${entryName}`,
      editName: (entryName) => `Ubah pendidikan ${entryName}`,
      added: "Pendidikan ditambahkan.",
      updated: "Pendidikan diperbarui.",
      schoolLabel: "Institusi",
      degreeLabel: "Gelar",
      fieldOfStudyLabel: "Jurusan",
      startYearLabel: "Tahun mulai",
      endYearLabel: "Tahun lulus",
    },
    skill: {
      addPlaceholder: "Tambah keahlian",
      addName: "Tambah keahlian",
      nameLabel: "Nama keahlian",
      added: "Keahlian ditambahkan.",
      handleName: (skillName, position) =>
        `Pindahkan ${skillName}, urutan ${position}. Tekan panah atas atau bawah.`,
      unlinkName: (linkedTitle, skillName) => `Lepas ${linkedTitle} dari ${skillName}`,
      linkName: (skillName) => `Tautkan ${skillName}`,
      linkPlaceholder: "Tautkan ke pengalaman atau sertifikasi",
      experienceOption: (title) => `Pengalaman: ${title}`,
      certificationOption: (title) => `Sertifikasi: ${title}`,
      deleteName: (skillName) => `Hapus keahlian ${skillName}`,
    },
    certification: {
      addName: "Tambah sertifikasi",
      entryHeading: (entryNumber) => `Sertifikasi ${entryNumber}`,
      removeQuestion: "Hapus sertifikasi ini?",
      removeButton: "Hapus sertifikasi",
      deleteName: (entryName) => `Hapus sertifikasi ${entryName}`,
      editName: (entryName) => `Ubah sertifikasi ${entryName}`,
      added: "Sertifikasi ditambahkan.",
      updated: "Sertifikasi diperbarui.",
      nameLabel: "Nama sertifikat",
      issuerLabel: "Penerbit",
      issueDateLabel: "Tanggal terbit",
      expiryDateLabel: "Berlaku sampai",
      credentialIdLabel: "ID kredensial",
      credentialUrlLabel: "URL kredensial",
      fileLine: (fileName) => `Berkas: ${fileName}`,
      noFile: "Belum ada berkas",
      viewLink: "Lihat",
      chooseFileButton: "Unggah",
      replaceFileName: "Unggah berkas pengganti",
      deleteFileButton: "Hapus berkas",
      fileUploaded: "Berkas sertifikat diunggah.",
      fileDeleted: "Berkas sertifikat dihapus.",
    },
    socialLink: {
      addName: "Tambah tautan",
      entryHeading: (entryNumber) => `Tautan ${entryNumber}`,
      removeQuestion: "Hapus tautan ini?",
      removeButton: "Hapus tautan",
      deleteName: (entryName) => `Hapus tautan ${entryName}`,
      editName: (entryName) => `Ubah tautan ${entryName}`,
      added: "Tautan ditambahkan.",
      updated: "Tautan diperbarui.",
    },
  },
  en: {
    saveButton: "Save",
    cancelButton: "Cancel",
    entryDeleted: "Entry deleted.",
    removeBody: (entryName) => `“${entryName}” will be deleted from your profile.`,
    connectionFailed: "Could not reach the server. Try again.",
    refusals: {
      profile_collection_invalid_value: "Could not save the details. Check what you filled in.",
      profile_collection_not_found: "This entry no longer exists. Reload the page.",
      "profile_collection_duplicate.name": "This skill has already been added.",
      "profile_collection_duplicate.platform": "A link for this platform has already been added.",
      profile_collection_limit_reached: "One section holds 50 entries at most.",
    },
    fallbacks: {
      POST: "Could not add the entry. Try again.",
      PUT: "Could not save the order. Try again.",
      PATCH: "Could not save the changes. Try again.",
      DELETE: "Could not delete the entry. Try again.",
    },
    experience: {
      addName: "Add experience",
      entryHeading: (entryNumber) => `Experience ${entryNumber}`,
      removeQuestion: "Delete this experience?",
      removeButton: "Delete experience",
      deleteName: (entryName) => `Delete experience ${entryName}`,
      editName: (entryName) => `Edit experience ${entryName}`,
      added: "Experience added.",
      updated: "Experience updated.",
      titleLabel: "Position",
      organizationLabel: "Organization",
      locationLabel: "Location",
      startLabel: "Start",
      endLabel: "End",
      currentLabel: "Still ongoing",
      descriptionLabel: "Description",
    },
    education: {
      addName: "Add education",
      entryHeading: (entryNumber) => `Education ${entryNumber}`,
      removeQuestion: "Delete this education entry?",
      removeButton: "Delete education entry",
      deleteName: (entryName) => `Delete education entry ${entryName}`,
      editName: (entryName) => `Edit education entry ${entryName}`,
      added: "Education added.",
      updated: "Education updated.",
      schoolLabel: "Institution",
      degreeLabel: "Degree",
      fieldOfStudyLabel: "Field of study",
      startYearLabel: "Start year",
      endYearLabel: "Graduation year",
    },
    skill: {
      addPlaceholder: "Add a skill",
      addName: "Add a skill",
      nameLabel: "Name of the skill",
      added: "Skill added.",
      handleName: (skillName, position) =>
        `Move ${skillName}, position ${position}. Press the up or down arrow.`,
      unlinkName: (linkedTitle, skillName) => `Unlink ${linkedTitle} from ${skillName}`,
      linkName: (skillName) => `Link ${skillName}`,
      linkPlaceholder: "Link to an experience or a certification",
      experienceOption: (title) => `Experience: ${title}`,
      certificationOption: (title) => `Certification: ${title}`,
      deleteName: (skillName) => `Delete skill ${skillName}`,
    },
    certification: {
      addName: "Add certification",
      entryHeading: (entryNumber) => `Certification ${entryNumber}`,
      removeQuestion: "Delete this certification?",
      removeButton: "Delete certification",
      deleteName: (entryName) => `Delete certification ${entryName}`,
      editName: (entryName) => `Edit certification ${entryName}`,
      added: "Certification added.",
      updated: "Certification updated.",
      nameLabel: "Name of the certificate",
      issuerLabel: "Issuer",
      issueDateLabel: "Issue date",
      expiryDateLabel: "Valid until",
      credentialIdLabel: "Credential ID",
      credentialUrlLabel: "Credential URL",
      fileLine: (fileName) => `File: ${fileName}`,
      noFile: "No file yet",
      viewLink: "View",
      chooseFileButton: "Choose file",
      replaceFileName: "Choose file to replace the current one",
      deleteFileButton: "Delete file",
      fileUploaded: "Certificate file uploaded.",
      fileDeleted: "Certificate file deleted.",
    },
    socialLink: {
      addName: "Add link",
      entryHeading: (entryNumber) => `Link ${entryNumber}`,
      removeQuestion: "Delete this link?",
      removeButton: "Delete link",
      deleteName: (entryName) => `Delete link ${entryName}`,
      editName: (entryName) => `Edit link ${entryName}`,
      added: "Link added.",
      updated: "Link updated.",
    },
  },
};
