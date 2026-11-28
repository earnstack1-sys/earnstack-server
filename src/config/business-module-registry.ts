export const DEFAULT_BUSINESS_MODULES = ["cashback", "invoices", "marketing"] as const;
export const SYSTEM_MANAGED_BUSINESS_MODULES = ["crm", "team"] as const;
export const MAX_ACTIVE_OPTIONAL_MODULES = 0;
export const CUSTOMER_FACING_BUSINESS_MODULES = ["cashback", "invoices", "marketing"] as const;
export type BusinessModuleId =
  | "cashback"
  | "invoices"
  | "crm"
  | "inventory"
  | "finance"
  | "payments"
  | "marketing"
  | "reports"
  | "team"
  | "pos"
  | "sales"
  | "products"
  | "suppliers"
  | "purchasing"
  | "orders"
  | "online_store"
  | "developer_api"
  | "appointments"
  | "projects"
  | "tasks"
  | "branches"
  | "delivery"
  | "payroll";
export interface BusinessModuleDefinition {
  id: BusinessModuleId;
  name: string;
  description: string;
  department: string;
  icon: string;
  route: string | null;
  dependencies: BusinessModuleId[];
  recommendedBusinessTypes: string[];
  defaultEnabled: boolean;
  systemManaged?: boolean;
  available: boolean;
  subscriptionRequirement: string | null;
}

export const BUSINESS_MODULES: BusinessModuleDefinition[] = [
  {
    id: "cashback",
    name: "Cashback & Loyalty",
    description: "Reward customers and encourage repeat business.",
    department: "Customers & Growth",
    icon: "Gift",
    route: "/dashboard/cashback-management",
    dependencies: [],
    recommendedBusinessTypes: [
      "retail_fashion",
      "restaurant_food",
      "online_business",
      "other",
    ],
    defaultEnabled: true,
    available: true,
    subscriptionRequirement: null,
  },
  {
    id: "invoices",
    name: "Invoices & Quotations",
    description:
      "Create, design, send and track professional invoices and quotes.",
    department: "Sales & Commerce",
    icon: "ReceiptText",
    route: "/dashboard/invoices",
    dependencies: [],
    recommendedBusinessTypes: [
      "professional_services",
      "beauty_services",
      "wholesale_distribution",
      "online_business",
      "other",
    ],
    defaultEnabled: true,
    available: true,
    subscriptionRequirement: null,
  },
  {
    id: "crm",
    name: "Customer Management",
    description: "Keep customer profiles and relationship history together.",
    department: "Customers & Growth",
    icon: "Users",
    route: "/dashboard/customer",
    dependencies: [],
    recommendedBusinessTypes: [
      "retail_fashion",
      "restaurant_food",
      "beauty_services",
      "professional_services",
      "wholesale_distribution",
      "online_business",
    ],
    defaultEnabled: true,
    systemManaged: true,
    available: true,
    subscriptionRequirement: null,
  },
  {
    id: "inventory",
    name: "Products & Inventory",
    description: "Manage products, warehouses, stock movements and valuation.",
    department: "Products & Operations",
    icon: "Boxes",
    route: "/dashboard/inventory",
    dependencies: [],
    recommendedBusinessTypes: [
      "retail_fashion",
      "restaurant_food",
      "wholesale_distribution",
      "online_business",
    ],
    defaultEnabled: false,
    available: true,
    subscriptionRequirement: null,
  },
  {
    id: "finance",
    name: "Financial Management",
    description:
      "Record expenses and income with a traceable accounting ledger.",
    department: "Finance",
    icon: "Wallet",
    route: "/dashboard/finance",
    dependencies: [],
    recommendedBusinessTypes: [
      "retail_fashion",
      "restaurant_food",
      "beauty_services",
      "professional_services",
      "wholesale_distribution",
      "online_business",
    ],
    defaultEnabled: false,
    available: true,
    subscriptionRequirement: null,
  },
  {
    id: "payments",
    name: "Payments",
    description: "Review payment records, verification and settlement status.",
    department: "Sales & Commerce",
    icon: "CreditCard",
    route: "/dashboard/payments",
    dependencies: [],
    recommendedBusinessTypes: [
      "retail_fashion",
      "restaurant_food",
      "beauty_services",
      "professional_services",
      "wholesale_distribution",
      "online_business",
    ],
    defaultEnabled: false,
    available: true,
    subscriptionRequirement: null,
  },
  {
    id: "marketing",
    name: "Marketing & Campaigns",
    description: "Build customer audiences and manage email campaigns.",
    department: "Customers & Growth",
    icon: "Megaphone",
    route: "/dashboard/campaigns",
    dependencies: [],
    recommendedBusinessTypes: [
      "retail_fashion",
      "restaurant_food",
      "beauty_services",
      "professional_services",
      "online_business",
    ],
    defaultEnabled: false,
    available: true,
    subscriptionRequirement: null,
  },
  {
    id: "reports",
    name: "Reports & Insights",
    description:
      "View sales, revenue, expense and accounting activity reports.",
    department: "Insights & Automation",
    icon: "ChartNoAxesCombined",
    route: "/dashboard/reports",
    dependencies: [],
    recommendedBusinessTypes: [
      "retail_fashion",
      "restaurant_food",
      "beauty_services",
      "professional_services",
      "wholesale_distribution",
      "online_business",
    ],
    defaultEnabled: false,
    available: true,
    subscriptionRequirement: null,
  },
  {
    id: "team",
    name: "Team Management",
    description: "Manage staff accounts and business access.",
    department: "Team & Workforce",
    icon: "UserRoundCog",
    route: "/dashboard/staff",
    dependencies: [],
    recommendedBusinessTypes: [
      "beauty_services",
      "professional_services",
      "wholesale_distribution",
    ],
    defaultEnabled: false,
    systemManaged: true,
    available: true,
    subscriptionRequirement: null,
  },
  {
    id: "pos",
    name: "Point of Sale",
    description: "Process in-person sales from a checkout workspace.",
    department: "Sales & Commerce",
    icon: "ScanLine",
    route: "/dashboard/pos",
    dependencies: ["products"],
    recommendedBusinessTypes: [
      "retail_fashion",
      "restaurant_food",
      "beauty_services",
    ],
    defaultEnabled: false,
    available: true,
    subscriptionRequirement: null,
  },
  // {
  //   id: "sales",
  //   name: "Sales Management",
  //   description: "Manage sales orders, returns and sales teams.",
  //   department: "Sales & Commerce",
  //   icon: "ChartColumnIncreasing",
  //   route: null,
  //   dependencies: [],
  //   recommendedBusinessTypes: ["retail_fashion", "wholesale_distribution"],
  //   defaultEnabled: false,
  //   available: false,
  //   subscriptionRequirement: null,
  // },
  {
    id: "products",
    name: "Product Catalogue",
    description: "Manage products used by your store and operations.",
    department: "Products & Operations",
    icon: "Package",
    route: "/dashboard/catalog/products",
    dependencies: [],
    recommendedBusinessTypes: [
      "retail_fashion",
      "restaurant_food",
      "wholesale_distribution",
      "online_business",
    ],
    defaultEnabled: false,
    available: true,
    subscriptionRequirement: null,
  },
  // {
  //   id: "suppliers",
  //   name: "Supplier Management",
  //   description: "Store supplier contacts and purchasing terms.",
  //   department: "Products & Operations",
  //   icon: "Truck",
  //   route: null,
  //   dependencies: [],
  //   recommendedBusinessTypes: [
  //     "retail_fashion",
  //     "restaurant_food",
  //     "wholesale_distribution",
  //   ],
  //   defaultEnabled: false,
  //   available: false,
  //   subscriptionRequirement: null,
  // },
  // {
  //   id: "purchasing",
  //   name: "Purchasing",
  //   description: "Create purchase orders and receive supplier deliveries.",
  //   department: "Products & Operations",
  //   icon: "ShoppingBasket",
  //   route: null,
  //   dependencies: ["suppliers", "products"],
  //   recommendedBusinessTypes: [
  //     "retail_fashion",
  //     "restaurant_food",
  //     "wholesale_distribution",
  //   ],
  //   defaultEnabled: false,
  //   available: false,
  //   subscriptionRequirement: null,
  // },
  // {
  //   id: "orders",
  //   name: "Orders",
  //   description: "Track customer orders across sales channels.",
  //   department: "Sales & Commerce",
  //   icon: "ClipboardList",
  //   route: null,
  //   dependencies: [],
  //   recommendedBusinessTypes: [
  //     "restaurant_food",
  //     "wholesale_distribution",
  //     "online_business",
  //   ],
  //   defaultEnabled: false,
  //   available: false,
  //   subscriptionRequirement: null,
  // },
  {
    id: "online_store",
    name: "Online Store",
    description: "Build a branded online storefront and manage orders.",
    department: "Sales & Commerce",
    icon: "Store",
    route: "/dashboard/store",
    dependencies: ["products"],
    recommendedBusinessTypes: ["online_business"],
    defaultEnabled: false,
    available: true,
    subscriptionRequirement: null,
  },
  {
    id: "developer_api",
    name: "API & Integrations",
    description:
      "Connect external applications to your EarnStack business securely.",
    department: "Developer Tools",
    icon: "Code2",
    route: "/dashboard/developers",
    dependencies: [],
    recommendedBusinessTypes: [
      "online_business",
      "retail_fashion",
      "restaurant_food",
    ],
    defaultEnabled: false,
    available: true,
    subscriptionRequirement: null,
  },
  // {
  //   id: "appointments",
  //   name: "Appointments & Booking",
  //   description: "Schedule appointments and manage service availability.",
  //   department: "Sales & Commerce",
  //   icon: "CalendarCheck",
  //   route: null,
  //   dependencies: [],
  //   recommendedBusinessTypes: ["beauty_services", "professional_services"],
  //   defaultEnabled: false,
  //   available: false,
  //   subscriptionRequirement: null,
  // },
  // {
  //   id: "projects",
  //   name: "Project Management",
  //   description: "Organize client projects, delivery milestones and budgets.",
  //   department: "Team & Workforce",
  //   icon: "PanelsTopLeft",
  //   route: null,
  //   dependencies: [],
  //   recommendedBusinessTypes: ["professional_services"],
  //   defaultEnabled: false,
  //   available: false,
  //   subscriptionRequirement: null,
  // },
  // {
  //   id: "tasks",
  //   name: "Task Management",
  //   description: "Assign and track day-to-day work across your team.",
  //   department: "Team & Workforce",
  //   icon: "ListTodo",
  //   route: null,
  //   dependencies: [],
  //   recommendedBusinessTypes: ["professional_services"],
  //   defaultEnabled: false,
  //   available: false,
  //   subscriptionRequirement: null,
  // },
  // {
  //   id: "branches",
  //   name: "Branches & Locations",
  //   description: "Manage multiple business locations.",
  //   department: "Business Settings",
  //   icon: "MapPinned",
  //   route: null,
  //   dependencies: [],
  //   recommendedBusinessTypes: ["wholesale_distribution", "retail_fashion"],
  //   defaultEnabled: false,
  //   available: false,
  //   subscriptionRequirement: null,
  // },
  // {
  //   id: "delivery",
  //   name: "Delivery & Dispatch",
  //   description: "Coordinate deliveries and keep customers informed.",
  //   department: "Products & Operations",
  //   icon: "PackageCheck",
  //   route: null,
  //   dependencies: [],
  //   recommendedBusinessTypes: [
  //     "wholesale_distribution",
  //     "online_business",
  //     "restaurant_food",
  //   ],
  //   defaultEnabled: false,
  //   available: false,
  //   subscriptionRequirement: null,
  // },
  // {
  //   id: "payroll",
  //   name: "Payroll",
  //   description: "Prepare payroll and track employee compensation.",
  //   department: "Team & Workforce",
  //   icon: "HandCoins",
  //   route: null,
  //   dependencies: ["team"],
  //   recommendedBusinessTypes: [
  //     "professional_services",
  //     "wholesale_distribution",
  //   ],
  //   defaultEnabled: false,
  //   available: false,
  //   subscriptionRequirement: null,
  // },
];

// Keep the complete registry and existing feature code in place, but expose only
// the current EarnStack product set. This leaves historical business records
// untouched and makes hidden modules unavailable to navigation and API guards.
const customerFacingModules = new Set<string>(CUSTOMER_FACING_BUSINESS_MODULES);
for (const module of BUSINESS_MODULES) {
  if (module.systemManaged) continue;
  module.available = customerFacingModules.has(module.id);
  if (customerFacingModules.has(module.id)) module.defaultEnabled = true;
}

export function getDashboardActiveModules(
  activeModules: readonly string[],
  optionalLimit: number | "all" = MAX_ACTIVE_OPTIONAL_MODULES,
  entitledModules?: readonly string[],
): string[] {
  const active = new Set([
    ...activeModules,
    ...DEFAULT_BUSINESS_MODULES,
    ...SYSTEM_MANAGED_BUSINESS_MODULES,
  ]);
  const entitled = entitledModules ? new Set(entitledModules) : undefined;
  const optionalModules = BUSINESS_MODULES.filter(
    (module) =>
      module.available &&
      !module.defaultEnabled &&
      !module.systemManaged &&
      active.has(module.id) &&
      (!entitled || entitled.has(module.id)),
  )
    .slice(0, optionalLimit === "all" ? undefined : optionalLimit)
    .map((module) => module.id);
  return [
    ...DEFAULT_BUSINESS_MODULES,
    ...SYSTEM_MANAGED_BUSINESS_MODULES,
    ...optionalModules,
  ];
}

export function recommendedBusinessModules(category?: string) {
  return BUSINESS_MODULES.filter(
    (module) =>
      module.available &&
      !module.systemManaged &&
      category &&
      module.recommendedBusinessTypes.includes(category),
  ).map((module) => module.id);
}
export function findBusinessModule(id: string) {
  return BUSINESS_MODULES.find((module) => module.id === id);
}
