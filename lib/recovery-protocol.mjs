// This module runs in the Windows service and the offline support page.
// AKQ1: ephemeral uncompressed P-256 point | IV | encrypted fields | GCM tag.
// AKR1: P-256 SHA-256 signature over the canonical request, scoped to reset.
// Customer devices pin only the two public keys. Anyone can create a request.
// The operator must verify ownership separately before authorizing a reset.
const encoder = new TextEncoder();
const decoder = new TextDecoder("utf-8", {fatal:true});
const deriveCurve = {name:"ECDH", namedCurve:"P-256"};
const signCurve = {name:"ECDSA", namedCurve:"P-256"};
const signatureAlg = {name:"ECDSA", hash:"SHA-256"};
const aes = {name:"AES-GCM", length:256};
const iterations = 600_000;
const maxLifetime = 24 * 60 * 60 * 1000;
const fieldNames = ["licenseId", "storeId", "deviceId", "storeName", "userId", "username", "challenge", "expires"];
const requestDomain = encoder.encode("alkarna/account-recovery/request/v1");
const responseDomain = encoder.encode("alkarna/account-recovery/approve-password-reset/v1/");
const vaultDomain = encoder.encode("alkarna/account-recovery/operator-vault/v1");

function check(ok) {
  if (!ok) throw new Error("Invalid recovery data");
}
function exact(value, names) {
  check(value && typeof value === "object" && !Array.isArray(value) &&
    Object.keys(value).length === names.length && names.every(name => Object.hasOwn(value, name)));
}
function random(n) {
  return globalThis.crypto.getRandomValues(new Uint8Array(n));
}
function bytes(...parts) {
  const result = new Uint8Array(parts.reduce((n, part) => n + part.byteLength, 0));
  let offset = 0;
  for (const part of parts) {
    result.set(new Uint8Array(part), offset);
    offset += part.byteLength;
  }
  return result;
}
function encode(data) {
  return btoa(String.fromCharCode(...new Uint8Array(data)))
    .replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");
}
function decode(text, size) {
  check(typeof text === "string" && text.length <= 8192 && /^[A-Za-z0-9_-]+$/.test(text));
  const result = Uint8Array.from(atob(text.replaceAll("-", "+").replaceAll("_", "/")), ch => ch.charCodeAt(0));
  check((size === undefined || result.length === size) && encode(result) === text);
  return result;
}
function token(input, prefix) {
  check(typeof input === "string" && input.length <= 8192);
  const clean = input.replace(/\s+/gu, "");
  check(clean.startsWith(prefix) && clean.length <= 4096);
  const data = decode(clean.slice(prefix.length));
  if (prefix === "AKQ1.") check(data[0] === 4 && data.length > 65 + 12 + 16);
  else check(data.length === 64);
  return {clean, data};
}
function parseJson(text) {
  check(typeof text === "string" && text.length <= 16384);
  return JSON.parse(text.trim());
}
function publicPoint(key) {
  return {kty:"EC", crv:"P-256", x:key.x, y:key.y};
}
function rawPoint(key) {
  return bytes(Uint8Array.of(4), decode(key.x, 32), decode(key.y, 32));
}
function readPoint(jwk, secret = false) {
  const keys = ["kty", "crv", "x", "y"];
  if (secret) keys.push("d");
  exact(jwk, keys);
  check(jwk.kty === "EC" && jwk.crv === "P-256");
  rawPoint(jwk);
  if (!secret) return publicPoint(jwk);
  decode(jwk.d, 32).fill(0);
  return {...publicPoint(jwk), d:jwk.d};
}
function importEc(point, curve, uses) {
  return globalThis.crypto.subtle.importKey("jwk", point, curve, false, uses);
}

/** Validate public-only configuration. Reject reused keys, invalid points and extra fields. */
export async function normalizePublicConfig(input) {
  const config = typeof input === "string" ? parseJson(input) : input;
  exact(config, ["version", "encryption", "verification"]);
  check(config.version === 1);
  const encryption = readPoint(config.encryption);
  const verification = readPoint(config.verification);
  check(encryption.x !== verification.x);
  await Promise.all([
    importEc(encryption, deriveCurve, []),
    importEc(verification, signCurve, ["verify"]),
  ]);
  return {version:1, encryption, verification};
}

function readPrivateConfig(input) {
  exact(input, ["version", "decryption", "signing"]);
  check(input.version === 1);
  const decryption = readPoint(input.decryption, true);
  const signing = readPoint(input.signing, true);
  check(decryption.x !== signing.x);
  return {version:1, decryption, signing};
}

/** Derive the public configuration safe to send to the application developer. */
export async function publicFromPrivate(input) {
  const pair = readPrivateConfig(input);
  const [config] = await Promise.all([
    normalizePublicConfig({version:1, encryption:publicPoint(pair.decryption), verification:publicPoint(pair.signing)}),
    importEc(pair.decryption, deriveCurve, ["deriveBits"]),
    importEc(pair.signing, signCurve, ["sign"]),
  ]);
  return config;
}

/** Called in the separate operator tool. Never put privateConfig in builds or logs. */
export async function generateKeys() {
  const subtle = globalThis.crypto.subtle;
  const [enc, sig] = await Promise.all([
    subtle.generateKey(deriveCurve, true, ["deriveBits"]),
    subtle.generateKey(signCurve, true, ["sign", "verify"]),
  ]);
  const [a,b] = await Promise.all([subtle.exportKey("jwk", enc.privateKey), subtle.exportKey("jwk", sig.privateKey)]);
  const privateConfig = {version:1, decryption:{...publicPoint(a),d:a.d}, signing:{...publicPoint(b),d:b.d}};
  return {privateConfig, publicConfig:await publicFromPrivate(privateConfig)};
}

async function vaultKey(passphrase, salt, purpose) {
  check(typeof passphrase === "string" && passphrase.length <= 1024 &&
    [...passphrase.trim()].length >= 12 && decoder.decode(encoder.encode(passphrase)) === passphrase);
  const subtle = globalThis.crypto.subtle;
  const material = encoder.encode(passphrase);
  try {
    const base = await subtle.importKey("raw", material, "PBKDF2", false, ["deriveKey"]);
    return await subtle.deriveKey({name:"PBKDF2",hash:"SHA-256",salt,iterations}, base, aes, false, [purpose]);
  } finally { material.fill(0) }
}

/** Serialize only the encrypted operator vault. */
export async function lockKeys(privateConfig, passphrase) {
  const pair = readPrivateConfig(privateConfig);
  await publicFromPrivate(pair);
  const salt = random(16), iv = random(12);
  const key = await vaultKey(passphrase, salt, "encrypt");
  const clear = encoder.encode(JSON.stringify(pair));
  try {
    const box = await globalThis.crypto.subtle.encrypt({name:aes.name,iv,additionalData:vaultDomain,tagLength:128}, key, clear);
    return JSON.stringify({schema:"alkarna-recovery-vault",version:1,salt:encode(salt),iv:encode(iv),box:encode(box)});
  } finally { clear.fill(0) }
}

/** Unlock an operator vault in memory. */
export async function unlockKeys(encryptedJSONText, passphrase) {
  const envelope = parseJson(encryptedJSONText);
  exact(envelope, ["schema", "version", "salt", "iv", "box"]);
  check(envelope.schema === "alkarna-recovery-vault" && envelope.version === 1);
  const salt = decode(envelope.salt,16), iv = decode(envelope.iv,12), box = decode(envelope.box);
  const key = await vaultKey(passphrase, salt, "decrypt");
  const clear = await globalThis.crypto.subtle.decrypt({name:aes.name,iv,additionalData:vaultDomain,tagLength:128}, key, box);
  try {
    const pair = readPrivateConfig(parseJson(decoder.decode(clear)));
    await publicFromPrivate(pair);
    return pair;
  } finally { new Uint8Array(clear).fill(0) }
}

function validateFields(fields) {
  exact(fields, fieldNames);
  for (const name of fieldNames.slice(0,6)) {
    const value = fields[name];
    check(typeof value === "string" && value.length <= 512 && value.trim().length > 0 &&
      !/[\p{Cc}\u202a-\u202e\u2066-\u2069]/u.test(value) &&
      decoder.decode(encoder.encode(value)) === value);
  }
  check(typeof fields.challenge === "string" && /^[A-Za-z0-9_-]{16,128}$/.test(fields.challenge));
  const now = Date.now();
  check(Number.isSafeInteger(fields.expires) && fields.expires > now && fields.expires <= now + maxLifetime);
  return fields;
}
async function transportKey(privateKey, peer, point, config, iv, purpose) {
  const subtle = globalThis.crypto.subtle;
  const shared = await subtle.deriveBits({name:"ECDH",public:peer}, privateKey, 256);
  const context = bytes(requestDomain,point,rawPoint(config.encryption),rawPoint(config.verification));
  try {
    const base = await subtle.importKey("raw", shared, "HKDF", false, ["deriveKey"]);
    return await subtle.deriveKey({name:"HKDF",hash:"SHA-256",salt:iv,info:context}, base, aes, false, [purpose]);
  } finally { new Uint8Array(shared).fill(0) }
}

/** Call only after verifying the local license and selecting the actual account. */
export async function createRequest(fields, publicConfig) {
  const data = validateFields({challenge:encode(random(16)), ...fields});
  const config = await normalizePublicConfig(publicConfig);
  const subtle = globalThis.crypto.subtle;
  const [pair, recipient] = await Promise.all([
    subtle.generateKey(deriveCurve, false, ["deriveBits"]),
    importEc(config.encryption, deriveCurve, []),
  ]);
  const point = new Uint8Array(await subtle.exportKey("raw", pair.publicKey));
  const iv = random(12);
  const key = await transportKey(pair.privateKey, recipient, point, config, iv, "encrypt");
  const clear = encoder.encode(JSON.stringify(fieldNames.map(name => data[name])));
  try {
    const box = await subtle.encrypt({name:aes.name,iv,additionalData:requestDomain,tagLength:128}, key, clear);
    const text = "AKQ1." + encode(bytes(point,iv,box));
    check(text.length <= 4096);
    return text;
  } finally { clear.fill(0) }
}

/** Decrypt for the operator. Display these values as untrusted plain text only. */
export async function openRequest(text, privateConfig) {
  const {data} = token(text, "AKQ1.");
  const pair = readPrivateConfig(privateConfig);
  const config = await publicFromPrivate(pair);
  const subtle = globalThis.crypto.subtle;
  const point = data.slice(0,65), iv = data.slice(65,77);
  const [privateKey, peer] = await Promise.all([
    importEc(pair.decryption, deriveCurve, ["deriveBits"]),
    subtle.importKey("raw", point, deriveCurve, false, []),
  ]);
  const key = await transportKey(privateKey, peer, point, config, iv, "decrypt");
  const clear = await subtle.decrypt({name:aes.name,iv,additionalData:requestDomain,tagLength:128}, key, data.slice(77));
  try {
    const values = parseJson(decoder.decode(clear));
    check(Array.isArray(values) && values.length === fieldNames.length);
    return validateFields(Object.fromEntries(fieldNames.map((name,i) => [name,values[i]])));
  } finally { new Uint8Array(clear).fill(0) }
}

/** Issue only after independently verifying the owner. Sign the exact pending request. */
export async function signResponse(text, privateConfig) {
  const {clean} = token(text, "AKQ1.");
  const pair = readPrivateConfig(privateConfig);
  await openRequest(clean, pair);
  const signer = await importEc(pair.signing, signCurve, ["sign"]);
  const signature = await globalThis.crypto.subtle.sign(signatureAlg, signer, bytes(responseDomain, encoder.encode(clean)));
  return "AKR1." + encode(signature);
}

/** Checks the signature only. The desktop enforces pending request, expiry,
 * current account, attempts and one-use consumption in its local transaction. */
export async function verifyResponse(requestText, responseText, publicConfig) {
  try {
    const {clean} = token(requestText, "AKQ1.");
    const {data} = token(responseText, "AKR1.");
    const config = await normalizePublicConfig(publicConfig);
    const verifier = await importEc(config.verification, signCurve, ["verify"]);
    return await globalThis.crypto.subtle.verify(signatureAlg, verifier, data, bytes(responseDomain, encoder.encode(clean)));
  } catch { return false }
}
