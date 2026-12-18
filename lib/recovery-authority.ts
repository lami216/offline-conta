import type { RecoveryPublicConfig } from "./recovery-protocol.mjs";

// Public keys only. Existing store-specific trust remains in SQLite.
export const recoveryAuthority: RecoveryPublicConfig = {
  "version": 1,
  "encryption": {
    "kty": "EC",
    "crv": "P-256",
    "x": "MZQjtHoRgkwpvI4M_WtZfM2l1l5bPdUFs9DrAERjlgo",
    "y": "c_IB02dEUq_hseNex7828XtRsBCu7WWAcZSVXvwhlXY"
  },
  "verification": {
    "kty": "EC",
    "crv": "P-256",
    "x": "mPZA1jjDFqIEfl-hkZkkgDkdjowM8VDlbJUdEXIxZDk",
    "y": "kWBIiTfUc-gjzQU9jDuMahtbX8F7RFUURHFCFCbBZVk"
  }
};
