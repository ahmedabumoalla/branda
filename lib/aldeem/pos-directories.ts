export type PosDirectoryGroup = {
  id: string;
  name: string;
  branchId: string | null;
  active: boolean;
  revision: number;
};

export type PosDeliveryCompany = PosDirectoryGroup & { phone: string; pointIds: string[] };

export type PosDirectoryCustomer = {
  id: string;
  name: string;
  phone: string;
  code: string;
  legalName: string;
  taxNumber: string;
  street: string;
  city: string;
  groupId: string | null;
  revision: string;
};

export type PosDirectorySnapshot = {
  branches: { id: string; name: string }[];
  points: { id: string; name: string; branchId: string }[];
  groups: PosDirectoryGroup[];
  companies: PosDeliveryCompany[];
  customers: PosDirectoryCustomer[];
};

export type PosDirectoryChange =
  | { action: "group"; input: PosDirectoryGroup }
  | { action: "company"; input: PosDeliveryCompany }
  | { action: "customer"; input: Omit<PosDirectoryCustomer, "name" | "phone" | "code"> };

export type PosCheckoutDirectories = {
  companies: Pick<PosDeliveryCompany, "id" | "name" | "phone">[];
  customer: (Omit<PosDirectoryCustomer, "revision" | "phone" | "code"> & { groupName: string | null; address: string }) | null;
  revision: string;
};
