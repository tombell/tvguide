import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { test } from 'node:test';
import { IEPG, luna, lunaSendCommand, RootUnavailableError } from '../src/bridge.ts';

test('the payload reaches luna-send as one intact argument, whatever it contains', () => {
  const payload = { query: { from: "x'; rm -rf / #", where: [{ val: '$(reboot) `id` "q"' }] } };
  const cmd = lunaSendCommand('luna://com.webos.epgdb/find', payload, IEPG, 15000);
  // a stand-in luna-send that prints its arguments, one per line
  const out = execFileSync('/bin/sh', ['-c', 'luna_send() { for a; do printf "%s\\n" "$a"; done; }; ' + cmd.replace(/^luna-send/, 'luna_send')], { encoding: 'utf8' });
  const args = out.trimEnd().split('\n');
  assert.deepEqual(args.slice(0, 6), ['-n', '1', '-w', '15000', '-a', IEPG]);
  assert.equal(args[6], 'luna://com.webos.epgdb/find');
  assert.deepEqual(JSON.parse(args[7]), payload);
  assert.equal(args.length, 8);
});

test('only allow-listed services, as their listed caller, can be sent as root', () => {
  assert.throws(() => lunaSendCommand('luna://com.webos.service.tv.systemproperty/setProperties', {}, IEPG, 5000));
  assert.throws(() => lunaSendCommand('luna://com.webos.epgdb/find', {}, 'com.webos.app.settings', 5000));
  assert.throws(() => lunaSendCommand('luna://com.webos.epgdb/find', {}, '', 5000));
});

/** A stand-in PalmServiceBridge answering the exec service with `reply`. */
function onTv(reply: object) {
  (globalThis as { window?: unknown }).window = {
    PalmServiceBridge: class {
      onservicecallback: ((m: string) => void) | null = null;
      call() {
        setTimeout(() => this.onservicecallback && this.onservicecallback(JSON.stringify(reply)), 0);
      }
    },
  };
}
const find = () => luna('luna://com.webos.epgdb/find', { query: {} }, { appId: IEPG, wait: 1000 });

test('a privileged call returns what luna-send printed, even after warnings', async () => {
  onTv({ returnValue: true, stdoutString: 'warning: something\n{"returnValue":true,"results":[1]}\n' });
  assert.deepEqual(await find(), { returnValue: true, results: [1] });
});

test('no exec service, or a call refused as another app, means no root', async () => {
  onTv({ returnValue: false, errorText: 'Service does not exist: org.webosbrew.hbchannel.service.' });
  await assert.rejects(find(), RootUnavailableError);
  onTv({ returnValue: true, stdoutString: '{"returnValue":false,"errorCode":-1,"errorText":"Denied method call \\"find\\""}' });
  await assert.rejects(find(), RootUnavailableError);
});

test('any other failure is a failed reply that says what went wrong', async () => {
  onTv({ returnValue: false, errorText: 'timed out', stdoutString: '' });
  assert.deepEqual(await find(), { returnValue: false, errorText: 'timed out' });
  onTv({ returnValue: true, stdoutString: '{"returnValue":false,"errorText":"busy"}' });
  assert.deepEqual(await find(), { returnValue: false, errorText: 'busy' });
});
