# Checks that need no AWS account: the provider is mocked, so nothing is
# created and no credential is read. Run with `terraform test`.
#
# What is pinned here is what a reviewer of this module cares about: one
# read action, an exact trust on both the audience and the subject, and
# no secret of any kind.

mock_provider "aws" {
  # A mocked provider invents values for what AWS would compute. The
  # address of the identity provider is given here so the trust policy
  # can be read back whole.
  mock_resource "aws_iam_openid_connect_provider" {
    defaults = {
      arn = "arn:aws:iam::123456789012:oidc-provider/issuer.example/acme"
    }
  }
}

variables {
  issuer   = "https://issuer.example/acme"
  subject  = "owner:acme:project:talvext:environment:production"
  audience = "api://talvext/org/5b0f4c1e-7a2d-4e9b-8c3f-2d1a6e9b7c40"
}

run "one_read_action" {
  command = plan

  assert {
    condition = jsondecode(aws_iam_role_policy.read_costs.policy) == {
      Version = "2012-10-17"
      Statement = [
        {
          Effect   = "Allow"
          Action   = "ce:GetCostAndUsage"
          Resource = "*"
        }
      ]
    }
    error_message = "Talvext must hold the one read action on costs and nothing else."
  }

  assert {
    condition     = aws_iam_role.talvext.name == "talvext-cost-reader"
    error_message = "The role keeps the name the connect page and the disconnect page tell people to look for."
  }

  assert {
    condition     = aws_iam_role.talvext.max_session_duration == 3600
    error_message = "A session on this role must be as short as AWS allows."
  }
}

run "the_provider_is_for_one_audience" {
  command = plan

  assert {
    condition     = aws_iam_openid_connect_provider.talvext.url == "https://issuer.example/acme"
    error_message = "The issuer must be passed through unchanged."
  }

  assert {
    condition     = aws_iam_openid_connect_provider.talvext.client_id_list == toset(["api://talvext/org/5b0f4c1e-7a2d-4e9b-8c3f-2d1a6e9b7c40"])
    error_message = "There must be exactly one audience, the organization's own."
  }
}

run "trust_is_exact" {
  command = plan

  assert {
    condition = local.trust_conditions == {
      "issuer.example/acme:aud" = "api://talvext/org/5b0f4c1e-7a2d-4e9b-8c3f-2d1a6e9b7c40"
      "issuer.example/acme:sub" = "owner:acme:project:talvext:environment:production"
    }
    error_message = "The role must check BOTH the audience and the subject, named by the issuer without its scheme."
  }
}

# The whole trust policy, read back after a mocked apply. Nothing is made
# in any account: the provider is the mock above.
run "only_that_identity_can_assume_the_role" {
  command = apply

  assert {
    condition = jsondecode(aws_iam_role.talvext.assume_role_policy) == {
      Version = "2012-10-17"
      Statement = [
        {
          Effect    = "Allow"
          Action    = "sts:AssumeRoleWithWebIdentity"
          Principal = { Federated = "arn:aws:iam::123456789012:oidc-provider/issuer.example/acme" }
          Condition = {
            StringEquals = {
              "issuer.example/acme:aud" = "api://talvext/org/5b0f4c1e-7a2d-4e9b-8c3f-2d1a6e9b7c40"
              "issuer.example/acme:sub" = "owner:acme:project:talvext:environment:production"
            }
          }
        }
      ]
    }
    error_message = "The trust policy must be one statement: this provider, this audience, this subject, exact matches only."
  }
}

# An audience shared by every customer would let ANY Talvext organization
# assume this role. The module refuses it.
run "refuses_a_shared_audience" {
  command = plan

  variables {
    audience = "sts.amazonaws.com"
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

run "refuses_a_wildcard_subject" {
  command = plan

  variables {
    subject = "owner:acme:project:*:environment:production"
  }

  expect_failures = [var.subject]
}

run "refuses_an_issuer_that_is_not_https" {
  command = plan

  variables {
    issuer = "http://issuer.example/acme"
  }

  expect_failures = [var.issuer]
}

run "refuses_an_issuer_with_a_port" {
  command = plan

  variables {
    issuer = "https://issuer.example:8443/acme"
  }

  expect_failures = [var.issuer]
}
