/**
 * True when a process with this id exists. Used by the background service to
 * notice that the desktop window that launched it has gone away, so it can
 * shut down cleanly instead of lingering with no way to reach it.
 */
export function isProcessAlive(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    // EPERM means the process exists but belongs to someone else.
    return (error as NodeJS.ErrnoException).code === 'EPERM';
  }
}
