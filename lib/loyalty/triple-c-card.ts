export const TRIPLE_C_SLUG = "brand-18f326017591";
export const TRIPLE_C_LOGO = "/brand-assets/triple-c/logo.webp";
export const TRIPLE_C_CARD_SCENE = "/brand-assets/triple-c/card.webp";
export const TRIPLE_C_CARD_VERSION = "triple-c-brass-1";
export const TRIPLE_C_CARD_COLORS = { background: "#231c17", foreground: "#fff2d8", accent: "#d8ae70" };

export function tripleCDisplayName(slug: string, name: string) {
  return slug === TRIPLE_C_SLUG && name === "TRTIPLE C" ? "تريبل سي" : name;
}

// A 72 by 48 alpha mask of the supplied Triple C emblem for the cup imprint.
const cupEmblem = "iVBORw0KGgoAAAANSUhEUgAAAEgAAAAwBAMAAABAsiHYAAAAMFBMVEVMaXH////////////////////////////////////////////////////////////6w4mEAAAAD3RSTlMAywg58OBroiUXSX5ZtZCmLL8uAAAACXBIWXMAAAPoAAAD6AG1e1JrAAAC5klEQVQ4jZVUTUhUURQ+vrdwxpmJ6IcCy2dlbZTQBgnaSEGYtHhhihXEDJYQRUwuzIRiZqFChDSCQVCoqFQYlC1yEZUucpOR5SIpiInA3CWDM01Y+sW95777HGGUzuK98979zrnf/c65h+j/rbO57ui2c2tCzOeFj3bvuYzqd2tgEpvluwupnBgjulzM3pvcoEqEleepy4UpsH9pvyMXqApXtO/LgfHYqbj+MF03y3bhD61jxkAENetgzJawhe8H1sZYbSZQPttwQf/yPr7xceZHzMV4EycpIFSuwCb162Go4eXgg+ZUYbkDqkzHqA9LRBRZZIZN+CKdCaSnGeOxF4mmsCz0+Ssx58FFJGMev9m7g29EY5B6XxePChkgzY8FdhLpYqIoZJL9YsEWUcoiDPLLZQuSjlf8l/SUMQHai1oiCnEmGbRSVmMHJ5SFtZiTLLTTMh7x4Ca1MC6IOaUzLCRV720QWt6SagPCn0dGkYDOmR9WLMnHDR1BkldKXEo9HxxmAV7t44RCVag1w9rogPIYlOfQTWje3fhAZhbID3CcDXBRDStVTqNZIMPmAngAcO/m4xR1qcrlIa3kkjoXwLmZVcl4r63oBZCSsgSAft6Wg2i+xrTT6kL4FAdvCKezMkVHevBZnc4ERqTTIZUu0JzGYpEzuoIhnOBKWZhm4ny69tise/ui3CREpXYyLmJkLYn8Iy80hm47BaF79vG4EFNd9+FOF5TPxxJW1pJpnAKOENHkz9GJpovDw8FgMNhP5LVl17HdbyuBbL9Xg5dez821ts6E+GBP3b5nScT2qqV0e/h1SYVOjdbKT3GQBekM6TYjGqptB45lJQ47CrGeRL5MsQndv0ItPZFK7SQLuK9+XCR2Z57XcvcuSywNEBlPDjfK4YmMk6obujREnmd1Z79uLeJ8XcB2dYzQcvZgvHtTMzlo45p4m4nqFRNqtfWGUPT20Pstn3IMWEV4srl+59W15+Mq+weFF1KglppATAAAAABJRU5ErkJggg==";

// Shared by the pass renderer and the responsive web card. No member data is embedded.
export function tripleCStampStrip(required: number, earned: number, scale = 1) {
  const goal = Math.max(1, Math.min(100, Math.trunc(required) || 1));
  const collected = Math.max(0, Math.min(goal, Math.trunc(earned) || 0));
  function cup(x: number, y: number, size: number, lit: boolean) {
    return `<g transform="translate(${x} ${y}) scale(${size / 40})">
      ${lit ? '<ellipse cx="20" cy="26" rx="31" ry="31" fill="url(#glow)"/>' : ""}
      <g stroke-linejoin="round" stroke-width="1">
        <path d="M5 11h30l-4 33q-.3 3-3 3H12q-2.7 0-3-3z" fill="${lit ? "url(#paper)" : "#514334"}" stroke="${lit ? "#fff1c9" : "#98816a"}"/>
        <path d="M5.4 4.7Q5.8 3 8 3h24q2 0 2.5 1.7l1.3 4.4H4z" fill="${lit ? "#f8e0ab" : "#8b7966"}" stroke="${lit ? "#fcecc3" : "#a58e75"}"/>
        <rect x="2.8" y="8.3" width="34.4" height="3.8" rx="1.4" fill="${lit ? "#b78d59" : "#776452"}"/>
      </g>
      <rect x="8" y="16" width="24" height="16" fill="${lit ? "#463223" : "#c7ad8e"}" mask="url(#mark)"/>
      ${lit ? '<path d="m15 38 3 3 6-6" fill="none" stroke="#563d23" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>' : ""}
    </g>`;
  }
  let marks: string;
  if (goal <= 10) {
    const rows = goal > 5 ? 2 : 1;
    const columns = Math.ceil(goal / rows);
    const size = Math.min(rows === 2 ? 38 : 53, 244 / columns);
    const gap = rows === 2 ? 14 : 16;
    const rowStep = size * 1.22 + 4;
    const top = (144 - (rows * rowStep - 4)) / 2 - 2;
    marks = Array.from({ length: goal }, (_, index) => {
      const row = Math.floor(index / columns);
      const count = Math.min(columns, goal - row * columns);
      const width = count * size + (count - 1) * gap;
      const x = (375 + width) / 2 - size - index % columns * (size + gap);
      return cup(x, top + row * rowStep, size, index < collected);
    }).join("");
  } else {
    const perimeter = 2 * Math.PI * 51;
    marks = `<circle cx="187.5" cy="72" r="51" fill="#231c17" stroke="#89715b" stroke-width="3"/>
      <circle cx="187.5" cy="72" r="51" fill="none" stroke="#edc580" stroke-width="4"
        stroke-dasharray="${perimeter * collected / goal} ${perimeter}" transform="rotate(-90 187.5 72)"/>${cup(166.5, 46, 42, collected > 0)}`;
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${375 * scale}" height="${144 * scale}" viewBox="0 0 375 144">
    <defs><mask id="mark" maskUnits="userSpaceOnUse" x="8" y="16" width="24" height="16"><image x="8" y="16" width="24" height="16" href="data:image/png;base64,${cupEmblem}"/></mask>
    <linearGradient id="paper"><stop stop-color="#bf955f"/><stop offset=".32" stop-color="#fff0c8"/><stop offset=".75" stop-color="#e6c58a"/><stop offset="1" stop-color="#c29960"/></linearGradient>
    <radialGradient id="glow"><stop stop-color="#ffe8ac" stop-opacity=".55"/><stop offset="1" stop-color="#ffd07e" stop-opacity="0"/></radialGradient></defs>
    ${marks}</svg>`;
}
