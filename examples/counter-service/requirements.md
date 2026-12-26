# Counter Service — Requirements (EARS)

A minimal in-memory counter used as the superwagui end-to-end example.
Each requirement carries a stable id (`counter.*`) referenced by
`specs-drafts.json`, `plan.json`, and `test/counter.test.js`.

## Ubiquitous

- **counter.value** — The counter shall always maintain a current
  non-negative integer value, starting at `0` when created.
  (EARS: ubiquitous — "the system shall …" with no trigger.)

## Event-driven

- **counter.add** — When the `add` operation is invoked with a
  non-negative integer, the system shall increase the current value by
  that integer and return the new value.
  (EARS: event — "when <trigger>, the system shall …".)

- **counter.reset** — When the `reset` operation is invoked, the system
  shall set the current value to `0` and return `0`.
  (EARS: event — "when <trigger>, the system shall …".)

## Unwanted behavior

- **counter.negative-guard** — If the `add` operation is invoked with a
  value that is not a non-negative integer (negative number, fraction,
  `NaN`, non-number), the system shall throw a `RangeError` and leave
  the current value unchanged.
  (EARS: unwanted — "if <unwanted condition>, the system shall …".)

## Out of scope

- Persistence, concurrency, and upper bounds are deliberately excluded
  so the example stays a happy-path demo.