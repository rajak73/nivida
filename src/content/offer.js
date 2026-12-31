// Offer v2: the public landing page and the first-message text, in three versions
// (English, Hindi in Devanagari, Hindi in Roman letters).
//
// Rules this file keeps:
// - Details only the team knows are square-bracket placeholders ([FOUNDER NAME] ...). They are filled from
//   settings (OFFER_* in deploy/nivida.env.example), never typed into this file.
// - No customer names, reviews, counts or accuracy figures. The accuracy line is a placeholder until a person
//   signs it off (docs/accuracy-statement.md).
// - The page is not published while a placeholder is left or while it promises something the code does not
//   do yet: offerProblems() lists both, and the server refuses to start with OFFER_V2=1 until the list is empty.
// - The honest limits stay in all three versions.
//
// The Hindi here was written by an AI model. A person on the team must read both Hindi versions aloud and
// fix what sounds wrong before OFFER_V2 is switched on (plan item 11).

export const OFFER_VERSIONS = {
  en: { label: 'English', lang: 'en' },
  hi: { label: 'हिन्दी', lang: 'hi' },
  'hi-latn': { label: 'Hindi (Roman)', lang: 'hi-Latn' },
};

/** Placeholder -> where its value comes from. `perVersion` values are sentences, so each version needs its own. */
export const PLACEHOLDERS = {
  '[FOUNDER NAME]': { setting: 'OFFER_FOUNDER_NAME', get: (c) => c.offer.founderName },
  '[CITY]': { setting: 'OFFER_CITY', get: (c) => c.offer.city },
  '[PHONE]': { setting: 'OFFER_PHONE', get: (c) => c.offer.phone },
  '[LEGAL NAME]': { setting: 'OPERATOR_LEGAL_NAME', get: (c) => c.operator.legalName },
  '[TERMS LINK]': { setting: 'OFFER_TERMS_LINK', get: (c) => c.offer.termsLink },
  '[GST LINE]': { setting: 'OFFER_GST_LINE', perVersion: true, get: (c, v) => c.offer.gstLine[v] },
  '[ACCURACY LINE]': { setting: 'OFFER_ACCURACY_LINE', perVersion: true, get: (c, v) => c.offer.accuracyLine[v] },
  '[AI TRAINING LINE]': { setting: 'OFFER_AI_TRAINING_LINE', perVersion: true, get: (c, v) => c.offer.aiTrainingLine[v] },
};
const SUFFIX = { en: '', hi: '_HI', 'hi-latn': '_HI_LATN' };
export const settingName = (token, version) => `${PLACEHOLDERS[token].setting}${PLACEHOLDERS[token].perVersion ? SUFFIX[version] : ''}`;

/**
 * What the offer promises that later build items deliver. While `built` is false the page cannot be
 * published. The engineer who finishes an item sets its flag to true in the same commit.
 */
export const OFFER_DEPENDS_ON = [
  { item: 4, built: true, promise: 'a bid needs only a label such as "Client A", with no client record' },
  { item: 5, built: false, promise: 'the client note carries only the consultant’s firm name and phone' },
  { item: 6, built: false, promise: 'the checklist starts with what was read and what was not read' },
  { item: 7, built: false, promise: 'one bid pack (main PDF, attached files, corrigenda) is one bid, with file name and page on every line' },
  { item: 8, built: false, promise: 'a named team member checks each checklist before the user sees it' },
  { item: 9, built: false, promise: 'a public sample checklist and client note' },
  { item: 14, built: false, promise: 'Excel export' },
  { item: 15, built: false, promise: 'first 3 bid packs free, then Rs 99 a pack or the Rs 499 and Rs 999 monthly plans, with a numbered bill' },
  { item: 16, built: false, promise: 'users can delete their files at any time' },
];

// A line is a string, or { aiOn, aiOff } where the true wording depends on whether the AI pass is switched on.
const EN = {
  audience: 'For people who read GeM bids for other people: solo GeM and tender consultants, small consultancies, freelance bid specialists.',
  headline: 'Nivida: a second check on your GeM bid, after you have read it.',
  lead: 'Send a bid you have already filed. See if it finds anything you missed. First 3 bid packs free.',
  draft: 'Draft. Not published. The marked words in square brackets must be filled first.',
  ui: { cta: 'Send a bid you have already filed', ctaNote: 'First 3 bid packs free. No card. No advance.', price: 'Price', limits: 'Honest limits', login: 'Log in', versions: 'Language' },
  sections: [
    {
      id: 'get',
      title: 'What you get',
      ordered: true,
      items: [
        'You upload the bid pack: the main bid PDF, every file the buyer attached (ATC, specification, scope of work) and every corrigendum. That is one bid and one price.',
        'The checklist starts with what we read and what we did not read: each file, each linked file you did not upload, each scanned page we could not read. We never skip a page silently.',
        'One checklist: eligibility, turnover, past experience, EMD, documents to upload, buyer’s special terms. Each line shows the file name and page number and carries a mark: Go, Check or No-go. Every line starts at Check, because we do not hold your client’s papers. You mark it Go or No-go when you have checked.',
        'When a corrigendum comes, add it to the pack. You see what changed.',
        'One list of last dates for all your bids.',
        'A short note for your client in Hindi or English. It carries your firm’s name and phone number. Our name is not on it. (The Gujarati note is written by an AI model. No native reader has checked it yet. We say so until one has.)',
        'Excel export, so you can merge it with your own sheet.',
        'During this trial a named person on our team checks each checklist against the files before you get it. So it takes up to 2 working hours, 10 am to 8 pm, Monday to Saturday. Not 10 minutes.',
      ],
    },
    {
      id: 'not',
      title: 'What it is not',
      items: [
        'It does not replace your reading.',
        'It does not find tenders.',
        'It does not fill or submit bids.',
        'It does not match your product’s data sheet to the technical specification.',
        'GeM bids only: no CPPP, state portal or works tenders yet.',
        'It does not need your GeM login or password.',
      ],
    },
    {
      id: 'chatbot',
      title: 'Why not a free chatbot',
      items: [
        'The same fixed checklist every time.',
        'File and page number on every line.',
        'A list of what was not read.',
        'Corrigendum compare.',
        'One list of last dates.',
        'We have not yet measured ourselves against a free chatbot. We will run 5 bid packs through both and publish the result, whichever way it goes.',
      ],
    },
    {
      id: 'promises',
      title: 'Our promises to consultants (in writing, signed by [FOUNDER NAME])',
      items: [
        'We never contact your clients. You need not tell us who they are. A label like “Client A” is enough.',
        'Your files are seen only by you and by the team member who checks your checklist. You can delete them at any time.',
        '[AI TRAINING LINE]',
        'After your free packs we tell you the price once. We do not chase you with calls.',
        'During this trial we do not go to your clients to sell.',
      ],
    },
    {
      id: 'price',
      title: 'Price',
      items: [
        'First 3 bid packs: free. No card. No advance.',
        'Firms with staff: ask for a 14-day trial of up to 15 bid packs, free, after one short call.',
        'After that: Rs 99 a bid pack. You see the checklist first. You pay by UPI after.',
        'Or Rs 499 a month for up to 20 bid packs. Or Rs 999 a month for up to 50 bid packs and 3 staff logins.',
        'Attachments and corrigenda never count as extra bids.',
        'Month by month. No yearly plan. No auto-renewal. No hidden per-use charge.',
        'A numbered bill for every payment. [GST LINE]',
        'If you show us a term in the files you uploaded that our checklist did not list, that bid pack is free, or refunded if you paid.',
      ],
    },
    {
      id: 'start',
      title: 'First step',
      ordered: true,
      items: [
        'Open the sample: one finished checklist and client note made from a public GeM bid. No upload needed.',
        'Send one bid you have already filed or lost, with its attached files. You already know the answer.',
        'Compare our checklist with your own list. Tell us what it missed and what it caught.',
        'If it caught nothing you did not already have, do not use us.',
        'If it did, send your next live bid.',
      ],
    },
    {
      id: 'who',
      title: 'Who we are',
      items: ['[FOUNDER NAME], [CITY]. Phone and WhatsApp: [PHONE], answered 10 am to 8 pm. Legal name on the bill: [LEGAL NAME].'],
    },
    {
      id: 'limits',
      title: 'Honest limits',
      items: [
        'We are a new, small team. We have no customers and no reviews yet.',
        {
          aiOn: 'A program with fixed rules reads the files. An AI model also reads the buyer’s special terms. Both make mistakes. [ACCURACY LINE]',
          aiOff: 'A program with fixed rules reads the files. No AI model reads your files in this version. The program makes mistakes. [ACCURACY LINE]',
        },
        'Scanned pages: not measured. We list them as not read.',
        'One missed clause can get a bid rejected. We do not promise that a bid will qualify or win. Our only remedy for a miss is that pack’s fee. Terms: [TERMS LINK]',
        'We do not give legal advice. We are not linked to GeM or any government body.',
      ],
    },
  ],
  // First message: the honest limits in three lines, then a link to the rest.
  firstMessage: [
    'Hello. I am [FOUNDER NAME], from [CITY]. We are a new, small team.',
    'Our tool Nivida is a second check on a GeM bid, after you have read it. Send one bid you have already filed, with its attached files. See if it finds anything you missed. First 3 bid packs are free. No card, no advance.',
    'Honest limits:',
    '1. We have no customers and no reviews yet.',
    '2. The tool makes mistakes. It does not replace your reading.',
    '3. One missed clause can get a bid rejected. We do not promise that a bid will qualify or win.',
    'All our limits, prices and promises: [OFFER LINK]',
    'Phone and WhatsApp: [PHONE], 10 am to 8 pm.',
  ],
};

const HI = {
  audience: 'उन लोगों के लिए जो दूसरों के लिए GeM बिड पढ़ते हैं: अकेले काम करने वाले GeM और टेंडर कंसल्टेंट, छोटी कंसल्टेंसी, फ्रीलांस बिड स्पेशलिस्ट।',
  headline: 'Nivida: आपकी GeM बिड की दूसरी जाँच, आपके पढ़ लेने के बाद।',
  lead: 'ऐसी बिड भेजिए जो आप पहले ही भर चुके हैं। देखिए कि इसे कुछ ऐसा मिलता है या नहीं जो आपसे छूट गया था। पहले 3 बिड पैक मुफ़्त।',
  draft: 'ड्राफ़्ट। अभी प्रकाशित नहीं। चौकोर कोष्ठक वाले निशान लगे शब्द पहले भरने हैं।',
  ui: { cta: 'पहले भरी हुई एक बिड भेजिए', ctaNote: 'पहले 3 बिड पैक मुफ़्त। कोई कार्ड नहीं। कोई एडवांस नहीं।', price: 'दाम', limits: 'सच्ची सीमाएँ', login: 'लॉग इन', versions: 'भाषा' },
  sections: [
    {
      id: 'get',
      title: 'आपको क्या मिलेगा',
      ordered: true,
      items: [
        'आप बिड पैक अपलोड करते हैं: मुख्य बिड PDF, खरीदार की जोड़ी हुई हर फ़ाइल (ATC, स्पेसिफिकेशन, स्कोप ऑफ़ वर्क) और हर कॉरिजेंडम। यह एक बिड है और एक ही दाम।',
        'चेकलिस्ट सबसे पहले बताती है कि हमने क्या पढ़ा और क्या नहीं पढ़ा: हर फ़ाइल, हर लिंक की हुई फ़ाइल जो आपने अपलोड नहीं की, हर स्कैन किया हुआ पेज जो हम पढ़ नहीं पाए। हम कोई पेज चुपचाप नहीं छोड़ते।',
        'एक चेकलिस्ट: पात्रता, टर्नओवर, पिछला अनुभव, EMD, अपलोड करने वाले दस्तावेज़, खरीदार की विशेष शर्तें। हर लाइन पर फ़ाइल का नाम और पेज नंबर होता है, और एक निशान: Go, Check या No-go। हर लाइन Check से शुरू होती है, क्योंकि आपके क्लाइंट के काग़ज़ हमारे पास नहीं हैं। जाँच लेने के बाद आप उसे Go या No-go करते हैं।',
        'कॉरिजेंडम आए तो उसे पैक में जोड़ दीजिए। क्या बदला, यह दिख जाएगा।',
        'आपकी सभी बिड की आख़िरी तारीख़ों की एक सूची।',
        'आपके क्लाइंट के लिए हिंदी या अंग्रेज़ी में एक छोटा नोट। उस पर आपकी फ़र्म का नाम और फ़ोन नंबर होता है। हमारा नाम उस पर नहीं होता। (गुजराती नोट एक AI मॉडल का लिखा हुआ है। किसी गुजराती जानने वाले ने उसे अभी तक नहीं जाँचा है। जब तक कोई जाँच न ले, हम यह बताते रहेंगे।)',
        'Excel एक्सपोर्ट, ताकि आप इसे अपनी शीट में मिला सकें।',
        'इस ट्रायल के दौरान हमारी टीम का एक व्यक्ति, जिसका नाम आपको बताया जाता है, हर चेकलिस्ट को फ़ाइलों से मिलाकर जाँचता है। उसके बाद ही वह आपको मिलती है। इसलिए इसमें 2 कामकाजी घंटे तक लगते हैं, सुबह 10 से रात 8 बजे, सोमवार से शनिवार। 10 मिनट नहीं।',
      ],
    },
    {
      id: 'not',
      title: 'यह क्या नहीं है',
      items: [
        'यह आपके पढ़ने की जगह नहीं लेता।',
        'यह टेंडर नहीं ढूँढता।',
        'यह बिड भरता या जमा नहीं करता।',
        'यह आपके प्रोडक्ट की डेटा शीट को टेक्निकल स्पेसिफिकेशन से नहीं मिलाता।',
        'सिर्फ़ GeM बिड: CPPP, राज्य पोर्टल या वर्क्स टेंडर अभी नहीं।',
        'इसे आपका GeM लॉगिन या पासवर्ड नहीं चाहिए।',
      ],
    },
    {
      id: 'chatbot',
      title: 'मुफ़्त चैटबॉट क्यों नहीं',
      items: [
        'हर बार वही तय चेकलिस्ट।',
        'हर लाइन पर फ़ाइल और पेज नंबर।',
        'जो नहीं पढ़ा गया, उसकी सूची।',
        'कॉरिजेंडम की तुलना।',
        'आख़िरी तारीख़ों की एक सूची।',
        'हमने अभी तक अपनी तुलना किसी मुफ़्त चैटबॉट से नहीं नापी है। हम 5 बिड पैक दोनों से चलाएँगे और नतीजा छापेंगे, चाहे वह जिसके भी पक्ष में जाए।',
      ],
    },
    {
      id: 'promises',
      title: 'कंसल्टेंट से हमारे वादे (लिखित में, [FOUNDER NAME] के हस्ताक्षर के साथ)',
      items: [
        'हम आपके क्लाइंट से कभी संपर्क नहीं करते। आपको हमें यह बताने की ज़रूरत नहीं कि वे कौन हैं। “Client A” जैसा लेबल काफ़ी है।',
        'आपकी फ़ाइलें सिर्फ़ आप देखते हैं और टीम का वह सदस्य जो आपकी चेकलिस्ट जाँचता है। आप उन्हें कभी भी हटा सकते हैं।',
        '[AI TRAINING LINE]',
        'मुफ़्त पैक के बाद हम आपको दाम एक बार बताते हैं। हम फ़ोन करके पीछे नहीं पड़ते।',
        'इस ट्रायल के दौरान हम आपके क्लाइंट के पास बेचने नहीं जाते।',
      ],
    },
    {
      id: 'price',
      title: 'दाम',
      items: [
        'पहले 3 बिड पैक: मुफ़्त। कोई कार्ड नहीं। कोई एडवांस नहीं।',
        'स्टाफ़ वाली फ़र्म: एक छोटी कॉल के बाद 14 दिन का मुफ़्त ट्रायल माँगिए, 15 बिड पैक तक।',
        'उसके बाद: Rs 99 प्रति बिड पैक। पहले आप चेकलिस्ट देखते हैं। उसके बाद UPI से भुगतान करते हैं।',
        'या Rs 499 महीना, 20 बिड पैक तक। या Rs 999 महीना, 50 बिड पैक और 3 स्टाफ़ लॉगिन तक।',
        'अटैचमेंट और कॉरिजेंडम कभी अलग बिड नहीं गिने जाते।',
        'महीने-दर-महीने। कोई सालाना प्लान नहीं। कोई अपने-आप रिन्यूअल नहीं। कोई छिपा हुआ शुल्क नहीं।',
        'हर भुगतान का नंबर वाला बिल। [GST LINE]',
        'अगर आप अपनी अपलोड की हुई फ़ाइलों में कोई ऐसी शर्त दिखा दें जो हमारी चेकलिस्ट में नहीं थी, तो वह बिड पैक मुफ़्त है, या पैसे दिए हों तो वापस।',
      ],
    },
    {
      id: 'start',
      title: 'पहला कदम',
      ordered: true,
      items: [
        'सैंपल खोलिए: एक सार्वजनिक GeM बिड से बनी एक पूरी चेकलिस्ट और क्लाइंट नोट। कुछ अपलोड करने की ज़रूरत नहीं।',
        'एक ऐसी बिड भेजिए जो आप भर चुके हैं या हार चुके हैं, उसकी जुड़ी हुई फ़ाइलों के साथ। जवाब आपको पहले से पता है।',
        'हमारी चेकलिस्ट को अपनी सूची से मिलाइए। बताइए कि इसने क्या छोड़ा और क्या पकड़ा।',
        'अगर इसने ऐसा कुछ नहीं पकड़ा जो आपके पास पहले से नहीं था, तो हमें इस्तेमाल मत कीजिए।',
        'अगर पकड़ा, तो अपनी अगली चालू बिड भेजिए।',
      ],
    },
    {
      id: 'who',
      title: 'हम कौन हैं',
      items: ['[FOUNDER NAME], [CITY]। फ़ोन और WhatsApp: [PHONE], सुबह 10 से रात 8 बजे तक उठाया जाता है। बिल पर कानूनी नाम: [LEGAL NAME]।'],
    },
    {
      id: 'limits',
      title: 'सच्ची सीमाएँ',
      items: [
        'हम एक नई, छोटी टीम हैं। अभी हमारे कोई ग्राहक नहीं हैं और कोई रिव्यू नहीं है।',
        {
          aiOn: 'फ़ाइलें तय नियमों वाला एक प्रोग्राम पढ़ता है। खरीदार की विशेष शर्तें एक AI मॉडल भी पढ़ता है। दोनों से ग़लतियाँ होती हैं। [ACCURACY LINE]',
          aiOff: 'फ़ाइलें तय नियमों वाला एक प्रोग्राम पढ़ता है। इस संस्करण में कोई AI मॉडल आपकी फ़ाइलें नहीं पढ़ता। प्रोग्राम से ग़लतियाँ होती हैं। [ACCURACY LINE]',
        },
        'स्कैन किए हुए पेज: नापे नहीं गए। हम उन्हें “नहीं पढ़ा” लिखकर दिखाते हैं।',
        'एक छूटी हुई शर्त से बिड रद्द हो सकती है। हम यह वादा नहीं करते कि बिड क्वालिफ़ाई होगी या जीतेगी। किसी चूक पर हमारी ओर से एक ही भरपाई है: उस पैक की फ़ीस। शर्तें: [TERMS LINK]',
        'हम कानूनी सलाह नहीं देते। हमारा GeM या किसी सरकारी संस्था से कोई संबंध नहीं है।',
      ],
    },
  ],
  firstMessage: [
    'नमस्ते। मैं [FOUNDER NAME] हूँ, [CITY] से। हम एक नई, छोटी टीम हैं।',
    'हमारा टूल Nivida आपकी GeM बिड की दूसरी जाँच है, आपके पढ़ लेने के बाद। एक ऐसी बिड भेजिए जो आप भर चुके हैं, उसकी जुड़ी हुई फ़ाइलों के साथ। देखिए कि इसे कुछ ऐसा मिलता है या नहीं जो आपसे छूट गया था। पहले 3 बिड पैक मुफ़्त हैं। कोई कार्ड नहीं, कोई एडवांस नहीं।',
    'सच्ची सीमाएँ:',
    '1. अभी हमारे कोई ग्राहक नहीं हैं और कोई रिव्यू नहीं है।',
    '2. टूल से ग़लतियाँ होती हैं। यह आपके पढ़ने की जगह नहीं लेता।',
    '3. एक छूटी हुई शर्त से बिड रद्द हो सकती है। हम यह वादा नहीं करते कि बिड क्वालिफ़ाई होगी या जीतेगी।',
    'हमारी सारी सीमाएँ, दाम और वादे: [OFFER LINK]',
    'फ़ोन और WhatsApp: [PHONE], सुबह 10 से रात 8 बजे।',
  ],
};

const HI_LATN = {
  audience: 'Un logon ke liye jo doosron ke liye GeM bid padhte hain: akele kaam karne wale GeM aur tender consultant, chhoti consultancy, freelance bid specialist.',
  headline: 'Nivida: aapki GeM bid ki doosri jaanch, aapke padh lene ke baad.',
  lead: 'Aisi bid bhejiye jo aap pehle hi bhar chuke hain. Dekhiye ki ise kuch aisa milta hai ya nahi jo aapse chhoot gaya tha. Pehle 3 bid pack free.',
  draft: 'Draft. Abhi publish nahi hua. Chaukor bracket wale nishaan lage shabd pehle bharne hain.',
  ui: { cta: 'Pehle bhari hui ek bid bhejiye', ctaNote: 'Pehle 3 bid pack free. Koi card nahi. Koi advance nahi.', price: 'Daam', limits: 'Sachchi seemaayein', login: 'Log in', versions: 'Bhasha' },
  sections: [
    {
      id: 'get',
      title: 'Aapko kya milega',
      ordered: true,
      items: [
        'Aap bid pack upload karte hain: main bid PDF, buyer ki jodi hui har file (ATC, specification, scope of work) aur har corrigendum. Yeh ek bid hai aur ek hi daam.',
        'Checklist sabse pehle batati hai ki humne kya padha aur kya nahi padha: har file, har link ki hui file jo aapne upload nahi ki, har scan kiya hua page jo hum padh nahi paaye. Hum koi page chupchaap nahi chhodte.',
        'Ek checklist: eligibility, turnover, pichhla experience, EMD, upload karne wale documents, buyer ki special terms. Har line par file ka naam aur page number hota hai, aur ek nishaan: Go, Check ya No-go. Har line Check se shuru hoti hai, kyunki aapke client ke kaagaz hamare paas nahi hain. Jaanch lene ke baad aap use Go ya No-go karte hain.',
        'Corrigendum aaye to use pack mein jod dijiye. Kya badla, yeh dikh jaayega.',
        'Aapki sabhi bid ki last date ki ek list.',
        'Aapke client ke liye Hindi ya English mein ek chhota note. Us par aapki firm ka naam aur phone number hota hai. Hamara naam us par nahi hota. (Gujarati note ek AI model ka likha hua hai. Kisi Gujarati jaanne wale ne use abhi tak nahi jaancha hai. Jab tak koi jaanch na le, hum yeh batate rahenge.)',
        'Excel export, taaki aap ise apni sheet mein mila sakein.',
        'Is trial ke dauraan hamari team ka ek vyakti, jiska naam aapko bataya jaata hai, har checklist ko files se milaakar jaanchta hai. Uske baad hi woh aapko milti hai. Isliye ismein 2 working ghante tak lagte hain, subah 10 se raat 8 baje, Somvaar se Shanivaar. 10 minute nahi.',
      ],
    },
    {
      id: 'not',
      title: 'Yeh kya nahi hai',
      items: [
        'Yeh aapke padhne ki jagah nahi leta.',
        'Yeh tender nahi dhoondhta.',
        'Yeh bid bharta ya submit nahi karta.',
        'Yeh aapke product ki data sheet ko technical specification se nahi milaata.',
        'Sirf GeM bid: CPPP, state portal ya works tender abhi nahi.',
        'Ise aapka GeM login ya password nahi chahiye.',
      ],
    },
    {
      id: 'chatbot',
      title: 'Free chatbot kyun nahi',
      items: [
        'Har baar wahi tay checklist.',
        'Har line par file aur page number.',
        'Jo nahi padha gaya, uski list.',
        'Corrigendum ki tulna.',
        'Last date ki ek list.',
        'Humne abhi tak apni tulna kisi free chatbot se nahi naapi hai. Hum 5 bid pack dono se chalaayenge aur nateeja chhaapenge, chahe woh jiske bhi paksh mein jaaye.',
      ],
    },
    {
      id: 'promises',
      title: 'Consultant se hamare vaade (likhit mein, [FOUNDER NAME] ke signature ke saath)',
      items: [
        'Hum aapke client se kabhi sampark nahi karte. Aapko hamein yeh batane ki zaroorat nahi ki woh kaun hain. “Client A” jaisa label kaafi hai.',
        'Aapki files sirf aap dekhte hain aur team ka woh member jo aapki checklist jaanchta hai. Aap unhein kabhi bhi hata sakte hain.',
        '[AI TRAINING LINE]',
        'Free pack ke baad hum aapko daam ek baar batate hain. Hum phone karke peechhe nahi padte.',
        'Is trial ke dauraan hum aapke client ke paas bechne nahi jaate.',
      ],
    },
    {
      id: 'price',
      title: 'Daam',
      items: [
        'Pehle 3 bid pack: free. Koi card nahi. Koi advance nahi.',
        'Staff wali firm: ek chhoti call ke baad 14 din ka free trial maangiye, 15 bid pack tak.',
        'Uske baad: Rs 99 per bid pack. Pehle aap checklist dekhte hain. Uske baad UPI se payment karte hain.',
        'Ya Rs 499 mahina, 20 bid pack tak. Ya Rs 999 mahina, 50 bid pack aur 3 staff login tak.',
        'Attachment aur corrigendum kabhi alag bid nahi gine jaate.',
        'Mahine ka mahine. Koi saalana plan nahi. Koi auto-renewal nahi. Koi chhupa hua charge nahi.',
        'Har payment ka number wala bill. [GST LINE]',
        'Agar aap apni upload ki hui files mein koi aisi term dikha dein jo hamari checklist mein nahi thi, to woh bid pack free hai, ya paise diye hon to wapas.',
      ],
    },
    {
      id: 'start',
      title: 'Pehla kadam',
      ordered: true,
      items: [
        'Sample kholiye: ek public GeM bid se bani ek poori checklist aur client note. Kuch upload karne ki zaroorat nahi.',
        'Ek aisi bid bhejiye jo aap bhar chuke hain ya haar chuke hain, uski judi hui files ke saath. Jawaab aapko pehle se pata hai.',
        'Hamari checklist ko apni list se milaaiye. Bataiye ki isne kya chhoda aur kya pakda.',
        'Agar isne aisa kuch nahi pakda jo aapke paas pehle se nahi tha, to hamein istemaal mat kijiye.',
        'Agar pakda, to apni agli live bid bhejiye.',
      ],
    },
    {
      id: 'who',
      title: 'Hum kaun hain',
      items: ['[FOUNDER NAME], [CITY]. Phone aur WhatsApp: [PHONE], subah 10 se raat 8 baje tak uthaya jaata hai. Bill par legal naam: [LEGAL NAME].'],
    },
    {
      id: 'limits',
      title: 'Sachchi seemaayein',
      items: [
        'Hum ek nayi, chhoti team hain. Abhi hamare koi customer nahi hain aur koi review nahi hai.',
        {
          aiOn: 'Files tay niyamon wala ek program padhta hai. Buyer ki special terms ek AI model bhi padhta hai. Dono se galtiyan hoti hain. [ACCURACY LINE]',
          aiOff: 'Files tay niyamon wala ek program padhta hai. Is version mein koi AI model aapki files nahi padhta. Program se galtiyan hoti hain. [ACCURACY LINE]',
        },
        'Scan kiye hue page: naape nahi gaye. Hum unhein “nahi padha” likhkar dikhate hain.',
        'Ek chhooti hui term se bid reject ho sakti hai. Hum yeh vaada nahi karte ki bid qualify hogi ya jeetegi. Kisi chook par hamari taraf se ek hi bharpaai hai: us pack ki fees. Terms: [TERMS LINK]',
        'Hum legal salaah nahi dete. Hamara GeM ya kisi sarkari sanstha se koi sambandh nahi hai.',
      ],
    },
  ],
  firstMessage: [
    'Namaste. Main [FOUNDER NAME] hoon, [CITY] se. Hum ek nayi, chhoti team hain.',
    'Hamara tool Nivida aapki GeM bid ki doosri jaanch hai, aapke padh lene ke baad. Ek aisi bid bhejiye jo aap bhar chuke hain, uski judi hui files ke saath. Dekhiye ki ise kuch aisa milta hai ya nahi jo aapse chhoot gaya tha. Pehle 3 bid pack free hain. Koi card nahi, koi advance nahi.',
    'Sachchi seemaayein:',
    '1. Abhi hamare koi customer nahi hain aur koi review nahi hai.',
    '2. Tool se galtiyan hoti hain. Yeh aapke padhne ki jagah nahi leta.',
    '3. Ek chhooti hui term se bid reject ho sakti hai. Hum yeh vaada nahi karte ki bid qualify hogi ya jeetegi.',
    'Hamari saari seemaayein, daam aur vaade: [OFFER LINK]',
    'Phone aur WhatsApp: [PHONE], subah 10 se raat 8 baje.',
  ],
};

const TEXT = { en: EN, hi: HI, 'hi-latn': HI_LATN };

/** Any square-bracket token in capital letters counts as a placeholder, also ones nobody declared. */
const TOKEN_RE = /\[[A-Z][A-Z ]{1,40}\]/g;
export const tokensIn = (s) => String(s || '').match(TOKEN_RE) || [];

const clean = (v) => String(v ?? '').trim();

/** Filled values for one version: { '[CITY]': 'value' | '' }. `[OFFER LINK]` is the page's own address. */
export function offerValues(c, version) {
  const out = {};
  for (const [token, def] of Object.entries(PLACEHOLDERS)) out[token] = clean(def.get(c, version));
  out['[OFFER LINK]'] = c.publicUrl ? `${c.publicUrl}/?v=${version}#limits` : '';
  return out;
}

const pick = (line, aiOn) => (typeof line === 'string' ? line : aiOn ? line.aiOn : line.aiOff);

/** The offer text of one version with the right wording for the AI switch. Placeholders are not filled here. */
export function offerText(version, { aiOn = false } = {}) {
  const t = TEXT[version] || TEXT.en;
  return {
    version: TEXT[version] ? version : 'en',
    lang: (OFFER_VERSIONS[version] || OFFER_VERSIONS.en).lang,
    audience: t.audience,
    headline: t.headline,
    lead: t.lead,
    draft: t.draft,
    ui: { ...t.ui },
    sections: t.sections.map((s) => ({ ...s, items: s.items.map((i) => pick(i, aiOn)) })),
    firstMessage: [...t.firstMessage],
  };
}

/** Replace filled placeholders in plain text; unfilled ones stay as they are. */
export function fillText(line, values) {
  return String(line).replace(TOKEN_RE, (tok) => (values[tok] ? values[tok] : tok));
}

/** The first message of one version as plain text (placeholders filled where a value is set). */
export function firstMessage(c, version) {
  const values = offerValues(c, version);
  return offerText(version, { aiOn: c.ai.enabled }).firstMessage.map((l) => fillText(l, values)).join('\n');
}

const GSTIN_RE = /\b[0-9]{2}[A-Z0-9]{10}[0-9A-Z]{3}\b/;

/**
 * Everything that stops the offer from being published, in plain words. Empty list = may be published.
 * Used by productionConfigProblems (the server will not start), `npm run offer -- check` and the page itself.
 */
export function offerProblems(c) {
  const problems = [];
  for (const version of Object.keys(OFFER_VERSIONS)) {
    const values = offerValues(c, version);
    const t = offerText(version, { aiOn: c.ai.enabled });
    const lines = [t.audience, t.headline, t.lead, ...Object.values(t.ui), ...t.sections.flatMap((s) => [s.title, ...s.items]), ...t.firstMessage];
    const left = new Set();
    for (const l of lines) for (const tok of tokensIn(fillText(l, values))) left.add(tok);
    for (const tok of left) {
      if (tok === '[OFFER LINK]') problems.push(`Offer, ${OFFER_VERSIONS[version].label}: PUBLIC_URL is not set, so the first message cannot link to the honest limits`);
      else if (PLACEHOLDERS[tok]) problems.push(`Offer, ${OFFER_VERSIONS[version].label}: ${tok} is not filled (set ${settingName(tok, version)})`);
      else problems.push(`Offer, ${OFFER_VERSIONS[version].label}: unknown placeholder ${tok} is left in the text`);
    }
    for (const [tok, v] of Object.entries(values)) {
      if (PLACEHOLDERS[tok] && /[[\]]/.test(v)) problems.push(`Offer, ${OFFER_VERSIONS[version].label}: ${settingName(tok, version)} still has square brackets in it ("${v.slice(0, 60)}")`);
    }
    const gst = values['[GST LINE]'];
    if (gst && c.operator.gstin && !gst.includes(c.operator.gstin)) problems.push(`Offer, ${OFFER_VERSIONS[version].label}: OPERATOR_GSTIN is set, so ${settingName('[GST LINE]', version)} must show that GSTIN`);
    if (gst && !c.operator.gstin && GSTIN_RE.test(gst)) problems.push(`Offer, ${OFFER_VERSIONS[version].label}: ${settingName('[GST LINE]', version)} shows a GSTIN but OPERATOR_GSTIN is empty`);
  }
  const terms = clean(c.offer.termsLink);
  if (terms && !/^(https:\/\/[^\s]+|\/[^\s/][^\s]*)$/.test(terms)) problems.push('Offer: OFFER_TERMS_LINK must be an https:// address or a page on this site such as /terms');
  // The offer says no client details are needed. That is true only while the client list is switched off.
  if (c.features?.clientList) problems.push('Offer: it says a label like "Client A" is enough, but FEATURE_CLIENT_LIST is on and the product then asks for client records. Switch it off before publishing this offer');
  for (const d of OFFER_DEPENDS_ON) if (!d.built) problems.push(`Offer: it promises "${d.promise}" (build item ${d.item}), which is not built yet`);
  return [...new Set(problems)];
}
