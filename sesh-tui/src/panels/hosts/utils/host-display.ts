import {
  useAppConfigStore,
  type AppConfigStore,
} from "@/shared/context/app-state";
import type { Host } from "@/types";

interface HostDisplay {
  name(): string;
  detail(): string;
}

export function useHostDisplay(host: () => Host): HostDisplay {
  const config = useAppConfigStore();
  return {
    name: () => displayHostName(host(), config),
    detail: () => displayHostDetail(host(), config),
  };
}

export function displayHostName(host: Host, config: AppConfigStore): string {
  return config.displayNetworkAddress(host.name);
}

export function displayHostDetail(host: Host, config: AppConfigStore): string {
  if (!host.address) return host.detail;

  return host.detail.replace(
    host.address,
    config.displayNetworkAddress(host.address),
  );
}
