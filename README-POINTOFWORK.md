# POWS — Point of Work Systems · the pointofwork.org site package

**POWS — Point of Work Systems · by GALA Infinity · Totally New Technologies · HANO**

## 1. What this package is

This folder is the **whole Point of Work system as its own website**, ready to
live at **pointofwork.org**. Every page was taken from the live POW system on
TrevorGalactic.com on Dec 5, 2026 (the newest form of each page, including the
Dashboard, the Schedule, the Accountant, and the POW login), and every page was
made domain-free the same way the POW Transfer Package did it: **every link a
page builds — invites, QR menu codes, receipt links — is made from whatever
domain serves the page.** Put these files on pointofwork.org and every link
points at pointofwork.org. Nothing in the pages phones home to the old domain.

What's inside:

- `index.html` — the front door: the POW home ("Build Your Point of Work").
- One file per POW page at the root: `pow.html` serves `/pow`, `pos.html`
  serves `/pos`, `dashboard.html` serves `/dashboard`, and so on.
- `POW/OS.html` — inside the `POW` folder, so it serves `/POW/OS`, the POW OS
  desktop.
- `pointofwork/login.html` — the POW login door at `/pointofwork/login`
  (the same login page as `/login`).
- `layout.html` and `tables.html` are the same page under two doors — keep both.

No build step, no server code, no install. The pages are the program.

## 2. Your hookup steps (in plain words)

1. **Create the hosting project.** Go to [vercel.com](https://vercel.com) and
   sign in. Choose **Add New → Project**, and upload this folder
   (`pointofwork-org-site`) — or drag the folder onto Vercel's deploy page.
   It is a plain static site: no framework, no build command, no settings to
   change. Deploy it.
2. **Add your domains.** In the new project, open **Settings → Domains** and
   add both **pointofwork.org** and **www.pointofwork.org**.
3. **Copy the DNS records Vercel shows you.** Vercel will display the exact
   records to set — normally an **A record for the root domain** and a
   **CNAME record for www**. The exact values come from Vercel at setup time;
   copy them exactly as shown, character for character.
4. **Paste them at your registrar.** Where you bought pointofwork.org, open
   the domain's **DNS settings** and add the two records from Step 3. If the
   registrar shows parked-page or placeholder records for the same names,
   remove those so only Vercel's records stand.
5. **Wait for the green light.** Back in Vercel, the two domains will show as
   valid once the records spread (minutes, sometimes a few hours). Then the
   system is live at **https://pointofwork.org**.

## 3. The database carries over — nothing to move

These pages talk to the **same POW database** the system already uses (the
Supabase project named inside every page). That is deliberate: **every
workplace, every crew member, every order, schedule, and clock record carries
over on its own.** There is nothing to export, import, or rebuild — the day
pointofwork.org goes live, each business signs in and finds its workplace
exactly as it was. (If POW ever wants a database of its own, the swap is a
find-and-replace of the project URL and publishable key in every file — the
Transfer Package's README walks through it.)

## 4. First owner on the new domain

1. Open **pointofwork.org** and go to the POW OS desktop (`/POW/OS`) or the
   Point of Work door (`/pointofwork`).
2. Sign in with the same account you already use for POW — it is the same
   sign-in system and the same database, so owner, manager, employee, and IT
   accounts all work as they are.
3. Owners will find their workplaces waiting. A brand-new business chooses
   **Establish Your Business**, names the workplace, and POW mints its channel
   + join code; the crew joins from `/pointofwork` with that channel and code.

## What POW never does

POW tracks work, never people: no location tracking, no silent camera or
microphone, no watching anyone's device. Cameras and mics open only by their
owner's tap. That law travels with the system, on any domain.

---

*POWS — Point of Work Systems · by GALA Infinity · Totally New Technologies ·
HANO. Built Dec 5, 2026 for the move to pointofwork.org.*
