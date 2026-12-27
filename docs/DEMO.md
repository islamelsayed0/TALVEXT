# Talvext demo

A ten minute walk through of the live app at https://talvext.com. Each step says what to do and what it shows.

The pictures of each screen are in [reports/signed-in-screens](reports/signed-in-screens/README.md). The reasons behind what you see are in [WRITEUP.md](WRITEUP.md).

## The one timing fact

A single failed check never opens an outage. The first failure is noted, and the next sweep checks again. The sweep runs every five minutes, so an outage opens **five to ten minutes** after a system really goes down.

That does not fit inside a ten minute demo if the clock starts when people sit down. So break one system about eight minutes before you start, and say that you did. The wait is the design: one dropped request should not page anyone.

## Set up once

| Need | How |
|---|---|
| A demo organization | Create it in the app the normal way. Never insert an `organizations` row by hand. See [RUNBOOK.md](RUNBOOK.md), section 2 |
| An AI provider key | Settings, AI providers. Add a key for Anthropic, OpenAI or Google. Without one the assistant cannot answer, unless the plan includes managed answers and the platform key is set |
| Two published documents | Documents, New document. One of them should plainly answer the question you plan to ask. Leave the audience tags empty so every member can read it |
| Alerts | Settings, Notifications. Set an inbox and a Discord webhook you can show on screen. Press Send a test and confirm both arrive |
| A system you can break | See below |
| Some history | A few weeks of checks make the recent checks strip and the uptime numbers worth showing |

The free plan allows two systems. Keep one slot free for the system you add in step 3, or use an organization on a larger plan.

### A system you can break

Talvext refuses to check private and internal addresses. You cannot point it at localhost, an address on your own network, or a tunnel to your laptop. It must be a real public address.

The simplest choice is a small static page on a Vercel project you own. Turn deployment protection on to break it. It then answers 401 at once, and one click undoes it. Anything that is not an answer in the 200 range within ten seconds counts as down.

Do not edit a system's address to point at something already broken. The screens look the same, but you changed the question and did not break the answer.

## On the day

| When | Do this |
|---|---|
| 15 minutes before | Open https://talvext.com/api/ops/heartbeat. It must answer 200. A 503 means the sweep is stale and nothing below will work. See [RUNBOOK.md](RUNBOOK.md), section 1 |
| 12 minutes before | Sign in from the home page. Check the dashboard sentence, then press Ask Talvext and ask one throwaway question |
| 8 minutes before | Break the system. Note the time |
| 5 minutes before | Open your tabs: the dashboard, the broken address, your inbox, your Discord channel, and one private window for the status page |
| 1 minute before | Systems should show the broken one as Down. If it still says Up, the first sweep has not landed. Wait for it |

## The walk through

### 1. One organization at a time (about 45 seconds)

**Do.** Sign in. Open the organization switcher in the menu.

**What it shows.** Everything on screen belongs to one organization. The separation is row level security in Postgres, not a filter in application code. There is no personal workspace in the switcher, because a session with no organization would match no rows and look like an empty account.

### 2. The dashboard (about 1 minute)

**Do.** Read the sentence under the greeting. Point at the row of counts, then the list titled Needs your attention, then the Systems section with its strip of recent checks.

**What it shows.** The sentence answers one question: is anything wrong. It is built from counts, and it says "up" only for systems that are up. If the sweep had stopped, the sentence would say the numbers are stale. It would not report health from data that had stopped updating. In the strip, a solid mark is a check that answered and a hollow mark is one that failed, so it does not depend on color.

### 3. Add a system, then break one (about 1 minute)

**Do.** Systems, Add a system. Give it a name people will know and paste the address. Leave the interval at five minutes, which is the shortest. Save. Then, in the tab with the address open, turn on deployment protection and reload so people see it fail.

**What it shows.** A new system is checked once right after it is saved, so Pending lasts a moment. Say plainly that the system you broke for the demo is another one, eight minutes ago, because an outage needs two failed checks in a row.

### 4. Documents and the assistant (about 2 minutes)

**Do.** Open Documents and open a folder. Then press Ask Talvext, the button that floats in the corner of every signed in screen, and ask the question your document answers. Point at the line under the reply that says From your documents, and open the document it names.

**What it shows.** The assistant answers from the organization's own documents and shows which one it used. The search for those documents runs as the person asking, so the database has already removed anything they could not open. A document limited to tagged members is never quoted to anyone else. The key in use is the organization's own, stored encrypted.

Replies are not streamed, so a long one arrives all at once.

### 5. The outage (about 2 minutes)

**Do.** Open Outages. The one you set up should be open. Open it and read What happened. Show the email and the Discord message. Then press Open a ticket about this, and on the ticket press Take ticket.

**What it shows.** The outage opened by itself and is dated from the first failed check, not from the moment it was confirmed. Outage alerts are on every plan. The ticket is linked to the outage, and it now says who has it. Two people pressing Take ticket at once cannot both win, because the database decides in one statement.

### 6. The public status page (about 1 minute)

**Do.** Settings, Status page. Turn it on and save. Copy the address into a private window.

**What it shows.** This is what a customer sees with no sign in. That window is an anonymous database session. It can read a few named columns for organizations that turned their page on, and no others. The open outage from step 5 is already on the page.

### 7. The audit log (about 45 seconds)

**Do.** Settings, Audit.

**What it shows.** The status page change from step 6 is at the top, and the ticket you took is below it. The log covers role and tag changes, AI key changes, status page and notification settings, documents, inventory, deleted systems, paused alerts, cloud connections, and ticket status and ownership. It does not hold outages, which have their own timeline, or anything a person wrote. It is append only. A database trigger refuses every update and delete, including from the service role.

### 8. Usage and billing (about 45 seconds)

**Do.** Settings, Usage. Then Settings, Billing.

**What it shows.** Usage counts messages, tokens, checks and seats. It only displays. Billing shows the plan and its limits. Everything in this repository runs against Stripe test mode, so no real money moves.

### Optional. Cloud costs

Open Cloud costs only if a real subscription or account is connected. The feature is part of the Business plan, and it has not yet been run against a live Azure subscription or AWS account. If it is not connected, say so and show the pictures in [reports/cloud-costs](reports/cloud-costs/README.md).

## Afterwards

1. Turn the broken system back on. Its outage closes on the first good check with no person needed.
2. Delete the system you added in step 3, or it will open an outage later. Deleting it writes an audit row.
3. Turn the status page back off if that organization should not have one. An organization with a public page can have its name and page address listed by anyone.
4. Leave the AI key in place if this is your standing demo organization.

## When it goes wrong

| What you see | What it means | What to do |
|---|---|---|
| The heartbeat answers 503 before you start | The sweep is stale. No system will be checked and no outage will open | Do not start. [RUNBOOK.md](RUNBOOK.md), section 1 |
| A system stays Pending | Its first check did not land and the sweep is not running | Check the heartbeat. Use an outage that already exists |
| The outage never opens | The address is answering in the 200 range. Deployment protection can take a moment, and your browser may show a cached page | Reload the address. If it answers 200, Talvext is right |
| No email arrives | The email settings on the server are missing, the open alert is switched off, or the cooldown held it | Show the Discord message. The two channels are set up separately on purpose |
| The assistant says it needs a key | The organization has no provider key | You cannot fix this live. Skip to step 6 |
| A direct link returns 404 | The live site runs on a Clerk development instance, which answers 404 to a signed out direct link | Start from the home page |

If something breaks that you cannot explain, say so and move on. The decision log records what broke in production before and what was done about it.
