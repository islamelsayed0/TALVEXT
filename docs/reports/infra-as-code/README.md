# The Azure setup as Terraform, checked in CI

| | |
|---|---|
| Project | Talvext, a multi tenant IT operations platform |
| Feature | Infrastructure as code for the Azure side of a cost monitoring connection, with a CI job that validates and tests it without cloud credentials |
| Period | 2026-12-25 |
| Status | Written, validated and tested locally with the same commands the CI job runs. The CI job has not yet run on GitHub. Not applied to a live tenant. |
| Author | Islam Elsayed |

## Summary

A customer who connects Azure to Talvext without a password has to create four things in their own tenant: an app registration, its service principal, a federated credential and a role assignment. The connect page gives them five commands that do it. Commands are quick, but they leave no record, cannot be reviewed before they run, and are awkward to undo.

This work adds the same setup as a Terraform module. It can be read before it is applied, kept in version control, and removed with one command. A new CI job checks the module on every pull request: formatting, provider download against a committed lock file, validation, and six tests that run against mocked providers. The job holds no cloud credential and never plans or applies against a real tenant.

Locally, all four checks pass and a deliberate fault (widening the role to Contributor) fails the test that guards it.

## The problem

| With commands only | Why it matters |
|---|---|
| Nothing to review before running | An owner is asked to trust a paste into a shell |
| No record of what was created | Removing access later means finding four objects by hand |
| No test | A change that widened the role would only be noticed in someone's cloud |

## What was built

1. **A Terraform module**, `infra/azure-cost-reader`, with four resources and no secret of any kind.
2. **Input validation that enforces the security design.** The audience must name one Talvext organization. The shared default audience and a wildcard are both refused, with an error that says why.
3. **Six Terraform tests against mocked providers.** They pin the read only role, the single subscription scope, the exact trust, and the four refusals.
4. **A `terraform` job in CI** with read only permission on the repository and no secrets.
5. **A guard in the app's own test suite** that fails if the module ever gains a password resource or if the CI job ever gains a secret, a plan or an apply.

## Architecture

### What the module creates

```mermaid
flowchart LR
    V["Inputs\nsubscription id\nissuer, subject, audience"] --> A["App registration\nthis tenant only"]
    A --> SP["Service principal"]
    A --> F["Federated credential\nexact issuer, subject\none audience"]
    SP --> R["Role assignment\nCost Management Reader\none subscription"]
    A --> O["Outputs\nappId, tenant"]
    O --> T["Talvext connect page"]
```

### What CI does with it

```mermaid
flowchart TB
    PR["Pull request"] --> J["terraform job\nread only token, no secrets"]
    J --> F["fmt -check\nfiles are formatted"]
    F --> I["init -backend=false -lockfile=readonly\nproviders match the lock file"]
    I --> Val["validate\nresources and arguments fit"]
    Val --> T["test\nmocked providers, six runs"]
    T --> G{"All pass?"}
    G -->|Yes| OK["Green check"]
    G -->|No| Red["Merge blocked"]
```

Nothing in this pipeline reaches Azure. `init` downloads provider plugins from the public registry. `test` replaces both providers with mocks, so a plan is computed without any account.

### How the files are split

| File | Job |
|---|---|
| `versions.tf` | Terraform and provider version limits |
| `variables.tf` | The four inputs and their validation |
| `main.tf` | The four resources |
| `outputs.tf` | The two ids the connect page asks for |
| `tests/least_privilege.tftest.hcl` | The six tests |
| `.terraform.lock.hcl` | Exact provider versions and checksums for Linux and Mac |
| `terraform.tfvars.example` | A fill in template. The filled in file is ignored by git |

## Wireframes

There is no new screen. The module is used from a terminal:

```text
$ terraform apply
  + azuread_application.talvext
  + azuread_service_principal.talvext
  + azuread_application_federated_identity_credential.talvext
  + azurerm_role_assignment.cost_reader

Outputs:
  app_id    = "..."   -> paste into appId on the connect page
  tenant_id = "..."   -> paste into tenant on the connect page
```

## Security

- **No secret is created.** The module has no password, key or certificate resource, and a test in the app's suite fails if one is added.
- **Read only, one subscription.** The role is `Cost Management Reader` and the scope is the subscription. A Terraform test fails if either changes.
- **The audience check lives in the module too.** Even an owner who edits the variables by hand cannot apply a shared audience.
- **CI holds nothing.** The job's token can read the repository. It has no cloud credential, so a compromised pull request cannot reach any tenant through it.
- **Provider versions are locked.** `init` runs with a read only lock file, so a provider cannot change under a pull request without the lock file changing in the same diff.
- **No real ids in git.** The filled in variables file, state files and the provider cache are ignored.

## Decisions and tradeoffs

| Decision | Why | What it costs |
|---|---|---|
| Keep the commands on the connect page as well | Five commands in Cloud Shell is the fastest path for a small office | Two ways to do the same setup |
| Mocked providers for tests | CI needs no cloud account and no secret | The tests prove the plan, not that Azure accepts it |
| Local state | The module is applied once by the subscription's owner and holds no secret | Whoever adopts it for a team adds a remote backend |
| Pin the Terraform version in CI | CI and a laptop give the same answer | The pin has to be raised by hand |
| A guard test in the app's suite as well as Terraform's own tests | The app's tests run everywhere, including where Terraform is not installed | Two places assert the same promise |

## Verification

| Check | Result |
|---|---|
| `terraform fmt -check -recursive` | Passed |
| `terraform init -backend=false -lockfile=readonly` | Passed |
| `terraform validate` | Passed |
| `terraform test` | 6 passed |
| Fault injection: role changed to Contributor | The role test failed, as it should. The change was reverted. |
| Guard tests in the app's suite | 8 passed |
| The workflow file parses and lists four jobs | Checked |

All of these ran locally, in the official Terraform container, with the exact commands the CI job runs. The job itself has not run on GitHub, because nothing has been pushed.

## Open items

| Item | Type | Status |
|---|---|---|
| Push the branch and watch the `terraform` job run on GitHub | Verify | Waiting for a decision to push |
| Apply the module to a real tenant and connect Talvext with its outputs | Verify | Not started |
| Show the three trust values on the connect page as separate fields, so they are easier to copy into a variables file | Feature | Not started. Today they are inside the last command. |

## Skills shown

Terraform, infrastructure as code, the AzureAD and AzureRM providers, Terraform native tests with mocked providers, input validation as a security control, provider lock files, GitHub Actions, least privilege CI permissions, fault injection to prove a test, workload identity federation.
