import type { Replies } from "./index.ts";

export const hi: Replies = {
  slots: { morning: "सुबह", afternoon: "दोपहर", evening: "शाम" },
  or: " या ",
  yes: "हाँ",
  no: "नहीं",

  hello: (name, brand) => `नमस्ते ${name}, हम Dellivery से हैं, आपके ${brand} ऑर्डर के बारे में।`,
  why: {
    CUSTOMER_NOT_REACHABLE: "हम डिलीवरी के लिए आए थे, पर आपसे बात नहीं हो पाई।",
    FUTURE_DELIVERY_REQUESTED: "आपने बाद में डिलीवरी करने को कहा था।",
    ADDRESS_ISSUE: "कूरियर को आपका पता नहीं मिला।",
    COD_NOT_READY: "जब कूरियर आया तब नकद तैयार नहीं था।",
    CUSTOMER_REFUSED: "कूरियर ने बताया कि आपने पार्सल नहीं लिया।",
    OTHER: "हम इसे डिलीवर नहीं कर पाए।",
  },
  stopHint: "ये मैसेज नहीं चाहिए तो STOP लिखिए।",
  reminder: (brand) => `आपके ${brand} ऑर्डर के बारे में एक छोटा सा रिमाइंडर।`,

  askWhen: (days) => `कौन सा दिन ठीक रहेगा: ${days}? सुबह, दोपहर या शाम?`,
  askSlot: (day, slots) => `${day} को कब आएँ: ${slots}?`,
  askDay: (slot, days) => `${slot} के लिए कौन सा दिन ठीक रहेगा: ${days}?`,
  askAddress: (missing) => `कृपया भेजिए: ${missing}।`,
  addressParts: { line1: "घर का नंबर और गली", landmark: "पास का लैंडमार्क", pincode: "6 अंकों का पिनकोड" },
  askWant: "क्या आपको यह ऑर्डर चाहिए?",
  askPayOnline: (amount) => `क्या आप ${amount} ऑनलाइन देना चाहेंगे? हाँ लिखिए, हम पेमेंट लिंक भेजेंगे। या बताइए कि नकद के लिए किस दिन आएँ।`,
  askReturn: (brand) => `क्या हम डिलीवरी रद्द करके पार्सल ${brand} को वापस भेज दें? पक्का करने के लिए हाँ लिखिए।`,
  askChange: "क्या बदलना है? कृपया सही जानकारी भेजिए।",

  confirm: (details) => `कृपया जाँच लीजिए:\n${details}\nक्या यह सही है? पक्का करने के लिए हाँ लिखिए।`,
  detailAddress: (line1, landmark, pincode) => `पता: ${line1}। लैंडमार्क: ${landmark}। पिनकोड: ${pincode}`,
  detailPrepaid: (amount) => `भुगतान: ${amount} ऑनलाइन, हम लिंक भेजेंगे`,
  detailTime: (day, slot) => `डिलीवरी: ${day}, ${slot}`,

  addressSaved: "आपका नया पता सेव हो गया है।",
  prepaidSaved: (amount) => `आपका ऑर्डर अब ऑनलाइन पेमेंट पर है। ${amount} देने का लिंक आपको मिल जाएगा।`,
  booked: (day, slot) => `आपकी डिलीवरी ${day}, ${slot} के लिए बुक हो गई है।`,
  keepCash: (amount) => `कृपया ${amount} नकद तैयार रखिए।`,
  returned: (brand) => `ठीक है, पार्सल ${brand} को वापस जाएगा। आपको कुछ नहीं करना है।`,
  slowSystem: "हमने नोट कर लिया है। सिस्टम अभी धीमा है, सेव होने में कुछ मिनट लग सकते हैं।",

  sorry: "माफ़ कीजिए, हम समझ नहीं पाए।",
  sunday: "हम रविवार को डिलीवरी नहीं करते।",
  tooFar: (lastDay) => `हम सिर्फ़ ${lastDay} तक बुक कर सकते हैं।`,
  past: "वह दिन निकल चुका है।",
  todayIsOver: "आज की डिलीवरी के लिए अब देर हो चुकी है।",
  slotIsOver: (slot) => `आज ${slot} की डिलीवरी के लिए अब देर हो चुकी है।`,
  badPincode: (pincode) => `${pincode} सही 6 अंकों का पिनकोड नहीं है।`,
  notServed: (pincode) => `पिनकोड ${pincode} पर हम डिलीवरी नहीं करते। कृपया एक बार जाँच लीजिए।`,
  alreadyPrepaid: "आपका ऑर्डर पहले से ऑनलाइन पेमेंट पर है।",
  orderDetails: (brand, items, amount) => `हम Dellivery हैं, ${brand} के लिए डिलीवरी करते हैं। आपका ऑर्डर: ${items}, ${amount}।`,
  noDiscount: "हम छूट या रिफंड नहीं दे सकते। हम ऑर्डर दोबारा ला सकते हैं, या वापस भेज सकते हैं।",
  onlyDelivery: "हम सिर्फ़ इस डिलीवरी में मदद कर सकते हैं।",

  closed: "परेशानी के लिए माफ़ कीजिए। हम आपको और परेशान नहीं करेंगे। इस ऑर्डर में मदद चाहिए तो HELP लिखिए, हमारी टीम आपसे बात करेगी।",
  optedOut: "ठीक है, हम आपको दोबारा मैसेज नहीं करेंगे।",
  handover: "हमारी टीम इसे देखेगी और आपको यहीं मैसेज करेगी।",
};
