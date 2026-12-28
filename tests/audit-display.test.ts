import { describe, expect, it } from 'vitest'

import {
  AUDIT_ACTIONS,
  auditActionLabel,
  auditDetailSummary,
  auditTargetUserId,
} from '@/lib/db/audit'

// Display mapping for the audit screen (F12). These helpers are pure: they
// translate stored rows into sentences and can never widen what RLS lets a
// session read. What matters here is that every action in the migration 013
// vocabulary renders as human copy, and that malformed detail degrades to
// nothing instead of crashing the settings page.

describe('auditActionLabel', () => {
  it('gives every known action a human label distinct from the raw value', () => {
    for (const action of AUDIT_ACTIONS) {
      const label = auditActionLabel(action)
      expect(label).toBeTruthy()
      expect(label).not.toBe(action)
      // Prose rule: no hyphens in user facing copy.
      expect(label).not.toContain('-')
    }
  })

  it('falls back to the raw action for vocabulary this build does not know', () => {
    expect(auditActionLabel('billing_plan_changed')).toBe('billing_plan_changed')
  })
})

describe('auditDetailSummary', () => {
  it('describes a waived plan by plan and term, and says when managed AI came with it', () => {
    // Migration 033. The actor on these rows is empty, so the label itself
    // names who did it.
    expect(auditActionLabel('plan_waived')).toBe('Plan waived by Talvext')
    expect(auditActionLabel('plan_waiver_revoked')).toBe('Plan waiver ended by Talvext')

    expect(
      auditDetailSummary({
        action: 'plan_waived',
        detail: { grant_id: 'g1', plan: 'pro', ends_at: null, managed_ai: false },
      }),
    ).toBe('Pro plan, no end date')
    expect(
      auditDetailSummary({
        action: 'plan_waived',
        detail: {
          grant_id: 'g1',
          plan: 'business',
          ends_at: '2027-06-30T23:59:59.999+00:00',
          managed_ai: true,
        },
      }),
    ).toBe('Business plan, until June 30, 2027, managed AI answers included')
    expect(
      auditDetailSummary({ action: 'plan_waiver_revoked', detail: { grant_id: 'g1', plan: 'pro' } }),
    ).toBe('Pro plan')
  })

  it('never says managed AI came with a Basic waiver, which includes none', () => {
    // A row written before migration 036 refused the pair can still carry
    // the flag, and the audit log cannot be edited. Basic gives no managed
    // AI answers on any footing, so the line must not claim them.
    expect(
      auditDetailSummary({
        action: 'plan_waived',
        detail: { grant_id: 'g1', plan: 'basic', ends_at: null, managed_ai: true },
      }),
    ).toBe('Basic plan, no end date')
  })

  it('a waiver row with a plan it does not know says nothing rather than guess', () => {
    for (const detail of [{}, { plan: 'enterprise' }, { plan: 7 }, null, []]) {
      expect(auditDetailSummary({ action: 'plan_waived', detail })).toBe('')
      expect(auditDetailSummary({ action: 'plan_waiver_revoked', detail })).toBe('')
    }
    // Only an exact true counts as managed AI included.
    expect(
      auditDetailSummary({
        action: 'plan_waived',
        detail: { plan: 'pro', ends_at: null, managed_ai: 'yes' },
      }),
    ).toBe('Pro plan, no end date')
  })

  it('describes a role change as a transition', () => {
    expect(
      auditDetailSummary({
        action: 'member_role_changed',
        detail: { target_user_id: 'user_1', old_role: 'member', new_role: 'admin' },
      }),
    ).toBe('member to admin')
  })

  it('describes key actions with provider and last four, never anything else', () => {
    const summary = auditDetailSummary({
      action: 'api_key_added',
      detail: { provider: 'anthropic', key_last_four: '1234' },
    })
    expect(summary).toBe('anthropic, ending 1234')
  })

  it('describes a monitor deletion by name', () => {
    expect(
      auditDetailSummary({ action: 'monitor_deleted', detail: { name: 'Website' } }),
    ).toBe('Website')
  })

  it('describes article actions by title, never body content', () => {
    for (const action of [
      'article_created',
      'article_published',
      'article_unpublished',
      'article_deleted',
    ]) {
      expect(
        auditDetailSummary({ action, detail: { title: 'Printer guide' } }),
      ).toBe('Printer guide')
    }
  })

  it('describes an article update with its changed field names', () => {
    expect(
      auditDetailSummary({
        action: 'article_updated',
        detail: { title: 'Printer guide', changed: ['title', 'audience_tags'] },
      }),
    ).toBe('Printer guide (title, audience tags)')
  })

  it('describes a tag change by the tags as assigned, or their removal', () => {
    expect(
      auditDetailSummary({
        action: 'member_tags_changed',
        detail: { target_user_id: 'user_1', tags: ['onsite', 'finance'] },
      }),
    ).toBe('onsite, finance')
    expect(
      auditDetailSummary({
        action: 'member_tags_changed',
        detail: { target_user_id: 'user_1', tags: [] },
      }),
    ).toBe('all tags removed')
  })

  it('describes inventory actions by item name, never notes content', () => {
    for (const action of ['inventory_item_created', 'inventory_item_deleted']) {
      expect(
        auditDetailSummary({ action, detail: { name: 'Toner cartridge' } }),
      ).toBe('Toner cartridge')
    }
  })

  it('describes an inventory update with its changed field names', () => {
    expect(
      auditDetailSummary({
        action: 'inventory_item_updated',
        detail: { name: 'Toner cartridge', changed: ['quantity', 'min_stock'] },
      }),
    ).toBe('Toner cartridge (quantity, min stock)')
    expect(
      auditDetailSummary({
        action: 'inventory_item_updated',
        detail: { name: 'Toner cartridge' },
      }),
    ).toBe('Toner cartridge')
  })

  it('describes settings changes by changed field names, never values', () => {
    expect(
      auditDetailSummary({
        action: 'status_page_enabled',
        detail: { changed: ['status_page_enabled', 'status_page_slug'] },
      }),
    ).toBe('status page enabled, status page slug')
    expect(
      auditDetailSummary({
        action: 'timezone_changed',
        detail: { changed: ['timezone'] },
      }),
    ).toBe('timezone')
    expect(
      auditDetailSummary({
        action: 'notification_settings_changed',
        detail: { changed: ['discord_webhook', 'email_on_open'] },
      }),
    ).toBe('discord webhook, email on open')
  })

  it('degrades to an empty string on missing or malformed detail', () => {
    expect(auditDetailSummary({ action: 'member_role_changed', detail: {} })).toBe('')
    expect(auditDetailSummary({ action: 'monitor_deleted', detail: null })).toBe('')
    expect(auditDetailSummary({ action: 'api_key_added', detail: [1, 2] })).toBe('')
    expect(auditDetailSummary({ action: 'monitor_deleted', detail: { name: 7 } })).toBe('')
    expect(auditDetailSummary({ action: 'something_else', detail: { a: 'b' } })).toBe('')
  })
})

describe('ticket ownership in the audit log', () => {
  it('never prints the owner id as text: a person is resolved to a name by the screen', () => {
    for (const action of ['ticket_taken', 'ticket_handed_back']) {
      const summary = auditDetailSummary({
        action,
        detail: { ticket_id: 't1', owner: 'user_7', actor_kind: 'admin' },
      })
      expect(summary).not.toContain('user_7')
      expect(summary).not.toContain('t1')
    }
  })
})

describe('auditTargetUserId', () => {
  it('extracts the target of a role change', () => {
    expect(
      auditTargetUserId({
        action: 'member_role_changed',
        detail: { target_user_id: 'user_9' },
      }),
    ).toBe('user_9')
  })

  it('extracts the target of a tag change', () => {
    expect(
      auditTargetUserId({
        action: 'member_tags_changed',
        detail: { target_user_id: 'user_3', tags: [] },
      }),
    ).toBe('user_3')
  })

  it('names whose ticket a hand back gave up', () => {
    // An admin can hand back somebody else's ticket, so the actor alone does
    // not say whose it was. The owner in the detail does.
    expect(
      auditTargetUserId({
        action: 'ticket_handed_back',
        detail: { ticket_id: 't1', owner: 'user_7', actor_kind: 'admin' },
      }),
    ).toBe('user_7')
  })

  it('gives a take no target: the taker and the new owner are one person', () => {
    expect(
      auditTargetUserId({
        action: 'ticket_taken',
        detail: { ticket_id: 't1', owner: 'user_7', actor_kind: 'admin' },
      }),
    ).toBeNull()
  })

  it('is null for actions without a target and for malformed detail', () => {
    expect(
      auditTargetUserId({ action: 'monitor_deleted', detail: { name: 'x' } }),
    ).toBeNull()
    expect(auditTargetUserId({ action: 'member_role_changed', detail: null })).toBeNull()
  })
})
