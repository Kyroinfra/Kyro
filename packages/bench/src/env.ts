import fs from 'node:fs';
import os from 'node:os';

export interface EnvironmentInfo {
  node_version: string;
  platform: string;
  arch: string;
  os_release: string;
  cpu_model: string;
  cpu_count: number;
  total_memory_bytes: number;
  gpu: string | null;
  container: boolean;
}

export function environmentInfo(): EnvironmentInfo {
  const cpus = os.cpus();

  return {
    node_version: process.version,
    platform: process.platform,
    arch: process.arch,
    os_release: os.release(),
    cpu_model: cpus[0]?.model?.trim() ?? 'unknown',
    cpu_count: cpus.length,
    total_memory_bytes: os.totalmem(),
    // The dev stack runs Ollama in its own container. We only claim a GPU
    // when the NVIDIA driver is visible to this process.
    gpu: fs.existsSync('/proc/driver/nvidia/version') ? 'nvidia' : null,
    container: fs.existsSync('/.dockerenv'),
  };
}
