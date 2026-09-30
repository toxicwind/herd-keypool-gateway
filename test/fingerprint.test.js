import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { fingerprint, looksLikeSecret, scrubAuditDetail } from '../src/fingerprint.js';

describe('Fingerprint Module', () => {
  test('generates 12-character sha256 hash for valid key strings', () => {
    const key = 'sk-or-v1-abcdef1234567890abcdef1234567890';
    const fp = fingerprint(key);
    assert.equal(typeof fp, 'string');
    assert.equal(fp.length, 12);
    assert.match(fp, /^[0-9a-f]{12}$/);
    assert.equal(fingerprint(key), fp);
  });

  test('returns "empty" for null, undefined, or non-string inputs', () => {
    assert.equal(fingerprint(null), 'empty');
    assert.equal(fingerprint(undefined), 'empty');
    assert.equal(fingerprint(''), 'empty');
  });

  test('different secret keys produce distinct fingerprints', () => {
    const fp1 = fingerprint('sk-key-alpha-12345678901234567890');
    const fp2 = fingerprint('sk-key-beta-12345678901234567890');
    assert.notEqual(fp1, fp2);
    assert.equal(fp1.length, 12);
    assert.equal(fp2.length, 12);
  });

  test('looksLikeSecret detects API key patterns and prefixes', () => {
    assert.equal(looksLikeSecret('sk-or-v1-0123456789abcdef0123456789'), true);
    assert.equal(looksLikeSecret('gsk_0123456789abcdef0123456789'), true);
    assert.equal(looksLikeSecret('sk-ant-api03-0123456789abcdef0123456789'), true);
    assert.equal(looksLikeSecret('AIzaSyD0123456789abcdef0123456789'), true);

    assert.equal(looksLikeSecret('short-string'), false);
    assert.equal(looksLikeSecret('http://example.com/api/v1/models'), false);
    assert.equal(looksLikeSecret('this has spaces and is not a key 1234567890'), false);
  });

  test('scrubAuditDetail recursively redacts secrets into fp: format', () => {
    const rawSecret = 'sk-or-v1-99887766554433221100aabbccddeeff';
    const expectedFp = `fp:${fingerprint(rawSecret)}`;

    const logEntry = {
      event: 'request_forward',
      client_ip: '127.0.0.1',
      status_code: 200,
      headers: {
        authorization: rawSecret,
        'user-agent': 'curl/8.5.0',
      },
      upstream_payload: {
        model: 'openai/gpt-4o',
        nested_credentials: [rawSecret, 'safe_public_identifier'],
      },
    };

    const scrubbed = scrubAuditDetail(logEntry);
    assert.equal(scrubbed.headers.authorization, expectedFp);
    assert.equal(scrubbed.upstream_payload.nested_credentials[0], expectedFp);
    assert.equal(scrubbed.upstream_payload.nested_credentials[1], 'safe_public_identifier');
  });
});
