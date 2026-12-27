// v1.1 WS1: pipeline/session/gate logic moved to @superwagui/app-service.
// This barrel re-exports it so existing importers (tests, extensions) keep
// working unchanged — the thin-shell rule (spec v1-1.ws1.thin-shells)
// requires existing tests to pass unmodified.
export * from '@superwagui/app-service';