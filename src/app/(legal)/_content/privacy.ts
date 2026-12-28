import type { LegalDocument } from '@/lib/legal/documents'

/**
 * Privacy Policy, revised 2026-12-27.
 *
 * The August draft was pasted in verbatim and never touched. This revision is
 * written here, against the code: every sentence about what the Service does
 * with data was checked in the repo before it was written, and where a thing
 * is not built (an export button, deleting a ticket, content filtering) the
 * policy says how to ask instead of claiming a feature. Whoever edits this
 * next inherits the same rule. A sentence that is true of a plan and not of
 * the code does not belong here.
 *
 * What did not change:
 *
 * 1. THE TRANSPARENCY NOTE. It stays word for word until a licensed attorney
 *    has actually reviewed this (docs/DECISIONS.md 2026-08-03 and 2026-08-07).
 *    This revision was not reviewed by one. tests/legal-pages.test.ts fails if
 *    the note or its admission disappears.
 * 2. The clauses tests/legal-pages.test.ts pins word for word.
 * 3. The no hyphen house rule. It now reaches this copy too, and the test
 *    holds it. The one statute whose own name carries a hyphen (Education Law
 *    section 2 d, General Business Law 899 aa and 899 bb) is written with an
 *    en dash, which is what the house rule asks for.
 */

/**
 * Every outside company the Service sends data to, and why.
 *
 * This list IS the list on the privacy page: the section "How We Share
 * Information" is built from it below, so the page cannot name a processor
 * this constant lacks. The test closes the other half. It reads the runtime
 * dependencies in package.json and every outside host written in src, and
 * fails when one of them is not claimed by an entry here. So wiring up a new
 * outside service without disclosing it fails the build.
 *
 * `when: 'optional'` means the data flows only after an admin of the
 * organization sets that feature up.
 */
export type Processor = {
  /** The name as the policy prints it. */
  name: string
  /** What it does for the Service. A short phrase, no full stop. */
  role: string
  /** What reaches it. One or two full sentences. */
  receives: string
  when: 'always' | 'optional'
  /** How the code reaches it. Matched against package.json and src by test. */
  evidence: { packages?: readonly string[]; hosts?: readonly string[] }
}

export const PROCESSORS: readonly Processor[] = [
  {
    name: 'Vercel',
    role: 'hosts and runs the Service',
    receives:
      'It handles every request to the Service, which includes your IP address and browser details, and it keeps our server logs.',
    when: 'always',
    evidence: { packages: ['@vercel/oidc'] },
  },
  {
    name: 'Clerk',
    role: 'sign in, accounts, and organization membership',
    receives:
      'It holds your name, email address, profile image, sign in details, and your organization membership and role. If you sign in with Google, Clerk receives your basic Google profile.',
    when: 'always',
    evidence: { packages: ['@clerk/nextjs'] },
  },
  {
    name: 'Supabase',
    role: 'the database',
    receives:
      'It stores the content your organization puts into the Service, in the United States.',
    when: 'always',
    evidence: { packages: ['@supabase/supabase-js'] },
  },
  {
    name: 'Resend',
    role: 'sends alert emails, cloud cost alerts, and the daily digest',
    receives:
      'It receives the email address an admin chose for alerts and the text of each email, such as monitor names and addresses, outage times, ticket titles, and cloud cost figures. No email is sent until an admin sets that address.',
    when: 'optional',
    evidence: { packages: ['resend'] },
  },
  {
    name: 'Stripe',
    role: 'payments for paid plans',
    receives:
      'It receives an identifier for your organization and the plan chosen. Stripe collects card and billing details itself, on its own pages.',
    when: 'optional',
    evidence: { packages: ['stripe'] },
  },
  {
    name: 'Anthropic',
    role: 'AI answers',
    receives:
      'It receives the conversation and the document excerpts described in Section 3, when your organization uses an Anthropic key or a plan with managed answers.',
    when: 'optional',
    evidence: { hosts: ['api.anthropic.com'] },
  },
  {
    name: 'OpenAI',
    role: 'AI answers',
    receives:
      'It receives the conversation and the document excerpts described in Section 3, when your organization uses an OpenAI key or a plan with managed answers.',
    when: 'optional',
    evidence: { hosts: ['api.openai.com'] },
  },
  {
    name: 'Google (Gemini API)',
    role: 'AI answers',
    receives:
      'It receives the conversation and the document excerpts described in Section 3, when your organization uses its own Google key.',
    when: 'optional',
    evidence: { hosts: ['generativelanguage.googleapis.com'] },
  },
  {
    name: 'Discord',
    role: 'delivers alerts to a channel your organization chooses',
    receives:
      'It receives alert text, such as monitor names and addresses, outage times, and cloud cost figures, only if an admin adds a Discord webhook address. Our own error reports also go to Discord, whatever your organization has set up. The paragraph below this list says what they hold.',
    when: 'optional',
    evidence: { hosts: ['discord.com', 'discordapp.com'] },
  },
  {
    name: 'Slack',
    role: 'delivers alerts to a channel your organization chooses',
    receives:
      'It receives alert text, such as monitor names and addresses, outage times, and cloud cost figures, only if an admin adds a Slack webhook address.',
    when: 'optional',
    evidence: { hosts: ['hooks.slack.com'] },
  },
  {
    name: 'Microsoft Azure',
    role: 'cloud cost figures',
    receives:
      'It receives the connection details an admin entered for your Azure subscription. We read cost figures and savings recommendations back.',
    when: 'optional',
    evidence: { hosts: ['login.microsoftonline.com', 'management.azure.com'] },
  },
  {
    name: 'Amazon Web Services',
    role: 'cloud cost figures',
    receives:
      'It receives the role an admin set up in your AWS account. We read cost figures back.',
    when: 'optional',
    evidence: { hosts: ['sts.amazonaws.com', 'ce.us-east-1.amazonaws.com'] },
  },
]

/** One bullet per processor. A star, not a dash, marks the bullet in source. */
function processorList(when: Processor['when']): string {
  return PROCESSORS.filter((p) => p.when === when)
    .map((p) => `* **${p.name}** (${p.role}). ${p.receives}`)
    .join('\n')
}

export const PRIVACY: LegalDocument = {
  title: 'Talvext Privacy Policy',
  description:
    'What data Talvext collects, why we hold it, and the choices you have over it.',
  source: `**Effective date:** December 27, 2026

**Last updated:** December 27, 2026

> **Transparency note:** This policy was prepared with AI assistance and has not yet been reviewed by an attorney. It describes our actual practices while the Service is free, and it will be updated when professional review is complete.

This Privacy Policy describes how Islam Elsayed, doing business as Talvext ("Talvext," "we," "us," or "our") collects, uses, and shares personal information when you use the Talvext platform or visit our websites (the "Service"). The Service covers uptime monitoring, outages, tickets, an AI support assistant, help documents, inventory, status pages, and cloud cost monitoring.

Talvext is built for organizations and the people who work for them. If you use the Service as a member of an organization, for example an employee sending a ticket to your IT team, that organization controls its workspace and its data. This Policy describes what we do. Your organization's own policies govern what it does with your information.

## 1. Information We Collect

**In short:** we hold the account details you sign in with, the work content your organization puts into the Service, and the basic technical records any web service keeps.

**Account and profile information.** Sign in is run by our authentication provider, Clerk. Clerk holds your name, email address, profile image, and sign in details. If you sign in with Google, Clerk receives your basic Google profile. We receive your organization membership and role so that we can control access. Our own database identifies you by a Clerk user identifier and does not keep a second copy of your name or email address.

**Content your organization submits.** Tickets and their comments, conversations with the AI assistant, help documents, inventory records, monitor names and addresses, outage records, notification settings such as an alert email address, status page settings, and the tags an admin gives to members. This content can include personal information if someone types it in.

**AI provider keys and cloud connections.** If your organization adds its own AI provider key, we store it in encrypted form and use it only to make requests to that provider on your organization's behalf. If your organization connects an Azure or AWS account for cost monitoring, we store the connection details and the daily cost figures we read back. Where an Azure connection uses a client secret, we store that secret in encrypted form.

**Usage records.** For each AI answer we record which provider and model produced it and how many tokens it used, where the provider reports that. We count monitor checks, AI answers, and members so that your organization's admins can see usage.

**Audit log.** We keep a log of sensitive actions in each organization, such as a role change, a key being added or removed, or a monitor being deleted. Each entry records what changed and when, and who acted where a person did. An entry can hold a name, such as the name of a deleted monitor or inventory record.

**Technical information.** Our hosting provider processes your IP address and browser details in order to deliver pages. We use IP addresses briefly, in memory, to slow down abuse of public pages. Our own server logs record events, status codes, counts, timings, and short technical error messages, which can include an internal identifier for an organization. They are written to leave out message text, email addresses, and keys. When a conversation is turned into a ticket draft, or a form comes back with an error, the draft or what you typed travels in the address of the page. It can then stay in your browser history and in our hosting provider's records of requests.

**Payment information.** Paid plans are bought on checkout pages run by Stripe. Stripe collects card and billing details. We do not receive or store full card numbers. We keep the plan, its status, and Stripe's identifiers for the organization's subscription. We also record when an admin last accepted the Terms of Service at checkout and which version.

The Service is not built to hold government identification numbers, payment card numbers, financial account credentials, health records, or student education records. Our [Terms of Service](/terms) ask organizations not to put these in.

## 2. How We Use Information

**In short:** we use information to run the Service for your organization.

We use personal information to: provide, maintain, and secure the Service; authenticate users and enforce organization level access; deliver alerts, digests, and other notifications; process AI feature requests through the applicable AI provider; measure usage, prevent abuse, and debug issues; process payments for paid plans; communicate with you about the Service, including security and legal notices; and comply with law.

We do not sell personal information and we do not use your content to train AI models. We do not share personal information for advertising, and the Service shows no advertising. We do not use AI or any other automated process to make a decision that has a legal or similarly significant effect on a person.

## 3. AI Features

**In short:** the support assistant is an automated AI system, not a person. To answer you, your question leaves Talvext and goes to an outside AI provider.

**What the assistant is.** The assistant is software that generates text using a large language model. Its answers can be wrong. It answers everyday IT questions and draws on your organization's published help documents where they match the question. It cannot see your organization's tickets, monitors, outages, inventory, or cost data, and it cannot take actions in the Service.

**What is sent to the AI provider.** When you send a message, we send the provider:

* your message;
* earlier messages from the same conversation, up to the last 40;
* fixed instructions that tell the model how to behave; and
* the title, the category, and a short excerpt of up to three of your organization's published help documents that match your question and that you are allowed to read.

We do not add your name, your email address, or your organization's name to the request. If you choose to send a conversation to your IT team, and your organization has its own key for the provider that gave the latest answer, the conversation is sent to that provider once more so that it can draft a ticket for you to edit. At most the first 12,000 characters are sent. Otherwise the draft is put together without an AI provider. When an admin saves a provider key, we send one short test request that contains no customer content, to check that the key works.

**Which provider, and under whose key.** The provider is Anthropic, OpenAI, or Google. If your organization has added its own provider key, requests go to that provider under your organization's own account, and your organization's agreement with that provider applies. If your organization has no key of its own and its plan includes managed answers, requests go to Anthropic or OpenAI under a Talvext account. Either way, the provider handles what it receives under its own terms and privacy policy. We do not control the provider's systems, and we make no promise on its behalf about how long it keeps data or whether it uses data to train its models. Your organization's admin can tell you which provider it uses.

**What Talvext keeps.** We store each conversation in our database: your messages, the assistant's answers, the provider and model, token counts where the provider reports them, whether the answer used your organization's key or ours, and which help documents were used. Our server logs record that a request happened, with its status, timing, and token counts. They do not record message text.

**Who can see it.** You can see your own conversations. Admins of your organization can read every conversation in that organization, and the chat screen says so. Treat the assistant as a work tool, not a private channel.

**No training by Talvext.** Talvext has no AI model of its own. We do not train or fine tune any model, and we do not use your content for that purpose.

**No screening by Talvext.** We do not run automated content filters over messages or answers, and nobody at Talvext reviews an answer before you see it. The AI provider may apply its own safety systems. We may look at content when your organization asks us for support, to keep the Service secure, or to comply with law.

Do not submit sensitive personal information, and never submit protected health information, to AI features. Do not submit student records either.

## 4. How We Share Information

**In short:** we share information only with the companies that help run the Service, with your own organization, and where the law requires it.

**Companies that help run the Service.** These receive data whenever the Service is used:

${processorList('always')}

**Services your organization turns on.** These receive data only after an admin of your organization sets them up:

${processorList('optional')}

Each of these companies handles data under its own published terms. The list above is complete as of the date at the top of this Policy, and we will update this Policy when it changes.

Three more things help keep the Service running, and none of them is sent customer content:

* **GitHub** holds our source code and runs our automated checks. It also holds a credential for the database, which it uses only to check which database changes have been applied. A scheduled job on GitHub confirms that our monitoring checks are still running.
* **An outside scheduler** starts our monitoring checks every few minutes. It holds a shared secret that lets it start them. It receives back only totals for the whole Service.
* **Our own error reports.** When a part of the Service itself fails, we send a report to a private Discord channel that only we read. This happens whatever your organization has set up. A report holds the name of the event and a short technical reason. A report about a paid plan that we had to cancel ourselves, or could not cancel, also holds Stripe's identifier for that subscription, so that we can check it by hand.

**The addresses you monitor.** To check a system, we send requests to the address an admin entered for it. Those addresses are destinations your organization chose. They are not companies that work for us.

**Your organization.** Admins of your organization can see content and activity in their workspace, including tickets, AI conversations, and the audit log.

**Legal recipients.** We disclose information where required by law or legal process, or to protect rights, safety, or the integrity of the Service.

**A successor.** If the Service is transferred in a merger, acquisition, or sale of assets, information moves with it, and this Policy continues to apply until it is amended.

## 5. Cookies and Tracking

**In short:** we use only the cookies needed to keep you signed in.

The Service sets cookies through Clerk to keep you signed in and to protect your session. These are necessary for the Service to work. We do not use advertising cookies, and we do not run analytics or tracking scripts on the Service. If that changes, we will update this Policy first and ask for consent where the law requires it. Stripe sets its own cookies on the checkout and billing pages it runs. Because we do not track you across other sites, there is nothing for a browser's Do Not Track signal to switch off.

## 6. Status Pages

**In short:** a status page is public once your organization turns it on.

A status page is off until an admin turns it on. Once it is on, it is public. Anyone can read it without signing in, and anyone can find out which organizations have turned a status page on, with or without being given the address.

The page shows the organization's name, the names of its monitors, whether each one is up or down, daily uptime for the last 90 days, and when each outage in the last 30 days started and how long it lasted. Older history of the same kind is not shown on the page, but it is public too: daily uptime figures and outage times from before those dates can be read by anyone who asks our database for them. The same public record holds how many checks ran each day and whether each outage is open or closed.

A status page never holds a monitor's address, response times, the raw results of checks, tickets, conversations, documents, inventory, cost figures, or anything about your members. Do not put personal information in a monitor's name.

## 7. Data Retention and Deletion

**In short:** we keep your organization's content for as long as its workspace exists. Some deletion is automatic, and the rest is on request.

What the Service does today:

* Raw results of monitor checks are deleted by a scheduled job once they are 30 days old. Daily uptime summaries are kept.
* Admins can delete monitors, help documents, and inventory records in the Service.
* Admins can remove an AI provider key or a cloud connection at any time.
* Tickets, ticket comments, and AI conversations cannot be deleted from inside the Service today. They are kept for the life of the workspace unless you ask us to delete them.
* The audit log cannot be edited, and it cannot be deleted while the organization exists.
* When an organization is deleted, its records in our database are deleted with it. That includes tickets, conversations, documents, inventory, cost figures, stored keys, and the audit log. Two identifiers are kept a little longer so that billing stops cleanly: the organization's account identifier, for 30 days, and Stripe's identifier for a paid plan we still have to cancel, until 30 days after it is canceled.
* If you leave an organization, your membership record is removed. Content you submitted, such as tickets, stays with the organization.

There is no export or download tool in the Service yet. To ask for a copy of your information, or to ask us to delete it, write to us at islamelsayed02@gmail.com. If the content belongs to an organization, we will work with that organization's admin, because the organization controls its workspace.

Backups that we make for recovery can hold deleted content until the backup itself is deleted. Clerk and Stripe keep the records they hold under their own retention rules, and that includes Stripe's payment records. Our record of when an admin accepted the Terms of Service is stored with the organization's billing details and is deleted with the organization. We may keep other limited records where the law requires it.

## 8. Security and Breach Notice

**In short:** we use real safeguards and we say plainly what they are. No system is perfectly secure.

We use administrative, technical, and organizational safeguards, including encryption in transit, tenant isolation enforced at the database layer, and encrypted storage of AI provider keys. In more detail:

* Each organization's data is separated in the database by row level security rules tied to the signed in member's organization. Automated tests check that one organization cannot read another's data.
* AI provider keys and cloud client secrets are encrypted with AES 256 GCM before they are stored, using an encryption key that is kept outside the database. A stored key cannot be read back by any user session, including an admin's, and it is never sent to the browser.
* Connections between your browser and the Service, and between the Service and the companies listed in Section 4, use HTTPS.
* Access inside an organization depends on role. Keys, billing, sensitive settings, and the audit log are limited to admins.
* Sensitive actions are written to an audit log that cannot be edited.
* Sign in is handled by Clerk. Talvext never receives or stores your password.
* We run no servers of our own. The physical security of the data centers is handled by our hosting and database providers.

No method of transmission or storage is completely secure, and we cannot guarantee absolute security.

**If there is a breach.** If we learn that someone has accessed or acquired personal information without authorization, we will investigate. We will notify the people and organizations affected, and the state bodies the law names, as required by applicable law. Where the information belongs to an organization that uses the Service, we will tell that organization promptly so that it can meet its own duties. For New York residents the governing law is New York General Business Law sections 899–aa and 899–bb (the SHIELD Act). As of the date of this Policy, that law requires notice in the most expedient time possible and without unreasonable delay, and no later than thirty days after the breach is discovered, unless a law enforcement agency determines that notice would impede a criminal investigation.

## 9. Your Rights and Choices

**In short:** you can ask us for a copy, a correction, or deletion. If your organization controls the data, we will involve its admin.

Depending on where you live, you may have rights to access, correct, delete, or receive a copy of your personal information, and to object to or restrict certain processing. You can exercise these rights by contacting us at islamelsayed02@gmail.com. If you are a member of an organization, we may direct your request to that organization, since it controls its workspace. We will not discriminate against you for exercising your rights.

You can update your name, email address, and profile image in your account settings. Alert emails go to the address your organization's admin chose, and that admin can change it or turn the emails off.

The Service is offered from the United States to organizations. If you are in the European Economic Area or the United Kingdom, we handle an organization's content on that organization's behalf, and you may also lodge a complaint with your supervisory authority.

## 10. International Transfers

**In short:** your information is handled in the United States.

We are based in the United States and process data in the United States. Our database is hosted in the United States. The companies listed in Section 4 may process data in other countries under their own terms. If you access the Service from elsewhere, you understand that your information is transferred to and processed in the United States, where privacy laws may differ from those of your jurisdiction.

## 11. Children and Schools

**In short:** accounts are for adults at work. The Service is not for children and not for student records.

The Service is intended for business use by adults. We do not knowingly collect personal information from anyone under 18. If you believe a minor has provided us information, contact us and we will delete it. The Service is not directed to children under 13.

Schools can use the Service to run their IT operations: checking systems, handling staff IT requests, and tracking equipment. Accounts are for school staff, not for students. The Service is not built to hold student education records, and our Terms of Service ask schools not to put student names or other student information into tickets, conversations, documents, or any other field.

Our standard terms are not a data privacy agreement under New York Education Law section 2–d, and they do not include the Parents' Bill of Rights supplement that goes with one. We do not act as a school official under the Family Educational Rights and Privacy Act (FERPA) under our standard terms. A school that needs such an agreement should contact us before using the Service, and should keep student data out of the Service until a written agreement is signed.

## 12. Changes to This Policy

**In short:** if this Policy changes, the dates at the top change, and we tell you about anything material.

We may update this Policy from time to time. Material changes will be announced through the Service or by email, and the date at the top will be updated. Continued use after the effective date constitutes acceptance.

## Contact

Islam Elsayed, doing business as Talvext
islamelsayed02@gmail.com`,
}
