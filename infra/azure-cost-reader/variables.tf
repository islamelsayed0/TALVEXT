variable "subscription_id" {
  description = "The Azure subscription Talvext may read costs for. The role is granted on this subscription and nothing wider."
  type        = string

  validation {
    condition     = can(regex("^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$", var.subscription_id))
    error_message = "subscription_id must be a subscription GUID, like 0f8c1a2b-3c4d-5e6f-7a8b-9c0d1e2f3a4b."
  }
}

# The next three values are shown on the Talvext connect page, under
# "Without a password". Copy them exactly: Azure compares each one to the
# token character for character, with no wildcards.

variable "issuer" {
  description = "The issuer of the identity token Talvext presents. Copy it from the connect page."
  type        = string

  validation {
    condition     = can(regex("^https://[^\\s]+$", var.issuer))
    error_message = "issuer must be an https URL."
  }
}

variable "subject" {
  description = "The subject of the identity token Talvext presents. Copy it from the connect page."
  type        = string

  validation {
    condition     = length(var.subject) > 0 && length(var.subject) <= 600
    error_message = "subject must be between 1 and 600 characters."
  }
}

variable "audience" {
  description = "The audience that names your Talvext organization. Copy it from the connect page. It is what stops any other Talvext organization from using this trust."
  type        = string

  validation {
    condition     = can(regex("^api://talvext/org/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$", var.audience))
    error_message = "audience must be the value from the connect page, of the form api://talvext/org/<id>. A shared or made up audience would let another organization use this trust."
  }
}

variable "display_name" {
  description = "The name of the app registration in Microsoft Entra ID."
  type        = string
  default     = "talvext-cost-reader"
}
