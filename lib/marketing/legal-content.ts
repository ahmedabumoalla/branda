/**
 * The public terms and the privacy policy, in Arabic and English.
 *
 * Every statement here was written from what the code does on 2026-11-29: what is collected, which providers
 * receive it, how plans, trials and payment work. Where only the business can decide (refund terms, retention
 * periods, governing law, liability limits, a dedicated privacy contact, the operating entity) the text says the
 * neutral minimum and makes no promise. Change a statement here only together with the behaviour it describes.
 */
export type LegalText = readonly [arabic: string, english: string];
export type LegalSection = { id: string; title: LegalText; items: readonly LegalText[] };
export type LegalDocument = { slug: "terms" | "privacy"; title: LegalText; intro: LegalText; updated: LegalText; sections: readonly LegalSection[] };

/** Written out by hand: a formatted date can differ between the server and the browser. */
export const legalUpdated: LegalText = ["29 نوفمبر 2026", "29 November 2026"];

export const termsDocument: LegalDocument = {
  slug: "terms",
  title: ["الشروط والأحكام", "Terms and conditions"],
  intro: [
    "تنظم هذه الشروط استخدامك لمنصة برندة وخدماتها على barndaksa.com، وإنشاء حساب أو استخدام الخدمة يعني موافقتك عليها",
    "These terms govern your use of the Branda platform and its services at barndaksa.com. Creating an account or using the service means you accept them",
  ],
  updated: legalUpdated,
  sections: [
    { id: "service", title: ["الخدمة", "The service"], items: [
      ["برندة منصة برمجية تقدم للأنشطة التجارية أدوات مثل بطاقات الولاء والمنيو الإلكتروني وصفحة الكاشير والعروض وإدارة الفروع والعملاء", "Branda is a software platform that gives businesses tools such as loyalty cards, a digital menu, a cashier page, offers, and branch and customer management"],
      ["تختلف الأدوات المتاحة لكل حساب بحسب الباقة ونوع النشاط", "The tools available to an account depend on its plan and business type"],
      ["بعض المزايا تعتمد على خدمات أطراف أخرى مثل محافظ الجوال وواتساب، وقد يتأثر عملها بتغييرات أو قيود من تلك الأطراف", "Some features rely on third-party services such as phone wallets and WhatsApp, and may be affected by changes or limits those parties make"],
    ] },
    { id: "account", title: ["الحساب", "Your account"], items: [
      ["تسجّل العلامة حسابها برقم جوال يُتحقق منه برمز يُرسل عبر واتساب، وبكلمة مرور", "A brand registers with a mobile number, verified by a code sent over WhatsApp, and a password"],
      ["أنت مسؤول عن صحة بيانات حسابك وعن سرية بيانات الدخول وعن كل استخدام يتم بها", "You are responsible for the accuracy of your account details, for keeping your sign-in details confidential, and for every use made with them"],
      ["أنت مسؤول عن الموظفين الذين تضيفهم لحسابك وعن الصلاحيات التي تمنحها لهم", "You are responsible for the employees you add to your account and the permissions you give them"],
    ] },
    { id: "plans", title: ["الباقات والأسعار والدفع", "Plans, prices and payment"], items: [
      ["الأسعار المعروضة في صفحة الباقات بالريال السعودي وشاملة ضريبة القيمة المضافة", "Prices on the plans page are in Saudi riyals and include VAT"],
      ["الاشتراك لمدة شهر أو ثلاثة أشهر ويُدفع مقدمًا عن المدة المختارة", "A subscription runs for one month or three months and is paid in advance for the chosen period"],
      ["تُحتسب قيمة الاشتراك حسب الباقة والمدة المعروضتين لك وقت طلب الاشتراك", "The subscription amount is calculated from the plan and period shown to you when you request it"],
      ["ينتهي الاشتراك بنهاية مدته ولا يُخصم منك أي مبلغ تلقائيًا لتجديده، والتجديد يتم بطلب منك", "A subscription ends at the end of its period. Nothing is charged automatically to renew it, and renewal happens at your request"],
      ["بعض الباقات لها حدود استخدام مثل عدد الفروع أو الطلبات الشهرية، وتظهر هذه الحدود في صفحة الباقات", "Some plans have usage limits, such as the number of branches or monthly orders. These limits are shown on the plans page"],
    ] },
    { id: "trial", title: ["التجربة المجانية", "Free trial"], items: [
      ["بعض الباقات تتضمن تجربة مجانية بعدد الأيام الموضح على الباقة", "Some plans include a free trial for the number of days shown on the plan"],
      ["تبدأ التجربة بعد إنشاء الحساب ولا تتطلب بطاقة دفع", "The trial starts after the account is created and needs no payment card"],
      ["عند انتهاء التجربة تتوقف خدمات الحساب إلى أن تشترك في باقة، ولا تتحول التجربة إلى اشتراك مدفوع تلقائيًا", "When the trial ends the account's services stop until you subscribe to a plan. A trial never becomes a paid subscription by itself"],
    ] },
    { id: "cancellation", title: ["الإلغاء والاسترجاع", "Cancellation and refunds"], items: [
      ["يمكنك التوقف عن استخدام الخدمة في أي وقت، وينتهي اشتراكك بنهاية مدته المدفوعة", "You may stop using the service at any time. Your subscription ends at the end of its paid period"],
      ["طلبات الإلغاء أو الاسترجاع تُقدَّم عبر قنوات التواصل الموضحة في المنصة، وتُراجع بحسب حالتها ووفق الأنظمة المعمول بها", "Cancellation or refund requests are made through the contact channels shown on the platform and are reviewed case by case, in line with applicable regulations"],
    ] },
    { id: "content", title: ["محتوى علامتك", "Your content"], items: [
      ["تبقى ملكية محتوى علامتك لك، مثل الشعار والأصناف والأسعار والعروض، وأنت مسؤول عن صحته وعن حقك في استخدامه", "Your brand's content, such as its logo, products, prices and offers, remains yours. You are responsible for its accuracy and for your right to use it"],
      ["تمنحنا الإذن بعرض هذا المحتوى ومعالجته بالقدر اللازم لتشغيل خدماتك", "You allow us to display and process this content as far as needed to run your services"],
    ] },
    { id: "customers", title: ["عملاء علامتك وبياناتهم", "Your customers and their data"], items: [
      ["العلامة هي التي تقرر جمع بيانات عملائها عبر خدمات برندة، مثل الاسم ورقم الجوال، وهي المسؤولة أمامهم عن ذلك وعن الرسائل والعروض التي توجهها لهم", "The brand decides to collect its customers' data through Branda's services, such as name and mobile number. The brand is responsible to them for that, and for the messages and offers it sends them"],
      ["تعالج برندة هذه البيانات نيابة عن العلامة لتشغيل خدماتها، كما هو موضح في سياسة الخصوصية", "Branda processes this data on the brand's behalf to run its services, as described in the privacy policy"],
      ["على العلامة الالتزام بالأنظمة المعمول بها في بلدها عند جمع بيانات عملائها والتواصل معهم", "The brand must follow the regulations that apply in its country when it collects its customers' data and contacts them"],
    ] },
    { id: "use", title: ["الاستخدام المقبول", "Acceptable use"], items: [
      ["لا يجوز استخدام المنصة في نشاط مخالف للأنظمة أو في إرسال رسائل مزعجة أو مضللة", "The platform may not be used for unlawful activity or to send unwanted or misleading messages"],
      ["لا يجوز محاولة الوصول إلى حسابات أو بيانات لا تخصك، أو تعطيل الخدمة أو تجاوز ضوابطها", "You may not try to reach accounts or data that are not yours, disrupt the service or get around its controls"],
      ["قد نوقف الحساب الذي يخالف هذه الشروط أو يعرّض الخدمة أو مستخدميها للضرر", "We may suspend an account that breaks these terms or puts the service or its users at risk"],
    ] },
    { id: "availability", title: ["توفر الخدمة", "Availability"], items: [
      ["نعمل على إبقاء الخدمة متاحة، وقد تتوقف مؤقتًا للصيانة أو التحديث أو لأسباب خارجة عن إرادتنا", "We work to keep the service available. It may pause for maintenance, updates or reasons outside our control"],
      ["لا تتضمن هذه الشروط وعدًا بنتائج تجارية محددة مثل زيادة المبيعات أو عدد العملاء", "These terms do not promise particular business results, such as more sales or more customers"],
    ] },
    { id: "marks", title: ["الحقوق والعلامات", "Rights and marks"], items: [
      ["حقوق اسم برندة وشعارها وبرمجيات المنصة وتصاميمها محفوظة، ولا يجوز نسخها أو إعادة استخدامها بدون إذن", "Rights in the Branda name, its logo, the platform's software and its designs are reserved. They may not be copied or reused without permission"],
      ["Apple Wallet و Google Wallet و WhatsApp علامات تجارية لأصحابها، وذكرها للتعريف بالتوافق فقط ولا يعني رعاية أو اعتمادًا منهم", "Apple Wallet is a trademark of Apple Inc., Google Wallet is a trademark of Google LLC and WhatsApp is a trademark of WhatsApp LLC. They are named to describe compatibility only, which does not imply their sponsorship or endorsement"],
    ] },
    { id: "changes", title: ["تحديث الشروط", "Changes to these terms"], items: [
      ["قد نحدّث هذه الشروط، وننشر النسخة المحدثة في هذه الصفحة مع تاريخ آخر تحديث", "We may update these terms. The updated version is published on this page with the date of the last update"],
    ] },
    { id: "contact", title: ["التواصل", "Contact"], items: [
      ["للاستفسار عن هذه الشروط تواصل معنا عبر نموذج التواصل في الصفحة الرئيسية أو عبر واتساب برندة", "For questions about these terms, contact us through the form on the home page or on Branda's WhatsApp"],
    ] },
  ],
};

export const privacyDocument: LegalDocument = {
  slug: "privacy",
  title: ["سياسة الخصوصية", "Privacy policy"],
  intro: [
    "توضح هذه السياسة ما نجمعه من بيانات عبر منصة برندة على barndaksa.com، ولماذا نستخدمه، ومع من نشاركه، وما هي خياراتك",
    "This policy explains what data we collect through the Branda platform at barndaksa.com, why we use it, who we share it with and what your choices are",
  ],
  updated: legalUpdated,
  sections: [
    { id: "roles", title: ["دورنا في بياناتك", "Our role in your data"], items: [
      ["بيانات زوار الموقع وأصحاب العلامات وموظفيهم نعالجها لتقديم خدمة برندة", "We process the data of site visitors, brand owners and their employees to provide the Branda service"],
      ["بيانات عملاء العلامات، مثل حاملي بطاقات الولاء، تجمعها العلامة لأغراضها ونعالجها نيابة عنها", "The data of a brand's customers, such as loyalty card holders, is collected by the brand for its own purposes and processed by us on its behalf"],
    ] },
    { id: "collect", title: ["ما نجمعه", "What we collect"], items: [
      ["عند تعبئة نموذج التواصل: الاسم ورقم الجوال واسم النشاط ونوعه والباقة التي اخترتها", "When you fill in the contact form: your name, mobile number, business name and type, and the plan you chose"],
      ["عند إنشاء حساب علامة: اسم العلامة وتصنيفها وبلدها واسم المسؤول ورقم جواله وبريده الإلكتروني إن أدخله وكلمة مرور تُحفظ بصيغة غير مقروءة", "When a brand account is created: the brand's name, category and country, the administrator's name, mobile number and email if given, and a password stored in unreadable form"],
      ["بيانات الموظفين الذين تضيفهم العلامة: الاسم ورقم الجوال والرقم الوظيفي والصلاحيات", "Details of the employees a brand adds: name, mobile number, employee number and permissions"],
      ["محتوى العلامة: الشعار والمنيو والعروض والفروع ومواقعها", "The brand's content: its logo, menu, offers, branches and their locations"],
      ["بيانات عملاء العلامة: الاسم ورقم الجوال وتاريخ الميلاد إن طلبته العلامة وسجل الأختام والنقاط والمكافآت والطلبات", "A brand's customer data: name, mobile number, date of birth if the brand asks for it, and the record of stamps, points, rewards and orders"],
      ["محتوى المحادثات مع رقم برندة على واتساب من نصوص ومقاطع صوتية وصور، لنتمكن من الرد عليها", "The content of conversations with Branda's WhatsApp number, including text, voice notes and images, so that we can answer them"],
      ["بيانات الاشتراك والفواتير، وعند الدفع الإلكتروني تُدخل بيانات البطاقة لدى مزود الدفع مباشرة", "Subscription and invoice details. When you pay online, card details are entered directly with the payment provider"],
      ["بيانات تقنية محدودة: ملفات ارتباط لازمة لتسجيل الدخول وتذكّر اللغة، ومعرّف زائر لا يكشف هويتك لإحصاءات صفحات العلامات", "Limited technical data: cookies needed for sign-in and for remembering your language, and a visitor identifier that does not reveal who you are, used for brand page statistics"],
      ["بعض الصفحات تطلب موقعك الجغرافي بإذن منك لوظيفة محددة مثل عرض الفرع الأقرب", "Some pages ask for your location, with your permission, for a specific function such as showing the nearest branch"],
    ] },
    { id: "why", title: ["لماذا نستخدمها", "Why we use it"], items: [
      ["تشغيل الحساب والخدمات التي طلبتها", "To run the account and the services you asked for"],
      ["التحقق من رقم الجوال وإرسال رموز التحقق وإشعارات الخدمة عبر واتساب", "To verify mobile numbers and send verification codes and service notices over WhatsApp"],
      ["التواصل معك بخصوص طلبك أو اشتراكك", "To contact you about your request or your subscription"],
      ["الفوترة وإثبات المعاملات", "For billing and records of transactions"],
      ["حماية الحسابات ومنع إساءة الاستخدام", "To protect accounts and prevent misuse"],
      ["إحصاءات مجمعة تساعدنا على تحسين الخدمة", "For aggregate statistics that help us improve the service"],
    ] },
    { id: "assistant", title: ["المساعد الآلي على واتساب", "The automated assistant on WhatsApp"], items: [
      ["قد يرد على محادثات رقم برندة على واتساب مساعد آلي يعمل بالذكاء الاصطناعي، وتُحوَّل الاستفسارات التي تحتاج موظفًا إلى فريق برندة", "Conversations with Branda's WhatsApp number may be answered by an automated assistant that uses artificial intelligence. Questions that need a person are passed to the Branda team"],
      ["لا يُنشأ حساب جديد عبر المساعد إلا بعد موافقة من فريق برندة", "No new account is created through the assistant without approval from the Branda team"],
    ] },
    { id: "share", title: ["مع من نشاركها", "Who we share it with"], items: [
      ["مزودو استضافة وقواعد بيانات يشغّلون المنصة", "Hosting and database providers that run the platform"],
      ["خدمة واتساب ومزود ربط يوصل رموز التحقق والرسائل", "WhatsApp and a connection provider that delivers verification codes and messages"],
      ["Apple Wallet و Google Wallet عندما يضيف العميل بطاقته إلى محفظة جواله", "Apple Wallet and Google Wallet, when a customer adds their card to their phone wallet"],
      ["مزودو ذكاء اصطناعي لمعالجة محادثات واتساب مع رقم برندة ولبعض أدوات المحتوى", "Artificial intelligence providers that process WhatsApp conversations with Branda's number and power some content tools"],
      ["مزود دفع إلكتروني عند الدفع بالبطاقة، ومزود بريد إلكتروني لإرسال الفواتير", "An online payment provider when you pay by card, and an email provider for sending invoices"],
      ["الجهات المختصة إذا ألزمنا النظام بذلك", "The competent authorities where the law requires it"],
      ["لا نبيع البيانات ولا نستخدم أدوات تتبع إعلانية في المنصة", "We do not sell data and the platform uses no advertising trackers"],
      ["قد تُعالج البيانات لدى هؤلاء المزودين على خوادم خارج بلدك", "These providers may process data on servers outside your country"],
    ] },
    { id: "retention", title: ["مدة الاحتفاظ", "How long we keep it"], items: [
      ["نحتفظ بالبيانات ما دامت لازمة للغرض الذي جُمعت له، أو ما دام الحساب قائمًا، أو للمدة التي تفرضها الأنظمة", "We keep data for as long as it is needed for the purpose it was collected for, for as long as the account exists, or for the period regulations require"],
    ] },
    { id: "rights", title: ["حقوقك", "Your rights"], items: [
      ["يمكنك طلب الاطلاع على بياناتك أو تصحيحها أو حذفها وفق الأنظمة المعمول بها", "You may ask to see, correct or delete your data, in line with applicable regulations"],
      ["إذا كنت عميلًا لعلامة تستخدم برندة فتواصل مع العلامة أولًا لأنها صاحبة القرار في بياناتك، ويمكنك التواصل معنا أيضًا", "If you are a customer of a brand that uses Branda, contact the brand first, as it decides how your data is used. You may also contact us"],
      ["تُقدَّم الطلبات عبر نموذج التواصل في الصفحة الرئيسية أو واتساب برندة", "Requests are made through the form on the home page or on Branda's WhatsApp"],
    ] },
    { id: "cookies", title: ["ملفات الارتباط", "Cookies"], items: [
      ["نستخدم ملفات ارتباط لازمة لتسجيل الدخول وحماية الجلسة", "We use cookies that are necessary for sign-in and for protecting your session"],
      ["نحفظ اختيارك للغة في ملف ارتباط حتى تبقى الواجهة بلغتك", "Your language choice is kept in a cookie so the interface stays in your language"],
      ["لا نستخدم ملفات ارتباط إعلانية", "We use no advertising cookies"],
    ] },
    { id: "security", title: ["الأمان", "Security"], items: [
      ["نقل البيانات بين متصفحك والمنصة مشفر", "Data travelling between your browser and the platform is encrypted"],
      ["نفصل بيانات كل علامة عن غيرها بضوابط وصول، ولا يطلع عليها إلا المصرح لهم", "Each brand's data is separated from others by access controls and is seen only by those authorised"],
      ["لا يوجد نظام آمن بشكل مطلق، وإذا اشتبهت في دخول غير مصرح لحسابك فغيّر كلمة المرور وتواصل معنا", "No system is perfectly secure. If you suspect unauthorised access to your account, change your password and contact us"],
    ] },
    { id: "children", title: ["الأطفال", "Children"], items: [
      ["خدمات برندة موجهة للأنشطة التجارية وليست موجهة للأطفال", "Branda's services are meant for businesses and are not directed at children"],
    ] },
    { id: "changes", title: ["تحديث السياسة", "Changes to this policy"], items: [
      ["قد نحدّث هذه السياسة، وننشر النسخة المحدثة في هذه الصفحة مع تاريخ آخر تحديث", "We may update this policy. The updated version is published on this page with the date of the last update"],
    ] },
  ],
};
