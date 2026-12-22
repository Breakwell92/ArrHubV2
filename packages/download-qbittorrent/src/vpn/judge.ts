import type { NetworkInterfaceInfo } from 'node:os';

/** As `os.networkInterfaces()` returns them: by name on Linux, by friendly name on Windows. */
export type LocalInterfaces = NodeJS.Dict<NetworkInterfaceInfo[]>;

/** What qBittorrent says about its binding. */
export interface QbittorrentBinding {
  /** qBittorrent's id for the interface: its name on Linux, a GUID on Windows. Empty for any. */
  interfaceId: string;
  /** The one address it is bound to. Empty, `0.0.0.0` or `::` for all. */
  address: string;
  /** The interfaces that have an address where qBittorrent runs. */
  up: readonly { id: string; name: string }[];
}

export type VpnProblem = 'not_bound' | 'other_interface' | 'down' | 'address_only' | 'unreachable';

export interface VpnCheck {
  ok: boolean;
  message: string;
  /** Why it failed. */
  problem?: VpnProblem;
  /** Whether ArrHub also looked at the interface itself, because qBittorrent runs on this machine. */
  checkedHere: boolean;
}

const anyAddress = ['', '0.0.0.0', '::'];

/** Where qBittorrent runs when ArrHub can't see its interfaces. */
export type Elsewhere = 'another_machine' | 'container';

const elsewhereNames: Record<Elsewhere, { on: string; that: string }> = {
  another_machine: { on: 'on another machine', that: "that machine's interfaces" },
  container: { on: 'in a container', that: "the container's interfaces" },
};

/**
 * Whether qBittorrent is bound to the required interface and it is up. `here` is this machine's
 * interfaces when qBittorrent runs on it, and is left out when it runs elsewhere: `elsewhere` says
 * where, for the messages.
 */
export function judgeBinding(
  required: string,
  binding: QbittorrentBinding,
  here?: LocalInterfaces,
  elsewhere: Elsewhere = 'another_machine',
): VpnCheck {
  const checkedHere = here !== undefined;
  const fail = (problem: VpnProblem, message: string): VpnCheck => ({
    ok: false,
    message,
    problem,
    checkedHere,
  });
  // On Windows the setting may hold the GUID or the name people see.
  const isRequired = (id: string, name?: string) => id === required || name === required;
  const { interfaceId, up } = binding;
  const address = anyAddress.includes(binding.address) ? '' : binding.address;

  if (interfaceId === '') {
    if (address === '') {
      return fail(
        'not_bound',
        `qBittorrent is not bound to ${required}, so it could download outside the VPN`,
      );
    }
    if (!here) {
      return fail(
        'address_only',
        `qBittorrent is bound only to the address ${address}, and ArrHub can't tell which interface has it ${elsewhereNames[elsewhere].on}. Bind qBittorrent to ${required}`,
      );
    }
    const owner = Object.entries(here).find(([, infos]) =>
      infos?.some((info) => info.address === address),
    )?.[0];
    if (owner === undefined) {
      return fail('down', `No interface has ${address}, the address qBittorrent is bound to`);
    }
    const known = up.some(
      ({ id, name }) => isRequired(id, name) && (id === owner || name === owner),
    );
    if (owner !== required && !known) {
      return fail(
        'other_interface',
        `qBittorrent is bound to ${address}, which is on ${owner}, not ${required}`,
      );
    }
    return { ok: true, message: `qBittorrent is bound to ${address} on ${required}`, checkedHere };
  }

  const listed = up.find(({ id }) => id === interfaceId);
  if (!isRequired(interfaceId, listed?.name)) {
    return fail(
      'other_interface',
      `qBittorrent is bound to ${listed?.name ?? interfaceId}, not ${required}`,
    );
  }
  if (!listed) return fail('down', `${required} is down where qBittorrent runs`);
  if (here) {
    const infos = here[interfaceId] ?? here[listed.name] ?? [];
    if (infos.length === 0) return fail('down', `${required} is down on this machine`);
    if (address !== '' && !infos.some((info) => info.address === address)) {
      return fail(
        'down',
        `${required} does not have ${address}, the address qBittorrent is bound to`,
      );
    }
    return { ok: true, message: `qBittorrent is bound to ${required}, and it is up`, checkedHere };
  }
  return {
    ok: true,
    message: `qBittorrent is bound to ${required}, and says it is up. ArrHub can't see ${elsewhereNames[elsewhere].that} itself`,
    checkedHere,
  };
}
