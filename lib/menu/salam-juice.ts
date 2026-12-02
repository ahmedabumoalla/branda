export const SALAM_SLUG = "brand-a8d0bcc4c29a";
export const SALAM_WHATSAPP = "https://wa.me/201158867512";

const photos = new Map<string, string>([
  ["87a90962-1a5a-4ad3-bb1b-b21306625a7e", "cane"], // بالكوباية · قصب
  ["7ab5fe80-eef9-495b-9ac3-5c16bb38b14d", "tamarind"], // بالكوباية · تمر
  ["6bbafc7b-a5f2-46ae-83fd-7921b08cc322", "doum"], // بالكوباية · دوم
  ["888c9c4a-ea97-4d53-9a31-294606215a71", "hibiscus"], // بالكوباية · عناب
  ["b4a7b600-a401-4308-9ccb-93608bcb3f7a", "sobia"], // بالكوباية · سوبيا
  ["db5dc772-9d2b-4c18-8178-fc8d24f1751c", "orange"], // بالكوباية · برتقال
  ["9690908a-a483-4973-91ba-b955a1cf162a", "mango"], // بالكوباية · مانجا
  ["76d39276-354b-481b-8472-706362f924fa", "strawberry"], // بالكوباية · فراولة
  ["7da9e2ed-31d0-46b8-9cd4-a0cebb7c29ea", "guava"], // بالكوباية · جوافة
  ["cb7e6dc2-34e5-4921-a51b-34baf0275ac3", "cocktail"], // بالكوباية · كوكتيل
  ["ed04a1d9-711d-4066-9df3-dafa89e81356", "bomb"], // بالكوباية · قنبلة
  ["e93266f6-68b1-4abf-9b64-75289b372bed", "banana-milk"], // بالكوباية · موز باللبن
  ["68b4bd57-26a3-4806-bb5c-3de56bfd91a3", "date-milk"], // بالكوباية · بلح باللبن
  ["ce5df0ab-e7c8-47f2-bd70-2e87d0e993e9", "oreo"], // بالكوباية · أوريو
  ["91c4dbc5-35ba-41f0-b599-2c372c627a78", "carrot"], // بالكوباية · جزر
  ["4edc1332-b01b-4a0a-9266-156c7b62768c", "beet"], // بالكوباية · بنجر
  ["f5ed37c4-8a5b-431c-bb63-6a332d957092", "avocado"], // بالكوباية · أفوكادو
  ["150b60c2-0217-42ed-9b3b-1e36a0629b50", "b-strawberry"], // القزازات · فراولة
  ["0dfb6152-ea86-444f-a70f-27818a1fe08c", "b-guava"], // القزازات · جوافة
  ["41c59ecf-877a-4c5d-bb05-f6797e436285", "b-mango"], // القزازات · مانجا
  ["89c86dbe-fe41-45ae-a6c0-faaf3d6821ad", "b-orange"], // القزازات · برتقال
  ["bbb382db-0054-4149-a126-6fae437c978a", "b-sobia"], // القزازات · سوبيا
  ["94f26229-6e99-4d13-8e21-2f546eb05ca0", "b-tamarind"], // القزازات · تمر
  ["23e4dcad-c8e1-4f05-a9b2-6744f5aa9ea3", "pomegranate"], // العصائر · رمان عصير
  ["1c4f31a5-645d-4c6e-bde6-a376efcbefa6", "arils"], // العصائر · كوب رمان حب
]);

export function salamProductPhoto(slug: string, productId: string) {
  const file = slug === SALAM_SLUG && photos.get(productId);
  return file ? `/menu-art/salam/${file}.webp` : null;
}
