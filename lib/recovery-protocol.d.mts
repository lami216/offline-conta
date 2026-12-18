export interface RecoveryPublicPoint {
  kty: "EC";
  crv: "P-256";
  x: string;
  y: string;
}
export interface RecoveryPublicConfig {
  version: 1;
  encryption: RecoveryPublicPoint;
  verification: RecoveryPublicPoint;
}
export interface RecoveryPrivateConfig {
  version: 1;
  decryption: RecoveryPublicPoint & { d: string };
  signing: RecoveryPublicPoint & { d: string };
}
export interface RecoveryFields {
  licenseId: string;
  storeId: string;
  deviceId: string;
  storeName: string;
  userId: string;
  username: string;
  challenge?: string;
  /** UTC Unix epoch milliseconds, up to 24 hours ahead. */
  expires: number;
}
export function normalizePublicConfig(input: unknown): Promise<RecoveryPublicConfig>;
export function publicFromPrivate(input: RecoveryPrivateConfig): Promise<RecoveryPublicConfig>;
export function generateKeys(): Promise<{publicConfig: RecoveryPublicConfig; privateConfig: RecoveryPrivateConfig}>;
export function lockKeys(privateConfig: RecoveryPrivateConfig, passphrase: string): Promise<string>;
export function unlockKeys(encryptedJSONText: string, passphrase: string): Promise<RecoveryPrivateConfig>;
export function createRequest(fields: RecoveryFields, publicConfig: unknown): Promise<string>;
export function openRequest(text: string, privateConfig: RecoveryPrivateConfig): Promise<Required<RecoveryFields>>;
export function signResponse(text: string, privateConfig: RecoveryPrivateConfig): Promise<string>;
/** The caller checks expiry and must consume the exact pending request once. */
export function verifyResponse(requestText: string, responseText: string, publicConfig: unknown): Promise<boolean>;
