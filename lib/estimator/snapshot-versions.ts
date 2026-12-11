/** Keep issued historical versions explicit when advancing the writer. */
export const LEGACY_ESTIMATOR_SNAPSHOT_VERSIONS = [
  "1.0.0", "1.1.0", "1.2.0", "1.3.0", "1.4.0",
] as const;

export const NEXT_ESTIMATOR_SNAPSHOT_VERSION = "1.5.0" as const;
export const ESTIMATOR_SNAPSHOT_VERSION = NEXT_ESTIMATOR_SNAPSHOT_VERSION;
export type EstimatorSnapshotVersion =
  | (typeof LEGACY_ESTIMATOR_SNAPSHOT_VERSIONS)[number]
  | typeof NEXT_ESTIMATOR_SNAPSHOT_VERSION;

export function isSupportedEstimatorSnapshotVersion(value: unknown): value is EstimatorSnapshotVersion {
  return value === NEXT_ESTIMATOR_SNAPSHOT_VERSION ||
    LEGACY_ESTIMATOR_SNAPSHOT_VERSIONS.some((version) => version === value);
}
