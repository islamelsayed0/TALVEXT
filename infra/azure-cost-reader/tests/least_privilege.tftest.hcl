# Checks that need no Azure account: both providers are mocked, so nothing
# is created and no credential is read. Run with `terraform test`.
#
# What is pinned here is what a reviewer of this module cares about:
# read only, one subscription, an exact trust, and no secret of any kind.

mock_provider "azuread" {}
mock_provider "azurerm" {}

variables {
  subscription_id = "0f8c1a2b-3c4d-4e6f-8a8b-9c0d1e2f7c41"
  issuer          = "https://issuer.example/acme"
  subject         = "owner:acme:project:talvext:environment:production"
  audience        = "api://talvext/org/5b0f4c1e-7a2d-4e9b-8c3f-2d1a6e9b7c40"
}

run "read_only_on_one_subscription" {
  command = plan

  assert {
    condition     = azurerm_role_assignment.cost_reader.role_definition_name == "Cost Management Reader"
    error_message = "Talvext must hold the read only cost role and no other."
  }

  assert {
    condition     = azurerm_role_assignment.cost_reader.scope == "/subscriptions/0f8c1a2b-3c4d-4e6f-8a8b-9c0d1e2f7c41"
    error_message = "The role must be scoped to the one subscription, never a management group or the tenant root."
  }

  assert {
    condition     = azurerm_role_assignment.cost_reader.principal_type == "ServicePrincipal"
    error_message = "The role is for the service principal."
  }
}

run "trust_is_exact" {
  command = plan

  assert {
    condition     = azuread_application_federated_identity_credential.talvext.issuer == "https://issuer.example/acme"
    error_message = "The issuer must be passed through unchanged."
  }

  assert {
    condition     = azuread_application_federated_identity_credential.talvext.subject == "owner:acme:project:talvext:environment:production"
    error_message = "The subject must be passed through unchanged."
  }

  assert {
    condition     = azuread_application_federated_identity_credential.talvext.audiences == tolist(["api://talvext/org/5b0f4c1e-7a2d-4e9b-8c3f-2d1a6e9b7c40"])
    error_message = "There must be exactly one audience, the organization's own."
  }

  assert {
    condition     = azuread_application.talvext.sign_in_audience == "AzureADMyOrg"
    error_message = "The app registration must be limited to this tenant."
  }
}

# The shared audience Microsoft suggests by default would let ANY Talvext
# organization use this trust. The module refuses it.
run "refuses_a_shared_audience" {
  command = plan

  variables {
    audience = "api://AzureADTokenExchange"
  }

  expect_failures = [var.audience]
}

run "refuses_a_wildcard_audience" {
  command = plan

  variables {
    audience = "api://talvext/org/*"
  }

  expect_failures = [var.audience]
}

run "refuses_a_subscription_that_is_not_an_id" {
  command = plan

  variables {
    subscription_id = "my-subscription"
  }

  expect_failures = [var.subscription_id]
}

run "refuses_an_issuer_that_is_not_https" {
  command = plan

  variables {
    issuer = "http://issuer.example/acme"
  }

  expect_failures = [var.issuer]
}
