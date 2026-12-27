# Azure cost reader: the Azure side of a Talvext connection, as code

This Terraform module sets up what Talvext needs to read one Azure
subscription's costs, with no password. It is the same setup the connect
page's commands make, written so it can be reviewed, versioned and removed
with one command.

## What it creates

| Resource | What it is for |
|---|---|
| `azuread_application` | The identity Talvext signs in as |
| `azuread_service_principal` | That identity inside your tenant |
| `azuread_application_federated_identity_credential` | The trust: a token with exactly this issuer, subject and audience is accepted. It replaces a client secret |
| `azurerm_role_assignment` | `Cost Management Reader` on one subscription. Read only |

It creates no password, key or certificate. Talvext cannot create, change
or delete anything in your subscription.

## Use it

You need Terraform 1.7 or newer, the Azure CLI signed in (`az login`), and
to be an owner of the subscription.

1. In Talvext, open Computers, then Cloud costs, then Connect Azure, and
   choose "Without a password". The last command on that page carries three
   values in its quotes: `issuer`, `subject` and `audiences`.
2. Copy `terraform.tfvars.example` to `terraform.tfvars` and fill in your
   subscription id and those three values.
3. Run:

   ```bash
   terraform init
   terraform apply
   ```

4. Paste the two outputs, `app_id` and `tenant_id`, into the connect page
   and press Connect Azure. Azure can take a few minutes to accept a new
   trust, so try again if the first try is refused.

To remove Talvext's access completely:

```bash
terraform destroy
```

## Why the audience matters

Every Talvext customer trusts the same issuer and subject, because there
is one Talvext app. The audience is what tells customers apart: it names
your Talvext organization. The module refuses any audience that is not of
the form `api://talvext/org/<id>`, including the shared default that
Microsoft suggests, because a shared audience would let another Talvext
organization read your costs.

## Checks

None of these need an Azure account. CI runs all four on every pull
request (the `terraform` job in `.github/workflows/ci.yml`).

```bash
terraform fmt -check -recursive
terraform init -backend=false
terraform validate
terraform test
```

`terraform test` runs `tests/least_privilege.tftest.hcl` against mocked
providers. It checks that the role is the read only one, that the scope is
the one subscription, that the trust is passed through exactly, and that a
shared or wildcard audience is refused.

## What is not here

State is local. This module is meant to be applied once per subscription by
its owner, and it holds no secret, so a remote backend is left to whoever
adopts it. It has been validated and tested with mocked providers. It has
not yet been applied to a live tenant.
