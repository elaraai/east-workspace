/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under BSL 1.1. See LICENSE for details.
 */

/**
 * Tests for how `e3 auth login` opens the device page in a browser.
 *
 * The URL is the server's `verification_uri_complete`. It is opened by a
 * program run without a shell, given the parsed URL as one argument, and
 * only when it is an `http:` or `https:` URL.
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { browserCommand } from './auth.js';

describe('browserCommand', () => {
  const url = 'https://e3.example/device?user_code=ABCD-2345';

  it('opens an https URL with open on macOS', () => {
    assert.deepEqual(browserCommand(url, 'darwin'), { file: 'open', args: [url] });
  });

  it('opens an https URL with rundll32 on Windows', () => {
    assert.deepEqual(browserCommand(url, 'win32'), { file: 'rundll32', args: ['url.dll,FileProtocolHandler', url] });
  });

  it('opens an https URL with xdg-open on Linux and every other platform', () => {
    assert.deepEqual(browserCommand(url, 'linux'), { file: 'xdg-open', args: [url] });
    assert.deepEqual(browserCommand(url, 'freebsd'), { file: 'xdg-open', args: [url] });
  });

  it('opens an http URL on every platform', () => {
    const local = 'http://localhost:3000/device?user_code=ABCD-2345&x=1';
    assert.deepEqual(browserCommand(local, 'darwin'), { file: 'open', args: [local] });
    assert.deepEqual(browserCommand(local, 'win32'), { file: 'rundll32', args: ['url.dll,FileProtocolHandler', local] });
    assert.deepEqual(browserCommand(local, 'linux'), { file: 'xdg-open', args: [local] });
  });

  it('passes the parsed URL, not the text as given', () => {
    assert.deepEqual(browserCommand('HTTPS://E3.example/Device', 'linux'), { file: 'xdg-open', args: ['https://e3.example/Device'] });
  });

  it('keeps quotes, $(), backticks, &, spaces and newlines inside the one URL argument', () => {
    const cases: [string, string][] = [
      ['https://e3.example/device?user_code=" && calc && "', 'https://e3.example/device?user_code=%22%20&&%20calc%20&&%20%22'],
      ['https://e3.example/device?user_code=$(touch /tmp/x)', 'https://e3.example/device?user_code=$(touch%20/tmp/x)'],
      ['https://e3.example/device?user_code=`id`', 'https://e3.example/device?user_code=`id`'],
      ['https://e3.example/a b?c d', 'https://e3.example/a%20b?c%20d'],
      ['https://e3.example/device?user_code=AB\nCD', 'https://e3.example/device?user_code=ABCD'],
    ];
    for (const [given, href] of cases) {
      assert.deepEqual(browserCommand(given, 'darwin'), { file: 'open', args: [href] }, given);
      assert.deepEqual(browserCommand(given, 'win32'), { file: 'rundll32', args: ['url.dll,FileProtocolHandler', href] }, given);
      assert.deepEqual(browserCommand(given, 'linux'), { file: 'xdg-open', args: [href] }, given);
    }
  });

  it('opens nothing for a URL of another scheme', () => {
    for (const given of ['file:///etc/passwd', 'javascript:alert(1)', 'ftp://e3.example/x', 'data:text/html,<p>x</p>']) {
      for (const platform of ['darwin', 'win32', 'linux'] as const) {
        assert.equal(browserCommand(given, platform), null, `${given} on ${platform}`);
      }
    }
  });

  it('opens nothing for a value that does not parse as a URL', () => {
    for (const given of ['', 'not a url', 'http://a b/', '"; rm -rf ~; "']) {
      for (const platform of ['darwin', 'win32', 'linux'] as const) {
        assert.equal(browserCommand(given, platform), null, `${JSON.stringify(given)} on ${platform}`);
      }
    }
  });
});
