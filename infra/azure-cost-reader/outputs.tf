# The two values the Talvext connect page asks for. Neither is a secret.

output "app_id" {
  description = "Paste into the appId field on the Talvext connect page."
  value       = azuread_application.talvext.client_id
}

output "tenant_id" {
  description = "Paste into the tenant field on the Talvext connect page."
  value       = azuread_service_principal.talvext.application_tenant_id
}
