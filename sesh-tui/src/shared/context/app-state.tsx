import { type } from "arktype";
import {
  createContext,
  useContext,
  type ParentProps,
} from "solid-js";
import { createStore, type Store } from "solid-js/store";

export interface AppConfig {
  hideIpAddresses: boolean;
}

export interface AppConfigStore {
  config: Store<AppConfig>;
  setHideIpAddresses: (hidden: boolean) => void;
  displayNetworkAddress: (value: string) => string;
}

interface AppConfigProviderProps {
  initial?: Partial<AppConfig>;
}

const ipv4Address = type("string.ip.v4");
const ipv6Address = type("string.ip.v6");
const REDACTED_IP_ADDRESS = "••••••••";

export function createAppConfigStore(
  initial: Partial<AppConfig> = {},
): AppConfigStore {
  const [config, setConfig] = createStore<AppConfig>({
    hideIpAddresses: true,
    ...initial,
  });

  return {
    config,
    setHideIpAddresses: (hidden) =>
      setConfig("hideIpAddresses", hidden),
    displayNetworkAddress(value) {
      if (!config.hideIpAddresses) return value;

      return ipv4Address.allows(value) || ipv6Address.allows(value)
        ? REDACTED_IP_ADDRESS
        : value;
    },
  };
}

const AppConfigContext = createContext<AppConfigStore>();

export function AppConfigProvider(
  props: ParentProps<AppConfigProviderProps>,
) {
  const store = createAppConfigStore(props.initial);

  return (
    <AppConfigContext.Provider value={store}>
      {props.children}
    </AppConfigContext.Provider>
  );
}

export function useAppConfigStore(): AppConfigStore {
  const store = useContext(AppConfigContext);
  if (!store) {
    throw new Error(
      "useAppConfigStore must be used within an AppConfigProvider",
    );
  }

  return store;
}
