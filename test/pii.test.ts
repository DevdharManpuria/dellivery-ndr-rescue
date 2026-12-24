import assert from "node:assert/strict";
import { test } from "node:test";
import { maskPii } from "../src/pii.ts";
import { toAsciiDigits } from "../src/text.ts";

const customer = { name: "Kavya Sharma", addressLine: "108, Civil Lines" };

const hidden: [string, string][] = [
  // phone numbers, however they are typed
  ["Call me on 9876543210", "Call me on [PHONE]"],
  ["mera number +91 98765-43210 hai", "mera number [PHONE] hai"],
  ["मेरा नंबर ९८७६५४३२१० है", "मेरा नंबर [PHONE] है"],
  ["pay from kavya.s@okbank", "pay from [EMAIL]"],
  // names
  ["This is kavya, come tomorrow", "This is [NAME], come tomorrow"],
  ["mera naam Ramesh hai", "mera naam [NAME]"],
  // addresses in four languages; the rest of the message stays readable
  ["The address is wrong. It is Flat 302, Shanti Apartments, near SBI ATM, pincode 560038", "The address is wrong. [ADDRESS]"],
  ["Address galat hai. B-17, Green Park Extension, SBI ATM ke paas, pincode 11001", "Address galat hai. [ADDRESS]"],
  ["पता गलत है। Plot 9, Lane 4, SBI ATM के पास, पिनकोड 400021", "पता गलत है। [ADDRESS]"],
  ["முகவரி தவறு. Plot 9, Lane 4, Hanuman temple அருகில், பின்கோடு 600020", "முகவரி தவறு. [ADDRESS]"],
  ["Sorry, 411021 hai", "[ADDRESS]"],
  ["pin 411 021", "[ADDRESS]"],
  ["it is still 108, civil lines", "it is still [ADDRESS]"],
  // when in doubt, hide it: our own rules still read the original message
  ["Nobody was in the house, come tomorrow after 5", "[ADDRESS]"],
  // an address spread over several sentences
  ["Flat 302. Shanti Apartments. Come tomorrow.", "[ADDRESS] [ADDRESS] Come tomorrow."],
];
for (const [text, expected] of hidden) {
  test(`hides: ${text}`, () => assert.equal(maskPii(text, customer), expected));
}

const kept = [
  "Main ghar pe nahi tha, parso subah theek hai",
  "Nobody was in the house",
  "हाँ चाहिए, परसों शाम में आ जाइए।",
  "ஆம் வேண்டும். நாளை மாலை வாருங்கள்.",
  "Give me 20% discount and I will accept it",
  "I paid 1149 already",
  "STOP",
];
for (const text of kept) {
  test(`keeps: ${text}`, () => assert.equal(maskPii(text, customer), text));
}

test("reads Hindi and Tamil digits", () => assert.equal(toAsciiDigits("४११०२१ ௬௦௦௦௨௦"), "411021 600020"));
