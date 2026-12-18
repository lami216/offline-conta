import type { RecoveryPublicConfig } from "./recovery-protocol.mjs";

// Only the verified operator's PUBLIC configuration can replace null here.
// No private material, arbitrary file paths or client-supplied trust on the reset endpoint.
export const recoveryAuthority: RecoveryPublicConfig | null = null;
