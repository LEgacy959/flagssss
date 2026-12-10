import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { authErrorMessage } from './authErrors';

describe('account error messages', () => {
  it('explains common credential and email confirmation failures in German', () => {
    assert.equal(authErrorMessage(new Error('Invalid login credentials')), 'E-Mail-Adresse oder Passwort ist falsch.');
    assert.equal(authErrorMessage(new Error('Email not confirmed')), 'Bitte bestätige zuerst deine E-Mail-Adresse.');
  });

  it('does not hide unfamiliar service errors', () => {
    assert.equal(authErrorMessage(new Error('Temporary service outage')), 'Temporary service outage');
  });
});
