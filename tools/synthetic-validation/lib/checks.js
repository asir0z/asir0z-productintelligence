// Minimal assertion collector — every check is recorded (pass or fail) with
// its expected/actual so the machine-readable report can show exactly what
// was verified, not just a count.

export function makeCollector(context) {
  const results = [];
  function check(name, pass, expected, actual, extra) {
    results.push({ context, name, pass: Boolean(pass), expected, actual, ...(extra ? { extra } : {}) });
    return Boolean(pass);
  }
  return {
    check,
    eq(name, expected, actual) {
      return check(name, deepEq(expected, actual), expected, actual);
    },
    ok(name, actual, note) {
      return check(name, Boolean(actual), note ?? 'truthy', actual);
    },
    results,
    summary() {
      const pass = results.filter((r) => r.pass).length;
      return { total: results.length, pass, fail: results.length - pass };
    },
  };
}

export function deepEq(a, b) {
  if (a === b) return true;
  if (typeof a !== typeof b) return false;
  if (a && b && typeof a === 'object') {
    const ak = Object.keys(a);
    const bk = Object.keys(b);
    if (ak.length !== bk.length) return false;
    return ak.every((k) => deepEq(a[k], b[k]));
  }
  return false;
}

export function approx(a, b, tol = 1e-6) {
  return typeof a === 'number' && typeof b === 'number' && Math.abs(a - b) <= tol;
}
