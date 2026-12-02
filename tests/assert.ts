// Mini framework de testes (sem dependências).
let passed = 0;
let failed = 0;

export function test(name: string, fn: () => void | Promise<void>): void {
  queue.push({ name, fn });
}

const queue: { name: string; fn: () => void | Promise<void> }[] = [];

export function assertEq<T>(actual: T, expected: T, msg = ''): void {
  const a = JSON.stringify(actual);
  const e = JSON.stringify(expected);
  if (a !== e) throw new Error(`${msg ? msg + ': ' : ''}esperado ${e}, obtido ${a}`);
}

export function assert(cond: unknown, msg: string): void {
  if (!cond) throw new Error(msg);
}

export async function done(): Promise<void> {
  for (const { name, fn } of queue) {
    try {
      await fn();
      passed++;
      console.log(`  ✓ ${name}`);
    } catch (e) {
      failed++;
      console.log(`  ✗ ${name}\n      ${(e as Error).message}`);
    }
  }
  console.log(`${passed} ok, ${failed} falha(s)`);
  if (failed) process.exit(1);
}
