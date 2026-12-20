import type { ReactNode } from "react";
import { useT } from "../../i18n";
import { IconAlert } from "../../components/icons";
import type { StorageCapacity, StorageUsage } from "../system/system";

export type StoragePanelState =
  | { readonly kind: "loading" }
  | { readonly kind: "error" }
  | { readonly kind: "loaded"; readonly usage: StorageUsage };

interface StorageUsagePanelProps {
  readonly idBase: string;
  readonly state: StoragePanelState;
}

function assertNever(value: never): never {
  throw new Error(`Unhandled storage panel state: ${JSON.stringify(value)}`);
}

function formatBytes(bytes: number, unknown: string): string {
  if (!Number.isSafeInteger(bytes) || bytes < 0) return unknown;
  const units = ["B", "KiB", "MiB", "GiB", "TiB", "PiB"] as const;
  let scaled = bytes;
  let unit = 0;
  while (scaled >= 1024 && unit < units.length - 1) {
    scaled /= 1024;
    unit += 1;
  }
  return `${unit === 0 ? String(scaled) : scaled.toFixed(1)} ${units[unit]}`;
}

function capacityValue(capacity: StorageCapacity, unavailable: string, unknown: string): string {
  const { totalBytes, availableBytes, utilization } = capacity;
  if (capacity.state !== "measured"
    || totalBytes === null || availableBytes === null || utilization === null
    || !Number.isSafeInteger(totalBytes) || totalBytes <= 0
    || !Number.isSafeInteger(availableBytes) || availableBytes < 0 || availableBytes > totalBytes
    || !Number.isFinite(utilization) || utilization < 0 || utilization > 1) {
    return capacity.state === "unavailable" ? unavailable : unknown;
  }
  return `${formatBytes(availableBytes, unknown)} / ${formatBytes(totalBytes, unknown)} (${(utilization * 100).toFixed(1)}%)`;
}

function StorageDetails({ usage }: { readonly usage: StorageUsage }): ReactNode {
  const { t, lang } = useT();
  const measuredAtDate = new Date(usage.measuredAt);
  const measuredAt = Number.isNaN(measuredAtDate.getTime())
    ? t("stats.storage.unknown")
    : new Intl.DateTimeFormat(lang, { dateStyle: "medium", timeStyle: "short" }).format(measuredAtDate);
  const buckets = [
    { key: "shared", label: t("stats.storage.shared"), value: usage.shared },
    { key: "runtime", label: t("stats.storage.runtime"), value: usage.runtime },
    { key: "home", label: t("stats.storage.home"), value: usage.home },
  ] as const;
  const volumeOccurrences = new Map<string, number>();
  const volumes = usage.filesystems.map((capacity) => {
    const occurrence = (volumeOccurrences.get(capacity.kind) ?? 0) + 1;
    volumeOccurrences.set(capacity.kind, occurrence);
    const kind = capacity.kind === "home"
      ? t("stats.storage.home")
      : capacity.kind === "runtime"
        ? t("stats.storage.runtime")
        : capacity.kind === "shared"
          ? t("stats.storage.shared")
          : t("stats.storage.volume");
    return {
      capacity,
      label: t("stats.storage.volumeKind", { kind, index: occurrence }),
      showWarning: capacity.warning && capacity.state === "measured",
    };
  });

  const byteValue = (state: string, logicalBytes: number | null): string => {
    if (state === "not-scoped") return t("stats.storage.notScoped");
    if (state === "unavailable") return t("stats.storage.unavailable");
    if (state !== "measured") return t("stats.storage.unknown");
    if (logicalBytes === null) return t("stats.storage.unavailable");
    return formatBytes(logicalBytes, t("stats.storage.unknown"));
  };

  return (
    <>
      <dl className="th-stats-grid">
        <div className="th-stats-row">
          <dt className="th-stats-label">{t("stats.storage.measuredAt")}</dt>
          <dd className="th-stats-value"><time dateTime={usage.measuredAt}>{measuredAt}</time></dd>
        </div>
        <div className="th-stats-row">
          <dt className="th-stats-label">{t("stats.storage.enforcement")}</dt>
          <dd className="th-stats-value">
            {usage.enforcement === "unbounded" ? t("stats.storage.unbounded") : t("stats.storage.unknown")}
          </dd>
        </div>
      </dl>
      <h4 className="th-storage-subtitle">{t("stats.storage.logicalUsage")}</h4>
      <dl className="th-stats-grid">
        {buckets.map((bucket) => (
          <div key={bucket.key} className="th-stats-row">
            <dt className="th-stats-label">{bucket.label}</dt>
            <dd className="th-stats-value">{byteValue(bucket.value.state, bucket.value.logicalBytes)}</dd>
          </div>
        ))}
      </dl>
      <h4 className="th-storage-subtitle">{t("stats.storage.filesystemCapacity")}</h4>
      {volumes.length === 0 ? (
        <p className="th-storage-empty">{t("stats.storage.noVolumes")}</p>
      ) : (
        <dl className="th-stats-grid">
          {volumes.map(({ capacity, label, showWarning }, index) => (
            <div
              key={`${capacity.kind}-${index}`}
              className={showWarning
                ? "th-stats-row th-stats-row--responsive th-stats-row--warning"
                : "th-stats-row"}
            >
              <dt className="th-stats-label">{label}</dt>
              <dd className="th-stats-value">
                <span>{capacityValue(capacity, t("stats.storage.unavailable"), t("stats.storage.unknown"))}</span>
                {showWarning ? (
                  <span className="th-storage-warning" role="status">
                    <IconAlert size={13} />
                    <span>{t("stats.storage.capacityWarning")}</span>
                  </span>
                ) : null}
              </dd>
            </div>
          ))}
        </dl>
      )}
    </>
  );
}

export function StorageUsagePanel({ idBase, state }: StorageUsagePanelProps) {
  const { t } = useT();
  let content: ReactNode;
  switch (state.kind) {
    case "loading":
      content = <div className="th-stats-loading" role="status">{t("stats.storage.loading")}</div>;
      break;
    case "error":
      content = (
        <span className="th-alert th-alert--error" role="alert">
          <IconAlert size={15} />
          <span>{t("stats.storage.error")}</span>
        </span>
      );
      break;
    case "loaded":
      content = <StorageDetails usage={state.usage} />;
      break;
    default:
      content = assertNever(state);
  }

  return (
    <section className="th-storage-section" aria-labelledby={`${idBase}-title`}>
      <h3 className="th-storage-title" id={`${idBase}-title`}>{t("stats.storage.title")}</h3>
      {content}
    </section>
  );
}
