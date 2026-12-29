// python-compatible random.Random(str) — mt19937 seeded the way
// cpython seeds a str (version 2: int.from_bytes(utf8 +
// sha512(utf8).digest()) — big-endian int — then init_by_array
// over its little-endian 32-bit words). era-leak decisions are
// deterministic per artifact
// key; the bun port must agree with python on existing keys or a
// retry could leak to a different era than the first attempt did.
// verified against cpython values in tests/aohell-js.test.mjs.
import { createHash } from 'node:crypto';

const N = 624, M = 397;
const MATRIX_A = 0x9908b0df, UPPER_MASK = 0x80000000, LOWER_MASK = 0x7fffffff;

export function pythonRandom(seedString) {
  const bytes = Buffer.from(seedString, 'utf8');
  const digest = createHash('sha512').update(bytes).digest();
  const seedBytes = Buffer.concat([bytes, digest]);
  // big-endian int -> little-endian words: walk bytes backwards
  const key = [];
  for (let end = seedBytes.length; end > 0; end -= 4) {
    let word = 0;
    for (let j = 0; j < 4 && end - 1 - j >= 0; j++)
      word |= seedBytes[end - 1 - j] << (8 * j);
    key.push(word >>> 0);
  }
  // cpython drops leading zero words of the big int; a str seed's
  // top word is a sha512 byte, zero only by 1/2^32 chance — trim
  // anyway for exactness.
  while (key.length > 1 && key.at(-1) === 0) key.pop();

  const mt = new Uint32Array(N);
  const initGenrand = (s) => {
    mt[0] = s >>> 0;
    for (let i = 1; i < N; i++)
      mt[i] = (Math.imul(1812433253, mt[i - 1] ^ (mt[i - 1] >>> 30)) + i) >>> 0;
  };
  initGenrand(19650218);
  let i = 1, j = 0;
  let k = Math.max(N, key.length);
  for (; k > 0; k--) {
    mt[i] = ((mt[i] ^ Math.imul(mt[i - 1] ^ (mt[i - 1] >>> 30), 1664525))
      + key[j] + j) >>> 0;
    i++; j++;
    if (i >= N) { mt[0] = mt[N - 1]; i = 1; }
    if (j >= key.length) j = 0;
  }
  for (k = N - 1; k > 0; k--) {
    mt[i] = ((mt[i] ^ Math.imul(mt[i - 1] ^ (mt[i - 1] >>> 30), 1566083941))
      - i) >>> 0;
    i++;
    if (i >= N) { mt[0] = mt[N - 1]; i = 1; }
  }
  mt[0] = 0x80000000;
  let index = N;

  const genrandInt32 = () => {
    if (index >= N) {
      for (let kk = 0; kk < N - M; kk++) {
        const y = (mt[kk] & UPPER_MASK) | (mt[kk + 1] & LOWER_MASK);
        mt[kk] = mt[kk + M] ^ (y >>> 1) ^ (y & 1 ? MATRIX_A : 0);
      }
      for (let kk = N - M; kk < N - 1; kk++) {
        const y = (mt[kk] & UPPER_MASK) | (mt[kk + 1] & LOWER_MASK);
        mt[kk] = mt[kk + M - N] ^ (y >>> 1) ^ (y & 1 ? MATRIX_A : 0);
      }
      const y = (mt[N - 1] & UPPER_MASK) | (mt[0] & LOWER_MASK);
      mt[N - 1] = mt[M - 1] ^ (y >>> 1) ^ (y & 1 ? MATRIX_A : 0);
      index = 0;
    }
    let y = mt[index++];
    y ^= y >>> 11;
    y ^= (y << 7) & 0x9d2c5680;
    y ^= (y << 15) & 0xefc60000;
    y ^= y >>> 18;
    return y >>> 0;
  };
  // cpython random(): genrand_res53
  return () => {
    const a = genrandInt32() >>> 5;
    const b = genrandInt32() >>> 6;
    return (a * 67108864 + b) / 9007199254740992;
  };
}
