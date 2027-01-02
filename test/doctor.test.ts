import assert from 'node:assert/strict';
import test from 'node:test';
import { doctorExitCode, formatDoctorReport, type DoctorCheck } from '../src/doctor.ts';

test('formatDoctorReport prints every check and exit code only fails on errors', () => {
  const checks: DoctorCheck[] = [
    { status: 'ok', label: 'Linux media helper', detail: '/opt/lilt/lilt-media' },
    { status: 'warn', label: 'Discord IPC', detail: 'no socket found' },
  ];
  const text = formatDoctorReport(checks, '2.5.1', 'linux', '/home/me/.config/lilt');
  assert.match(text, /^Lilt 2\.5\.1 doctor \(linux\)/);
  assert.match(text, /^\[ok\] Linux media helper: \/opt\/lilt\/lilt-media$/m);
  assert.match(text, /^\[warn\] Discord IPC: no socket found$/m);
  assert.match(text, /Data folder: \/home\/me\/\.config\/lilt/);
  assert.equal(doctorExitCode(checks), 0);

  const failing: DoctorCheck[] = [...checks, { status: 'error', label: 'D-Bus session', detail: 'missing' }];
  assert.equal(doctorExitCode(failing), 1);
  assert.match(formatDoctorReport(failing), /^\[error\] D-Bus session: missing$/m);
});
