/**
 * Public diagnostics entry point.
 *
 * The implementation lives in diagnosticLogger.ts to preserve the existing
 * bounded, fail-closed persistence behavior. This module provides the
 * task-facing name and small API aliases for future call instrumentation.
 */
export * from './diagnosticLogger';
export {
  recordDiagnosticCheckpoint as recordCheckpoint,
  clearDiagnostics as clearLogs,
  reportDiagnostics as getDiagnosticReport,
} from './diagnosticLogger';