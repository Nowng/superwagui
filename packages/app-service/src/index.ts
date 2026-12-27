// v1.1 WS1: application service layer. Owns the pipeline semantics
// (session store, state machine, gates, verification folding, spec-binding
// validation) shared by every surface — the CLI today, MCP next. Surfaces
// stay thin: argument parsing, exit codes, and output formatting only
// (spec v1-1.ws1.thin-shells / v1-1.ws1.pipeline-service).
export * from './state-machine.js';
export * from './gates.js';
export * from './pipeline.js';
export * from './spec-binding.js';
export * from './verification.js';
export * from './pipeline-service.js';
export * from './spec-service.js';
export * from './plan-coverage.js';
export * from './discovery.js';