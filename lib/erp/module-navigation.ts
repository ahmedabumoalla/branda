// Shared navigation labels can render before the domain schemas and account records load.
export const accountingSections=[['journals','القيود اليومية'],['accounts','دليل الحسابات'],['cost-centers','مراكز التكلفة'],['reports','الأستاذ وميزان المراجعة'],['settings','الإعدادات']] as const;

export const financeSections=[['expenses','المصروفات'],['receipts','سندات القبض'],['treasury','الخزائن والحسابات البنكية'],['custodies','العهد المالية'],['settlement-types','أنواع التسوية'],['bank-statements','المطابقة البنكية'],['schedules','السندات المتكررة'],['settings','الإعدادات']] as const;

export const payrollSections=[['contracts','العقود'],['runs','مسير الرواتب'],['payslips','قسائم الرواتب'],['loans','السلف'],['components','بنود الراتب'],['structures','قوالب الراتب'],['settings','الإعدادات']] as const;

export const systemSettingsSections={account:'معلومات الحساب',general:'إعدادات الحساب',smtp:'إعدادات SMTP',payments:'طرق الدفع',sms:'إعدادات الرسائل',numbering:'الترقيم المتسلسل',taxes:'إعدادات الضرائب',apps:'إدارة التطبيقات',brand:'شعار وألوان النظام',api:'واجهة API',copilot:'المساعد الذكي'} as const;

export const organizationKinds={department:"الأقسام",designation:"المسميات الوظيفية",level:"المستويات الوظيفية",type:"أنواع الوظائف"} as const;

export const attendanceModules=["logs","days","sheets","permissions","leaves","shifts","allocations","schedule","sessions","settings","policies","leave-types","flags","restrictions","approvals","devices","assignments","balances","settlements"] as const;

export type AttendanceModule=typeof attendanceModules[number];

export const attendanceLabels:Record<AttendanceModule,string>={logs:"سجلات الحضور",days:"أيام الحضور",sheets:"دفاتر الحضور",permissions:"أذونات إجازة",leaves:"طلبات الإجازة",shifts:"إدارة الورديات",allocations:"الورديات المؤقتة",schedule:"جدول الورديات",sessions:"سجل جلسات الحضور",settings:"إعدادات الحضور",policies:"سياسات الإجازات","leave-types":"أنواع الإجازات",flags:"قواعد الحضور",restrictions:"محددات الحضور",approvals:"إعدادات الموافقة",devices:"أجهزة الحضور",assignments:"إعدادات حضور الموظفين",balances:"أرصدة الإجازات",settlements:"تسويات الإجازات"};

export const roleTabs = [['roles', 'الأدوار الوظيفية'], ['members', 'تعيينات المستخدمين'], ['activity', 'سجل التعديلات']] as const;
