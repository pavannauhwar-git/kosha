// Round half AWAY from zero so positive and negative amounts of equal
// magnitude are symmetric (Math.round rounds toward +∞ on .5 ties, which makes
// e.g. 1.235 and -1.235 fail to cancel). This is the conventional rounding for
// money handling.
function roundHalfAwayFromZero(x) {
  return Math.sign(x) * Math.round(Math.abs(x));
}

export function fromRupees(n) {
  if (n === null || n === undefined || n === '') return 0n;
  const num = Number(n);
  if (Number.isNaN(num) || !Number.isFinite(num)) return 0n;
  return BigInt(roundHalfAwayFromZero(num * 100));
}

export function toRupees(p) {
  if (p === null || p === undefined) return 0;
  return Number(p) / 100;
}


export function divEvenly(total, n) {
  if (n == null || n === '') return [];
  const count = Number(n);
  if (!Number.isInteger(count) || count <= 0) return [];

  const totalBig = BigInt(total || 0n);
  const numShares = BigInt(count);

  const base = totalBig / numShares;
  const remainder = totalBig % numShares;

  const result = Array(count).fill(base);
  const absRemainder = remainder < 0n ? -remainder : remainder;
  const sign = remainder < 0n ? -1n : 1n;

  for (let i = 0; i < Number(absRemainder); i++) {
    result[i] += sign;
  }

  return result;
}

export function round2(n) {
  return toRupees(fromRupees(n));
}
