import { expect, it } from 'vitest';
import { describeDevice } from './this-device';

it.each([
  [
    'Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.5 Mobile/15E148 Safari/604.1',
    { name: 'Safari on iPhone', platform: 'iPhone' },
  ],
  [
    'Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Mobile Safari/537.36',
    { name: 'Chrome on Android', platform: 'Android' },
  ],
  [
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36 Edg/140.0.0.0',
    { name: 'Edge on Windows', platform: 'Windows' },
  ],
  ['something else', { name: 'Browser' }],
])('names the device from %s', (userAgent, expected) => {
  expect(describeDevice(userAgent)).toEqual(expected);
});
