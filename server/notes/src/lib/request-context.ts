import { AsyncLocalStorage } from 'node:async_hooks';

export interface NotesIdentity {
  userId: string;
  username: string;
  displayName: string;
  role: string;
  permissions: string[];
}

const storage = new AsyncLocalStorage<NotesIdentity>();

/** Runs a notes route handler with the verified NetWatch session identity. */
export function runWithNotesIdentity<T>(identity: NotesIdentity, fn: () => T): T {
  return storage.run(identity, fn);
}

/** Returns the identity attached by the NetWatch notes bridge (never from client input). */
export function getNotesIdentity(): NotesIdentity | undefined {
  return storage.getStore();
}

export function notesCapabilities(identity: NotesIdentity | undefined): { read: boolean; write: boolean } {
  const permissions = identity?.permissions ?? [];
  return {
    read: permissions.includes('notes:read'),
    write: permissions.includes('notes:write'),
  };
}

/* ------------------------------------------------------------------ */
/* Maintenance coordination (full NetWatch backup restore)            */
/* ------------------------------------------------------------------ */
let maintenanceGate: Promise<void> | null = null;
let releaseMaintenance: (() => void) | null = null;
let activeRequests = 0;
const idleWaiters: Array<() => void> = [];

function signalIdleIfNeeded() {
  if (activeRequests === 0) {
    while (idleWaiters.length) idleWaiters.shift()?.();
  }
}

/** Blocks new notes requests until the returned release function is called. */
export function beginNotesMaintenance(): () => void {
  if (!maintenanceGate) {
    maintenanceGate = new Promise<void>((resolve) => {
      releaseMaintenance = resolve;
    });
  }
  return () => {
    const release = releaseMaintenance;
    maintenanceGate = null;
    releaseMaintenance = null;
    release?.();
  };
}

/** Waits until no restore maintenance is active. */
export async function waitForNotesMaintenance(): Promise<void> {
  while (maintenanceGate) await maintenanceGate;
}

/** Waits for in-flight notes requests to finish before closing PGlite. */
export async function waitForActiveNotesRequests(timeoutMs = 15000): Promise<void> {
  if (activeRequests === 0) return;
  await new Promise<void>((resolve) => {
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      resolve();
    };
    const timer = setTimeout(finish, timeoutMs);
    idleWaiters.push(finish);
  });
}

/** Runs a notes handler while tracking active requests for safe restore. */
export async function trackNotesRequest<T>(fn: () => Promise<T> | T): Promise<T> {
  activeRequests += 1;
  try {
    return await fn();
  } finally {
    activeRequests -= 1;
    signalIdleIfNeeded();
  }
}
