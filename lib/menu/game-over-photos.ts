const photos: Readonly<Record<string, string>> = {
  // The same game or drink keeps its photo across session and size options.
  "271e4ed1-2906-4864-8edb-a5d132a61341": "pool",
  "2816ea6d-56c7-4ec9-80ac-8ca1d565d666": "pool",
  "9ab0d550-9c06-4bd8-8e4f-be1ab8db3e6f": "pool",
  "d003c6d9-d108-43c8-873c-40d0ea0d4af7": "fisha",
  "d3c05a48-709b-4b39-a801-503e09924a60": "fisha",
  "1d10bfb1-abab-4fae-82d0-9cfc5e8b9fec": "fisha",
  "303f709a-e7b2-49f4-9782-b57dab8fe6be": "coffee",
  "aa69d08b-4bb7-461b-beba-aa667ba940f4": "milo",
  "f30ed85a-65d3-4e5c-bcb9-3fc68e199a94": "cappuccino",
  "69103ec7-d5e3-4fca-805d-8f393f3380da": "hot",
  "f4cb9e3e-e3e1-447b-b28a-5de93a62df35": "tea",
  "89c58eb1-08ca-406f-b33f-c1725a31cdf8": "cumin",
  "4d30db8f-cd00-4529-bf2a-4c627d79362f": "herbal",
  "a7001892-9b25-4b1d-a270-311267541b83": "cola",
  "1a5e36fc-f5d8-4b06-9bfa-67661f8cf388": "cola",
  "90563139-a839-4979-90d1-75d3020caf9a": "cola",
  "c88043e1-2c73-4016-a731-e47e6afa362b": "chilled",
  "8c8c9f1c-2ee5-4b98-b30e-4dd7901e3a6a": "malt",
  "a07d8f7a-5a1c-4145-a007-98ff1f39c0af": "iced",
  "470d02f6-53d6-4be3-9edb-8f9ccfc5ab5c": "colacan",
  "ffe36082-2319-4ed3-8ab1-c63cb7b962da": "water",
  "e71aeb07-d212-4b66-8de6-668e97174879": "water",
};

export function gameOverPhoto(slug: string, id: string) {
  const key = slug === "brand-58afc6014928" && photos[id];
  return key ? `/menu-art/game-over/items/${key}.webp` : null;
}
