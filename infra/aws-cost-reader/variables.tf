# The three values below are shown on the Talvext connect page for AWS,
# inside the commands it prints. Copy them exactly: AWS compares each one
# to the token character for character, with no wildcards.

variable "issuer" {
  description = "The issuer of the identity token Talvext presents. Copy it from the connect page, where it follows --url."
  type        = string

  # AWS takes an https address with an optional path, and neither a port
  # nor a query string.
  validation {
    condition     = can(regex("^https://[A-Za-z0-9.-]+(/[A-Za-z0-9._~/-]*)?$", var.issuer))
    error_message = "issuer must be an https URL with no port and no query string, like https://issuer.example/your-team."
  }
}

variable "subject" {
  description = "The subject of the identity token Talvext presents. Copy it from the connect page, where it follows :sub."
  type        = string

  validation {
    condition     = length(var.subject) > 0 && length(var.subject) <= 600 && !strcontains(var.subject, "*") && !strcontains(var.subject, "?")
    error_message = "subject must be between 1 and 600 characters, with no wildcard."
  }
}

variable "audience" {
  description = "The audience that names your Talvext organization. Copy it from the connect page, where it follows --client-id-list. It is what stops any other Talvext organization from using this trust."
  type        = string

  validation {
    condition     = can(regex("^api://talvext/org/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$", var.audience))
    error_message = "audience must be the value from the connect page, of the form api://talvext/org/<id>. A shared or made up audience would let another organization use this trust."
  }
}

variable "role_name" {
  description = "The name of the IAM role Talvext assumes."
  type        = string
  default     = "talvext-cost-reader"

  validation {
    condition     = can(regex("^[A-Za-z0-9+=,.@_-]{1,64}$", var.role_name))
    error_message = "role_name must be 1 to 64 characters of letters, digits and + = , . @ _ -"
  }
}
