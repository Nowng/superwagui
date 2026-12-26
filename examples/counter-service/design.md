# Counter Service — Design

## Module API

```js
// src/counter.js (ESM, no dependencies)
export function createCounter(): {
  value: number;          // getter, current non-negative integer
  add(n: number): number; // n must be a non-negative integer; returns new value
  reset(): number;        // sets value to 0; returns 0
}
```

`createCounter()` is a factory: each call returns an independent counter
closure. No global state.

## State

- A single private numeric `value`, initialized to `0`.
- Invariant: `value` is always a non-negative integer
  (enforced by the `add` guard, see below).

## Error strategy

- `add` validates its argument before mutating state:
  reject with `RangeError` when the argument is not a non-negative
  integer (`Number.isInteger(n) && n >= 0`). This satisfies
  **counter.negative-guard** (EARS unwanted-behavior pattern).
- `reset` cannot fail; it is total.
- No other error paths: the module never throws for any other input.

## Traceability

| Spec id | Design element |
|---|---|
| counter.value | `value` getter + factory initialization |
| counter.add | `add` happy path |
| counter.reset | `reset` |
| counter.negative-guard | `add` argument validation (RangeError) |