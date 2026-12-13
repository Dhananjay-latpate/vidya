import test from "node:test";
import assert from "node:assert/strict";
import {
  generateSixDigitPin,
  hashPin,
  isValidPinFormat,
  linkIsUsable,
  verifyPin,
} from "../services/uploadLinkAuth.js";

test("generateSixDigitPin returns six digits", () => {
  for (let i = 0; i < 20; i += 1) {
    const pin = generateSixDigitPin();
    assert.equal(pin.length, 6);
    assert.match(pin, /^\d{6}$/);
  }
});

test("hashPin and verifyPin round-trip", () => {
  const pin = "482913";
  const { hash, salt } = hashPin(pin);
  assert.equal(verifyPin(pin, hash, salt), true);
  assert.equal(verifyPin("000000", hash, salt), false);
});

test("isValidPinFormat", () => {
  assert.equal(isValidPinFormat("123456"), true);
  assert.equal(isValidPinFormat("12345"), false);
  assert.equal(isValidPinFormat("12345a"), false);
});

test("linkIsUsable rejects revoked and expired links", () => {
  assert.equal(linkIsUsable({ isActive: false }).ok, false);
  assert.equal(
    linkIsUsable({
      isActive: true,
      expiresAt: new Date(Date.now() - 1000),
    }).ok,
    false,
  );
  assert.equal(
    linkIsUsable({
      isActive: true,
      maxUploads: 2,
      uploadCount: 2,
    }).ok,
    false,
  );
  assert.equal(
    linkIsUsable({
      isActive: true,
      uploadCount: 0,
    }).ok,
    true,
  );
});
