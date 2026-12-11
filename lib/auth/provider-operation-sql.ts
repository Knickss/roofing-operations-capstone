import { PROVIDER_OPERATION_CONTRACT } from "./provider-operation-contract";

export function renderProviderOperationSqlContract() {
  return `CREATE FUNCTION public.roofing_provider_operation_contract()\nRETURNS JSONB LANGUAGE sql IMMUTABLE SET search_path = '' AS $provider_contract$\nSELECT $schema$${JSON.stringify(PROVIDER_OPERATION_CONTRACT, null, 2)}$schema$::jsonb;\n$provider_contract$;\n`;
}
