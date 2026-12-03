// The Aldeem people pages rendered by components/aldeem/people/people-section.tsx; kept here so the dashboard can route
// to them without loading their code until one is opened
export const ALDEEM_PEOPLE_SECTIONS = ["employee-management", "employee-departments", "employee-designations", "employee-types", "employee-roles", "branch-management", "employee-warehouse-access"] as const;
export const isAldeemPeopleSection = (section: string): section is typeof ALDEEM_PEOPLE_SECTIONS[number] => (ALDEEM_PEOPLE_SECTIONS as readonly string[]).includes(section);
