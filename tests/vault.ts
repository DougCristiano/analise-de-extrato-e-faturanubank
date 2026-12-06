// Testes da criptografia dos dados salvos.
import { deriveKey, isEnvelope, newSalt, seal, unseal, WrongPassword } from '../src/core/crypto.ts';
import { assert, assertEq, done, test } from './assert.ts';

const ITER = 2000; // rápido nos testes; o app usa 600 mil

test('abre com a senha certa e recusa a errada', async () => {
  const salt = newSalt();
  const key = await deriveKey('minha senha', salt, ITER);
  const env = await seal(key, salt, ITER, '{"ok":"çãé"}');
  assert(isEnvelope(env), 'envelope válido');
  assert(!env.ct.includes('ok'), 'texto cifrado');
  assertEq(await unseal(await deriveKey('minha senha', salt, ITER), env), '{"ok":"çãé"}');
  let err: unknown;
  try {
    await unseal(await deriveKey('outra', salt, ITER), env);
  } catch (e) {
    err = e;
  }
  assert(err instanceof WrongPassword, 'senha errada');
});

test('cada gravação usa um IV novo', async () => {
  const salt = newSalt();
  const key = await deriveKey('x'.repeat(8), salt, ITER);
  const a = await seal(key, salt, ITER, 'mesmo texto');
  const b = await seal(key, salt, ITER, 'mesmo texto');
  assert(a.iv !== b.iv && a.ct !== b.ct, 'IV e texto cifrado mudam');
});

test('texto adulterado não abre', async () => {
  const salt = newSalt();
  const key = await deriveKey('senha123', salt, ITER);
  const env = await seal(key, salt, ITER, 'dados');
  const bytes = atob(env.ct).split('');
  bytes[0] = String.fromCharCode(bytes[0].charCodeAt(0) ^ 1);
  let failed = false;
  try {
    await unseal(key, { ...env, ct: btoa(bytes.join('')) });
  } catch {
    failed = true;
  }
  assert(failed, 'adulteração detectada');
});

test('reconhece só envelopes válidos', () => {
  assert(!isEnvelope({ statements: [] }), 'dados abertos');
  assert(!isEnvelope({ vault: 1, kdf: 'PBKDF2-SHA256', iter: 10, salt: 'a', iv: 'b', ct: 'c' }), 'poucas iterações');
});

done();
