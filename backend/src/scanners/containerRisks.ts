import type { severities } from '../models/shared.js';

/** The parts of `docker inspect` that we read. */
export interface ContainerInfo {
  Id: string; Name: string; Created: string; Image: string; Platform?: string; RestartCount?: number;
  State: { Status: string; Running: boolean; ExitCode: number; OOMKilled?: boolean; StartedAt: string; FinishedAt: string; Health?: { Status: string } };
  Config: { Image: string; User?: string; Env?: string[] | null };
  HostConfig: {
    Privileged?: boolean; NetworkMode?: string; PidMode?: string; IpcMode?: string; CapAdd?: string[] | null; SecurityOpt?: string[] | null; Devices?: unknown[] | null;
    Memory?: number; ReadonlyRootfs?: boolean; PortBindings?: Ports | null;
  };
  Mounts?: { Type: string; Source?: string; Destination: string; RW: boolean }[];
  NetworkSettings?: { Ports?: Ports | null };
}
type Ports = Record<string, { HostIp?: string; HostPort?: string }[] | null>;
export interface Risk { id: string; severity: (typeof severities)[number]; title: string; detail: string; fix: string }

const secretName = /(pass(word|wd|phrase)?|_pwd|secret|token|(api|private|access|secret|encryption|signing)_?key|credentials?)$/i;
const urlWithPassword = /:\/\/[^\s:/@]*:[^\s@/]+@/;

/** Settings that look like secrets. `_FILE` variables only name a file, which is the safe way. */
export const secretEnv = (info: ContainerInfo) => (info.Config.Env ?? []).flatMap((line) => {
  const at = line.indexOf('=');
  const [name, value] = [line.slice(0, at), line.slice(at + 1)];
  return at > 0 && value && (secretName.test(name) || urlWithPassword.test(value)) ? [{ name, value }] : [];
});

/** Ports that other computers can reach, and those only this one can. */
export function portsOf(info: ContainerInfo) {
  const running = info.State.Running && info.NetworkSettings?.Ports;
  const seen = new Map<string, { container: string; host: string; address: string; exposed: boolean }>();
  for (const [container, bindings] of Object.entries(running || (info.HostConfig.PortBindings ?? {}))) {
    for (const { HostIp = '', HostPort = '' } of bindings ?? []) {
      const exposed = !/^(127\.|::1$)/.test(HostIp);
      // Docker lists the same port once for IPv4 and once for IPv6.
      seen.set(`${container}|${HostPort}|${exposed}`, { container, host: HostPort || 'any', address: ['', '::', '0.0.0.0'].includes(HostIp) ? 'all addresses' : HostIp, exposed });
    }
  }
  return [...seen.values()];
}

const powerful = ['ALL', 'SYS_ADMIN', 'SYS_PTRACE', 'SYS_MODULE', 'SYS_RAWIO', 'SYS_BOOT', 'NET_ADMIN', 'DAC_READ_SEARCH', 'BPF', 'PERFMON'];
const engineSocket = /(docker|containerd|podman|crio)\.sock$|pipe[\\/]docker_engine/i;
/** Docker Desktop shows folders of Windows under /run/desktop. Time zone files are harmless. */
const systemFolder = /^(?!\/run\/desktop\/mnt\/host\/\w\/.|\/etc\/(localtime|timezone)$)\/(etc|root|boot|dev|proc|sys|run|var\/run|usr|bin|sbin|lib|var\/lib\/docker)?(\/|$)/;

/** What makes this container dangerous for the computer it runs on, worst first. Uses only its settings. */
export function containerRisks(info: ContainerInfo): Risk[] {
  const host = info.HostConfig;
  const risks: Risk[] = [];
  const add = (id: string, severity: Risk['severity'], title: string, detail: string, fix: string) => risks.push({ id, severity, title, detail, fix });

  if (host.Privileged) add('privileged', 'critical', 'Runs in privileged mode', 'Nothing separates this container from the host. Code in it can take over the whole computer.', 'Remove --privileged and add only the capabilities it needs.');
  for (const m of info.Mounts ?? []) {
    const source = m.Source ?? '';
    if (engineSocket.test(source) || engineSocket.test(m.Destination)) add('engine-socket', 'critical', 'Can control Docker', `The Docker socket is available in the container at ${m.Destination}. Code in it can start other containers with full access to the host.`, 'Do not mount the Docker socket. If the container needs it, put a filtering proxy in between.');
    else if (m.Type === 'bind' && (systemFolder.test(source) || /^[a-z]:[\\/]?$/i.test(source))) add('system-folder', m.RW ? 'high' : 'medium', 'Can reach system folders of the host', `${source} is available at ${m.Destination}${m.RW ? ' and can be changed' : ', read-only'}.`, 'Mount only the folder the application needs, read-only if possible.');
  }
  const spaces = [['network', host.NetworkMode], ['processes', host.PidMode], ['shared memory', host.IpcMode]].filter(([, mode]) => mode === 'host').map(([name]) => name);
  if (spaces.length) add('host-namespace', 'high', 'Shares parts of the host', `Not separated from the host: ${spaces.join(', ')}.`, 'Remove the host mode from the network, pid and ipc settings.');
  const caps = (host.CapAdd ?? []).map((c) => c.toUpperCase().replace(/^CAP_/, '')).filter((c) => powerful.includes(c));
  if (caps.length) add('capabilities', 'high', 'Has powerful system rights', `Added capabilities: ${caps.join(', ')}.`, 'Remove these capabilities, or replace them with narrower ones.');
  // Docker itself turns labels off for these, so that is not a choice somebody made.
  const shared = host.Privileged || host.PidMode === 'host' || host.IpcMode === 'host';
  const off = (host.SecurityOpt ?? []).filter((o) => /^(seccomp|apparmor)[=:]unconfined$/.test(o) || (/^label[=:]disable$/.test(o) && !shared)).map((o) => o.split(/[=:]/)[0]);
  if (off.length) add('unconfined', 'high', 'Kernel protection is turned off', `Turned off: ${off.join(', ')}.`, 'Remove these security options, so that Docker uses its default profiles.');
  if (host.Devices?.length) add('devices', 'medium', 'Can use devices of the host', `${host.Devices.length} host devices are passed to the container.`, 'Pass only the devices the application needs.');

  const exposed = portsOf(info).filter((p) => p.exposed);
  if (exposed.length) add('open-ports', 'medium', 'Reachable from other computers', `Published ports: ${exposed.map((p) => `${p.host} to ${p.container} on ${p.address}`).join(', ')}.`, 'If only this computer needs a port, publish it as 127.0.0.1:PORT:PORT.');
  if (/^(root|0)?(:|$)/.test(info.Config.User ?? '')) add('root-user', 'medium', 'Runs as root', 'If somebody breaks out of the container, they are root on the host too.', 'Set USER in the Dockerfile, or start it with --user.');
  const secrets = secretEnv(info).map((s) => s.name);
  if (secrets.length) add('env-secrets', 'medium', 'Secrets in environment variables', `Anyone who can inspect the container can read: ${secrets.join(', ')}.`, 'Pass them as Docker secrets or as files instead.');
  if (!host.Memory) add('no-memory-limit', 'low', 'No memory limit', 'This container can use all memory and stop everything else on the host.', 'Set a limit with --memory.');
  if (!(host.SecurityOpt ?? []).some((o) => /^no-new-privileges([=:]true)?$/.test(o))) add('new-privileges', 'low', 'Programs can gain more rights', 'Programs in the container may raise their rights, for example with sudo.', 'Start it with --security-opt no-new-privileges.');
  if (!host.ReadonlyRootfs) add('writable-system', 'low', 'System files can be changed', 'An attacker in the container could change its programs.', 'Start it with --read-only and use volumes for data.');
  if (!info.Config.Image.includes('@') && !/:(?!latest$)[^/:]+$/.test(info.Config.Image) && !/^(sha256:)?[0-9a-f]{12,64}$/.test(info.Config.Image)) add('moving-tag', 'low', 'No fixed image version', `${info.Config.Image} can mean another version tomorrow.`, 'Use a version tag or a digest.');

  const order = ['critical', 'high', 'medium', 'low'];
  return risks.sort((a, b) => order.indexOf(a.severity) - order.indexOf(b.severity));
}
