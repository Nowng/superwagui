// Counter Service — implementation (see design.md).
// Specs: counter.value, counter.add, counter.reset, counter.negative-guard.

export function createCounter() {
  let value = 0;

  return {
    get value() {
      return value;
    },

    add(n) {
      // counter.negative-guard: reject anything that is not a
      // non-negative integer, before mutating state.
      if (!Number.isInteger(n) || n < 0) {
        throw new RangeError(
          `counter.add expects a non-negative integer, got ${String(n)}`,
        );
      }
      value += n;
      return value;
    },

    reset() {
      value = 0;
      return value;
    },
  };
}