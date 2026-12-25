import { count, has, sentencesOf, toAsciiDigits, words } from "../text.ts";

export interface AddressParts {
  line1?: string;
  landmark?: string;
  city?: string;
  pincode?: string; // as typed, so it may be wrong: the caller must check it
}

const DOT = "\u2024"; // stands in for the dot of "No." while we split sentences

// Words that show up in addresses. One is not proof ("nobody was in the house"), so we want a second sign.
export const ADDRESS_WORDS = words(
  `flat|house|h\\.?no|plot|door|floor|block|wing|tower|building|bldg|apartments?|apts?|society|sector|phase|lane|street
  |road|rd|marg|nagar|colony|enclave|vihar|extension|layout|cross|gali|galli|mohalla|chowk|bazaa?r|makan|village|gaon
  |pin ?code|pin|residency|heights|villas?|niwas|nivas|bhavan|bhawan|complex|park|gardens?|hostel|quarters?|chawl|bagh`,
  "मकान|घर नंबर|फ्लैट|प्लॉट|गली|सड़क|मार्ग|नगर|कॉलोनी|सेक्टर|मोहल्ला|अपार्टमेंट|टॉवर|टावर|रोड|ब्लॉक|हाउस|शॉप नंबर|बिल्डिंग|मंज़िल|मंजिल|पिन ?कोड",
  "தெரு|சாலை|ரோடு|நகர்|வீட்டு எண்|கதவு எண்|டோர்|பிளாட்|அடுக்குமாடி|அபார்ட்மெண்ட்|காலனி|மாடி|வீதி|பில்டிங்|ஸ்டிரீட்|ஸ்ட்ரீட்|ஸ்டீரீட்|லே ?அவுட்|பின்கோடு|பின் ?கோட்",
);

// Words that point at a place. One of these is enough.
const BEFORE_PLACE = "landmark|near|opposite|opp|behind|beside|next to|close to|in front of|(?<!के )(?:पास में|बगल में)|नियर|ऑपोज़िट|ऑपोजिट|நியர்|ஆப்போசிட்"; // near SBI ATM
const AFTER_PLACE = "ke paa?s|ke saa?mne|ke pee?che|ke ba[gj]al|ke na[zj]dee?k|के पास|के सामने|के पीछे|के बगल|के नज़दीक|के नजदीक|அருகில்|அருகே|பக்கத்துல|பக்கத்தில்|பேக் சைடு|எதிரில்|எதிர்ல|பின்னால்|பின்னாடி"; // SBI ATM ke paas
const PLACE_WORDS = words(`${BEFORE_PLACE}|${AFTER_PLACE}`);
const AFTER_LANDMARK = `${AFTER_PLACE}|கிட்ட|பக்கம்`; // these two also mean "to a person", so they do not prove an address
const PINCODE = /(?<!\d)[1-9]\d{2}\s?\d{3}(?!\d)/;

export function looksLikeAddress(sentence: string): boolean {
  const found = count(sentence, ADDRESS_WORDS);
  const withoutClock = sentence.replace(/\d{1,2}(?::\d{2})?\s*(?:am|pm|baje|बजे|மணி)/giu, "");
  return PINCODE.test(sentence) || has(sentence, PLACE_WORDS) || found >= 2 || (found === 1 && hasNumber(withoutClock));
}

// Reads the address on our own server, so it never has to go to an AI.
export function parseAddress(message: string): AddressParts | undefined {
  const text = toAsciiDigits(message)
    .replace(/\+?\d(?:[\s-]?\d){8,}/g, "") // a phone number is not part of the address
    .replace(/\b(h\.? ?no|no|opp|apt|st|rd)\./gi, `$1${DOT}`); // these dots do not end a sentence
  const found = sentencesOf(text).filter(looksLikeAddress).join(", ").replace(/[.!?।]+(?=,|$)/g, "");
  if (!found) return undefined;
  let rest = withoutChatter(found).replace(/(?<=\d{5,6})\s+([^\d,]+)$/, (end) => (has(end, TALK) && !has(end, PLACE_WORDS) ? "" : end)); // "400053 ye hai sahi pata"

  const take = (pattern: RegExp): string | undefined => {
    const match = rest.match(pattern);
    if (match) rest = rest.replace(match[0], ",");
    return match?.[1]?.trim();
  };

  // A labelled number is the pincode even if it has the wrong length: "pincode 41102".
  const pincode = (take(/(?:pin ?code|pin|पिन ?कोड|பின்கோடு)[^\d,]{0,6}(\d[\d ]{2,8}\d)/iu)
    ?? take(/(?<!\d)([1-9]\d{2}\s?\d{3})(?!\d)/)
    ?? take(/(?<=^|,)\s*(\d{5}|\d{7})\s*(?=,|$)/))?.replace(/ /g, "");

  // "MG Road, Bangalore 560001": the TMS has its own field for the city.
  const lastPart = rest.replace(/[\s,.-]+$/, "");
  let [, withoutCity, city] = lastPart.match(CITY) ?? [];
  if (withoutCity !== undefined) rest = withoutCity;

  let landmark = take(new RegExp(`(?<![\\p{L}\\p{M}])(?:${BEFORE_PLACE})(?![\\p{L}\\p{M}])(?: is)?[\\s:${DOT}-]*([^,]+)`, "iu"))
    ?? take(STREET_THEN_PLACE) ?? take(new RegExp(`([^,]+?)\\s+(?:${AFTER_LANDMARK})(?![\\p{L}\\p{M}])[^,]*`, "iu"));
  landmark = landmark?.replace(new RegExp(`^(?:${BEFORE_PLACE})\\s+|\\s+(?:${AFTER_PLACE})$`, "giu"), "");

  const parts = rest
    .split(",")
    .map((part) => part.trim().replace(OPENING, "").replace(/\s+/g, " ").replace(/[\s-]+$/, ""))
    .filter(Boolean);
  let line1 = parts.join(", ");
  // No commas at all: "flat 402 raman enclave mandir ke paas". The street ends at its last address word.
  if (!hasNumber(line1) && landmark && HOUSE.test(landmark)) [line1, landmark] = splitStreet(landmark);
  else if (!landmark && !message.includes(",")) [line1, landmark] = splitStreet(line1);

  // "Sorry, 411021 hai" leaves only filler words behind. A real address has a number or an address word.
  const isReal = hasNumber(line1) || has(line1, ADDRESS_WORDS);
  if (!city) {
    const [, street, cityInStreet] = line1.match(CITY) ?? []; // "Sector 21, Gurgaon, opposite Cyber Hub"
    if (street) [line1, city] = [street, cityInStreet];
  }
  const tidy = (part: string) => part.replaceAll(DOT, ".");
  return { ...(isReal && { line1: tidy(line1) }), ...(landmark && { landmark: tidy(landmark) }), ...(city && { city }), ...(pincode && { pincode }) };
}

// "... மெயின் ரோடு பக்கத்துல ஸ்கூல்": after a street, the place is what follows "beside".
const STREET_THEN_PLACE = /(?<=(?:ரோடு|தெரு|நகர்|வீதி|சாலை|ஸ்ட்ரீட்)\s)(?:பக்கத்துல|பக்கத்தில்)\s+([^,]+)/u;
const hasNumber = (text: string) => /\d/.test(text);

// "house 12 main market road pvr cinema" -> ["house 12 main market road", "pvr cinema"]
function splitStreet(text: string): [street: string, rest: string | undefined] {
  const last = [...text.matchAll(ADDRESS_WORDS)].at(-1);
  if (!last) return [text, undefined];
  const end = last.index + last[0].length + (text.slice(last.index + last[0].length).match(/^\S*/)?.[0].length ?? 0); // Tamil endings
  const after = text.slice(end).trim();
  // "Flat 402": the number after the last address word still belongs to the street.
  return after.length < 3 || hasNumber(after) ? [text, undefined] : [text.slice(0, end), after];
}

const CITY = new RegExp(
  "^(.*?)[\\s,]*(?<![\\p{L}\\p{M}])(mumbai|navi mumbai|thane|pune|nagpur|nashik|new delhi|delhi|noida|gurgaon|gurugram|ghaziabad|faridabad" +
    "|bangalore|bengaluru|mysore|mysuru|hyderabad|chennai|coimbatore|madurai|trichy|tiruchirappalli|salem|kochi|kolkata|howrah" +
    "|ahmedabad|surat|vadodara|rajkot|jaipur|jodhpur|udaipur|lucknow|kanpur|varanasi|agra|patna|ranchi|bhopal|indore|chandigarh" +
    "|ludhiana|amritsar|guwahati|bhubaneswar|visakhapatnam|vijayawada" +
    "|मुंबई|पुणे|दिल्ली|नई दिल्ली|नोएडा|गुड़गांव|बेंगलुरु|हैदराबाद|चेन्नई|कोलकाता|जयपुर|लखनऊ|कानपुर|वाराणसी|पटना|रांची|भोपाल|इंदौर|अहमदाबाद" +
    "|சென்னை|கோயம்புத்தூர்|கோவை|மதுரை|திருச்சி|சேலம்|திருநெல்வேலி|ஈரோடு|வேலூர்|திருப்பூர்|பெங்களூர்)$",
  "iu",
);

// "Pata badal gaya hai, h no 12 Gandhi Nagar": the address begins at the house number.
// Only cuts when the words before it are clearly talk, because "Sunrise, 302" starts with a building name.
const TALK = words(
  `address|pata|galat|wrong|hai|h|tha|ho gaya|gaya|is|was|please|sorry|change|changed|new|naya|mera|my|note|update|use|correct|bhejo|yaha|deliver|send|location|shifted|moved|nahi|mila|rasta|likho|likhna|ye|yeh|hua`,
  "पता|पते|अपडेट|सही|गलत|ग़लत|है|था|थे|बदल|नया|नए|मेरा|भेजो|भेजिए|कृपया|यहाँ|एड्रेस|घर",
  "முகவரி|அட்ரஸ்|தவறு|தப்பு|மாறி|மாத்தி|மாற்ற|புது|புதிய|என்|எங்க|இந்த|வீடு|லொக்கேஷன்",
);
const HOUSE_WORDS =
  "flat|house|h\\.? ?no|hno|plot|door|room|shop|block|makan|quarter|मकान|फ्लैट|प्लॉट|घर नंबर|हाउस|शॉप" +
  "|டோர்|கதவு|ஹவுஸ்|(?:வீட்டு )?எண்|பிளாட்|பிளாக்|நம்பர்";
const NOT_INSIDE_A_WORD = "(?<![\\p{L}\\p{M}\\d])";
const HOUSE = new RegExp(`#|${NOT_INSIDE_A_WORD}(?:${HOUSE_WORDS})(?![\\p{L}\\p{M}])|${NOT_INSIDE_A_WORD}(?:[a-z][\\s-]?)?\\d`, "iu");
// "House no change hua hai: h no 5 ..." names the house twice. The one followed by a number is the address.
const HOUSE_NUMBER = new RegExp(`${NOT_INSIDE_A_WORD}(?:${HOUSE_WORDS})(?: (?:no|number|नंबर|நம்பர்))?[\\s.${DOT}:#-]*(?:[a-z][\\s-]?)?\\d`, "iu");

function withoutChatter(found: string): string {
  let text = found.replace(/\s+/g, " ");
  const [, before = "", afterColon = ""] = text.match(/^([^:\d]*):(.+)$/) ?? []; // "Galat pata tha, sahi hai: Great Estate, ..."
  if (has(before, TALK)) text = afterColon.trim();
  const numbered = text.search(HOUSE_NUMBER);
  const start = numbered >= 0 ? numbered : text.search(HOUSE);
  return start > 0 && has(text.slice(0, start).replace(OPENING, ""), TALK) ? text.slice(start) : text;
}

const OPENING = new RegExp(
  "^(?:it is|it's|its|i live (?:at|in)|deliver (?:to|at)" +
    "|(?:(?:my|the|full|new|correct|right|sahi|mera|naya|pura) )*address(?: is| hai)?" +
    "|(?:सही |मेरा |नया |पूरा )*पता(?: है)?|(?:என் |சரியான |முழு )*முகவரி)(?![\\p{L}\\p{M}])[\\s:-]*",
  "iu",
);
