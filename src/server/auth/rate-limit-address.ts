import { SocketAddress, isIPv4, isIPv6 } from "node:net";

const IPV4_MAPPED_PREFIX = "::ffff:";

// `address` is an IPv6 address in the spelling node:net gives, where "::" stands for a run of zero
// groups.
const firstFourGroupsOf = (address: string): string[] => {
  const [head, tail] = address.split("::");
  const headGroups = head ? head.split(":") : [];
  if (tail === undefined) return headGroups.slice(0, 4);
  const tailGroups = tail ? tail.split(":") : [];
  const zeroGroupCount = 8 - headGroups.length - tailGroups.length;
  const zeroGroups = Array<string>(zeroGroupCount).fill("0");
  return [...headGroups, ...zeroGroups, ...tailGroups].slice(0, 4);
};

// isIPv6 accepts some texts that SocketAddress refuses, such as an address with a long zone.
const ipv6SpellingOf = (text: string): string | null => {
  try {
    return new SocketAddress({ address: text, family: "ipv6" }).address;
  } catch {
    return null;
  }
};

/**
 * The text a request limit counts a client address under. One IPv6 network holds many addresses, so
 * an IPv6 address counts by its first 64 bits. An IPv4 address written as IPv6 counts as the IPv4
 * address, and any other text counts as it is.
 */
export const rateLimitAddressOf = (clientIp: string): string => {
  if (!isIPv6(clientIp)) return clientIp;

  const address = ipv6SpellingOf(clientIp);
  if (address === null) return clientIp;
  if (address.startsWith(IPV4_MAPPED_PREFIX)) {
    const mappedAddress = address.slice(IPV4_MAPPED_PREFIX.length);
    if (isIPv4(mappedAddress)) return mappedAddress;
  }

  const networkGroups = firstFourGroupsOf(address);
  return `${networkGroups.join(":")}::/64`;
};
