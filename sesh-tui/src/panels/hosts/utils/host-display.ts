import type { AppConfigStore } from "@/shared/context/app-state";
import type { Host } from "@/types";

export function displayHostName(
  host: Host,
  config: AppConfigStore,
): string {
  return config.displayNetworkAddress(host.name);
}

export function displayHostDetail(
  host: Host,
  config: AppConfigStore,
): string {
  if (!host.address) return host.detail;

  return host.detail.replace(
    host.address,
    config.displayNetworkAddress(host.address),
  );
}
