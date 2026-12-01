import { scrypt, timingSafeEqual } from "node:crypto";

/**
 * Verifies passwords stored by `sfe admin set-user` (Python hashlib.scrypt):
 *   scrypt$N$r$p$<salt base64>$<hash base64>
 */
export function verifyPassword(password: string, stored: string): Promise<boolean> {
  const parts = stored.split("$");
  if (parts.length !== 6 || parts[0] !== "scrypt") return Promise.resolve(false);
  const [, n, r, p, saltB64, hashB64] = parts;
  const salt = Buffer.from(saltB64, "base64");
  const expected = Buffer.from(hashB64, "base64");
  return new Promise((resolve) => {
    scrypt(password, salt, expected.length, { N: Number(n), r: Number(r), p: Number(p), maxmem: 2 ** 26 }, (err, key) => {
      if (err) return resolve(false);
      resolve(key.length === expected.length && timingSafeEqual(key, expected));
    });
  });
}

/** Burn comparable time when the user does not exist (no account enumeration by timing). */
export const DUMMY_HASH =
  "scrypt$32768$8$1$AAAAAAAAAAAAAAAAAAAAAA==$AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA==";
