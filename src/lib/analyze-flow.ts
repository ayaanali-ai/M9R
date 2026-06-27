/**
 * Analyze-flow gating — OathLock Guided Analyze Flow
 * ----------------------------------------------------------------------------
 * Pure decision logic for when the guided flow may actually run analysis. Kept
 * out of the React component so it is unit-testable: redaction is preview-first
 * and analysis is submit-only-after-approval (both consent boxes ticked).
 */

export interface AnalyzeGateState {
  /** True when the redacted session parsed into something analyzable. */
  ready: boolean;
  /** "I reviewed the redacted session and have permission to analyze it." */
  consentReviewed: boolean;
  /** "I understand automatic redaction may not catch everything." */
  consentImperfect: boolean;
  /** True while an analysis is already in flight. */
  analyzing: boolean;
}

/**
 * Whether the "Analyze" action may run. Both consent boxes are required — this
 * is the privacy gate the UI relies on, so it lives here where tests can prove
 * it stays closed until consent is given.
 */
export function canRunAnalysis(state: AnalyzeGateState): boolean {
  return (
    state.ready &&
    state.consentReviewed &&
    state.consentImperfect &&
    !state.analyzing
  );
}
