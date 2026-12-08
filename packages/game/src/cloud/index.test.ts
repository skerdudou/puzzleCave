import { expect, test } from 'vitest';
import { NeedsClick, ScopeMissing } from './googleAuth';
import { cloudConfig, connectFailureMessage } from './index';
import { RemoteError } from './remote';

test("a connection without the Drive's access says to tick it; any other failure, generic", () => {
  expect(connectFailureMessage(new ScopeMissing())).toBe('cloudScopeMissing');
  expect(connectFailureMessage(new Error('popup_closed'))).toBe('cloudConnectFailed');
  expect(connectFailureMessage(new NeedsClick())).toBe('cloudConnectFailed');
  expect(connectFailureMessage(new RemoteError('offline'))).toBe('cloudConnectFailed');
  expect(connectFailureMessage(undefined)).toBe('cloudConnectFailed');
});

const store = (e2e?: string) => ({
  getItem: (k: string) => (k === 'puzzlecave.e2e.cloud' ? (e2e ?? null) : null),
});

test('off without a client id or a Worker URL', () => {
  expect(cloudConfig({ clientId: '', workerUrl: 'https://w' }, false, null, '')).toBeNull();
  expect(cloudConfig({ clientId: 'cid', workerUrl: '' }, false, null, '')).toBeNull();
  expect(cloudConfig({}, false, null, '')).toBeNull();
});

test('off in the iPhone home screen app', () => {
  expect(cloudConfig({ clientId: 'cid', workerUrl: 'https://w' }, true, null, '')).toBeNull();
});

test('on with both, the Worker URL without its trailing slash', () => {
  expect(cloudConfig({ clientId: 'cid', workerUrl: 'https://w/' }, false, null, '')).toEqual({
    clientId: 'cid',
    workerUrl: 'https://w',
  });
});

test('e2e: off unless the test turns it on, then stand-ins', () => {
  expect(
    cloudConfig(
      { e2e: true, clientId: 'cid', workerUrl: 'https://w' },
      false,
      store(),
      'http://localhost:5199',
    ),
  ).toBeNull();
  expect(cloudConfig({ e2e: true }, false, store('1'), 'http://localhost:5199')).toEqual({
    clientId: 'e2e',
    workerUrl: 'http://localhost:5199/__token',
  });
});
