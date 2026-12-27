import { readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'

import { describe, expect, it } from 'vitest'

/**
 * infra/azure-cost-reader and infra/aws-cost-reader are applied in a
 * CUSTOMER's Azure tenant or AWS account, so two promises are pinned here
 * as well as in each module's own `terraform test` run: it makes no secret
 * of any kind, and CI checks it without ever holding a cloud credential.
 * Terraform itself is not needed to run this file; the `terraform` job in
 * CI runs the real validate and test.
 */

function readModule(name: string) {
  const dir = path.resolve(__dirname, '../infra', name)
  const source = readdirSync(dir)
    .filter((f) => f.endsWith('.tf'))
    .map((f) => readFileSync(path.join(dir, f), 'utf8'))
    .join('\n')
  return {
    dir,
    source,
    resources: [...source.matchAll(/^resource "([a-z_]+)" "/gm)].map((m) => m[1]).sort(),
  }
}

const { dir: MODULE, source: tf, resources } = readModule('azure-cost-reader')
const aws = readModule('aws-cost-reader')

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

describe('the AWS cost reader module', () => {
  it('creates exactly the three resources the connect page describes', () => {
    expect(aws.resources).toEqual([
      'aws_iam_openid_connect_provider',
      'aws_iam_role',
      'aws_iam_role_policy',
    ])
  })

  it('makes no user, access key or password', () => {
    expect(aws.source).not.toMatch(/aws_iam_user|aws_iam_access_key|aws_iam_user_login_profile/)
    expect(aws.source).not.toMatch(/secret_key|access_key\s*=|password\s*=/)
  })

  it('grants one read action and attaches no managed policy', () => {
    const actions = [...aws.source.matchAll(/Action\s*=\s*"([^"]+)"/g)].map((m) => m[1]).sort()
    expect(actions).toEqual(['ce:GetCostAndUsage', 'sts:AssumeRoleWithWebIdentity'])
    expect(aws.source).not.toMatch(/aws_iam_role_policy_attachment|managed_policy_arns|AdministratorAccess|ReadOnlyAccess/)
    // No action list and no wildcard action anywhere.
    expect(aws.source).not.toMatch(/Action\s*=\s*\[|"[a-z0-9]+:\*"|NotAction/)
  })

  it('trusts one identity: an exact match on both the audience and the subject', () => {
    expect(aws.source).toContain('"${local.provider_path}:aud" = var.audience')
    expect(aws.source).toContain('"${local.provider_path}:sub" = var.subject')
    expect(aws.source).toContain('Condition = { StringEquals = local.trust_conditions }')
    expect(aws.source).not.toMatch(/StringLike\s*=|ForAnyValue|Principal\s*=\s*"\*"|AWS\s*=\s*"\*"/)
  })

  it('accepts only an audience that names one Talvext organization', () => {
    expect(aws.source).toContain('^api://talvext/org/[0-9a-f]{8}-')
    expect(aws.source).toMatch(/client_id_list\s*=\s*\[var\.audience\]/)
  })

  it('has its own tests and a provider lock file for CI and for a laptop', () => {
    expect(readdirSync(path.join(aws.dir, 'tests'))).toContain('least_privilege.tftest.hcl')
    const lock = readFileSync(path.join(aws.dir, '.terraform.lock.hcl'), 'utf8')
    // One h1 hash per platform: linux_amd64, linux_arm64, darwin_arm64.
    expect(lock.match(/"h1:/g)).toHaveLength(3)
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

  it('checks both modules, each in its own run', () => {
    expect(job).toMatch(
      /matrix:\n\s+module:\n\s+- azure-cost-reader\n\s+- aws-cost-reader\n/,
    )
    expect(job).toContain('working-directory: infra/${{ matrix.module }}')
    // Every module under infra/ is in the matrix: a new one cannot be
    // added and left unchecked.
    const modules = readdirSync(path.resolve(__dirname, '../infra')).filter(
      (name) => !name.startsWith('.'),
    )
    expect(modules.sort()).toEqual(['aws-cost-reader', 'azure-cost-reader'])
  })

  it('holds no secret and can only read the code', () => {
    expect(job).not.toContain('secrets.')
    expect(job).not.toMatch(/ARM_|AZURE_|AWS_|terraform (apply|plan|destroy)/)
    expect(job).toMatch(/permissions:\n\s+contents: read\n/)
  })

  it('pins the Terraform version', () => {
    expect(job).toMatch(/terraform_version: "\d+\.\d+\.\d+"/)
  })
})
