import type { WordsByLanguage } from "../words";

type ProfileEditWords = {
  pageSubLine: string;
  addressHeading: string;
  usernameLabel: string;
  identityHeading: string;
  profilePhotoLabel: string;
  profilePhotoHintName: string;
  profileCoverLabel: string;
  profileCoverHintName: string;
  displayNameLabel: string;
  locationLabel: string;
  bioLabel: string;
  unsavedNote: string;
  saveButton: string;
  profileSavedToast: string;
  profileSaveFailed: string;
  connectionFailed: string;
  // A key "<code>.<field>" holds the sentence for a refusal about one field.
  refusals: Record<
    | "profile_invalid_value.username"
    | "profile_invalid_value.displayName"
    | "profile_invalid_value.location"
    | "profile_invalid_value.bio"
    | "profile_username_reserved"
    | "profile_username_taken"
    | "profile_username_conflicts_with_institution",
    string
  >;
  privateDetails: {
    heading: string;
    hintName: string;
    hint: string;
    saveRefused: string;
    savedToast: string;
    connectionFailed: string;
  };
};

export const PROFILE_EDIT_WORDS: WordsByLanguage<ProfileEditWords> = {
  id: {
    pageSubLine:
      "Perbarui identitas publik dan detail peran Anda. Bidang yang terkunci membutuhkan verifikasi peran terkait.",
    addressHeading: "Alamat profil publik",
    usernameLabel: "Username",
    identityHeading: "Identitas publik",
    profilePhotoLabel: "Foto profil",
    profilePhotoHintName: "Info foto profil",
    profileCoverLabel: "Sampul profil",
    profileCoverHintName: "Info sampul profil",
    displayNameLabel: "Nama tampil",
    locationLabel: "Lokasi",
    bioLabel: "Bio",
    unsavedNote: "Belum disimpan",
    saveButton: "Simpan",
    profileSavedToast: "Profil berhasil disimpan.",
    profileSaveFailed: "Gagal menyimpan profil. Coba lagi.",
    connectionFailed: "Gagal terhubung ke server. Coba lagi.",
    refusals: {
      "profile_invalid_value.username":
        "Username tidak valid. Gunakan 3 sampai 30 huruf kecil, angka, atau garis bawah.",
      "profile_invalid_value.displayName": "Nama tampil maksimal 120 karakter.",
      "profile_invalid_value.location": "Lokasi maksimal 120 karakter.",
      "profile_invalid_value.bio": "Bio maksimal 300 karakter.",
      profile_username_reserved: "Username ini tidak tersedia.",
      profile_username_taken: "Username sudah dipakai akun lain.",
      profile_username_conflicts_with_institution:
        "Username ini sudah dipakai oleh institusi. Pilih username lain.",
    },
    privateDetails: {
      heading: "Data pribadi",
      hintName: "Info data pribadi",
      hint: "Data ini tidak pernah tampil di profil publik Anda.",
      saveRefused: "Gagal menyimpan data. Periksa kembali isian Anda.",
      savedToast: "Data pribadi berhasil disimpan.",
      connectionFailed: "Gagal menyimpan data karena gangguan koneksi.",
    },
  },
  en: {
    pageSubLine:
      "Update your public identity and the details of your roles. A locked field needs the verification of its role.",
    addressHeading: "Public profile address",
    usernameLabel: "Username",
    identityHeading: "Public identity",
    profilePhotoLabel: "Profile photo",
    profilePhotoHintName: "About the profile photo",
    profileCoverLabel: "Profile cover",
    profileCoverHintName: "About the profile cover",
    displayNameLabel: "Display name",
    locationLabel: "Location",
    bioLabel: "Bio",
    unsavedNote: "Not saved yet",
    saveButton: "Save",
    profileSavedToast: "Profile saved.",
    profileSaveFailed: "Could not save the profile. Try again.",
    connectionFailed: "Could not reach the server. Try again.",
    refusals: {
      "profile_invalid_value.username":
        "This username is not valid. Use 3 to 30 lowercase letters, numbers or underscores.",
      "profile_invalid_value.displayName": "A display name has 120 characters at most.",
      "profile_invalid_value.location": "A location has 120 characters at most.",
      "profile_invalid_value.bio": "A bio has 300 characters at most.",
      profile_username_reserved: "This username is not available.",
      profile_username_taken: "This username is already used by another account.",
      profile_username_conflicts_with_institution:
        "This username is already used by an institution. Choose another one.",
    },
    privateDetails: {
      heading: "Private details",
      hintName: "About the private details",
      hint: "These details are never shown on your public profile.",
      saveRefused: "Could not save the details. Check what you filled in.",
      savedToast: "Private details saved.",
      connectionFailed: "Could not save the details because of a connection problem.",
    },
  },
};
