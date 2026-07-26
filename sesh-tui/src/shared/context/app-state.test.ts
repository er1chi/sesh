import { describe, expect, test } from "bun:test";
import { createAppConfigStore } from "./app-state";

const HIDDEN_ADDRESS = "••••••••";

describe("AppConfigStore", () => {
  test("hides IPv4 and IPv6 addresses by default", () => {
    const config = createAppConfigStore();

    expect(config.displayNetworkAddress("10.0.0.8")).toBe(HIDDEN_ADDRESS);
    expect(config.displayNetworkAddress("2001:db8::1")).toBe(HIDDEN_ADDRESS);
  });

  test("leaves hostnames and invalid addresses unchanged", () => {
    const config = createAppConfigStore();

    expect(config.displayNetworkAddress("host.example.com")).toBe(
      "host.example.com",
    );
    expect(config.displayNetworkAddress("999.1.1.1")).toBe("999.1.1.1");
  });

  test("can reveal valid IP addresses", () => {
    const config = createAppConfigStore({ hideIpAddresses: false });

    expect(config.displayNetworkAddress("10.0.0.8")).toBe("10.0.0.8");
  });
});
