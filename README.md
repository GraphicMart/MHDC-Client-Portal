# MH Design Co. client portal

A private portal for MH Design Co.: a studio dashboard for managing clients and projects, and a client view where each client sees the progress of their own projects.

- **Hosting:** GitHub Pages (free)
- **Sign-in and database:** Firebase, free Spark plan (Authentication + Cloud Firestore)
- **No build step:** plain HTML, CSS and JavaScript. Edit a file, commit it, and the site updates.

## Pages

| Page | Who it's for | What it does |
|---|---|---|
| `index.html` | Everyone | Sign in with an emailed link or with Google |
| `admin.html` | You (studio admin) | Summary numbers, brand projects (9 stages), jobs with sections, tasks and steps (list, board and by-client views, filters, duplicate job), edit details of jobs, projects, tasks and assets, scheduled time per job, clients |
| `docs.html` | You | Document library (written templates with fill-ins, Copy and Save as PDF; links such as QuickBooks) and onboarding checklist templates |
| `feedback.html` | You | Feedback log: every project's feedback thread, log email/phone/meeting feedback, reply, mark addressed, tag revision rounds, studio-only notes |
| `time.html` | You | Time tracker: start/stop timer (one at a time, also shown with a Stop button in every studio sidebar), add time manually, edit entries, totals by job for a period and client, spreadsheet (CSV) download for invoicing |
| `proof.html` | You and clients | Proof review: pin notes to a spot or mark an area, replies, resolve (studio), versions, zoom; the client approves or sends their notes, which are logged as feedback and trigger the email alert |
| `calendar.html` | You | Week, month and list views of scheduled work time and due dates (assets and jobs), colour-coded by client; click an empty slot or day to schedule, click a block to edit, mark done or delete; filter by client; download upcoming time as a calendar file |
| `clients.html` | You | Every client: contact details, phone (tap to call or text), birthday (month and day), website, social, address, client since, how they found you, private notes, their work and open feedback; upcoming birthdays; search and sort |
| `hubs.html` | You | Brand asset hub per client: logos (preview on light or dark, download links per format), colours (HEX auto-fills RGB; CMYK, Pantone), fonts, files such as guidelines, Drive folder link; private until shared |
| `client.html` | Clients | Their visible brand projects (9-stage tracker) and jobs with asset statuses, plus a feedback thread they can post to, and their brand asset hub once shared; hidden assets and studio-only notes never reach them |
| `setup.html` | You, once | Shows your account ID so you can make yourself the admin |

## One-time setup

### 1. Publish the database security rules
1. Firebase console → **Build → Firestore Database → Rules**.
2. Replace everything there with the contents of [`firestore.rules`](firestore.rules).
3. Click **Publish**.

### 2. Turn on GitHub Pages
1. In this repository on GitHub: **Settings → Pages**.
2. Under **Build and deployment**, set **Source** to **Deploy from a branch**.
3. Choose branch **main**, folder **/ (root)**, then **Save**.
4. After a minute or two the site is live at **https://portal.mhdesignco.ca** (the old `graphicmart.github.io/MHDC-Client-Portal/` address forwards there).

### 3. Approve the website address in Firebase
1. Firebase console → **Build → Authentication → Settings → Authorized domains**.
2. Click **Add domain** and enter `portal.mhdesignco.ca` (keep `graphicmart.github.io` too, so the forwarding address still works).
3. Later, when the portal moves to `portal.mhdesignco.ca`, add that too.

### 4. Make yourself the studio admin
1. Open the live site and sign in with your own email.
2. Go to `setup.html` on the live site and follow the steps it shows.
3. Open `admin.html`: your studio dashboard.

## Security

What protects the portal, and what to keep in place:

| Layer | What it does |
|---|---|
| **Firestore rules** (`firestore.rules`) | The real lock. Only a verified admin account can change data, and only in the right shape. Clients can only read their own visible projects. No one can make themselves an admin from the website. Tested against 145 attack and normal-use cases in the Firebase emulator. |
| **Verified email required** | Accounts made with an unconfirmed email address (for example, someone pretending to be a client) see nothing. |
| **Content Security Policy** | Every page refuses to run scripts from anywhere except this site and Google sign-in. |
| **Safe page building** | Text from the database is always shown as text, never run as code. Links are limited to normal web addresses. |
| **Frame protection** | The portal hides itself if another website tries to embed it. |
| **Spark (free) plan** | No billing account is attached, so misuse can never create a bill. |
| **App Check** | Proves requests come from this website, not a script elsewhere. See "App Check" below. |

Your own accounts are the most important part: keep **2-step verification** on the Google account that owns Firebase, on GitHub, and on the email inbox you sign in with.

## Passwords (optional)

The free plan sends only **5 sign-in link emails a day** for the whole portal. So after signing in with a link, a client can set a password (a card offers it once; a **Password** link in the header stays available). Later sign-ins use **Sign in with a password** on the sign-in page and send no email. **Forgot password?** sends a reset email (separate limit of 150 a day). Google sign-in users aren't offered a password.

Passwords are held by Firebase Authentication, never in the database. Minimum 8 characters; common passwords are refused; Firebase slows and blocks repeated wrong guesses.

**Protection against planted passwords:** Email/Password must be switched on for email links to work, which also lets anyone create a password account through Firebase's public API, even for someone else's address. Such an account can't see anything (the rules require a verified email), but a later email-link sign-in by the real owner would verify it. So after every email-link sign-in, unless the person set their own password through the portal (recorded in `passwordMarkers/{uid}`, which only a verified owner can write), the portal replaces the account's password with a random one. Changing the password also ends any other sessions on that account.

Recommended in Firebase → Authentication → Settings → User actions: keep **Email enumeration protection** on.

## Custom domain

The portal runs at **portal.mhdesignco.ca**. DNS is managed in Wix (Domains → mhdesignco.ca → Manage DNS Records):

| Type | Host | Value | Purpose |
|---|---|---|---|
| CNAME | `portal` | `graphicmart.github.io` | Points the portal address at GitHub Pages |
| TXT | `_github-pages-challenge-GraphicMart` | (code from GitHub) | Proves the domain is ours so no one else can claim it on GitHub |

GitHub Pages: Settings → Pages → Custom domain `portal.mhdesignco.ca`, Enforce HTTPS on. The `CNAME` file in this repo is written by GitHub; don't delete it. Do not remove the verification TXT record.

## Feedback and request email alerts

When a client sends feedback or a request in the portal, a small Google Apps Script in the studio's Google account emails you. It's free and needs no server. (Request emails need version 5 of the script; confirmation, approval and decline emails to clients, and their answers to you, need version 7.)

1. Go to https://script.google.com signed in with the studio Google account → **New project**. Name it `MHDC portal alerts`.
2. Delete what's in the editor and paste all of [`apps-script/feedback-alert.gs`](apps-script/feedback-alert.gs). Click **Save**.
3. In the function menu at the top, choose **authorize** → **Run** → allow the permissions (send email as you, connect to external services). The log should say where alerts will go.
4. **Deploy → New deployment** → gear icon → **Web app**. Execute as: **Me**. Who has access: **Anyone**. **Deploy**, then copy the **Web app URL**.
5. In `js/firebase-init.js`, paste that URL between the quotes of `FEEDBACK_ALERT_URL`, and commit.

"Anyone" is required so the portal can reach the script, but the script only acts on a real, verified portal sign-in, reads the feedback itself using that client's own access, checks they wrote it, sends one email per feedback and at most 10 per client per hour. Emails are plain text, and replying goes to the client.

To change the script later: edit, then **Deploy → Manage deployments → Edit → Version: New version** (the URL stays the same).

## App Check

1. Create a key in Google Cloud → **Security → Fraud Defense (reCAPTCHA)** for the `mhdc-client-portal` project: platform **Web**, domains `portal.mhdesignco.ca` and `graphicmart.github.io`, no checkbox challenge (score based).
2. Firebase → **App Check → Apps** → the web app → **Fraud Defense (formerly reCAPTCHA Enterprise)** → paste the key ID → Save.
3. Paste the same key ID into `RECAPTCHA_SITE_KEY` in `js/firebase-init.js` and commit. (It's public by design; this provider has no secret key.)
4. Watch Firebase → App Check → **APIs → Cloud Firestore** for a day or two. When nearly all requests show as verified, click **Enforce**.

The feedback alert script passes the client page's App Check proof along with its database reads, so alerts keep working when Firestore is enforced. Update the deployed script to the latest `apps-script/feedback-alert.gs` (new version) **before** enforcing.

## Proofs

Upload a PNG, JPG or WebP on any job or brand project (dashboard, **Proofs** section). Images up to about 4 MB and 4000 px are stored exactly as they are; larger ones are resized in your browser to 3000 px and saved as high-quality WebP. Everything lives in the free Firestore database (1 GB on the Spark plan, roughly 500–1,000 proofs); delete old proofs when a job is finished if space ever gets tight (Firebase console → Firestore → Usage).

**Clients without an email yet.** A client's email is optional, so you can add the client and start jobs before you know which address they'll sign in with. Until you add it, the client can't sign in (a blank email matches no sign-in), the Clients page says so, and each of their jobs shows “no client email yet” next to “Client can see this”. Add the email later with **Edit** on the Clients page and every one of their jobs picks it up.

**Projects, jobs, tasks and steps.** The portal uses the studio's own terms: a **client** has **projects**; a project holds **jobs**; a job holds **tasks**; each task has **steps**. A project can be anything from a quick social ad to a full brand (brand projects are a kind of project with the 9 stages). Example: the home show client's project “2027 Spring HomeShow” has jobs like “Social media campaign” and “Merritt show – March 13 & 14”, and each job has tasks like “Newspaper ad”. **Add job** and **Add task** sit beside the project name; each job also has its own **Add task**. Small projects can skip jobs and hold tasks directly. Add task opens a pop-up for the name, type, job, due date, hours and private notes, and by default gives the task the standard steps: Research → Design → Proofing → Revisions → Finalize → Deliver. Click a task’s name to open it: tick steps off, add your own (up to 12) or remove ones you don’t need. Ticking the first step moves the task to In progress and ticking the last marks it Done; “Waiting on client” stays until you change it. Each task has hours **allotted** (hourly) or **quoted** (flat rate), a **Start timer** and a **Schedule** button. Clients see jobs, tasks and each task’s steps (a row of dots with the current step highlighted), never the hours or notes. In the code and database the older names remain: a project is a `projects` document (`kind: 'job'`, or `'brand'`), its jobs are `groups` entries with `section: true`, and tasks are `assets` documents with `steps: [{name, done}]`; hours and notes are studio-only in `jobDetails.specs[taskId]`. Projects made before jobs existed were converted once: old headings that held assets became jobs, and old headings with no assets became tasks, keeping their hours, notes and logged time.

**Auto-scheduling.** Adding a task books its hours (or 1 hour if none are entered) into open work time on the calendar right away: weekdays 10–12 and 1–4 (office hours 9–5 leave 9–10 and 4–5 free for email and admin), at most 2 hours per task per day, never over anything already booked, and skipping BC statutory holidays and Boxing Day. Raising a task’s hours books the extra. Marking a task Done or deleting it takes its future auto-booked blocks off the calendar (past ones stay as a record). Nothing is ever moved on its own: blocks that pass without being ticked done are flagged **Missed** on the calendar for you to move or tick. **Book all** on the calendar’s “Still to schedule” list books every open task, soonest due first, which is how existing and duplicated jobs get scheduled. Duplicating a job doesn’t book anything, since its due dates start blank. Set your hours with **Hours** on the calendar: office hours (when you’re around, shown on the calendar; nothing is auto-booked from them), work days, up to four bookable slots (the focused blocks auto-scheduling fills; tinted on the calendar), the longest block per task per day, and the length given to tasks with no hours. They’re saved studio-only in `settings/studio`; until you save, the defaults in `js/autoplan.js` apply. Changing hours doesn’t move anything already booked. Auto-booked blocks carry `auto: true`.

**Adjusting the day.** Click any block on the calendar to change its date, time or length, or use its quick buttons: 30 min earlier or later, 1 h later, 15 min shorter or longer, or **Next open slot** (moves it to the next free bookable time). **Shift day** (under each date in the week view, beside each day in the list view) moves every unfinished block from a chosen time onward, earlier or later; with the box ticked, anything pushed past your last bookable slot moves to the next open time on a later day.

**The client's page.** The page title has **Request a new job** and **Request a new project** beside it. Below are the client's projects: with more than one, each project folds closed (its heading still shows progress and tags like *New job approved*, *Proof to review* or *Request waiting for approval*); with only one, it stays open. Inside a project, jobs fold too (jobs with every task done start folded), and each job lists its tasks with their steps. Requests have no box of their own: a waiting job request shows faded in its project, and a waiting project request shows as a faded card above the projects. Once approved, the new job or project carries an **Approved** tag for 48 hours, then looks like any other; a declined request stays (faded, with your note) for 7 days. Approving records which job or project it created, so the tag stays even if you rename it (requests approved before this change are matched by name). Under each project, **Feedback** shows only the newest message; *Show earlier messages* opens the rest, and **Send feedback** opens the form.

**Client requests.** Clients ask for work with the buttons at the top of their portal page, **Request a new job** or **Request a new project** (each project also has a **Request a new job for this project** link): a new job in a current project, or a new project, with optional details and a needed-by date. They never add tasks. Requests appear under **Requests to review** on your dashboard, and you get an email. For each you can:
- **Send for confirmation**: choose where it goes, a due date, an optional start date and a note (what's included; price stays in your QuickBooks quote). The client gets an email (alert script version 7) and a **Ready for your OK** card at the top of their page with **Accept** or **Ask for a change** (with a note). You get an email either way. A change request comes back to your list with their note; **Send new dates** to try again. Once they accept, it's set up automatically the next time you open the dashboard. While it waits, it's listed under *Waiting for the client to confirm*, with **Edit and resend**, **Set up now** (if they confirmed by phone or email) and **Decline**.
- **Approve as is**: set it up now with their own needed-by date, no confirmation (for small requests). The client gets an "Approved" email (also after **Set up now**); a client who accepted in the portal gets none, since they just did it. **Decline** emails them too, with your note.
- **Approve as a job in…** (for a "new project" that belongs in a current one), or **Decline** with an optional note.
Setting up adds the job to its project (or creates the project, visible to the client) with the agreed due and start dates, and copies their details and your note into the project's notes. Nothing is scheduled until you add tasks; tasks without their own due date use the job's, and nothing is booked before the job's start date. Jobs' dates can be changed with **Edit** on the job heading. The client sees each request where it will live (faded) as Waiting for approval, Change requested, Agreed or Not going ahead, and the new job or project carries an **Approved** tag for 48 hours. Rules let clients only send requests as themselves for their own projects, and only accept or ask for a change on a proposal sent to them; only you can set dates, statuses and what was created.

**Hours quoted** (optional) can be added to any asset when you add or edit it. They stay studio-only (stored with the asset notes in `jobDetails`), show under the asset as quoted · scheduled · tracked, suggest the length when you schedule time, and feed the calendar's **Still to schedule** list. Leave them blank for hourly, ongoing work.

Each proof keeps a small preview (`thumb`, under 40 KB) so lists show it without loading the full image; older proofs get one made the first time you open the dashboard. When a job has more than one asset, the upload asks which asset the proof is for (it picks one automatically when the proof name contains an asset's name), and the **For** menu on each proof moves it, with all its versions, to another asset.

The client gets no email when you upload: send them the usual note that a proof is ready. When they approve or send changes, it lands in the feedback log and you get the alert email.

## Client birthdays in your calendar

On the Clients page, **Birthdays to calendar** downloads every saved birthday as a yearly event (`.ics`), and **Add to calendar** on a client does one. Open the file, or in Google Calendar use Settings → Import. Re-importing updates events rather than duplicating them. Google Calendar uses your default all-day reminders; Apple Calendar and Outlook use the built-in ones (3 days before, and the morning of).

## Sharing files from Google Drive

Download links in the brand asset hub point to Google Drive. Set each shared folder or file to **Anyone with the link can view**, so clients can open them without a Google account.

## How client access works

- Add a client in the dashboard with the email address they'll sign in with.
- Tick **Client can see this** on any project you want them to see.
- Send them the portal link. They sign in with that email (emailed link or Google) and see only their own visible projects.

## Data stored in Firestore

| Collection | Fields |
|---|---|
| `admins/{uid}` | `role` (created by hand in the Firebase console) |
| `clients` | `name`, `contactName`, `contactEmail`, `hubVisible` (share the hub), `hubFolderUrl` (Drive folder), `createdAt` |
| `jobDetails/{projectId}` | Studio-only notes: `info.notes` for the job or brand project and `specs.{assetId}.notes` for each asset. Separate from `projects` because clients can read their visible projects. Copied when a job is duplicated; deleted with its job. |
| `timeEntries` | Studio-only tracked time: `projectId`, `assetId`, `date`, `start`, `seconds` (0–86,400), `note`, `running`, `startedAt`. Deleted with its job. |
| `projects/{id}/proofs` | Proof details: `name`, `assetId`, `series` (links versions), `version`, size, `thumb` (small preview), `status` (review / changes / approved), `hidden`, `decidedBy/At`. Clients see only proofs that aren't hidden on projects shown to them, and can only set the decision, once. |
| `…/proofs/{id}/chunks` | The proof image, split into pieces of up to 700,000 characters (max 8), because the free plan has no file storage. Studio writes; only valid PNG/JPG/WebP image data is accepted. |
| `…/proofs/{id}/notes` | Pins (`x`, `y`), areas (`x`, `y`, `w`, `h`, all 0–1 of the image size) and replies (`parentId`). Clients add their own and can edit or delete them while open; only the studio resolves. |
| `schedule` | Studio-only scheduled work time: `projectId`, `assetId` (optional), `date` (YYYY-MM-DD), `start` (HH:MM), `minutes` (15–720), `note`, `done`. Deleted with its job. |
| `passwordMarkers/{uid}` | `setAt` only: the person set their own password through the portal from a verified sign-in. Only they can read or write it. |
| `clientProfiles/{id}` | Studio-only details, same id as the client: `phone`, `preferred`, `birthMonth`, `birthDay`, `address`, `website`, `social`, `since`, `source`, `sourceDetail`, `notes`. Kept apart from `clients` because clients can read their own `clients` record; nobody but you can read this. |
| `clients/{id}/hub` | Brand asset hub items: `kind` (`logo`, `colour`, `font`, `file`), `name`, `order`, `preview` (small image stored as data, max ~550 KB), `background` (`light`/`dark`), `files` (list of `{format, url}`), `hex`, `rgb`, `cmyk`, `pantone`, `weights`, `usage`, `url`, `note` |
| `projects` | Brand projects and jobs: `clientId`, `clientName`, `clientEmail`, `title`, `kind` (`brand` or `job`), `billing` (`flat` or `hourly`), `due`, `stage` (1–9, brand projects), `groups` (jobs: the job's **sections**, list of `{id, name, section: true}`; stored under the older name `groups`), `onboarding` (this job's checklist: list of `{id, label, docId, done}`), `visibleToClient`, `createdAt`, `updatedAt` |
| `library` | Document templates: `name`, `kind` (`text` or `link`), `usedFor` (`brand`, `job`, `both`), `version`, `url`, `subject`, `body` (fill-ins: `{contact}`, `{business}`, `{project}`, `{portal}`, `{today}`) |
| `checklists` | Onboarding checklist templates: `name`, `steps` (list of `{label, docId}`) |
| `projects/{id}/feedback` | Feedback thread: `text`, `author` (`client` or `studio`), `authorName`, `authorEmail`, `source` (portal, email, phone, meeting, text), `round` (0 none, 1–3, 4 extra), `assetId`, `status` (`open`/`addressed`), `internal` (studio-only), `createdAt`. Clients can only add their own open portal feedback. |
| `projects/{id}/assets` | The tasks inside a job (stored under the older name `assets`): `name`, `type` (Video, Web, Social, Ad, Print, Signage, Logo, Packaging, Email, Presentation, Other), `status`, `due`, `groupId` (its section), `steps` (up to 12 `{name, done}`, shown to the client), `hidden` (hide from client), `order` |

## Notes

- `js/firebase-init.js` holds the Firebase project settings. These are not passwords; access is controlled by `firestore.rules`.
- `js/vendor/firebase.js` is a bundled copy of the official Firebase JavaScript SDK (v13.5.1, Apache 2.0 licence), limited to the parts this portal uses.
