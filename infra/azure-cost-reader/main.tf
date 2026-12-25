# The Azure side of a Talvext cost monitoring connection, with no secret.
#
# Four resources, the same four the connect page's commands create:
#
#   1. an app registration: the identity Talvext signs in as
#   2. its service principal: that identity inside this tenant
#   3. a federated credential: "trust a token with exactly this issuer,
#      subject and audience". This replaces a client secret. Nothing here
#      creates a password, a key or a certificate.
#   4. a role assignment: Cost Management Reader on ONE subscription.
#      Read only. Talvext cannot create, change or delete anything.
#
# To remove Talvext's access completely: terraform destroy.

provider "azuread" {}

provider "azurerm" {
  features {}
  subscription_id = var.subscription_id
}

resource "azuread_application" "talvext" {
  display_name = var.display_name

  # Only accounts in this tenant. Talvext signs in as the application
  # itself, never as a user from somewhere else.
  sign_in_audience = "AzureADMyOrg"
}

resource "azuread_service_principal" "talvext" {
  client_id = azuread_application.talvext.client_id
}

resource "azuread_application_federated_identity_credential" "talvext" {
  application_id = azuread_application.talvext.id
  display_name   = "talvext"
  description    = "Lets Talvext read costs for this organization without a stored secret."

  issuer  = var.issuer
  subject = var.subject

  # Exactly one audience, and it names one Talvext organization.
  audiences = [var.audience]
}

resource "azurerm_role_assignment" "cost_reader" {
  scope                = "/subscriptions/${var.subscription_id}"
  role_definition_name = "Cost Management Reader"
  principal_id         = azuread_service_principal.talvext.object_id

  # Stated so Azure does not have to look the new principal up in the
  # directory, which can lag a few seconds behind its creation.
  principal_type = "ServicePrincipal"
}
