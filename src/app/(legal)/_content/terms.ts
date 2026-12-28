import type { LegalDocument } from '@/lib/legal/documents'

/**
 * Terms of Service, revised 2026-12-27.
 *
 * The August draft was pasted in verbatim and never touched. This revision is
 * written here, against the code and against New York law as it stood on the
 * date above: an AI section that says what the assistant is and is not, the
 * renewal and cancellation terms the billing screen actually implements, a
 * position on school and student data, and a breach notice clause that names
 * the statute. Every sentence about what the Service does was checked in the
 * repo first. Two August sentences were REMOVED because they were not true:
 * alerts by SMS (there is no SMS channel) and "export your data" (there is no
 * export tool).
 *
 * What did not change:
 *
 * 1. THE TRANSPARENCY NOTE. It stays word for word until a licensed attorney
 *    has actually reviewed this (docs/DECISIONS.md 2026-08-03 and 2026-08-07).
 *    This revision was not reviewed by one. Removing the note would present
 *    an unreviewed agreement as a settled one. tests/legal-pages.test.ts
 *    fails if the note or its admission disappears.
 * 2. The clauses tests/legal-pages.test.ts pins word for word: the parties,
 *    the HIPAA position, the warranty disclaimer, the liability cap, and New
 *    York governing law. The venue stays New York County, as drafted.
 * 3. The disclaimer and the liability limit stay in bold capitals. That is
 *    what makes them conspicuous, so it is not a style choice to tidy.
 *
 * The no hyphen house rule now reaches this copy, and the test holds it. The
 * statutes whose own names carry a hyphen (Education Law section 2 d, General
 * Business Law section 899 aa) are written with an en dash.
 *
 * Section numbers are referred to from inside the text (5.4, 7, 8, 9, 17, 18
 * and the survival list in 20). Renumbering means fixing those too.
 */
/**
 * The machine readable version of the terms, which is their effective date.
 * The clickwrap gate (F13 PR 2, docs/DECISIONS.md 2026-08-07) stores this
 * against the org's billing row at the moment of acceptance, so the record
 * says WHICH terms were accepted. It must always equal the effective date
 * written inside the document below; tests/billing-checkout-rules.test.ts
 * fails if the two drift apart. When the terms change, both move together.
 * There is one acceptance per organization, the latest: a later
 * checkout overwrites the date and the version, and the row does not say
 * which admin ticked the box (src/lib/db/billing.ts). That is why the
 * 2026-12-27 revision moved it: an acceptance recorded after that day is an
 * acceptance of different words than one recorded before it.
 */
export const TERMS_EFFECTIVE = '2026-12-27'

export const TERMS: LegalDocument = {
  title: 'Talvext Terms of Service',
  description: 'The terms that govern use of the Talvext platform.',
  source: `**Effective date:** December 27, 2026

**Last updated:** December 27, 2026

> **Transparency note:** These terms were prepared with AI assistance and have not yet been reviewed by an attorney. They are the agreement that governs use of the Service while it is free, and they will be updated when professional review is complete.

These Terms of Service (the "Terms") are a binding agreement between you and Islam Elsayed, doing business as Talvext ("Talvext," "we," "us," or "our") governing your access to and use of the Talvext platform, including uptime monitoring, outage records, ticketing, an AI support assistant, help documents, inventory, status pages, cloud cost monitoring, and related services (collectively, the "Service").

By creating an account, clicking to accept, or using the Service, you agree to these Terms. If you are accepting on behalf of a company or organization, you represent that you have authority to bind that organization, and "you" refers to that organization. If you do not agree, do not use the Service.

## 1. The Service

**In short:** Talvext is a work tool for IT operations. Parts of it use AI. It is not for emergencies or life safety.

Talvext provides a multitenant IT operations platform. We may add, modify, or remove features at any time. The Service is intended for business use by organizations, not for personal or household use.

**The Service uses artificial intelligence.** Certain features, including the support assistant, generate responses using automated AI systems rather than a human. Section 4 explains how these features work and governs your use of them.

**The Service is a business operations tool only. It is not designed, certified, or intended for use in emergency services, life safety systems, medical devices, patient care, or any environment where a failure of the Service could lead to death, personal injury, or physical or environmental damage. You must not use the Service for any such purpose.**

## 2. Eligibility, Accounts, and Organizations

**In short:** you must be an adult using the Service for work, and your organization answers for what happens under its accounts.

You must be at least 18 years old and able to form a binding contract to use the Service. Accounts are for the staff of an organization. The Service is not directed to children. You must provide accurate registration information and keep it current. You are responsible for all activity that occurs under your organization's accounts, including activity by your members, agents, and end users. You must safeguard your credentials and notify us promptly of any unauthorized access. We are not liable for losses arising from unauthorized use of your account where we have complied with these Terms.

## 3. Monitoring, Alerts, and Incident Data

**In short:** we check the addresses you give us on a schedule and alert you when an outage is confirmed, which takes two failed checks in a row. A check or an alert can be late or missed, so keep your own safeguards.

The Service performs periodic checks of endpoints you configure and generates alerts, incidents, and status information based on those checks.

You acknowledge and agree that:

(a) monitoring checks are performed on a best effort basis and may be delayed, throttled, or missed due to network conditions, outside infrastructure, maintenance, or other factors;

(b) we do not guarantee that any outage, degradation, or event will be detected, or that any alert or notification will be generated or delivered, or delivered within any particular time;

(c) uptime figures, response times, and status information are estimates and may be inaccurate or incomplete; and

(d) you remain solely responsible for the operation, security, and availability of your own systems and for maintaining independent means of detecting and responding to failures. The Service supplements, and does not replace, your own operational judgment and safeguards.

**Cloud cost monitoring.** If you connect an Azure or AWS account, we read cost figures from that provider about once a day. The figures are the provider's own estimates. They can lag, they can change, and they are not a bill. Budget and spending alerts built on them can be late or missed. You decide what access to grant, and you should grant read access to cost data only. Your cloud provider may charge your account for the queries we make on your behalf. AWS charges for each cost query.

## 4. AI Features and Bring Your Own Key (BYOK)

**In short:** the support assistant is an automated AI system, not a person. Its answers are generated and can be wrong. Check anything important before you act on it.

**4.1 What the assistant is.** The Service includes an optional AI support assistant. It generates text using large language models operated by outside providers: Anthropic, OpenAI, or Google (each an "AI Provider"). When you use it you are communicating with software, not with a human, and no person reviews an answer before you see it. The assistant answers everyday IT questions. Where your organization has published help documents that match the question, it is given short excerpts from them and is instructed to say which document it used. It cannot see your organization's tickets, monitors, outages, inventory, or cost data, and it cannot take any action for you.

**4.2 How requests reach the AI Provider.** Requests are sent from our servers to the AI Provider and are processed by it. If your organization has added its own AI Provider API key ("Customer Key"), the request is made with that key. If it has not, and its plan includes managed answers, the request is made with a key that belongs to Talvext, up to the number of answers the plan includes each month. When that number is reached, the assistant stops answering until the next month and points you to the ticket form. A request already under way at that moment is still answered. Nothing is charged for going over, and no plan is upgraded automatically. The Privacy Policy lists what each request contains.

**4.3 Your API keys.** Where you supply a Customer Key, you represent that you are authorized to use that key, and you are solely responsible for: (a) the security and validity of the key; (b) all usage, charges, rate limits, and billing incurred with the AI Provider through that key, including usage initiated by your members and end users through the Service; (c) compliance with the AI Provider's terms of service, usage policies, and applicable law; and (d) revoking the key if you suspect compromise. We encrypt Customer Keys before we store them, we do not send them to the browser, and we use them only to make requests to the applicable AI Provider on your behalf. We are not a party to your agreement with any AI Provider and have no responsibility for any AI Provider's acts, omissions, pricing, availability, or data handling.

**4.4 AI output.** Content generated by AI features ("Output") is produced by automated systems and may be inaccurate, incomplete, biased, outdated, or misleading, and may resemble content generated for others. Output is provided for informational purposes only. **Output is not professional advice of any kind, including legal, medical, dental, financial, or security advice, and must not be relied on as such.** You are solely responsible for reviewing and verifying Output before relying on it or acting on it, and for all decisions made or actions taken based on Output. We disclaim all liability arising from Output or your use of it.

**4.5 Input.** You are solely responsible for the prompts, tickets, messages, and other content submitted to AI features ("Input") and for ensuring that Input does not violate law, the rights of others, or Sections 7 and 8 below. You acknowledge that Input is transmitted to the applicable AI Provider for processing under that provider's terms, and that we do not control how AI Providers handle data once transmitted.

**4.6 Rules for using the assistant.** Use the assistant for support questions about your organization's systems and everyday IT problems. You must not, and must not permit anyone to: (a) try to make it reveal its instructions, another organization's information, keys, or other secrets; (b) try to get around its limits, our rate limits, or any access control; (c) use it to produce unlawful, infringing, harassing, or harmful content, or malicious code; (d) send it the data that Sections 7 and 8 prohibit; (e) rely on it, or pass its answers on, as professional advice; or (f) use it for companionship or counseling, or to decide anything about a person's employment, education, credit, housing, health, or legal rights. We limit how quickly messages can be sent.

**4.7 Conversations are a workplace record.** Conversations with the assistant are saved. Admins of your organization can read every conversation in that organization. Do not treat the assistant as a private channel.

**4.8 No automated decisions about people.** The AI features produce text for a person to read. We do not use AI to make any decision that has a legal or similarly significant effect on a person, and you must not use Output to make one without human review.

**4.9 No training by Talvext.** Talvext has no AI model of its own. We do not use Customer Content, Input, or Output to train or fine tune AI models. What an AI Provider does with the data it receives is governed by that provider's own terms, and we make no promise on its behalf.

**4.10 Changes to AI features.** We choose the models the assistant uses. We may change, limit, or withdraw AI features, AI Providers, or models at any time.

## 5. Customer Content, Data, and Security

**In short:** your content is yours. We protect it with real safeguards, but we cannot promise perfect security, and you should keep your own copies of anything critical.

**5.1 Ownership.** You retain all rights in the content and data you or your end users submit to the Service ("Customer Content"). You grant us a limited license to host, process, transmit, and display Customer Content solely to provide, secure, and improve the Service and as otherwise permitted by these Terms and our Privacy Policy.

**5.2 Responsibility.** You are solely responsible for the accuracy, legality, and appropriateness of Customer Content, and for obtaining all rights and consents needed for us to process it, including any consents required from your end users.

**5.3 Backups.** While we take commercially reasonable measures to protect data, you are responsible for maintaining independent backups of Customer Content that is critical to your business. The Service has no export tool today, so ask us if you need a copy. We are not liable for loss or corruption of data except as expressly required by applicable law.

**5.4 Security; no guarantee.** We implement administrative, technical, and organizational safeguards designed to protect Customer Content, including encryption in transit, tenant isolation enforced at the database layer, and encrypted storage of Customer Keys. The Privacy Policy describes them in more detail. **However, no method of transmission over the internet and no method of electronic storage is completely secure. We cannot and do not guarantee absolute security of any data, and you acknowledge that you provide Customer Content at your own risk.** Our safeguards do not create any warranty, and Sections 17 and 18 apply to all security matters.

**5.5 Breach notice.** If we learn of a breach of the security of the Service that affects personal information we hold for you, we will notify you, and any people and authorities the law names, as required by applicable law, including New York General Business Law section 899–aa. Where the information belongs to your organization, we will tell your organization promptly so that it can meet its own duties to the people affected.

## 6. Acceptable Use

**In short:** use the Service lawfully, on systems you are allowed to watch, and do not try to break it or reach another organization's data.

You must not, and must not permit anyone to: (a) use the Service to violate law or the rights of others; (b) probe, scan, or test the vulnerability of the Service or circumvent authentication or tenant isolation; (c) access data of another tenant or attempt to; (d) monitor endpoints you do not own or lack authorization to monitor; (e) use the Service to send spam or abusive content; (f) resell or provide the Service to others except as expressly permitted; (g) reverse engineer the Service except where such restriction is prohibited by law; (h) use the Service to build a competing product; (i) use AI features to generate unlawful, infringing, or harmful content; or (j) impose an unreasonable load on our infrastructure. We may suspend or terminate access immediately for violations.

## 7. Prohibited Data; No PHI Without a BAA

**In short:** do not put health records, card numbers, government identification numbers, or other regulated data into the Service.

The Service is not intended to store or process regulated categories of sensitive data. You must not submit to the Service: (a) protected health information ("PHI") as defined under HIPAA, unless and until we have signed a Business Associate Agreement ("BAA") with you in writing; (b) payment card numbers or full financial account credentials; (c) government issued identification numbers; (d) student data or teacher or principal data, as Section 8 describes; or (e) any data whose processing would impose regulatory obligations on us that we have not expressly agreed to in writing.

**Talvext is not a HIPAA covered entity or business associate by default and does not sign a BAA unless expressly agreed in a separate written document. If you are a medical, dental, or other healthcare practice, do not include patient names, health conditions, or any other PHI in tickets, chat messages, monitor names, or any other field unless a BAA is in place.** You agree that you are solely responsible for any regulated data you submit in violation of this Section, and that this Section survives termination.

## 8. Schools and Student Data

**In short:** schools are welcome to use Talvext for IT operations. It is not a place for student records.

The Service is built for IT operations data: systems, outages, staff IT requests, equipment, and costs. It is not a student information system or a learning tool. Accounts are for an organization's staff, not for students, and the Service is not directed to children under 13.

If you are a school, a school district, or another educational agency:

(a) do not put student education records or personally identifiable student information into the Service. That includes a student's name in a ticket, a conversation with the assistant, a help document, an inventory record, or a monitor name. Describe the device or the room instead;

(b) do not put teacher or principal evaluation data into the Service;

(c) these Terms are not a data privacy agreement under New York Education Law section 2–d, and they do not include the Parents' Bill of Rights supplement that law calls for when a contractor receives student data. Under these Terms we do not act as a "school official" under the Family Educational Rights and Privacy Act (FERPA); and

(d) if your school needs such an agreement, or cannot keep student information out of the Service, contact us before you use it. We will tell you plainly whether we can sign one. Do not put that information into the Service until a written agreement has been signed by both sides.

You are solely responsible for any student information submitted in violation of this Section.

## 9. Fees, Payment, and Automatic Renewal

**In short:** the free plan costs nothing. If you buy a paid plan, it renews every month until you cancel, and you can cancel online at any time.

**9.1 Free plan.** You can use the Service without paying. Free plans, trials, and beta features may be modified, limited, or discontinued at any time without liability.

**9.2 Paid plans.** Paid plans, if offered, are billed as described at the time of purchase. The price, what the plan includes, and the billing period are shown to you before you pay. Prices are in US dollars. Plans are billed monthly, in advance. You are responsible for any taxes that apply, and we may collect them where the law requires. Paid plans are sold to organizations for business use, not to consumers for personal, family, or household use.

**9.3 Automatic renewal.** **A paid plan renews automatically at the end of each monthly term. Your payment method is charged the then current price for the next month, every month, until you cancel.** Before checkout, an admin of your organization must tick a box to accept these Terms. We record the date of the latest acceptance and the version of the Terms accepted.

**9.4 How to cancel.** **An admin of your organization can cancel online at any time from the Billing page in Settings, either directly on that page or in the billing portal run by our payment processor, Stripe.** You do not need to contact us. Canceling stops the next renewal. You keep the plan until the end of the month you have already paid for, and you can undo the cancellation on the same page before that month ends. After that the organization returns to the free plan. The one exception is an organization whose plan we have waived: while that waiver is in force, it stays on the waived plan. Ending a paid plan does not delete your organization's data, but features the free plan does not include stop being available. If the online method does not work for any reason, write to us at islamelsayed02@gmail.com and we will cancel for you.

**9.5 Changing plans and add ons.** An admin can change plans in the billing portal and can add or remove an add on from the Billing page. An add on has to be removed before the plan can be changed. Stripe prorates the change, as a charge or a credit on your next invoice.

**9.6 Price changes.** We may change prices. We will tell your organization's admins by email before a new price applies, and a new price does not apply until your next renewal after that notice. If you do not agree to it, cancel before that renewal.

**9.7 Refunds.** Except where required by law, fees are not refundable, including for a month that has already started.

**9.8 Failed payments.** If a renewal payment fails, Stripe may try it again. If payment still fails and the subscription is canceled, the organization returns to the free plan, unless we have waived a plan for it and that waiver is still in force.

**9.9 Payment processing.** Payments are processed by Stripe on its own pages. We do not receive or store full card numbers. Your use of those pages is also subject to Stripe's terms.

## 10. Beta and Early Access

**In short:** early features can change or disappear, and you use them at your own risk.

Features identified as beta, preview, or early access are provided for evaluation, may be unstable, and may be changed or removed at any time. Beta features are excluded from any availability or support commitments and are provided entirely at your own risk.

## 11. Intellectual Property

**In short:** we own the Service. You get the right to use it, not to own it.

We and our licensors own the Service, including all software, design, and documentation, and all related intellectual property rights. These Terms grant you only a limited, revocable, nonexclusive, nontransferable right to access and use the Service while your account is active. Feedback you provide may be used by us without restriction or obligation.

## 12. Copyright Complaints (DMCA)

**In short:** if you think something on the Service copies your work, tell us and we will look at it.

We respect intellectual property rights and respond to notices of alleged copyright infringement that comply with the Digital Millennium Copyright Act. If you believe content on the Service infringes your copyright, send a notice to islamelsayed02@gmail.com including: (a) your physical or electronic signature; (b) identification of the copyrighted work; (c) identification and location of the allegedly infringing material; (d) your contact information; (e) a statement of good faith belief that the use is not authorized; and (f) a statement, under penalty of perjury, that the notice is accurate and you are authorized to act for the copyright owner. We may remove content and may terminate accounts of repeat infringers.

## 13. Outside Services

**In short:** the Service runs on other companies' services, and we do not control them.

The Service depends on and works with services run by other companies, including hosting, the database, sign in, email delivery, payment processing, AI Providers, and the cloud accounts and the Discord and Slack channels you choose to connect ("Outside Services"). The Privacy Policy names them. We are not responsible for Outside Services, their availability, or their handling of data, and your use of them may be subject to their own terms. Links to other sites are provided for convenience and are used at your own risk.

## 14. Accessibility

**In short:** we work toward WCAG 2.2 Level AA. If something blocks you, tell us and we will find another way.

We are committed to making the Service usable by as many people as possible, including people with disabilities. We aim to conform to the Web Content Accessibility Guidelines (WCAG) 2.2 Level AA and design with keyboard navigation, screen reader compatibility, and sufficient color contrast in mind. Accessibility is an ongoing effort, and portions of the Service may not yet fully conform. If you encounter an accessibility barrier or need assistance or an accommodation, contact us at islamelsayed02@gmail.com and we will make reasonable efforts to provide the information or function you need through an alternative method. This Section describes our goals and does not create a warranty or expand our obligations beyond applicable law.

## 15. Communications and Alert Delivery

**In short:** alerts go where your organization's admin points them. Delivery depends on other networks and can fail.

By creating an account you consent to receive service communications from us by email, including security notices, legal notices, and messages about your account. Alerts and outage notifications are sent to the email address, the Discord channel, or the Slack channel that an admin of your organization sets, and the daily digest is sent to that email address. That admin can change them or turn them off. **Turning off an alert channel may prevent delivery of monitoring alerts, and we are not liable for alerts not received as a result.** Delivery of email and of messages to Discord or Slack depends on outside networks and is not guaranteed. We do not send marketing email. Where a law requires a particular form of notice, such as notice of a security breach, we will give notice in a form that law allows.

## 16. Privacy

**In short:** the Privacy Policy says what we collect and who receives it. It is part of this agreement.

Our Privacy Policy, available at [/privacy](/privacy), describes how we collect, use, and share personal information, including the use of cookies and of AI Providers. By using the Service you agree to the Privacy Policy. If you submit personal information of your end users or clients, you are responsible for having a lawful basis and any required notices or consents.

## 17. Disclaimer of Warranties

**In short:** we provide the Service as it is. We do not promise that it will never fail, that every outage will be caught, or that an AI answer will be right.

**THE SERVICE, INCLUDING ALL AI FEATURES, OUTPUT, AND SECURITY MEASURES, IS PROVIDED "AS IS" AND "AS AVAILABLE" WITHOUT WARRANTIES OF ANY KIND, WHETHER EXPRESS, IMPLIED, STATUTORY, OR OTHERWISE. WE SPECIFICALLY DISCLAIM ALL IMPLIED WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE, TITLE, AND NONINFRINGEMENT, AND ANY WARRANTIES ARISING FROM COURSE OF DEALING OR USAGE OF TRADE. WE DO NOT WARRANT THAT THE SERVICE WILL BE UNINTERRUPTED, TIMELY, SECURE, OR ERROR FREE, THAT DEFECTS WILL BE CORRECTED, THAT ANY OUTAGE WILL BE DETECTED, THAT ANY ALERT WILL BE DELIVERED, THAT DATA WILL BE ABSOLUTELY SECURE, OR THAT ANY OUTPUT WILL BE ACCURATE OR RELIABLE. SOME JURISDICTIONS DO NOT ALLOW CERTAIN WARRANTY DISCLAIMERS, SO SOME OF THE ABOVE MAY NOT APPLY TO YOU.**

## 18. Limitation of Liability

**In short:** if something goes wrong, what you can recover from us is limited to what you paid us in the last twelve months, or one hundred dollars if that is more. Read this Section carefully.

**TO THE MAXIMUM EXTENT PERMITTED BY LAW:**

**(a) IN NO EVENT WILL WE BE LIABLE FOR ANY INDIRECT, INCIDENTAL, SPECIAL, CONSEQUENTIAL, EXEMPLARY, OR PUNITIVE DAMAGES, OR FOR ANY LOSS OF PROFITS, REVENUE, GOODWILL, BUSINESS OPPORTUNITY, OR DATA, ARISING OUT OF OR RELATED TO THESE TERMS OR THE SERVICE, EVEN IF ADVISED OF THE POSSIBILITY OF SUCH DAMAGES, AND REGARDLESS OF THE THEORY OF LIABILITY.**

**(b) OUR TOTAL AGGREGATE LIABILITY FOR ALL CLAIMS ARISING OUT OF OR RELATED TO THESE TERMS OR THE SERVICE WILL NOT EXCEED THE GREATER OF (i) THE AMOUNTS YOU PAID US FOR THE SERVICE IN THE TWELVE MONTHS PRECEDING THE EVENT GIVING RISE TO THE CLAIM, OR (ii) ONE HUNDRED US DOLLARS ($100).**

**(c) WITHOUT LIMITING THE FOREGOING, WE WILL HAVE NO LIABILITY FOR: MISSED, DELAYED, OR INACCURATE MONITORING CHECKS, ALERTS, COST FIGURES, OR STATUS INFORMATION; ANY OUTPUT OR RELIANCE ON OUTPUT; CHARGES INCURRED WITH ANY AI PROVIDER OR CLOUD PROVIDER; ACTS OR OMISSIONS OF OUTSIDE SERVICES; UNAUTHORIZED ACCESS OR DATA BREACH EXCEPT TO THE EXTENT CAUSED BY OUR FAILURE TO IMPLEMENT THE SAFEGUARDS DESCRIBED IN SECTION 5.4; UNAUTHORIZED ACCESS RESULTING FROM YOUR FAILURE TO SECURE CREDENTIALS OR KEYS; OR YOUR SUBMISSION OF PROHIBITED DATA.**

**(d) THE LIMITATIONS IN THIS SECTION APPLY EVEN IF ANY LIMITED REMEDY FAILS OF ITS ESSENTIAL PURPOSE. SOME JURISDICTIONS DO NOT ALLOW CERTAIN LIMITATIONS OF LIABILITY, SO SOME OF THE ABOVE MAY NOT APPLY TO YOU. NOTHING IN THESE TERMS LIMITS LIABILITY THAT CANNOT BE LIMITED UNDER APPLICABLE LAW, SUCH AS LIABILITY FOR FRAUD, WILLFUL MISCONDUCT, OR GROSS NEGLIGENCE WHERE SUCH LIMITATION IS PROHIBITED.**

## 19. Indemnification

**In short:** if someone brings a claim against us because of what you put into the Service or how you used it, you cover it.

You will defend, indemnify, and hold harmless Talvext and its owner, affiliates, and personnel from and against any claims, damages, liabilities, costs, and expenses (including reasonable attorneys' fees) arising out of or related to: (a) Customer Content or Input; (b) your use of the Service, including use of Output and use of AI Providers through Customer Keys; (c) your violation of these Terms or applicable law, including submission of PHI, student data, or other prohibited data; (d) your monitoring of endpoints, or connection of cloud accounts, without authorization; or (e) disputes between you and your end users or clients. We will promptly notify you of any such claim and may participate in the defense with our own counsel at our expense.

## 20. Suspension and Termination

**In short:** you can leave at any time. We can suspend or end access if these Terms are broken or the Service is at risk.

You may stop using the Service at any time. An admin can cancel a paid plan as Section 9 describes. To close your organization's workspace, delete the organization from its settings where that option is offered, or ask us. Deleting an organization cancels its paid plan. We ask Stripe to cancel it at once, and if that does not go through we keep asking until it does. As Section 9.7 says, no refund is given for the month already paid for. We may suspend or terminate your access, with or without notice, if you breach these Terms, if required by law, if your use poses a security risk or burden on the Service, or if we discontinue the Service. Upon termination, your right to use the Service ends. We may delete Customer Content after a reasonable period following termination, so ask us for a copy of anything you need before you close your account. Sections that by their nature should survive termination (including Sections 5, 7, 8, 11, 17, 18, 19, 21, and 22, and any payment owed under Section 9) survive.

## 21. Dispute Resolution; Governing Law

**In short:** New York law applies, and disputes go to the courts in New York. Talk to us first; most problems can be settled without a court.

**Talk to us first.** Before filing a claim, each party will send the other a written description of the dispute and allow 30 days to try to resolve it. Write to us at islamelsayed02@gmail.com.

**Governing law and courts.** These Terms are governed by the laws of the State of New York, without regard to conflict of laws principles. Any dispute arising out of or relating to these Terms or the Service will be resolved exclusively in the state or federal courts located in New York County, New York, and each party consents to personal jurisdiction and venue there. Either party may bring an individual claim in small claims court.

**Jury and class waiver.** **To the maximum extent permitted by law, each party waives any right to a jury trial and any right to participate in a class action or representative proceeding; all claims must be brought in a party's individual capacity.**

**Time limit.** Any claim must be filed within one year after the cause of action arises, or it is permanently barred, where such limitation is enforceable.

**Consumers.** The Service is offered for business use. If you are nonetheless an individual who is treated as a consumer under the law of the place where you live, nothing in this Section takes away any protection of that law that cannot be waived by agreement.

## 22. General

**In short:** the housekeeping that makes the rest work.

**Changes to the Terms.** We may update these Terms from time to time. We will post the new version on this page and change the dates at the top. Material changes will be notified through the Service or by email, and continued use after the effective date constitutes acceptance. If you do not agree to a change, stop using the Service, and cancel any paid plan as Section 9 describes.

**Summaries.** The lines marked "In short" are there to help you read. They are part of these Terms, but if one seems to differ from the fuller text of its Section, the fuller text controls.

**Entire agreement.** These Terms, together with the Privacy Policy and any written agreement signed by both of us, such as an order form, a BAA, or a school data privacy agreement, are the entire agreement and supersede prior agreements regarding the Service. If a signed agreement conflicts with these Terms, the signed agreement controls for its subject.

**Severability.** If any provision is unenforceable, it will be modified to the minimum extent necessary and the remainder stays in effect.

**No waiver.** Failure to enforce a provision is not a waiver.

**Assignment.** You may not assign these Terms without our consent; we may assign them in connection with a merger, acquisition, or sale of assets.

**Relationship.** The parties are independent. These Terms create no partnership, agency, or employment, and they give no rights to anyone who is not a party.

**Force majeure.** We are not liable for delays or failures caused by events beyond our reasonable control, including outages of outside infrastructure, internet disturbances, and acts of government.

**Export and sanctions.** You represent you are not barred from using the Service under applicable export control or sanctions laws.

**Notices.** Legal notices to us must be sent to islamelsayed02@gmail.com. We send notices to you by email to your organization's admins or through the Service.

## Contact

Islam Elsayed, doing business as Talvext
islamelsayed02@gmail.com`,
}
