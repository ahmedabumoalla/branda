const photos = new Map<string, string>([
  ["ecf6ca89-3ab2-48ef-a4bc-ad4a64227586", "rotisserie-whole"], // حبة شواية مع الرز
  ["ab4b4fe7-249b-440d-81d8-8f31cb1ab013", "rotisserie-half"], // نص شواية مع الرز
  ["d370d581-2948-4d9d-820f-4592306ae1bc", "rotisserie-quarter"], // ربع شواية مع الرز
  ["1e7b6eb8-7a52-4b6a-ae1a-8523ac2b91fe", "charcoal-whole"], // حبة فحم مع الرز
  ["c5adfaef-f36e-4e88-880e-ef7f569c9d9c", "charcoal-half"], // نص فحم مع الرز
  ["5fb11074-2ccd-4731-80a6-cbaf67212b8b", "charcoal-quarter"], // ربع فحم مع الرز
  ["3fa52687-a5e4-4f6b-b1bf-25e2d9ceb937", "beef-kebab"], // كباب لحم
  ["11fbf364-1af6-44e6-b3fa-65a706c5d5dc", "beef-awsal"], // أوصال لحم
  ["66e0c408-6300-4231-89a7-5c2e954e439d", "chicken-kebab"], // كباب دجاج
  ["814c4968-d212-4fd4-a0ca-e0219abad8ab", "chicken-awsal"], // أوصال دجاج
  ["cbbc9159-4afe-4ce2-aede-96c3dc6a784f", "fish-fillet"], // سمك فيليه
  ["2694f2f4-5c76-440e-828e-e32bbee2fdab", "madghout-half"], // نص مضغوط
  ["ffea2af0-97b2-49f4-a22d-36124c102a49", "madghout-whole"], // حبة مضغوط
  ["aa6115c8-bbe8-4db2-be1d-97d93290798a", "fried-half"], // نص مقلي مع الرز
  ["15a3e069-0323-46bd-bbb7-06dd6ad2dc2b", "fried-whole"], // حبة مقلي مع الرز
  ["5cf968c8-ab9d-4abf-b681-2bbf1966e661", "vegetables-small"], // إيدام خضار صغير
  ["b0bde616-896b-4e30-abb6-aea77e082b2f", "vegetables-large"], // إيدام خضار كبير
  ["362d884a-a330-4056-85c5-4c1cd6cbc9f1", "okra-small"], // إيدام بامية صغير
  ["8fcac858-06d8-4d20-89d0-3104024bacc4", "okra-large"], // إيدام بامية كبير
  ["05cd6609-a148-4f3f-ae13-b620b7def26e", "beans-small"], // فاصوليا صغير
  ["89d047c7-4f64-4164-874f-1be6a7f19373", "beans-large"], // فاصوليا كبير
  ["f71045f2-10cb-42d4-8d43-238531fbe9b3", "molokhia-small"], // ملوخية صغير
  ["93fedfec-7236-4334-8c2d-286884ebc22a", "molokhia-large"], // ملوخية كبير
  ["9c51ec60-c2a7-46a7-a103-9f3bbac1bb2d", "lentils-small"], // عدس صغير
  ["39b619ab-9ad4-4f31-93dd-4fc783a8e3a9", "lentils-large"], // عدس كبير
  ["0aaac0c9-cd9d-4c5b-b8bf-cead29c3a799", "beef-stew-small"], // إيدام لحم صغير
  ["cc66b252-2df8-4787-b43b-6c5b9f0dcd1e", "beef-stew-large"], // إيدام لحم كبير
  ["be6e7cf3-6969-4a91-b0e6-b2afcb720582", "chicken-stew-small"], // إيدام دجاج صغير
  ["71ae174c-88c1-42e4-9676-07da8d95586e", "chicken-stew-large"], // إيدام دجاج كبير
  ["291d8776-1e84-4f9e-8e02-c22c09cf4473", "mixed-mezze"], // مقبلات مشكل
  ["ce4bb64e-a2bf-4582-9343-b9a5306dfe0f", "cucumber-yogurt"], // خيار بلبن
  ["bbe5e0ad-c684-418b-8794-207a5bbda416", "green-salad"], // سلطة خضراء
  ["88b445e0-de5f-448f-ba33-9c2a6a8c6b07", "tabbouleh"], // تبولة
  ["b9f6f338-a90c-4d7a-83da-3f2824b3efbe", "mayonnaise"], // سلطة مايونيز
  ["31420534-8c77-4de2-aff0-dccd54634b7b", "tahini-salad"], // سلطة طحينة
  ["4782629a-dada-4e19-b96d-4d96ff30e8c4", "hummus"], // حمص
  ["4c04159c-f1c5-46d3-a748-846835bf0150", "mutabbal"], // متبل
  ["8e64daf0-99de-42d4-af30-95b8f8f7ab69", "tahini"], // طحينة
  ["ae412436-eb15-4217-a311-19db73dc266a", "pepsi-can"], // مشروب علبة
  ["f6043f74-302e-462b-bee7-4263d236a401", "pepsi-medium"], // مشروب وسط
  ["80be95e7-4313-4ec6-90d5-c5bbab1e880a", "pepsi-family"], // مشروب عائلة
]);

export const KARAM_SLUG = "brand-c2ff1a434dc9";

export function karamDishPhoto(slug: string, productId: string) {
  const name = slug === KARAM_SLUG ? photos.get(productId) : undefined;
  return name ? `/menu-art/karam/${name}.webp` : undefined;
}
