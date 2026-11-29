/** Share control details by ref; retain differing fields as explicit overrides. */
export function compactObservationPayload(observation: Record<string, unknown>): Record<string, unknown> {
  const structure = observation.structure as Record<string, unknown> | undefined;
  if (!structure || !Array.isArray(structure.elements) || !Array.isArray(observation.controls)) return observation;
  // The provider already receives the actionable, M9R-scoped control records
  // in `controls`. Sending every native element again in `structure.elements`
  // duplicates the largest part of app-window observations and can push an
  // otherwise simple observation over the model/gateway context limit. The
  // controls array is the canonical, scoped action surface; structure retains
  // its coverage metadata and the count, but not a second full element list.
  if (structure.elements.length === 0) return observation;
  return { ...observation, structure: { ...structure, elements: [], elementCount: structure.elements.length,
    elementDetails: "The full native element list is omitted to keep this response compact. Use observation.controls for all scoped accessible controls and action refs; status, truncation and viewport metadata remain on structure." } };
}
