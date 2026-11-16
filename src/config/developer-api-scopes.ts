export const DEVELOPER_API_SCOPES = [
  { scope: "business:read", label: "Read business profile", module: null },
  { scope: "products:read", label: "Read products", module: "products" },
  { scope: "inventory:read", label: "Read inventory", module: "inventory" },
  { scope: "customers:read", label: "Read customers", module: "crm" },
  { scope: "cashback:read", label: "Read customer cashback balances and history", module: "cashback" },
  { scope: "cashback:earn", label: "Credit cashback using business rules", module: "cashback" },
  { scope: "cashback:redeem", label: "Redeem from a customer cashback balance", module: "cashback" },
] as const;

export type DeveloperApiScope = (typeof DEVELOPER_API_SCOPES)[number]["scope"];

export function isDeveloperApiScope(scope: string): scope is DeveloperApiScope {
  return DEVELOPER_API_SCOPES.some((definition) => definition.scope === scope);
}

export function moduleForDeveloperApiScope(scope: DeveloperApiScope): string | null {
  return DEVELOPER_API_SCOPES.find((definition) => definition.scope === scope)?.module ?? null;
}
