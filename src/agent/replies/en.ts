// Everything the agent can say in English. The other languages must have the same entries.
export const en = {
  slots: { morning: "morning", afternoon: "afternoon", evening: "evening" },
  or: " or ",
  yes: "Yes",
  no: "No",

  // The first message: hello + why we write + a question + how to stop.
  hello: (name: string, brand: string) => `Hi ${name}, this is Dellivery, about your ${brand} order.`,
  why: {
    CUSTOMER_NOT_REACHABLE: "We tried to deliver it but could not reach you.",
    FUTURE_DELIVERY_REQUESTED: "You asked us to deliver it later.",
    ADDRESS_ISSUE: "Our courier could not find your address.",
    COD_NOT_READY: "The cash was not ready when our courier came.",
    CUSTOMER_REFUSED: "Our courier told us that you did not take it.",
    OTHER: "We could not deliver it.",
  },
  stopHint: "Reply STOP if you do not want these messages.",
  reminder: (brand: string) => `A short reminder about your ${brand} order.`,

  // Questions
  askWhen: (days: string) => `Which day suits you: ${days}? Morning, afternoon or evening?`,
  askSlot: (day: string, slots: string) => `When should we come on ${day}: ${slots}?`,
  askDay: (slot: string, days: string) => `Which day should we come in the ${slot}: ${days}?`,
  askAddress: (missing: string) => `Please send: ${missing}.`,
  addressParts: { line1: "house number and street", landmark: "a landmark nearby", pincode: "6-digit pincode" },
  askWant: "Do you still want this order?",
  askPayOnline: (amount: string) => `Would you like to pay ${amount} online instead? Reply YES and we will send a payment link. Or tell us a day to come for the cash.`,
  askReturn: (brand: string) => `Should we cancel the delivery and send the parcel back to ${brand}? Reply YES to confirm.`,
  askChange: "What should we change? Please send the correct details.",

  // Before saving anything we show it to the customer.
  confirm: (details: string) => `Please check:\n${details}\nIs this right? Reply YES to confirm.`,
  detailAddress: (line1: string, landmark: string, pincode: string) => `Address: ${line1}. Landmark: ${landmark}. Pincode: ${pincode}`,
  detailPrepaid: (amount: string) => `Payment: ${amount} online, with a link we send you`,
  detailTime: (day: string, slot: string) => `Delivery: ${day}, ${slot}`,

  // After saving
  addressSaved: "Your new address is saved.",
  prepaidSaved: (amount: string) => `Your order is changed to online payment. You will get a link to pay ${amount}.`,
  booked: (day: string, slot: string) => `Your delivery is booked for ${day}, ${slot}.`,
  keepCash: (amount: string) => `Please keep ${amount} cash ready.`,
  returned: (brand: string) => `Okay, the parcel will go back to ${brand}. You do not need to do anything.`,
  slowSystem: "We have noted this. Our system is slow right now, so saving it may take a few minutes.",

  // Short notes that go before a question
  sorry: "Sorry, we did not understand that.",
  sunday: "We do not deliver on Sundays.",
  tooFar: (lastDay: string) => `We can only book up to ${lastDay}.`,
  past: "That day has already passed.",
  todayIsOver: "It is too late for a delivery today.",
  slotIsOver: (slot: string) => `It is too late for this ${slot}.`,
  badPincode: (pincode: string) => `${pincode} is not a correct 6-digit pincode.`,
  notServed: (pincode: string) => `We do not deliver to pincode ${pincode}. Please check it once.`,
  alreadyPrepaid: "Your order is already set to online payment.",
  orderDetails: (brand: string, items: string, amount: string) => `We are Dellivery, the delivery company for ${brand}. Your order: ${items}, ${amount}.`,
  noDiscount: "We cannot give discounts or refunds. We can bring the order again, or send it back.",
  onlyDelivery: "We can only help with this delivery.",

  closed: "We are sorry for the trouble. We will leave it here. If you want help with this order, reply HELP and our team will contact you.",
  optedOut: "Okay, we will not message you again.",
  handover: "Our team will look at this and message you here.",
};
