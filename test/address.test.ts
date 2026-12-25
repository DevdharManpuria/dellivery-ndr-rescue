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

// Addresses as people really type them. See eval/.
const typed: [string, object][] = [
  ["flat 402 raman enclave mandir ke paas 110092", { line1: "flat 402 raman enclave", landmark: "mandir", pincode: "110092" }],
  ["address change karo apna b 34 ganesh nagar post office 700001", { line1: "b 34 ganesh nagar", landmark: "post office", pincode: "700001" }],
  ["pata badal gaya hai mera, h no 12 aashiyana colony near water tank pin 500032", { line1: "h no 12 aashiyana colony", landmark: "water tank", pincode: "500032" }],
  ["Wrong address sorry. Flat 402 Sunshine Apartments, MG Road, near Apollo Pharmacy, Bangalore 560001", { line1: "Flat 402 Sunshine Apartments, MG Road", landmark: "Apollo Pharmacy", city: "Bangalore", pincode: "560001" }],
  ["My address is House No. 45, Sector 18, opposite St. Mary's Hospital, 400020.", { line1: "House No. 45, Sector 18", landmark: "St. Mary's Hospital", pincode: "400020" }],
];
for (const [message, expected] of typed) {
  test(`reads the address in "${message.slice(0, 50)}..."`, () => assert.deepEqual(parseAddress(message), expected));
}

test("a clock time, a manager or a flat number is not mistaken for something else", () => {
  assert.equal(parseAddress("kal 6 baje ke baad aana shop pe"), undefined);
  assert.equal(parseAddress("மேனேஜர் கிட்ட பேசணும்"), undefined);
});

const withStory: [string, object][] = [
  ["delivery boy ko rasta nahi mila, flat 203 Green Valley Apartment Opp SBI Bank 110092", { line1: "flat 203 Green Valley Apartment", landmark: "SBI Bank", pincode: "110092" }],
  ["house no change hua h ye likho: hno 5 surya enclave behind petrol pump 500072", { line1: "hno 5 surya enclave", landmark: "petrol pump", pincode: "500072" }],
  ["नया पता: फ्लैट 5, ब्लॉक C, नेओन अपार्टमेंट, बगल में एटीएम, 560001", { line1: "फ्लैट 5, ब्लॉक C, नेओन अपार्टमेंट", landmark: "एटीएम", pincode: "560001" }],
  ["அட்ரஸ் மாறி போச்சு டோர் நம்பர் 12பி நேரு நகர் மெயின் ரோடு பக்கத்துல ஸ்கூல் மதுரை 625001", { line1: "டோர் நம்பர் 12பி நேரு நகர் மெயின் ரோடு", landmark: "ஸ்கூல்", city: "மதுரை", pincode: "625001" }],
];
for (const [message, expected] of withStory) {
  test(`leaves the story out of the address in "${message.slice(0, 40)}..."`, () => assert.deepEqual(parseAddress(message), expected));
}

test("Opp. does not leave its dot in the landmark", () => {
  assert.equal(parseAddress("H.No. 14, Kamaraj Nagar, Opp. Hanuman temple, Pune 411021")?.landmark, "Hanuman temple");
});
