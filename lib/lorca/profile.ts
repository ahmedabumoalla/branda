export const LORCA_SLUG = "brand-4e6abe01b815";
export const LORCA_CAFE_ID = "7a12eec6-97e0-42fa-9d84-ecad1fdd38c6";

export function isLorcaPortfolio(slug?: string | null) {
  return slug === LORCA_SLUG;
}

export function lorcaPortfolioUrl(options: {
  branch?: string | null;
  work?: string;
  request?: "booking" | "consultation";
  service?: string;
  section?: "works" | "booking" | "services";
} = {}) {
  const path = `/menu/${LORCA_SLUG}${options.work ? `/works/${encodeURIComponent(options.work)}` : ""}`;
  const query = new URLSearchParams();
  if (options.branch) query.set("branch", options.branch);
  if (options.request) query.set("request", options.request);
  if (options.service) query.set("service", options.service);
  return path + (query.size ? `?${query}` : "") + (options.section ? `#${options.section}` : "");
}
