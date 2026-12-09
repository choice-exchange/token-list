// The networks the list covers, and where the checks read each one.

export type NetworkId = "mainnet" | "testnet";

export const NETWORK_IDS: readonly NetworkId[] = ["mainnet", "testnet"];

export interface Network {
  id: NetworkId;
  /** The Cosmos chain id. */
  chainId: string;
  /** Injective EVM's chain id. */
  evmChainId: number;
  /** Injective's CW20 adapter: it wraps a CW20 into the bank denom `factory/{adapter}/{cw20}`. */
  cw20Adapter: string;
  /** Two LCDs run by different operators. Every answer the checks use must agree on both. */
  lcd: readonly string[];
  evmRpc: readonly string[];
  /** The chain Peggy bridges from, where a `peggy0x…` token's contract lives: two operators. */
  peggyRpc: readonly string[];
}

export const NETWORKS: Readonly<Record<NetworkId, Network>> = {
  mainnet: {
    id: "mainnet",
    chainId: "injective-1",
    evmChainId: 1776,
    cw20Adapter: "inj14ejqjyq8um4p3xfqj74yld5waqljf88f9eneuk",
    lcd: ["https://sentry.lcd.injective.network", "https://injective-rest.publicnode.com"],
    evmRpc: ["https://sentry.evm-rpc.injective.network", "https://injective-evm-rpc.publicnode.com"],
    peggyRpc: ["https://ethereum-rpc.publicnode.com", "https://eth.drpc.org"],
  },
  testnet: {
    id: "testnet",
    chainId: "injective-888",
    evmChainId: 1439,
    cw20Adapter: "inj1hdvy6tl89llqy3ze8lv6mz5qh66sx9enn0jxg6",
    lcd: ["https://testnet.sentry.lcd.injective.network", "https://injective-testnet-rest.publicnode.com"],
    evmRpc: ["https://k8s.testnet.json-rpc.injective.network", "https://injective-testnet-evm-rpc.publicnode.com"],
    peggyRpc: ["https://ethereum-sepolia-rpc.publicnode.com", "https://1rpc.io/sepolia"],
  },
};

export function isNetworkId(s: string): s is NetworkId {
  return (NETWORK_IDS as readonly string[]).includes(s);
}
