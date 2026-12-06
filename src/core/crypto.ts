// Criptografia dos dados salvos: AES-GCM 256 com chave derivada da senha por PBKDF2-SHA256.
// Usa só a Web Crypto do navegador/webview (nada sai do computador).

export interface Envelope {
  vault: 1;
  kdf: 'PBKDF2-SHA256';
  iter: number;
  salt: string; // base64
  iv: string; // base64
  ct: string; // base64 (texto cifrado + tag)
}

/** Iterações do PBKDF2 (recomendação OWASP para SHA-256). */
export const ITERATIONS = 600_000;
export const MIN_PASSWORD = 6;

function b64(bytes: Uint8Array): string {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

function unb64(s: string): Uint8Array<ArrayBuffer> {
  const bin = atob(s);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

export function isEnvelope(x: unknown): x is Envelope {
  const e = x as Envelope;
  return !!e && typeof e === 'object' && e.vault === 1 && e.kdf === 'PBKDF2-SHA256' && typeof e.salt === 'string' && typeof e.iv === 'string' && typeof e.ct === 'string' && Number.isInteger(e.iter) && e.iter >= 1000;
}

export function newSalt(): string {
  return b64(crypto.getRandomValues(new Uint8Array(16)));
}

export async function deriveKey(password: string, salt: string, iter = ITERATIONS): Promise<CryptoKey> {
  const base = await crypto.subtle.importKey('raw', new TextEncoder().encode(password.normalize('NFC')), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey({ name: 'PBKDF2', hash: 'SHA-256', salt: unb64(salt), iterations: iter }, base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}

export async function seal(key: CryptoKey, salt: string, iter: number, plaintext: string): Promise<Envelope> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, new TextEncoder().encode(plaintext)));
  return { vault: 1, kdf: 'PBKDF2-SHA256', iter, salt, iv: b64(iv), ct: b64(ct) };
}

/** Lança WrongPassword se a senha (chave) não abrir o envelope. */
export async function unseal(key: CryptoKey, env: Envelope): Promise<string> {
  try {
    const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: unb64(env.iv) }, key, unb64(env.ct));
    return new TextDecoder().decode(pt);
  } catch {
    throw new WrongPassword();
  }
}

export class WrongPassword extends Error {
  constructor() {
    super('Senha incorreta.');
    this.name = 'WrongPassword';
  }
}
