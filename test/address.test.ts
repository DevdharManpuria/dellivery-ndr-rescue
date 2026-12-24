import assert from "node:assert/strict";
import { test } from "node:test";
import { type AddressParts, parseAddress } from "../src/agent/address.ts";

const cases: [string, AddressParts | undefined][] = [
  ["The address is wrong. It is Flat 302, Shanti Apartments, near SBI ATM, pincode 560038", { line1: "Flat 302, Shanti Apartments", landmark: "SBI ATM", pincode: "560038" }],
  ["Ghar ka number missing tha. House 14, 2nd Cross, landmark Hanuman temple, pin 411021", { line1: "House 14, 2nd Cross", landmark: "Hanuman temple", pincode: "411021" }],
  ["मकान 14, गांधी नगर, मंदिर के पास, पिनकोड ४११०२१", { line1: "मकान 14, गांधी नगर", landmark: "मंदिर", pincode: "411021" }],
  ["முகவரி தவறு. Plot 9, Lane 4, SBI ATM அருகில், பின்கோடு 600020", { line1: "Plot 9, Lane 4", landmark: "SBI ATM", pincode: "600020" }],
  ["Flat 302 Shanti Apartments Sector 21 near SBI ATM 560038", { line1: "Flat 302 Shanti Apartments Sector 21", landmark: "SBI ATM", pincode: "560038" }],
  // a pincode with a missing digit is kept as typed, so the agent can ask about it
  ["B-17, Green Park Extension, SBI ATM ke paas, pincode 11001", { line1: "B-17, Green Park Extension", landmark: "SBI ATM", pincode: "11001" }],
  ["Sorry, 411021 hai", { pincode: "411021" }], // only the pincode, not "Sorry" as a street
  ["Address galat hai", undefined],
  ["kal shaam ko bhej do", undefined],
];
for (const [message, expected] of cases) {
  test(`address in: ${message}`, () => assert.deepEqual(parseAddress(message), expected));
}
