# ADFC Alumni Portal

A web portal for the alumni of the Asian Development Foundation College (ADFC). Graduates can register, get approved by an administrator, find each other in a directory, report their employment status, and talk in a live chat and discussion boards.

**Live site:** https://adfc-alumni.infy.click

![ADFC Alumni Portal homepage](docs/homepage.png)

## Features

- **Sign up and log in** with an email and password (confirmed with a 6-digit code sent by email) or with Google
- **Admin approval:** new members wait until an administrator approves them
- **Alumni directory:** search by name, job, company, industry, graduation year or program
- **Graduate tracer:** members update their employment status; charts show employment by status, batch year and industry
- **Live chat:** a group chat for approved members, with replies, emoji, and unsend
- **Discussion boards:** topic posts with likes, comments, replies, edit history and notifications
- **Admin dashboard:** approve or decline members, remove members, moderate chat and posts, and see an activity log
- **Offline fallback:** the site opens without internet, shows the last saved data, and sends changes made offline when the connection returns

## Built with

- **Front end:** HTML, CSS and vanilla JavaScript (no framework), Chart.js and Lucide icons
- **Back end:** PHP 7.4+ REST API with MySQL (PDO)
- **Google Firebase:** Google sign-in (Authentication) and the live chat (Firestore)
- **Email:** PHPMailer through Gmail SMTP
- **Offline:** a service worker (`sw.js`)
- **Hosting:** InfinityFree (Apache), also runs on XAMPP

## Folder structure

```
index.html            the single-page website
main.js               the page's behaviour
api.js                talks to the PHP API and Firebase, and holds the offline queue
sw.js                 service worker (offline fallback)
style.css             styles
firebase-config.js    Firebase web settings (public)
firestore.rules       security rules for the live chat
.htaccess             Apache rules (HTTPS, protected folders, caching, security headers)
api/index.php         front door of the API (and /api/health)
app/                  the PHP back end
  connect.php         DATABASE LOGIN: server IP, username, password (edit this one)
  config.sample.php   copy to config.php for mail, secret, admins and Firebase
  routes_*.php        the API routes
img/  vendor/         pictures, fonts and libraries
```

## Database

The alumni portal shares the **adfc_onecampus** database with the other ADFC modules. It does not
have its own copy of the people or programs:

| Data | Where it lives |
|---|---|
| Name, email, public id, contact phone, login version | `users` (shared) |
| Email + password, Google sign-in | `user_auth_credentials` (credential_source `alumni` / `google`) |
| Profile photo | `user_profiles` (shared) |
| Degree programs | `programs` (shared) |
| Admin activity log | `activity_logs` (rows with module_code `alumni`) |
| Grad year, job, approval, role, last seen | `alumni_profiles` |
| Work history, discussion boards, notifications | `alumni_work_history`, `alumni_board_*`, `alumni_notifications` |
| Rate-limit counters | `alumni_rate_limits` |

To add the alumni portal to an existing adfc_onecampus database, import **adfc_onecampus_alumni_merge.sql**
once (see "Running it on your computer"). It never drops or changes existing ADFC tables.

## Running it on your computer (XAMPP)

1. Copy the project folder into `htdocs` (for example `htdocs/alumni`).
2. Start **Apache** and **MySQL** in the XAMPP Control Panel.
3. In phpMyAdmin, make sure the database **adfc_onecampus** exists and has the ADFC tables.
4. **Merge the alumni tables (once):** select **adfc_onecampus** in phpMyAdmin, open **Import**, choose
   `adfc_onecampus_alumni_merge.sql` and click **Go**. The file already contains the old alumni rows, so
   nothing else needs importing. The last message should say "Alumni merge finished", and the step-10
   counts (old vs new) should match. The file is safe to run again.
   The alumni rows in that file are the ones from `alumniSystem.zip` (`alumni.sql`). If your live site
   has newer alumni data, export it and ask for the merge file to be regenerated first.
5. Open `app/connect.php` and set `DB_HOST`, `DB_NAME`, `DB_USER` and `DB_PASS`.
6. Copy `app/config.sample.php` to `app/config.php` and fill in the secret, admin emails and mail
   settings. Use `'driver' => 'log'` while testing: emails are then written to `app/logs/mail.log`.
7. Open `http://localhost/alumni/`, then open `http://localhost/alumni/api/health` to check everything is set up.

### Connecting from another PC

- In `app/connect.php` on the other PC, set `DB_HOST` to the server PC's IPv4 address (run `ipconfig` on
  the server and look for "IPv4 Address", for example `192.168.1.3`).
- On the server, the MySQL user must be allowed to connect from that network. In phpMyAdmin open
  **User accounts**, edit the user (for example `root`) and add a user with host `%` or the network
  (for example `192.168.1.%`), or create a dedicated user with a password for the alumni site.
- Allow port 3306 through the Windows firewall on the server if other PCs cannot reach it.

## Security notes

- `app/connect.php` and `app/config.php` hold passwords and keys. Both are listed in `.gitignore` and must **never** be committed or shared.
- Change any password that was ever shared or uploaded with the project (the database, the Gmail app password and the Firebase key).
- Email + password sign-up creates only new people. An email that already has an ADFC account must sign in with Google, or the administrator links it.
- Set `'debug' => false` on the real website.
- `.htaccess` blocks web access to `app/` and to files such as `.sql`, `.log` and `.env`.