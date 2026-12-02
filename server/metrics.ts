import * as si from 'systeminformation';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { EventEmitter } from 'node:events';
import os from 'node:os';

const run = promisify(execFile);

export type HostInfo = {
  name: string;
  chip: string;
  model: string;
  os: string;
  memTotal: number;
};

export type Proc = { pid: number; cpu: number; memBytes: number; name: string };

export type Metrics = {
  ts: number;
  cpu: number;                 // % across all cores
  memUsed: number;             // bytes in active use (excludes reclaimable cache)
  memTotal: number;
  battery: { present: boolean; percent: number; charging: boolean; onAC: boolean } | null;
  disk: { total: number; free: number } | null;
  net: { rxPerSec: number; txPerSec: number } | null;
  uptimeSec: number;
  load: number[];
  top: Proc[];
};

export async function hostInfo(): Promise<HostInfo> {
  const [name, cpu, system, osInfo] = await Promise.all([
    run('/usr/sbin/scutil', ['--get', 'ComputerName']).then((r) => r.stdout.trim()).catch(() => os.hostname()),
    si.cpu(),
    si.system(),
    si.osInfo(),
  ]);
  return {
    name,
    chip: cpu.brand?.startsWith('Apple') ? cpu.brand : `${cpu.manufacturer} ${cpu.brand}`.trim(),
    model: system.model,
    os: `${osInfo.distro} ${osInfo.release}`,
    memTotal: os.totalmem(),
  };
}

async function topProcesses(limit = 5): Promise<Proc[]> {
  // `ps -r` sorts by CPU. Far cheaper than enumerating every process in JS.
  const { stdout } = await run('/bin/ps', ['-Aceo', 'pid=,pcpu=,rss=,comm=', '-r']);
  return stdout
    .split('\n')
    .map((line) => line.trim().match(/^(\d+)\s+([\d.]+)\s+(\d+)\s+(.+)$/))
    .filter((m): m is RegExpMatchArray => !!m)
    .slice(0, limit)
    .map((m) => ({ pid: Number(m[1]), cpu: Number(m[2]), memBytes: Number(m[3]) * 1024, name: m[4] }));
}

/**
 * Polls the host only while at least one client is watching, so an idle omnibots
 * costs almost nothing. Fast values every 2 s, slower ones on longer intervals.
 */
export class Monitor extends EventEmitter {
  private watchers = 0;
  private timers: NodeJS.Timeout[] = [];
  latest: Metrics | null = null;

  private slow: Pick<Metrics, 'battery' | 'disk'> = { battery: null, disk: null };
  private top: Proc[] = [];

  watch(): () => void {
    if (this.watchers++ === 0) this.start();
    let done = false;
    return () => {
      if (done) return;
      done = true;
      if (--this.watchers === 0) this.stop();
    };
  }

  private start(): void {
    void this.sampleSlow();
    void this.sampleTop();
    void this.sampleFast();
    this.timers.push(
      setInterval(() => void this.sampleFast(), 2_000),
      setInterval(() => void this.sampleTop(), 5_000),
      setInterval(() => void this.sampleSlow(), 30_000),
    );
  }

  private stop(): void {
    this.timers.forEach(clearInterval);
    this.timers = [];
  }

  private async sampleFast(): Promise<void> {
    try {
      const [load, mem, nets] = await Promise.all([si.currentLoad(), si.mem(), si.networkStats()]);
      const net = nets[0];
      this.latest = {
        ts: Date.now(),
        cpu: Math.round(load.currentLoad * 10) / 10,
        memUsed: mem.active,
        memTotal: mem.total,
        net: net && net.rx_sec != null ? { rxPerSec: net.rx_sec, txPerSec: net.tx_sec ?? 0 } : null,
        uptimeSec: Math.round(os.uptime()),
        load: os.loadavg().map((n) => Math.round(n * 100) / 100),
        top: this.top,
        ...this.slow,
      };
      this.emit('metrics', this.latest);
    } catch (err) {
      this.emit('error', err);
    }
  }

  private async sampleTop(): Promise<void> {
    try {
      this.top = await topProcesses();
    } catch {
      /* keep the last list */
    }
  }

  private async sampleSlow(): Promise<void> {
    try {
      const [bat, disks] = await Promise.all([si.battery(), si.fsSize()]);
      // On macOS the user's files live on the Data volume, not the read-only system volume.
      const disk = disks.find((d) => d.mount === '/System/Volumes/Data') ?? disks.find((d) => d.mount === '/');
      this.slow = {
        battery: bat.hasBattery
          ? { present: true, percent: bat.percent, charging: bat.isCharging, onAC: bat.acConnected }
          : null,
        disk: disk ? { total: disk.size, free: disk.available } : null,
      };
    } catch {
      /* keep the last values */
    }
  }
}
