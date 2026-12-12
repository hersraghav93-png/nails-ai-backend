"use strict";
const crypto = require("node:crypto");
const { fault } = require("../config.cjs");

// Deliberately limited to conservative facts in the owning business FAQ seed,
// database/seeds/004_faqs.sql (FAQ 3,4,6,11,13,14,17,22,23). No price,
// promotion, delivery quote, fixed reuse count or confirmed booking is inferred.
const SOURCE = "database/seeds/004_faqs.sql: FAQ 3,4,6,11,13,14,17,22,23; https://nailsbydivya.store/#product-measure-guide (sizing)";
const FACTS_VERSION = "nbd-faq-conservative-2026-12-05-v2";
const TEXT = Object.freeze({
  en: {
    sizing: "Place flexible tape across the widest part of each natural nail and mark both edges. Lay the tape flat against a ruler and note the width in millimetres (mm). Measure all ten nails, then share the left- and right-hand widths from thumb to pinky. The team can check your measurements before confirming your set.",
    reuse: "Press-on nails can be reused with proper application, gentle removal and good care. Avoid excessive water immediately after application and store them safely after removal. Reuse depends on care; a fixed number of wears is not guaranteed.",
    offers: "I can help you check an offer, but I cannot confirm a discount or coupon from a message alone. Please share the product or code. Current backend pricing and checkout validation must confirm eligibility before any saving is promised.",
    shipping: "Delivery is available across India. Timing depends on your location. Please share your city or PIN code so the team can check delivery details. I cannot quote a delivery charge or promise a delivery date until it is verified.",
    custom: "You can share a reference image, outfit or design idea for a custom set. Colours, finish, length and shape can be discussed. The team will confirm the design and price before production.",
    booking: "Please share the service, preferred date and your area. I can prepare a booking request for the team; an appointment is confirmed only after availability and details are checked.",
    order: "For order help, please use your authenticated website account or ask the team to verify ownership securely. A WhatsApp message or order number alone does not let me disclose an order's private details.",
    human: "I will pause automated assistance and flag this conversation for the team. Please share what you need help with; I cannot promise an immediate response time.",
    stop: "You have asked to stop automated messages. This conversation must stay paused; the team can help with any further request.",
    product: "Please share the product name or SKU. I can request a current backend price and availability check; the final payable amount must be validated at checkout.",
    welcome: "Hello! I can help with press-on sizing, care, custom designs, product enquiries or a booking request. What would you like help with?",
  },
  hi: {
    sizing: "हर प्राकृतिक नाखून के सबसे चौड़े हिस्से पर लचीला टेप रखकर दोनों किनारे निशान लगाएँ। टेप को रूलर पर सीधा रखकर चौड़ाई मिलीमीटर (mm) में लिखें। सभी दस नाखून मापें और दोनों हाथों के माप अंगूठे से छोटी उँगली के क्रम में साझा करें। सेट की पुष्टि से पहले टीम माप जाँच सकती है।",
    reuse: "सही तरीके से लगाने, धीरे से उतारने और अच्छी देखभाल करने पर प्रेस-ऑन नेल्स दोबारा इस्तेमाल हो सकते हैं। लगाने के तुरंत बाद बहुत पानी से बचाएँ और उतारने के बाद सुरक्षित रखें। कितनी बार इस्तेमाल होंगे, इसकी निश्चित गारंटी नहीं है।",
    offers: "ऑफर जाँचने में मदद कर सकती हूँ, लेकिन केवल संदेश के आधार पर डिस्काउंट या कूपन की पुष्टि नहीं कर सकती। प्रोडक्ट या कोड साझा करें; बचत का वादा करने से पहले बैकएंड कीमत और चेकआउट पर पात्रता की जाँच ज़रूरी है।",
    shipping: "भारत भर में डिलीवरी उपलब्ध है। समय आपके स्थान पर निर्भर करता है। अपना शहर या पिन कोड साझा करें ताकि टीम जानकारी जाँच सके। जाँच से पहले डिलीवरी शुल्क या तारीख की पुष्टि नहीं कर सकती।",
    custom: "कस्टम सेट के लिए रेफरेंस फोटो, आउटफिट या डिज़ाइन का विचार साझा कर सकते हैं। रंग, फिनिश, लंबाई और शेप पर बात हो सकती है। बनाने से पहले टीम डिज़ाइन और कीमत की पुष्टि करेगी।",
    booking: "सेवा, पसंदीदा तारीख और अपना इलाका साझा करें। मैं टीम के लिए बुकिंग अनुरोध तैयार कर सकती हूँ; उपलब्धता और विवरण जाँचने के बाद ही अपॉइंटमेंट की पुष्टि होगी।",
    order: "ऑर्डर की मदद के लिए वेबसाइट के अपने सुरक्षित खाते का इस्तेमाल करें या टीम से सुरक्षित तरीके से मालिकाना सत्यापित करवाएँ। केवल WhatsApp संदेश या ऑर्डर नंबर से निजी विवरण साझा नहीं कर सकती।",
    human: "मैं अपने आप दिए जाने वाले जवाब रोककर बातचीत टीम के ध्यान में लाऊँगी। बताइए किस मदद की ज़रूरत है; तुरंत जवाब मिलने का वादा नहीं कर सकती।",
    stop: "आपने अपने आप भेजे जाने वाले संदेश रोकने को कहा है। यह बातचीत रुकी रहेगी; आगे की मदद के लिए टीम से संपर्क कर सकते हैं।",
    product: "प्रोडक्ट का नाम या SKU साझा करें। मौजूदा कीमत और उपलब्धता बैकएंड से जाँची जानी चाहिए; अंतिम भुगतान की पुष्टि चेकआउट पर होगी।",
    welcome: "नमस्ते! प्रेस-ऑन साइज़, देखभाल, कस्टम डिज़ाइन, प्रोडक्ट या बुकिंग अनुरोध में मदद कर सकती हूँ। आपको किस बारे में जानकारी चाहिए?",
  },
  hinglish: {
    sizing: "Har natural nail ke sabse chaude hisse par flexible tape rakhkar dono edges mark karein. Tape ko ruler par flat rakhkar width millimetres (mm) mein note karein. Saare 10 nails measure karke left aur right hand ke widths thumb se pinky tak share karein. Set confirm karne se pehle team measurements check kar sakti hai.",
    reuse: "Sahi application, gentle removal aur achhi care ke saath press-on nails dobara use ho sakte hain. Lagane ke turant baad zyada paani se bachayein aur remove karne ke baad safely store karein. Fixed wears ya reuse count ki guarantee nahi hai.",
    offers: "Offer check karne mein help kar sakti hoon, lekin message ke basis par discount ya coupon confirm nahi kar sakti. Product ya code share karein; saving promise karne se pehle backend price aur checkout eligibility validate honi chahiye.",
    shipping: "India bhar mein delivery available hai. Time location par depend karta hai. Apna city ya PIN code share karein taaki team details check kare. Verify hone se pehle delivery charge ya date promise nahi kar sakti.",
    custom: "Custom set ke liye reference photo, outfit ya design idea share karein. Colour, finish, length aur shape discuss kar sakte hain. Production se pehle team design aur price confirm karegi.",
    booking: "Service, preferred date aur apna area share karein. Team ke liye booking request prepare ho sakti hai; availability aur details check hone ke baad hi appointment confirm hogi.",
    order: "Order help ke liye authenticated website account use karein ya team se ownership securely verify karwayein. Sirf WhatsApp message ya order number se private order details share nahi kar sakti.",
    human: "Automated assistance pause karke conversation team ke liye flag kar rahi hoon. Batayein kis cheez mein help chahiye; immediate reply time promise nahi kar sakti.",
    stop: "Aapne automated messages stop karne ko kaha hai. Conversation paused rahegi; aage help ke liye team se baat kar sakte hain.",
    product: "Product name ya SKU share karein. Current price aur availability backend se verify honi chahiye; final payable amount checkout par validate hoga.",
    welcome: "Hi! Press-on sizing, care, custom designs, product enquiry ya booking request mein help kar sakti hoon. Aapko kis baare mein help chahiye?",
  },
});
function classify(text) {
  if (typeof text !== "string" || text.length > 4000) throw fault("INVALID_MESSAGE");
  const t = text.trim().toLowerCase().replace(/[.!?।]+$/u,'').trim();
  const language = /[\u0900-\u097f]/u.test(t) ? "hi" : /\b(hai|hain|hoon|hu|chahiye|kaise|kya|kitna|kitne|mujhe|nahi|aap|karna|bhej|batao|baat|dobara|sakta|sakti|sakte|mein|dono|kaunse|utaaru|utaru|nikalu|karen|karun|lagau|karein)\b/.test(t) ? "hinglish" : "en";
  let intent = "welcome";
  if (/^(stop|unsubscribe|opt out|stop messages|stop messaging|do not message me|don't message me|no more messages|band karo|message band karo|messages band karo|बंद करो|मैसेज बंद करो|संदेश बंद करो|रोकें)$/u.test(t)) intent = "stop";
  else if (/\b(human|agent|person|escalat\w*)\b|talk to divya|इंसान|टीम से|baat kar/u.test(t)) intent = "human";
  else if (/\b(order|tracking|track|refund|cancel)\b|ऑर्डर|रिफंड/u.test(t)) intent = "order";
  else if (/\b(offers?|discounts?|coupons?|promos?|free|b2g1)\b|ऑफर|कूपन|डिस्काउंट/u.test(t)) intent = "offers";
  else if (/\b(ship\w*|deliver\w*|courier|postage)\b|डिलीवरी|शिपिंग/u.test(t)) intent = "shipping";
  else if (/\b(book\w*|appointment|slot|service)\b|बुकिंग|अपॉइंटमेंट/u.test(t)) intent = "booking";
  else if (/\b(custom\w*|design|outfit|reference)\b|कस्टम|डिज़ाइन/u.test(t)) intent = "custom";
  else if (/\b(reus\w*|wear\w*|care|remove|removal|dobara)\b|दोबारा|देखभाल/u.test(t)) intent = "reuse";
  else if (/\b(siz\w*|measur\w*|fit|width)\b|साइज़|साइज|माप/u.test(t)) intent = "sizing";
  else if (/\b(price|cost|product|sku|buy)\b|कीमत|दाम|प्रोडक्ट/u.test(t) || /[a-z]{2,10}-\d{2,8}/i.test(t)) intent = "product";
  return { intent, language };
}
function fallback(text, selection) {
  const { intent, language } = selection || classify(text);
  if (!Object.hasOwn(TEXT, language) || !Object.hasOwn(TEXT[language], intent)) throw fault("INVALID_FALLBACK_SELECTION");
  const response = { renderer: FACTS_VERSION, intent, language, disclosure: { en: "NBD automated assistant", hi: "NBD स्वचालित सहायक", hinglish: "NBD automated assistant" }[language],
    body: TEXT[language][intent], source: SOURCE, requiresHuman: ["human", "stop"].includes(intent), commercialClaims: [] };
  response.digest = crypto.createHash("sha256").update(JSON.stringify(response)).digest("hex");
  return Object.freeze(response);
}
function textOf(draft) { return draft.disclosure + "\n\n" + draft.body; }
module.exports = { classify, fallback, textOf, FACTS_VERSION, SOURCE };
