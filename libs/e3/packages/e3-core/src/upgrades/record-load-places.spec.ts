/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under BSL 1.1. See LICENSE for details.
 */

/**
 * The upgrade that gives a kept manual load its place. The contract suite
 * (`contract/repository-record.ts`) runs it over every backend; this holds its
 * written form to the type this release reads.
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { isTypeValueEqual, toEastTypeValue } from '@elaraai/east';
import { RecordLoadJobType } from '@elaraai/e3-types';
import { RecordLoadWithPlaceType } from './record-load-places.js';

describe('record-load-places', () => {
  it('writes this release\'s form', () => {
    assert.ok(isTypeValueEqual(toEastTypeValue(RecordLoadWithPlaceType), toEastTypeValue(RecordLoadJobType)),
      'the stored load\'s type changed: its form is the next upgrade\'s to carry, from this one\'s frozen form');
  });
});
