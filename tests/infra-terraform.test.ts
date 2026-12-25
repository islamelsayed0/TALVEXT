import { readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'

import { describe, expect, it } from 'vitest'

/**
 * infra/azure-cost-reader is applied in a CUSTOMER's Azure tenant, so two
 * promises are pinned here as well as in its own `terraform test` run:
 * it makes no secret of any kind, and CI checks it without ever holding a
 * cloud credential. Terraform itself is not needed to run this file; the
 * `terraform` job in CI runs the real validate and test.
 */

const MODULE = path.resolve(__dirname, '../infra/azure-cost-reader')
const tf = readdirSync(MODULE)
  .filter((f) => f.endsWith('.tf'))
  .map((f) => readFileSync(path.join(MODULE, f), 'utf8'))
  .join('\n')
const resources = [...tf.matchAll(/^resource "([a-z_]+)" "/gm)].map((m) => m[1]).sort()

describe('the Azure cost reader module', () => {
  it('creates exactly the four resources the connect page describes', () => {
    expect(resources).toEqual([
      'azuread_application',
      'azuread_application_federated_identity_credential',
      'azuread_service_principal',
      'azurerm_role_assignment',
    ])
  })

  it('makes no password, key or certificate', () => {
    expect(tf).not.toMatch(/azuread_application_password|azuread_service_principal_password/)
    expect(tf).not.toMatch(/azuread_application_certificate|azuread_service_principal_certificate/)
    expect(tf).not.toMatch(/client_secret|password\s*=/)
  })

  it('grants the read only cost role, on one subscription', () => {
    const roles = [...tf.matchAll(/role_definition_name\s*=\s*"([^"]+)"/g)].map((m) => m[1])
    expect(roles).toEqual(['Cost Management Reader'])
    expect(tf).toContain('scope                = "/subscriptions/${var.subscription_id}"')
    expect(tf).not.toMatch(/managementGroups|scope\s*=\s*"\/"/)
  })

  it('accepts only an audience that names one Talvext organization', () => {
    expect(tf).toContain('^api://talvext/org/[0-9a-f]{8}-')
    expect(tf).toMatch(/audiences\s*=\s*\[var\.audience\]/)
  })

  it('has its own tests and a committed provider lock file', () => {
    expect(readdirSync(path.join(MODULE, 'tests'))).toContain('least_privilege.tftest.hcl')
    expect(readdirSync(MODULE)).toContain('.terraform.lock.hcl')
  })
})

describe('the terraform CI job', () => {
  const ci = readFileSync(path.resolve(__dirname, '../.github/workflows/ci.yml'), 'utf8')
  const start = ci.indexOf('\n  terraform:\n')
  const job = ci.slice(start, ci.indexOf('# WHAT WE WILL ADD LATER', start))

  it('exists and runs the four checks', () => {
    expect(start).toBeGreaterThan(0)
    for (const command of [
      'terraform fmt -check -recursive',
      'terraform init -backend=false -input=false -lockfile=readonly',
      'terraform validate',
      'terraform test',
    ]) {
      expect(job).toContain(command)
    }
  })

  it('holds no secret and can only read the code', () => {
    expect(job).not.toContain('secrets.')
    expect(job).not.toMatch(/ARM_|AZURE_|terraform (apply|plan|destroy)/)
    expect(job).toMatch(/permissions:\n\s+contents: read\n/)
  })

  it('pins the Terraform version', () => {
    expect(job).toMatch(/terraform_version: "\d+\.\d+\.\d+"/)
  })
})
