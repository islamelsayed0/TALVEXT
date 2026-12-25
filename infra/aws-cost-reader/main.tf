# The AWS side of a Talvext cost monitoring connection, with no secret.
#
# Three resources, the same three the connect page's commands create:
#
#   1. an IAM OIDC identity provider: "this account knows the issuer of
#      Talvext's identity token, for exactly this one audience"
#   2. a role that only that identity can assume. Its trust policy checks
#      BOTH the audience and the subject, each with an exact match.
#   3. an inline policy on the role with ONE action: read cost and usage.
#      Talvext cannot create, change or delete anything.
#
# Nothing here creates a user, an access key or a password.
#
# To remove Talvext's access completely: terraform destroy.

# IAM is a global service, so the region only picks an endpoint.
provider "aws" {
  region = "us-east-1"
}

locals {
  # AWS names the condition keys of an OIDC provider by its address
  # without the scheme: issuer.example/team:aud, issuer.example/team:sub.
  provider_path = trimprefix(var.issuer, "https://")

  # The whole trust, in one place. StringEquals only: no StringLike, no
  # wildcard. The audience is what tells one Talvext organization from
  # another, so it is never optional.
  trust_conditions = {
    "${local.provider_path}:aud" = var.audience
    "${local.provider_path}:sub" = var.subject
  }

  # Read cost and usage. Cost Explorer has no resource to scope to for
  # this action, so the resource is "*", and the one action is the limit.
  cost_policy = {
    Version = "2012-10-17"
    Statement = [
      {
        Effect   = "Allow"
        Action   = "ce:GetCostAndUsage"
        Resource = "*"
      }
    ]
  }
}

resource "aws_iam_openid_connect_provider" "talvext" {
  url = var.issuer

  # Exactly one audience, and it names one Talvext organization.
  client_id_list = [var.audience]

  # No thumbprint_list: AWS reads the issuer's certificate itself.
}

resource "aws_iam_role" "talvext" {
  name        = var.role_name
  description = "Lets Talvext read what this account costs. Read only, no stored secret."

  # The shortest value AWS allows for a role. Talvext asks for fifteen
  # minutes each time, which is shorter still.
  max_session_duration = 3600

  assume_role_policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Effect    = "Allow"
        Action    = "sts:AssumeRoleWithWebIdentity"
        Principal = { Federated = aws_iam_openid_connect_provider.talvext.arn }
        Condition = { StringEquals = local.trust_conditions }
      }
    ]
  })
}

resource "aws_iam_role_policy" "read_costs" {
  name   = "read-costs"
  role   = aws_iam_role.talvext.id
  policy = jsonencode(local.cost_policy)
}
