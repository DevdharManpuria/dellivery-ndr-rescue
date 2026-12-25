import type { Replies } from "./index.ts";

export const hinglish: Replies = {
  slots: { morning: "subah", afternoon: "dopahar", evening: "shaam" },
  or: " ya ",
  yes: "Haan",
  no: "Nahi",

  hello: (name, brand) => `Hi ${name}, hum Dellivery se hain, aapke ${brand} order ke baare mein.`,
  why: {
    CUSTOMER_NOT_REACHABLE: "Hum delivery ke liye aaye the, par aapse baat nahi ho payi.",
    FUTURE_DELIVERY_REQUESTED: "Aapne baad mein delivery karne ko kaha tha.",
    ADDRESS_ISSUE: "Courier ko aapka address nahi mila.",
    COD_NOT_READY: "Jab courier aaya tab cash ready nahi tha.",
    CUSTOMER_REFUSED: "Courier ne bataya ki aapne parcel nahi liya.",
    OTHER: "Hum isse deliver nahi kar paye.",
  },
  stopHint: "Yeh messages nahi chahiye to STOP likhiye.",
  reminder: (brand) => `Aapke ${brand} order ke baare mein ek chhota sa reminder.`,

  askWhen: (days) => `Kaunsa din theek rahega: ${days}? Subah, dopahar ya shaam?`,
  askSlot: (day, slots) => `${day} ko kab aayein: ${slots}?`,
  askDay: (slot, days) => `${slot} ke liye kaunsa din theek rahega: ${days}?`,
  askAddress: (missing) => `Please bhejiye: ${missing}.`,
  addressParts: { line1: "ghar ka number aur street", landmark: "paas ka landmark", pincode: "6 number ka pincode" },
  askWant: "Kya aapko yeh order chahiye?",
  askPayOnline: (amount) => `Kya aap ${amount} online pay karna chahenge? HAAN likhiye, hum payment link bhejenge. Ya bataiye ki cash ke liye kis din aayein.`,
  askReturn: (brand) => `Kya hum delivery cancel karke parcel ${brand} ko wapas bhej dein? Confirm karne ke liye HAAN likhiye.`,
  askChange: "Kya badalna hai? Please sahi details bhejiye.",

  confirm: (details) => `Please check kijiye:\n${details}\nKya yeh sahi hai? Confirm karne ke liye HAAN likhiye.`,
  detailAddress: (line1, landmark, pincode) => `Address: ${line1}. Landmark: ${landmark}. Pincode: ${pincode}`,
  detailPrepaid: (amount) => `Payment: ${amount} online, hum link bhejenge`,
  detailTime: (day, slot) => `Delivery: ${day}, ${slot}`,

  addressSaved: "Aapka naya address save ho gaya hai.",
  prepaidSaved: (amount) => `Aapka order ab online payment par hai. ${amount} pay karne ka link aapko mil jayega.`,
  booked: (day, slot) => `Aapki delivery ${day}, ${slot} ke liye book ho gayi hai.`,
  keepCash: (amount) => `Please ${amount} cash ready rakhiye.`,
  returned: (brand) => `Theek hai, parcel ${brand} ko wapas jayega. Aapko kuch nahi karna hai.`,
  slowSystem: "Humne note kar liya hai. System abhi slow hai, save hone mein kuch minute lag sakte hain.",

  sorry: "Sorry, hum samajh nahi paye.",
  sunday: "Hum Sunday ko delivery nahi karte.",
  tooFar: (lastDay) => `Hum sirf ${lastDay} tak book kar sakte hain.`,
  past: "Woh din nikal chuka hai.",
  todayIsOver: "Aaj ki delivery ke liye ab der ho chuki hai.",
  slotIsOver: (slot) => `Aaj ${slot} ki delivery ke liye ab der ho chuki hai.`,
  badPincode: (pincode) => `${pincode} sahi 6 number ka pincode nahi hai.`,
  notServed: (pincode) => `Pincode ${pincode} par hum delivery nahi karte. Please ek baar check kijiye.`,
  alreadyPrepaid: "Aapka order pehle se online payment par hai.",
  orderDetails: (brand, items, amount) => `Hum Dellivery hain, ${brand} ke liye delivery karte hain. Aapka order: ${items}, ${amount}.`,
  noDiscount: "Hum discount ya refund nahi de sakte. Hum order dobara la sakte hain, ya wapas bhej sakte hain.",
  onlyDelivery: "Hum sirf is delivery mein madad kar sakte hain.",

  closed: "Pareshani ke liye maaf kijiye. Hum aapko aur pareshan nahi karenge. Is order mein madad chahiye to HELP likhiye, hamari team aapse baat karegi.",
  optedOut: "Theek hai, hum aapko dobara message nahi karenge.",
  handover: "Hamari team isse dekhegi aur aapko yahin message karegi.",
};
