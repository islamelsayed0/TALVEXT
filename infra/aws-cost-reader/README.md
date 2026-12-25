# AWS cost reader: the AWS side of a Talvext connection, as code

This Terraform module sets up what Talvext needs to read one AWS account's
costs, with no password and no access key. It is the same setup the connect
page's commands make, written so it can be reviewed, versioned and removed
with one command.

## What it creates

| Resource | What it is for |
|---|---|
| `aws_iam_openid_connect_provider` | Tells the account about the issuer of Talvext's identity token, for one audience |
| `aws_iam_role` | The role Talvext assumes. Its trust policy accepts a token with exactly this audience and this subject |
| `aws_iam_role_policy` | One action on the role: `ce:GetCostAndUsage`. Read only |

It creates no user, access key or password. Talvext cannot create, change
or delete anything in your account.

## Use it

You need Terraform 1.7 or newer, the AWS CLI signed in to the account, and
to be allowed to manage IAM there. Cost Explorer has to be turned on once,
by hand, in the AWS console under Billing and Cost Management. Terraform
cannot do that step.

1. In Talvext, open Computers, then Cloud costs, then Connect AWS. The
   commands on that page carry three values: the address after `--url` is
   the `issuer`, the value after `--client-id-list` is the `audience`, and
   the value after `:sub` is the `subject`.
2. Copy `terraform.tfvars.example` to `terraform.tfvars` and fill in those
   three values.
3. Run:

   ```bash
   terraform init
   terraform apply
   ```

4. Paste the one output, `role_arn`, into the connect page and press
   Connect AWS. AWS can take a minute to accept a new role, so try again if
   the first try is refused.

To remove Talvext's access completely:

```bash
terraform destroy
```

## Why the audience matters

Every Talvext customer trusts the same issuer and subject, because there
is one Talvext app. The audience is what tells customers apart: it names
your Talvext organization. The module refuses any audience that is not of
the form `api://talvext/org/<id>`, because a shared audience would let
another Talvext organization read your costs. The role checks the audience
and the subject together, each with an exact match.

## What it costs

AWS charges the account for each request to its cost service, about one
cent each. Talvext asks once a day for each connected account.

## Checks

None of these need an AWS account. CI runs all four on every pull request
(the `terraform` job in `.github/workflows/ci.yml`).

```bash
terraform fmt -check -recursive
terraform init -backend=false
terraform validate
terraform test
```

`terraform test` runs `tests/least_privilege.tftest.hcl` against a mocked
provider. It checks that the role holds the one read action, that the trust
policy is one statement with an exact match on the audience and the
subject, and that a shared audience, a wildcard audience, a wildcard
subject and an issuer AWS would not take are all refused.

## What is not here

State is local. This module is meant to be applied once per account by
whoever manages it, and it holds no secret, so a remote backend is left to
whoever adopts it.

An AWS account can hold only one identity provider for a given issuer. If
the account already has one for this issuer, for example because a second
Talvext organization is connected to the same account, `terraform apply`
fails on the provider. Import the existing provider and add this audience
to it instead.

It has been validated and tested with a mocked provider. It has not yet
been applied to a live account.
